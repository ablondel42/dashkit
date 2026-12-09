"""ACP Client implementation enforcing strict graph-only permissions and WS streaming."""

import json
import re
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
    WriteTextFileResponse,
)

from dashkit.models import PromptEntry, ToolCallRecord, ToolCallStatus
from dashkit.ws_hub import WebSocketHub

DASHKIT_MCP_TOOL_NAMES = frozenset(
    {
        "get_graph",
        "stage_create_node",
        "stage_update_node",
        "stage_delete_node",
        "stage_connect_nodes",
        "stage_disconnect_nodes",
    }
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
        self._denied_tool_call_ids: set[str] = set()

    def begin_turn(self, entry: PromptEntry) -> None:
        """Attach the active PromptEntry receiving streamed ACP updates for this turn."""
        self._active_entry = entry
        self._denied_tool_call_ids.clear()

    def end_turn(self) -> None:
        """Detach the active PromptEntry after a turn completes or fails."""
        self._active_entry = None
        self._denied_tool_call_ids.clear()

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
            name = update.name or update.title or tool_id
            output = _extract_tool_output(update.raw_output, update.content)
            if status == "denied" and output is None:
                output = _DENIED_MESSAGE
            record = _upsert_tool_call(
                entry,
                ToolCallRecord(
                    id=tool_id,
                    name=name,
                    status=status,
                    input=_normalize_tool_input(update.raw_input),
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

    async def request_permission(
        self,
        session_id: str,
        tool_call: ToolCallUpdate,
        options: list[PermissionOption],
        **kwargs: Any,
    ) -> RequestPermissionResponse:
        """Auto-approve Dashkit MCP graph tools and strictly deny all other tool requests."""
        del session_id, kwargs
        if is_dashkit_mcp_tool(tool_call):
            allow_opt = next(
                (opt for opt in options if opt.kind in ("allow_always", "allow_once")),
                options[0] if options else None,
            )
            if allow_opt is None:
                return RequestPermissionResponse(outcome=DeniedOutcome(outcome="cancelled"))
            return RequestPermissionResponse(
                outcome=AllowedOutcome(option_id=allow_opt.option_id, outcome="selected")
            )

        tool_id = tool_call.tool_call_id
        self._denied_tool_call_ids.add(tool_id)
        entry = self._active_entry
        if entry is not None:
            record = _upsert_tool_call(
                entry,
                ToolCallRecord(
                    id=tool_id,
                    name=tool_call.name or tool_call.title or tool_id,
                    status="denied",
                    input=_normalize_tool_input(tool_call.raw_input),
                    output=_DENIED_MESSAGE,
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
