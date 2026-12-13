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
from dashkit.models import (
    AskQuestionPayload,
    GraphNode,
    PlanDocument,
    Project,
    PromptEntry,
    QuestionAnswer,
    QuestionItem,
    ReconciliationDocument,
    SessionContextUsage,
    StagedChange,
    ToolCallStatus,
    TurnMode,
)
from dashkit.staging import compute_projected_graph
from dashkit.store import EntityNotFoundError, ProjectNotFoundError, ProjectStore, find_root_node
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
    staged_changes: list[StagedChange],
    response_text: str,
) -> tuple[str, str, str]:
    count = len(staged_changes)
    title = f"Proposed Architecture Changes ({count})"
    lines = [f"Staged {count} preview change{'s' if count == 1 else ''}:", ""]
    for change in staged_changes:
        desc = change.summary.strip() or f"{change.op} on {change.target_id}"
        lines.append(f"- `{change.op}` (`{change.target_id}`): {desc}")
    cleaned_response = response_text.strip()
    if cleaned_response:
        lines.extend(["", cleaned_response])
    summary = "; ".join(
        (change.summary.strip() or f"{change.op} {change.target_id}")
        for change in staged_changes[:3]
    )
    if count > 3:
        summary = f"{summary} (+{count - 3} more)"
    return title, summary, "\n".join(lines)


_HIERARCHY_MODELING_RULES = (
    "- `parent_id` represents real codebase/module ownership and ownership-first composition "
    "at natural depth (typically 3-5 levels), NOT flat feature or category buckets under root.",
    "- Frontend / UI apps: `App Shell` (or the top-level layout root) owns its layout regions "
    "(`Sidebar`, `Header`, `Main Workspace`, `Drawer`, `Toasts`), and layout/router regions own "
    "the views, sections, and widgets they mount (e.g. `Root -> App Shell -> Main Workspace -> "
    "Overview View -> KPI Strip -> Throughput Card`). Cross-cutting non-UI modules "
    "(`Data & State`, `Auth & RBAC`) sit as siblings of `App Shell` under the root.",
    "- Backend services & full-stack monorepos: nest as `Root -> Deployable App / Service / "
    "Package -> Domain Module / Router / Subsystem -> Handler / Worker / Store`.",
    "- External / pre-existing systems: group third-party or upstream infrastructure under one "
    "dedicated sibling branch under root (e.g. `External Services`) at boundary level only — "
    "never invent speculative internals inside external systems.",
    "- Natural depth & readable fan-out: nest as deep as real ownership requires, stop at "
    "meaningful cohesive components rather than splitting trivial primitives, and keep "
    "per-parent fan-out readable (~2-6 direct children when a natural intermediate layout "
    "region or module owner exists — do not dump 8-10 peer feature buckets directly under root).",
    "- Reparenting: when reorganizing an existing graph, prefer "
    "`stage_update_node(node_id=..., parent_id=...)` to move existing nodes or subtrees "
    "rather than deleting and recreating them.",
)

_FLOW_EDGE_RULES = (
    "- Direct every `relation` (Flow) edge along `producer/sender -> consumer/receiver` "
    "(e.g. Gateway -> Dashboard for pushed telemetry). For genuinely two-way links, stage both "
    "directed relation edges with distinct labels.",
    "- Wire `relation` edges directly at the true producer/consumer level down to functional "
    "subcomponents and leaf nodes too — never leave leaf subcomponents (such as individual "
    "charts, KPI cards, tables, panels, or handlers) disconnected from runtime data flows while "
    "only connecting their parent container. Connect each subcomponent directly to the specific "
    "data store, service, API, parent dispatcher, or peer it actually reads from or writes to "
    'using concise 2-4 word labels (e.g. "error breakdown series", "live throughput points", '
    '"HTTP API"), without speculative cross-wiring onto unrelated components.',
    "- Avoid redundant roll-ups onto pure layout wrappers (`App Shell`, `Main Workspace`, "
    "`Overview View`, etc.) — skip wiring leaf data flows onto structural wrappers unless the "
    "wrapper itself consumes state or enforces guards (e.g. `RBAC Guard -> Workspace Router`, "
    "`Sidebar Navigation -> Workspace Router`).",
)

_METADATA_RULES = (
    '- Keep `kind="component"` (never `"container"` or `"system"`). `container_type` '
    "(`frontend`, `service`, `database`, `queue`, `external`) is optional metadata only — "
    "never let it dictate hierarchy levels or flatten ownership.",
)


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
    diagram_view: str = "architecture",
    is_proposed: bool = False,
    turn_mode: TurnMode = "execute",
    active_plan: PlanDocument | None = None,
    approved_plan: PlanDocument | None = None,
    active_reconciliation: ReconciliationDocument | None = None,
    context_notes: list[str] | None = None,
) -> str:
    view = "graph" if diagram_view == "graph" else "architecture"
    proj_nodes, proj_edges = compute_projected_graph(project)
    nodes_by_id = {n.id: n for n in proj_nodes}
    root_node = find_root_node(proj_nodes)

    base_title = (
        "Components Diagram (Ownership hierarchy view)"
        if view == "architecture"
        else "Full Component Graph"
    )

    if node is None and not proj_nodes:
        view_title = f"{base_title} (Empty Project — Initial Architecture)"
        view_rules = [
            "- The graph is currently EMPTY (no nodes exist yet).",
            "- First call `stage_create_node` with `parent_id` omitted (`None`) to stage ONE "
            "root component representing the primary application, product, or system requested "
            "by the user.",
            "- Beneath that root, attach top-level owned boundaries (e.g. `App Shell`, "
            "`Data & State`, `Auth & RBAC`, or deployable services/packages) and an optional "
            "`External Services` branch, then nest layout regions, mounted views, modules, "
            "and cohesive leaves to natural ownership depth.",
            *_METADATA_RULES,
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
            top_rules = [
                f"- A single root component {target.id!r} ({target.name}) already exists; "
                "do NOT stage another parentless root node unless explicitly asked to "
                "replace it.",
                f"- Attach top-level owned boundaries or `External Services` directly under "
                f"{target.id!r} (`parent_id={target.id!r}`), and nest views, modules, and "
                "widgets beneath their real layout or module owners at natural depth rather "
                "than flattening peer components under root.",
                *_METADATA_RULES,
            ]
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
                *_METADATA_RULES,
                f"- Always pass source_node_id={target.id!r} when calling staging tools.",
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
                ["- status: proposed (staged, awaiting acceptance)"]
                if node is not None and is_proposed
                else []
            ),
            "Direct Neighbors:",
            *neighbor_lines,
            *(["Current Hierarchy Tree:", *tree_lines] if tree_lines else []),
        ]

    if turn_mode == "grill":
        mode_rules = [
            "ACTIVE MODE — STRICT PLAN/GRILL MODE (READ-ONLY):",
            "- All `stage_*` mutation tools are BLOCKED in this mode. NEVER attempt to stage "
            "nodes or edges yet.",
            "- Use ONLY `get_graph`, `ask_question`, and `save_plan`.",
            "- Interview the user to resolve architectural and ownership ambiguities one decision "
            "at a time using `ask_question` (1 focused question per turn, 2-5 concise options, "
            "placing your recommended option first prefixed with `(Recommended)`). Clarify layout "
            "and module ownership boundaries (how `App Shell` / layout regions own views or how "
            "apps/modules split) alongside transport, auth, and state when ambiguous.",
            "- After calling `ask_question`, end your turn right away with a brief 1-line note "
            "so the user can click an option on the interactive card.",
            "- Once aligned, call `save_plan(title=..., markdown=...)` with a Markdown plan "
            "opening with an explicit **indented `parent -> child` hierarchy tree** at full "
            "ownership depth (showing root, owned boundaries, layout regions, mounted views, "
            "modules, cohesive leaves, and any `External Services` branch), followed by concise "
            "component specs and directed relation flows (including subcomponent-level data flows, "
            "skipping redundant roll-ups on pure layout wrappers). Keep your final chat reply to "
            "a concise 1-sentence note.",
        ]
    elif turn_mode == "plan":
        mode_rules = [
            "ACTIVE MODE — STRICT PLAN MODE (READ-ONLY):",
            "- All `stage_*` mutation tools are BLOCKED until the user clicks Proceed. NEVER "
            "call `stage_create_node`, `stage_update_node`, `stage_delete_node`, "
            "`stage_connect_nodes`, or `stage_disconnect_nodes`.",
            "- Use ONLY `get_graph`, `save_plan`, and (only when a critical ambiguity blocks "
            "planning) `ask_question`.",
            "- Draft or revise the architecture plan by calling `save_plan(title=..., "
            "markdown=...)` with Markdown opening with an explicit **indented `parent -> child` "
            "hierarchy tree** at full ownership depth (showing root, owned boundaries, layout "
            "regions, mounted views, modules, cohesive leaves, and any `External Services` "
            "branch), followed by concise component specs and directed data flows (including ",
            "subcomponent-level flows, skipping redundant roll-ups on pure layout wrappers).",
            "- When `save_plan` succeeds, Dashkit renders the Plan card with a Proceed button "
            "automatically — do NOT repeat the full Markdown plan in chat prose; summarize your "
            "update in 1 concise sentence.",
        ]
    elif turn_mode == "reconcile":
        mode_rules = [
            "ACTIVE MODE — INTERACTIVE MODIFICATION & RECONCILIATION:",
            "- Start by calling `get_graph` to inspect the full committed + staged graph.",
            "- If the user is asking a pure read-only question with NO modification intent, "
            "answer concisely in plain prose without calling `stage_*` or `save_reconciliation`.",
            "- When modifying the committed graph:",
            "  1. Stage preview diffs immediately via `stage_*` (`stage_create_node`, "
            "`stage_update_node`, `stage_delete_node`, `stage_connect_nodes`, "
            "`stage_disconnect_nodes`) and remove superseded/unwanted preview diffs via "
            "`unstage_changes(change_ids=[...])` so the user sees dashed diffs live on the "
            "canvas and Diff panel. Use `stage_update_node(node_id=..., parent_id=...)` to "
            "reparent or reorganize existing nodes and subtrees rather than deleting and "
            "recreating them.",
            "  2. If scope, ripple effects across sibling/connected nodes, or architectural "
            "trade-offs need alignment, call `ask_question` with 1 focused question (2-5 "
            "choices, `(Recommended)` first) and end your turn with a brief 1-line note.",
            "  3. Once aligned (or immediately if the modification is unambiguous), call "
            "`save_reconciliation(title=..., summary=..., markdown=...)` detailing every "
            "staged change and cascading impact. Do NOT repeat the full Markdown diff in "
            "chat prose; end with a concise 1-sentence note.",
            *view_rules,
        ]
    else:
        mode_rules = [
            "STRICT RULES:",
            "- Use ONLY the `dashkit` MCP tools (`get_graph`, `stage_create_node`, "
            "`stage_update_node`, `stage_delete_node`, `stage_connect_nodes`, "
            "`stage_disconnect_nodes`, `unstage_changes`) to inspect and propose changes.",
            *view_rules,
        ]

    extra_sections: list[str] = []
    if context_notes:
        extra_sections.extend(
            [
                "",
                "Recent User Decisions Since Last Turn:",
                *(f"- {note}" for note in context_notes),
            ]
        )
    if turn_mode == "reconcile" and project.staged_changes:
        extra_sections.extend(
            [
                "",
                "Current Staged Preview Diffs:",
                *(
                    f"- {c.id} [{c.status}] {c.op} target={c.target_id}: "
                    f"{c.summary or '(no summary)'}"
                    for c in project.staged_changes
                ),
            ]
        )
    if turn_mode == "reconcile" and active_reconciliation is not None:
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
    if turn_mode in ("plan", "grill") and active_plan is not None:
        extra_sections.extend(
            [
                "",
                f"Current Plan (v{active_plan.version}: {active_plan.title}):",
                active_plan.markdown,
            ]
        )
    if turn_mode == "execute" and approved_plan is not None:
        extra_sections.extend(
            [
                "",
                f"Approved Architecture Plan (v{approved_plan.version}: {approved_plan.title}):",
                approved_plan.markdown,
                "",
                "The user approved this plan and clicked Proceed. Execute it now by staging "
                "the exact multi-level `parent_id` hierarchy from the plan's indented tree, "
                "all planned components and cohesive leaves, and all directed relation edges "
                "(including subcomponent-level data flows) via the `stage_*` MCP tools.",
            ]
        )

    return "\n".join(
        [
            "You are assisting inside Dashkit, a visual system architecture cockpit.",
            f"Active Diagram View: {view_title}",
            "- Dashkit runs in strict graph-only mode. NEVER read/write files or run "
            "shell/terminal commands.",
            "- Keep component names concise and scannable (2-4 words max, e.g. 'API Gateway', "
            "'KPI Strip', 'Document Table', 'SignalR Hub') — place technologies, parentheticals, "
            "and details in `description` or `tags`, never in `name`.",
            *_HIERARCHY_MODELING_RULES,
            *_FLOW_EDGE_RULES,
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
    active_entry_id: str | None = None


class SessionManager:
    def __init__(
        self,
        store: ProjectStore,
        ws_hub: WebSocketHub,
        internal_token: str,
        *,
        api_base_url: str | None = None,
        acp_cmd: list[str] | None = None,
    ) -> None:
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
        return self._active_source_nodes.get(project_id)

    def has_running_turn(self, project_id: str) -> bool:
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
    ) -> list[QuestionItem]:
        if not raw_questions:
            raise ValueError("ask_question requires at least one question")
        target = self._find_active_client_slot(project_id, scope)
        if target is None or target.client is None:
            raise ValueError("No active agent turn to attach clarifying questions")
        active_entry = target.client.get_active_entry()
        if active_entry is None:
            raise ValueError("No active prompt entry for clarifying questions")

        items = [
            QuestionItem(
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
            active_entry.questions = [item.model_copy(deep=True) for item in items]
            for existing in project.prompt_history:
                if existing.id == active_entry.id:
                    existing.questions = [item.model_copy(deep=True) for item in items]
                    break
            self.store.save_unlocked(project)

        await self.ws_hub.broadcast(
            project_id,
            {
                "type": "agent.questions",
                "nodeId": active_entry.node_id,
                "entryId": active_entry.id,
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
        entry_override: PromptEntry | None = None,
    ) -> PlanDocument:
        cleaned_title = title.strip()
        cleaned_markdown = markdown.strip()
        if not cleaned_title or not cleaned_markdown:
            raise ValueError("Plan title and markdown cannot be empty")

        active_entry = entry_override
        if active_entry is None:
            target = self._find_active_client_slot(project_id, scope)
            if target is not None and target.client is not None:
                active_entry = target.client.get_active_entry()
        if active_entry is None:
            raise ValueError("No active agent turn to attach plan")

        async with self.store.get_lock(project_id):
            project = self.store.load_unlocked(project_id)
            if not project.plan_mode:
                raise ValueError("Cannot save a plan outside Plan mode")
            prev_version = max(
                (item.plan.version for item in project.prompt_history if item.plan is not None),
                default=0,
            )
            plan = PlanDocument(
                id=f"plan-{uuid4().hex[:10]}",
                title=cleaned_title,
                markdown=cleaned_markdown,
                version=prev_version + 1,
                status="draft",
            )
            for existing in project.prompt_history:
                if (
                    existing.id != active_entry.id
                    and existing.plan is not None
                    and existing.plan.status == "draft"
                ):
                    existing.plan.status = "superseded"
            active_entry.plan = plan.model_copy(deep=True)
            for existing in project.prompt_history:
                if existing.id == active_entry.id:
                    existing.plan = plan.model_copy(deep=True)
                    break
            project.active_plan_id = plan.id
            project.grill_active = False
            self.store.save_unlocked(project)

        await self.ws_hub.broadcast(
            project_id,
            {
                "type": "agent.plan",
                "nodeId": active_entry.node_id,
                "entryId": active_entry.id,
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
        entry_override: PromptEntry | None = None,
    ) -> ReconciliationDocument:
        cleaned_title = title.strip()
        cleaned_markdown = markdown.strip()
        cleaned_summary = summary.strip()
        if not cleaned_title or not cleaned_markdown:
            raise ValueError("Reconciliation title and markdown cannot be empty")

        active_entry = entry_override
        if active_entry is None:
            target = self._find_active_client_slot(project_id, scope)
            if target is not None and target.client is not None:
                active_entry = target.client.get_active_entry()
        if active_entry is None:
            raise ValueError("No active agent turn to attach reconciliation summary")

        async with self.store.get_lock(project_id):
            project = self.store.load_unlocked(project_id)
            if not project.reconciliation_mode:
                raise ValueError("Cannot save a reconciliation summary outside Reconciliation mode")
            prev_version = max(
                (
                    item.reconciliation.version
                    for item in project.prompt_history
                    if item.reconciliation is not None
                ),
                default=0,
            )
            staged_count = sum(1 for c in project.staged_changes if c.status != "rejected")
            doc = ReconciliationDocument(
                id=f"rec-{uuid4().hex[:10]}",
                title=cleaned_title,
                summary=cleaned_summary,
                markdown=cleaned_markdown,
                version=prev_version + 1,
                status="pending",
                staged_change_count=staged_count,
            )
            for existing in project.prompt_history:
                if (
                    existing.id != active_entry.id
                    and existing.reconciliation is not None
                    and existing.reconciliation.status == "pending"
                ):
                    existing.reconciliation.status = "superseded"
            active_entry.reconciliation = doc.model_copy(deep=True)
            for existing in project.prompt_history:
                if existing.id == active_entry.id:
                    existing.reconciliation = doc.model_copy(deep=True)
                    break
            project.reconciliation_mode = True
            project.active_reconciliation_id = doc.id
            self.store.save_unlocked(project)

        await self.ws_hub.broadcast(
            project_id,
            {
                "type": "agent.reconciliation",
                "nodeId": active_entry.node_id,
                "entryId": active_entry.id,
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
    ) -> Project:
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
            return self.store.save_unlocked(project)

    async def _start_prompt_turn_unlocked(
        self,
        project_id: str,
        node_id: str | None,
        cleaned_prompt: str,
        *,
        isolated_session: bool | None = None,
        answered_entry_id: str | None = None,
        question_answers: list[QuestionAnswer] | None = None,
        approved_plan: PlanDocument | None = None,
    ) -> tuple[
        Project,
        PromptEntry,
        str,
        str,
        PlanDocument | None,
        ReconciliationDocument | None,
        list[str],
        set[str],
        bool,
        bool,
    ]:
        async with self.store.get_lock(project_id):
            project = self.store.load_unlocked(project_id)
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
                turn_mode: TurnMode = "execute"
                next_plan_mode = False
                next_grill_active = False
                next_reconciliation_mode = False
            else:
                commands, parsed_body = parse_slash_commands(cleaned_prompt)
                body_text = parsed_body or cleaned_prompt
                if "grill-me" in commands:
                    turn_mode = "grill"
                    next_plan_mode = True
                    next_grill_active = True
                    next_reconciliation_mode = False
                elif "plan" in commands:
                    turn_mode = "plan"
                    next_plan_mode = True
                    next_grill_active = False
                    next_reconciliation_mode = False
                elif project.plan_mode:
                    turn_mode = "grill" if project.grill_active else "plan"
                    next_plan_mode = True
                    next_grill_active = project.grill_active
                    next_reconciliation_mode = False
                elif len(project.nodes) > 0:
                    turn_mode = "reconcile"
                    next_plan_mode = False
                    next_grill_active = False
                    next_reconciliation_mode = True
                else:
                    turn_mode = "execute"
                    next_plan_mode = False
                    next_grill_active = False
                    next_reconciliation_mode = False

            answered_target: PromptEntry | None = None
            if answered_entry_id is not None:
                answered_target = next(
                    (item for item in project.prompt_history if item.id == answered_entry_id),
                    None,
                )
                if answered_target is None:
                    raise EntityNotFoundError(
                        f"Question prompt entry '{answered_entry_id}' not found"
                    )

            stored_prompt = "" if approved_plan is not None else cleaned_prompt
            entry = PromptEntry(
                id=f"prm-{uuid4().hex[:10]}",
                node_id=resolved_node_id,
                session_scope=scope,
                prompt=stored_prompt,
                status="running",
                can_revert=True,
                mode=turn_mode,
                commands=commands,
            )

            self.store.save_prompt_checkpoint_unlocked(project, entry.id)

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
            mutated_prior_entry = False

            if approved_plan is not None:
                for item in project.prompt_history:
                    if item.plan is not None and item.plan.id == approved_plan.id:
                        item.plan.status = "approved"
                        mutated_prior_entry = True
                project.active_plan_id = None

            if answered_target is not None and question_answers is not None:
                answered_target.question_answers = [
                    ans.model_copy(deep=True) for ans in question_answers
                ]
                answered_target.answered_by_entry_id = entry.id
                mutated_prior_entry = True

            if entry.node_id is not None and entry.prompt:
                matched_committed = False
                for committed_node in project.nodes:
                    if committed_node.id == entry.node_id:
                        committed_node.prompt = entry.prompt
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

            active_plan_doc: PlanDocument | None = None
            if next_plan_mode and project.active_plan_id:
                for item in project.prompt_history:
                    if item.plan is not None and item.plan.id == project.active_plan_id:
                        active_plan_doc = item.plan.model_copy(deep=True)
                        break

            active_reconciliation_doc: ReconciliationDocument | None = None
            if next_reconciliation_mode and project.active_reconciliation_id:
                for item in project.prompt_history:
                    if (
                        item.reconciliation is not None
                        and item.reconciliation.id == project.active_reconciliation_id
                    ):
                        active_reconciliation_doc = item.reconciliation.model_copy(deep=True)
                        break

            consumed_notes = list(project.pending_context_notes)
            project.pending_context_notes = []
            staged_ids_before = {c.id for c in project.staged_changes}

            project.prompt_history.append(entry.model_copy(deep=True))
            saved_project = self.store.save_unlocked(project)
            return (
                saved_project,
                entry,
                scope,
                body_text,
                active_plan_doc,
                active_reconciliation_doc,
                consumed_notes,
                staged_ids_before,
                started_fresh_reconciliation,
                mutated_prior_entry,
            )

    async def run_prompt_turn(
        self,
        project_id: str,
        node_id: str | None,
        prompt_text: str,
        *,
        isolated_session: bool | None = None,
        diagram_view: str = "architecture",
        answered_entry_id: str | None = None,
        question_answers: list[QuestionAnswer] | None = None,
        approved_plan: PlanDocument | None = None,
    ) -> PromptEntry:
        cleaned_prompt = prompt_text.strip()
        if not cleaned_prompt:
            raise ValueError("Prompt text cannot be empty")

        (
            started_project,
            entry,
            scope,
            body_text,
            active_plan_doc,
            active_reconciliation_doc,
            consumed_notes,
            staged_ids_before,
            started_fresh_reconciliation,
            mutated_prior_entry,
        ) = await self._start_prompt_turn_unlocked(
            project_id,
            node_id,
            cleaned_prompt,
            isolated_session=isolated_session,
            answered_entry_id=answered_entry_id,
            question_answers=question_answers,
            approved_plan=approved_plan,
        )
        resolved_node_id = entry.node_id
        self._active_project_turns[project_id] = self._active_project_turns.get(project_id, 0) + 1
        try:
            if mutated_prior_entry:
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
                    "type": "agent.turn_started",
                    "nodeId": entry.node_id,
                    "entryId": entry.id,
                    "sessionScope": entry.session_scope,
                    "prompt": entry.prompt,
                    "entry": entry.model_dump(mode="json", by_alias=True),
                    "createdAt": entry.created_at,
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
                    await self._ensure_session_started(session)
                    assert session.client is not None
                    assert session.conn is not None
                    assert session.session_id is not None

                    fresh_project = await self.store.get_project(project_id)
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
                        diagram_view=diagram_view,
                        is_proposed=is_proposed,
                        turn_mode=entry.mode,
                        active_plan=active_plan_doc,
                        approved_plan=approved_plan,
                        active_reconciliation=active_reconciliation_doc,
                        context_notes=consumed_notes,
                    )

                    session.active_entry_id = entry.id
                    session.active_node_id = resolved_node_id
                    if scope == "project":
                        if resolved_node_id is not None:
                            self._active_source_nodes[project_id] = resolved_node_id
                        else:
                            self._active_source_nodes.pop(project_id, None)
                    session.client.begin_turn(
                        entry,
                        plan_mode=started_project.plan_mode,
                        turn_mode=entry.mode,
                    )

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
                    if (
                        response.stop_reason != "cancelled"
                        and started_project.plan_mode
                        and entry.mode == "plan"
                        and entry.plan is None
                        and not entry.questions
                    ):
                        is_plan_prose, inferred_title = _looks_like_markdown_plan(
                            entry.response
                        )
                        if is_plan_prose:
                            await self.record_plan_saved(
                                project_id,
                                scope,
                                inferred_title or "Architecture Plan",
                                entry.response,
                                entry_override=entry,
                            )
                    if (
                        response.stop_reason != "cancelled"
                        and entry.mode == "reconcile"
                        and entry.reconciliation is None
                        and not entry.questions
                    ):
                        latest_project = await self.store.get_project(project_id)
                        added_staged = {
                            c.id for c in latest_project.staged_changes
                        } - staged_ids_before
                        active_staged = [
                            c for c in latest_project.staged_changes if c.status != "rejected"
                        ]
                        if added_staged or (not started_fresh_reconciliation and active_staged):
                            fb_title, fb_summary, fb_md = _build_fallback_reconciliation_content(
                                active_staged,
                                entry.response,
                            )
                            await self.record_reconciliation_saved(
                                project_id,
                                scope,
                                fb_title,
                                fb_md,
                                summary=fb_summary,
                                entry_override=entry,
                            )
                        elif started_fresh_reconciliation and not active_staged:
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
                            entry.mode = "execute"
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

                    persisted_project: Project | None = None
                    with suppress(ProjectNotFoundError, Exception):
                        persisted_project = await self._persist_prompt_entry(
                            project_id,
                            entry,
                            sync_node_prompt=True,
                        )

                    await self.ws_hub.broadcast(
                        project_id,
                        {
                            "type": "agent.turn_finished",
                            "nodeId": entry.node_id,
                            "entryId": entry.id,
                            "status": entry.status,
                            "error": entry.error,
                            "entry": entry.model_dump(mode="json", by_alias=True),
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

        raw_answered_entry_id = message.get("answeredEntryId")
        answered_entry_id = (
            raw_answered_entry_id.strip()
            if isinstance(raw_answered_entry_id, str) and raw_answered_entry_id.strip()
            else None
        )
        question_answers: list[QuestionAnswer] | None = None
        raw_answers = message.get("questionAnswers")
        if raw_answers is not None:
            if not isinstance(raw_answers, list):
                await self.ws_hub.broadcast(
                    project_id,
                    {"type": "agent.error", "error": "questionAnswers must be a list"},
                )
                return
            try:
                question_answers = [
                    QuestionAnswer.model_validate(item) for item in raw_answers
                ]
            except Exception as exc:
                await self.ws_hub.broadcast(
                    project_id,
                    {"type": "agent.error", "error": f"Invalid questionAnswers: {exc}"},
                )
                return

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
            try:
                await self.run_prompt_turn(
                    project_id,
                    resolved_node_id,
                    prompt_text,
                    isolated_session=isolated,
                    diagram_view=diagram_view,
                    answered_entry_id=answered_entry_id,
                    question_answers=question_answers,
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

    async def handle_plan_proceed(self, project_id: str, message: dict[str, Any]) -> None:
        raw_plan_id = message.get("planId")
        if not isinstance(raw_plan_id, str) or not raw_plan_id.strip():
            await self.ws_hub.broadcast(
                project_id,
                {"type": "agent.error", "error": "plan.proceed requires a valid planId"},
            )
            return
        plan_id = raw_plan_id.strip()

        if self.has_running_turn(project_id):
            await self.ws_hub.broadcast(
                project_id,
                {
                    "type": "agent.error",
                    "error": "Cannot proceed while an agent turn is already running",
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
        raw_view = message.get("diagramView")
        diagram_view = "graph" if raw_view == "graph" else "architecture"

        try:
            project = await self.store.get_project(project_id)
        except Exception as exc:
            await self.ws_hub.broadcast(project_id, {"type": "agent.error", "error": str(exc)})
            return

        if not project.plan_mode or project.active_plan_id != plan_id:
            await self.ws_hub.broadcast(
                project_id,
                {"type": "agent.error", "error": f"Plan '{plan_id}' is not the active draft plan"},
            )
            return

        target_plan: PlanDocument | None = None
        for item in project.prompt_history:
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
                {"type": "agent.error", "error": f"Active draft plan '{plan_id}' not found"},
            )
            return

        async def _runner() -> None:
            try:
                await self.run_prompt_turn(
                    project_id,
                    resolved_node_id,
                    f"Proceed with plan: {target_plan.title}",
                    isolated_session=isolated,
                    diagram_view=diagram_view,
                    approved_plan=target_plan,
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
