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
    """Verify full WS prompt -> ACP -> stdio MCP -> staging broadcast -> REST apply loop."""
    async with (
        _running_server(tmp_path) as (_app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        created = (await http.post("/api/projects", json={"name": "E2E System"})).json()
        project_id = created["id"]

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            snapshot = json.loads(await asyncio.wait_for(ws.recv(), timeout=5.0))
            assert snapshot["type"] == "project.snapshot"
            assert snapshot["project"]["id"] == project_id

            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": "system",
                        "prompt": "Propose an API gateway and auth service",
                    }
                )
            )
            events = await _collect_until_turn_finished(ws, target_node_id="system")

        event_types = [e["type"] for e in events]
        assert "agent.turn_started" in event_types
        assert "agent.thought" in event_types
        assert "agent.tool_call" in event_types
        assert "staging.updated" in event_types
        assert "agent.chunk" in event_types
        assert event_types[-1] == "agent.turn_finished"

        finished = events[-1]
        assert finished["status"] == "completed"
        assert finished["entry"]["sessionScope"] == "project"
        assert "api-gateway" in finished["entry"]["response"]

        last_staging = [e for e in events if e["type"] == "staging.updated"][-1]
        staged_changes = last_staging["stagedChanges"]
        # 2 nodes + 2 auto-staged hierarchy edges + 1 relation edge = 5 staged changes.
        assert len(staged_changes) == 5
        assert all(c["sourceNodeId"] == "system" for c in staged_changes)

        # Apply staged changes via REST and verify committed graph + persisted promptHistory.
        applied = (
            await http.post(
                f"/api/projects/{project_id}/staging/apply",
                json={"mode": "all_non_rejected"},
            )
        ).json()
        assert len(applied["appliedIds"]) == 5
        assert applied["skippedIds"] == []
        node_ids = {n["id"] for n in applied["project"]["nodes"]}
        assert node_ids == {"system", "api-gateway", "auth-service"}
        nodes_by_id = {n["id"]: n for n in applied["project"]["nodes"]}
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

        # Verify target node prompt was synced to REST state and persisted to disk.
        reloaded = (await http.get(f"/api/projects/{project_id}")).json()
        reloaded_system = next(n for n in reloaded["nodes"] if n["id"] == "system")
        assert reloaded_system["prompt"] == "Propose an API gateway and auth service"
        disk_project = json.loads((tmp_path / "projects" / f"{project_id}.json").read_text())
        disk_system = next(n for n in disk_project["nodes"] if n["id"] == "system")
        assert disk_system["prompt"] == "Propose an API gateway and auth service"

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
                        "nodeId": "system",
                        "prompt": "try_shell then map architecture",
                    }
                )
            )
            events = await _collect_until_turn_finished(ws, target_node_id="system")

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
        assert len(project["stagedChanges"]) == 5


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
            json={"id": "web", "name": "Web App", "parentId": "system", "isolatedSession": False},
        )
        await http.post(
            f"/api/projects/{project_id}/nodes",
            json={
                "id": "payments",
                "name": "Payments",
                "parentId": "system",
                "isolatedSession": True,
            },
        )

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.snapshot

            # Turn 1: system node (shared 'project' session).
            await ws.send(
                json.dumps({"type": "prompt.send", "nodeId": "system", "prompt": "Turn 1"})
            )
            turn1 = await _collect_until_turn_finished(ws, target_node_id="system")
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
        assert sources == {"system", "web", "payments"}
        prompts_by_id = {n["id"]: n["prompt"] for n in project["nodes"]}
        assert prompts_by_id["system"] == "Turn 1"
        assert prompts_by_id["web"] == "Turn 2"
        assert prompts_by_id["payments"] == "Turn 3"


async def test_e2e_prompt_cancel_and_shutdown_reaps_all_child_processes(
    tmp_path: Path,
) -> None:
    """Verify prompt.cancel cancels in-flight turn and lifespan shutdown leaves zero orphans."""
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
                        "nodeId": "system",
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

            for session in app.state.acp_manager._sessions.values():
                if session.process is not None and session.process.pid is not None:
                    spawned_pids.append(session.process.pid)
            assert len(spawned_pids) == 1
            assert _pid_is_alive(spawned_pids[0]) is True

            await ws.send(json.dumps({"type": "prompt.cancel", "nodeId": "system"}))
            tail_events = await _collect_until_turn_finished(ws, target_node_id="system")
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
            json={
                "id": "dashboard",
                "name": "Operations Dashboard",
                "containerType": "webapp",
                "parentId": "system",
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
    """Verify prompting a proposed node refines its spec and single-change Accept commits it."""
    async with (
        _running_server(tmp_path) as (_app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        project_id = (await http.post("/api/projects", json={"name": "ProposedPromptE2E"})).json()[
            "id"
        ]

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            await asyncio.wait_for(ws.recv(), timeout=5.0)  # project.snapshot
            await ws.send(
                json.dumps(
                    {
                        "type": "prompt.send",
                        "nodeId": "system",
                        "prompt": "Generate initial architecture",
                    }
                )
            )
            root_events = await _collect_until_turn_finished(ws, target_node_id="system")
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
        assert {n["id"] for n in accepted_project["nodes"]} == {"system", "api-gateway"}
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

    expected_containers = ["webapp", "service", "database", "queue", "external"]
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

    connect_props = tools_by_name["stage_connect_nodes"].parameters["properties"]
    assert connect_props["kind"]["default"] == "relation"
    assert connect_props["kind"]["enum"] == ["hierarchy", "relation"]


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

