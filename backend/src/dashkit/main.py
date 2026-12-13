import inspect
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any

from fastapi import Depends, FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from dashkit.acp_manager import SessionManager
from dashkit.agent_store import AgentNotFoundError, AgentStore
from dashkit.models import (
    AcceptStagedChangesRequest,
    AgentDefinition,
    AgentListResponse,
    ApplyStagingRequest,
    ApplyStagingResponse,
    AskQuestionsRequest,
    BatchSetStagedStatusRequest,
    CreateAgentRequest,
    CreateEdgeRequest,
    CreateNodeRequest,
    CreateProjectRequest,
    DeleteAgentResponse,
    DeleteProjectResponse,
    DuplicateAgentRequest,
    HealthResponse,
    Project,
    ProjectedGraphResponse,
    ProjectListResponse,
    ReportToolResultRequest,
    ResetSessionResponse,
    SavePlanRequest,
    SaveReconciliationRequest,
    SetStagedStatusRequest,
    StageChangeRequest,
    StageChangeResponse,
    UnstageChangesRequest,
    UpdateAgentRequest,
    UpdateNodeRequest,
    UpdateProjectRequest,
)
from dashkit.staging import (
    apply_selected_staged_changes,
    apply_single_staged_change,
    apply_staged_changes,
    compute_projected_graph,
    discard_staged_changes,
    set_change_status,
    set_changes_status,
    stage_change,
    unstage_changes,
)
from dashkit.store import (
    EntityNotFoundError,
    ProjectNotFoundError,
    ProjectStore,
    append_context_note,
    find_root_node,
)
from dashkit.ws_hub import WebSocketHub

_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]


def _dump_camel(model: Any) -> dict[str, Any]:
    return model.model_dump(mode="json", by_alias=True)


def _raise_http_for_domain_error(exc: Exception) -> None:
    if isinstance(exc, (ProjectNotFoundError, EntityNotFoundError, AgentNotFoundError)):
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if isinstance(exc, ValueError):
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    raise exc


async def _shutdown_acp_manager(acp_manager: Any) -> None:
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
    store = ProjectStore(data_dir=data_dir)
    agent_store = AgentStore(data_dir=data_dir)
    ws_hub = WebSocketHub()
    token = internal_token if internal_token is not None else secrets.token_urlsafe(32)
    acp_manager = (
        SessionManager(
            store=store,
            ws_hub=ws_hub,
            internal_token=token,
            agent_store=agent_store,
            api_base_url=api_base_url,
            acp_cmd=acp_cmd,
        )
        if attach_acp
        else None
    )

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        yield
        await _shutdown_acp_manager(getattr(application.state, "acp_manager", None))
        await application.state.ws_hub.close_all()

    application = FastAPI(title="Dashkit Backend", version="0.1.0", lifespan=lifespan)
    application.state.store = store
    application.state.agent_store = agent_store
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
        return HealthResponse(status="healthy")

    @application.get("/api/agents", response_model=AgentListResponse)
    async def list_agents() -> AgentListResponse:
        agents = await agent_store.list_agents()
        return AgentListResponse(agents=agents)

    @application.get("/api/agents/{agent_id}", response_model=AgentDefinition)
    async def get_agent(agent_id: str) -> AgentDefinition:
        try:
            return await agent_store.get_agent(agent_id)
        except (AgentNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise

    @application.post("/api/agents", response_model=AgentDefinition)
    async def create_agent(req: CreateAgentRequest) -> AgentDefinition:
        try:
            return await agent_store.create_agent(req)
        except ValueError as exc:
            _raise_http_for_domain_error(exc)
            raise

    @application.put("/api/agents/{agent_id}", response_model=AgentDefinition)
    async def update_agent(agent_id: str, req: UpdateAgentRequest) -> AgentDefinition:
        try:
            updated = await agent_store.update_agent(agent_id, req)
        except (AgentNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        manager = getattr(application.state, "acp_manager", None)
        if manager is not None and hasattr(manager, "invalidate_agent_sessions"):
            await manager.invalidate_agent_sessions(agent_id)
        return updated

    @application.post("/api/agents/{agent_id}/duplicate", response_model=AgentDefinition)
    async def duplicate_agent(
        agent_id: str,
        req: DuplicateAgentRequest | None = None,
    ) -> AgentDefinition:
        try:
            return await agent_store.duplicate_agent(agent_id, req)
        except (AgentNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise

    @application.delete("/api/agents/{agent_id}", response_model=DeleteAgentResponse)
    async def delete_agent(agent_id: str) -> DeleteAgentResponse:
        try:
            await agent_store.delete_agent(agent_id)
        except (AgentNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        manager = getattr(application.state, "acp_manager", None)
        if manager is not None and hasattr(manager, "invalidate_agent_sessions"):
            await manager.invalidate_agent_sessions(agent_id)
        return DeleteAgentResponse(deleted=True, id=agent_id)

    @application.post("/api/agents/{agent_id}/reset", response_model=AgentDefinition)
    async def reset_agent(agent_id: str) -> AgentDefinition:
        try:
            restored = await agent_store.reset_agent(agent_id)
        except (AgentNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        manager = getattr(application.state, "acp_manager", None)
        if manager is not None and hasattr(manager, "invalidate_agent_sessions"):
            await manager.invalidate_agent_sessions(agent_id)
        return restored

    @application.get("/api/projects", response_model=ProjectListResponse)
    async def list_projects() -> ProjectListResponse:
        summaries = await store.list_projects()
        return ProjectListResponse(projects=summaries)

    @application.post("/api/projects", response_model=Project)
    async def create_project(req: CreateProjectRequest | None = None) -> Project:
        payload = req or CreateProjectRequest()
        return await store.create_project(name=payload.name, repo_path=payload.repo_path)

    @application.get("/api/projects/{project_id}", response_model=Project)
    async def get_project(project_id: str) -> Project:
        try:
            return await store.get_project(project_id)
        except (ProjectNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise

    @application.patch("/api/projects/{project_id}", response_model=Project)
    async def update_project(project_id: str, req: UpdateProjectRequest) -> Project:
        try:
            previous = await store.get_project(project_id)
            if "agent_id" in req.model_fields_set and req.agent_id is not None:
                cleaned_agent_id = req.agent_id.strip()
                if cleaned_agent_id:
                    await agent_store.get_agent(cleaned_agent_id)
            project = await store.update_project(project_id, req)
        except (ProjectNotFoundError, AgentNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        if project.agent_id != previous.agent_id:
            manager = getattr(application.state, "acp_manager", None)
            if manager is not None and hasattr(manager, "invalidate_project_idle_sessions"):
                await manager.invalidate_project_idle_sessions(project_id)
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(project)},
        )
        return project

    @application.post(
        "/api/projects/{project_id}/session/reset",
        response_model=ResetSessionResponse,
    )
    async def reset_project_session(project_id: str) -> ResetSessionResponse:
        manager = getattr(application.state, "acp_manager", None)
        if (
            manager is not None
            and hasattr(manager, "has_running_turn")
            and manager.has_running_turn(project_id)
        ):
            raise HTTPException(
                status_code=409,
                detail="Cannot reset session while an agent prompt is running on this project",
            )
        try:
            await store.get_project(project_id)
        except (ProjectNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        if manager is not None and hasattr(manager, "close_project_sessions"):
            await manager.close_project_sessions(project_id)
        return ResetSessionResponse(reset=True, project_id=project_id)


    @application.delete("/api/projects/{project_id}", response_model=DeleteProjectResponse)
    async def delete_project(project_id: str) -> DeleteProjectResponse:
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


    def _clear_reconciliation_if_resolved(project_id: str, updated: Project) -> None:
        if updated.reconciliation_mode and not any(
            c.status != "rejected" for c in updated.staged_changes
        ):
            for item in updated.prompt_history:
                if (
                    item.reconciliation is not None
                    and item.reconciliation.status == "pending"
                ):
                    item.reconciliation.status = "approved"
            stale_baseline = updated.reconciliation_baseline_id
            updated.reconciliation_mode = False
            updated.active_reconciliation_id = None
            updated.reconciliation_baseline_id = None
            store.unlink_reconciliation_baseline(project_id, stale_baseline)

    @application.patch("/api/projects/{project_id}/staging/status", response_model=Project)
    async def update_staged_changes_status(
        project_id: str,
        req: BatchSetStagedStatusRequest,
    ) -> Project:
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                updated_changes = set_changes_status(project, req.change_ids, req.status)
                if req.status == "rejected":
                    for target in updated_changes:
                        append_context_note(
                            project,
                            (
                                f"User rejected staged change: "
                                f"{target.summary or target.target_id}"
                            ),
                        )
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

    @application.patch("/api/projects/{project_id}/staging/{change_id}", response_model=Project)
    async def update_staged_change_status(
        project_id: str,
        change_id: str,
        req: SetStagedStatusRequest,
    ) -> Project:
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                set_change_status(project, change_id, req.status)
                if req.status == "rejected":
                    target = next(
                        (c for c in project.staged_changes if c.id == change_id),
                        None,
                    )
                    if target is not None:
                        append_context_note(
                            project,
                            (
                                f"User rejected staged change: "
                                f"{target.summary or target.target_id}"
                            ),
                        )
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
        "/api/projects/{project_id}/staging/accept",
        response_model=ApplyStagingResponse,
    )
    async def accept_staged_changes(
        project_id: str,
        req: AcceptStagedChangesRequest,
    ) -> ApplyStagingResponse:
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                updated, applied_ids, skipped_ids = apply_selected_staged_changes(
                    project, req.change_ids
                )
                _clear_reconciliation_if_resolved(project_id, updated)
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
        "/api/projects/{project_id}/staging/{change_id}/accept",
        response_model=ApplyStagingResponse,
    )
    async def accept_staged_change(project_id: str, change_id: str) -> ApplyStagingResponse:
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                updated, applied_ids, skipped_ids = apply_single_staged_change(project, change_id)
                _clear_reconciliation_if_resolved(project_id, updated)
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
        mode = req.mode if req is not None else "all_non_rejected"
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                rejected_before = [c for c in project.staged_changes if c.status == "rejected"]
                updated, applied_ids, skipped_ids = apply_staged_changes(project, mode=mode)
                for rej in rejected_before:
                    append_context_note(
                        updated,
                        f"User rejected staged change: {rej.summary or rej.target_id}",
                    )
                _clear_reconciliation_if_resolved(project_id, updated)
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
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                had_staged = len(project.staged_changes) > 0
                discard_staged_changes(project)
                if had_staged:
                    append_context_note(project, "User discarded all staged changes.")
                if project.reconciliation_mode:
                    for item in project.prompt_history:
                        if (
                            item.reconciliation is not None
                            and item.reconciliation.status == "pending"
                        ):
                            item.reconciliation.status = "reverted"
                    stale_baseline = project.reconciliation_baseline_id
                    project.reconciliation_mode = False
                    project.active_reconciliation_id = None
                    project.reconciliation_baseline_id = None
                    store.unlink_reconciliation_baseline(project_id, stale_baseline)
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


    @application.post(
        "/api/projects/{project_id}/plan/exit",
        response_model=Project,
    )
    async def exit_plan_mode(project_id: str) -> Project:
        manager = getattr(application.state, "acp_manager", None)
        if (
            manager is not None
            and hasattr(manager, "has_running_turn")
            and manager.has_running_turn(project_id)
        ):
            raise HTTPException(
                status_code=409,
                detail="Cannot exit Plan mode while an agent prompt is running on this project",
            )
        try:
            project = await store.exit_plan_mode(project_id)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        await ws_hub.broadcast(
            project_id,
            {"type": "project.updated", "project": _dump_camel(project)},
        )
        return project

    @application.post(
        "/api/projects/{project_id}/reconciliation/{reconciliation_id}/apply",
        response_model=ApplyStagingResponse,
    )
    async def apply_reconciliation(
        project_id: str,
        reconciliation_id: str,
    ) -> ApplyStagingResponse:
        manager = getattr(application.state, "acp_manager", None)
        if (
            manager is not None
            and hasattr(manager, "has_running_turn")
            and manager.has_running_turn(project_id)
        ):
            raise HTTPException(
                status_code=409,
                detail="Cannot reconcile while an agent prompt is running on this project",
            )
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                target_doc = next(
                    (
                        item.reconciliation
                        for item in project.prompt_history
                        if item.reconciliation is not None
                        and item.reconciliation.id == reconciliation_id
                    ),
                    None,
                )
                if target_doc is None:
                    raise EntityNotFoundError(f"Reconciliation '{reconciliation_id}' not found")
                if (
                    not project.reconciliation_mode
                    or project.active_reconciliation_id != reconciliation_id
                    or target_doc.status != "pending"
                ):
                    raise ValueError(f"Reconciliation '{reconciliation_id}' is not active")

                rejected_before = [c for c in project.staged_changes if c.status == "rejected"]
                updated, applied_ids, skipped_ids = apply_staged_changes(
                    project, mode="all_non_rejected"
                )
                for rej in rejected_before:
                    append_context_note(
                        updated,
                        f"User rejected staged change: {rej.summary or rej.target_id}",
                    )
                for item in updated.prompt_history:
                    if item.reconciliation is not None and item.reconciliation.status == "pending":
                        item.reconciliation.status = "approved"
                baseline_id = updated.reconciliation_baseline_id
                updated.reconciliation_mode = False
                updated.active_reconciliation_id = None
                updated.reconciliation_baseline_id = None
                updated = store.save_unlocked(updated)
                store.unlink_reconciliation_baseline(project_id, baseline_id)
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
        "/api/projects/{project_id}/reconciliation/{reconciliation_id}/revert",
        response_model=Project,
    )
    async def revert_reconciliation(
        project_id: str,
        reconciliation_id: str,
    ) -> Project:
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
            project = await store.revert_reconciliation(project_id, reconciliation_id)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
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
                if project.plan_mode:
                    raise HTTPException(
                        status_code=409,
                        detail="Cannot stage graph changes while project is in Plan mode",
                    )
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
        "/internal/projects/{project_id}/unstage",
        dependencies=[Depends(_verify_internal_token)],
    )
    async def internal_unstage_changes(
        project_id: str,
        req: UnstageChangesRequest,
    ) -> dict[str, Any]:
        try:
            async with store.get_lock(project_id):
                project = store.load_unlocked(project_id)
                removed_ids = unstage_changes(project, req.change_ids)
                if removed_ids:
                    project = store.save_unlocked(project)
        except (ProjectNotFoundError, EntityNotFoundError, ValueError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        if removed_ids:
            await ws_hub.broadcast(
                project_id,
                {
                    "type": "staging.updated",
                    "stagedChanges": [_dump_camel(c) for c in project.staged_changes],
                },
            )
        return {
            "removedIds": removed_ids,
            "stagedChanges": [_dump_camel(c) for c in project.staged_changes],
        }

    @application.post(
        "/internal/projects/{project_id}/plan/questions",
        dependencies=[Depends(_verify_internal_token)],
    )
    async def internal_record_plan_questions(
        project_id: str,
        req: AskQuestionsRequest,
    ) -> dict[str, Any]:
        manager = getattr(application.state, "acp_manager", None)
        if manager is None or not hasattr(manager, "record_questions"):
            raise HTTPException(status_code=503, detail="ACP manager not available")
        try:
            items = await manager.record_questions(project_id, req.scope, req.questions)
        except (ProjectNotFoundError, EntityNotFoundError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        return {"questions": [_dump_camel(item) for item in items]}

    @application.post(
        "/internal/projects/{project_id}/plan",
        dependencies=[Depends(_verify_internal_token)],
    )
    async def internal_save_plan(
        project_id: str,
        req: SavePlanRequest,
    ) -> dict[str, Any]:
        manager = getattr(application.state, "acp_manager", None)
        if manager is None or not hasattr(manager, "record_plan_saved"):
            raise HTTPException(status_code=503, detail="ACP manager not available")
        try:
            plan = await manager.record_plan_saved(
                project_id,
                req.scope,
                req.title,
                req.markdown,
            )
        except (ProjectNotFoundError, EntityNotFoundError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        return {"plan": _dump_camel(plan)}

    @application.post(
        "/internal/projects/{project_id}/reconciliation",
        dependencies=[Depends(_verify_internal_token)],
    )
    async def internal_save_reconciliation(
        project_id: str,
        req: SaveReconciliationRequest,
    ) -> dict[str, Any]:
        manager = getattr(application.state, "acp_manager", None)
        if manager is None or not hasattr(manager, "record_reconciliation_saved"):
            raise HTTPException(status_code=503, detail="ACP manager not available")
        try:
            doc = await manager.record_reconciliation_saved(
                project_id,
                req.scope,
                req.title,
                req.markdown,
                summary=req.summary,
            )
        except (ProjectNotFoundError, EntityNotFoundError) as exc:
            _raise_http_for_domain_error(exc)
            raise
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        return {"reconciliation": _dump_camel(doc)}

    @application.post(
        "/internal/projects/{project_id}/tool-result",
        dependencies=[Depends(_verify_internal_token)],
    )
    async def internal_record_tool_result(
        project_id: str,
        req: ReportToolResultRequest,
    ) -> dict[str, bool]:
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
                elif msg_type == "plan.proceed":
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
                        await acp_manager.handle_plan_proceed(project_id, message)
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
