import asyncio
import json
import logging
import os
import re
import shlex
import sys
from contextlib import suppress
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, cast
from uuid import uuid4

from acp import PROTOCOL_VERSION, Client, connect_to_agent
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
from dashkit.agent_store import (
    AgentStore,
    build_default_software_architect_agent,
    compute_agent_fingerprint,
)
from dashkit.changes import compute_projected_graph
from dashkit.models import (
    Agent,
    AskQuestionPayload,
    ChatMessage,
    ChatMode,
    ContextUsage,
    GraphNode,
    PendingChange,
    Plan,
    Project,
    Question,
    QuestionAnswer,
    Reconciliation,
    ToolCallStatus,
)
from dashkit.project_store import (
    EntityNotFoundError,
    ProjectNotFoundError,
    ProjectStore,
    find_root_node,
)
from dashkit.ws_hub import WebSocketHub

logger = logging.getLogger("dashkit.acp_manager")

_DEFAULT_ACP_CMD = ["agy", "acp", "--stdio"]
_STREAM_BUFFER_LIMIT = 10 * 1024 * 1024
_SHUTDOWN_CONN_TIMEOUT = 2.0
_SHUTDOWN_PROC_TIMEOUT = 3.0
ALLOWED_SLASH_COMMANDS = ("plan", "grill-me")
_LEADING_SLASH_CMD_RE = re.compile(r"^/(plan|grill-me)(?=\s|$)", re.IGNORECASE)
_MD_HEADING_RE = re.compile(r"^#{1,6}\s+(.+)$", re.MULTILINE)


def parse_slash_commands(raw_prompt: str) -> tuple[list[str], str]:
    commands: list[str] = []
    cursor = raw_prompt.strip()
    while cursor:
        match = _LEADING_SLASH_CMD_RE.match(cursor)
        if not match:
            break
        cmd = match.group(1).lower()
        if cmd not in commands:
            commands.append(cmd)
        cursor = cursor[match.end() :].lstrip()
    return commands, cursor


def _looks_like_markdown_plan(text: str) -> tuple[bool, str | None]:
    stripped = text.strip()
    if not stripped or stripped.endswith("?"):
        return (False, None)
    heading = _MD_HEADING_RE.search(stripped)
    if heading:
        title = heading.group(1).strip().strip("*`")
        return (True, title[:120] if title else "Architecture Plan")
    has_list = "\n- " in stripped or "\n* " in stripped or "\n1. " in stripped
    if len(stripped) >= 120 and has_list:
        return (True, "Architecture Plan")
    return (False, None)


def parse_acp_command(raw: str | None) -> list[str]:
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
    committed = next((n for n in project.nodes if n.id == node_id), None)
    proj_nodes, _ = compute_projected_graph(project)
    projected = next((n for n in proj_nodes if n.id == node_id), None)
    if committed is not None:
        return (projected or committed, False)
    if projected is not None:
        return (projected, True)
    return (None, False)


def _build_fallback_reconciliation_content(
    pending_changes: list[PendingChange],
    response_text: str,
) -> tuple[str, str, str]:
    count = len(pending_changes)
    title = f"Proposed Architecture Changes ({count})"
    lines = [f"Proposed {count} pending change{'s' if count == 1 else ''}:", ""]
    for change in pending_changes:
        desc = change.summary.strip() or f"{change.op} on {change.target_id}"
        lines.append(f"- `{change.op}` (`{change.target_id}`): {desc}")
    cleaned_response = response_text.strip()
    if cleaned_response:
        lines.extend(["", cleaned_response])
    summary = "; ".join(
        (change.summary.strip() or f"{change.op} {change.target_id}")
        for change in pending_changes[:3]
    )
    if count > 3:
        summary = f"{summary} (+{count - 3} more)"
    return title, summary, "\n".join(lines)


def _build_ancestry_path(nodes_by_id: dict[str, GraphNode], target: GraphNode) -> str:
    parts: list[str] = []
    visited: set[str] = set()
    current: GraphNode | None = target
    while current is not None and current.id not in visited:
        visited.add(current.id)
        parts.append(f"{current.name} ({current.id})")
        parent_id = current.parent_id
        current = nodes_by_id.get(parent_id) if parent_id else None
    parts.reverse()
    return " > ".join(parts)


def _render_hierarchy_tree(
    nodes: list[GraphNode],
    *,
    focus_id: str | None = None,
    max_nodes: int = 120,
) -> list[str]:
    if not nodes or max_nodes <= 0:
        return []

    nodes_by_id = {n.id: n for n in nodes}
    children_by_parent: dict[str, list[GraphNode]] = {}
    for node in nodes:
        if node.parent_id and node.parent_id != node.id and node.parent_id in nodes_by_id:
            children_by_parent.setdefault(node.parent_id, []).append(node)

    roots: list[GraphNode] = []
    primary_root = find_root_node(nodes)
    if primary_root is not None:
        roots.append(primary_root)
    for node in nodes:
        if node is primary_root:
            continue
        if not node.parent_id or node.parent_id == node.id or node.parent_id not in nodes_by_id:
            roots.append(node)

    lines: list[str] = []
    visited: set[str] = set()

    def walk(start_node: GraphNode) -> None:
        stack: list[tuple[GraphNode, int]] = [(start_node, 0)]
        while stack:
            current, depth = stack.pop()
            if current.id in visited:
                continue
            visited.add(current.id)
            if len(lines) >= max_nodes:
                return
            focused_suffix = " (focused)" if current.id == focus_id else ""
            lines.append(f"{'  ' * depth}- {current.name} [{current.id}]{focused_suffix}")
            for child in reversed(children_by_parent.get(current.id, [])):
                if child.id not in visited:
                    stack.append((child, depth + 1))

    for root in roots:
        if len(lines) >= max_nodes:
            break
        walk(root)

    if len(lines) < max_nodes:
        for node in nodes:
            if len(lines) >= max_nodes:
                break
            if node.id not in visited:
                walk(node)

    if len(nodes) > len(lines):
        lines.append(f"... (+{len(nodes) - len(lines)} more nodes; call get_graph for full list)")
    return lines


def build_prompt_envelope(
    project: Project,
    node: GraphNode | None,
    user_prompt: str,
    *,
    canvas_view: str = "hierarchy",
    is_proposed: bool = False,
    chat_mode: ChatMode = "execute",
    active_plan: Plan | None = None,
    approved_plan: Plan | None = None,
    active_reconciliation: Reconciliation | None = None,
    context_notes: list[str] | None = None,
    agent: Agent | None = None,
) -> str:
    resolved_agent = agent or build_default_software_architect_agent()
    view = "connections" if canvas_view == "connections" else "hierarchy"
    proj_nodes, proj_edges = compute_projected_graph(project)
    nodes_by_id = {n.id: n for n in proj_nodes}
    root_node = find_root_node(proj_nodes)

    base_title = (
        "Components Diagram (Ownership hierarchy view)"
        if view == "hierarchy"
        else "Connections Diagram (Data-flow view)"
    )

    if node is None and not proj_nodes:
        view_title = f"{base_title} (Empty Project)"
        view_rules = [
            "- The graph is currently EMPTY (no nodes exist yet).",
            "- First call `create_node` with `parent_id` omitted (`None`) to propose ONE "
            "root component for the graph.",
            "- Attach all subsequent components directly or indirectly beneath that root using "
            "`parent_id`.",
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
                f"- This node {target.id!r} is currently a PENDING (awaiting acceptance) "
                "node. To modify its name, description, tags, container_type, or parent before "
                f"acceptance, call update_node(node_id={target.id!r}, ...). To add "
                f"sub-components beneath it, call create_node(parent_id={target.id!r}, ...)."
            ]
            if node is not None and is_proposed
            else []
        )
        if is_root:
            top_rules = [
                f"- A single root component {target.id!r} ({target.name}) already exists; "
                "do NOT propose another parentless root node unless explicitly asked to "
                "replace it.",
                f"- Attach new components beneath {target.id!r} (`parent_id={target.id!r}`) or "
                "beneath another existing or newly proposed component using `parent_id`.",
            ]
            view_rules = [
                *proposed_rule,
                *top_rules,
                *(
                    [f"- Always pass source_node_id={node.id!r} when calling graph tools."]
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
                f"setting `parent_id={target.id!r}` (or beneath another newly proposed descendant "
                f"of {target.id!r}).",
                f"- Do NOT create extra top-level sibling nodes under {root_ref!r} unless the user "
                "explicitly asks to restructure the top-level graph.",
                f"- NEVER delete or replace the focused node {target.id!r} itself.",
                f"- Always pass source_node_id={target.id!r} when calling graph tools.",
            ]

        node_header = "Focused Node:" if node is not None else "Root Node:"
        tree_lines = _render_hierarchy_tree(proj_nodes, focus_id=target.id)
        context_lines = [
            f"Project: {project.name} (id={project.id})",
            node_header,
            f"- id: {target.id}",
            f"- kind: {target.kind}",
            f"- containerType: {target.container_type or '(auto)'}",
            f"- name: {target.name}",
            f"- parentId: {target.parent_id}",
            *(
                [f"- ancestry: {_build_ancestry_path(nodes_by_id, target)}"]
                if not is_root
                else []
            ),
            f"- tags: {tags_text}",
            f"- description: {target.description or '(none)'}",
            *(
                ["- status: pending (awaiting acceptance)"]
                if node is not None and is_proposed
                else []
            ),
            "Direct Neighbors:",
            *neighbor_lines,
            *(["Current Hierarchy Tree:", *tree_lines] if tree_lines else []),
        ]

    if chat_mode == "grill":
        mode_body = resolved_agent.modes.grill.strip()
        mode_rules = [
            "ACTIVE MODE — STRICT PLAN/GRILL MODE (READ-ONLY):",
            *([mode_body] if mode_body else []),
        ]
    elif chat_mode == "plan":
        mode_body = resolved_agent.modes.plan.strip()
        mode_rules = [
            "ACTIVE MODE — STRICT PLAN MODE (READ-ONLY):",
            *([mode_body] if mode_body else []),
        ]
    elif chat_mode == "reconcile":
        mode_body = resolved_agent.modes.reconcile.strip()
        mode_rules = [
            "ACTIVE MODE — INTERACTIVE MODIFICATION & RECONCILIATION:",
            *([mode_body] if mode_body else []),
            *view_rules,
        ]
    else:
        mode_body = resolved_agent.modes.execute.strip()
        mode_rules = [
            "STRICT RULES:",
            *([mode_body] if mode_body else []),
            *view_rules,
        ]

    extra_sections: list[str] = []
    if context_notes:
        extra_sections.extend(
            [
                "",
                "Recent User Decisions Since Last Message:",
                *(f"- {note}" for note in context_notes),
            ]
        )
    if chat_mode == "reconcile" and project.pending_changes:
        extra_sections.extend(
            [
                "",
                "Current Pending Changes:",
                *(
                    f"- {c.id} [{c.status}] {c.op} target={c.target_id}: "
                    f"{c.summary or '(no summary)'}"
                    for c in project.pending_changes
                ),
            ]
        )
    if chat_mode == "reconcile" and active_reconciliation is not None:
        extra_sections.extend(
            [
                "",
                (
                    f"Current Reconciliation Summary (v{active_reconciliation.version}: "
                    f"{active_reconciliation.title}):"
                ),
                active_reconciliation.markdown,
            ]
        )
    if chat_mode in ("plan", "grill") and active_plan is not None:
        extra_sections.extend(
            [
                "",
                f"Current Plan (v{active_plan.version}: {active_plan.title}):",
                active_plan.markdown,
            ]
        )
    if chat_mode == "execute" and approved_plan is not None:
        extra_sections.extend(
            [
                "",
                f"Approved Architecture Plan (v{approved_plan.version}: {approved_plan.title}):",
                approved_plan.markdown,
                "",
                "The user approved this plan and clicked Proceed. Execute the approved plan now "
                "by proposing all planned components, hierarchy `parent_id` links, and connection "
                "edges via the graph MCP tools (`create_node`, `connect_nodes`).",
            ]
        )

    enabled_skills = [
        skill for skill in resolved_agent.skills if skill.enabled and skill.content.strip()
    ]
    skill_lines: list[str] = []
    if enabled_skills:
        skill_lines.append("")
        skill_lines.append("Enabled Skills:")
        for skill in enabled_skills:
            skill_lines.append(f"## {skill.name}")
            skill_lines.append(skill.content.strip())

    system_prompt = resolved_agent.system_prompt.strip()
    header_lines = [system_prompt] if system_prompt else []

    return "\n".join(
        [
            *header_lines,
            f"Active Diagram View: {view_title}",
            *skill_lines,
            *mode_rules,
            "",
            *context_lines,
            *extra_sections,
            "",
            "User Request:",
            user_prompt.strip(),
        ]
    )


async def _drain_stderr(stream: asyncio.StreamReader | None, label: str) -> None:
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
    project_id: str
    scope: str
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    client: DashkitACPClient | None = None
    conn: ClientSideConnection | None = None
    process: asyncio.subprocess.Process | None = None
    session_id: str | None = None
    stderr_task: asyncio.Task[None] | None = None
    active_node_id: str | None = None
    active_message_id: str | None = None
    agent_id: str | None = None
    agent_fingerprint: str | None = None


class SessionManager:
    def __init__(
        self,
        store: ProjectStore,
        ws_hub: WebSocketHub,
        internal_token: str,
        *,
        agent_store: AgentStore | None = None,
        api_base_url: str | None = None,
        acp_cmd: list[str] | None = None,
    ) -> None:
        self.store = store
        self.ws_hub = ws_hub
        self.internal_token = internal_token
        self.agent_store = (
            agent_store if agent_store is not None else AgentStore(data_dir=store.data_dir)
        )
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
        return self._active_source_nodes.get(project_id)

    def has_running_turn(self, project_id: str) -> bool:
        if self._active_project_turns.get(project_id, 0) > 0:
            return True
        if project_id in self._active_source_nodes:
            return True
        return any(
            pid == project_id
            and (session.active_message_id is not None or session.active_node_id is not None)
            for (pid, _scope), session in self._sessions.items()
        )

    def is_node_prompt_running(self, project_id: str, node_id: str) -> bool:
        if self._active_source_nodes.get(project_id) == node_id:
            return True
        return any(
            pid == project_id and session.active_node_id == node_id
            for (pid, _scope), session in self._sessions.items()
        )

    def _workspace_dir(self, project_id: str) -> Path:
        workspace = self.store.data_dir / "workspaces" / project_id
        workspace.mkdir(parents=True, exist_ok=True)
        return workspace

    def _get_or_create_slot(self, project_id: str, scope: str) -> _ManagedSession:
        key = (project_id, scope)
        slot = self._sessions.get(key)
        if slot is None:
            slot = _ManagedSession(project_id=project_id, scope=scope)
            self._sessions[key] = slot
        return slot

    def _build_mcp_server_spec(self, project_id: str, scope: str) -> McpServerStdio:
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

    def _find_active_client_slot(
        self,
        project_id: str,
        scope: str | None,
    ) -> _ManagedSession | None:
        target = self._sessions.get((project_id, scope)) if scope else None
        if target is not None and target.client is not None and target.client.has_active_turn():
            return target
        return next(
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

    async def record_mcp_tool_result(
        self,
        project_id: str,
        scope: str | None,
        tool_name: str,
        arguments: dict[str, Any] | None,
        status: ToolCallStatus,
        output: str | None,
    ) -> bool:
        target = self._find_active_client_slot(project_id, scope)
        if target is None or target.client is None:
            return False
        await target.client.record_mcp_tool_result(tool_name, arguments, status, output)
        return True

    async def record_questions(
        self,
        project_id: str,
        scope: str | None,
        raw_questions: list[AskQuestionPayload],
    ) -> list[Question]:
        if not raw_questions:
            raise ValueError("ask_question requires at least one question")
        target = self._find_active_client_slot(project_id, scope)
        if target is None or target.client is None:
            raise ValueError("No active agent message to attach clarifying questions")
        active_message = target.client.get_active_message()
        if active_message is None:
            raise ValueError("No active chat message for clarifying questions")

        items = [
            Question(
                id=f"q-{idx}",
                question=q.question.strip(),
                options=[opt.strip() for opt in q.options if opt.strip()],
                is_multi_select=q.is_multi_select,
            )
            for idx, q in enumerate(raw_questions, start=1)
        ]

        async with self.store.get_lock(project_id):
            project = self.store.load_unlocked(project_id)
            if not (project.plan_mode or project.reconciliation_mode):
                raise ValueError(
                    "Cannot ask clarifying questions outside Plan or Reconciliation mode"
                )
            active_message.questions = [item.model_copy(deep=True) for item in items]
            for existing in project.messages:
                if existing.id == active_message.id:
                    existing.questions = [item.model_copy(deep=True) for item in items]
                    break
            self.store.save_unlocked(project)

        await self.ws_hub.broadcast(
            project_id,
            {
                "type": "chat.questions",
                "nodeId": active_message.node_id,
                "messageId": active_message.id,
                "questions": [item.model_dump(mode="json", by_alias=True) for item in items],
            },
        )
        return items

    async def record_plan_saved(
        self,
        project_id: str,
        scope: str | None,
        title: str,
        markdown: str,
        *,
        message_override: ChatMessage | None = None,
    ) -> Plan:
        cleaned_title = title.strip()
        cleaned_markdown = markdown.strip()
        if not cleaned_title or not cleaned_markdown:
            raise ValueError("Plan title and markdown cannot be empty")

        active_message = message_override
        if active_message is None:
            target = self._find_active_client_slot(project_id, scope)
            if target is not None and target.client is not None:
                active_message = target.client.get_active_message()
        if active_message is None:
            raise ValueError("No active chat message to attach plan")

        async with self.store.get_lock(project_id):
            project = self.store.load_unlocked(project_id)
            if not project.plan_mode:
                raise ValueError("Cannot save a plan outside Plan mode")
            prev_version = max(
                (item.plan.version for item in project.messages if item.plan is not None),
                default=0,
            )
            plan = Plan(
                id=f"plan-{uuid4().hex[:10]}",
                title=cleaned_title,
                markdown=cleaned_markdown,
                version=prev_version + 1,
                status="draft",
            )
            for existing in project.messages:
                if (
                    existing.id != active_message.id
                    and existing.plan is not None
                    and existing.plan.status == "draft"
                ):
                    existing.plan.status = "superseded"
            active_message.plan = plan.model_copy(deep=True)
            for existing in project.messages:
                if existing.id == active_message.id:
                    existing.plan = plan.model_copy(deep=True)
                    break
            project.active_plan_id = plan.id
            project.grill_active = False
            self.store.save_unlocked(project)

        await self.ws_hub.broadcast(
            project_id,
            {
                "type": "chat.plan",
                "nodeId": active_message.node_id,
                "messageId": active_message.id,
                "plan": plan.model_dump(mode="json", by_alias=True),
                "activePlanId": plan.id,
            },
        )
        return plan

    async def record_reconciliation_saved(
        self,
        project_id: str,
        scope: str | None,
        title: str,
        markdown: str,
        *,
        summary: str = "",
        message_override: ChatMessage | None = None,
    ) -> Reconciliation:
        cleaned_title = title.strip()
        cleaned_markdown = markdown.strip()
        cleaned_summary = summary.strip()
        if not cleaned_title or not cleaned_markdown:
            raise ValueError("Reconciliation title and markdown cannot be empty")

        active_message = message_override
        if active_message is None:
            target = self._find_active_client_slot(project_id, scope)
            if target is not None and target.client is not None:
                active_message = target.client.get_active_message()
        if active_message is None:
            raise ValueError("No active chat message to attach reconciliation summary")

        async with self.store.get_lock(project_id):
            project = self.store.load_unlocked(project_id)
            if not project.reconciliation_mode:
                raise ValueError("Cannot save a reconciliation summary outside Reconciliation mode")
            prev_version = max(
                (
                    item.reconciliation.version
                    for item in project.messages
                    if item.reconciliation is not None
                ),
                default=0,
            )
            pending_change_count = sum(
                1 for c in project.pending_changes if c.status != "rejected"
            )
            doc = Reconciliation(
                id=f"rec-{uuid4().hex[:10]}",
                title=cleaned_title,
                summary=cleaned_summary,
                markdown=cleaned_markdown,
                version=prev_version + 1,
                status="pending",
                pending_change_count=pending_change_count,
            )
            for existing in project.messages:
                if (
                    existing.id != active_message.id
                    and existing.reconciliation is not None
                    and existing.reconciliation.status == "pending"
                ):
                    existing.reconciliation.status = "superseded"
            active_message.reconciliation = doc.model_copy(deep=True)
            for existing in project.messages:
                if existing.id == active_message.id:
                    existing.reconciliation = doc.model_copy(deep=True)
                    break
            project.reconciliation_mode = True
            project.active_reconciliation_id = doc.id
            self.store.save_unlocked(project)

        await self.ws_hub.broadcast(
            project_id,
            {
                "type": "chat.reconciliation",
                "nodeId": active_message.node_id,
                "messageId": active_message.id,
                "reconciliation": doc.model_dump(mode="json", by_alias=True),
                "activeReconciliationId": doc.id,
            },
        )
        return doc

    async def _reap_session(self, session: _ManagedSession) -> None:
        conn = session.conn
        proc = session.process
        stderr_task = session.stderr_task

        session.conn = None
        session.process = None
        session.session_id = None
        session.stderr_task = None
        session.active_node_id = None
        session.active_message_id = None
        session.agent_id = None
        session.agent_fingerprint = None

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

    async def _ensure_session_started(
        self,
        session: _ManagedSession,
        *,
        agent_id: str,
        agent_fingerprint: str,
    ) -> None:
        if (
            session.conn is not None
            and session.process is not None
            and session.process.returncode is None
            and session.session_id is not None
            and session.client is not None
            and session.agent_id == agent_id
            and session.agent_fingerprint == agent_fingerprint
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

        conn = connect_to_agent(cast(Client, client), process.stdin, process.stdout)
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
            session.agent_id = agent_id
            session.agent_fingerprint = agent_fingerprint
        except Exception:
            await self._reap_session(session)
            raise

    async def _persist_chat_message(
        self,
        project_id: str,
        message: ChatMessage,
        *,
        sync_node_prompt: bool = False,
        save_checkpoint: bool = False,
    ) -> Project:
        async with self.store.get_lock(project_id):
            project = self.store.load_unlocked(project_id)
            if save_checkpoint:
                self.store.save_message_checkpoint_unlocked(project, message.id)
            if sync_node_prompt and message.node_id is not None:
                matched_committed = False
                for node in project.nodes:
                    if node.id == message.node_id:
                        node.prompt = message.prompt
                        matched_committed = True
                        break
                if not matched_committed:
                    for change in project.pending_changes:
                        if change.status == "rejected" or change.op != "create_node":
                            continue
                        payload_id = change.payload.get("id")
                        if change.target_id == message.node_id or payload_id == message.node_id:
                            change.payload["prompt"] = message.prompt
                            break
            for idx, existing in enumerate(project.messages):
                if existing.id == message.id:
                    project.messages[idx] = message.model_copy(deep=True)
                    break
            else:
                project.messages.append(message.model_copy(deep=True))
            return self.store.save_unlocked(project)

    async def _start_chat_message_unlocked(
        self,
        project_id: str,
        node_id: str | None,
        cleaned_prompt: str,
        *,
        isolated_session: bool | None = None,
        answered_message_id: str | None = None,
        question_answers: list[QuestionAnswer] | None = None,
        approved_plan: Plan | None = None,
    ) -> tuple[
        Project,
        ChatMessage,
        str,
        str,
        Plan | None,
        Reconciliation | None,
        list[str],
        set[str],
        bool,
        bool,
    ]:
        async with self.store.get_lock(project_id):
            project = self.store.load_unlocked(project_id)
            agent = await self.agent_store.resolve_agent(project.agent_id)
            if node_id is not None:
                node, _ = _find_node_for_prompt(project, node_id)
                if node is None:
                    raise EntityNotFoundError(
                        f"Node '{node_id}' not found in project '{project_id}'"
                    )
                use_isolated = (
                    node.isolated_session if isolated_session is None else bool(isolated_session)
                )
                scope = f"node:{node.id}" if use_isolated else "project"
                resolved_node_id: str | None = node.id
            else:
                scope = "project"
                resolved_node_id = None

            if approved_plan is not None:
                commands: list[str] = []
                body_text = cleaned_prompt
                chat_mode: ChatMode = "execute"
                next_plan_mode = False
                next_grill_active = False
                next_reconciliation_mode = False
            else:
                commands, parsed_body = parse_slash_commands(cleaned_prompt)
                body_text = parsed_body or cleaned_prompt
                if "grill-me" in commands:
                    chat_mode = "grill"
                    next_plan_mode = True
                    next_grill_active = True
                    next_reconciliation_mode = False
                elif "plan" in commands:
                    chat_mode = "plan"
                    next_plan_mode = True
                    next_grill_active = False
                    next_reconciliation_mode = False
                elif project.plan_mode:
                    chat_mode = "grill" if project.grill_active else "plan"
                    next_plan_mode = True
                    next_grill_active = project.grill_active
                    next_reconciliation_mode = False
                elif len(project.nodes) > 0:
                    chat_mode = "reconcile"
                    next_plan_mode = False
                    next_grill_active = False
                    next_reconciliation_mode = True
                else:
                    chat_mode = "execute"
                    next_plan_mode = False
                    next_grill_active = False
                    next_reconciliation_mode = False

            answered_target: ChatMessage | None = None
            if answered_message_id is not None:
                answered_target = next(
                    (item for item in project.messages if item.id == answered_message_id),
                    None,
                )
                if answered_target is None:
                    raise EntityNotFoundError(
                        f"Question message '{answered_message_id}' not found"
                    )

            stored_prompt = "" if approved_plan is not None else cleaned_prompt
            chat_message = ChatMessage(
                id=f"msg-{uuid4().hex[:10]}",
                node_id=resolved_node_id,
                session_scope=scope,
                prompt=stored_prompt,
                status="running",
                can_revert=True,
                mode=chat_mode,
                commands=commands,
                agent_id=agent.id,
                agent_name=agent.name,
            )

            self.store.save_message_checkpoint_unlocked(project, chat_message.id)

            started_fresh_reconciliation = False
            if next_reconciliation_mode:
                if not project.reconciliation_mode or not project.reconciliation_baseline_id:
                    baseline_id = f"recbase-{uuid4().hex[:10]}"
                    self.store.save_reconciliation_baseline_unlocked(project, baseline_id)
                    project.reconciliation_baseline_id = baseline_id
                    started_fresh_reconciliation = True
            elif project.reconciliation_mode:
                project.active_reconciliation_id = None
                project.reconciliation_baseline_id = None

            project.plan_mode = next_plan_mode
            project.grill_active = next_grill_active
            project.reconciliation_mode = next_reconciliation_mode
            mutated_prior_message = False

            if approved_plan is not None:
                for item in project.messages:
                    if item.plan is not None and item.plan.id == approved_plan.id:
                        item.plan.status = "approved"
                        mutated_prior_message = True
                project.active_plan_id = None

            if answered_target is not None and question_answers is not None:
                answered_target.question_answers = [
                    ans.model_copy(deep=True) for ans in question_answers
                ]
                answered_target.answered_by_entry_id = chat_message.id
                mutated_prior_message = True

            if chat_message.node_id is not None and chat_message.prompt:
                matched_committed = False
                for committed_node in project.nodes:
                    if committed_node.id == chat_message.node_id:
                        committed_node.prompt = chat_message.prompt
                        matched_committed = True
                        break
                if not matched_committed:
                    for change in project.pending_changes:
                        if change.status == "rejected" or change.op != "create_node":
                            continue
                        payload_id = change.payload.get("id")
                        if (
                            change.target_id == chat_message.node_id
                            or payload_id == chat_message.node_id
                        ):
                            change.payload["prompt"] = chat_message.prompt
                            break

            active_plan_doc: Plan | None = None
            if next_plan_mode and project.active_plan_id:
                for item in project.messages:
                    if item.plan is not None and item.plan.id == project.active_plan_id:
                        active_plan_doc = item.plan.model_copy(deep=True)
                        break

            active_reconciliation_doc: Reconciliation | None = None
            if next_reconciliation_mode and project.active_reconciliation_id:
                for item in project.messages:
                    if (
                        item.reconciliation is not None
                        and item.reconciliation.id == project.active_reconciliation_id
                    ):
                        active_reconciliation_doc = item.reconciliation.model_copy(deep=True)
                        break

            consumed_notes = list(project.pending_context_notes)
            project.pending_context_notes = []
            pending_ids_before = {c.id for c in project.pending_changes}

            project.messages.append(chat_message.model_copy(deep=True))
            saved_project = self.store.save_unlocked(project)
            return (
                saved_project,
                chat_message,
                scope,
                body_text,
                active_plan_doc,
                active_reconciliation_doc,
                consumed_notes,
                pending_ids_before,
                started_fresh_reconciliation,
                mutated_prior_message,
            )

    async def run_chat_turn(
        self,
        project_id: str,
        node_id: str | None,
        prompt_text: str,
        *,
        isolated_session: bool | None = None,
        canvas_view: str = "hierarchy",
        answered_message_id: str | None = None,
        question_answers: list[QuestionAnswer] | None = None,
        approved_plan: Plan | None = None,
    ) -> ChatMessage:
        cleaned_prompt = prompt_text.strip()
        if not cleaned_prompt:
            raise ValueError("Prompt text cannot be empty")

        (
            started_project,
            chat_message,
            scope,
            body_text,
            active_plan_doc,
            active_reconciliation_doc,
            consumed_notes,
            pending_ids_before,
            started_fresh_reconciliation,
            mutated_prior_message,
        ) = await self._start_chat_message_unlocked(
            project_id,
            node_id,
            cleaned_prompt,
            isolated_session=isolated_session,
            answered_message_id=answered_message_id,
            question_answers=question_answers,
            approved_plan=approved_plan,
        )
        resolved_node_id = chat_message.node_id
        self._active_project_turns[project_id] = self._active_project_turns.get(project_id, 0) + 1
        try:
            if mutated_prior_message:
                await self.ws_hub.broadcast(
                    project_id,
                    {
                        "type": "project.updated",
                        "project": started_project.model_dump(mode="json", by_alias=True),
                    },
                )
            await self.ws_hub.broadcast(
                project_id,
                {
                    "type": "chat.message_started",
                    "nodeId": chat_message.node_id,
                    "messageId": chat_message.id,
                    "sessionScope": chat_message.session_scope,
                    "prompt": chat_message.prompt,
                    "message": chat_message.model_dump(mode="json", by_alias=True),
                    "createdAt": chat_message.created_at,
                    "planMode": started_project.plan_mode,
                    "activePlanId": started_project.active_plan_id,
                    "grillActive": started_project.grill_active,
                    "reconciliationMode": started_project.reconciliation_mode,
                    "activeReconciliationId": started_project.active_reconciliation_id,
                },
            )

            session = self._get_or_create_slot(project_id, scope)
            async with session.lock:
                try:
                    fresh_project = await self.store.get_project(project_id)
                    active_agent = await self.agent_store.resolve_agent(fresh_project.agent_id)
                    agent_fingerprint = compute_agent_fingerprint(active_agent)
                    chat_message.agent_id = active_agent.id
                    chat_message.agent_name = active_agent.name
                    await self._ensure_session_started(
                        session,
                        agent_id=active_agent.id,
                        agent_fingerprint=agent_fingerprint,
                    )
                    assert session.client is not None
                    assert session.conn is not None
                    assert session.session_id is not None

                    if resolved_node_id is not None:
                        found_fresh, is_proposed = _find_node_for_prompt(
                            fresh_project, resolved_node_id
                        )
                        fresh_node: GraphNode | None = found_fresh
                    else:
                        fresh_node = None
                        is_proposed = False
                    envelope = build_prompt_envelope(
                        fresh_project,
                        fresh_node,
                        body_text,
                        canvas_view=canvas_view,
                        is_proposed=is_proposed,
                        chat_mode=chat_message.mode,
                        active_plan=active_plan_doc,
                        approved_plan=approved_plan,
                        active_reconciliation=active_reconciliation_doc,
                        context_notes=consumed_notes,
                        agent=active_agent,
                    )

                    session.active_message_id = chat_message.id
                    session.active_node_id = resolved_node_id
                    if scope == "project":
                        if resolved_node_id is not None:
                            self._active_source_nodes[project_id] = resolved_node_id
                        else:
                            self._active_source_nodes.pop(project_id, None)
                    session.client.begin_turn(
                        chat_message,
                        plan_mode=started_project.plan_mode,
                        chat_mode=chat_message.mode,
                    )

                    response = await session.conn.prompt(
                        session_id=session.session_id,
                        prompt=[TextContentBlock(text=envelope, type="text")],
                    )
                    if getattr(response, "usage", None) is not None:
                        resp_usage = response.usage
                        assert resp_usage is not None
                        prev = chat_message.context_usage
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
                        chat_message.context_usage = ContextUsage(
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
                                "type": "chat.usage",
                                "nodeId": chat_message.node_id,
                                "messageId": chat_message.id,
                                "usage": chat_message.context_usage.model_dump(
                                    mode="json",
                                    by_alias=True,
                                ),
                            },
                        )
                    if (
                        response.stop_reason != "cancelled"
                        and started_project.plan_mode
                        and chat_message.mode == "plan"
                        and chat_message.plan is None
                        and not chat_message.questions
                    ):
                        is_plan_prose, inferred_title = _looks_like_markdown_plan(
                            chat_message.response
                        )
                        if is_plan_prose:
                            await self.record_plan_saved(
                                project_id,
                                scope,
                                inferred_title or "Architecture Plan",
                                chat_message.response,
                                message_override=chat_message,
                            )
                    if (
                        response.stop_reason != "cancelled"
                        and chat_message.mode == "reconcile"
                        and chat_message.reconciliation is None
                        and not chat_message.questions
                    ):
                        latest_project = await self.store.get_project(project_id)
                        added_pending = {
                            c.id for c in latest_project.pending_changes
                        } - pending_ids_before
                        active_pending = [
                            c for c in latest_project.pending_changes if c.status != "rejected"
                        ]
                        if added_pending or (
                            not started_fresh_reconciliation and active_pending
                        ):
                            fb_title, fb_summary, fb_md = _build_fallback_reconciliation_content(
                                active_pending,
                                chat_message.response,
                            )
                            await self.record_reconciliation_saved(
                                project_id,
                                scope,
                                fb_title,
                                fb_md,
                                summary=fb_summary,
                                message_override=chat_message,
                            )
                        elif started_fresh_reconciliation and not active_pending:
                            async with self.store.get_lock(project_id):
                                clean_project = self.store.load_unlocked(project_id)
                                stale_baseline = clean_project.reconciliation_baseline_id
                                clean_project.reconciliation_mode = False
                                clean_project.active_reconciliation_id = None
                                clean_project.reconciliation_baseline_id = None
                                self.store.save_unlocked(clean_project)
                                self.store.unlink_reconciliation_baseline(
                                    project_id, stale_baseline
                                )
                            chat_message.mode = "execute"
                    chat_message.status = (
                        "cancelled" if response.stop_reason == "cancelled" else "completed"
                    )
                except asyncio.CancelledError:
                    chat_message.status = "cancelled"
                    if session.conn is not None and session.session_id is not None:
                        with suppress(Exception):
                            await asyncio.wait_for(
                                session.conn.cancel(session.session_id),
                                timeout=_SHUTDOWN_CONN_TIMEOUT,
                            )
                except Exception as exc:
                    chat_message.status = "error"
                    chat_message.error = str(exc)
                    if session.process is None or session.process.returncode is not None:
                        await self._reap_session(session)
                finally:
                    if session.client is not None:
                        session.client.end_turn()
                    session.active_message_id = None
                    session.active_node_id = None
                    if (
                        scope == "project"
                        and resolved_node_id is not None
                        and self._active_source_nodes.get(project_id) == resolved_node_id
                    ):
                        self._active_source_nodes.pop(project_id, None)

                    persisted_project: Project | None = None
                    with suppress(ProjectNotFoundError, Exception):
                        persisted_project = await self._persist_chat_message(
                            project_id,
                            chat_message,
                            sync_node_prompt=True,
                        )

                    await self.ws_hub.broadcast(
                        project_id,
                        {
                            "type": "chat.message_finished",
                            "nodeId": chat_message.node_id,
                            "messageId": chat_message.id,
                            "status": chat_message.status,
                            "error": chat_message.error,
                            "message": chat_message.model_dump(mode="json", by_alias=True),
                            **(
                                {
                                    "planMode": persisted_project.plan_mode,
                                    "activePlanId": persisted_project.active_plan_id,
                                    "grillActive": persisted_project.grill_active,
                                    "reconciliationMode": persisted_project.reconciliation_mode,
                                    "activeReconciliationId": (
                                        persisted_project.active_reconciliation_id
                                    ),
                                }
                                if persisted_project is not None
                                else {}
                            ),
                        },
                    )
                    if chat_message.status == "error":
                        await self.ws_hub.broadcast(
                            project_id,
                            {
                                "type": "chat.error",
                                "nodeId": chat_message.node_id,
                                "messageId": chat_message.id,
                                "error": chat_message.error or "Chat message failed",
                            },
                        )
            return chat_message
        finally:
            remaining = self._active_project_turns.get(project_id, 0) - 1
            if remaining > 0:
                self._active_project_turns[project_id] = remaining
            else:
                self._active_project_turns.pop(project_id, None)

    async def handle_chat_send(self, project_id: str, message: dict[str, Any]) -> None:
        raw_node_id = message.get("nodeId")
        if raw_node_id is None:
            resolved_node_id: str | None = None
        elif isinstance(raw_node_id, str):
            resolved_node_id = raw_node_id.strip() or None
        else:
            await self.ws_hub.broadcast(
                project_id,
                {"type": "chat.error", "error": "chat.send nodeId must be a string or null"},
            )
            return

        prompt_text = message.get("prompt")
        raw_isolated = message.get("isolatedSession")
        isolated = raw_isolated if isinstance(raw_isolated, bool) else None
        raw_view = message.get("canvasView")
        canvas_view = "connections" if raw_view == "connections" else "hierarchy"

        raw_answered_id = message.get("answeredEntryId")
        answered_message_id = (
            raw_answered_id.strip()
            if isinstance(raw_answered_id, str) and raw_answered_id.strip()
            else None
        )
        question_answers: list[QuestionAnswer] | None = None
        raw_answers = message.get("questionAnswers")
        if raw_answers is not None:
            if not isinstance(raw_answers, list):
                await self.ws_hub.broadcast(
                    project_id,
                    {"type": "chat.error", "error": "questionAnswers must be a list"},
                )
                return
            try:
                question_answers = [
                    QuestionAnswer.model_validate(item) for item in raw_answers
                ]
            except Exception as exc:
                await self.ws_hub.broadcast(
                    project_id,
                    {"type": "chat.error", "error": f"Invalid questionAnswers: {exc}"},
                )
                return

        if not isinstance(prompt_text, str) or not prompt_text.strip():
            await self.ws_hub.broadcast(
                project_id,
                {
                    "type": "chat.error",
                    "nodeId": resolved_node_id,
                    "error": "chat.send requires non-empty prompt text",
                },
            )
            return

        async def _runner() -> None:
            try:
                await self.run_chat_turn(
                    project_id,
                    resolved_node_id,
                    prompt_text,
                    isolated_session=isolated,
                    canvas_view=canvas_view,
                    answered_message_id=answered_message_id,
                    question_answers=question_answers,
                )
            except Exception as exc:
                await self.ws_hub.broadcast(
                    project_id,
                    {
                        "type": "chat.error",
                        "nodeId": resolved_node_id,
                        "error": str(exc),
                    },
                )

        task = asyncio.create_task(_runner())
        self._active_tasks.add(task)
        task.add_done_callback(self._active_tasks.discard)

    async def handle_plan_proceed(self, project_id: str, message: dict[str, Any]) -> None:
        raw_plan_id = message.get("planId")
        if not isinstance(raw_plan_id, str) or not raw_plan_id.strip():
            await self.ws_hub.broadcast(
                project_id,
                {"type": "chat.error", "error": "plan.proceed requires a valid planId"},
            )
            return
        plan_id = raw_plan_id.strip()

        if self.has_running_turn(project_id):
            await self.ws_hub.broadcast(
                project_id,
                {
                    "type": "chat.error",
                    "error": "Cannot proceed while a chat message is already running",
                },
            )
            return

        raw_node_id = message.get("nodeId")
        resolved_node_id = (
            raw_node_id.strip() or None
            if isinstance(raw_node_id, str)
            else None
        )
        raw_isolated = message.get("isolatedSession")
        isolated = raw_isolated if isinstance(raw_isolated, bool) else None
        raw_view = message.get("canvasView")
        canvas_view = "connections" if raw_view == "connections" else "hierarchy"

        try:
            project = await self.store.get_project(project_id)
        except Exception as exc:
            await self.ws_hub.broadcast(project_id, {"type": "chat.error", "error": str(exc)})
            return

        if not project.plan_mode or project.active_plan_id != plan_id:
            await self.ws_hub.broadcast(
                project_id,
                {"type": "chat.error", "error": f"Plan '{plan_id}' is not the active draft plan"},
            )
            return

        target_plan: Plan | None = None
        for item in project.messages:
            if (
                item.plan is not None
                and item.plan.id == plan_id
                and item.plan.status == "draft"
            ):
                target_plan = item.plan.model_copy(deep=True)
                break
        if target_plan is None:
            await self.ws_hub.broadcast(
                project_id,
                {"type": "chat.error", "error": f"Active draft plan '{plan_id}' not found"},
            )
            return

        async def _runner() -> None:
            try:
                await self.run_chat_turn(
                    project_id,
                    resolved_node_id,
                    f"Proceed with plan: {target_plan.title}",
                    isolated_session=isolated,
                    canvas_view=canvas_view,
                    approved_plan=target_plan,
                )
            except Exception as exc:
                await self.ws_hub.broadcast(
                    project_id,
                    {
                        "type": "chat.error",
                        "nodeId": resolved_node_id,
                        "error": str(exc),
                    },
                )

        task = asyncio.create_task(_runner())
        self._active_tasks.add(task)
        task.add_done_callback(self._active_tasks.discard)

    async def handle_chat_cancel(self, project_id: str, message: dict[str, Any]) -> None:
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
        session = self._sessions.pop((project_id, f"node:{node_id}"), None)
        if session is not None:
            await self._reap_session(session)

    async def invalidate_agent_sessions(self, agent_id: str) -> None:
        matching_keys = [
            key
            for key, session in list(self._sessions.items())
            if session.agent_id == agent_id
            and session.active_message_id is None
            and not session.lock.locked()
        ]
        for key in matching_keys:
            session = self._sessions.pop(key, None)
            if session is not None:
                await self._reap_session(session)

    async def invalidate_project_idle_sessions(self, project_id: str) -> None:
        matching_keys = [
            key
            for key, session in list(self._sessions.items())
            if key[0] == project_id
            and session.active_message_id is None
            and not session.lock.locked()
        ]
        for key in matching_keys:
            session = self._sessions.pop(key, None)
            if session is not None:
                await self._reap_session(session)

    async def close_project_sessions(self, project_id: str) -> None:
        keys = [key for key in self._sessions if key[0] == project_id]
        self._active_source_nodes.pop(project_id, None)
        for key in keys:
            session = self._sessions.pop(key, None)
            if session is not None:
                await self._reap_session(session)

    async def shutdown(self) -> None:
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
