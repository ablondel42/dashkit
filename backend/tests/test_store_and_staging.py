"""Tests covering Dashkit models, atomic JSON store, staging engine, REST API, and WS hub."""

import asyncio
import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from starlette.websockets import WebSocketDisconnect

from dashkit.acp_manager import build_prompt_envelope
from dashkit.main import create_app
from dashkit.models import (
    CreateEdgeRequest,
    CreateNodeRequest,
    GraphNode,
    Project,
    PromptEntry,
    StageChangeRequest,
    StagedChange,
    ToolCallRecord,
    UpdateNodeRequest,
    UpdateProjectRequest,
)
from dashkit.staging import (
    apply_single_staged_change,
    apply_staged_changes,
    compute_projected_graph,
    discard_staged_changes,
    set_change_status,
    stage_change,
)
from dashkit.store import ROOT_NODE_ID, EntityNotFoundError, ProjectNotFoundError, ProjectStore
from dashkit.ws_hub import WebSocketHub


class _FakeWebSocket:
    """Minimal in-memory WebSocket test double for verifying WebSocketHub pruning."""

    def __init__(self, *, fail_on_send: bool = False) -> None:
        """Configure whether send_json raises a simulated transport failure."""
        self.accepted = False
        self.closed = False
        self.fail_on_send = fail_on_send
        self.sent: list[dict[str, Any]] = []

    async def accept(self) -> None:
        """Record WebSocket acceptance."""
        self.accepted = True

    async def send_json(self, data: dict[str, Any]) -> None:
        """Record outgoing JSON payload or simulate a broken connection."""
        if self.fail_on_send:
            raise RuntimeError("socket broken")
        self.sent.append(data)

    async def close(self) -> None:
        """Record WebSocket close."""
        self.closed = True


def test_models_serialize_camel_case_and_accept_both_casings() -> None:
    """Verify Pydantic models emit camelCase wire keys and parse camelCase/snake_case."""
    node = GraphNode.model_validate(
        {
            "id": "svc-auth",
            "kind": "component",
            "name": "Auth",
            "parentId": "system",
            "isolatedSession": True,
            "createdBy": "agent",
        }
    )
    dumped_node = node.model_dump(mode="json", by_alias=True)
    assert dumped_node["parentId"] == "system"
    assert dumped_node["isolatedSession"] is True
    assert dumped_node["createdBy"] == "agent"
    assert "parent_id" not in dumped_node

    entry = PromptEntry(
        id="prm-1",
        node_id="svc-auth",
        session_scope="node:svc-auth",
        prompt="Inspect auth flow",
        tool_calls=[
            ToolCallRecord(
                id="tc-1",
                name="get_graph",
                status="completed",
                input={"detail": True},
                output="ok",
            )
        ],
    )
    dumped_entry = entry.model_dump(mode="json", by_alias=True)
    assert dumped_entry["nodeId"] == "svc-auth"
    assert dumped_entry["sessionScope"] == "node:svc-auth"
    assert dumped_entry["toolCalls"][0]["status"] == "completed"
    assert "createdAt" in dumped_entry


async def test_store_persistence_across_reload_and_root_invariants(tmp_path: Path) -> None:
    """Verify atomic JSON persistence, root node initialization, sync, and reload fidelity."""
    store = ProjectStore(data_dir=tmp_path)
    created = await store.create_project(name=None, repo_path="/tmp/sample-repo")

    assert created.name == "Untitled System"
    assert created.repo_path == "/tmp/sample-repo"
    assert len(created.nodes) == 1
    root = created.nodes[0]
    assert root.id == ROOT_NODE_ID
    assert root.kind == "system"
    assert root.name == "Untitled System"
    assert root.parent_id is None
    assert root.created_by == "user"

    # No temporary files should remain after atomic writes.
    leftover_tmps = list((tmp_path / "projects").glob("*.tmp"))
    assert leftover_tmps == []

    # Updating root node name syncs project.name.
    updated = await store.update_node(
        created.id,
        ROOT_NODE_ID,
        UpdateNodeRequest(name="Payments Platform", description="Core ledger"),
    )
    assert updated.name == "Payments Platform"
    assert updated.nodes[0].name == "Payments Platform"

    # Updating project.name syncs root node name back.
    renamed = await store.update_project(created.id, UpdateProjectRequest(name="Ledger System"))
    assert renamed.name == "Ledger System"
    assert renamed.nodes[0].name == "Ledger System"

    # Deleting root node is forbidden.
    with pytest.raises(ValueError, match="root 'system'"):
        await store.delete_node(created.id, ROOT_NODE_ID)

    # Fresh ProjectStore instance reloads exact persisted state from disk.
    reloaded_store = ProjectStore(data_dir=tmp_path)
    reloaded = await reloaded_store.get_project(created.id)
    assert reloaded.id == created.id
    assert reloaded.name == "Ledger System"
    assert reloaded.repo_path == "/tmp/sample-repo"
    assert reloaded.nodes[0].description == "Core ledger"

    summaries = await reloaded_store.list_projects()
    assert len(summaries) == 1
    assert summaries[0].id == created.id
    assert summaries[0].node_count == 1


async def test_store_delete_node_cascades_subtree_and_preserves_siblings(
    tmp_path: Path,
) -> None:
    """Verify deleting a node cascade-deletes its subtree without touching siblings or root."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Shop")

    await store.create_node(
        project.id,
        CreateNodeRequest(id="backend", name="Backend", parent_id="system"),
    )
    await store.create_node(
        project.id,
        CreateNodeRequest(id="orders", name="Orders", parent_id="backend"),
    )
    await store.create_node(
        project.id,
        CreateNodeRequest(id="sub-orders", name="Sub Orders", parent_id="orders"),
    )
    await store.create_node(
        project.id,
        CreateNodeRequest(id="web", name="Web", parent_id="system"),
    )
    await store.create_edge(
        project.id,
        CreateEdgeRequest(source="web", target="backend", label="REST", kind="relation"),
    )
    await store.create_edge(
        project.id,
        CreateEdgeRequest(source="web", target="orders", label="queries", kind="relation"),
    )

    loaded = await store.get_project(project.id)
    stage_change(
        loaded,
        StageChangeRequest(
            op="create_node",
            target_id="orders-cache",
            payload={"name": "Orders Cache", "parentId": "orders"},
        ),
    )
    stage_change(
        loaded,
        StageChangeRequest(
            op="create_node",
            target_id="web-router",
            payload={"name": "Web Router", "parentId": "web"},
        ),
    )
    await store.save_project(loaded)

    after_delete = await store.delete_node(project.id, "backend")
    node_map = {n.id: n for n in after_delete.nodes}
    assert set(node_map.keys()) == {"system", "web"}
    assert node_map["web"].parent_id == "system"

    # Every edge touching backend, orders, or sub-orders is removed; only system->web remains.
    assert [(e.source, e.target, e.kind) for e in after_delete.edges] == [
        ("system", "web", "hierarchy")
    ]

    # Staged child under deleted descendant 'orders' is pruned; staged child under 'web' survives.
    staged_targets = {c.target_id for c in after_delete.staged_changes if c.op == "create_node"}
    assert staged_targets == {"web-router"}

    # Cycle detection prevents making a node a child of its own descendant.
    await store.create_node(
        project.id,
        CreateNodeRequest(id="web-auth", name="Web Auth", parent_id="web"),
    )
    with pytest.raises(ValueError, match="cycle"):
        await store.update_node(project.id, "web", UpdateNodeRequest(parent_id="web-auth"))


async def test_store_concurrent_mutations_preserve_all_updates(tmp_path: Path) -> None:
    """Verify per-project asyncio locking prevents lost updates under concurrent writes."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Concurrent")

    await asyncio.gather(
        *(
            store.create_node(
                project.id,
                CreateNodeRequest(id=f"svc-{idx}", name=f"Service {idx}", parent_id="system"),
            )
            for idx in range(12)
        )
    )

    final_project = await store.get_project(project.id)
    assert len(final_project.nodes) == 13
    assert len(final_project.edges) == 12


async def test_store_rejects_path_traversal_and_missing_projects(tmp_path: Path) -> None:
    """Verify invalid project IDs raise ValueError and unknown IDs raise ProjectNotFoundError."""
    store = ProjectStore(data_dir=tmp_path)
    with pytest.raises(ValueError, match="Invalid project ID"):
        await store.get_project("../escape")
    with pytest.raises(ProjectNotFoundError):
        await store.get_project("proj-does-not-exist")


async def test_staging_projected_graph_and_multi_step_mcp_flow(tmp_path: Path) -> None:
    """Verify multi-call staging references newly staged nodes and deduplicates edges."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Cloud")

    # Stage first node under root -> auto-stages hierarchy edge.
    api_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="api",
            payload={"name": "API Gateway", "parentId": "system", "tags": ["edge"]},
            source_node_id="system",
        ),
    )
    assert len(api_changes) == 2
    assert api_changes[0].op == "create_node"
    assert api_changes[1].op == "create_edge"
    assert api_changes[1].payload["kind"] == "hierarchy"

    # Stage second node parented to the NOT-YET-COMMITTED 'api' node.
    auth_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="auth",
            payload={"name": "Auth Service", "parentId": "api"},
        ),
    )
    assert len(auth_changes) == 2

    # Stage a relation edge between the two staged nodes.
    rel_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_edge",
            payload={
                "source": "api",
                "target": "auth",
                "label": "verify JWT",
                "kind": "relation",
            },
        ),
    )
    assert len(rel_changes) == 1

    # Duplicate edge staging deduplicates cleanly.
    dup_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_edge",
            payload={
                "source": "api",
                "target": "auth",
                "label": "verify JWT",
                "kind": "relation",
            },
        ),
    )
    assert dup_changes == []

    # Updating a staged node captures its 'before' snapshot from the projected graph.
    upd_changes = stage_change(
        project,
        StageChangeRequest(
            op="update_node",
            target_id="auth",
            payload={"description": "Handles OAuth2"},
        ),
    )
    assert len(upd_changes) == 1
    assert upd_changes[0].before is not None
    assert upd_changes[0].before["name"] == "Auth Service"
    assert upd_changes[0].before["description"] == ""

    # Deleting root via staging is forbidden.
    with pytest.raises(ValueError, match="root 'system'"):
        stage_change(project, StageChangeRequest(op="delete_node", target_id="system"))

    # Staging a new node with kind='system' is forbidden.
    with pytest.raises(ValueError, match="kind 'component'"):
        stage_change(
            project,
            StageChangeRequest(
                op="create_node",
                payload={"name": "Second Root", "kind": "system", "parentId": "system"},
            ),
        )

    # Deleting nonexistent edge fails validation.
    with pytest.raises(ValueError, match="does not exist"):
        stage_change(project, StageChangeRequest(op="delete_edge", target_id="missing-edge"))

    # Committed graph is still untouched, while projected graph has all 3 nodes and 3 edges.
    assert len(project.nodes) == 1
    assert len(project.edges) == 0
    proj_nodes, proj_edges = compute_projected_graph(project)
    assert {n.id for n in proj_nodes} == {"system", "api", "auth"}
    assert len(proj_edges) == 3


async def test_staging_partial_accept_skips_orphan_edges_and_protects_root(tmp_path: Path) -> None:
    """Verify partial acceptance skips orphan edges, protects root, and honors apply modes."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Partial")

    api_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="api",
            payload={"name": "API", "parentId": "system"},
        ),
    )
    auth_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="auth",
            payload={"name": "Auth", "parentId": "api"},
        ),
    )
    rel_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_edge",
            payload={"source": "api", "target": "auth", "label": "calls", "kind": "relation"},
        ),
    )

    # Reject the 'auth' node creation while leaving its hierarchy and relation edges pending.
    set_change_status(project, auth_changes[0].id, "rejected")
    # Inject forged delete_node('system') and kind='system' create_node to guard apply.
    forged_root_del = StagedChange(id="chg-forged-root", op="delete_node", target_id="system")
    forged_second_root = StagedChange(
        id="chg-forged-system",
        op="create_node",
        target_id="second-root",
        payload={"name": "Forged System", "kind": "system", "parentId": "system"},
    )
    project.staged_changes.extend([forged_root_del, forged_second_root])

    updated, applied_ids, skipped_ids = apply_staged_changes(project, mode="all_non_rejected")

    assert api_changes[0].id in applied_ids
    assert api_changes[1].id in applied_ids
    assert auth_changes[1].id in skipped_ids
    assert rel_changes[0].id in skipped_ids
    assert forged_root_del.id in skipped_ids
    assert forged_second_root.id in skipped_ids

    committed_node_ids = {n.id for n in updated.nodes}
    assert committed_node_ids == {"system", "api"}
    assert len(updated.edges) == 1
    assert updated.edges[0].source == "system"
    assert updated.edges[0].target == "api"
    assert updated.staged_changes == []


async def test_staging_accepted_only_mode_and_discard(tmp_path: Path) -> None:
    """Verify accepted_only leaves pending changes queued and discard clears everything."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Modes")

    first = stage_change(
        project,
        StageChangeRequest(op="create_node", target_id="one", payload={"name": "One"}),
    )
    second = stage_change(
        project,
        StageChangeRequest(op="create_node", target_id="two", payload={"name": "Two"}),
    )
    third = stage_change(
        project,
        StageChangeRequest(op="create_node", target_id="three", payload={"name": "Three"}),
    )

    set_change_status(project, first[0].id, "accepted")
    set_change_status(project, third[0].id, "rejected")
    with pytest.raises(EntityNotFoundError):
        set_change_status(project, "chg-nonexistent", "accepted")

    applied_proj, applied_ids, skipped_ids = apply_staged_changes(project, mode="accepted_only")
    assert applied_ids == [first[0].id]
    assert skipped_ids == []
    assert {n.id for n in applied_proj.nodes} == {"system", "one"}
    # Pending change 'two' stays queued while accepted 'one' and rejected 'three' were cleared.
    assert [c.id for c in applied_proj.staged_changes] == [second[0].id]

    discarded = discard_staged_changes(applied_proj)
    assert discarded.staged_changes == []
    assert {n.id for n in discarded.nodes} == {"system", "one"}


async def test_staging_delete_node_stages_incident_edges_and_applies_cleanly(
    tmp_path: Path,
) -> None:
    """Verify delete_node staging queues incident edge removals and commits cleanly."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="DeleteFlow")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="worker", name="Worker", parent_id="system"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="queue", name="Queue", parent_id="system"),
    )
    project = await store.create_edge(
        project.id,
        CreateEdgeRequest(source="queue", target="worker", label="jobs", kind="relation"),
    )

    staged = stage_change(project, StageChangeRequest(op="delete_node", target_id="worker"))
    assert staged[0].op == "delete_node"
    assert staged[0].target_id == "worker"
    assert len(staged) == 3  # 1 delete_node + 2 incident edges (hierarchy + relation)
    assert all(c.op == "delete_edge" for c in staged[1:])

    committed, applied_ids, skipped_ids = apply_staged_changes(project, mode="all_non_rejected")
    assert len(applied_ids) == 3
    assert skipped_ids == []
    assert {n.id for n in committed.nodes} == {"system", "queue"}
    assert all(e.source != "worker" and e.target != "worker" for e in committed.edges)


def test_api_rest_internal_auth_and_websocket_live_broadcasts(tmp_path: Path) -> None:
    """Verify REST CRUD, internal token enforcement, CORS, and live WebSocket events."""
    token = "test-secret-token"
    app = create_app(data_dir=tmp_path, internal_token=token, attach_acp=False)

    with TestClient(app) as client:
        # Health + CORS check.
        health = client.get("/api/health", headers={"Origin": "http://localhost:5173"})
        assert health.status_code == 200
        assert health.json() == {"status": "healthy"}
        assert health.headers.get("access-control-allow-origin") == "http://localhost:5173"

        # Create & list project.
        created = client.post(
            "/api/projects",
            json={"name": "Demo Cockpit", "repoPath": "/tmp/demo"},
        )
        assert created.status_code == 200
        proj_json = created.json()
        project_id = proj_json["id"]
        assert proj_json["repoPath"] == "/tmp/demo"
        assert proj_json["nodes"][0]["id"] == "system"
        assert "stagedChanges" in proj_json
        assert "promptHistory" in proj_json

        listing = client.get("/api/projects")
        assert listing.status_code == 200
        assert len(listing.json()["projects"]) == 1

        # Deleting root returns HTTP 400.
        del_root = client.delete(f"/api/projects/{project_id}/nodes/system")
        assert del_root.status_code == 400

        # Internal endpoints reject missing or wrong X-Dashkit-Token with HTTP 401.
        assert client.get(f"/internal/projects/{project_id}/graph").status_code == 401
        assert (
            client.get(
                f"/internal/projects/{project_id}/graph",
                headers={"X-Dashkit-Token": "wrong-token"},
            ).status_code
            == 401
        )
        assert (
            client.post(
                f"/internal/projects/{project_id}/stage",
                json={"op": "create_node", "payload": {"name": "Blocked"}},
            ).status_code
            == 401
        )

        # WebSocket snapshot, ping/pong, ACP-unattached error, and live staging/apply broadcasts.
        with client.websocket_connect(f"/ws/projects/{project_id}") as ws:
            snapshot = ws.receive_json()
            assert snapshot["type"] == "project.snapshot"
            assert snapshot["project"]["id"] == project_id

            ws.send_json({"type": "ping"})
            assert ws.receive_json() == {"type": "pong"}

            ws.send_json({"type": "prompt.send", "nodeId": "system", "prompt": "Map repo"})
            err = ws.receive_json()
            assert err["type"] == "agent.error"
            assert err["nodeId"] == "system"
            assert "ACP manager not attached" in err["error"]

            ws.send_json({"type": "prompt.cancel", "nodeId": "system"})
            cancel_err = ws.receive_json()
            assert cancel_err["type"] == "agent.error"
            assert "ACP manager not attached" in cancel_err["error"]

            # Stage via authenticated internal route -> triggers live WS staging.updated broadcast.
            stage_resp = client.post(
                f"/internal/projects/{project_id}/stage",
                headers={"X-Dashkit-Token": token},
                json={
                    "op": "create_node",
                    "targetId": "billing",
                    "payload": {"name": "Billing", "parentId": "system"},
                    "sourceNodeId": "system",
                },
            )
            assert stage_resp.status_code == 200
            staged_payload = stage_resp.json()
            assert len(staged_payload["staged"]) == 2

            ws_staging = ws.receive_json()
            assert ws_staging["type"] == "staging.updated"
            assert len(ws_staging["stagedChanges"]) == 2
            assert ws_staging["stagedChanges"][0]["targetId"] == "billing"

            # Internal projected graph includes the newly staged node and hierarchy edge.
            graph_resp = client.get(
                f"/internal/projects/{project_id}/graph",
                headers={"X-Dashkit-Token": token},
            )
            assert graph_resp.status_code == 200
            graph_json = graph_resp.json()
            assert {n["id"] for n in graph_json["nodes"]} == {"system", "billing"}
            assert len(graph_json["edges"]) == 1

            # Update staged change status via REST -> broadcasts staging.updated.
            first_change_id = staged_payload["staged"][0]["id"]
            patch_resp = client.patch(
                f"/api/projects/{project_id}/staging/{first_change_id}",
                json={"status": "accepted"},
            )
            assert patch_resp.status_code == 200
            ws_status = ws.receive_json()
            assert ws_status["type"] == "staging.updated"
            assert ws_status["stagedChanges"][0]["status"] == "accepted"

            # Apply staging via REST -> returns camelCase appliedIds/skippedIds & broadcasts update.
            apply_resp = client.post(
                f"/api/projects/{project_id}/staging/apply",
                json={"mode": "all_non_rejected"},
            )
            assert apply_resp.status_code == 200
            apply_json = apply_resp.json()
            assert len(apply_json["appliedIds"]) == 2
            assert apply_json["skippedIds"] == []
            assert {n["id"] for n in apply_json["project"]["nodes"]} == {"system", "billing"}

            ws_updated = ws.receive_json()
            assert ws_updated["type"] == "project.updated"
            assert {n["id"] for n in ws_updated["project"]["nodes"]} == {"system", "billing"}

        # Node & edge REST endpoints + project delete.
        add_edge_resp = client.post(
            f"/api/projects/{project_id}/edges",
            json={"source": "billing", "target": "system", "label": "metrics", "kind": "relation"},
        )
        assert add_edge_resp.status_code == 200
        rel_edge = next(
            e for e in add_edge_resp.json()["edges"] if e["kind"] == "relation"
        )
        del_edge_resp = client.delete(f"/api/projects/{project_id}/edges/{rel_edge['id']}")
        assert del_edge_resp.status_code == 200
        assert all(e["id"] != rel_edge["id"] for e in del_edge_resp.json()["edges"])

        # Discard staging endpoint clears staged items.
        stage_discard = client.post(
            f"/internal/projects/{project_id}/stage",
            headers={"X-Dashkit-Token": token},
            json={"op": "create_node", "targetId": "temp", "payload": {"name": "Temp"}},
        )
        assert stage_discard.status_code == 200
        discarded_resp = client.post(f"/api/projects/{project_id}/staging/discard")
        assert discarded_resp.status_code == 200
        assert discarded_resp.json()["stagedChanges"] == []

        # Nonexistent project WebSocket closes cleanly with 4404.
        with (
            pytest.raises(WebSocketDisconnect) as exc_info,
            client.websocket_connect("/ws/projects/proj-missing") as bad_ws,
        ):
            bad_ws.receive_json()
        assert exc_info.value.code == 4404

        # Delete project removes it from disk.
        deleted = client.delete(f"/api/projects/{project_id}")
        assert deleted.status_code == 200
        assert deleted.json() == {"deleted": True, "id": project_id}
        assert client.get(f"/api/projects/{project_id}").status_code == 404


async def test_ws_hub_drops_broken_sockets_during_broadcast() -> None:
    """Verify WebSocketHub removes broken connections cleanly while delivering to healthy peers."""
    hub = WebSocketHub()
    healthy = _FakeWebSocket(fail_on_send=False)
    broken = _FakeWebSocket(fail_on_send=True)

    await hub.connect("proj-1", healthy)  # type: ignore[arg-type]
    await hub.connect("proj-1", broken)  # type: ignore[arg-type]
    assert hub.connection_count("proj-1") == 2

    await hub.broadcast("proj-1", {"type": "ping"})
    assert healthy.sent == [{"type": "ping"}]
    assert hub.connection_count("proj-1") == 1

    await hub.close_all()
    assert healthy.closed is True
    assert hub.connection_count("proj-1") == 0


def test_app_generates_default_internal_token_when_omitted(tmp_path: Path) -> None:
    """Verify create_app generates a strong random internal_token when none is provided."""
    app = create_app(data_dir=tmp_path)
    assert isinstance(app.state.internal_token, str)
    assert len(app.state.internal_token) >= 32
    # Confirm Project round-trip validation from raw dict matches store expectations.
    parsed = Project.model_validate(
        {
            "id": "proj-1",
            "name": "Check",
            "nodes": [{"id": "system", "kind": "system", "name": "Check"}],
        }
    )
    assert parsed.to_summary().node_count == 1


async def test_staging_chronological_reparenting_preserves_new_parent(tmp_path: Path) -> None:
    """Verify staged reparenting after create_node is not overwritten by earlier hierarchy edge."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Reparent")

    stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="api",
            payload={"name": "API", "parentId": "system"},
        ),
    )
    stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="group",
            payload={"name": "Group", "parentId": "system"},
        ),
    )
    stage_change(
        project,
        StageChangeRequest(
            op="update_node",
            target_id="api",
            payload={"parentId": "group"},
        ),
    )

    proj_nodes, proj_edges = compute_projected_graph(project)
    proj_map = {n.id: n for n in proj_nodes}
    assert proj_map["api"].parent_id == "group"
    assert any(
        e.source == "group" and e.target == "api" and e.kind == "hierarchy" for e in proj_edges
    )
    assert not any(
        e.source == "system" and e.target == "api" and e.kind == "hierarchy" for e in proj_edges
    )

    committed, applied_ids, skipped_ids = apply_staged_changes(project, mode="all_non_rejected")
    assert skipped_ids == []
    assert len(applied_ids) == 5
    committed_map = {n.id: n for n in committed.nodes}
    assert committed_map["api"].parent_id == "group"
    assert any(
        e.source == "group" and e.target == "api" and e.kind == "hierarchy"
        for e in committed.edges
    )
    assert not any(
        e.source == "system" and e.target == "api" and e.kind == "hierarchy"
        for e in committed.edges
    )


async def test_deleting_hierarchy_edge_clears_target_parent_id(tmp_path: Path) -> None:
    """Verify deleting a hierarchy edge clears target.parent_id in both store and staging."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="HierarchyDelete")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="svc-a", name="Service A", parent_id="system"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="svc-b", name="Service B", parent_id="system"),
    )

    # Direct store delete_edge on hierarchy edge clears svc-a.parent_id.
    edge_a = next(e for e in project.edges if e.target == "svc-a" and e.kind == "hierarchy")
    after_store_del = await store.delete_edge(project.id, edge_a.id)
    assert next(n for n in after_store_del.nodes if n.id == "svc-a").parent_id is None

    # Staged delete_edge on hierarchy edge clears svc-b.parent_id in projection and after apply.
    edge_b = next(e for e in after_store_del.edges if e.target == "svc-b" and e.kind == "hierarchy")
    stage_change(after_store_del, StageChangeRequest(op="delete_edge", target_id=edge_b.id))

    proj_nodes, _ = compute_projected_graph(after_store_del)
    assert next(n for n in proj_nodes if n.id == "svc-b").parent_id is None

    committed, applied_ids, skipped_ids = apply_staged_changes(after_store_del)
    assert len(applied_ids) == 1
    assert skipped_ids == []
    assert next(n for n in committed.nodes if n.id == "svc-b").parent_id is None


async def test_staged_update_node_preserves_existing_prompt(tmp_path: Path) -> None:
    """Verify staged update_node without a prompt field preserves the node's saved prompt."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="PreservePrompt")
    saved_prompt = "Design a resilient event-driven telemetry pipeline."
    project = await store.update_node(
        project.id,
        ROOT_NODE_ID,
        UpdateNodeRequest(prompt=saved_prompt),
    )

    stage_change(
        project,
        StageChangeRequest(
            op="update_node",
            target_id=ROOT_NODE_ID,
            payload={
                "name": "Telemetry Pipeline",
                "description": "Monitors ingestion health",
                "tags": ["Telemetry", "Events"],
            },
        ),
    )

    proj_nodes, _ = compute_projected_graph(project)
    proj_system = next(n for n in proj_nodes if n.id == ROOT_NODE_ID)
    assert proj_system.prompt == saved_prompt
    assert proj_system.name == "Telemetry Pipeline"

    committed, applied_ids, skipped_ids = apply_staged_changes(project)
    assert len(applied_ids) == 1
    assert skipped_ids == []
    committed_system = next(n for n in committed.nodes if n.id == ROOT_NODE_ID)
    assert committed_system.prompt == saved_prompt
    assert committed_system.name == "Telemetry Pipeline"


async def test_container_type_serialization_backward_compat_and_root_guard(
    tmp_path: Path,
) -> None:
    """Verify backward-compatible containerType serialization, staging, clearing, and root guard."""
    legacy_node = GraphNode.model_validate(
        {"id": "legacy-api", "kind": "component", "name": "Legacy API", "parentId": "system"}
    )
    assert legacy_node.container_type is None

    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="ContainerRoles")

    project = await store.create_node(
        project.id,
        CreateNodeRequest(
            id="orders-db",
            name="Orders DB",
            container_type="database",
            parent_id="system",
        ),
    )
    reloaded = await store.get_project(project.id)
    reloaded_db = next(n for n in reloaded.nodes if n.id == "orders-db")
    assert reloaded_db.container_type == "database"
    assert reloaded_db.model_dump(mode="json", by_alias=True)["containerType"] == "database"

    project = await store.update_node(
        project.id,
        "orders-db",
        UpdateNodeRequest(container_type="external"),
    )
    assert next(n for n in project.nodes if n.id == "orders-db").container_type == "external"

    project = await store.update_node(
        project.id,
        "orders-db",
        UpdateNodeRequest(container_type=None),
    )
    assert next(n for n in project.nodes if n.id == "orders-db").container_type is None

    with pytest.raises(ValueError, match="containerType"):
        await store.update_node(
            project.id,
            ROOT_NODE_ID,
            UpdateNodeRequest(container_type="service"),
        )

    with pytest.raises(ValueError, match="containerType"):
        stage_change(
            project,
            StageChangeRequest(
                op="update_node",
                target_id=ROOT_NODE_ID,
                payload={"containerType": "service"},
            ),
        )

    stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="event-bus",
            payload={"name": "Event Bus", "containerType": "queue", "parentId": "system"},
        ),
    )
    stage_change(
        project,
        StageChangeRequest(
            op="update_node",
            target_id="orders-db",
            payload={"containerType": "database"},
        ),
    )

    proj_nodes, _ = compute_projected_graph(project)
    assert next(n for n in proj_nodes if n.id == "event-bus").container_type == "queue"
    assert next(n for n in proj_nodes if n.id == "orders-db").container_type == "database"

    committed, applied_ids, skipped_ids = apply_staged_changes(project)
    assert len(applied_ids) == 3
    assert skipped_ids == []
    assert next(n for n in committed.nodes if n.id == "event-bus").container_type == "queue"
    assert next(n for n in committed.nodes if n.id == "orders-db").container_type == "database"


async def test_prompt_envelope_adapts_to_diagram_view(tmp_path: Path) -> None:
    """Verify ACP prompt envelope adapts instructions to Architecture vs Full Graph views."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="EnvelopeViewTest")
    system_node = next(n for n in project.nodes if n.id == ROOT_NODE_ID)

    arch_envelope = build_prompt_envelope(
        project,
        system_node,
        "Design a realtime telemetry backend",
        diagram_view="architecture",
    )
    assert "Architecture / Container Diagram" in arch_envelope
    assert "container_type" in arch_envelope
    assert "4-8 containers" in arch_envelope
    assert "producer/sender -> consumer/receiver" in arch_envelope

    graph_envelope = build_prompt_envelope(
        project,
        system_node,
        "Break down sub-modules",
        diagram_view="graph",
    )
    assert "Full Component Graph" in graph_envelope
    assert "producer/sender -> consumer/receiver" in graph_envelope


async def test_flip_edge_swaps_direction_and_enforces_invariants(tmp_path: Path) -> None:
    """Verify flip_edge swaps endpoints safely, enforces guards, and broadcasts over WS."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="FlipEdge")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="gateway", name="Gateway", parent_id="system"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="dashboard", name="Dashboard", parent_id="system"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="db", name="Database", parent_id="system"),
    )
    project = await store.create_edge(
        project.id,
        CreateEdgeRequest(
            id="edge-r-dash-gw",
            source="dashboard",
            target="gateway",
            label="pushes telemetry",
            kind="relation",
        ),
    )

    flipped = await store.flip_edge(project.id, "edge-r-dash-gw")
    flipped_edge = next(e for e in flipped.edges if e.id == "edge-r-dash-gw")
    assert flipped_edge.source == "gateway"
    assert flipped_edge.target == "dashboard"
    assert flipped_edge.label == "pushes telemetry"

    hier_edge = next(e for e in flipped.edges if e.kind == "hierarchy")
    with pytest.raises(ValueError, match="Hierarchy"):
        await store.flip_edge(project.id, hier_edge.id)

    with pytest.raises(EntityNotFoundError):
        await store.flip_edge(project.id, "edge-missing")

    # Adding the reverse relation blocks flipping either side to avoid duplicates.
    project = await store.create_edge(
        project.id,
        CreateEdgeRequest(
            id="edge-r-dash-gw-rev",
            source="dashboard",
            target="gateway",
            label="queries views",
            kind="relation",
        ),
    )
    with pytest.raises(ValueError, match="reverse relation"):
        await store.flip_edge(project.id, "edge-r-dash-gw")

    # REST POST /edges/{edge_id}/flip swaps unidirectional edge and broadcasts WS project.updated.
    project = await store.create_edge(
        project.id,
        CreateEdgeRequest(
            id="edge-r-gw-db",
            source="db",
            target="gateway",
            label="queries metrics",
            kind="relation",
        ),
    )
    app = create_app(data_dir=tmp_path, attach_acp=False)
    with TestClient(app) as client:
        with client.websocket_connect(f"/ws/projects/{project.id}") as ws:
            snapshot = ws.receive_json()
            assert snapshot["type"] == "project.snapshot"

            flip_resp = client.post(
                f"/api/projects/{project.id}/edges/edge-r-gw-db/flip"
            )
            assert flip_resp.status_code == 200
            flipped_json = next(
                e for e in flip_resp.json()["edges"] if e["id"] == "edge-r-gw-db"
            )
            assert flipped_json["source"] == "gateway"
            assert flipped_json["target"] == "db"

            ws_event = ws.receive_json()
            assert ws_event["type"] == "project.updated"
            ws_edge = next(
                e for e in ws_event["project"]["edges"] if e["id"] == "edge-r-gw-db"
            )
            assert ws_edge["source"] == "gateway"
            assert ws_edge["target"] == "db"

        assert (
            client.post(f"/api/projects/{project.id}/edges/{hier_edge.id}/flip").status_code
            == 400
        )
        assert (
            client.post(f"/api/projects/{project.id}/edges/edge-r-dash-gw/flip").status_code
            == 400
        )
        assert (
            client.post(f"/api/projects/{project.id}/edges/edge-missing/flip").status_code
            == 404
        )


async def test_prompt_envelope_non_root_scopes_subtree_and_protects_self(
    tmp_path: Path,
) -> None:
    """Verify non-root prompt envelope switches to subtree decomposition and forbids self-delete."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="SubtreeEnvelope")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(
            id="dashboard",
            name="Operations Dashboard",
            container_type="frontend",
            parent_id="system",
        ),
    )
    dash_node = next(n for n in project.nodes if n.id == "dashboard")

    envelope = build_prompt_envelope(
        project,
        dash_node,
        "Add widgets and metrics table inside this dashboard",
        diagram_view="architecture",
    )
    assert "Focused Subtree: dashboard" in envelope
    assert "parent_id='dashboard'" in envelope
    assert "NEVER delete or replace the focused node 'dashboard' itself" in envelope
    assert '4-8 containers directly under "system"' not in envelope


async def test_staging_source_node_guards_and_cascade_pruning(tmp_path: Path) -> None:
    """Verify parentId defaulting, prompted-node delete guard, orphan skip, and delete cascade."""
    token = "secret-staging-guard"
    app = create_app(data_dir=tmp_path, internal_token=token, attach_acp=False)
    store: ProjectStore = app.state.store

    project = await store.create_project(name="Guards")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="dashboard", name="Dashboard", parent_id="system"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="gateway", name="Gateway", parent_id="system"),
    )

    with TestClient(app) as client:
        # 1. Omitted parentId on internal stage create_node defaults to sourceNodeId ('dashboard').
        resp = client.post(
            f"/internal/projects/{project.id}/stage",
            headers={"X-Dashkit-Token": token},
            json={
                "op": "create_node",
                "targetId": "kpi-bar",
                "payload": {"name": "KPI Bar"},
                "sourceNodeId": "dashboard",
            },
        )
        assert resp.status_code == 200
        staged = resp.json()["staged"]
        assert staged[0]["payload"]["parentId"] == "dashboard"
        assert staged[1]["payload"]["source"] == "dashboard"
        assert staged[1]["payload"]["target"] == "kpi-bar"

        # Explicit parentId='system' is still honored when specified.
        explicit_resp = client.post(
            f"/internal/projects/{project.id}/stage",
            headers={"X-Dashkit-Token": token},
            json={
                "op": "create_node",
                "targetId": "cache",
                "payload": {"name": "Cache", "parentId": "system"},
                "sourceNodeId": "dashboard",
            },
        )
        assert explicit_resp.status_code == 200
        assert explicit_resp.json()["staged"][0]["payload"]["parentId"] == "system"

    # Reload project after internal API staged kpi-bar + cache.
    reloaded = await store.get_project(project.id)

    # 2. Cannot stage deletion of the prompted source_node_id itself.
    with pytest.raises(ValueError, match="prompted node 'dashboard'"):
        stage_change(
            reloaded,
            StageChangeRequest(
                op="delete_node",
                target_id="dashboard",
                source_node_id="dashboard",
            ),
        )

    # Deleting a different node from a prompt turn remains allowed.
    gateway_del = stage_change(
        reloaded,
        StageChangeRequest(
            op="delete_node",
            target_id="gateway",
            source_node_id="dashboard",
        ),
    )
    assert gateway_del[0].op == "delete_node"

    # 3. Stage nested grandchild, update, and relation edge, then delete committed 'dashboard'.
    stage_change(
        reloaded,
        StageChangeRequest(
            op="create_node",
            target_id="kpi-sparkline",
            payload={"name": "KPI Sparkline", "parentId": "kpi-bar"},
            source_node_id="dashboard",
        ),
    )
    stage_change(
        reloaded,
        StageChangeRequest(
            op="update_node",
            target_id="kpi-bar",
            payload={"description": "Real-time KPIs"},
            source_node_id="dashboard",
        ),
    )
    stage_change(
        reloaded,
        StageChangeRequest(
            op="create_edge",
            payload={"source": "kpi-bar", "target": "cache", "label": "reads cache"},
            source_node_id="dashboard",
        ),
    )
    await store.save_project(reloaded)

    after_delete = await store.delete_node(project.id, "dashboard")
    remaining_targets = {(c.op, c.target_id) for c in after_delete.staged_changes}
    assert ("create_node", "kpi-bar") not in remaining_targets
    assert ("create_node", "kpi-sparkline") not in remaining_targets
    assert ("update_node", "kpi-bar") not in remaining_targets
    assert not any(
        c.op == "create_edge" and c.payload.get("source") == "kpi-bar"
        for c in after_delete.staged_changes
    )
    # Unrelated staged items (e.g. 'cache' under 'system') remain untouched.
    assert ("create_node", "cache") in remaining_targets


async def test_apply_skips_staged_child_when_staged_parent_rejected(tmp_path: Path) -> None:
    """Verify staged children do not promote onto root if their staged parent was rejected."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="OrphanSkip")
    parent_chg = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="parent-box",
            payload={"name": "Parent Box", "parentId": "system"},
        ),
    )
    child_chg = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="child-box",
            payload={"name": "Child Box", "parentId": "parent-box"},
        ),
    )
    set_change_status(project, parent_chg[0].id, "rejected")

    committed, applied_ids, skipped_ids = apply_staged_changes(project, mode="all_non_rejected")
    assert child_chg[0].id in skipped_ids
    assert applied_ids == []
    assert [n.id for n in committed.nodes] == ["system"]


async def test_delete_node_returns_409_while_prompt_running(tmp_path: Path) -> None:
    """Verify DELETE /nodes/{id} returns 409 Conflict when an ACP prompt is active on that node."""
    app = create_app(data_dir=tmp_path, attach_acp=True)
    store: ProjectStore = app.state.store
    project = await store.create_project(name="ActivePromptLock")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="dashboard", name="Dashboard", parent_id="system"),
    )

    assert app.state.acp_manager is not None
    app.state.acp_manager._active_source_nodes[project.id] = "dashboard"
    try:
        with TestClient(app) as client:
            resp = client.delete(f"/api/projects/{project.id}/nodes/dashboard")
            assert resp.status_code == 409
            assert "running" in resp.json()["detail"].lower()
    finally:
        app.state.acp_manager._active_source_nodes.pop(project.id, None)


async def test_staging_delete_node_cascades_subtree_without_reparenting(
    tmp_path: Path,
) -> None:
    """Verify staged delete_node removes the entire subtree and incident edges on apply."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="StagedSubtreeDelete")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="service-a", name="Service A", parent_id="system"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="worker-a1", name="Worker A1", parent_id="service-a"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="task-a2", name="Task A2", parent_id="worker-a1"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="service-b", name="Service B", parent_id="system"),
    )
    project = await store.create_edge(
        project.id,
        CreateEdgeRequest(source="service-b", target="worker-a1", label="enqueues"),
    )

    staged = stage_change(
        project,
        StageChangeRequest(op="delete_node", target_id="service-a"),
    )
    assert staged[0].op == "delete_node"
    assert "+2 descendants" in staged[0].summary
    # Hierarchy edges: system->service-a, service-a->worker-a1, worker-a1->task-a2
    # + relation edge: service-b->worker-a1 = 4 delete_edge changes.
    assert sum(1 for c in staged[1:] if c.op == "delete_edge") == 4

    committed, _, skipped_ids = apply_staged_changes(project, mode="all_non_rejected")
    assert skipped_ids == []
    assert {n.id for n in committed.nodes} == {"system", "service-b"}
    assert [(e.source, e.target, e.kind) for e in committed.edges] == [
        ("system", "service-b", "hierarchy")
    ]


async def test_accept_single_node_commits_only_node_and_keeps_children_pending(
    tmp_path: Path,
) -> None:
    """Verify single Accept commits target node and updates while keeping children pending."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="AcceptSingleNode")

    gw_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="api-gateway",
            payload={"name": "API Gateway", "parentId": "system"},
        ),
    )
    stage_change(
        project,
        StageChangeRequest(
            op="update_node",
            target_id="api-gateway",
            payload={"description": "Refined gateway", "tags": ["edge", "refined"]},
        ),
    )
    sat_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="rate-limiter",
            payload={"name": "Rate Limiter", "parentId": "api-gateway"},
        ),
    )
    auth_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="auth-service",
            payload={"name": "Auth Service", "parentId": "system"},
        ),
    )
    cross_edge = stage_change(
        project,
        StageChangeRequest(
            op="create_edge",
            payload={
                "source": "api-gateway",
                "target": "auth-service",
                "label": "verifies",
                "kind": "relation",
            },
        ),
    )

    updated, applied_ids, skipped_ids = apply_single_staged_change(project, gw_changes[0].id)
    assert skipped_ids == []
    assert gw_changes[0].id in applied_ids
    assert {n.id for n in updated.nodes} == {"system", "api-gateway"}
    gw = next(n for n in updated.nodes if n.id == "api-gateway")
    assert gw.description == "Refined gateway"
    assert gw.tags == ["edge", "refined"]
    assert [(e.source, e.target, e.kind) for e in updated.edges] == [
        ("system", "api-gateway", "hierarchy")
    ]
    remaining_ids = {c.id for c in updated.staged_changes}
    assert sat_changes[0].id in remaining_ids
    assert auth_changes[0].id in remaining_ids
    assert cross_edge[0].id in remaining_ids


async def test_accept_proposed_child_commits_pending_parent_keeps_sibling_and_rejected(
    tmp_path: Path,
) -> None:
    """Verify accepting a proposed child commits its pending parent and keeps siblings/rejected."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="AcceptPendingParent")

    parent_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="parent-box",
            payload={"name": "Parent Box", "parentId": "system"},
        ),
    )
    child_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="child-box",
            payload={"name": "Child Box", "parentId": "parent-box"},
        ),
    )
    sibling_changes = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="sibling-box",
            payload={"name": "Sibling Box", "parentId": "parent-box"},
        ),
    )
    unrelated_rejected = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="rejected-box",
            payload={"name": "Rejected Box", "parentId": "system"},
        ),
    )
    set_change_status(project, unrelated_rejected[0].id, "rejected")

    updated, _, _ = apply_single_staged_change(project, child_changes[0].id)
    assert {n.id for n in updated.nodes} == {"system", "parent-box", "child-box"}
    assert {(e.source, e.target, e.kind) for e in updated.edges} == {
        ("system", "parent-box", "hierarchy"),
        ("parent-box", "child-box", "hierarchy"),
    }
    remaining = {c.id: c.status for c in updated.staged_changes}
    assert sibling_changes[0].id in remaining
    assert parent_changes[0].id not in remaining
    assert child_changes[0].id not in remaining
    assert remaining.get(unrelated_rejected[0].id) == "rejected"


async def test_accept_child_fails_with_400_when_parent_rejected(tmp_path: Path) -> None:
    """Verify POST .../accept rejects accepting a proposed child whose parent is rejected."""
    app = create_app(data_dir=tmp_path, attach_acp=False)
    store: ProjectStore = app.state.store
    project = await store.create_project(name="AcceptRejectedParent")

    parent_chg = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="parent-box",
            payload={"name": "Parent Box", "parentId": "system"},
        ),
    )
    child_chg = stage_change(
        project,
        StageChangeRequest(
            op="create_node",
            target_id="child-box",
            payload={"name": "Child Box", "parentId": "parent-box"},
        ),
    )
    set_change_status(project, parent_chg[0].id, "rejected")
    await store.save_project(project)

    with TestClient(app) as client:
        resp = client.post(f"/api/projects/{project.id}/staging/{child_chg[0].id}/accept")
        assert resp.status_code == 400
        fetched = client.get(f"/api/projects/{project.id}").json()
        assert [n["id"] for n in fetched["nodes"]] == ["system"]
        assert len(fetched["stagedChanges"]) == 4


async def test_accept_endpoint_handles_committed_update_and_delete(tmp_path: Path) -> None:
    """Verify POST .../accept commits update_node and delete_node with linked delete_edge items."""
    app = create_app(data_dir=tmp_path, attach_acp=False)
    store: ProjectStore = app.state.store
    project = await store.create_project(name="AcceptUpdateDelete")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="svc-a", name="Service A", parent_id="system"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="svc-b", name="Service B", parent_id="system"),
    )
    project = await store.create_edge(
        project.id,
        CreateEdgeRequest(source="svc-a", target="svc-b", label="calls"),
    )

    upd = stage_change(
        project,
        StageChangeRequest(
            op="update_node",
            target_id="svc-a",
            payload={"description": "Immediately committed update"},
        ),
    )
    del_chg = stage_change(
        project,
        StageChangeRequest(op="delete_node", target_id="svc-b"),
    )
    await store.save_project(project)

    with TestClient(app) as client:
        upd_resp = client.post(f"/api/projects/{project.id}/staging/{upd[0].id}/accept")
        assert upd_resp.status_code == 200
        upd_project = upd_resp.json()["project"]
        svc_a = next(n for n in upd_project["nodes"] if n["id"] == "svc-a")
        assert svc_a["description"] == "Immediately committed update"
        assert any(c["id"] == del_chg[0].id for c in upd_project["stagedChanges"])

        del_resp = client.post(f"/api/projects/{project.id}/staging/{del_chg[0].id}/accept")
        assert del_resp.status_code == 200
        final_project = del_resp.json()["project"]
        assert {n["id"] for n in final_project["nodes"]} == {"system", "svc-a"}
        assert final_project["stagedChanges"] == []


async def test_store_prompt_checkpoint_revert_and_delete_cleanup(tmp_path: Path) -> None:
    """Verify prompt checkpoints restore graph/staging across accepted and staged mutations."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="CheckpointStore")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="web", name="Web App", parent_id="system"),
    )

    async with store.get_lock(project.id):
        loaded = store.load_unlocked(project.id)
        store.save_prompt_checkpoint_unlocked(loaded, "prm-1")
        loaded.prompt_history.append(
            PromptEntry(
                id="prm-1",
                node_id="system",
                session_scope="project",
                prompt="Add API",
                status="completed",
                can_revert=True,
            )
        )
        store.save_unlocked(loaded)

    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="api", name="API", parent_id="system"),
    )

    async with store.get_lock(project.id):
        loaded = store.load_unlocked(project.id)
        store.save_prompt_checkpoint_unlocked(loaded, "prm-2")
        loaded.prompt_history.append(
            PromptEntry(
                id="prm-2",
                node_id="system",
                session_scope="project",
                prompt="Stage Worker",
                status="completed",
                can_revert=True,
            )
        )
        stage_change(
            loaded,
            StageChangeRequest(
                op="create_node",
                target_id="worker",
                payload={"name": "Worker", "parentId": "system"},
            ),
        )
        store.save_unlocked(loaded)

    cp1_path = store.checkpoints_dir / project.id / "prm-1.json"
    cp2_path = store.checkpoints_dir / project.id / "prm-2.json"
    assert cp1_path.is_file()
    assert cp2_path.is_file()

    # Revert to prm-2: worker staged change is removed, api stays committed, prm-1 remains.
    reverted_two = await store.revert_to_prompt(project.id, "prm-2")
    assert {n.id for n in reverted_two.nodes} == {"system", "web", "api"}
    assert reverted_two.staged_changes == []
    assert [entry.id for entry in reverted_two.prompt_history] == ["prm-1"]
    assert not cp2_path.exists()
    assert cp1_path.is_file()

    # Revert to prm-1: api is rolled back too, leaving only system + web and empty history.
    reverted_one = await store.revert_to_prompt(project.id, "prm-1")
    assert {n.id for n in reverted_one.nodes} == {"system", "web"}
    assert reverted_one.staged_changes == []
    assert reverted_one.prompt_history == []
    assert not cp1_path.exists()

    # Missing checkpoint and unknown entry raise expected domain errors.
    async with store.get_lock(project.id):
        loaded = store.load_unlocked(project.id)
        loaded.prompt_history.append(
            PromptEntry(
                id="prm-legacy",
                node_id="system",
                session_scope="project",
                prompt="Legacy prompt",
                status="completed",
                can_revert=False,
            )
        )
        store.save_unlocked(loaded)

    with pytest.raises(ValueError, match="No checkpoint saved"):
        await store.revert_to_prompt(project.id, "prm-legacy")
    with pytest.raises(EntityNotFoundError):
        await store.revert_to_prompt(project.id, "prm-missing")

    # Save another checkpoint and verify delete_project deletes checkpoints directory too.
    async with store.get_lock(project.id):
        loaded = store.load_unlocked(project.id)
        store.save_prompt_checkpoint_unlocked(loaded, "prm-cleanup")
    project_cp_dir = store.checkpoints_dir / project.id
    assert project_cp_dir.is_dir()

    await store.delete_project(project.id)
    assert not project_cp_dir.exists()


async def test_single_accept_preserves_staged_created_at_order_and_legacy_nodes(
    tmp_path: Path,
) -> None:
    """Verify single-node accept retains original createdAt order and legacy nodes omit it."""
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="PreserveOrder")

    legacy_node = GraphNode.model_validate(
        {
            "id": "legacy",
            "kind": "component",
            "name": "Legacy Node",
            "parentId": "system",
            "createdBy": "user",
        }
    )
    assert legacy_node.created_at is None
    project.nodes.append(legacy_node)

    first = stage_change(
        project,
        StageChangeRequest(op="create_node", target_id="first", payload={"name": "First"}),
    )
    second = stage_change(
        project,
        StageChangeRequest(op="create_node", target_id="second", payload={"name": "Second"}),
    )
    third = stage_change(
        project,
        StageChangeRequest(op="create_node", target_id="third", payload={"name": "Third"}),
    )

    first_chg = first[0]
    second_chg = second[0]
    third_chg = third[0]
    first_chg.created_at = "2026-12-11T10:00:01Z"
    first_chg.payload["createdAt"] = "2026-12-11T10:00:01Z"
    second_chg.created_at = "2026-12-11T10:00:02Z"
    # Omit createdAt inside payload to also exercise legacy queued payload fallback on accept.
    second_chg.payload.pop("createdAt", None)
    third_chg.created_at = "2026-12-11T10:00:03Z"
    third_chg.payload["createdAt"] = "2026-12-11T10:00:03Z"

    updated, applied_ids, _ = apply_single_staged_change(project, second_chg.id)
    assert second_chg.id in applied_ids

    committed_second = next(n for n in updated.nodes if n.id == "second")
    assert committed_second.created_at == "2026-12-11T10:00:02Z"

    # Legacy node keeps created_at=None, while second stays ordered between first and third.
    assert next(n for n in updated.nodes if n.id == "legacy").created_at is None
    assert first_chg.created_at < committed_second.created_at < third_chg.created_at


async def test_legacy_webapp_container_type_migrates_to_frontend_on_load(
    tmp_path: Path,
) -> None:
    """Verify legacy 'webapp' containerType normalizes to 'frontend' on load and rejects writes."""
    with pytest.raises(ValidationError):
        CreateNodeRequest(name="App", container_type="webapp")  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        UpdateNodeRequest(container_type="webapp")  # type: ignore[arg-type]

    valid_req = CreateNodeRequest(name="CrossPlatform App", container_type="frontend")
    assert valid_req.container_type == "frontend"

    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="LegacyMigration")
    project_path = store._project_path(project.id)
    raw = json.loads(project_path.read_text(encoding="utf-8"))
    raw["nodes"].append(
        {
            "id": "mobile-client",
            "kind": "component",
            "containerType": "webapp",
            "name": "Mobile Client",
            "parentId": "system",
            "createdBy": "user",
        }
    )
    raw["stagedChanges"] = [
        {
            "id": "chg-create-desktop",
            "op": "create_node",
            "status": "pending",
            "targetId": "desktop-shell",
            "summary": "Add desktop shell",
            "payload": {
                "id": "desktop-shell",
                "kind": "component",
                "containerType": "webapp",
                "name": "Desktop Shell",
                "parentId": "system",
                "createdBy": "agent",
            },
            "before": None,
        },
        {
            "id": "chg-update-mobile",
            "op": "update_node",
            "status": "pending",
            "targetId": "mobile-client",
            "summary": "Update mobile client",
            "payload": {"containerType": "webapp", "description": "Updated client"},
            "before": {
                "id": "mobile-client",
                "kind": "component",
                "containerType": "webapp",
                "name": "Mobile Client",
                "parentId": "system",
                "createdBy": "user",
            },
        },
    ]
    project_path.write_text(json.dumps(raw, indent=2), encoding="utf-8")

    loaded = await store.get_project(project.id)
    committed_mobile = next(n for n in loaded.nodes if n.id == "mobile-client")
    assert committed_mobile.container_type == "frontend"

    create_chg = next(c for c in loaded.staged_changes if c.id == "chg-create-desktop")
    update_chg = next(c for c in loaded.staged_changes if c.id == "chg-update-mobile")
    assert create_chg.payload["containerType"] == "frontend"
    assert update_chg.payload["containerType"] == "frontend"
    assert update_chg.before is not None
    assert update_chg.before["containerType"] == "frontend"

    committed, applied_ids, skipped_ids = apply_staged_changes(loaded)
    assert applied_ids == ["chg-create-desktop", "chg-update-mobile"]
    assert skipped_ids == []
    desktop_node = next(n for n in committed.nodes if n.id == "desktop-shell")
    updated_mobile = next(n for n in committed.nodes if n.id == "mobile-client")
    assert desktop_node.container_type == "frontend"
    assert updated_mobile.container_type == "frontend"
    assert updated_mobile.description == "Updated client"


