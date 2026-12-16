from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel

NodeKind = Literal["system", "component"]
ContainerType = Literal["frontend", "service", "database", "queue", "external"]
EdgeKind = Literal["hierarchy", "connection"]
CreatedBy = Literal["user", "agent"]
ChangeOp = Literal["create_node", "update_node", "delete_node", "create_edge", "delete_edge"]
ChangeStatus = Literal["pending", "accepted", "rejected"]
ToolCallStatus = Literal["running", "completed", "denied", "error"]
MessageStatus = Literal["running", "completed", "error", "cancelled"]
ChatMode = Literal["execute", "plan", "grill", "reconcile"]
PlanStatus = Literal["draft", "approved", "superseded", "cancelled"]
ReconciliationStatus = Literal["pending", "approved", "reverted", "superseded"]
ApplyMode = Literal["all_non_rejected", "accepted_only"]


def utc_now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


class CamelModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
    )


class GraphNode(CamelModel):
    id: str
    kind: NodeKind
    container_type: ContainerType | None = None
    name: str
    description: str = ""
    tags: list[str] = Field(default_factory=list)
    prompt: str = ""
    parent_id: str | None = None
    isolated_session: bool = False
    collapsed: bool = False
    created_by: CreatedBy = "user"
    created_at: str | None = None

    @field_validator("container_type", mode="before")
    @classmethod
    def _migrate_legacy_container_type(cls, value: Any) -> Any:
        return "frontend" if value == "webapp" else value


class GraphEdge(CamelModel):
    id: str
    source: str
    target: str
    label: str = ""
    kind: EdgeKind = "connection"

    @field_validator("kind", mode="before")
    @classmethod
    def _migrate_legacy_edge_kind(cls, value: Any) -> Any:
        return "connection" if value == "relation" else value


class PendingChange(CamelModel):
    id: str
    op: ChangeOp
    status: ChangeStatus = "pending"
    target_id: str
    summary: str = ""
    payload: dict[str, Any] = Field(default_factory=dict)
    before: dict[str, Any] | None = None
    source_node_id: str | None = None
    created_at: str = Field(default_factory=utc_now_iso)

    @field_validator("payload", "before", mode="before")
    @classmethod
    def _migrate_legacy_payload(cls, value: Any) -> Any:
        if not isinstance(value, dict):
            return value
        migrated: dict[str, Any] | None = None
        for key in ("containerType", "container_type"):
            if value.get(key) == "webapp":
                if migrated is None:
                    migrated = dict(value)
                migrated[key] = "frontend"
        if value.get("kind") == "relation":
            if migrated is None:
                migrated = dict(value)
            migrated["kind"] = "connection"
        return migrated if migrated is not None else value


class ToolCall(CamelModel):
    id: str
    name: str
    status: ToolCallStatus
    input: dict[str, Any] | None = None
    output: str | None = None


class ContextUsage(CamelModel):
    used: int
    size: int
    percent: float
    cost_amount: float | None = None
    cost_currency: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None
    thought_tokens: int | None = None
    cached_read_tokens: int | None = None
    cached_write_tokens: int | None = None
    total_tokens: int | None = None


class Question(CamelModel):
    id: str
    question: str
    options: list[str] = Field(default_factory=list)
    is_multi_select: bool = False


class QuestionAnswer(CamelModel):
    question_id: str
    selected_options: list[str] = Field(default_factory=list)
    custom_text: str | None = None


class Plan(CamelModel):
    id: str
    title: str
    markdown: str
    version: int = 1
    status: PlanStatus = "draft"
    created_at: str = Field(default_factory=utc_now_iso)


class Reconciliation(CamelModel):
    id: str
    title: str
    summary: str = ""
    markdown: str
    version: int = 1
    status: ReconciliationStatus = "pending"
    pending_change_count: int = 0
    created_at: str = Field(default_factory=utc_now_iso)

    @model_validator(mode="before")
    @classmethod
    def _migrate_legacy_fields(cls, value: Any) -> Any:
        if not isinstance(value, dict):
            return value
        if "pending_change_count" in value or "pendingChangeCount" in value:
            return value
        if "staged_change_count" in value or "stagedChangeCount" in value:
            migrated = dict(value)
            legacy_count = migrated.pop(
                "staged_change_count",
                migrated.pop("stagedChangeCount", 0),
            )
            migrated.pop("stagedChangeCount", None)
            migrated["pending_change_count"] = legacy_count
            return migrated
        return value


class ChatMessage(CamelModel):
    id: str
    node_id: str | None = None
    session_scope: str
    prompt: str
    response: str = ""
    thoughts: str = ""
    tool_calls: list[ToolCall] = Field(default_factory=list)
    status: MessageStatus = "running"
    error: str | None = None
    can_revert: bool = False
    context_usage: ContextUsage | None = None
    mode: ChatMode = "execute"
    commands: list[str] = Field(default_factory=list)
    questions: list[Question] = Field(default_factory=list)
    question_answers: list[QuestionAnswer] = Field(default_factory=list)
    answered_by_entry_id: str | None = None
    plan: Plan | None = None
    reconciliation: Reconciliation | None = None
    agent_id: str | None = None
    agent_name: str | None = None
    created_at: str = Field(default_factory=utc_now_iso)


class MessageCheckpoint(CamelModel):
    project_name: str
    nodes: list[GraphNode] = Field(default_factory=list)
    edges: list[GraphEdge] = Field(default_factory=list)
    pending_changes: list[PendingChange] = Field(default_factory=list)
    plan_mode: bool = False
    active_plan_id: str | None = None
    grill_active: bool = False
    reconciliation_mode: bool = False
    active_reconciliation_id: str | None = None
    reconciliation_baseline_id: str | None = None
    pending_context_notes: list[str] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def _migrate_legacy_fields(cls, value: Any) -> Any:
        if not isinstance(value, dict):
            return value
        if "pending_changes" in value or "pendingChanges" in value:
            return value
        if "staged_changes" in value or "stagedChanges" in value:
            migrated = dict(value)
            legacy_changes = migrated.pop(
                "staged_changes",
                migrated.pop("stagedChanges", []),
            )
            migrated.pop("stagedChanges", None)
            migrated["pending_changes"] = legacy_changes
            return migrated
        return value


class ProjectSummary(CamelModel):
    id: str
    name: str
    repo_path: str | None = None
    node_count: int = 0
    pending_change_count: int = 0
    created_at: str
    updated_at: str

    @model_validator(mode="before")
    @classmethod
    def _migrate_legacy_fields(cls, value: Any) -> Any:
        if not isinstance(value, dict):
            return value
        if "pending_change_count" in value or "pendingChangeCount" in value:
            return value
        if "staged_count" in value or "stagedCount" in value:
            migrated = dict(value)
            legacy_count = migrated.pop("staged_count", migrated.pop("stagedCount", 0))
            migrated.pop("stagedCount", None)
            migrated["pending_change_count"] = legacy_count
            return migrated
        return value


class Project(CamelModel):
    id: str
    name: str
    repo_path: str | None = None
    agent_id: str | None = None
    nodes: list[GraphNode] = Field(default_factory=list)
    edges: list[GraphEdge] = Field(default_factory=list)
    pending_changes: list[PendingChange] = Field(default_factory=list)
    messages: list[ChatMessage] = Field(default_factory=list)
    plan_mode: bool = False
    active_plan_id: str | None = None
    grill_active: bool = False
    reconciliation_mode: bool = False
    active_reconciliation_id: str | None = None
    reconciliation_baseline_id: str | None = None
    pending_context_notes: list[str] = Field(default_factory=list)
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)

    @model_validator(mode="before")
    @classmethod
    def _migrate_legacy_fields(cls, value: Any) -> Any:
        if not isinstance(value, dict):
            return value
        migrated: dict[str, Any] | None = None
        if (
            "pending_changes" not in value
            and "pendingChanges" not in value
            and ("staged_changes" in value or "stagedChanges" in value)
        ):
            migrated = dict(value)
            legacy_changes = migrated.pop(
                "staged_changes",
                migrated.pop("stagedChanges", []),
            )
            migrated.pop("stagedChanges", None)
            migrated["pending_changes"] = legacy_changes
        if (
            "messages" not in value
            and ("prompt_history" in value or "promptHistory" in value)
        ):
            if migrated is None:
                migrated = dict(value)
            legacy_messages = migrated.pop(
                "prompt_history",
                migrated.pop("promptHistory", []),
            )
            migrated.pop("promptHistory", None)
            migrated["messages"] = legacy_messages
        return migrated if migrated is not None else value

    def to_summary(self) -> ProjectSummary:
        return ProjectSummary(
            id=self.id,
            name=self.name,
            repo_path=self.repo_path,
            node_count=len(self.nodes),
            pending_change_count=len(self.pending_changes),
            created_at=self.created_at,
            updated_at=self.updated_at,
        )


class CreateProjectRequest(CamelModel):
    name: str | None = None
    repo_path: str | None = None


class UpdateProjectRequest(CamelModel):
    name: str | None = None
    repo_path: str | None = None
    agent_id: str | None = None


class CreateNodeRequest(CamelModel):
    id: str | None = None
    kind: NodeKind = "component"
    container_type: ContainerType | None = None
    name: str
    description: str = ""
    tags: list[str] = Field(default_factory=list)
    prompt: str = ""
    parent_id: str | None = None
    isolated_session: bool = False
    collapsed: bool = False
    created_by: CreatedBy = "user"
    created_at: str | None = None


class UpdateNodeRequest(CamelModel):
    kind: NodeKind | None = None
    container_type: ContainerType | None = None
    name: str | None = None
    description: str | None = None
    tags: list[str] | None = None
    prompt: str | None = None
    parent_id: str | None = None
    isolated_session: bool | None = None
    collapsed: bool | None = None


class CreateEdgeRequest(CamelModel):
    id: str | None = None
    source: str
    target: str
    label: str = ""
    kind: EdgeKind = "connection"

    @field_validator("kind", mode="before")
    @classmethod
    def _migrate_legacy_edge_kind(cls, value: Any) -> Any:
        return "connection" if value == "relation" else value


class SetChangeStatusRequest(CamelModel):
    status: ChangeStatus


class ApplyChangesRequest(CamelModel):
    mode: ApplyMode = "all_non_rejected"


class AcceptChangesRequest(CamelModel):
    change_ids: list[str]


class BatchSetChangeStatusRequest(CamelModel):
    change_ids: list[str]
    status: ChangeStatus


class CreateChangeRequest(CamelModel):
    op: ChangeOp
    target_id: str | None = None
    summary: str = ""
    payload: dict[str, Any] = Field(default_factory=dict)
    source_node_id: str | None = None


class ReportToolResultRequest(CamelModel):
    scope: str | None = None
    tool_name: str
    input: dict[str, Any] | None = None
    status: ToolCallStatus
    output: str | None = None


class AskQuestionPayload(CamelModel):
    question: str
    options: list[str]
    is_multi_select: bool = False


class AskQuestionsRequest(CamelModel):
    scope: str | None = None
    questions: list[AskQuestionPayload]


class SavePlanRequest(CamelModel):
    scope: str | None = None
    title: str
    markdown: str


class SaveReconciliationRequest(CamelModel):
    scope: str | None = None
    title: str
    summary: str = ""
    markdown: str


class DiscardChangesRequest(CamelModel):
    change_ids: list[str]


class HealthResponse(CamelModel):
    status: str = "healthy"


class ProjectListResponse(CamelModel):
    projects: list[ProjectSummary]


class DeleteProjectResponse(CamelModel):
    deleted: bool = True
    id: str


class ApplyChangesResponse(CamelModel):
    project: Project
    applied_ids: list[str]
    skipped_ids: list[str]


class ProjectedGraphResponse(CamelModel):
    project_id: str
    name: str
    repo_path: str | None = None
    nodes: list[GraphNode]
    edges: list[GraphEdge]
    pending_changes: list[PendingChange]


class CreateChangeResponse(CamelModel):
    created: list[PendingChange]
    pending_changes: list[PendingChange]


class AgentSkill(CamelModel):
    id: str
    name: str
    description: str = ""
    enabled: bool = True
    content: str = ""


class AgentModes(CamelModel):
    execute: str = ""
    plan: str = ""
    grill: str = ""
    reconcile: str = ""


class Agent(CamelModel):
    id: str
    name: str
    description: str = ""
    is_built_in: bool = False
    system_prompt: str = ""
    modes: AgentModes = Field(default_factory=AgentModes)
    skills: list[AgentSkill] = Field(default_factory=list)
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)


class AgentListResponse(CamelModel):
    agents: list[Agent]


class CreateAgentRequest(CamelModel):
    name: str
    description: str = ""
    system_prompt: str = ""
    modes: AgentModes | None = None
    skills: list[AgentSkill] = Field(default_factory=list)


class UpdateAgentRequest(CamelModel):
    name: str
    description: str = ""
    system_prompt: str = ""
    modes: AgentModes = Field(default_factory=AgentModes)
    skills: list[AgentSkill] = Field(default_factory=list)


class DuplicateAgentRequest(CamelModel):
    name: str | None = None


class DeleteAgentResponse(CamelModel):
    deleted: bool = True
    id: str


class ResetSessionResponse(CamelModel):
    reset: bool = True
    project_id: str
