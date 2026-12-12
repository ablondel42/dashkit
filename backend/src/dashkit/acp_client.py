"""ACP Client implementation enforcing strict graph-only permissions and WS streaming."""

import json
import re
from dataclasses import dataclass
from typing import Any

from acp import Client
from acp.schema import (
    AgentMessageChunk,
    AgentThoughtChunk,
    AllowedOutcome,
    ContentToolCallContent,
    CreateTerminalResponse,
    DeniedOutcome,
    EnvVariable,
    PermissionOption,
    ReadTextFileResponse,
    RequestPermissionResponse,
    TextContentBlock,
    ToolCallProgress,
    ToolCallStart,
    ToolCallUpdate,
    UsageUpdate,
    WriteTextFileResponse,
)

from dashkit.models import (
    PromptEntry,
    SessionContextUsage,
    ToolCallRecord,
    ToolCallStatus,
    TurnMode,
)
from dashkit.ws_hub import WebSocketHub

DASHKIT_READ_TOOL_NAMES = frozenset({"get_graph"})
DASHKIT_STAGE_TOOL_NAMES = frozenset(
    {
        "stage_create_node",
        "stage_update_node",
        "stage_delete_node",
        "stage_connect_nodes",
        "stage_disconnect_nodes",
        "unstage_changes",
    }
)
DASHKIT_PLAN_TOOL_NAMES = frozenset({"ask_question", "save_plan"})
DASHKIT_RECONCILE_TOOL_NAMES = frozenset({"save_reconciliation"})
DASHKIT_MCP_TOOL_NAMES = (
    DASHKIT_READ_TOOL_NAMES
    | DASHKIT_STAGE_TOOL_NAMES
    | DASHKIT_PLAN_TOOL_NAMES
    | DASHKIT_RECONCILE_TOOL_NAMES
)
_DASHKIT_PREFIXES = (
    "dashkit:",
    "dashkit/",
    "dashkit.",
    "dashkit__",
    "mcp__dashkit__",
    "mcp_dashkit_",
)
_TOOL_SEGMENT_SPLIT_RE = re.compile(r"[:/.]|__")
_DENIED_MESSAGE = "Denied: Dashkit runs in strict graph-only mode"
_PLAN_MODE_DENIED_MESSAGE = (
    "Denied: Currently in Plan mode. Use save_plan or ask_question until the user clicks Proceed."
)
_RECONCILE_MODE_DENIED_MESSAGE = (
    "Denied: Currently in Reconciliation mode. Use stage_*, unstage_changes, "
    "ask_question, or save_reconciliation."
)
_EXECUTE_MODE_DENIED_MESSAGE = (
    "Denied: Not in Plan or Reconciliation mode. Use stage_* tools to propose graph changes."
)


def _matches_dashkit_identifier(raw: str | None) -> bool:
    """Return True if a tool name/title string identifies one of Dashkit's MCP tools."""
    if not raw:
        return False
    candidate = raw.strip().lower()
    if not candidate:
        return False
    if candidate in DASHKIT_MCP_TOOL_NAMES:
        return True
    for prefix in _DASHKIT_PREFIXES:
        if candidate.startswith(prefix):
            remainder = candidate[len(prefix) :].strip()
            if not remainder or remainder in DASHKIT_MCP_TOOL_NAMES:
                return True
    if " " not in candidate:
        segments = [seg for seg in _TOOL_SEGMENT_SPLIT_RE.split(candidate) if seg]
        if segments and segments[-1] in DASHKIT_MCP_TOOL_NAMES:
            return True
    return False


def is_dashkit_mcp_tool(tool_call: ToolCallUpdate) -> bool:
    """Determine whether an ACP permission request belongs strictly to Dashkit's MCP server."""
    meta = tool_call.field_meta
    if isinstance(meta, dict):
        for key in ("server", "serverName", "server_name", "mcpServer", "mcp_server"):
            val = meta.get(key)
            if isinstance(val, str) and val.strip().lower() == "dashkit":
                return True
    if _matches_dashkit_identifier(tool_call.name):
        return True
    return bool(not tool_call.name and _matches_dashkit_identifier(tool_call.title))


def is_tool_allowed_for_mode(
    tool_call: ToolCallUpdate,
    *,
    plan_mode: bool = False,
    turn_mode: TurnMode | None = None,
) -> tuple[bool, str | None]:
    """Check whether a tool request is allowed under the turn's active execution mode."""
    if not is_dashkit_mcp_tool(tool_call):
        return (False, _DENIED_MESSAGE)
    canonical = _canonical_tool_name(tool_call.name or tool_call.title)
    effective_mode: TurnMode = (
        turn_mode if turn_mode is not None else ("plan" if plan_mode else "execute")
    )
    if effective_mode in ("plan", "grill"):
        if canonical in (DASHKIT_STAGE_TOOL_NAMES | DASHKIT_RECONCILE_TOOL_NAMES):
            return (False, _PLAN_MODE_DENIED_MESSAGE)
        return (True, None)
    if effective_mode == "reconcile":
        if canonical == "save_plan":
            return (False, _RECONCILE_MODE_DENIED_MESSAGE)
        return (True, None)
    if canonical in (DASHKIT_PLAN_TOOL_NAMES | DASHKIT_RECONCILE_TOOL_NAMES):
        return (False, _EXECUTE_MODE_DENIED_MESSAGE)
    return (True, None)


def _extract_text(content: Any) -> str:
    """Extract plain text from an ACP content block if present."""
    if isinstance(content, TextContentBlock):
        return content.text
    text = getattr(content, "text", None)
    return text if isinstance(text, str) else ""


def _normalize_tool_input(raw_input: Any) -> dict[str, Any] | None:
    """Normalize arbitrary ACP tool raw_input values into a JSON dict or None."""
    if raw_input is None:
        return None
    if isinstance(raw_input, dict):
        return raw_input
    return {"value": raw_input}


def _extract_tool_output(raw_output: Any, content: Any) -> str | None:
    """Convert ACP tool raw_output or structured content blocks into a display string."""
    if raw_output is not None:
        if isinstance(raw_output, str):
            return raw_output
        try:
            return json.dumps(raw_output)
        except TypeError:
            return str(raw_output)
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, ContentToolCallContent):
                text = _extract_text(item.content)
                if text:
                    parts.append(text)
        if parts:
            return "\n".join(parts)
    return None


def _map_tool_status(status: str | None) -> ToolCallStatus:
    """Map ACP tool call statuses onto Dashkit's ToolCallStatus literal."""
    if status == "completed":
        return "completed"
    if status == "failed":
        return "error"
    return "running"


@dataclass
class _PendingMcpToolResult:
    """Buffered output or error reported by Dashkit's stdio MCP server."""

    canonical_name: str
    args: dict[str, Any]
    raw_args: dict[str, Any] | None
    status: ToolCallStatus
    output: str | None


def _canonical_tool_name(raw: str | None) -> str:
    """Normalize an MCP tool name or ACP identifier to its bare Dashkit tool name."""
    if not raw:
        return ""
    candidate = raw.strip().lower()
    if not candidate:
        return ""
    for prefix in _DASHKIT_PREFIXES:
        if candidate.startswith(prefix):
            remainder = candidate[len(prefix) :].strip()
            if remainder:
                return remainder
    if " " not in candidate:
        segments = [seg for seg in _TOOL_SEGMENT_SPLIT_RE.split(candidate) if seg]
        if segments and segments[-1] in DASHKIT_MCP_TOOL_NAMES:
            return segments[-1]
    return candidate


def _comparable_args(raw: dict[str, Any] | None) -> dict[str, Any]:
    """Strip ACP-injected metadata keys and None values when comparing tool arguments."""
    if not isinstance(raw, dict):
        return {}
    return {k: v for k, v in raw.items() if k != "toolSummary" and v is not None}


def _args_subset_match(left: dict[str, Any], right: dict[str, Any]) -> bool:
    """Return True when all comparable keys of one non-empty dict match the other."""
    if left and all(right.get(k) == v for k, v in left.items()):
        return True
    return bool(right and all(left.get(k) == v for k, v in right.items()))


def _find_best_tool_match(
    candidates: list[tuple[int, str, dict[str, Any], ToolCallStatus]],
    canonical_name: str,
    comp_args: dict[str, Any],
    status: ToolCallStatus,
) -> int | None:
    """Select the best matching index across exact, subset, and FIFO fallback passes."""
    passes = (
        lambda n, a, s: n == canonical_name and a == comp_args and s == status,
        lambda n, a, _s: n == canonical_name and a == comp_args,
        lambda n, a, s: n == canonical_name and s == status and _args_subset_match(a, comp_args),
        lambda n, _a, s: n == canonical_name and s == status,
        lambda n, _a, _s: n == canonical_name,
    )
    for predicate in passes:
        for idx, cand_name, cand_args, cand_status in candidates:
            if predicate(cand_name, cand_args, cand_status):
                return idx
    return None


def _upsert_tool_call(entry: PromptEntry, record: ToolCallRecord) -> ToolCallRecord:
    """Insert or merge a ToolCallRecord on a PromptEntry by tool call ID."""
    for idx, existing in enumerate(entry.tool_calls):
        if existing.id == record.id:
            merged = ToolCallRecord(
                id=existing.id,
                name=record.name or existing.name,
                status=record.status,
                input=record.input if record.input is not None else existing.input,
                output=record.output if record.output is not None else existing.output,
            )
            entry.tool_calls[idx] = merged
            return merged
    entry.tool_calls.append(record)
    return record


class DashkitACPClient(Client):
    """ACP Client streaming session updates to WebSockets and enforcing graph-only policy."""

    def __init__(self, project_id: str, ws_hub: WebSocketHub) -> None:
        """Bind the client to a project ID and WebSocketHub broadcaster."""
        self.project_id = project_id
        self.ws_hub = ws_hub
        self._active_entry: PromptEntry | None = None
        self._plan_mode: bool = False
        self._turn_mode: TurnMode = "execute"
        self._denied_tool_call_ids: set[str] = set()
        self._denied_reasons: dict[str, str] = {}
        self._pending_mcp_results: list[_PendingMcpToolResult] = []

    def has_active_turn(self) -> bool:
        """Return True while this client is actively streaming a prompt turn."""
        return self._active_entry is not None

    def get_active_entry(self) -> PromptEntry | None:
        """Return the active PromptEntry for this turn, if any."""
        return self._active_entry

    def begin_turn(
        self,
        entry: PromptEntry,
        *,
        plan_mode: bool = False,
        turn_mode: TurnMode | None = None,
    ) -> None:
        """Attach the active PromptEntry receiving streamed ACP updates for this turn."""
        self._active_entry = entry
        self._plan_mode = plan_mode
        self._turn_mode = (
            turn_mode if turn_mode is not None else ("plan" if plan_mode else "execute")
        )
        self._denied_tool_call_ids.clear()
        self._denied_reasons.clear()
        self._pending_mcp_results.clear()

    def end_turn(self) -> None:
        """Detach the active PromptEntry after a turn completes or fails."""
        self._active_entry = None
        self._plan_mode = False
        self._turn_mode = "execute"
        self._denied_tool_call_ids.clear()
        self._denied_reasons.clear()
        self._pending_mcp_results.clear()

    def _consume_mcp_tool_result(
        self,
        name: str,
        input_args: dict[str, Any] | None,
        status: ToolCallStatus,
    ) -> _PendingMcpToolResult | None:
        """Pop and return the correlated MCP tool result for a finished ACP tool call."""
        canonical_name = _canonical_tool_name(name)
        comp_args = _comparable_args(input_args)
        candidates = [
            (idx, item.canonical_name, item.args, item.status)
            for idx, item in enumerate(self._pending_mcp_results)
        ]
        matched_idx = _find_best_tool_match(candidates, canonical_name, comp_args, status)
        if matched_idx is None:
            return None
        return self._pending_mcp_results.pop(matched_idx)

    async def record_mcp_tool_result(
        self,
        tool_name: str,
        arguments: dict[str, Any] | None,
        status: ToolCallStatus,
        output: str | None,
    ) -> None:
        """Buffer an MCP tool output/error or backfill a finished call missing output."""
        entry = self._active_entry
        if entry is None or output is None:
            return
        canonical_name = _canonical_tool_name(tool_name)
        comp_args = _comparable_args(arguments)
        candidates = [
            (idx, _canonical_tool_name(tc.name), _comparable_args(tc.input), tc.status)
            for idx, tc in enumerate(entry.tool_calls)
            if tc.status in ("completed", "error") and tc.output is None
        ]
        matched_idx = _find_best_tool_match(candidates, canonical_name, comp_args, status)
        if matched_idx is not None:
            existing = entry.tool_calls[matched_idx]
            updated = ToolCallRecord(
                id=existing.id,
                name=existing.name,
                status=existing.status,
                input=existing.input if existing.input is not None else arguments,
                output=output,
            )
            entry.tool_calls[matched_idx] = updated
            await self.ws_hub.broadcast(
                self.project_id,
                {
                    "type": "agent.tool_call",
                    "nodeId": entry.node_id,
                    "entryId": entry.id,
                    "toolCall": updated.model_dump(mode="json", by_alias=True),
                },
            )
            return
        self._pending_mcp_results.append(
            _PendingMcpToolResult(
                canonical_name=canonical_name,
                args=comp_args,
                raw_args=arguments,
                status=status,
                output=output,
            )
        )

    async def session_update(self, session_id: str, update: Any, **kwargs: Any) -> None:
        """Translate ACP streaming updates into Dashkit WebSocket events and entry mutations."""
        del session_id, kwargs
        entry = self._active_entry
        if entry is None:
            return

        if isinstance(update, AgentMessageChunk):
            text = _extract_text(update.content)
            if text:
                entry.response += text
                await self.ws_hub.broadcast(
                    self.project_id,
                    {
                        "type": "agent.chunk",
                        "nodeId": entry.node_id,
                        "entryId": entry.id,
                        "text": text,
                    },
                )
            return

        if isinstance(update, AgentThoughtChunk):
            text = _extract_text(update.content)
            if text:
                entry.thoughts += text
                await self.ws_hub.broadcast(
                    self.project_id,
                    {
                        "type": "agent.thought",
                        "nodeId": entry.node_id,
                        "entryId": entry.id,
                        "text": text,
                    },
                )
            return

        if isinstance(update, (ToolCallStart, ToolCallProgress)):
            tool_id = update.tool_call_id
            status: ToolCallStatus = (
                "denied"
                if tool_id in self._denied_tool_call_ids
                else _map_tool_status(update.status)
            )
            existing = next((tc for tc in entry.tool_calls if tc.id == tool_id), None)
            existing_name = (
                existing.name if existing is not None and existing.name != tool_id else None
            )
            name = update.name or existing_name or update.title or tool_id
            normalized_input = _normalize_tool_input(update.raw_input)
            effective_input = (
                normalized_input
                if normalized_input is not None
                else (existing.input if existing is not None else None)
            )
            output = _extract_tool_output(update.raw_output, update.content)
            mcp_input: dict[str, Any] | None = None
            if status in ("completed", "error"):
                mcp_result = self._consume_mcp_tool_result(name, effective_input, status)
                if mcp_result is not None:
                    if output is None and mcp_result.output is not None:
                        output = mcp_result.output
                    if effective_input is None and mcp_result.raw_args is not None:
                        mcp_input = mcp_result.raw_args
            if status == "denied" and output is None:
                output = self._denied_reasons.get(tool_id, _DENIED_MESSAGE)
            record = _upsert_tool_call(
                entry,
                ToolCallRecord(
                    id=tool_id,
                    name=name,
                    status=status,
                    input=normalized_input if normalized_input is not None else mcp_input,
                    output=output,
                ),
            )
            await self.ws_hub.broadcast(
                self.project_id,
                {
                    "type": "agent.tool_call",
                    "nodeId": entry.node_id,
                    "entryId": entry.id,
                    "toolCall": record.model_dump(mode="json", by_alias=True),
                },
            )
            return

        if isinstance(update, UsageUpdate):
            percent = (
                round(min(100.0, (update.used / update.size) * 100.0), 1)
                if update.size > 0
                else 0.0
            )
            prev = entry.context_usage
            usage = SessionContextUsage(
                used=update.used,
                size=update.size,
                percent=percent,
                cost_amount=update.cost.amount if update.cost is not None else None,
                cost_currency=update.cost.currency if update.cost is not None else None,
                input_tokens=prev.input_tokens if prev is not None else None,
                output_tokens=prev.output_tokens if prev is not None else None,
                thought_tokens=prev.thought_tokens if prev is not None else None,
                cached_read_tokens=prev.cached_read_tokens if prev is not None else None,
                cached_write_tokens=prev.cached_write_tokens if prev is not None else None,
                total_tokens=prev.total_tokens if prev is not None else None,
            )
            entry.context_usage = usage
            await self.ws_hub.broadcast(
                self.project_id,
                {
                    "type": "agent.usage",
                    "nodeId": entry.node_id,
                    "entryId": entry.id,
                    "usage": usage.model_dump(mode="json", by_alias=True),
                },
            )
            return

    async def request_permission(
        self,
        session_id: str,
        tool_call: ToolCallUpdate,
        options: list[PermissionOption],
        **kwargs: Any,
    ) -> RequestPermissionResponse:
        """Auto-approve mode-permitted Dashkit MCP tools and deny disallowed requests."""
        del session_id, kwargs
        allowed, denial_reason = is_tool_allowed_for_mode(
            tool_call,
            plan_mode=self._plan_mode,
            turn_mode=self._turn_mode,
        )
        if allowed:
            allow_opt = next(
                (opt for opt in options if opt.kind in ("allow_always", "allow_once")),
                options[0] if options else None,
            )
            if allow_opt is None:
                return RequestPermissionResponse(outcome=DeniedOutcome(outcome="cancelled"))
            return RequestPermissionResponse(
                outcome=AllowedOutcome(option_id=allow_opt.option_id, outcome="selected")
            )

        reason = denial_reason or _DENIED_MESSAGE
        tool_id = tool_call.tool_call_id
        self._denied_tool_call_ids.add(tool_id)
        self._denied_reasons[tool_id] = reason
        entry = self._active_entry
        if entry is not None:
            record = _upsert_tool_call(
                entry,
                ToolCallRecord(
                    id=tool_id,
                    name=tool_call.name or tool_call.title or tool_id,
                    status="denied",
                    input=_normalize_tool_input(tool_call.raw_input),
                    output=reason,
                ),
            )
            await self.ws_hub.broadcast(
                self.project_id,
                {
                    "type": "agent.tool_call",
                    "nodeId": entry.node_id,
                    "entryId": entry.id,
                    "toolCall": record.model_dump(mode="json", by_alias=True),
                },
            )

        reject_opt = next(
            (opt for opt in options if opt.kind in ("reject_once", "reject_always")),
            None,
        )
        if reject_opt is not None:
            return RequestPermissionResponse(
                outcome=AllowedOutcome(option_id=reject_opt.option_id, outcome="selected")
            )
        return RequestPermissionResponse(outcome=DeniedOutcome(outcome="cancelled"))

    async def read_text_file(
        self,
        session_id: str,
        path: str,
        line: int | None = None,
        limit: int | None = None,
        **kwargs: Any,
    ) -> ReadTextFileResponse:
        """Refuse direct filesystem reads under strict graph-only mode."""
        del session_id, path, line, limit, kwargs
        raise PermissionError("Dashkit runs in strict graph-only mode")

    async def write_text_file(
        self,
        session_id: str,
        path: str,
        content: str,
        **kwargs: Any,
    ) -> WriteTextFileResponse | None:
        """Refuse direct filesystem writes under strict graph-only mode."""
        del session_id, path, content, kwargs
        raise PermissionError("Dashkit runs in strict graph-only mode")

    async def create_terminal(
        self,
        session_id: str,
        command: str,
        args: list[str] | None = None,
        env: list[EnvVariable] | None = None,
        cwd: str | None = None,
        output_byte_limit: int | None = None,
        **kwargs: Any,
    ) -> CreateTerminalResponse:
        """Refuse terminal execution under strict graph-only mode."""
        del session_id, command, args, env, cwd, output_byte_limit, kwargs
        raise PermissionError("Dashkit runs in strict graph-only mode")
