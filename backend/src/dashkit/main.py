"""FastAPI application factory exposing Dashkit REST, internal loopback, and WS APIs."""

import inspect
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any

from fastapi import Depends, FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from dashkit.acp_manager import SessionManager
from dashkit.models import (
    ApplyStagingRequest,
    ApplyStagingResponse,
    CreateEdgeRequest,
    CreateNodeRequest,
    CreateProjectRequest,
    DeleteProjectResponse,
    HealthResponse,
    Project,
    ProjectedGraphResponse,
    ProjectListResponse,
    ReportToolResultRequest,
    SetStagedStatusRequest,
    StageChangeRequest,
    StageChangeResponse,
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
from dashkit.store import EntityNotFoundError, ProjectNotFoundError, ProjectStore, find_root_node
from dashkit.ws_hub import WebSocketHub

_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]


def _dump_camel(model: Any) -> dict[str, Any]:
    """Serialize a Pydantic model to a camelCase JSON-ready dict."""
    return model.model_dump(mode="json", by_alias=True)


def _raise_http_for_domain_error(exc: Exception) -> None:
    """Translate store and staging domain exceptions into FastAPI HTTPExceptions."""
    if isinstance(exc, (ProjectNotFoundError, EntityNotFoundError)):
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if isinstance(exc, ValueError):
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    raise exc


async def _shutdown_acp_manager(acp_manager: Any) -> None:
    """Gracefully shut down an attached Milestone 2 ACP manager if present."""
    if acp_manager is None:
        return
    for method_name in ("shutdown", "close"):
        method = getattr(acp_manager, method_name, None)
        if callable(method):
            result = method()
            if inspect.isawaitable(result):
                await result
            return


def _verify_internal_token(
    request: Request,
    x_dashkit_token: Annotated[str | None, Header(alias="X-Dashkit-Token")] = None,
) -> None:
    """Enforce shared-secret authentication on loopback /internal routes."""
    expected: str = request.app.state.internal_token
    if not x_dashkit_token or not secrets.compare_digest(x_dashkit_token, expected):
        raise HTTPException(status_code=401, detail="Invalid or missing X-Dashkit-Token")


def create_app(
    data_dir: Path | str | None = None,
    internal_token: str | None = None,
    *,
    acp_cmd: list[str] | None = None,
    api_base_url: str | None = None,
    attach_acp: bool = True,
) -> FastAPI:
    """Build and configure the Dashkit FastAPI application instance."""
    store = ProjectStore(data_dir=data_dir)
    ws_hub = WebSocketHub()
    token = internal_token if internal_token is not None else secrets.token_urlsafe(32)
    acp_manager = (
        SessionManager(
            store=store,
            ws_hub=ws_hub,
            internal_token=token,
            api_base_url=api_base_url,
            acp_cmd=acp_cmd,
        )
        if attach_acp
        else None
    )

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        """Manage application startup and clean shutdown of ACP sessions and WebSockets."""
        yield
        await _shutdown_acp_manager(getattr(application.state, "acp_manager", None))
        await application.state.ws_hub.close_all()

    application = FastAPI(title="Dashkit Backend", version="0.1.0", lifespan=lifespan)
    application.state.store = store
    application.state.ws_hub = ws_hub
    application.state.internal_token = token
    application.state.acp_manager = acp_manager

    application.add_middleware(
        CORSMiddleware,
        allow_origins=_CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.get("/api/health", response_model=HealthResponse)
    async def health() -> HealthResponse:
        """Report backend liveness."""
        return HealthResponse(status="healthy")

    @application.get("/api/projects", response_model=ProjectListResponse)
    async def list_projects() -> ProjectListResponse:
        """List summaries of all persisted projects."""
        summaries = await store.list_projects()
        return ProjectListResponse(projects=summaries)

    @application.post("/api/projects", response_model=Project)
    async def create_project(req: CreateProjectRequest | None = None) -> Project:
        """Create a new empty project."""
        payload = req or CreateProjectRequest()
        return await store.create_project(name=payload.name, repo_path=payload.repo_path)

    @application.get("/api/projects/{project_id}", response_model=Project)
    async def get_project(project_id: str) -> Project:
        """Fetch a complete project document by ID."""
        try:
            return await store.get_project(project_id)
        except (ProjectNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise

    @application.patch("/api/projects/{project_id}", response_model=Project)
    async def update_project(project_id: str, req: UpdateProjectRequest) -> Project:
        """Update project metadata and broadcast the updated snapshot."""
        try:
            project = await store.update_project(project_id, req)
        except (ProjectNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(project)},
        )
        return project

    @application.delete("/api/projects/{project_id}", response_model=DeleteProjectResponse)
    async def delete_project(project_id: str) -> DeleteProjectResponse:
        """Delete a persisted project and terminate any open ACP sessions for it."""
        try:
            await store.delete_project(project_id)
        except (ProjectNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        manager = getattr(application.state, "acp_manager", None)
        if manager is not None and hasattr(manager, "close_project_sessions"):
            await manager.close_project_sessions(project_id)
        return DeleteProjectResponse(deleted=True, id=project_id)

    @application.post("/api/projects/{project_id}/nodes", response_model=Project)
    async def create_node(project_id: str, req: CreateNodeRequest) -> Project:
        """Add a node to a project's committed graph and broadcast the update."""
        try:
            project = await store.create_node(project_id, req)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(project)},
        )
        return project

    @application.patch("/api/projects/{project_id}/nodes/{node_id}", response_model=Project)
    async def update_node(project_id: str, node_id: str, req: UpdateNodeRequest) -> Project:
        """Patch an existing graph node and broadcast the update."""
        try:
            project = await store.update_node(project_id, node_id, req)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(project)},
        )
        return project

    @application.delete("/api/projects/{project_id}/nodes/{node_id}", response_model=Project)
    async def delete_node(project_id: str, node_id: str) -> Project:
        """Delete a non-root node and its entire subtree, then broadcast the update."""
        manager = getattr(application.state, "acp_manager", None)
        if (
            manager is not None
            and hasattr(manager, "is_node_prompt_running")
            and manager.is_node_prompt_running(project_id, node_id)
        ):
            raise HTTPException(
                status_code=409,
                detail=f"Cannot delete node '{node_id}' while an agent prompt is running on it",
            )
        try:
            project = await store.delete_node(project_id, node_id)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(project)},
        )
        return project

    @application.post(
        "/api/projects/{project_id}/nodes/{node_id}/session/reset",
        response_model=Project,
    )
    async def reset_node_session(project_id: str, node_id: str) -> Project:
        """Switch node to a fresh isolated ACP session without deleting chat history."""
        manager = getattr(application.state, "acp_manager", None)
        if (
            manager is not None
            and hasattr(manager, "is_node_prompt_running")
            and manager.is_node_prompt_running(project_id, node_id)
        ):
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Cannot clear context while an agent prompt is running on node '{node_id}'"
                ),
            )
        try:
            project = await store.set_node_isolated_session(project_id, node_id, isolated=True)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        if manager is not None and hasattr(manager, "reset_node_session"):
            await manager.reset_node_session(project_id, node_id)
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(project)},
        )
        return project

    @application.post("/api/projects/{project_id}/edges", response_model=Project)
    async def create_edge(project_id: str, req: CreateEdgeRequest) -> Project:
        """Add an edge to a project's committed graph and broadcast the update."""
        try:
            project = await store.create_edge(project_id, req)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(project)},
        )
        return project

    @application.delete("/api/projects/{project_id}/edges/{edge_id}", response_model=Project)
    async def delete_edge(project_id: str, edge_id: str) -> Project:
        """Delete an edge from a project's committed graph and broadcast the update."""
        try:
            project = await store.delete_edge(project_id, edge_id)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(project)},
        )
        return project

    @application.post(
        "/api/projects/{project_id}/edges/{edge_id}/flip",
        response_model=Project,
    )
    async def flip_edge(project_id: str, edge_id: str) -> Project:
        """Flip a unidirectional relation edge's direction and broadcast the update."""
        try:
            project = await store.flip_edge(project_id, edge_id)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(project)},
        )
        return project

    @application.patch("/api/projects/{project_id}/staging/{change_id}", response_model=Project)
    async def update_staged_change_status(
        project_id: str,
        change_id: str,
        req: SetStagedStatusRequest,
    ) -> Project:
        """Set a staged change's review status and broadcast updated staging state."""
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                set_change_status(project, change_id, req.status)
                project = store.save_unlocked(project)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        await ws_hub.broadcast(
            project_id,
            {
                "type": "staging.updated",
                "stagedChanges": [_dump_camel(c) for c in project.staged_changes],
            },
        )
        return project

    @application.post(
        "/api/projects/{project_id}/staging/{change_id}/accept",
        response_model=ApplyStagingResponse,
    )
    async def accept_staged_change(project_id: str, change_id: str) -> ApplyStagingResponse:
        """Immediately apply one staged change plus required dependencies and broadcast."""
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                updated, applied_ids, skipped_ids = apply_single_staged_change(project, change_id)
                updated = store.save_unlocked(updated)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(updated)},
        )
        return ApplyStagingResponse(
            project=updated,
            applied_ids=applied_ids,
            skipped_ids=skipped_ids,
        )

    @application.post(
        "/api/projects/{project_id}/staging/apply",
        response_model=ApplyStagingResponse,
    )
    async def apply_staging(
        project_id: str,
        req: ApplyStagingRequest | None = None,
    ) -> ApplyStagingResponse:
        """Apply eligible staged changes to committed graph state and broadcast."""
        mode = req.mode if req is not None else "all_non_rejected"
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                updated, applied_ids, skipped_ids = apply_staged_changes(project, mode=mode)
                updated = store.save_unlocked(updated)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(updated)},
        )
        return ApplyStagingResponse(
            project=updated,
            applied_ids=applied_ids,
            skipped_ids=skipped_ids,
        )

    @application.post("/api/projects/{project_id}/staging/discard", response_model=Project)
    async def discard_staging(project_id: str) -> Project:
        """Clear all pending staged changes and broadcast the clean project state."""
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                discard_staged_changes(project)
                project = store.save_unlocked(project)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(project)},
        )
        return project

    @application.post(
        "/api/projects/{project_id}/prompts/{entry_id}/revert",
        response_model=Project,
    )
    async def revert_prompt(project_id: str, entry_id: str) -> Project:
        """Revert project graph, staging, and prompt history to before the specified prompt."""
        manager = getattr(application.state, "acp_manager", None)
        if (
            manager is not None
            and hasattr(manager, "has_running_turn")
            and manager.has_running_turn(project_id)
        ):
            raise HTTPException(
                status_code=409,
                detail="Cannot revert while an agent prompt is running on this project",
            )
        try:
            project = await store.revert_to_prompt(project_id, entry_id)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        if manager is not None and hasattr(manager, "close_project_sessions"):
            await manager.close_project_sessions(project_id)
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(project)},
        )
        return project

    @application.get(
        "/internal/projects/{project_id}/graph",
        response_model=ProjectedGraphResponse,
        dependencies=[Depends(_verify_internal_token)],
    )
    async def internal_get_projected_graph(project_id: str) -> ProjectedGraphResponse:
        """Return projected graph state for MCP tool servers over loopback."""
        try:
            project = await store.get_project(project_id)
        except (ProjectNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        nodes, edges = compute_projected_graph(project)
        return ProjectedGraphResponse(
            project_id=project.id,
            name=project.name,
            repo_path=project.repo_path,
            nodes=nodes,
            edges=edges,
            staged_changes=project.staged_changes,
        )

    @application.post(
        "/internal/projects/{project_id}/stage",
        response_model=StageChangeResponse,
        dependencies=[Depends(_verify_internal_token)],
    )
    async def internal_stage_change(
        project_id: str,
        req: StageChangeRequest,
    ) -> StageChangeResponse:
        """Stage a proposed graph mutation from the MCP server and broadcast live updates."""
        effective_req = req
        if effective_req.source_node_id is None:
            manager = getattr(application.state, "acp_manager", None)
            if manager is not None and hasattr(manager, "get_active_source_node"):
                active_source = manager.get_active_source_node(project_id)
                if active_source is not None:
                    effective_req = effective_req.model_copy(
                        update={"source_node_id": active_source}
                    )
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                if effective_req.op == "create_node":
                    next_payload = dict(effective_req.payload)
                    if "parentId" in next_payload or "parent_id" in next_payload:
                        for key in ("parentId", "parent_id"):
                            raw_parent = next_payload.get(key)
                            if isinstance(raw_parent, str) and not raw_parent.strip():
                                next_payload[key] = None
                    else:
                        proj_nodes, _ = compute_projected_graph(project)
                        proj_ids = {n.id for n in proj_nodes}
                        existing_root = find_root_node(proj_nodes)
                        if (
                            effective_req.source_node_id
                            and effective_req.source_node_id in proj_ids
                        ):
                            next_payload["parentId"] = effective_req.source_node_id
                        elif existing_root is not None:
                            next_payload["parentId"] = existing_root.id
                        else:
                            next_payload["parentId"] = None
                    effective_req = effective_req.model_copy(update={"payload": next_payload})
                staged = stage_change(project, effective_req)
                if staged:
                    project = store.save_unlocked(project)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        if staged:
            await ws_hub.broadcast(
                project_id,
                {
                    "type": "staging.updated",
                    "stagedChanges": [_dump_camel(c) for c in project.staged_changes],
                },
            )
        return StageChangeResponse(staged=staged, staged_changes=project.staged_changes)

    @application.post(
        "/internal/projects/{project_id}/tool-result",
        dependencies=[Depends(_verify_internal_token)],
    )
    async def internal_record_tool_result(
        project_id: str,
        req: ReportToolResultRequest,
    ) -> dict[str, bool]:
        """Attach reported MCP tool output/error to the active ACP turn for live streaming."""
        manager = getattr(application.state, "acp_manager", None)
        if manager is None or not hasattr(manager, "record_mcp_tool_result"):
            return {"recorded": False}
        recorded = await manager.record_mcp_tool_result(
            project_id=project_id,
            scope=req.scope,
            tool_name=req.tool_name,
            arguments=req.input,
            status=req.status,
            output=req.output,
        )
        return {"recorded": recorded}

    @application.websocket("/ws/projects/{project_id}")
    async def project_websocket(websocket: WebSocket, project_id: str) -> None:
        """Stream live project, staging, and agent events over a per-project WebSocket."""
        try:
            project = await store.get_project(project_id)
        except (ProjectNotFoundError, ValueError):
            await websocket.accept()
            await websocket.close(code=4404, reason="Project not found")
            return

        await ws_hub.connect(project_id, websocket)
        try:
            await websocket.send_json(
                {"type": "project.snapshot", "project": _dump_camel(project)}
            )
            while True:
                try:
                    message = await websocket.receive_json()
                except ValueError:
                    await websocket.send_json(
                        {"type": "agent.error", "error": "Invalid JSON message"}
                    )
                    continue

                if not isinstance(message, dict):
                    await websocket.send_json(
                        {"type": "agent.error", "error": "Message payload must be a JSON object"}
                    )
                    continue

                msg_type = message.get("type")
                if msg_type == "ping":
                    await websocket.send_json({"type": "pong"})
                elif msg_type == "prompt.send":
                    acp_manager = getattr(application.state, "acp_manager", None)
                    if acp_manager is None:
                        await websocket.send_json(
                            {
                                "type": "agent.error",
                                "nodeId": message.get("nodeId"),
                                "error": "ACP manager not attached",
                            }
                        )
                    else:
                        await acp_manager.handle_prompt_send(project_id, message)
                elif msg_type == "prompt.cancel":
                    acp_manager = getattr(application.state, "acp_manager", None)
                    if acp_manager is None:
                        await websocket.send_json(
                            {
                                "type": "agent.error",
                                "nodeId": message.get("nodeId"),
                                "error": "ACP manager not attached",
                            }
                        )
                    else:
                        await acp_manager.handle_prompt_cancel(project_id, message)
                else:
                    await websocket.send_json(
                        {
                            "type": "agent.error",
                            "error": f"Unsupported message type: {msg_type!r}",
                        }
                    )
        except WebSocketDisconnect:
            pass
        finally:
            ws_hub.disconnect(project_id, websocket)

    return application


app = create_app()
