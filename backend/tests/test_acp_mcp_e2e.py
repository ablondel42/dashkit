"""End-to-end async tests for Dashkit's ACP SessionManager, stdio MCP server, and WS events."""

import asyncio
import json
import os
import re
import socket
import sys
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import httpx
import pytest
import uvicorn
import websockets
from acp.schema import ToolCallProgress, ToolCallStart, ToolCallUpdate
from fastapi import FastAPI
from mcp import ClientSession, StdioServerParameters, stdio_client
from mcp.server.mcpserver.exceptions import ToolError

from dashkit import mcp_server
from dashkit.acp_client import DashkitACPClient, is_dashkit_mcp_tool
from dashkit.main import create_app
from dashkit.models import PromptEntry
from dashkit.ws_hub import WebSocketHub

_SESSION_RE = re.compile(r"session=([a-z0-9-]+), turn=(\d+)")


@asynccontextmanager
async def _running_server(
    tmp_path: Path,
    *,
    acp_cmd: list[str] | None = None,
) -> AsyncIterator[tuple[FastAPI, str, str]]:
    """Run FastAPI on an ephemeral loopback port and guarantee clean lifespan teardown."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind(("127.0.0.1", 0))
    sock.listen(64)
    port = sock.getsockname()[1]

    base_url = f"http://127.0.0.1:{port}"
    ws_base_url = f"ws://127.0.0.1:{port}"
    cmd = acp_cmd or [sys.executable, "-m", "dashkit.mock_acp_agent"]
    app = create_app(
        data_dir=tmp_path,
        internal_token="e2e-internal-token",
        acp_cmd=cmd,
        api_base_url=base_url,
    )
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)
    serve_task = asyncio.create_task(server.serve(sockets=[sock]))

    try:
        deadline = asyncio.get_running_loop().time() + 5.0
        while not server.started:
            if serve_task.done():
                serve_task.result()
                raise RuntimeError("Uvicorn exited before starting")
            if asyncio.get_running_loop().time() > deadline:
                raise TimeoutError("Timed out waiting for uvicorn server startup")
            await asyncio.sleep(0.02)
        yield app, base_url, ws_base_url
    finally:
        server.should_exit = True
        try:
            await asyncio.wait_for(serve_task, timeout=10.0)
        except TimeoutError:
            serve_task.cancel()
            await asyncio.gather(serve_task, return_exceptions=True)
        sock.close()


async def _collect_until_turn_finished(
    ws: Any,
    *,
    target_node_id: str | None = None,
    timeout: float = 20.0,
) -> list[dict[str, Any]]:
    """Collect JSON WebSocket events until agent.turn_finished arrives for the turn."""
    events: list[dict[str, Any]] = []
    deadline = asyncio.get_running_loop().time() + timeout
    while True:
        remaining = deadline - asyncio.get_running_loop().time()
        if remaining <= 0:
            raise TimeoutError(f"Timed out waiting for turn_finished; saw {events!r}")
        raw = await asyncio.wait_for(ws.recv(), timeout=remaining)
        event = json.loads(raw)
        events.append(event)
        if event.get("type") == "agent.turn_finished" and (
            target_node_id is None or event.get("nodeId") == target_node_id
        ):
            return events


def _pid_is_alive(pid: int) -> bool:
    """Return True if a process ID currently exists in the OS process table."""
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


async def test_acp_client_permission_policy_and_strict_refusals() -> None:
    """Verify strict Dashkit MCP allowlist and refusal of filesystem/terminal capabilities."""
    allowed_cases = [
        ToolCallUpdate(tool_call_id="1", name="get_graph"),
        ToolCallUpdate(tool_call_id="2", name="dashkit:stage_create_node"),
        ToolCallUpdate(tool_call_id="3", name="mcp__dashkit__stage_connect_nodes"),
        ToolCallUpdate(tool_call_id="4", name="mcp_dashkit_stage_delete_node"),
        ToolCallUpdate(tool_call_id="5", title="dashkit: stage_update_node"),
        ToolCallUpdate(tool_call_id="6", name="custom", field_meta={"mcpServer": "dashkit"}),
    ]
    for tc in allowed_cases:
        assert is_dashkit_mcp_tool(tc) is True, f"Expected allow for {tc}"

    denied_cases = [
        ToolCallUpdate(tool_call_id="10", name="run_terminal_command", title="Run shell"),
        ToolCallUpdate(tool_call_id="11", name="bash", title="echo stage_create_node"),
        ToolCallUpdate(tool_call_id="12", name="write_to_file", title="Write file"),
        ToolCallUpdate(tool_call_id="13", name="other_mcp:run_sql", title="SQL"),
        ToolCallUpdate(tool_call_id="14", title="Execute get_graph in bash"),
    ]
    for tc in denied_cases:
        assert is_dashkit_mcp_tool(tc) is False, f"Expected deny for {tc}"

    client = DashkitACPClient(project_id="proj-1", ws_hub=WebSocketHub())
    with pytest.raises(PermissionError, match="strict graph-only mode"):
        await client.read_text_file("s1", "/etc/hosts")
    with pytest.raises(PermissionError, match="strict graph-only mode"):
        await client.write_text_file("s1", "/tmp/x", "nope")
    with pytest.raises(PermissionError, match="strict graph-only mode"):
        await client.create_terminal("s1", "ls")


async def test_e2e_prompt_stages_graph_via_mcp_streams_ws_and_applies_cleanly(
    tmp_path: Path,
) -> None:
    """Verify empty-project WS prompt (nodeId=None) -> ACP -> MCP -> staging -> REST apply loop."""
    async with (
        _running_server(tmp_path) as (_app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        created = (await http.post("/api/projects", json={})).json()
        assert created["name"] == "Untitled Project"
        assert created["nodes"] == []
        project_id = created["id"]

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            snapshot = json.loads(await asyncio.wait_for(ws.recv(), timeout=5.0))
            assert snapshot["type"] == "project.snapshot"
            assert snapshot["project"]["id"] == project_id

            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "Propose a React dashboard with API gateway and auth service",
                    }
                )
            )
            events = await _collect_until_turn_finished(ws, target_node_id=None)

        event_types = [e["type"] for e in events]
        assert "agent.turn_started" in event_types
        assert "agent.thought" in event_types
        assert "agent.tool_call" in event_types
        assert "staging.updated" in event_types
        assert "agent.chunk" in event_types
        assert event_types[-1] == "agent.turn_finished"

        finished = events[-1]
        assert finished["status"] == "completed"
        assert finished["entry"]["nodeId"] is None
        assert finished["entry"]["sessionScope"] == "project"
        assert "api-gateway" in finished["entry"]["response"]

        last_staging = [e for e in events if e["type"] == "staging.updated"][-1]
        staged_changes = last_staging["stagedChanges"]
        # 1 root node + 2 children + 2 auto-staged hierarchy edges + 1 relation edge = 6 changes.
        assert len(staged_changes) == 6
        assert all(c["sourceNodeId"] is None for c in staged_changes)

        # Apply staged changes via REST: commits root + children & adopts default project name.
        applied = (
            await http.post(
                f"/api/projects/{project_id}/staging/apply",
                json={"mode": "all_non_rejected"},
            )
        ).json()
        assert len(applied["appliedIds"]) == 6
        assert applied["skippedIds"] == []
        assert applied["project"]["name"] == "React Dashboard"
        node_ids = {n["id"] for n in applied["project"]["nodes"]}
        assert node_ids == {"react-dashboard", "api-gateway", "auth-service"}
        nodes_by_id = {n["id"]: n for n in applied["project"]["nodes"]}
        assert nodes_by_id["react-dashboard"]["parentId"] is None
        assert nodes_by_id["react-dashboard"]["kind"] == "component"
        assert nodes_by_id["react-dashboard"]["createdBy"] == "agent"
        assert nodes_by_id["react-dashboard"]["containerType"] == "frontend"
        assert nodes_by_id["api-gateway"]["containerType"] == "service"
        assert nodes_by_id["auth-service"]["containerType"] == "service"
        assert any(
            e["source"] == "api-gateway"
            and e["target"] == "auth-service"
            and e["kind"] == "relation"
            and e["label"] == "validates tokens"
            for e in applied["project"]["edges"]
        )
        assert len(applied["project"]["promptHistory"]) == 1
        assert applied["project"]["promptHistory"][0]["status"] == "completed"

        # Verify persisted promptHistory on disk.
        disk_project = json.loads((tmp_path / "projects" / f"{project_id}.json").read_text())
        assert disk_project["name"] == "React Dashboard"
        assert (
            disk_project["promptHistory"][0]["prompt"]
            == "Propose a React dashboard with API gateway and auth service"
        )

        # Isolated empty workspace directory must have been created under data_dir/workspaces.
        workspace_dir = tmp_path / "workspaces" / project_id
        assert workspace_dir.is_dir()
        assert list(workspace_dir.iterdir()) == []


async def test_e2e_strict_graph_only_denies_shell_tool_while_allowing_mcp(
    tmp_path: Path,
) -> None:
    """Verify non-MCP shell tool request is strictly denied while MCP tools still succeed."""
    async with (
        _running_server(tmp_path) as (_app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        project_id = (await http.post("/api/projects", json={"name": "Policy Test"})).json()["id"]

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.snapshot
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "try_shell then map architecture",
                    }
                )
            )
            events = await _collect_until_turn_finished(ws, target_node_id=None)

        denied_events = [
            e
            for e in events
            if e["type"] == "agent.tool_call" and e["toolCall"]["status"] == "denied"
        ]
        assert len(denied_events) == 1
        assert denied_events[0]["toolCall"]["name"] == "run_terminal_command"
        assert "strict graph-only mode" in (denied_events[0]["toolCall"]["output"] or "")

        finished = events[-1]
        assert finished["status"] == "completed"
        assert "shell_denied=True" in finished["entry"]["response"]

        # Graph staging via MCP still succeeded despite shell denial.
        project = (await http.get(f"/api/projects/{project_id}")).json()
        assert len(project["stagedChanges"]) == 6


async def test_e2e_shared_vs_isolated_sessions_and_dynamic_source_node_tracking(
    tmp_path: Path,
) -> None:
    """Verify shared project session reuse, dynamic sourceNodeId, and isolated node sessions."""
    async with (
        _running_server(tmp_path) as (_app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        project_id = (await http.post("/api/projects", json={"name": "Scopes"})).json()["id"]
        await http.post(
            f"/api/projects/{project_id}/nodes",
            json={"id": "app-root", "name": "App Root", "containerType": "frontend"},
        )
        await http.post(
            f"/api/projects/{project_id}/nodes",
            json={"id": "web", "name": "Web App", "parentId": "app-root", "isolatedSession": False},
        )
        await http.post(
            f"/api/projects/{project_id}/nodes",
            json={
                "id": "payments",
                "name": "Payments",
                "parentId": "app-root",
                "isolatedSession": True,
            },
        )

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.snapshot

            # Turn 1: root node (shared 'project' session).
            await ws.send(
                json.dumps({"type": "prompt.send", "nodeId": "app-root", "prompt": "Turn 1"})
            )
            turn1 = await _collect_until_turn_finished(ws, target_node_id="app-root")
            m1 = _SESSION_RE.search(turn1[-1]["entry"]["response"])
            assert m1 is not None
            shared_session_id, t1_num = m1.group(1), int(m1.group(2))
            assert turn1[-1]["entry"]["sessionScope"] == "project"
            assert t1_num == 1

            # Turn 2: web node (still shared 'project' session -> same session_id, turn=2).
            await ws.send(
                json.dumps({"type": "prompt.send", "nodeId": "web", "prompt": "Turn 2"})
            )
            turn2 = await _collect_until_turn_finished(ws, target_node_id="web")
            m2 = _SESSION_RE.search(turn2[-1]["entry"]["response"])
            assert m2 is not None
            assert m2.group(1) == shared_session_id
            assert int(m2.group(2)) == 2
            assert turn2[-1]["entry"]["sessionScope"] == "project"

            # Turn 3: payments node (isolated -> distinct session_id, turn=1, node:payments scope).
            await ws.send(
                json.dumps({"type": "prompt.send", "nodeId": "payments", "prompt": "Turn 3"})
            )
            turn3 = await _collect_until_turn_finished(ws, target_node_id="payments")
            m3 = _SESSION_RE.search(turn3[-1]["entry"]["response"])
            assert m3 is not None
            assert m3.group(1) != shared_session_id
            assert int(m3.group(2)) == 1
            assert turn3[-1]["entry"]["sessionScope"] == "node:payments"

        # Verify sourceNodeId on staged changes reflects all three prompted nodes accurately!
        project = (await http.get(f"/api/projects/{project_id}")).json()
        sources = {c["sourceNodeId"] for c in project["stagedChanges"]}
        assert sources == {"app-root", "web", "payments"}
        prompts_by_id = {n["id"]: n["prompt"] for n in project["nodes"]}
        assert prompts_by_id["app-root"] == "Turn 1"
        assert prompts_by_id["web"] == "Turn 2"
        assert prompts_by_id["payments"] == "Turn 3"


async def test_e2e_prompt_cancel_and_shutdown_reaps_all_child_processes(
    tmp_path: Path,
) -> None:
    """Verify prompt.cancel cancels in-flight turn (with nodeId=None) and shutdown reaps PIDs."""
    spawned_pids: list[int] = []

    async with (
        _running_server(tmp_path) as (app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        project_id = (await http.post("/api/projects", json={"name": "CancelTest"})).json()["id"]

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.snapshot
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "slow_cancel test",
                    }
                )
            )
            # Wait for thought chunk so we know the ACP session is spawned and mid-turn.
            saw_thought = False
            while not saw_thought:
                evt = json.loads(await asyncio.wait_for(ws.recv(), timeout=10.0))
                if evt.get("type") == "agent.thought":
                    saw_thought = True

            assert app.state.acp_manager.has_running_turn(project_id) is True

            for session in app.state.acp_manager._sessions.values():
                if session.process is not None and session.process.pid is not None:
                    spawned_pids.append(session.process.pid)
            assert len(spawned_pids) == 1
            assert _pid_is_alive(spawned_pids[0]) is True

            await ws.send(json.dumps({"type": "prompt.cancel", "nodeId": None}))
            tail_events = await _collect_until_turn_finished(ws, target_node_id=None)
            assert tail_events[-1]["status"] == "cancelled"

    # After server context exits (lifespan shutdown), every spawned ACP PID must be reaped.
    assert len(spawned_pids) == 1
    assert _pid_is_alive(spawned_pids[0]) is False


async def test_e2e_non_root_prompt_nests_created_node_via_mcp_default_parent(
    tmp_path: Path,
) -> None:
    """Verify prompting a non-root node with omitted parent_id stages under the prompted node."""
    async with (
        _running_server(tmp_path) as (_app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        project_id = (await http.post("/api/projects", json={"name": "NestingTest"})).json()["id"]
        await http.post(
            f"/api/projects/{project_id}/nodes",
            json={"id": "app-root", "name": "App Root", "containerType": "frontend"},
        )
        await http.post(
            f"/api/projects/{project_id}/nodes",
            json={
                "id": "dashboard",
                "name": "Operations Dashboard",
                "containerType": "frontend",
                "parentId": "app-root",
            },
        )

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.snapshot
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": "dashboard",
                        "prompt": "decompose_child widgets",
                    }
                )
            )
            events = await _collect_until_turn_finished(ws, target_node_id="dashboard")

        finished = events[-1]
        assert finished["status"] == "completed"
        project = (await http.get(f"/api/projects/{project_id}")).json()
        staged_changes = project["stagedChanges"]
        created_node = next(c for c in staged_changes if c["op"] == "create_node")
        created_hier = next(
            c
            for c in staged_changes
            if c["op"] == "create_edge" and c["payload"]["kind"] == "hierarchy"
        )
        assert created_node["targetId"] == "metrics-strip"
        assert created_node["payload"]["parentId"] == "dashboard"
        assert created_node["sourceNodeId"] == "dashboard"
        assert created_hier["payload"]["source"] == "dashboard"
        assert created_hier["payload"]["target"] == "metrics-strip"


async def test_e2e_prompt_on_proposed_node_then_single_accept(tmp_path: Path) -> None:
    """Verify empty bootstrap -> refine proposed child -> single accept commits root + child."""
    async with (
        _running_server(tmp_path) as (_app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        project_id = (await http.post("/api/projects", json={})).json()["id"]

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.snapshot
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "Generate initial architecture",
                    }
                )
            )
            root_events = await _collect_until_turn_finished(ws, target_node_id=None)
            assert root_events[-1]["status"] == "completed"

            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": "api-gateway",
                        "prompt": "refine_proposed rate limiting and auth",
                    }
                )
            )
            proposed_events = await _collect_until_turn_finished(ws, target_node_id="api-gateway")
            assert proposed_events[-1]["status"] == "completed"

        project = (await http.get(f"/api/projects/{project_id}")).json()
        assert any(
            entry["nodeId"] == "api-gateway" and entry["status"] == "completed"
            for entry in project["promptHistory"]
        )
        create_api = next(
            c
            for c in project["stagedChanges"]
            if c["op"] == "create_node" and c["targetId"] == "api-gateway"
        )
        assert create_api["payload"]["prompt"] == "refine_proposed rate limiting and auth"

        accept_resp = await http.post(
            f"/api/projects/{project_id}/staging/{create_api['id']}/accept"
        )
        assert accept_resp.status_code == 200
        accepted_project = accept_resp.json()["project"]
        assert accepted_project["name"] == "React Dashboard"
        assert {n["id"] for n in accepted_project["nodes"]} == {
            "react-dashboard",
            "api-gateway",
        }
        committed_api = next(n for n in accepted_project["nodes"] if n["id"] == "api-gateway")
        assert committed_api["description"] == "Refined API gateway before acceptance"
        assert committed_api["tags"] == ["gateway", "refined"]
        assert committed_api["prompt"] == "refine_proposed rate limiting and auth"
        assert any(
            c["op"] == "create_node" and c["targetId"] == "auth-service"
            for c in accepted_project["stagedChanges"]
        )


async def test_acp_client_correlates_mcp_tool_outputs_on_success_and_error() -> None:
    """Verify DashkitACPClient correlates MCP outputs across out-of-order and late events."""
    client = DashkitACPClient(project_id="proj-corr", ws_hub=WebSocketHub())
    entry = PromptEntry(id="prm-1", node_id="system", session_scope="project", prompt="test")
    client.begin_turn(entry)

    # Start two parallel stage_create_node calls carrying ACP-injected toolSummary.
    await client.session_update(
        "sess-1",
        ToolCallStart(
            tool_call_id="tc-ok",
            title="Run mcp_dashkit_stage_create_node",
            name="mcp_dashkit_stage_create_node",
            status="in_progress",
            raw_input={
                "name": "Worker",
                "kind": "component",
                "toolSummary": "Create worker node",
            },
        ),
    )
    await client.session_update(
        "sess-1",
        ToolCallStart(
            tool_call_id="tc-fail",
            title="Run mcp_dashkit_stage_create_node",
            name="mcp_dashkit_stage_create_node",
            status="in_progress",
            raw_input={
                "name": "Bad Container",
                "kind": "container",
                "toolSummary": "Invalid kind",
            },
        ),
    )

    # Report MCP outputs before ACP progress updates arrive (opposite completion order).
    await client.record_mcp_tool_result(
        "stage_create_node",
        {"name": "Worker", "kind": "component"},
        "completed",
        '{"nodeId": "worker"}',
    )
    await client.record_mcp_tool_result(
        "stage_create_node",
        {"name": "Bad Container", "kind": "container"},
        "error",
        "Dashkit API error (400): Invalid kind",
    )

    # ACP completes tc-fail first, then tc-ok, with raw_output=None like agy acp.
    await client.session_update(
        "sess-1",
        ToolCallProgress(
            tool_call_id="tc-fail",
            name="mcp_dashkit_stage_create_node",
            status="failed",
            raw_input={"name": "Bad Container", "kind": "container", "toolSummary": "Invalid kind"},
            raw_output=None,
        ),
    )
    await client.session_update(
        "sess-1",
        ToolCallProgress(
            tool_call_id="tc-ok",
            name="mcp_dashkit_stage_create_node",
            status="completed",
            raw_input={"name": "Worker", "kind": "component", "toolSummary": "Create worker node"},
            raw_output=None,
        ),
    )

    # Late-arrival backfill: ACP finishes get_graph before HTTP report arrives.
    await client.session_update(
        "sess-1",
        ToolCallStart(
            tool_call_id="tc-graph",
            title="Run mcp_dashkit_get_graph",
            name="mcp_dashkit_get_graph",
            status="in_progress",
            raw_input={"toolSummary": "Inspect architecture"},
        ),
    )
    await client.session_update(
        "sess-1",
        ToolCallProgress(
            tool_call_id="tc-graph",
            name="mcp_dashkit_get_graph",
            status="completed",
            raw_output=None,
        ),
    )
    await client.record_mcp_tool_result("get_graph", {}, "completed", '{"nodes": ["system"]}')

    by_id = {tc.id: tc for tc in entry.tool_calls}
    assert by_id["tc-ok"].status == "completed"
    assert by_id["tc-ok"].output == '{"nodeId": "worker"}'
    assert by_id["tc-fail"].status == "error"
    assert by_id["tc-fail"].output == "Dashkit API error (400): Invalid kind"
    assert by_id["tc-graph"].status == "completed"
    assert by_id["tc-graph"].output == '{"nodes": ["system"]}'


def test_mcp_tool_schemas_enforce_allowed_enum_labels() -> None:
    """Verify MCP tool JSON schemas constrain node kind, container_type, and edge kind labels."""
    tools_by_name = {tool.name: tool for tool in mcp_server.server._tool_manager.list_tools()}

    create_props = tools_by_name["stage_create_node"].parameters["properties"]
    assert create_props["kind"]["default"] == "component"
    assert create_props["kind"]["enum"] == ["component"]

    expected_containers = ["frontend", "service", "database", "queue", "external"]
    create_container_enum = next(
        branch["enum"]
        for branch in create_props["container_type"]["anyOf"]
        if "enum" in branch
    )
    assert create_container_enum == expected_containers

    update_props = tools_by_name["stage_update_node"].parameters["properties"]
    update_container_enum = next(
        branch["enum"]
        for branch in update_props["container_type"]["anyOf"]
        if "enum" in branch
    )
    assert update_container_enum == expected_containers

    connect_tool = tools_by_name["stage_connect_nodes"]
    connect_props = connect_tool.parameters["properties"]
    assert connect_props["kind"]["default"] == "relation"
    assert connect_props["kind"]["enum"] == ["hierarchy", "relation"]
    assert "subcomponents and leaf nodes" in (connect_tool.description or "")


async def test_e2e_mcp_server_reports_tool_success_and_failure_outputs(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify _ReportingMCPServer posts real tool success, schema error, and API error outputs."""
    async with (
        _running_server(tmp_path) as (app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        project_id = (await http.post("/api/projects", json={"name": "ToolIO"})).json()["id"]

        client = DashkitACPClient(project_id=project_id, ws_hub=app.state.ws_hub)
        entry = PromptEntry(
            id="prm-tool-io",
            node_id="system",
            session_scope="project",
            prompt="test tool io",
        )
        client.begin_turn(entry)
        slot = app.state.acp_manager._get_or_create_slot(project_id, "project")
        slot.client = client

        monkeypatch.setenv("DASHKIT_API_URL", base_url)
        monkeypatch.setenv("DASHKIT_PROJECT_ID", project_id)
        monkeypatch.setenv("DASHKIT_INTERNAL_TOKEN", "e2e-internal-token")
        monkeypatch.setenv("DASHKIT_SESSION_SCOPE", "project")

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.snapshot

            await client.session_update(
                "sess-io",
                ToolCallStart(
                    tool_call_id="tc-get",
                    title="Run mcp_dashkit_get_graph",
                    name="mcp_dashkit_get_graph",
                    status="in_progress",
                    raw_input={"toolSummary": "Fetch graph"},
                ),
            )
            result = await mcp_server.server.call_tool("get_graph", {})
            assert result.is_error is False
            await client.session_update(
                "sess-io",
                ToolCallProgress(
                    tool_call_id="tc-get",
                    name="mcp_dashkit_get_graph",
                    status="completed",
                    raw_output=None,
                ),
            )

            await client.session_update(
                "sess-io",
                ToolCallStart(
                    tool_call_id="tc-bad-schema",
                    title="Run mcp_dashkit_stage_create_node",
                    name="mcp_dashkit_stage_create_node",
                    status="in_progress",
                    raw_input={
                        "name": "Bad Node",
                        "kind": "container",
                        "toolSummary": "Invalid kind",
                    },
                ),
            )
            with pytest.raises(ToolError):
                await mcp_server.server.call_tool(
                    "stage_create_node",
                    {"name": "Bad Node", "kind": "container"},
                )
            await client.session_update(
                "sess-io",
                ToolCallProgress(
                    tool_call_id="tc-bad-schema",
                    name="mcp_dashkit_stage_create_node",
                    status="failed",
                    raw_output=None,
                ),
            )

            await client.session_update(
                "sess-io",
                ToolCallStart(
                    tool_call_id="tc-bad-api",
                    title="Run mcp_dashkit_stage_create_node",
                    name="mcp_dashkit_stage_create_node",
                    status="in_progress",
                    raw_input={
                        "name": "Orphan Node",
                        "parent_id": "nonexistent-parent",
                        "toolSummary": "Missing parent",
                    },
                ),
            )
            with pytest.raises(ToolError):
                await mcp_server.server.call_tool(
                    "stage_create_node",
                    {"name": "Orphan Node", "parent_id": "nonexistent-parent"},
                )
            await client.session_update(
                "sess-io",
                ToolCallProgress(
                    tool_call_id="tc-bad-api",
                    name="mcp_dashkit_stage_create_node",
                    status="failed",
                    raw_output=None,
                ),
            )

            tool_events: list[dict[str, Any]] = []
            for _ in range(6):
                evt = json.loads(await asyncio.wait_for(ws.recv(), timeout=5.0))
                if evt.get("type") == "agent.tool_call":
                    tool_events.append(evt)

        by_id = {tc.id: tc for tc in entry.tool_calls}
        assert by_id["tc-get"].status == "completed"
        assert project_id in (by_id["tc-get"].output or "")
        assert by_id["tc-bad-schema"].status == "error"
        assert "'component'" in (by_id["tc-bad-schema"].output or "")
        assert "container" in (by_id["tc-bad-schema"].output or "")
        assert by_id["tc-bad-api"].status == "error"
        assert "Dashkit API error" in (by_id["tc-bad-api"].output or "")
        assert any(
            e["toolCall"]["id"] == "tc-bad-api"
            and e["toolCall"]["status"] == "error"
            and "Dashkit API error" in (e["toolCall"].get("output") or "")
            for e in tool_events
        )


async def test_acp_client_preserves_name_and_backfills_input_from_mcp_on_minimal_progress() -> None:
    """Verify minimal ToolCallProgress preserves tool name and backfills missing MCP input."""
    client = DashkitACPClient(project_id="proj-min", ws_hub=WebSocketHub())
    entry = PromptEntry(id="prm-min", node_id="system", session_scope="project", prompt="test")
    client.begin_turn(entry)

    await client.session_update(
        "sess-min",
        ToolCallStart(
            tool_call_id="tc-min",
            title="Create node",
            name="mcp_dashkit_stage_create_node",
            status="in_progress",
            raw_input=None,
        ),
    )
    await client.record_mcp_tool_result(
        "stage_create_node",
        {"name": "Billing API", "node_id": "billing-api"},
        "completed",
        '{"nodeId": "billing-api"}',
    )
    await client.session_update(
        "sess-min",
        ToolCallProgress(
            tool_call_id="tc-min",
            name=None,
            title="Completed",
            status="completed",
            raw_input=None,
            raw_output=None,
        ),
    )

    await client.session_update(
        "sess-min",
        ToolCallStart(
            tool_call_id="tc-late",
            title="Connect nodes",
            name="mcp_dashkit_stage_connect_nodes",
            status="in_progress",
            raw_input=None,
        ),
    )
    await client.session_update(
        "sess-min",
        ToolCallProgress(
            tool_call_id="tc-late",
            name=None,
            title="Completed",
            status="completed",
            raw_input=None,
            raw_output=None,
        ),
    )
    await client.record_mcp_tool_result(
        "stage_connect_nodes",
        {"source_id": "billing-api", "target_id": "system"},
        "completed",
        '{"deduplicated": false, "staged": []}',
    )

    by_id = {tc.id: tc for tc in entry.tool_calls}
    assert by_id["tc-min"].name == "mcp_dashkit_stage_create_node"
    assert by_id["tc-min"].input == {"name": "Billing API", "node_id": "billing-api"}
    assert by_id["tc-min"].output == '{"nodeId": "billing-api"}'
    assert by_id["tc-late"].name == "mcp_dashkit_stage_connect_nodes"
    assert by_id["tc-late"].input == {"source_id": "billing-api", "target_id": "system"}
    assert by_id["tc-late"].output == '{"deduplicated": false, "staged": []}'


async def test_e2e_stdio_mcp_subprocess_reports_outputs_with_null_acp_raw_output(
    tmp_path: Path,
) -> None:
    """Verify a real stdio dashkit.mcp_server subprocess posts outputs back to Dashkit."""
    async with (
        _running_server(tmp_path) as (app, base_url, _ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        project_id = (await http.post("/api/projects", json={"name": "StdioToolIO"})).json()["id"]
        await http.post(
            f"/api/projects/{project_id}/nodes",
            json={"id": "app-root", "name": "App Root", "containerType": "frontend"},
        )

        client = DashkitACPClient(project_id=project_id, ws_hub=app.state.ws_hub)
        entry = PromptEntry(
            id="prm-stdio",
            node_id="app-root",
            session_scope="project",
            prompt="test stdio mcp",
        )
        client.begin_turn(entry)
        slot = app.state.acp_manager._get_or_create_slot(project_id, "project")
        slot.client = client

        env = dict(os.environ)
        env.update(
            {
                "DASHKIT_API_URL": base_url,
                "DASHKIT_PROJECT_ID": project_id,
                "DASHKIT_INTERNAL_TOKEN": "e2e-internal-token",
                "DASHKIT_SESSION_SCOPE": "project",
            }
        )
        params = StdioServerParameters(
            command=sys.executable,
            args=["-m", "dashkit.mcp_server"],
            env=env,
            cwd=str(tmp_path),
        )

        async with (
            stdio_client(params) as (read_stream, write_stream),
            ClientSession(read_stream, write_stream) as mcp_session,
        ):
            await mcp_session.initialize()

            await client.session_update(
                "sess-stdio",
                ToolCallStart(
                    tool_call_id="tc-stdio-graph",
                    title="Run mcp_dashkit_get_graph",
                    name="mcp_dashkit_get_graph",
                    status="in_progress",
                    raw_input={"toolSummary": "Inspect graph"},
                ),
            )
            graph_res = await mcp_session.call_tool("get_graph", {})
            assert graph_res.is_error is False
            await client.session_update(
                "sess-stdio",
                ToolCallProgress(
                    tool_call_id="tc-stdio-graph",
                    name=None,
                    status="completed",
                    raw_output=None,
                ),
            )

            create_args = {
                "name": "Ledger Service",
                "node_id": "ledger",
                "container_type": "service",
            }
            await client.session_update(
                "sess-stdio",
                ToolCallStart(
                    tool_call_id="tc-stdio-create",
                    title="Run mcp_dashkit_stage_create_node",
                    name="mcp_dashkit_stage_create_node",
                    status="in_progress",
                    raw_input={**create_args, "toolSummary": "Stage Ledger Service"},
                ),
            )
            create_res = await mcp_session.call_tool("stage_create_node", create_args)
            assert create_res.is_error is False
            await client.session_update(
                "sess-stdio",
                ToolCallProgress(
                    tool_call_id="tc-stdio-create",
                    name=None,
                    status="completed",
                    raw_output=None,
                ),
            )

        by_id = {tc.id: tc for tc in entry.tool_calls}
        assert by_id["tc-stdio-graph"].status == "completed"
        assert by_id["tc-stdio-graph"].name == "mcp_dashkit_get_graph"
        graph_out = json.loads(by_id["tc-stdio-graph"].output or "{}")
        assert graph_out["projectId"] == project_id
        assert any(node["id"] == "app-root" for node in graph_out["nodes"])

        assert by_id["tc-stdio-create"].status == "completed"
        assert by_id["tc-stdio-create"].name == "mcp_dashkit_stage_create_node"
        create_out = json.loads(by_id["tc-stdio-create"].output or "{}")
        assert create_out["nodeId"] == "ledger"
        assert len(create_out["staged"]) >= 1


async def test_e2e_prompt_revert_restores_staged_and_accepted_changes_and_resets_session(
    tmp_path: Path,
) -> None:
    """Verify reverting a prompt restores empty project + default name and resets ACP."""
    async with (
        _running_server(tmp_path) as (_app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        project_id = (await http.post("/api/projects", json={})).json()["id"]

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.snapshot

            # Turn 1 (nodeId=None on empty project): stages root + children; apply commits them.
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "Initial architecture turn",
                    }
                )
            )
            turn1_events = await _collect_until_turn_finished(ws, target_node_id=None)
            turn1_entry = turn1_events[-1]["entry"]
            assert turn1_entry["canRevert"] is True
            turn1_id = turn1_entry["id"]
            m1 = _SESSION_RE.search(turn1_entry["response"])
            assert m1 is not None
            first_session_id = m1.group(1)
            assert int(m1.group(2)) == 1

            apply_resp = await http.post(
                f"/api/projects/{project_id}/staging/apply",
                json={"mode": "all_non_rejected"},
            )
            assert apply_resp.status_code == 200
            applied_ws = json.loads(await asyncio.wait_for(ws.recv(), timeout=5.0))
            assert applied_ws["type"] == "project.updated"
            assert applied_ws["project"]["name"] == "React Dashboard"
            assert {n["id"] for n in applied_ws["project"]["nodes"]} == {
                "react-dashboard",
                "api-gateway",
                "auth-service",
            }

            # Turn 2: reuses same ACP session (turn=2) on committed root and stages extra changes.
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": "react-dashboard",
                        "prompt": "Second architecture turn",
                    }
                )
            )
            turn2_events = await _collect_until_turn_finished(
                ws, target_node_id="react-dashboard"
            )
            m2 = _SESSION_RE.search(turn2_events[-1]["entry"]["response"])
            assert m2 is not None
            assert m2.group(1) == first_session_id
            assert int(m2.group(2)) == 2

            # Revert before Turn 1: restores empty nodes and default "Untitled Project" name.
            revert_resp = await http.post(
                f"/api/projects/{project_id}/prompts/{turn1_id}/revert"
            )
            assert revert_resp.status_code == 200
            reverted_project = revert_resp.json()
            assert reverted_project["name"] == "Untitled Project"
            assert reverted_project["nodes"] == []
            assert reverted_project["edges"] == []
            assert reverted_project["stagedChanges"] == []
            assert reverted_project["promptHistory"] == []

            ws_updated = json.loads(await asyncio.wait_for(ws.recv(), timeout=5.0))
            assert ws_updated["type"] == "project.updated"
            assert ws_updated["project"]["name"] == "Untitled Project"
            assert ws_updated["project"]["nodes"] == []
            assert ws_updated["project"]["stagedChanges"] == []
            assert ws_updated["project"]["promptHistory"] == []

            # Next prompt must spawn a fresh ACP session (turn=1, new session_id).
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "Fresh post-revert turn",
                    }
                )
            )
            after_events = await _collect_until_turn_finished(ws, target_node_id=None)
            m_after = _SESSION_RE.search(after_events[-1]["entry"]["response"])
            assert m_after is not None
            assert m_after.group(1) != first_session_id
            assert int(m_after.group(2)) == 1


async def test_e2e_context_usage_streaming_and_clear_node_context_isolated_session(
    tmp_path: Path,
) -> None:
    """Verify agent.usage streaming/persistence and repeatable Clear context isolated sessions."""
    async with (
        _running_server(tmp_path) as (_app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        project_id = (await http.post("/api/projects", json={"name": "UsageAndClear"})).json()["id"]
        await http.post(
            f"/api/projects/{project_id}/nodes",
            json={"id": "app-root", "name": "App Root", "containerType": "frontend"},
        )

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.snapshot

            # Turn 1: shared 'project' session emits UsageUpdate (12k / 200k = 6.0%).
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": "app-root",
                        "prompt": "First shared turn",
                    }
                )
            )
            turn1 = await _collect_until_turn_finished(ws, target_node_id="app-root")
            usage_events_1 = [e for e in turn1 if e["type"] == "agent.usage"]
            assert len(usage_events_1) >= 1
            latest_usage_1 = usage_events_1[-1]["usage"]
            assert latest_usage_1["used"] == 12_000
            assert latest_usage_1["size"] == 200_000
            assert latest_usage_1["percent"] == 6.0
            assert latest_usage_1["inputTokens"] == 8_500
            assert latest_usage_1["outputTokens"] == 2_000
            assert latest_usage_1["thoughtTokens"] == 1_500
            assert latest_usage_1["totalTokens"] == 12_000
            assert turn1[-1]["entry"]["contextUsage"]["percent"] == 6.0
            assert turn1[-1]["entry"]["contextUsage"]["inputTokens"] == 8_500
            assert turn1[-1]["entry"]["contextUsage"]["outputTokens"] == 2_000
            assert turn1[-1]["entry"]["contextUsage"]["thoughtTokens"] == 1_500
            m1 = _SESSION_RE.search(turn1[-1]["entry"]["response"])
            assert m1 is not None
            shared_session_id = m1.group(1)
            assert int(m1.group(2)) == 1

            persisted = (await http.get(f"/api/projects/{project_id}")).json()
            assert persisted["promptHistory"][0]["contextUsage"]["percent"] == 6.0
            assert persisted["promptHistory"][0]["contextUsage"]["inputTokens"] == 8_500
            assert persisted["promptHistory"][0]["contextUsage"]["outputTokens"] == 2_000
            assert persisted["promptHistory"][0]["contextUsage"]["thoughtTokens"] == 1_500

            # Clear context -> sets isolatedSession=True and prepares a fresh isolated session.
            reset_one = await http.post(f"/api/projects/{project_id}/nodes/app-root/session/reset")
            assert reset_one.status_code == 200
            reset_proj = reset_one.json()
            assert next(n for n in reset_proj["nodes"] if n["id"] == "app-root")["isolatedSession"]
            ws_upd = json.loads(await asyncio.wait_for(ws.recv(), timeout=5.0))
            assert ws_upd["type"] == "project.updated"

            # Turn 2: fresh isolated node:app-root session (turn=1, 6.0%).
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": "app-root",
                        "prompt": "Second isolated turn",
                    }
                )
            )
            turn2 = await _collect_until_turn_finished(ws, target_node_id="app-root")
            assert turn2[-1]["entry"]["sessionScope"] == "node:app-root"
            assert turn2[-1]["entry"]["contextUsage"]["percent"] == 6.0
            assert turn2[-1]["entry"]["contextUsage"]["inputTokens"] == 8_500
            assert turn2[-1]["entry"]["contextUsage"]["outputTokens"] == 2_000
            assert turn2[-1]["entry"]["contextUsage"]["thoughtTokens"] == 1_500
            m2 = _SESSION_RE.search(turn2[-1]["entry"]["response"])
            assert m2 is not None
            isolated_session_id = m2.group(1)
            assert isolated_session_id != shared_session_id
            assert int(m2.group(2)) == 1

            # Turn 3: reuses the same isolated session (turn=2, 12.0%).
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": "app-root",
                        "prompt": "Third follow-up turn",
                    }
                )
            )
            turn3 = await _collect_until_turn_finished(ws, target_node_id="app-root")
            assert turn3[-1]["entry"]["contextUsage"]["percent"] == 12.0
            assert turn3[-1]["entry"]["contextUsage"]["inputTokens"] == 17_000
            assert turn3[-1]["entry"]["contextUsage"]["outputTokens"] == 4_000
            assert turn3[-1]["entry"]["contextUsage"]["thoughtTokens"] == 3_000
            m3 = _SESSION_RE.search(turn3[-1]["entry"]["response"])
            assert m3 is not None
            assert m3.group(1) == isolated_session_id
            assert int(m3.group(2)) == 2

            # Clear context again -> closes isolated session and starts another clean session.
            reset_two = await http.post(f"/api/projects/{project_id}/nodes/app-root/session/reset")
            assert reset_two.status_code == 200
            ws_upd_2 = json.loads(await asyncio.wait_for(ws.recv(), timeout=5.0))
            assert ws_upd_2["type"] == "project.updated"

            # Turn 4: brand-new isolated session (turn=1, 6.0%), all 4 turns preserved.
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": "app-root",
                        "prompt": "Fourth fresh isolated turn",
                    }
                )
            )
            turn4 = await _collect_until_turn_finished(ws, target_node_id="app-root")
            assert turn4[-1]["entry"]["sessionScope"] == "node:app-root"
            assert turn4[-1]["entry"]["contextUsage"]["percent"] == 6.0
            assert turn4[-1]["entry"]["contextUsage"]["inputTokens"] == 8_500
            assert turn4[-1]["entry"]["contextUsage"]["outputTokens"] == 2_000
            assert turn4[-1]["entry"]["contextUsage"]["thoughtTokens"] == 1_500
            m4 = _SESSION_RE.search(turn4[-1]["entry"]["response"])
            assert m4 is not None
            assert m4.group(1) != isolated_session_id
            assert int(m4.group(2)) == 1

            final_proj = (await http.get(f"/api/projects/{project_id}")).json()
            assert len(final_proj["promptHistory"]) == 4


async def test_e2e_plan_grill_flow_proceed_and_checkpoint_undo(tmp_path: Path) -> None:
    """Verify /plan /grill-me -> ask_question -> save_plan v1/v2 -> Proceed -> checkpoint undo."""
    async with (
        _running_server(tmp_path) as (_app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        project_id = (await http.post("/api/projects", json={})).json()["id"]

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.snapshot

            # Turn 1: /plan /grill-me -> sticky Plan/Grill mode, ask_question card, stage blocked.
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "/plan /grill-me Monitor document flows try_stage_in_plan",
                    }
                )
            )
            turn1 = await _collect_until_turn_finished(ws, target_node_id=None)
            t1_started = next(e for e in turn1 if e["type"] == "agent.turn_started")
            assert t1_started["planMode"] is True
            assert t1_started["grillActive"] is True

            t1_questions = next(e for e in turn1 if e["type"] == "agent.questions")
            assert len(t1_questions["questions"]) == 1
            assert t1_questions["questions"][0]["options"][0].startswith("(Recommended)")

            t1_finished = turn1[-1]["entry"]
            assert t1_finished["mode"] == "grill"
            assert t1_finished["commands"] == ["plan", "grill-me"]
            assert len(t1_finished["questions"]) == 1
            assert any(
                tc["status"] == "denied" and "Plan mode" in (tc["output"] or "")
                for tc in t1_finished["toolCalls"]
            )

            persisted_1 = (await http.get(f"/api/projects/{project_id}")).json()
            assert persisted_1["planMode"] is True
            assert persisted_1["grillActive"] is True
            assert persisted_1["stagedChanges"] == []
            t1_entry_id = t1_finished["id"]

            # Turn 2: Answer question card -> records answers on Turn 1, drafts Plan v1.
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "(Recommended) PostgreSQL + TimescaleDB",
                        "answeredEntryId": t1_entry_id,
                        "questionAnswers": [
                            {
                                "questionId": "q-1",
                                "selectedOptions": ["(Recommended) PostgreSQL + TimescaleDB"],
                            }
                        ],
                    }
                )
            )
            turn2 = await _collect_until_turn_finished(ws, target_node_id=None)
            t2_plan_evt = next(e for e in turn2 if e["type"] == "agent.plan")
            plan_v1_id = t2_plan_evt["plan"]["id"]
            assert t2_plan_evt["plan"]["version"] == 1
            assert t2_plan_evt["plan"]["status"] == "draft"
            t2_finished_evt = turn2[-1]
            assert t2_finished_evt["planMode"] is True
            assert t2_finished_evt["grillActive"] is False
            assert t2_finished_evt["activePlanId"] == plan_v1_id
            t2_entry_id = t2_finished_evt["entry"]["id"]

            persisted_2 = (await http.get(f"/api/projects/{project_id}")).json()
            assert persisted_2["promptHistory"][0]["answeredByEntryId"] == t2_entry_id
            assert persisted_2["promptHistory"][0]["questionAnswers"][0]["selectedOptions"] == [
                "(Recommended) PostgreSQL + TimescaleDB"
            ]

            # Turn 3: Sticky follow-up refinement without /plan -> drafts v2, supersedes v1.
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "Also add a dead-letter inspector table to the plan",
                    }
                )
            )
            turn3 = await _collect_until_turn_finished(ws, target_node_id=None)
            t3_plan_evt = next(e for e in turn3 if e["type"] == "agent.plan")
            plan_v2_id = t3_plan_evt["plan"]["id"]
            assert t3_plan_evt["plan"]["version"] == 2
            assert t3_plan_evt["plan"]["status"] == "draft"
            assert "Dead-Letter Inspector" in t3_plan_evt["plan"]["markdown"]
            t3_entry_id = turn3[-1]["entry"]["id"]

            persisted_3 = (await http.get(f"/api/projects/{project_id}")).json()
            assert persisted_3["activePlanId"] == plan_v2_id
            assert persisted_3["promptHistory"][1]["plan"]["status"] == "superseded"
            assert persisted_3["promptHistory"][2]["plan"]["status"] == "draft"
            assert persisted_3["stagedChanges"] == []

            # Turn 4: Proceed -> exits Plan mode, marks v2 approved, stages planned nodes & edges.
            await ws.send(
                json.dumps(
                    {
                        "type": "plan.proceed",
                        "planId": plan_v2_id,
                        "nodeId": None,
                    }
                )
            )
            turn4 = await _collect_until_turn_finished(ws, target_node_id=None)
            t4_finished = turn4[-1]
            assert t4_finished["planMode"] is False
            assert t4_finished["activePlanId"] is None
            assert t4_finished["entry"]["mode"] == "execute"
            assert t4_finished["entry"]["prompt"] == ""
            t4_entry_id = t4_finished["entry"]["id"]

            persisted_4 = (await http.get(f"/api/projects/{project_id}")).json()
            assert persisted_4["planMode"] is False
            assert persisted_4["promptHistory"][2]["plan"]["status"] == "approved"
            assert persisted_4["promptHistory"][3]["prompt"] == ""
            assert len(persisted_4["stagedChanges"]) >= 5

            # Undo Proceed turn -> returns to Plan mode with v2 back in "draft" and clean staging.
            rev4 = await http.post(f"/api/projects/{project_id}/prompts/{t4_entry_id}/revert")
            assert rev4.status_code == 200
            rev4_json = rev4.json()
            assert rev4_json["planMode"] is True
            assert rev4_json["activePlanId"] == plan_v2_id
            assert rev4_json["stagedChanges"] == []
            assert rev4_json["promptHistory"][2]["plan"]["status"] == "draft"
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.updated

            # Undo refinement turn -> v1 returns to active "draft".
            rev3 = await http.post(f"/api/projects/{project_id}/prompts/{t3_entry_id}/revert")
            assert rev3.status_code == 200
            rev3_json = rev3.json()
            assert rev3_json["activePlanId"] == plan_v1_id
            assert rev3_json["promptHistory"][1]["plan"]["status"] == "draft"
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.updated

            # Undo question-answer turn -> unlocks question card on Turn 1 & restores grillActive.
            rev2 = await http.post(f"/api/projects/{project_id}/prompts/{t2_entry_id}/revert")
            assert rev2.status_code == 200
            rev2_json = rev2.json()
            assert rev2_json["grillActive"] is True
            assert rev2_json["activePlanId"] is None
            assert rev2_json["promptHistory"][0]["questionAnswers"] == []
            assert rev2_json["promptHistory"][0]["answeredByEntryId"] is None


async def test_e2e_reconcile_mode_questions_unstage_apply_revert_and_qa_exit(
    tmp_path: Path,
) -> None:
    """Verify automatic reconcile mode: preview diffs + questions + unstage + apply/revert/QA."""
    async with (
        _running_server(tmp_path) as (_app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        project_id = (await http.post("/api/projects", json={"name": "RecTest"})).json()["id"]
        await http.post(
            f"/api/projects/{project_id}/nodes",
            json={"id": "react-dashboard", "name": "React Dashboard", "containerType": "frontend"},
        )
        await http.post(
            f"/api/projects/{project_id}/nodes",
            json={
                "id": "api-gateway",
                "name": "API Gateway",
                "containerType": "service",
                "parentId": "react-dashboard",
                "description": "Original gateway",
            },
        )
        await http.post(
            f"/api/projects/{project_id}/nodes",
            json={
                "id": "auth-service",
                "name": "Auth Service",
                "containerType": "service",
                "parentId": "react-dashboard",
                "description": "Original auth",
            },
        )

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.snapshot

            # 1) Pure Q&A on committed graph -> enters reconcile transiently, auto-exits cleanly.
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "pure_question explain current setup",
                    }
                )
            )
            qa_events = await _collect_until_turn_finished(ws, target_node_id=None)
            assert qa_events[-1]["reconciliationMode"] is False
            assert qa_events[-1]["entry"]["mode"] == "execute"
            assert qa_events[-1]["entry"]["reconciliation"] is None
            m_qa = _SESSION_RE.search(qa_events[-1]["entry"]["response"])
            assert m_qa is not None
            sess_id = m_qa.group(1)

            # 2) Modification prompt on committed graph -> live preview diff + ask_question.
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "reconcile_modify add rate limiting",
                    }
                )
            )
            mod_events = await _collect_until_turn_finished(ws, target_node_id=None)
            assert mod_events[-1]["reconciliationMode"] is True
            assert mod_events[-1]["entry"]["mode"] == "reconcile"
            assert len(mod_events[-1]["entry"]["questions"]) == 1
            mod_entry_id = mod_events[-1]["entry"]["id"]

            proj_mid = (await http.get(f"/api/projects/{project_id}")).json()
            assert len(proj_mid["stagedChanges"]) == 1
            assert proj_mid["stagedChanges"][0]["targetId"] == "api-gateway"

            # 3) Answer reconciliation question -> stages auth-service update + saves v1.
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "(Recommended) Update Auth Service to match",
                        "answeredEntryId": mod_entry_id,
                        "questionAnswers": [
                            {
                                "questionId": "q-1",
                                "selectedOptions": ["(Recommended) Update Auth Service to match"],
                            }
                        ],
                    }
                )
            )
            v1_events = await _collect_until_turn_finished(ws, target_node_id=None)
            rec_v1_evt = next(e for e in v1_events if e["type"] == "agent.reconciliation")
            rec_v1_id = rec_v1_evt["reconciliation"]["id"]
            assert rec_v1_evt["reconciliation"]["version"] == 1
            assert rec_v1_evt["reconciliation"]["status"] == "pending"

            # 4) Refinement prompt -> unstages auth-service + saves v2, supersedes v1.
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "reconcile_unstage keep auth service unchanged",
                    }
                )
            )
            v2_events = await _collect_until_turn_finished(ws, target_node_id=None)
            rec_v2_evt = next(e for e in v2_events if e["type"] == "agent.reconciliation")
            rec_v2_id = rec_v2_evt["reconciliation"]["id"]
            assert rec_v2_evt["reconciliation"]["version"] == 2
            assert rec_v2_evt["reconciliation"]["stagedChangeCount"] == 1

            proj_v2 = (await http.get(f"/api/projects/{project_id}")).json()
            assert len(proj_v2["stagedChanges"]) == 1
            assert proj_v2["stagedChanges"][0]["targetId"] == "api-gateway"
            assert proj_v2["promptHistory"][2]["reconciliation"]["id"] == rec_v1_id
            assert proj_v2["promptHistory"][2]["reconciliation"]["status"] == "superseded"

            # 5) Revert reconciliation -> restores original baseline, marks v2 reverted,
            #    preserves chat & live ACP session!
            rev_resp = await http.post(
                f"/api/projects/{project_id}/reconciliation/{rec_v2_id}/revert"
            )
            assert rev_resp.status_code == 200
            rev_proj = rev_resp.json()
            assert rev_proj["reconciliationMode"] is False
            assert rev_proj["activeReconciliationId"] is None
            assert rev_proj["stagedChanges"] == []
            assert rev_proj["promptHistory"][3]["reconciliation"]["status"] == "reverted"
            assert "User reverted reconciliation" in rev_proj["pendingContextNotes"][-1]
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.updated

            # Next prompt still reuses the same live ACP session!
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "pure_question confirm session alive",
                    }
                )
            )
            after_rev = await _collect_until_turn_finished(ws, target_node_id=None)
            m_after = _SESSION_RE.search(after_rev[-1]["entry"]["response"])
            assert m_after is not None
            assert m_after.group(1) == sess_id

            # 6) Start new modification + answer + click Reconcile (/apply) -> commits!
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "reconcile_modify second pass",
                    }
                )
            )
            mod2 = await _collect_until_turn_finished(ws, target_node_id=None)
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": None,
                        "prompt": "(Recommended) Update Auth Service to match",
                        "answeredEntryId": mod2[-1]["entry"]["id"],
                        "questionAnswers": [
                            {
                                "questionId": "q-1",
                                "selectedOptions": ["(Recommended) Update Auth Service to match"],
                            }
                        ],
                    }
                )
            )
            v3_events = await _collect_until_turn_finished(ws, target_node_id=None)
            rec_v3_id = next(
                e["reconciliation"]["id"]
                for e in v3_events
                if e["type"] == "agent.reconciliation"
            )
            apply_resp = await http.post(
                f"/api/projects/{project_id}/reconciliation/{rec_v3_id}/apply"
            )
            assert apply_resp.status_code == 200
            applied = apply_resp.json()["project"]
            assert applied["reconciliationMode"] is False
            assert applied["activeReconciliationId"] is None
            assert applied["stagedChanges"] == []
            api_node = next(n for n in applied["nodes"] if n["id"] == "api-gateway")
            auth_node = next(n for n in applied["nodes"] if n["id"] == "auth-service")
            assert api_node["description"] == "Updated API Gateway with rate limits"
            assert auth_node["description"] == "Auth Service enforcing rate-limit JWT claims"
            assert applied["promptHistory"][-1]["reconciliation"]["status"] == "approved"




