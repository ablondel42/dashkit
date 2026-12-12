"""ACP subprocess and session lifecycle manager for Dashkit projects and nodes."""

import asyncio
import json
import logging
import os
import shlex
import sys
from contextlib import suppress
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from uuid import uuid4

from acp import PROTOCOL_VERSION, connect_to_agent
from acp.client.connection import ClientSideConnection
from acp.schema import (
    ClientCapabilities,
    EnvVariable,
    FileSystemCapabilities,
    Implementation,
    McpServerStdio,
    TextContentBlock,
)

from dashkit.acp_client import DashkitACPClient
from dashkit.models import GraphNode, Project, PromptEntry, SessionContextUsage, ToolCallStatus
from dashkit.staging import compute_projected_graph
from dashkit.store import EntityNotFoundError, ProjectNotFoundError, ProjectStore, find_root_node
from dashkit.ws_hub import WebSocketHub

logger = logging.getLogger("dashkit.acp_manager")

_DEFAULT_ACP_CMD = ["agy", "acp", "--stdio"]
_STREAM_BUFFER_LIMIT = 10 * 1024 * 1024
_SHUTDOWN_CONN_TIMEOUT = 2.0
_SHUTDOWN_PROC_TIMEOUT = 3.0


def parse_acp_command(raw: str | None) -> list[str]:
    """Parse DASHKIT_ACP_CMD from JSON list or shell string, falling back to default."""
    if not raw or not raw.strip():
        return list(_DEFAULT_ACP_CMD)
    stripped = raw.strip()
    if stripped.startswith("["):
        parsed = json.loads(stripped)
        if (
            not isinstance(parsed, list)
            or not parsed
            or not all(isinstance(x, str) for x in parsed)
        ):
            raise ValueError("DASHKIT_ACP_CMD JSON must be a non-empty list of strings")
        return list(parsed)
    parts = shlex.split(stripped)
    if not parts:
        raise ValueError("DASHKIT_ACP_CMD cannot be empty")
    return parts


def _find_node_for_prompt(project: Project, node_id: str) -> tuple[GraphNode | None, bool]:
    """Resolve a committed or projected node for prompting and report whether it is proposed."""
    committed = next((n for n in project.nodes if n.id == node_id), None)
    proj_nodes, _ = compute_projected_graph(project)
    projected = next((n for n in proj_nodes if n.id == node_id), None)
    if committed is not None:
        return (projected or committed, False)
    if projected is not None:
        return (projected, True)
    return (None, False)


def build_prompt_envelope(
    project: Project,
    node: GraphNode | None,
    user_prompt: str,
    *,
    diagram_view: str = "architecture",
    is_proposed: bool = False,
) -> str:
    """Build a structured graph-context prompt envelope instructing graph-only MCP usage."""
    view = "graph" if diagram_view == "graph" else "architecture"
    proj_nodes, proj_edges = compute_projected_graph(project)
    nodes_by_id = {n.id: n for n in proj_nodes}
    root_node = find_root_node(proj_nodes)

    base_title = (
        "Components Diagram (Top-level overview)"
        if view == "architecture"
        else "Full Component Graph"
    )

    if node is None and not proj_nodes:
        view_title = f"{base_title} (Empty Project — Initial Architecture)"
        view_rules = [
            "- The graph is currently EMPTY (no nodes exist yet).",
            "- First call `stage_create_node` with `parent_id` omitted (`None`) to stage ONE "
            "root component representing the primary application, product, or system requested "
            "by the user (set `container_type` when applicable, e.g. `frontend`, `service`, "
            "etc.).",
            "- Next, attach top-level components, containers, services, APIs, or external "
            "systems beneath that root by passing `parent_id=<root nodeId>`, and decompose "
            "into nested subcomponents beneath them as requested.",
            '- Keep `kind="component"` (never `"container"` or `"system"`) and classify '
            "nodes with `container_type` (`frontend`, `service`, `database`, `queue`, "
            "`external`) when applicable.",
            "- Keep relation edges sparse and high-signal (primary runtime flows only; avoid "
            'redundant transitive links; 2-4 word labels like "HTTP API", "streams events", '
            '"queries state").',
        ]
        context_lines = [
            f"Project: {project.name} (id={project.id})",
            "Current Graph: (empty — no nodes yet)",
        ]
    else:
        target = node or root_node
        assert target is not None
        is_root = target.parent_id is None or target.id == (
            root_node.id if root_node is not None else None
        )
        view_title = (
            base_title if is_root else f"{base_title} (Focused Subtree: {target.id})"
        )

        children = [n for n in proj_nodes if n.parent_id == target.id]
        incoming = [e for e in proj_edges if e.target == target.id]
        outgoing = [e for e in proj_edges if e.source == target.id]

        neighbor_lines: list[str] = []
        if target.parent_id and target.parent_id in nodes_by_id:
            parent = nodes_by_id[target.parent_id]
            neighbor_lines.append(f"- Parent: {parent.id} ({parent.name})")
        if children:
            child_summary = ", ".join(
                f"{c.id} ({c.name}{f' [{c.container_type}]' if c.container_type else ''})"
                for c in children
            )
            neighbor_lines.append(f"- Children: {child_summary}")
        if outgoing:
            out_summary = ", ".join(
                f"-> {e.target} [{e.kind}{': ' + e.label if e.label else ''}]"
                for e in outgoing
            )
            neighbor_lines.append(f"- Outgoing edges: {out_summary}")
        if incoming:
            in_summary = ", ".join(
                f"<- {e.source} [{e.kind}{': ' + e.label if e.label else ''}]"
                for e in incoming
            )
            neighbor_lines.append(f"- Incoming edges: {in_summary}")
        if not neighbor_lines:
            neighbor_lines.append("- None")

        tags_text = ", ".join(target.tags) if target.tags else "(none)"
        proposed_rule = (
            [
                f"- This node {target.id!r} is currently a PROPOSED (staged, awaiting acceptance) "
                "node. To modify its name, description, tags, container_type, or parent before "
                f"acceptance, call stage_update_node(node_id={target.id!r}, ...). To add "
                f"sub-components beneath it, call stage_create_node(parent_id={target.id!r}, ...)."
            ]
            if node is not None and is_proposed
            else []
        )
        if is_root:
            top_rules = (
                [
                    "- Focus on high-level components and integrations: frontend apps "
                    "(web, mobile, or desktop), backend services/APIs/workers, databases/stores, "
                    "queues/brokers, and external third-party or managed systems.",
                    f"- A single root component {target.id!r} ({target.name}) already exists; "
                    "do NOT stage another parentless root node unless explicitly asked to "
                    "replace it.",
                    f"- Attach top-level containers, services, APIs, or external nodes directly "
                    f"under {target.id!r} (`parent_id={target.id!r}`) and decompose nested "
                    "subcomponents beneath them when requested.",
                    "- Always set `container_type` (`frontend`, `service`, `database`, `queue`, "
                    "`external`) on staged nodes when applicable.",
                    "- Keep relation edges sparse and high-signal (primary runtime flows only; "
                    'avoid redundant transitive links; 2-4 word labels like "HTTP API", '
                    '"streams events", "queries state").',
                ]
                if view == "architecture"
                else [
                    f"- Root component {target.id!r} ({target.name}) already exists; attach new "
                    f"top-level nodes under `parent_id={target.id!r}` and decompose into "
                    "finer-grained subcomponents beneath them where helpful while setting "
                    "`container_type` (`frontend`, `service`, `database`, `queue`, `external`).",
                    '- Keep relation edge labels concise and scannable (2-4 words, e.g. '
                    '"HTTP API", "streams events", "queries state").',
                ]
            )
            view_rules = [
                *proposed_rule,
                *top_rules,
                *(
                    [f"- Always pass source_node_id={node.id!r} when calling staging tools."]
                    if node is not None
                    else []
                ),
            ]
        else:
            root_ref = root_node.id if root_node is not None else "root"
            view_rules = [
                *proposed_rule,
                f"- You are decomposing or refining the focused node {target.id!r} "
                f"({target.name}), NOT redesigning the top-level graph.",
                "- Attach every new sub-component or module you create beneath this node by "
                f"setting `parent_id={target.id!r}` (or beneath another newly staged descendant of "
                f"{target.id!r}).",
                f"- Do NOT create extra top-level sibling nodes under {root_ref!r} unless the user "
                "explicitly asks to restructure the top-level graph.",
                f"- NEVER delete or replace the focused node {target.id!r} itself.",
                "- Always set `container_type` (`frontend`, `service`, `database`, `queue`, "
                "`external`) on staged nodes when applicable.",
                '- Keep relation edge labels concise and scannable (2-4 words, e.g. '
                '"HTTP API", "streams events", "queries state").',
                f"- Always pass source_node_id={target.id!r} when calling staging tools.",
            ]

        node_header = "Focused Node:" if node is not None else "Root Node:"
        context_lines = [
            f"Project: {project.name} (id={project.id})",
            node_header,
            f"- id: {target.id}",
            f"- kind: {target.kind}",
            f"- containerType: {target.container_type or '(auto)'}",
            f"- name: {target.name}",
            f"- parentId: {target.parent_id}",
            f"- tags: {tags_text}",
            f"- description: {target.description or '(none)'}",
            *(
                ["- status: proposed (staged, awaiting acceptance)"]
                if node is not None and is_proposed
                else []
            ),
            "Direct Neighbors:",
            *neighbor_lines,
        ]

    return "\n".join(
        [
            "You are assisting inside Dashkit, a visual system architecture cockpit.",
            f"Active Diagram View: {view_title}",
            "STRICT RULES:",
            "- Dashkit runs in strict graph-only mode. NEVER read/write files or run "
            "shell/terminal commands.",
            "- Use ONLY the `dashkit` MCP tools (`get_graph`, `stage_create_node`, "
            "`stage_update_node`, `stage_delete_node`, `stage_connect_nodes`, "
            "`stage_disconnect_nodes`) to inspect and propose changes.",
            '- When calling `stage_create_node`, omit `kind` or pass `kind="component"` '
            '(never `"container"` or `"system"`); use `container_type` (`frontend`, `service`, '
            "`database`, `queue`, `external`) to classify nodes.",
            "- Direct every relation edge along primary data/event flow "
            "(producer/sender -> consumer/receiver, e.g. Gateway -> Dashboard for "
            "pushed telemetry). For genuinely two-way links, stage both directed "
            "relation edges with distinct labels.",
            *view_rules,
            "",
            *context_lines,
            "",
            "User Request:",
            user_prompt.strip(),
        ]
    )


async def _drain_stderr(stream: asyncio.StreamReader | None, label: str) -> None:
    """Continuously drain subprocess stderr so pipe buffers never deadlock the child."""
    if stream is None:
        return
    try:
        while True:
            line = await stream.readline()
            if not line:
                break
            text = line.decode("utf-8", errors="replace").rstrip()
            if text:
                logger.debug("[%s stderr] %s", label, text)
    except asyncio.CancelledError:
        return


@dataclass
class _ManagedSession:
    """Runtime handle for a single spawned ACP subprocess and session."""

    project_id: str
    scope: str
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    client: DashkitACPClient | None = None
    conn: ClientSideConnection | None = None
    process: asyncio.subprocess.Process | None = None
    session_id: str | None = None
    stderr_task: asyncio.Task[None] | None = None
    active_node_id: str | None = None
    active_entry_id: str | None = None


class SessionManager:
    """Manage ACP agent subprocesses, scoped sessions, prompt turns, and graceful teardown."""

    def __init__(
        self,
        store: ProjectStore,
        ws_hub: WebSocketHub,
        internal_token: str,
        *,
        api_base_url: str | None = None,
        acp_cmd: list[str] | None = None,
    ) -> None:
        """Initialize the ACP session manager bound to store, ws_hub, and loopback token."""
        self.store = store
        self.ws_hub = ws_hub
        self.internal_token = internal_token
        self.api_base_url = (
            api_base_url or os.environ.get("DASHKIT_API_URL", "http://127.0.0.1:8000")
        ).rstrip("/")
        self.acp_cmd = (
            list(acp_cmd)
            if acp_cmd is not None
            else parse_acp_command(os.environ.get("DASHKIT_ACP_CMD"))
        )
        self._sessions: dict[tuple[str, str], _ManagedSession] = {}
        self._active_source_nodes: dict[str, str] = {}
        self._active_project_turns: dict[str, int] = {}
        self._active_tasks: set[asyncio.Task[Any]] = set()

    def get_active_source_node(self, project_id: str) -> str | None:
        """Return the node ID currently prompting a project's shared session, if any."""
        return self._active_source_nodes.get(project_id)

    def has_running_turn(self, project_id: str) -> bool:
        """Return True if any prompt turn is active or queued for the project."""
        if self._active_project_turns.get(project_id, 0) > 0:
            return True
        if project_id in self._active_source_nodes:
            return True
        return any(
            pid == project_id
            and (session.active_entry_id is not None or session.active_node_id is not None)
            for (pid, _scope), session in self._sessions.items()
        )

    def is_node_prompt_running(self, project_id: str, node_id: str) -> bool:
        """Return True if an ACP prompt turn is currently active for the given node."""
        if self._active_source_nodes.get(project_id) == node_id:
            return True
        return any(
            pid == project_id and session.active_node_id == node_id
            for (pid, _scope), session in self._sessions.items()
        )

    def _workspace_dir(self, project_id: str) -> Path:
        """Ensure and return the isolated empty scratch workspace for a project."""
        workspace = self.store.data_dir / "workspaces" / project_id
        workspace.mkdir(parents=True, exist_ok=True)
        return workspace

    def _get_or_create_slot(self, project_id: str, scope: str) -> _ManagedSession:
        """Return the session slot for (project_id, scope), creating one if needed."""
        key = (project_id, scope)
        slot = self._sessions.get(key)
        if slot is None:
            slot = _ManagedSession(project_id=project_id, scope=scope)
            self._sessions[key] = slot
        return slot

    def _build_mcp_server_spec(self, project_id: str, scope: str) -> McpServerStdio:
        """Construct the McpServerStdio descriptor injected into ACP new_session."""
        env_vars = [
            EnvVariable(name="DASHKIT_API_URL", value=self.api_base_url),
            EnvVariable(name="DASHKIT_PROJECT_ID", value=project_id),
            EnvVariable(name="DASHKIT_INTERNAL_TOKEN", value=self.internal_token),
            EnvVariable(name="DASHKIT_SESSION_SCOPE", value=scope),
        ]
        if scope.startswith("node:"):
            env_vars.append(EnvVariable(name="DASHKIT_SOURCE_NODE_ID", value=scope[5:]))
        return McpServerStdio(
            name="dashkit",
            command=sys.executable,
            args=["-m", "dashkit.mcp_server"],
            env=env_vars,
        )

    async def record_mcp_tool_result(
        self,
        project_id: str,
        scope: str | None,
        tool_name: str,
        arguments: dict[str, Any] | None,
        status: ToolCallStatus,
        output: str | None,
    ) -> bool:
        """Route a reported MCP tool output/error to the active ACP session client."""
        target = self._sessions.get((project_id, scope)) if scope else None
        if target is None or target.client is None or not target.client.has_active_turn():
            target = next(
                (
                    slot
                    for (pid, _slot_scope), slot in self._sessions.items()
                    if (
                        pid == project_id
                        and slot.client is not None
                        and slot.client.has_active_turn()
                    )
                ),
                None,
            )
        if target is None or target.client is None:
            return False
        await target.client.record_mcp_tool_result(tool_name, arguments, status, output)
        return True

    async def _reap_session(self, session: _ManagedSession) -> None:
        """Deterministically close an ACP connection and terminate its subprocess."""
        conn = session.conn
        proc = session.process
        stderr_task = session.stderr_task

        session.conn = None
        session.process = None
        session.session_id = None
        session.stderr_task = None
        session.active_node_id = None
        session.active_entry_id = None

        if conn is not None:
            with suppress(Exception):
                await asyncio.wait_for(conn.close(), timeout=_SHUTDOWN_CONN_TIMEOUT)

        if proc is not None:
            if proc.stdin is not None:
                with suppress(Exception):
                    proc.stdin.close()
                    await asyncio.wait_for(
                        proc.stdin.wait_closed(), timeout=_SHUTDOWN_CONN_TIMEOUT
                    )
            if proc.returncode is None:
                with suppress(ProcessLookupError):
                    proc.terminate()
                try:
                    await asyncio.wait_for(proc.wait(), timeout=_SHUTDOWN_PROC_TIMEOUT)
                except TimeoutError:
                    with suppress(ProcessLookupError):
                        proc.kill()
                    with suppress(Exception):
                        await asyncio.wait_for(proc.wait(), timeout=_SHUTDOWN_PROC_TIMEOUT)

        if stderr_task is not None:
            stderr_task.cancel()
            with suppress(asyncio.CancelledError, Exception):
                await stderr_task

    async def _ensure_session_started(self, session: _ManagedSession) -> None:
        """Spawn, initialize, and open an ACP session if not already running."""
        if (
            session.conn is not None
            and session.process is not None
            and session.process.returncode is None
            and session.session_id is not None
            and session.client is not None
        ):
            return

        await self._reap_session(session)

        workspace = self._workspace_dir(session.project_id)
        client = DashkitACPClient(project_id=session.project_id, ws_hub=self.ws_hub)
        command, *args = self.acp_cmd

        process = await asyncio.create_subprocess_exec(
            command,
            *args,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=str(workspace),
            env=dict(os.environ),
            limit=_STREAM_BUFFER_LIMIT,
        )
        if process.stdin is None or process.stdout is None:
            process.kill()
            await process.wait()
            raise RuntimeError("ACP subprocess missing stdio pipes")

        conn = connect_to_agent(client, process.stdin, process.stdout)
        stderr_task = asyncio.create_task(
            _drain_stderr(process.stderr, f"{session.project_id}:{session.scope}")
        )
        session.client = client
        session.conn = conn
        session.process = process
        session.stderr_task = stderr_task

        try:
            await conn.initialize(
                protocol_version=PROTOCOL_VERSION,
                client_capabilities=ClientCapabilities(
                    fs=FileSystemCapabilities(read_text_file=False, write_text_file=False),
                    terminal=False,
                ),
                client_info=Implementation(name="dashkit", version="0.1.0"),
            )
            mcp_server = self._build_mcp_server_spec(session.project_id, session.scope)
            created = await conn.new_session(cwd=str(workspace), mcp_servers=[mcp_server])
            session.session_id = created.session_id
        except Exception:
            await self._reap_session(session)
            raise

    async def _persist_prompt_entry(
        self,
        project_id: str,
        entry: PromptEntry,
        *,
        sync_node_prompt: bool = False,
        save_checkpoint: bool = False,
    ) -> None:
        """Upsert a PromptEntry (and optionally save checkpoint / sync node.prompt) under lock."""
        async with self.store.get_lock(project_id):
            project = self.store.load_unlocked(project_id)
            if save_checkpoint:
                self.store.save_prompt_checkpoint_unlocked(project, entry.id)
            if sync_node_prompt and entry.node_id is not None:
                matched_committed = False
                for node in project.nodes:
                    if node.id == entry.node_id:
                        node.prompt = entry.prompt
                        matched_committed = True
                        break
                if not matched_committed:
                    for change in project.staged_changes:
                        if change.status == "rejected" or change.op != "create_node":
                            continue
                        payload_id = change.payload.get("id")
                        if change.target_id == entry.node_id or payload_id == entry.node_id:
                            change.payload["prompt"] = entry.prompt
                            break
            for idx, existing in enumerate(project.prompt_history):
                if existing.id == entry.id:
                    project.prompt_history[idx] = entry.model_copy(deep=True)
                    break
            else:
                project.prompt_history.append(entry.model_copy(deep=True))
            self.store.save_unlocked(project)

    async def run_prompt_turn(
        self,
        project_id: str,
        node_id: str | None,
        prompt_text: str,
        *,
        isolated_session: bool | None = None,
        diagram_view: str = "architecture",
    ) -> PromptEntry:
        """Execute a full ACP prompt turn, streaming events and persisting prompt history."""
        cleaned_prompt = prompt_text.strip()
        if not cleaned_prompt:
            raise ValueError("Prompt text cannot be empty")

        project = await self.store.get_project(project_id)
        if node_id is not None:
            node, _ = _find_node_for_prompt(project, node_id)
            if node is None:
                raise EntityNotFoundError(f"Node '{node_id}' not found in project '{project_id}'")
            use_isolated = (
                node.isolated_session if isolated_session is None else bool(isolated_session)
            )
            scope = f"node:{node.id}" if use_isolated else "project"
            resolved_node_id: str | None = node.id
        else:
            node = None
            scope = "project"
            resolved_node_id = None

        entry = PromptEntry(
            id=f"prm-{uuid4().hex[:10]}",
            node_id=resolved_node_id,
            session_scope=scope,
            prompt=cleaned_prompt,
            status="running",
            can_revert=True,
        )
        self._active_project_turns[project_id] = self._active_project_turns.get(project_id, 0) + 1
        try:
            await self._persist_prompt_entry(
                project_id,
                entry,
                sync_node_prompt=True,
                save_checkpoint=True,
            )
            await self.ws_hub.broadcast(
                project_id,
                {
                    "type": "agent.turn_started",
                    "nodeId": entry.node_id,
                    "entryId": entry.id,
                    "sessionScope": entry.session_scope,
                    "prompt": entry.prompt,
                    "entry": entry.model_dump(mode="json", by_alias=True),
                    "createdAt": entry.created_at,
                },
            )

            session = self._get_or_create_slot(project_id, scope)
            async with session.lock:
                try:
                    await self._ensure_session_started(session)
                    assert session.client is not None
                    assert session.conn is not None
                    assert session.session_id is not None

                    fresh_project = await self.store.get_project(project_id)
                    if resolved_node_id is not None:
                        found_fresh, is_proposed = _find_node_for_prompt(
                            fresh_project, resolved_node_id
                        )
                        fresh_node: GraphNode | None = found_fresh or node
                    else:
                        fresh_node = None
                        is_proposed = False
                    envelope = build_prompt_envelope(
                        fresh_project,
                        fresh_node,
                        cleaned_prompt,
                        diagram_view=diagram_view,
                        is_proposed=is_proposed,
                    )

                    session.active_entry_id = entry.id
                    session.active_node_id = resolved_node_id
                    if scope == "project":
                        if resolved_node_id is not None:
                            self._active_source_nodes[project_id] = resolved_node_id
                        else:
                            self._active_source_nodes.pop(project_id, None)
                    session.client.begin_turn(entry)

                    response = await session.conn.prompt(
                        session_id=session.session_id,
                        prompt=[TextContentBlock(text=envelope, type="text")],
                    )
                    if getattr(response, "usage", None) is not None:
                        resp_usage = response.usage
                        assert resp_usage is not None
                        prev = entry.context_usage
                        used = (
                            prev.used
                            if prev is not None and prev.used > 0
                            else resp_usage.total_tokens
                        )
                        size = prev.size if prev is not None else 0
                        percent = (
                            prev.percent
                            if prev is not None
                            else (
                                round(min(100.0, (used / size) * 100.0), 1)
                                if size > 0
                                else 0.0
                            )
                        )
                        entry.context_usage = SessionContextUsage(
                            used=used,
                            size=size,
                            percent=percent,
                            cost_amount=prev.cost_amount if prev is not None else None,
                            cost_currency=prev.cost_currency if prev is not None else None,
                            input_tokens=resp_usage.input_tokens,
                            output_tokens=resp_usage.output_tokens,
                            thought_tokens=resp_usage.thought_tokens,
                            cached_read_tokens=resp_usage.cached_read_tokens,
                            cached_write_tokens=resp_usage.cached_write_tokens,
                            total_tokens=resp_usage.total_tokens,
                        )
                        await self.ws_hub.broadcast(
                            project_id,
                            {
                                "type": "agent.usage",
                                "nodeId": entry.node_id,
                                "entryId": entry.id,
                                "usage": entry.context_usage.model_dump(
                                    mode="json",
                                    by_alias=True,
                                ),
                            },
                        )
                    entry.status = (
                        "cancelled" if response.stop_reason == "cancelled" else "completed"
                    )
                except asyncio.CancelledError:
                    entry.status = "cancelled"
                    if session.conn is not None and session.session_id is not None:
                        with suppress(Exception):
                            await asyncio.wait_for(
                                session.conn.cancel(session.session_id),
                                timeout=_SHUTDOWN_CONN_TIMEOUT,
                            )
                except Exception as exc:
                    entry.status = "error"
                    entry.error = str(exc)
                    if session.process is None or session.process.returncode is not None:
                        await self._reap_session(session)
                finally:
                    if session.client is not None:
                        session.client.end_turn()
                    session.active_entry_id = None
                    session.active_node_id = None
                    if (
                        scope == "project"
                        and resolved_node_id is not None
                        and self._active_source_nodes.get(project_id) == resolved_node_id
                    ):
                        self._active_source_nodes.pop(project_id, None)

                    with suppress(ProjectNotFoundError, Exception):
                        await self._persist_prompt_entry(project_id, entry, sync_node_prompt=True)

                    await self.ws_hub.broadcast(
                        project_id,
                        {
                            "type": "agent.turn_finished",
                            "nodeId": entry.node_id,
                            "entryId": entry.id,
                            "status": entry.status,
                            "error": entry.error,
                            "entry": entry.model_dump(mode="json", by_alias=True),
                        },
                    )
                    if entry.status == "error":
                        await self.ws_hub.broadcast(
                            project_id,
                            {
                                "type": "agent.error",
                                "nodeId": entry.node_id,
                                "entryId": entry.id,
                                "error": entry.error or "Agent turn failed",
                            },
                        )
            return entry
        finally:
            remaining = self._active_project_turns.get(project_id, 0) - 1
            if remaining > 0:
                self._active_project_turns[project_id] = remaining
            else:
                self._active_project_turns.pop(project_id, None)

    async def handle_prompt_send(self, project_id: str, message: dict[str, Any]) -> None:
        """Validate a WebSocket prompt.send command and launch the turn asynchronously."""
        raw_node_id = message.get("nodeId")
        if raw_node_id is None:
            resolved_node_id: str | None = None
        elif isinstance(raw_node_id, str):
            resolved_node_id = raw_node_id.strip() or None
        else:
            await self.ws_hub.broadcast(
                project_id,
                {"type": "agent.error", "error": "prompt.send nodeId must be a string or null"},
            )
            return

        prompt_text = message.get("prompt")
        raw_isolated = message.get("isolatedSession")
        isolated = raw_isolated if isinstance(raw_isolated, bool) else None
        raw_view = message.get("diagramView")
        diagram_view = "graph" if raw_view == "graph" else "architecture"

        if not isinstance(prompt_text, str) or not prompt_text.strip():
            await self.ws_hub.broadcast(
                project_id,
                {
                    "type": "agent.error",
                    "nodeId": resolved_node_id,
                    "error": "prompt.send requires non-empty prompt text",
                },
            )
            return

        async def _runner() -> None:
            """Execute the prompt turn and broadcast validation errors if startup fails."""
            try:
                await self.run_prompt_turn(
                    project_id,
                    resolved_node_id,
                    prompt_text,
                    isolated_session=isolated,
                    diagram_view=diagram_view,
                )
            except Exception as exc:
                await self.ws_hub.broadcast(
                    project_id,
                    {
                        "type": "agent.error",
                        "nodeId": resolved_node_id,
                        "error": str(exc),
                    },
                )

        task = asyncio.create_task(_runner())
        self._active_tasks.add(task)
        task.add_done_callback(self._active_tasks.discard)

    async def handle_prompt_cancel(self, project_id: str, message: dict[str, Any]) -> None:
        """Send an ACP cancel notification to matching active session(s) for a project."""
        raw_node_id = message.get("nodeId")
        nid = raw_node_id.strip() if isinstance(raw_node_id, str) and raw_node_id.strip() else None
        raw_isolated = message.get("isolatedSession")

        targets: list[_ManagedSession] = []
        for (pid, scope), session in list(self._sessions.items()):
            if pid != project_id or session.conn is None or session.session_id is None:
                continue
            if nid is not None:
                if raw_isolated is True and scope != f"node:{nid}":
                    continue
                if raw_isolated is False and scope != "project":
                    continue
                if scope == f"node:{nid}" or session.active_node_id == nid:
                    targets.append(session)
            else:
                if raw_isolated is False and scope != "project":
                    continue
                targets.append(session)

        for session in targets:
            if session.conn is not None and session.session_id is not None:
                with suppress(Exception):
                    await asyncio.wait_for(
                        session.conn.cancel(session.session_id),
                        timeout=_SHUTDOWN_CONN_TIMEOUT,
                    )

    async def reset_node_session(self, project_id: str, node_id: str) -> None:
        """Terminate and remove the isolated ACP session for node_id if currently open."""
        session = self._sessions.pop((project_id, f"node:{node_id}"), None)
        if session is not None:
            await self._reap_session(session)

    async def close_project_sessions(self, project_id: str) -> None:
        """Terminate and remove all active ACP sessions belonging to a deleted project."""
        keys = [key for key in self._sessions if key[0] == project_id]
        self._active_source_nodes.pop(project_id, None)
        for key in keys:
            session = self._sessions.pop(key, None)
            if session is not None:
                await self._reap_session(session)

    async def shutdown(self) -> None:
        """Cancel all running prompt tasks and cleanly terminate every ACP subprocess."""
        tasks = list(self._active_tasks)
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        self._active_tasks.clear()

        sessions = list(self._sessions.values())
        self._sessions.clear()
        self._active_source_nodes.clear()
        self._active_project_turns.clear()
        for session in sessions:
            await self._reap_session(session)
