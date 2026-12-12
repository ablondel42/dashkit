"""Deterministic standalone stdio ACP Agent for testing Dashkit's ACP + MCP pipeline."""

import asyncio
import json
import os
from dataclasses import dataclass, field
from typing import Any
from uuid import uuid4

from acp import PROTOCOL_VERSION, Agent, Client, run_agent
from acp.schema import (
    AgentMessageChunk,
    AgentThoughtChunk,
    Implementation,
    InitializeResponse,
    McpServerStdio,
    NewSessionResponse,
    PermissionOption,
    PromptResponse,
    TextContentBlock,
    ToolCallProgress,
    ToolCallStart,
    ToolCallUpdate,
    Usage,
    UsageUpdate,
)
from mcp import ClientSession, StdioServerParameters, stdio_client


@dataclass
class _MockSession:
    """In-memory state tracked per session by MockACPAgent."""

    session_id: str
    cwd: str
    mcp_servers: list[McpServerStdio] = field(default_factory=list)
    turn_count: int = 0
    cancel_event: asyncio.Event = field(default_factory=asyncio.Event)


def _extract_prompt_text(prompt: list[Any]) -> str:
    """Concatenate text content blocks from an incoming ACP prompt request."""
    parts: list[str] = []
    for block in prompt:
        text = getattr(block, "text", None)
        if isinstance(text, str):
            parts.append(text)
    return "\n".join(parts)


def _extract_mcp_text(result: Any) -> str:
    """Extract concatenated text content from an MCP CallToolResult."""
    content = getattr(result, "content", None) or []
    parts: list[str] = []
    for item in content:
        text = getattr(item, "text", None)
        if isinstance(text, str):
            parts.append(text)
    return "\n".join(parts)


class MockACPAgent(Agent):
    """Stdio ACP agent that connects to Dashkit's MCP server and exercises graph tools."""

    def __init__(self) -> None:
        """Initialize the mock agent state."""
        self._conn: Client | None = None
        self._sessions: dict[str, _MockSession] = {}

    def on_connect(self, conn: Client) -> None:
        """Capture the client-side callback handle when ACP stdio transport connects."""
        self._conn = conn

    async def initialize(
        self,
        protocol_version: int,
        client_capabilities: Any = None,
        client_info: Any = None,
        **kwargs: Any,
    ) -> InitializeResponse:
        """Respond to ACP initialize handshake with mock agent metadata."""
        del protocol_version, client_capabilities, client_info, kwargs
        return InitializeResponse(
            protocol_version=PROTOCOL_VERSION,
            agent_info=Implementation(name="dashkit-mock-acp", version="0.1.0"),
        )

    async def new_session(
        self,
        cwd: str,
        additional_directories: list[str] | None = None,
        mcp_servers: list[Any] | None = None,
        system_prompt: Any = None,
        config_options: list[Any] | None = None,
        **kwargs: Any,
    ) -> NewSessionResponse:
        """Create a mock session storing any injected McpServerStdio descriptors."""
        del additional_directories, system_prompt, config_options, kwargs
        session_id = f"mock-sess-{uuid4().hex[:8]}"
        stdio_servers = [s for s in (mcp_servers or []) if isinstance(s, McpServerStdio)]
        self._sessions[session_id] = _MockSession(
            session_id=session_id,
            cwd=cwd,
            mcp_servers=stdio_servers,
        )
        return NewSessionResponse(session_id=session_id)

    async def cancel(self, session_id: str, **kwargs: Any) -> None:
        """Signal cancellation for an in-flight mock prompt turn."""
        del kwargs
        session = self._sessions.get(session_id)
        if session is not None:
            session.cancel_event.set()

    async def _send_thought(self, session_id: str, text: str) -> None:
        """Emit an AgentThoughtChunk update to the ACP client."""
        assert self._conn is not None
        await self._conn.session_update(
            session_id=session_id,
            update=AgentThoughtChunk(
                content=TextContentBlock(text=text, type="text"),
                session_update="agent_thought_chunk",
            ),
        )

    async def _send_chunk(self, session_id: str, text: str) -> None:
        """Emit an AgentMessageChunk update to the ACP client."""
        assert self._conn is not None
        await self._conn.session_update(
            session_id=session_id,
            update=AgentMessageChunk(
                content=TextContentBlock(text=text, type="text"),
                session_update="agent_message_chunk",
            ),
        )

    async def _call_tracked_mcp_tool(
        self,
        session_id: str,
        mcp_session: ClientSession,
        tool_call_id: str,
        tool_name: str,
        arguments: dict[str, Any],
    ) -> dict[str, Any]:
        """Request permission, run an MCP tool, and emit ACP ToolCallStart/Progress updates."""
        assert self._conn is not None
        perm = await self._conn.request_permission(
            session_id=session_id,
            tool_call=ToolCallUpdate(
                tool_call_id=tool_call_id,
                name=f"dashkit:{tool_name}",
                title=tool_name,
                kind="other",
                status="pending",
                raw_input=arguments,
            ),
            options=[
                PermissionOption(option_id="allow", name="Allow", kind="allow_once"),
                PermissionOption(option_id="reject", name="Reject", kind="reject_once"),
            ],
        )
        outcome = perm.outcome
        if outcome.outcome == "cancelled" or getattr(outcome, "option_id", None) == "reject":
            raise RuntimeError(f"Unexpected denial for dashkit MCP tool '{tool_name}'")

        await self._conn.session_update(
            session_id=session_id,
            update=ToolCallStart(
                tool_call_id=tool_call_id,
                name=f"dashkit:{tool_name}",
                title=tool_name,
                kind="other",
                status="in_progress",
                raw_input=arguments,
                session_update="tool_call",
            ),
        )
        result = await mcp_session.call_tool(tool_name, arguments)
        raw_text = _extract_mcp_text(result)
        await self._conn.session_update(
            session_id=session_id,
            update=ToolCallProgress(
                tool_call_id=tool_call_id,
                name=f"dashkit:{tool_name}",
                title=tool_name,
                status="failed" if result.is_error else "completed",
                raw_output=raw_text,
                session_update="tool_call_update",
            ),
        )
        if result.is_error:
            raise RuntimeError(f"MCP tool '{tool_name}' failed: {raw_text}")
        return json.loads(raw_text) if raw_text else {}

    async def prompt(
        self,
        session_id: str,
        prompt: list[Any],
        **kwargs: Any,
    ) -> PromptResponse:
        """Process a prompt by calling Dashkit's injected stdio MCP server tools."""
        del kwargs
        assert self._conn is not None
        session = self._sessions.get(session_id)
        if session is None:
            raise RuntimeError(f"Unknown session '{session_id}'")

        session.cancel_event.clear()
        session.turn_count += 1
        text = _extract_prompt_text(prompt)

        await self._send_thought(
            session_id,
            f"Inspecting graph in session {session_id} (turn {session.turn_count}).",
        )

        if "slow_cancel" in text:
            try:
                await asyncio.wait_for(session.cancel_event.wait(), timeout=5.0)
                return PromptResponse(stop_reason="cancelled")
            except TimeoutError:
                pass

        shell_denied = False
        if "try_shell" in text:
            perm = await self._conn.request_permission(
                session_id=session_id,
                tool_call=ToolCallUpdate(
                    tool_call_id=f"tc-shell-{session.turn_count}",
                    name="run_terminal_command",
                    title="Execute shell command",
                    kind="execute",
                    status="pending",
                    raw_input={"command": "echo forbidden"},
                ),
                options=[
                    PermissionOption(option_id="allow", name="Allow", kind="allow_once"),
                    PermissionOption(option_id="reject", name="Reject", kind="reject_once"),
                ],
            )
            outcome = perm.outcome
            shell_denied = (
                outcome.outcome == "cancelled"
                or getattr(outcome, "option_id", None) == "reject"
            )

        dashkit_server = next((s for s in session.mcp_servers if s.name == "dashkit"), None)
        if dashkit_server is None:
            await self._send_chunk(session_id, "No dashkit MCP server configured.")
            return PromptResponse(
            stop_reason="end_turn",
            usage=Usage(
                input_tokens=8_500 * session.turn_count,
                output_tokens=2_000 * session.turn_count,
                thought_tokens=1_500 * session.turn_count,
                total_tokens=12_000 * session.turn_count,
            ),
        )

        merged_env = dict(os.environ)
        for env_var in dashkit_server.env:
            merged_env[env_var.name] = env_var.value

        params = StdioServerParameters(
            command=dashkit_server.command,
            args=list(dashkit_server.args),
            env=merged_env,
            cwd=session.cwd,
        )

        async with (
            stdio_client(params) as (read_stream, write_stream),
            ClientSession(read_stream, write_stream) as mcp_session,
        ):
            await mcp_session.initialize()
            graph = await self._call_tracked_mcp_tool(
                session_id,
                mcp_session,
                f"tc-graph-{session.turn_count}",
                "get_graph",
                {},
            )
            graph_nodes = graph.get("nodes", [])
            existing_ids = {n["id"] for n in graph_nodes}
            existing_root = next(
                (n["id"] for n in graph_nodes if not n.get("parentId")),
                None,
            )

            is_grill_mode = "STRICT PLAN/GRILL MODE" in text
            is_plan_mode = "STRICT PLAN MODE" in text
            is_reconcile_mode = "INTERACTIVE MODIFICATION & RECONCILIATION" in text
            is_plan_refine = "Current Plan (" in text
            ready_for_plan = (
                "ready_for_plan" in text
                or "PostgreSQL" in text
                or "Cosmos DB" in text
            )

            if (is_grill_mode or is_plan_mode) and "try_stage_in_plan" in text:
                perm = await self._conn.request_permission(
                    session_id=session_id,
                    tool_call=ToolCallUpdate(
                        tool_call_id=f"tc-stage-denied-{session.turn_count}",
                        name="dashkit:stage_create_node",
                        title="stage_create_node",
                        kind="other",
                        status="pending",
                        raw_input={"name": "Blocked Node"},
                    ),
                    options=[
                        PermissionOption(option_id="allow", name="Allow", kind="allow_once"),
                        PermissionOption(option_id="reject", name="Reject", kind="reject_once"),
                    ],
                )
                if perm.outcome.outcome != "cancelled" and (
                    getattr(perm.outcome, "option_id", None) == "allow"
                ):
                    raise RuntimeError("Expected stage_create_node denial during Plan mode")

            if is_reconcile_mode and "pure_question" in text:
                summary = (
                    f"Read-only architecture answer "
                    f"(session={session_id}, turn={session.turn_count})."
                )
            elif is_reconcile_mode and "reconcile_modify" in text:
                await self._call_tracked_mcp_tool(
                    session_id,
                    mcp_session,
                    f"tc-rec-upd-{session.turn_count}",
                    "stage_update_node",
                    {
                        "node_id": "api-gateway",
                        "description": "Updated API Gateway with rate limits",
                        "tags": ["gateway", "rate-limit"],
                        "summary": "Update API Gateway description and tags",
                    },
                )
                await self._call_tracked_mcp_tool(
                    session_id,
                    mcp_session,
                    f"tc-rec-ask-{session.turn_count}",
                    "ask_question",
                    {
                        "questions": [
                            {
                                "question": (
                                    "Should Auth Service also be updated for rate-limit tokens?"
                                ),
                                "options": [
                                    "(Recommended) Update Auth Service to match",
                                    "Keep Auth Service unchanged",
                                ],
                                "is_multi_select": False,
                            }
                        ]
                    },
                )
                summary = "Staged API Gateway preview and asked reconciliation question."
            elif is_reconcile_mode and "reconcile_unstage" in text:
                auth_chg_ids = [
                    c["id"]
                    for c in graph.get("stagedChanges", [])
                    if c.get("op") == "update_node" and c.get("targetId") == "auth-service"
                ]
                if auth_chg_ids:
                    await self._call_tracked_mcp_tool(
                        session_id,
                        mcp_session,
                        f"tc-rec-unstage-{session.turn_count}",
                        "unstage_changes",
                        {"change_ids": auth_chg_ids},
                    )
                saved_rec = await self._call_tracked_mcp_tool(
                    session_id,
                    mcp_session,
                    f"tc-rec-save2-{session.turn_count}",
                    "save_reconciliation",
                    {
                        "title": "API Gateway Only Update",
                        "summary": "Removed Auth Service update; keeping only API Gateway.",
                        "markdown": (
                            "# API Gateway Only Update\n\n"
                            "- **api-gateway**: Updated description & tags\n"
                        ),
                    },
                )
                summary = f"Refined reconciliation {saved_rec.get('reconciliationId')}."
            elif is_reconcile_mode and "Update Auth Service" in text:
                await self._call_tracked_mcp_tool(
                    session_id,
                    mcp_session,
                    f"tc-rec-auth-{session.turn_count}",
                    "stage_update_node",
                    {
                        "node_id": "auth-service",
                        "description": "Auth Service enforcing rate-limit JWT claims",
                        "summary": "Update Auth Service to match API Gateway",
                    },
                )
                saved_rec = await self._call_tracked_mcp_tool(
                    session_id,
                    mcp_session,
                    f"tc-rec-save-{session.turn_count}",
                    "save_reconciliation",
                    {
                        "title": "API Gateway & Auth Update",
                        "summary": "Update API Gateway and Auth Service for rate limiting.",
                        "markdown": (
                            "# API Gateway & Auth Update\n\n"
                            "- **api-gateway**: Updated description & tags\n"
                            "- **auth-service**: Enforces rate-limit JWT claims\n"
                        ),
                    },
                )
                summary = f"Published reconciliation {saved_rec.get('reconciliationId')}."
            elif is_grill_mode and not ready_for_plan:
                await self._call_tracked_mcp_tool(
                    session_id,
                    mcp_session,
                    f"tc-ask-{session.turn_count}",
                    "ask_question",
                    {
                        "questions": [
                            {
                                "question": (
                                    "Which primary data store should back document flows?"
                                ),
                                "options": [
                                    "(Recommended) PostgreSQL + TimescaleDB",
                                    "Azure Cosmos DB",
                                    "MongoDB Atlas",
                                ],
                                "is_multi_select": False,
                            }
                        ]
                    },
                )
                summary = "Presented clarifying question before drafting the architecture plan."
            elif is_plan_mode or (is_grill_mode and ready_for_plan):
                version_label = "v2" if is_plan_refine else "v1"
                plan_markdown = (
                    "# React Document Operations Architecture Plan\n\n"
                    f"Revision: {version_label}\n\n"
                    "## Components\n"
                    "- **React Dashboard** (`frontend`) — Root operations UI\n"
                    "- **API Gateway** (`service`) — Query and REST façade\n"
                    "- **Auth Service** (`service`) — Token issuance and validation\n"
                    + (
                        "- **Dead-Letter Inspector** (`frontend`) — Refined audit table\n"
                        if is_plan_refine
                        else ""
                    )
                )
                saved_plan = await self._call_tracked_mcp_tool(
                    session_id,
                    mcp_session,
                    f"tc-plan-{session.turn_count}",
                    "save_plan",
                    {
                        "title": "React Document Operations Plan",
                        "markdown": plan_markdown,
                    },
                )
                summary = (
                    f"Saved architecture plan {saved_plan.get('planId')} "
                    f"(v{saved_plan.get('version')})."
                )
            elif "refine_proposed" in text:
                focused_id = existing_root
                for line in text.splitlines():
                    if line.startswith("- id: "):
                        focused_id = line[len("- id: ") :].strip()
                        break
                assert focused_id is not None
                await self._call_tracked_mcp_tool(
                    session_id,
                    mcp_session,
                    f"tc-refine-{session.turn_count}",
                    "stage_update_node",
                    {
                        "node_id": focused_id,
                        "description": "Refined API gateway before acceptance",
                        "tags": ["gateway", "refined"],
                        "summary": "Refine proposed node spec",
                    },
                )
                summary = (
                    f"Refined proposed node {focused_id} "
                    f"(session={session_id}, turn={session.turn_count})."
                )
            elif "decompose_child" in text:
                prefix = f"t{session.turn_count}-{session_id[-4:]}"
                sub_id = (
                    "metrics-strip"
                    if "metrics-strip" not in existing_ids
                    else f"metrics-{prefix}"
                )
                created_sub = await self._call_tracked_mcp_tool(
                    session_id,
                    mcp_session,
                    f"tc-create-sub-{session.turn_count}",
                    "stage_create_node",
                    {
                        "node_id": sub_id,
                        "name": "Metrics Strip",
                        "container_type": "frontend",
                        "description": "Child UI strip inside focused container",
                        "tags": ["metrics", "ui"],
                        "summary": "Stage Metrics Strip inside focused node",
                    },
                )
                summary = (
                    f"Staged {created_sub['nodeId']} under focused parent "
                    f"(session={session_id}, turn={session.turn_count})."
                )
            else:
                prefix = f"t{session.turn_count}-{session_id[-4:]}"
                if existing_root is None:
                    created_root = await self._call_tracked_mcp_tool(
                        session_id,
                        mcp_session,
                        f"tc-create-root-{session.turn_count}",
                        "stage_create_node",
                        {
                            "node_id": "react-dashboard",
                            "name": "React Dashboard",
                            "container_type": "frontend",
                            "description": "Primary operations dashboard",
                            "tags": ["react", "dashboard"],
                            "summary": "Stage root React Dashboard component",
                        },
                    )
                    parent_id = created_root["nodeId"]
                    existing_ids.add(parent_id)
                else:
                    parent_id = existing_root

                api_id = "api-gateway" if "api-gateway" not in existing_ids else f"api-{prefix}"
                auth_id = "auth-service" if "auth-service" not in existing_ids else f"auth-{prefix}"

                created_api = await self._call_tracked_mcp_tool(
                    session_id,
                    mcp_session,
                    f"tc-create-1-{session.turn_count}",
                    "stage_create_node",
                    {
                        "node_id": api_id,
                        "name": "API Gateway",
                        "container_type": "service",
                        "description": "Edge HTTP router",
                        "tags": ["gateway", "http"],
                        "parent_id": parent_id,
                        "summary": "Stage API Gateway component",
                    },
                )
                created_auth = await self._call_tracked_mcp_tool(
                    session_id,
                    mcp_session,
                    f"tc-create-2-{session.turn_count}",
                    "stage_create_node",
                    {
                        "node_id": auth_id,
                        "name": "Auth Service",
                        "container_type": "service",
                        "description": "JWT authentication provider",
                        "tags": ["auth", "security"],
                        "parent_id": parent_id,
                        "summary": "Stage Auth Service component",
                    },
                )
                await self._call_tracked_mcp_tool(
                    session_id,
                    mcp_session,
                    f"tc-connect-{session.turn_count}",
                    "stage_connect_nodes",
                    {
                        "source_id": created_api["nodeId"],
                        "target_id": created_auth["nodeId"],
                        "label": "validates tokens",
                        "kind": "relation",
                        "summary": "Connect API Gateway to Auth Service",
                    },
                )
                summary = (
                    f"Staged {created_api['nodeId']} and {created_auth['nodeId']} "
                    f"(session={session_id}, turn={session.turn_count}, "
                    f"shell_denied={shell_denied})."
                )

        await self._send_chunk(session_id, summary)
        await self._conn.session_update(
            session_id=session_id,
            update=UsageUpdate(
                used=12_000 * session.turn_count,
                size=200_000,
                session_update="usage_update",
            ),
        )
        return PromptResponse(
            stop_reason="end_turn",
            usage=Usage(
                input_tokens=8_500 * session.turn_count,
                output_tokens=2_000 * session.turn_count,
                thought_tokens=1_500 * session.turn_count,
                total_tokens=12_000 * session.turn_count,
            ),
        )


def main() -> None:
    """Run MockACPAgent over stdio JSON-RPC."""
    asyncio.run(run_agent(MockACPAgent()))


if __name__ == "__main__":
    main()
