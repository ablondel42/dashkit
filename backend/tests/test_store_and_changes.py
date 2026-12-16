import asyncio
import json
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from starlette.websockets import WebSocketDisconnect

from dashkit.acp_client import DashkitACPClient, is_tool_allowed_for_mode
from dashkit.acp_manager import (
    _build_ancestry_path,
    _render_hierarchy_tree,
    build_prompt_envelope,
    parse_slash_commands,
)
from dashkit.changes import (
    apply_changes,
    apply_selected_changes,
    apply_single_change,
    compute_projected_graph,
    discard_all_changes,
    discard_changes,
    record_change,
    set_change_status,
    set_changes_status,
)
from dashkit.main import create_app
from dashkit.models import (
    ChatMessage,
    CreateChangeRequest,
    CreateEdgeRequest,
    CreateNodeRequest,
    GraphNode,
    MessageCheckpoint,
    PendingChange,
    Plan,
    Project,
    ProjectSummary,
    Reconciliation,
    ToolCall,
    UpdateNodeRequest,
    UpdateProjectRequest,
)
from dashkit.project_store import (
    DEFAULT_PROJECT_NAME,
    EntityNotFoundError,
    ProjectNotFoundError,
    ProjectStore,
    find_root_node,
)
from dashkit.ws_hub import WebSocketHub


class _FakeWebSocket:
    def __init__(self, *, fail_on_send: bool = False) -> None:
        self.accepted = False
        self.closed = False
        self.fail_on_send = fail_on_send
        self.sent: list[dict[str, Any]] = []

    async def accept(self) -> None:
        self.accepted = True

    async def send_json(self, data: dict[str, Any]) -> None:
        if self.fail_on_send:
            raise RuntimeError("socket broken")
        self.sent.append(data)

    async def close(self) -> None:
        self.closed = True


def test_models_serialize_camel_case_and_accept_both_casings() -> None:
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

    entry = ChatMessage(
        id="prm-1",
        node_id="svc-auth",
        session_scope="node:svc-auth",
        prompt="Inspect auth flow",
        tool_calls=[
            ToolCall(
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
    store = ProjectStore(data_dir=tmp_path)
    created = await store.create_project(name=None, repo_path="/tmp/sample-repo")

    assert created.name == DEFAULT_PROJECT_NAME == "Untitled Project"
    assert created.repo_path == "/tmp/sample-repo"
    assert created.nodes == []
    assert created.edges == []

    leftover_tmps = list((tmp_path / "projects").glob("*.tmp"))
    assert leftover_tmps == []

    with_root = await store.create_node(
        created.id,
        CreateNodeRequest(
            id="payments-platform",
            name="Payments Platform",
            container_type="service",
            description="Core ledger",
            parent_id=None,
        ),
    )
    assert with_root.name == "Payments Platform"
    assert len(with_root.nodes) == 1
    assert with_root.nodes[0].id == "payments-platform"
    assert with_root.nodes[0].kind == "component"
    assert with_root.nodes[0].parent_id is None

    with pytest.raises(ValueError, match="already has a root node"):
        await store.create_node(
            created.id,
            CreateNodeRequest(id="second-root", name="Second Root", parent_id=None),
        )

    updated = await store.update_node(
        created.id,
        "payments-platform",
        UpdateNodeRequest(name="Core Ledger", description="Updated core ledger"),
    )
    assert updated.name == "Payments Platform"
    assert updated.nodes[0].name == "Core Ledger"

    renamed = await store.update_project(created.id, UpdateProjectRequest(name="Ledger Project"))
    assert renamed.name == "Ledger Project"
    assert renamed.nodes[0].name == "Core Ledger"

    reloaded_store = ProjectStore(data_dir=tmp_path)
    reloaded = await reloaded_store.get_project(created.id)
    assert reloaded.id == created.id
    assert reloaded.name == "Ledger Project"
    assert reloaded.repo_path == "/tmp/sample-repo"
    assert reloaded.nodes[0].description == "Updated core ledger"

    summaries = await reloaded_store.list_projects()
    assert len(summaries) == 1
    assert summaries[0].id == created.id
    assert summaries[0].node_count == 1

    await store.create_node(
        created.id,
        CreateNodeRequest(id="worker", name="Worker", parent_id="payments-platform"),
    )
    emptied = await store.delete_node(created.id, "payments-platform")
    assert emptied.nodes == []
    assert emptied.edges == []

    custom = await store.create_project(name="Custom Workspace Name")
    custom_with_root = await store.create_node(
        custom.id,
        CreateNodeRequest(id="dashboard", name="Analytics Dashboard", parent_id=None),
    )
    assert custom_with_root.name == "Custom Workspace Name"
    assert find_root_node(custom_with_root.nodes) is not None


async def test_store_delete_node_cascades_subtree_and_preserves_siblings(
    tmp_path: Path,
) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Shop")
    await store.create_node(
        project.id,
        CreateNodeRequest(id="shop-root", name="Shop Root", parent_id=None),
    )

    await store.create_node(
        project.id,
        CreateNodeRequest(id="backend", name="Backend", parent_id="shop-root"),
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
        CreateNodeRequest(id="web", name="Web", parent_id="shop-root"),
    )
    await store.create_edge(
        project.id,
        CreateEdgeRequest(source="web", target="backend", label="REST", kind="connection"),
    )
    await store.create_edge(
        project.id,
        CreateEdgeRequest(source="web", target="orders", label="queries", kind="connection"),
    )

    loaded = await store.get_project(project.id)
    record_change(
        loaded,
        CreateChangeRequest(
            op="create_node",
            target_id="orders-cache",
            payload={"name": "Orders Cache", "parentId": "orders"},
        ),
    )
    record_change(
        loaded,
        CreateChangeRequest(
            op="create_node",
            target_id="web-router",
            payload={"name": "Web Router", "parentId": "web"},
        ),
    )
    await store.save_project(loaded)

    after_delete = await store.delete_node(project.id, "backend")
    node_map = {n.id: n for n in after_delete.nodes}
    assert set(node_map.keys()) == {"shop-root", "web"}
    assert node_map["web"].parent_id == "shop-root"

    assert [(e.source, e.target, e.kind) for e in after_delete.edges] == [
        ("shop-root", "web", "hierarchy")
    ]

    staged_targets = {c.target_id for c in after_delete.pending_changes if c.op == "create_node"}
    assert staged_targets == {"web-router"}

    await store.create_node(
        project.id,
        CreateNodeRequest(id="web-auth", name="Web Auth", parent_id="web"),
    )
    with pytest.raises(ValueError, match="cycle"):
        await store.update_node(project.id, "web", UpdateNodeRequest(parent_id="web-auth"))


async def test_store_concurrent_mutations_preserve_all_updates(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Concurrent")
    await store.create_node(
        project.id,
        CreateNodeRequest(id="root-svc", name="Root Service", parent_id=None),
    )

    await asyncio.gather(
        *(
            store.create_node(
                project.id,
                CreateNodeRequest(id=f"svc-{idx}", name=f"Service {idx}", parent_id="root-svc"),
            )
            for idx in range(12)
        )
    )

    final_project = await store.get_project(project.id)
    assert len(final_project.nodes) == 13
    assert len(final_project.edges) == 12


async def test_store_rejects_path_traversal_and_missing_projects(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    with pytest.raises(ValueError, match="Invalid project ID"):
        await store.get_project("../escape")
    with pytest.raises(ProjectNotFoundError):
        await store.get_project("proj-does-not-exist")


async def test_staging_projected_graph_and_multi_step_mcp_flow(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Cloud")

    root_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="cloud-app",
            payload={"name": "Cloud App", "containerType": "frontend"},
        ),
    )
    assert len(root_changes) == 1
    assert root_changes[0].op == "create_node"

    with pytest.raises(ValueError, match="already has a root node"):
        record_change(
            project,
            CreateChangeRequest(
                op="create_node",
                payload={"name": "Duplicate Root"},
            ),
        )

    api_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="api",
            payload={"name": "API Gateway", "parentId": "cloud-app", "tags": ["edge"]},
            source_node_id="cloud-app",
        ),
    )
    assert len(api_changes) == 2
    assert api_changes[0].op == "create_node"
    assert api_changes[1].op == "create_edge"
    assert api_changes[1].payload["kind"] == "hierarchy"

    auth_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="auth",
            payload={"name": "Auth Service", "parentId": "api"},
        ),
    )
    assert len(auth_changes) == 2

    rel_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_edge",
            payload={
                "source": "api",
                "target": "auth",
                "label": "verify JWT",
                "kind": "connection",
            },
        ),
    )
    assert len(rel_changes) == 1

    dup_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_edge",
            payload={
                "source": "api",
                "target": "auth",
                "label": "verify JWT",
                "kind": "connection",
            },
        ),
    )
    assert dup_changes == []

    upd_changes = record_change(
        project,
        CreateChangeRequest(
            op="update_node",
            target_id="auth",
            payload={"description": "Handles OAuth2"},
        ),
    )
    assert len(upd_changes) == 1
    assert upd_changes[0].before is not None
    assert upd_changes[0].before["name"] == "Auth Service"
    assert upd_changes[0].before["description"] == ""

    with pytest.raises(ValueError, match="kind 'component'"):
        record_change(
            project,
            CreateChangeRequest(
                op="create_node",
                payload={"name": "Second Root", "kind": "system", "parentId": "cloud-app"},
            ),
        )

    with pytest.raises(ValueError, match="does not exist"):
        record_change(project, CreateChangeRequest(op="delete_edge", target_id="missing-edge"))

    assert len(project.nodes) == 0
    assert len(project.edges) == 0
    proj_nodes, proj_edges = compute_projected_graph(project)
    assert {n.id for n in proj_nodes} == {"cloud-app", "api", "auth"}
    assert len(proj_edges) == 3


async def test_staging_partial_accept_skips_orphan_edges_and_allows_root_delete(
    tmp_path: Path,
) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Partial")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )

    api_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="api",
            payload={"name": "API", "parentId": "root-app"},
        ),
    )
    auth_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="auth",
            payload={"name": "Auth", "parentId": "api"},
        ),
    )
    rel_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_edge",
            payload={"source": "api", "target": "auth", "label": "calls", "kind": "connection"},
        ),
    )

    set_change_status(project, auth_changes[0].id, "rejected")
    forged_second_root = PendingChange(
        id="chg-forged-system",
        op="create_node",
        target_id="second-root",
        payload={"name": "Forged System", "kind": "system", "parentId": "root-app"},
    )
    forged_dup_root = PendingChange(
        id="chg-forged-dup-root",
        op="create_node",
        target_id="dup-root",
        payload={"name": "Dup Root", "kind": "component", "parentId": None},
    )
    project.pending_changes.extend([forged_second_root, forged_dup_root])

    updated, applied_ids, skipped_ids = apply_changes(project, mode="all_non_rejected")

    assert api_changes[0].id in applied_ids
    assert api_changes[1].id in applied_ids
    assert auth_changes[1].id in skipped_ids
    assert rel_changes[0].id in skipped_ids
    assert forged_second_root.id in skipped_ids
    assert forged_dup_root.id in skipped_ids

    committed_node_ids = {n.id for n in updated.nodes}
    assert committed_node_ids == {"root-app", "api"}
    assert len(updated.edges) == 1
    assert updated.edges[0].source == "root-app"
    assert updated.edges[0].target == "api"
    assert updated.pending_changes == []

    del_root = record_change(updated, CreateChangeRequest(op="delete_node", target_id="root-app"))
    assert len(del_root) == 2
    emptied, applied_del, skipped_del = apply_changes(updated, mode="all_non_rejected")
    assert len(applied_del) == 2
    assert skipped_del == []
    assert emptied.nodes == []
    assert emptied.edges == []


async def test_staging_accepted_only_mode_and_discard(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Modes")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )

    first = record_change(
        project,
        CreateChangeRequest(
            op="create_node", target_id="one", payload={"name": "One", "parentId": "root-app"}
        ),
    )
    second = record_change(
        project,
        CreateChangeRequest(
            op="create_node", target_id="two", payload={"name": "Two", "parentId": "root-app"}
        ),
    )
    third = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="three",
            payload={"name": "Three", "parentId": "root-app"},
        ),
    )

    set_change_status(project, first[0].id, "accepted")
    set_change_status(project, first[1].id, "accepted")
    set_change_status(project, third[0].id, "rejected")
    set_change_status(project, third[1].id, "rejected")
    with pytest.raises(EntityNotFoundError):
        set_change_status(project, "chg-nonexistent", "accepted")

    applied_proj, applied_ids, skipped_ids = apply_changes(project, mode="accepted_only")
    assert applied_ids == [first[0].id, first[1].id]
    assert skipped_ids == []
    assert {n.id for n in applied_proj.nodes} == {"root-app", "one"}
    assert [c.id for c in applied_proj.pending_changes] == [second[0].id, second[1].id]

    discarded = discard_all_changes(applied_proj)
    assert discarded.pending_changes == []
    assert {n.id for n in discarded.nodes} == {"root-app", "one"}


async def test_staging_delete_node_stages_incident_edges_and_applies_cleanly(
    tmp_path: Path,
) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="DeleteFlow")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="worker", name="Worker", parent_id="root-app"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="queue", name="Queue", parent_id="root-app"),
    )
    project = await store.create_edge(
        project.id,
        CreateEdgeRequest(source="queue", target="worker", label="jobs", kind="connection"),
    )

    staged = record_change(project, CreateChangeRequest(op="delete_node", target_id="worker"))
    assert staged[0].op == "delete_node"
    assert staged[0].target_id == "worker"
    assert len(staged) == 3
    assert all(c.op == "delete_edge" for c in staged[1:])

    committed, applied_ids, skipped_ids = apply_changes(project, mode="all_non_rejected")
    assert len(applied_ids) == 3
    assert skipped_ids == []
    assert {n.id for n in committed.nodes} == {"root-app", "queue"}
    assert all(e.source != "worker" and e.target != "worker" for e in committed.edges)


def test_api_rest_internal_auth_and_websocket_live_broadcasts(tmp_path: Path) -> None:
    token = "test-secret-token"
    app = create_app(data_dir=tmp_path, internal_token=token, attach_acp=False)

    with TestClient(app) as client:
        health = client.get("/api/health", headers={"Origin": "http://localhost:5173"})
        assert health.status_code == 200
        assert health.json() == {"status": "healthy"}
        assert health.headers.get("access-control-allow-origin") == "http://localhost:5173"

        created = client.post(
            "/api/projects",
            json={"name": "Demo Cockpit", "repoPath": "/tmp/demo"},
        )
        assert created.status_code == 200
        proj_json = created.json()
        project_id = proj_json["id"]
        assert proj_json["repoPath"] == "/tmp/demo"
        assert proj_json["nodes"] == []
        assert "pendingChanges" in proj_json
        assert "messages" in proj_json

        listing = client.get("/api/projects")
        assert listing.status_code == 200
        assert len(listing.json()["projects"]) == 1

        root_resp = client.post(
            f"/api/projects/{project_id}/nodes",
            json={"id": "demo-root", "name": "Demo Root", "containerType": "frontend"},
        )
        assert root_resp.status_code == 200
        assert len(root_resp.json()["nodes"]) == 1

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
                f"/internal/projects/{project_id}/changes",
                json={"op": "create_node", "payload": {"name": "Blocked"}},
            ).status_code
            == 401
        )

        with client.websocket_connect(f"/ws/projects/{project_id}") as ws:
            snapshot = ws.receive_json()
            assert snapshot["type"] == "project.snapshot"
            assert snapshot["project"]["id"] == project_id

            ws.send_json({"type": "ping"})
            assert ws.receive_json() == {"type": "pong"}

            ws.send_json({"type": "chat.send", "nodeId": None, "prompt": "Map repo"})
            err = ws.receive_json()
            assert err["type"] == "chat.error"
            assert err["nodeId"] is None
            assert "ACP manager not attached" in err["error"]

            ws.send_json({"type": "chat.cancel", "nodeId": None})
            cancel_err = ws.receive_json()
            assert cancel_err["type"] == "chat.error"
            assert "ACP manager not attached" in cancel_err["error"]

            stage_resp = client.post(
                f"/internal/projects/{project_id}/changes",
                headers={"X-Dashkit-Token": token},
                json={
                    "op": "create_node",
                    "targetId": "billing",
                    "payload": {"name": "Billing", "parentId": "demo-root"},
                    "sourceNodeId": "demo-root",
                },
            )
            assert stage_resp.status_code == 200
            staged_payload = stage_resp.json()
            assert len(staged_payload["created"]) == 2

            ws_staging = ws.receive_json()
            assert ws_staging["type"] == "changes.updated"
            assert len(ws_staging["pendingChanges"]) == 2
            assert ws_staging["pendingChanges"][0]["targetId"] == "billing"

            graph_resp = client.get(
                f"/internal/projects/{project_id}/graph",
                headers={"X-Dashkit-Token": token},
            )
            assert graph_resp.status_code == 200
            graph_json = graph_resp.json()
            assert {n["id"] for n in graph_json["nodes"]} == {"demo-root", "billing"}
            assert len(graph_json["edges"]) == 1

            first_change_id = staged_payload["created"][0]["id"]
            patch_resp = client.patch(
                f"/api/projects/{project_id}/changes/{first_change_id}",
                json={"status": "accepted"},
            )
            assert patch_resp.status_code == 200
            ws_status = ws.receive_json()
            assert ws_status["type"] == "changes.updated"
            assert ws_status["pendingChanges"][0]["status"] == "accepted"

            apply_resp = client.post(
                f"/api/projects/{project_id}/changes/apply",
                json={"mode": "all_non_rejected"},
            )
            assert apply_resp.status_code == 200
            apply_json = apply_resp.json()
            assert len(apply_json["appliedIds"]) == 2
            assert apply_json["skippedIds"] == []
            assert {n["id"] for n in apply_json["project"]["nodes"]} == {"demo-root", "billing"}

            ws_updated = ws.receive_json()
            assert ws_updated["type"] == "project.updated"
            assert {n["id"] for n in ws_updated["project"]["nodes"]} == {"demo-root", "billing"}

        add_edge_resp = client.post(
            f"/api/projects/{project_id}/edges",
            json={
                "source": "billing",
                "target": "demo-root",
                "label": "metrics",
                "kind": "connection",
            },
        )
        assert add_edge_resp.status_code == 200
        rel_edge = next(
            e for e in add_edge_resp.json()["edges"] if e["kind"] == "connection"
        )
        del_edge_resp = client.delete(f"/api/projects/{project_id}/edges/{rel_edge['id']}")
        assert del_edge_resp.status_code == 200
        assert all(e["id"] != rel_edge["id"] for e in del_edge_resp.json()["edges"])

        stage_discard = client.post(
            f"/internal/projects/{project_id}/changes",
            headers={"X-Dashkit-Token": token},
            json={"op": "create_node", "targetId": "temp", "payload": {"name": "Temp"}},
        )
        assert stage_discard.status_code == 200
        discarded_resp = client.post(f"/api/projects/{project_id}/changes/discard")
        assert discarded_resp.status_code == 200
        assert discarded_resp.json()["pendingChanges"] == []

        del_root = client.delete(f"/api/projects/{project_id}/nodes/demo-root")
        assert del_root.status_code == 200
        assert del_root.json()["nodes"] == []
        assert del_root.json()["edges"] == []

        with (
            pytest.raises(WebSocketDisconnect) as exc_info,
            client.websocket_connect("/ws/projects/proj-missing") as bad_ws,
        ):
            bad_ws.receive_json()
        assert exc_info.value.code == 4404

        deleted = client.delete(f"/api/projects/{project_id}")
        assert deleted.status_code == 200
        assert deleted.json() == {"deleted": True, "id": project_id}
        assert client.get(f"/api/projects/{project_id}").status_code == 404


async def test_ws_hub_drops_broken_sockets_during_broadcast() -> None:
    hub = WebSocketHub()
    healthy = _FakeWebSocket(fail_on_send=False)
    broken = _FakeWebSocket(fail_on_send=True)

    await hub.connect("proj-1", cast(Any, healthy))
    await hub.connect("proj-1", cast(Any, broken))
    assert hub.connection_count("proj-1") == 2

    await hub.broadcast("proj-1", {"type": "ping"})
    assert healthy.sent == [{"type": "ping"}]
    assert hub.connection_count("proj-1") == 1

    await hub.close_all()
    assert healthy.closed is True
    assert hub.connection_count("proj-1") == 0


def test_app_generates_default_internal_token_when_omitted(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path)
    assert isinstance(app.state.internal_token, str)
    assert len(app.state.internal_token) >= 32
    parsed = Project.model_validate(
        {
            "id": "proj-1",
            "name": "Check",
            "nodes": [{"id": "system", "kind": "system", "name": "Check"}],
        }
    )
    assert parsed.to_summary().node_count == 1


async def test_staging_chronological_reparenting_preserves_new_parent(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Reparent")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )

    record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="api",
            payload={"name": "API", "parentId": "root-app"},
        ),
    )
    record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="group",
            payload={"name": "Group", "parentId": "root-app"},
        ),
    )
    record_change(
        project,
        CreateChangeRequest(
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
        e.source == "root-app" and e.target == "api" and e.kind == "hierarchy" for e in proj_edges
    )

    committed, applied_ids, skipped_ids = apply_changes(project, mode="all_non_rejected")
    assert skipped_ids == []
    assert len(applied_ids) == 5
    committed_map = {n.id: n for n in committed.nodes}
    assert committed_map["api"].parent_id == "group"
    assert any(
        e.source == "group" and e.target == "api" and e.kind == "hierarchy"
        for e in committed.edges
    )
    assert not any(
        e.source == "root-app" and e.target == "api" and e.kind == "hierarchy"
        for e in committed.edges
    )


async def test_deleting_hierarchy_edge_clears_target_parent_id(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="HierarchyDelete")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="svc-a", name="Service A", parent_id="root-app"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="svc-b", name="Service B", parent_id="root-app"),
    )

    edge_a = next(e for e in project.edges if e.target == "svc-a" and e.kind == "hierarchy")
    after_store_del = await store.delete_edge(project.id, edge_a.id)
    assert next(n for n in after_store_del.nodes if n.id == "svc-a").parent_id is None

    edge_b = next(e for e in after_store_del.edges if e.target == "svc-b" and e.kind == "hierarchy")
    record_change(after_store_del, CreateChangeRequest(op="delete_edge", target_id=edge_b.id))

    proj_nodes, _ = compute_projected_graph(after_store_del)
    assert next(n for n in proj_nodes if n.id == "svc-b").parent_id is None

    committed, applied_ids, skipped_ids = apply_changes(after_store_del)
    assert len(applied_ids) == 1
    assert skipped_ids == []
    assert next(n for n in committed.nodes if n.id == "svc-b").parent_id is None


async def test_staged_update_node_preserves_existing_prompt(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="PreservePrompt")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="telemetry", name="Telemetry", parent_id=None),
    )
    saved_prompt = "Design a resilient event-driven telemetry pipeline."
    project = await store.update_node(
        project.id,
        "telemetry",
        UpdateNodeRequest(prompt=saved_prompt),
    )

    record_change(
        project,
        CreateChangeRequest(
            op="update_node",
            target_id="telemetry",
            payload={
                "name": "Telemetry Pipeline",
                "description": "Monitors ingestion health",
                "tags": ["Telemetry", "Events"],
            },
        ),
    )

    proj_nodes, _ = compute_projected_graph(project)
    proj_root = next(n for n in proj_nodes if n.id == "telemetry")
    assert proj_root.prompt == saved_prompt
    assert proj_root.name == "Telemetry Pipeline"

    committed, applied_ids, skipped_ids = apply_changes(project)
    assert len(applied_ids) == 1
    assert skipped_ids == []
    committed_root = next(n for n in committed.nodes if n.id == "telemetry")
    assert committed_root.prompt == saved_prompt
    assert committed_root.name == "Telemetry Pipeline"


async def test_container_type_serialization_backward_compat_and_root_container_type(
    tmp_path: Path,
) -> None:
    legacy_node = GraphNode.model_validate(
        {"id": "legacy-api", "kind": "component", "name": "Legacy API", "parentId": "system"}
    )
    assert legacy_node.container_type is None

    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="ContainerRoles")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(
            id="dashboard-root",
            name="Dashboard",
            container_type="frontend",
            parent_id=None,
        ),
    )
    assert next(n for n in project.nodes if n.id == "dashboard-root").container_type == "frontend"

    project = await store.create_node(
        project.id,
        CreateNodeRequest(
            id="orders-db",
            name="Orders DB",
            container_type="database",
            parent_id="dashboard-root",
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

    record_change(
        project,
        CreateChangeRequest(
            op="update_node",
            target_id="dashboard-root",
            payload={"containerType": "service"},
        ),
    )
    record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="event-bus",
            payload={
                "name": "Event Bus",
                "containerType": "queue",
                "parentId": "dashboard-root",
            },
        ),
    )
    record_change(
        project,
        CreateChangeRequest(
            op="update_node",
            target_id="orders-db",
            payload={"containerType": "database"},
        ),
    )

    proj_nodes, _ = compute_projected_graph(project)
    assert next(n for n in proj_nodes if n.id == "dashboard-root").container_type == "service"
    assert next(n for n in proj_nodes if n.id == "event-bus").container_type == "queue"
    assert next(n for n in proj_nodes if n.id == "orders-db").container_type == "database"

    committed, applied_ids, skipped_ids = apply_changes(project)
    assert len(applied_ids) == 4
    assert skipped_ids == []
    assert next(n for n in committed.nodes if n.id == "dashboard-root").container_type == "service"
    assert next(n for n in committed.nodes if n.id == "event-bus").container_type == "queue"
    assert next(n for n in committed.nodes if n.id == "orders-db").container_type == "database"


async def test_prompt_envelope_adapts_to_empty_project_and_canvas_view(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    empty_project = await store.create_project(name="Untitled Project")

    empty_envelope = build_prompt_envelope(
        empty_project,
        None,
        "Build a React dashboard on Azure",
        canvas_view="architecture",
    )
    assert "Empty Project" in empty_envelope
    assert "EMPTY" in empty_envelope
    assert "parent_id` omitted (`None`)" in empty_envelope
    assert "producer/sender -> consumer/receiver" in empty_envelope
    assert "functional subcomponents and leaf nodes" in empty_envelope
    assert "App Shell" in empty_envelope
    assert "External Services" in empty_envelope
    assert "pure layout wrappers" in empty_envelope
    assert "optional metadata only" in empty_envelope
    assert "Always set `container_type`" not in empty_envelope
    assert "Keep relation edges sparse" not in empty_envelope

    project = await store.create_node(
        empty_project.id,
        CreateNodeRequest(
            id="telemetry-app",
            name="Telemetry App",
            container_type="frontend",
            parent_id=None,
        ),
    )
    root_node = next(n for n in project.nodes if n.id == "telemetry-app")

    arch_envelope = build_prompt_envelope(
        project,
        root_node,
        "Design a realtime telemetry backend",
        canvas_view="architecture",
    )
    assert "Components Diagram" in arch_envelope
    assert "container_type" in arch_envelope
    assert "optional metadata only" in arch_envelope
    assert "Always set `container_type`" not in arch_envelope
    assert "telemetry-app" in arch_envelope
    assert "Current Hierarchy Tree:" in arch_envelope
    assert "- Telemetry App [telemetry-app] (focused)" in arch_envelope
    assert "producer/sender -> consumer/receiver" in arch_envelope
    assert "functional subcomponents and leaf nodes" in arch_envelope
    assert "Keep relation edges sparse" not in arch_envelope

    graph_envelope = build_prompt_envelope(
        project,
        root_node,
        "Break down sub-modules",
        canvas_view="connections",
    )
    assert "Connections Diagram (Data-flow view)" in graph_envelope
    assert "producer/sender -> consumer/receiver" in graph_envelope
    assert "functional subcomponents and leaf nodes" in graph_envelope
    assert "Current Hierarchy Tree:" in graph_envelope

    plan_envelope = build_prompt_envelope(
        project,
        root_node,
        "Plan the telemetry dashboard",
        chat_mode="plan",
    )
    assert "subcomponent-level" in plan_envelope
    assert "functional subcomponents and leaf nodes" in plan_envelope
    assert "indented `parent -> child`" in plan_envelope

    grill_envelope = build_prompt_envelope(
        project,
        root_node,
        "Grill me on the telemetry dashboard",
        chat_mode="grill",
    )
    assert "subcomponent-level" in grill_envelope
    assert "indented `parent -> child`" in grill_envelope
    assert "ownership boundaries" in grill_envelope

    reconcile_envelope = build_prompt_envelope(
        project,
        root_node,
        "Add a chart",
        chat_mode="reconcile",
    )
    assert "functional subcomponents and leaf nodes" in reconcile_envelope
    assert "update_node(node_id=..., parent_id=...)" in reconcile_envelope


async def test_prompt_envelope_renders_deep_hierarchy_tree_and_ancestry(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="DeepTree")
    for req in (
        CreateNodeRequest(id="doc-flow-dashboard", name="Document Flow Dashboard", parent_id=None),
        CreateNodeRequest(id="app-shell", name="App Shell", parent_id="doc-flow-dashboard"),
        CreateNodeRequest(id="data-state", name="Data & State", parent_id="doc-flow-dashboard"),
        CreateNodeRequest(id="main-workspace", name="Main Workspace", parent_id="app-shell"),
        CreateNodeRequest(id="overview-view", name="Overview View", parent_id="main-workspace"),
        CreateNodeRequest(id="kpi-strip", name="KPI Strip", parent_id="overview-view"),
    ):
        project = await store.create_node(project.id, req)

    focused_node = next(n for n in project.nodes if n.id == "overview-view")
    envelope = build_prompt_envelope(
        project,
        focused_node,
        "Refine overview widgets",
        canvas_view="architecture",
    )

    assert (
        "- ancestry: Document Flow Dashboard (doc-flow-dashboard) > "
        "App Shell (app-shell) > Main Workspace (main-workspace) > "
        "Overview View (overview-view)"
    ) in envelope
    assert "\n".join(
        [
            "Current Hierarchy Tree:",
            "- Document Flow Dashboard [doc-flow-dashboard]",
            "  - App Shell [app-shell]",
            "    - Main Workspace [main-workspace]",
            "      - Overview View [overview-view] (focused)",
            "        - KPI Strip [kpi-strip]",
            "  - Data & State [data-state]",
        ]
    ) in envelope

    truncated = _render_hierarchy_tree(project.nodes, focus_id="overview-view", max_nodes=3)
    assert truncated == [
        "- Document Flow Dashboard [doc-flow-dashboard]",
        "  - App Shell [app-shell]",
        "    - Main Workspace [main-workspace]",
        "... (+3 more nodes; call get_graph for full list)",
    ]

    cyclic_nodes = [
        GraphNode(id="a", kind="component", name="Alpha", parent_id="b"),
        GraphNode(id="b", kind="component", name="Beta", parent_id="a"),
    ]
    cyclic_by_id = {n.id: n for n in cyclic_nodes}
    assert _build_ancestry_path(cyclic_by_id, cyclic_nodes[0]) == "Beta (b) > Alpha (a)"
    assert _render_hierarchy_tree(cyclic_nodes, focus_id="a") == [
        "- Alpha [a] (focused)",
        "  - Beta [b]",
    ]


async def test_flip_edge_swaps_direction_and_enforces_invariants(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="FlipEdge")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="gateway", name="Gateway", parent_id="root-app"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="dashboard", name="Dashboard", parent_id="root-app"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="db", name="Database", parent_id="root-app"),
    )
    project = await store.create_edge(
        project.id,
        CreateEdgeRequest(
            id="edge-r-dash-gw",
            source="dashboard",
            target="gateway",
            label="pushes telemetry",
            kind="connection",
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

    project = await store.create_edge(
        project.id,
        CreateEdgeRequest(
            id="edge-r-dash-gw-rev",
            source="dashboard",
            target="gateway",
            label="queries views",
            kind="connection",
        ),
    )
    with pytest.raises(ValueError, match="reverse connection"):
        await store.flip_edge(project.id, "edge-r-dash-gw")

    project = await store.create_edge(
        project.id,
        CreateEdgeRequest(
            id="edge-r-gw-db",
            source="db",
            target="gateway",
            label="queries metrics",
            kind="connection",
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
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="SubtreeEnvelope")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(
            id="app-root",
            name="Operations Suite",
            container_type="frontend",
            parent_id=None,
        ),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(
            id="dashboard",
            name="Operations Dashboard",
            container_type="frontend",
            parent_id="app-root",
        ),
    )
    dash_node = next(n for n in project.nodes if n.id == "dashboard")

    envelope = build_prompt_envelope(
        project,
        dash_node,
        "Add widgets and metrics table inside this dashboard",
        canvas_view="architecture",
    )
    assert "Focused Subtree: dashboard" in envelope
    assert "parent_id='dashboard'" in envelope
    assert "NEVER delete or replace the focused node 'dashboard' itself" in envelope
    assert "under 'app-root'" in envelope


async def test_staging_source_node_guards_and_cascade_pruning(tmp_path: Path) -> None:
    token = "secret-staging-guard"
    app = create_app(data_dir=tmp_path, internal_token=token, attach_acp=False)
    store: ProjectStore = app.state.store

    project = await store.create_project(name="Untitled Project")

    with TestClient(app) as client:
        root_resp = client.post(
            f"/internal/projects/{project.id}/changes",
            headers={"X-Dashkit-Token": token},
            json={
                "op": "create_node",
                "targetId": "ops-hub",
                "payload": {"name": "Ops Hub", "containerType": "frontend"},
            },
        )
        assert root_resp.status_code == 200
        assert root_resp.json()["created"][0]["payload"]["parentId"] is None

        child_resp = client.post(
            f"/internal/projects/{project.id}/changes",
            headers={"X-Dashkit-Token": token},
            json={
                "op": "create_node",
                "targetId": "edge-gw",
                "payload": {"name": "Edge GW"},
            },
        )
        assert child_resp.status_code == 200
        assert child_resp.json()["created"][0]["payload"]["parentId"] == "ops-hub"

        client.post(f"/api/projects/{project.id}/changes/discard")

    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="dashboard", name="Dashboard", parent_id="root-app"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="gateway", name="Gateway", parent_id="root-app"),
    )

    with TestClient(app) as client:
        resp = client.post(
            f"/internal/projects/{project.id}/changes",
            headers={"X-Dashkit-Token": token},
            json={
                "op": "create_node",
                "targetId": "kpi-bar",
                "payload": {"name": "KPI Bar"},
                "sourceNodeId": "dashboard",
            },
        )
        assert resp.status_code == 200
        staged = resp.json()["created"]
        assert staged[0]["payload"]["parentId"] == "dashboard"
        assert staged[1]["payload"]["source"] == "dashboard"
        assert staged[1]["payload"]["target"] == "kpi-bar"

        explicit_resp = client.post(
            f"/internal/projects/{project.id}/changes",
            headers={"X-Dashkit-Token": token},
            json={
                "op": "create_node",
                "targetId": "cache",
                "payload": {"name": "Cache", "parentId": "root-app"},
                "sourceNodeId": "dashboard",
            },
        )
        assert explicit_resp.status_code == 200
        assert explicit_resp.json()["created"][0]["payload"]["parentId"] == "root-app"

    reloaded = await store.get_project(project.id)

    with pytest.raises(ValueError, match="active node 'dashboard'"):
        record_change(
            reloaded,
            CreateChangeRequest(
                op="delete_node",
                target_id="dashboard",
                source_node_id="dashboard",
            ),
        )

    gateway_del = record_change(
        reloaded,
        CreateChangeRequest(
            op="delete_node",
            target_id="gateway",
            source_node_id="dashboard",
        ),
    )
    assert gateway_del[0].op == "delete_node"

    record_change(
        reloaded,
        CreateChangeRequest(
            op="create_node",
            target_id="kpi-sparkline",
            payload={"name": "KPI Sparkline", "parentId": "kpi-bar"},
            source_node_id="dashboard",
        ),
    )
    record_change(
        reloaded,
        CreateChangeRequest(
            op="update_node",
            target_id="kpi-bar",
            payload={"description": "Real-time KPIs"},
            source_node_id="dashboard",
        ),
    )
    record_change(
        reloaded,
        CreateChangeRequest(
            op="create_edge",
            payload={"source": "kpi-bar", "target": "cache", "label": "reads cache"},
            source_node_id="dashboard",
        ),
    )
    await store.save_project(reloaded)

    after_delete = await store.delete_node(project.id, "dashboard")
    remaining_targets = {(c.op, c.target_id) for c in after_delete.pending_changes}
    assert ("create_node", "kpi-bar") not in remaining_targets
    assert ("create_node", "kpi-sparkline") not in remaining_targets
    assert ("update_node", "kpi-bar") not in remaining_targets
    assert not any(
        c.op == "create_edge" and c.payload.get("source") == "kpi-bar"
        for c in after_delete.pending_changes
    )
    assert ("create_node", "cache") in remaining_targets


async def test_apply_skips_staged_child_when_staged_parent_rejected(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="OrphanSkip")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )
    parent_chg = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="parent-box",
            payload={"name": "Parent Box", "parentId": "root-app"},
        ),
    )
    child_chg = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="child-box",
            payload={"name": "Child Box", "parentId": "parent-box"},
        ),
    )
    set_change_status(project, parent_chg[0].id, "rejected")

    committed, applied_ids, skipped_ids = apply_changes(project, mode="all_non_rejected")
    assert child_chg[0].id in skipped_ids
    assert applied_ids == []
    assert [n.id for n in committed.nodes] == ["root-app"]


async def test_delete_node_returns_409_while_prompt_running(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path, attach_acp=True)
    store: ProjectStore = app.state.store
    project = await store.create_project(name="ActivePromptLock")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="dashboard", name="Dashboard", parent_id="root-app"),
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
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="StagedSubtreeDelete")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="service-a", name="Service A", parent_id="root-app"),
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
        CreateNodeRequest(id="service-b", name="Service B", parent_id="root-app"),
    )
    project = await store.create_edge(
        project.id,
        CreateEdgeRequest(source="service-b", target="worker-a1", label="enqueues"),
    )

    staged = record_change(
        project,
        CreateChangeRequest(op="delete_node", target_id="service-a"),
    )
    assert staged[0].op == "delete_node"
    assert "+2 descendants" in staged[0].summary
    assert sum(1 for c in staged[1:] if c.op == "delete_edge") == 4

    committed, _, skipped_ids = apply_changes(project, mode="all_non_rejected")
    assert skipped_ids == []
    assert {n.id for n in committed.nodes} == {"root-app", "service-b"}
    assert [(e.source, e.target, e.kind) for e in committed.edges] == [
        ("root-app", "service-b", "hierarchy")
    ]


async def test_accept_single_node_commits_only_node_and_keeps_children_pending(
    tmp_path: Path,
) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="AcceptSingleNode")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )

    gw_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="api-gateway",
            payload={"name": "API Gateway", "parentId": "root-app"},
        ),
    )
    record_change(
        project,
        CreateChangeRequest(
            op="update_node",
            target_id="api-gateway",
            payload={"description": "Refined gateway", "tags": ["edge", "refined"]},
        ),
    )
    sat_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="rate-limiter",
            payload={"name": "Rate Limiter", "parentId": "api-gateway"},
        ),
    )
    auth_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="auth-service",
            payload={"name": "Auth Service", "parentId": "root-app"},
        ),
    )
    cross_edge = record_change(
        project,
        CreateChangeRequest(
            op="create_edge",
            payload={
                "source": "api-gateway",
                "target": "auth-service",
                "label": "verifies",
                "kind": "connection",
            },
        ),
    )

    updated, applied_ids, skipped_ids = apply_single_change(project, gw_changes[0].id)
    assert skipped_ids == []
    assert gw_changes[0].id in applied_ids
    assert {n.id for n in updated.nodes} == {"root-app", "api-gateway"}
    gw = next(n for n in updated.nodes if n.id == "api-gateway")
    assert gw.description == "Refined gateway"
    assert gw.tags == ["edge", "refined"]
    assert [(e.source, e.target, e.kind) for e in updated.edges] == [
        ("root-app", "api-gateway", "hierarchy")
    ]
    remaining_ids = {c.id for c in updated.pending_changes}
    assert sat_changes[0].id in remaining_ids
    assert auth_changes[0].id in remaining_ids
    assert cross_edge[0].id in remaining_ids


async def test_accept_proposed_child_commits_pending_parent_keeps_sibling_and_rejected(
    tmp_path: Path,
) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="Untitled Project")

    root_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="parent-box",
            payload={"name": "Parent Box", "parentId": None},
        ),
    )
    child_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="child-box",
            payload={"name": "Child Box", "parentId": "parent-box"},
        ),
    )
    sibling_changes = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="sibling-box",
            payload={"name": "Sibling Box", "parentId": "parent-box"},
        ),
    )
    unrelated_rejected = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="rejected-box",
            payload={"name": "Rejected Box", "parentId": "parent-box"},
        ),
    )
    set_change_status(project, unrelated_rejected[0].id, "rejected")

    updated, _, _ = apply_single_change(project, child_changes[0].id)
    assert updated.name == "Parent Box"
    assert {n.id for n in updated.nodes} == {"parent-box", "child-box"}
    assert {(e.source, e.target, e.kind) for e in updated.edges} == {
        ("parent-box", "child-box", "hierarchy"),
    }
    remaining = {c.id: c.status for c in updated.pending_changes}
    assert sibling_changes[0].id in remaining
    assert root_changes[0].id not in remaining
    assert child_changes[0].id not in remaining
    assert remaining.get(unrelated_rejected[0].id) == "rejected"


async def test_accept_child_fails_with_400_when_parent_rejected(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path, attach_acp=False)
    store: ProjectStore = app.state.store
    project = await store.create_project(name="AcceptRejectedParent")

    parent_chg = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="parent-box",
            payload={"name": "Parent Box", "parentId": None},
        ),
    )
    child_chg = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="child-box",
            payload={"name": "Child Box", "parentId": "parent-box"},
        ),
    )
    set_change_status(project, parent_chg[0].id, "rejected")
    await store.save_project(project)

    with TestClient(app) as client:
        resp = client.post(f"/api/projects/{project.id}/changes/{child_chg[0].id}/accept")
        assert resp.status_code == 400
        fetched = client.get(f"/api/projects/{project.id}").json()
        assert fetched["nodes"] == []
        assert len(fetched["pendingChanges"]) == 3


async def test_accept_endpoint_handles_committed_update_and_delete(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path, attach_acp=False)
    store: ProjectStore = app.state.store
    project = await store.create_project(name="AcceptUpdateDelete")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="svc-a", name="Service A", parent_id="root-app"),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="svc-b", name="Service B", parent_id="root-app"),
    )
    project = await store.create_edge(
        project.id,
        CreateEdgeRequest(source="svc-a", target="svc-b", label="calls"),
    )

    upd = record_change(
        project,
        CreateChangeRequest(
            op="update_node",
            target_id="svc-a",
            payload={"description": "Immediately committed update"},
        ),
    )
    del_chg = record_change(
        project,
        CreateChangeRequest(op="delete_node", target_id="svc-b"),
    )
    await store.save_project(project)

    with TestClient(app) as client:
        upd_resp = client.post(f"/api/projects/{project.id}/changes/{upd[0].id}/accept")
        assert upd_resp.status_code == 200
        upd_project = upd_resp.json()["project"]
        svc_a = next(n for n in upd_project["nodes"] if n["id"] == "svc-a")
        assert svc_a["description"] == "Immediately committed update"
        assert any(c["id"] == del_chg[0].id for c in upd_project["pendingChanges"])

        del_resp = client.post(f"/api/projects/{project.id}/changes/{del_chg[0].id}/accept")
        assert del_resp.status_code == 200
        final_project = del_resp.json()["project"]
        assert {n["id"] for n in final_project["nodes"]} == {"root-app", "svc-a"}
        assert final_project["pendingChanges"] == []


async def test_store_prompt_checkpoint_revert_and_delete_cleanup(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="CheckpointStore")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="web", name="Web App", parent_id="root-app"),
    )

    async with store.get_lock(project.id):
        loaded = store.load_unlocked(project.id)
        store.save_message_checkpoint_unlocked(loaded, "prm-1")
        loaded.messages.append(
            ChatMessage(
                id="prm-1",
                node_id="root-app",
                session_scope="project",
                prompt="Add API",
                status="completed",
                can_revert=True,
            )
        )
        store.save_unlocked(loaded)

    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="api", name="API", parent_id="root-app"),
    )

    async with store.get_lock(project.id):
        loaded = store.load_unlocked(project.id)
        store.save_message_checkpoint_unlocked(loaded, "prm-2")
        loaded.messages.append(
            ChatMessage(
                id="prm-2",
                node_id="root-app",
                session_scope="project",
                prompt="Stage Worker",
                status="completed",
                can_revert=True,
            )
        )
        record_change(
            loaded,
            CreateChangeRequest(
                op="create_node",
                target_id="worker",
                payload={"name": "Worker", "parentId": "root-app"},
            ),
        )
        store.save_unlocked(loaded)

    cp1_path = store.checkpoints_dir / project.id / "prm-1.json"
    cp2_path = store.checkpoints_dir / project.id / "prm-2.json"
    assert cp1_path.is_file()
    assert cp2_path.is_file()

    reverted_two = await store.revert_to_message(project.id, "prm-2")
    assert {n.id for n in reverted_two.nodes} == {"root-app", "web", "api"}
    assert reverted_two.pending_changes == []
    assert [entry.id for entry in reverted_two.messages] == ["prm-1"]
    assert not cp2_path.exists()
    assert cp1_path.is_file()

    reverted_one = await store.revert_to_message(project.id, "prm-1")
    assert {n.id for n in reverted_one.nodes} == {"root-app", "web"}
    assert reverted_one.pending_changes == []
    assert reverted_one.messages == []
    assert not cp1_path.exists()

    async with store.get_lock(project.id):
        loaded = store.load_unlocked(project.id)
        loaded.messages.append(
            ChatMessage(
                id="prm-legacy",
                node_id="root-app",
                session_scope="project",
                prompt="Legacy prompt",
                status="completed",
                can_revert=False,
            )
        )
        store.save_unlocked(loaded)

    with pytest.raises(ValueError, match="No checkpoint saved"):
        await store.revert_to_message(project.id, "prm-legacy")
    with pytest.raises(EntityNotFoundError):
        await store.revert_to_message(project.id, "prm-missing")

    async with store.get_lock(project.id):
        loaded = store.load_unlocked(project.id)
        store.save_message_checkpoint_unlocked(loaded, "prm-cleanup")
    project_cp_dir = store.checkpoints_dir / project.id
    assert project_cp_dir.is_dir()

    await store.delete_project(project.id)
    assert not project_cp_dir.exists()


async def test_single_accept_preserves_staged_created_at_order_and_legacy_nodes(
    tmp_path: Path,
) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="PreserveOrder")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )

    legacy_node = GraphNode.model_validate(
        {
            "id": "legacy",
            "kind": "component",
            "name": "Legacy Node",
            "parentId": "root-app",
            "createdBy": "user",
        }
    )
    assert legacy_node.created_at is None
    project.nodes.append(legacy_node)

    first = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="first",
            payload={"name": "First", "parentId": "root-app"},
        ),
    )
    second = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="second",
            payload={"name": "Second", "parentId": "root-app"},
        ),
    )
    third = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="third",
            payload={"name": "Third", "parentId": "root-app"},
        ),
    )

    first_chg = first[0]
    second_chg = second[0]
    third_chg = third[0]
    first_chg.created_at = "2026-12-11T10:00:01Z"
    first_chg.payload["createdAt"] = "2026-12-11T10:00:01Z"
    second_chg.created_at = "2026-12-11T10:00:02Z"
    second_chg.payload.pop("createdAt", None)
    third_chg.created_at = "2026-12-11T10:00:03Z"
    third_chg.payload["createdAt"] = "2026-12-11T10:00:03Z"

    updated, applied_ids, _ = apply_single_change(project, second_chg.id)
    assert second_chg.id in applied_ids

    committed_second = next(n for n in updated.nodes if n.id == "second")
    assert committed_second.created_at == "2026-12-11T10:00:02Z"

    assert next(n for n in updated.nodes if n.id == "legacy").created_at is None
    assert first_chg.created_at < committed_second.created_at < third_chg.created_at


async def test_legacy_webapp_container_type_migrates_to_frontend_on_load(
    tmp_path: Path,
) -> None:
    with pytest.raises(ValidationError):
        CreateNodeRequest(name="App", container_type=cast(Any, "webapp"))
    with pytest.raises(ValidationError):
        UpdateNodeRequest(container_type=cast(Any, "webapp"))

    valid_req = CreateNodeRequest(name="CrossPlatform App", container_type="frontend")
    assert valid_req.container_type == "frontend"

    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="LegacyMigration")
    project_path = store._project_path(project.id)
    raw = json.loads(project_path.read_text(encoding="utf-8"))
    raw["nodes"] = [
        {
            "id": "system",
            "kind": "system",
            "name": "LegacyMigration",
            "parentId": None,
            "createdBy": "user",
        },
        {
            "id": "mobile-client",
            "kind": "component",
            "containerType": "webapp",
            "name": "Mobile Client",
            "parentId": "system",
            "createdBy": "user",
        },
    ]
    raw["pendingChanges"] = [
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
    assert find_root_node(loaded.nodes) is not None
    committed_mobile = next(n for n in loaded.nodes if n.id == "mobile-client")
    assert committed_mobile.container_type == "frontend"

    create_chg = next(c for c in loaded.pending_changes if c.id == "chg-create-desktop")
    update_chg = next(c for c in loaded.pending_changes if c.id == "chg-update-mobile")
    assert create_chg.payload["containerType"] == "frontend"
    assert update_chg.payload["containerType"] == "frontend"
    assert update_chg.before is not None
    assert update_chg.before["containerType"] == "frontend"

    committed, applied_ids, skipped_ids = apply_changes(loaded)
    assert applied_ids == ["chg-create-desktop", "chg-update-mobile"]
    assert skipped_ids == []
    desktop_node = next(n for n in committed.nodes if n.id == "desktop-shell")
    updated_mobile = next(n for n in committed.nodes if n.id == "mobile-client")
    assert desktop_node.container_type == "frontend"
    assert updated_mobile.container_type == "frontend"
    assert updated_mobile.description == "Updated client"


async def test_slash_command_parsing_plan_gating_and_exit_endpoint(
    tmp_path: Path,
) -> None:
    assert parse_slash_commands("/plan build monitor") == (["plan"], "build monitor")
    assert parse_slash_commands("/grill-me /plan  architecture") == (
        ["grill-me", "plan"],
        "architecture",
    )
    assert parse_slash_commands("/PLAN   /Grill-Me   dashboard") == (
        ["plan", "grill-me"],
        "dashboard",
    )
    assert parse_slash_commands("Explain /plan in the middle") == (
        [],
        "Explain /plan in the middle",
    )
    assert parse_slash_commands("/plan") == (["plan"], "")

    from acp.schema import PermissionOption, ToolCallUpdate

    stage_tc = ToolCallUpdate(tool_call_id="s1", name="dashkit:create_node")
    plan_tc = ToolCallUpdate(tool_call_id="p1", name="dashkit:save_plan")
    ask_tc = ToolCallUpdate(tool_call_id="a1", name="dashkit:ask_question")
    read_tc = ToolCallUpdate(tool_call_id="r1", name="dashkit:get_graph")

    assert is_tool_allowed_for_mode(read_tc, plan_mode=True)[0] is True
    assert is_tool_allowed_for_mode(plan_tc, plan_mode=True)[0] is True
    assert is_tool_allowed_for_mode(ask_tc, plan_mode=True)[0] is True
    assert is_tool_allowed_for_mode(stage_tc, plan_mode=True)[0] is False

    assert is_tool_allowed_for_mode(read_tc, plan_mode=False)[0] is True
    assert is_tool_allowed_for_mode(stage_tc, plan_mode=False)[0] is True
    assert is_tool_allowed_for_mode(plan_tc, plan_mode=False)[0] is False
    assert is_tool_allowed_for_mode(ask_tc, plan_mode=False)[0] is False

    client = DashkitACPClient(project_id="proj-gate", ws_hub=WebSocketHub())
    plan_entry = ChatMessage(id="prm-1", node_id=None, session_scope="project", prompt="/plan")
    client.begin_turn(plan_entry, plan_mode=True)
    resp = await client.request_permission(
        "sess-1",
        stage_tc,
        [
            PermissionOption(option_id="allow", name="Allow", kind="allow_once"),
            PermissionOption(option_id="reject", name="Reject", kind="reject_once"),
        ],
    )
    assert getattr(resp.outcome, "option_id", None) == "reject"
    assert plan_entry.tool_calls[-1].status == "denied"
    assert "Plan mode" in (plan_entry.tool_calls[-1].output or "")
    client.end_turn()

    token = "plan-gate-token"
    app = create_app(data_dir=tmp_path, internal_token=token, attach_acp=False)
    store: ProjectStore = app.state.store
    project = await store.create_project(name="PlanGate")
    project.plan_mode = True
    project.grill_active = False
    plan_doc = Plan(id="plan-1", title="Draft", markdown="# Plan", version=1)
    project.active_plan_id = plan_doc.id
    project.messages.append(
        ChatMessage(
            id="prm-plan",
            node_id=None,
            session_scope="project",
            prompt="/plan build",
            status="completed",
            mode="plan",
            commands=["plan"],
            plan=plan_doc,
        )
    )
    await store.save_project(project)

    with TestClient(app) as http:
        blocked_stage = http.post(
            f"/internal/projects/{project.id}/changes",
            headers={"X-Dashkit-Token": token},
            json={"op": "create_node", "targetId": "x", "payload": {"name": "X"}},
        )
        assert blocked_stage.status_code == 409

        exited = http.post(f"/api/projects/{project.id}/plan/exit")
        assert exited.status_code == 200
        exited_json = exited.json()
        assert exited_json["planMode"] is False
        assert exited_json["grillActive"] is False
        assert exited_json["activePlanId"] is None
        assert exited_json["messages"][0]["plan"]["status"] == "cancelled"


async def test_discard_changes_transitive_cleanup_and_reconcile_tool_gating(
    tmp_path: Path,
) -> None:
    from acp.schema import ToolCallUpdate

    from dashkit import mcp_server

    stage_tc = ToolCallUpdate(tool_call_id="s1", name="dashkit:create_node")
    unstage_tc = ToolCallUpdate(tool_call_id="u1", name="dashkit:discard_changes")
    rec_tc = ToolCallUpdate(tool_call_id="rec1", name="dashkit:save_reconciliation")
    plan_tc = ToolCallUpdate(tool_call_id="p1", name="dashkit:save_plan")
    ask_tc = ToolCallUpdate(tool_call_id="a1", name="dashkit:ask_question")
    read_tc = ToolCallUpdate(tool_call_id="r1", name="dashkit:get_graph")

    assert is_tool_allowed_for_mode(read_tc, chat_mode="reconcile")[0] is True
    assert is_tool_allowed_for_mode(stage_tc, chat_mode="reconcile")[0] is True
    assert is_tool_allowed_for_mode(unstage_tc, chat_mode="reconcile")[0] is True
    assert is_tool_allowed_for_mode(ask_tc, chat_mode="reconcile")[0] is True
    assert is_tool_allowed_for_mode(rec_tc, chat_mode="reconcile")[0] is True
    assert is_tool_allowed_for_mode(plan_tc, chat_mode="reconcile")[0] is False
    assert is_tool_allowed_for_mode(rec_tc, chat_mode="plan")[0] is False
    assert is_tool_allowed_for_mode(rec_tc, chat_mode="execute")[0] is False

    tools_by_name = {tool.name: tool for tool in mcp_server.server._tool_manager.list_tools()}
    create_name_desc = tools_by_name["create_node"].parameters["properties"]["name"][
        "description"
    ]
    assert "2-4 words" in create_name_desc

    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="UnstageTest")
    project = await store.create_node(
        project.id,
        CreateNodeRequest(id="root-app", name="Root App", parent_id=None),
    )

    parent_staged = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="api",
            payload={"name": "API Gateway", "parentId": "root-app"},
        ),
    )
    record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="auth",
            payload={"name": "Auth Service", "parentId": "api"},
        ),
    )
    record_change(
        project,
        CreateChangeRequest(
            op="create_edge",
            payload={"source": "root-app", "target": "api", "label": "calls", "kind": "connection"},
        ),
    )
    assert len(project.pending_changes) == 5

    removed = discard_changes(project, [parent_staged[0].id])
    assert len(removed) == 5
    assert project.pending_changes == []


async def test_batch_accept_and_batch_status_for_staged_subtrees(tmp_path: Path) -> None:
    store = ProjectStore(data_dir=tmp_path)
    project = await store.create_project(name="SubtreeBatch")

    root_chg = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="root-app",
            payload={"name": "Root App", "parentId": None},
        ),
    )
    app_shell_chg = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="app-shell",
            payload={"name": "App Shell", "parentId": "root-app"},
        ),
    )
    nav_chg = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="sidebar-nav",
            payload={"name": "Sidebar Nav", "parentId": "app-shell"},
        ),
    )
    router_chg = record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="router",
            payload={"name": "Workspace Router", "parentId": "app-shell"},
        ),
    )
    record_change(
        project,
        CreateChangeRequest(
            op="create_node",
            target_id="auth-rbac",
            payload={"name": "Auth & RBAC", "parentId": "root-app"},
        ),
    )
    set_changes_status(project, [router_chg[0].id], "rejected")

    updated, applied_ids, _ = apply_selected_changes(
        project,
        [app_shell_chg[0].id, nav_chg[0].id],
    )
    applied_node_ids = {n.id for n in updated.nodes}
    assert applied_node_ids == {"root-app", "app-shell", "sidebar-nav"}
    assert root_chg[0].id in applied_ids
    assert router_chg[0].id not in applied_ids
    remaining_targets = {c.target_id for c in updated.pending_changes if c.op == "create_node"}
    assert remaining_targets == {"router", "auth-rbac"}

    app = create_app(data_dir=tmp_path, attach_acp=False)
    with TestClient(app) as client:
        p2 = client.post("/api/projects", json={"name": "HttpBatch"}).json()
        pid = p2["id"]
        client.post(
            f"/api/projects/{pid}/nodes",
            json={"id": "root-http", "name": "Root HTTP", "parentId": None},
        )

        loaded = store.load_unlocked(pid)
        g1 = record_change(
            loaded,
            CreateChangeRequest(
                op="create_node",
                target_id="grp",
                payload={"name": "Group", "parentId": "root-http"},
            ),
        )
        c1 = record_change(
            loaded,
            CreateChangeRequest(
                op="create_node",
                target_id="child-1",
                payload={"name": "Child 1", "parentId": "grp"},
            ),
        )
        c2 = record_change(
            loaded,
            CreateChangeRequest(
                op="create_node",
                target_id="child-2",
                payload={"name": "Child 2", "parentId": "grp"},
            ),
        )
        store.save_unlocked(loaded)

        rej_resp = client.patch(
            f"/api/projects/{pid}/changes/status",
            json={"changeIds": [c1[0].id, c2[0].id], "status": "rejected"},
        )
        assert rej_resp.status_code == 200
        rej_project = rej_resp.json()
        statuses = {c["id"]: c["status"] for c in rej_project["pendingChanges"]}
        assert statuses[c1[0].id] == "rejected"
        assert statuses[c2[0].id] == "rejected"
        assert len(rej_project["pendingContextNotes"]) == 2

        restore_resp = client.patch(
            f"/api/projects/{pid}/changes/status",
            json={"changeIds": [c1[0].id, c2[0].id], "status": "pending"},
        )
        assert restore_resp.status_code == 200
        restored_statuses = {
            c["id"]: c["status"] for c in restore_resp.json()["pendingChanges"]
        }
        assert restored_statuses[c1[0].id] == "pending"
        assert restored_statuses[c2[0].id] == "pending"

        accept_resp = client.post(
            f"/api/projects/{pid}/changes/accept",
            json={"changeIds": [g1[0].id, c1[0].id, c2[0].id]},
        )
        assert accept_resp.status_code == 200
        accept_payload = accept_resp.json()
        assert {n["id"] for n in accept_payload["project"]["nodes"]} == {
            "root-http",
            "grp",
            "child-1",
            "child-2",
        }
        assert accept_payload["project"]["pendingChanges"] == []

        empty_resp = client.post(
            f"/api/projects/{pid}/changes/accept",
            json={"changeIds": []},
        )
        assert empty_resp.status_code == 400

        missing_resp = client.post(
            f"/api/projects/{pid}/changes/accept",
            json={"changeIds": ["chg-does-not-exist"]},
        )
        assert missing_resp.status_code == 404


def test_legacy_persisted_json_migrates_to_canonical_models() -> None:
    legacy_project_json = {
        "id": "proj-legacy",
        "name": "Legacy",
        "nodes": [
            {
                "id": "web",
                "kind": "component",
                "containerType": "webapp",
                "name": "Web",
            },
            {
                "id": "api",
                "kind": "component",
                "containerType": "service",
                "name": "API",
                "parentId": "web",
            },
        ],
        "edges": [
            {
                "id": "edge-r-web-api",
                "source": "web",
                "target": "api",
                "label": "REST",
                "kind": "relation",
            }
        ],
        "stagedChanges": [
            {
                "id": "chg-1",
                "op": "create_edge",
                "status": "pending",
                "targetId": "edge-r-api-web",
                "summary": "Legacy relation",
                "payload": {
                    "id": "edge-r-api-web",
                    "source": "api",
                    "target": "web",
                    "kind": "relation",
                },
            }
        ],
        "promptHistory": [
            {
                "id": "prm-1",
                "nodeId": None,
                "sessionScope": "project",
                "prompt": "Hello",
                "status": "completed",
                "reconciliation": {
                    "id": "rec-1",
                    "title": "Legacy Rec",
                    "markdown": "# Rec",
                    "stagedChangeCount": 2,
                },
            }
        ],
    }

    project = Project.model_validate(legacy_project_json)
    assert project.nodes[0].container_type == "frontend"
    assert project.edges[0].kind == "connection"
    assert len(project.pending_changes) == 1
    assert project.pending_changes[0].payload["kind"] == "connection"
    assert len(project.messages) == 1
    assert project.messages[0].reconciliation is not None
    assert project.messages[0].reconciliation.pending_change_count == 2

    checkpoint = MessageCheckpoint.model_validate(
        {
            "projectName": "Legacy",
            "stagedChanges": legacy_project_json["stagedChanges"],
        }
    )
    assert len(checkpoint.pending_changes) == 1

    summary = ProjectSummary.model_validate(
        {
            "id": "proj-legacy",
            "name": "Legacy",
            "nodeCount": 2,
            "stagedCount": 3,
            "createdAt": "2026-01-01T00:00:00Z",
            "updatedAt": "2026-01-01T00:00:00Z",
        }
    )
    assert summary.pending_change_count == 3

    reconciliation = Reconciliation.model_validate(
        {
            "id": "rec-2",
            "title": "Rec",
            "markdown": "# Rec",
            "stagedChangeCount": 4,
        }
    )
    assert reconciliation.pending_change_count == 4
