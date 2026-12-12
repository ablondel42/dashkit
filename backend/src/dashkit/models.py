"""Pydantic v2 domain models and API request/response schemas for Dashkit."""

from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel

NodeKind = Literal["system", "component"]
ContainerType = Literal["frontend", "service", "database", "queue", "external"]
EdgeKind = Literal["hierarchy", "relation"]
CreatedBy = Literal["user", "agent"]
StagedOp = Literal["create_node", "update_node", "delete_node", "create_edge", "delete_edge"]
StagedStatus = Literal["pending", "accepted", "rejected"]
ToolCallStatus = Literal["running", "completed", "denied", "error"]
PromptStatus = Literal["running", "completed", "error", "cancelled"]
TurnMode = Literal["execute", "plan", "grill", "reconcile"]
PlanStatus = Literal["draft", "approved", "superseded", "cancelled"]
ReconciliationStatus = Literal["pending", "approved", "reverted", "superseded"]
ApplyMode = Literal["all_non_rejected", "accepted_only"]


def utc_now_iso() -> str:
    """Return the current UTC timestamp as an ISO-8601 string."""
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


class CamelModel(BaseModel):
    """Base Pydantic model configured for camelCase JSON serialization."""

    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
    )


class GraphNode(CamelModel):
    """Node in a project's architecture graph."""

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
        """Map persisted legacy 'webapp' container type values to 'frontend'."""
        return "frontend" if value == "webapp" else value


class GraphEdge(CamelModel):
    """Directed hierarchy or relation edge between two graph nodes."""

    id: str
    source: str
    target: str
    label: str = ""
    kind: EdgeKind = "relation"


class StagedChange(CamelModel):
    """Proposed graph mutation awaiting user review before being committed."""

    id: str
    op: StagedOp
    status: StagedStatus = "pending"
    target_id: str
    summary: str = ""
    payload: dict[str, Any] = Field(default_factory=dict)
    before: dict[str, Any] | None = None
    source_node_id: str | None = None
    created_at: str = Field(default_factory=utc_now_iso)

    @field_validator("payload", "before", mode="before")
    @classmethod
    def _migrate_legacy_payload_container_type(cls, value: Any) -> Any:
        """Normalize legacy 'webapp' containerType entries inside persisted staged dicts."""
        if not isinstance(value, dict):
            return value
        migrated: dict[str, Any] | None = None
        for key in ("containerType", "container_type"):
            if value.get(key) == "webapp":
                if migrated is None:
                    migrated = dict(value)
                migrated[key] = "frontend"
        return migrated if migrated is not None else value


class ToolCallRecord(CamelModel):
    """Record of a single tool invocation within an agent prompt turn."""

    id: str
    name: str
    status: ToolCallStatus
    input: dict[str, Any] | None = None
    output: str | None = None


class SessionContextUsage(CamelModel):
    """Context-window token usage snapshot reported by an ACP session."""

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


class QuestionItem(CamelModel):
    """Structured multiple-choice clarifying question rendered in chat."""

    id: str
    question: str
    options: list[str] = Field(default_factory=list)
    is_multi_select: bool = False


class QuestionAnswer(CamelModel):
    """User-submitted selection or custom text answering a clarifying question."""

    question_id: str
    selected_options: list[str] = Field(default_factory=list)
    custom_text: str | None = None


class PlanDocument(CamelModel):
    """Persisted Markdown architecture plan generated during Plan mode."""

    id: str
    title: str
    markdown: str
    version: int = 1
    status: PlanStatus = "draft"
    created_at: str = Field(default_factory=utc_now_iso)


class ReconciliationDocument(CamelModel):
    """Persisted Markdown reconciliation diff summary generated during Reconcile mode."""

    id: str
    title: str
    summary: str = ""
    markdown: str
    version: int = 1
    status: ReconciliationStatus = "pending"
    staged_change_count: int = 0
    created_at: str = Field(default_factory=utc_now_iso)


class PromptEntry(CamelModel):
    """History entry capturing a user prompt and streamed agent turn outcome."""

    id: str
    node_id: str | None = None
    session_scope: str
    prompt: str
    response: str = ""
    thoughts: str = ""
    tool_calls: list[ToolCallRecord] = Field(default_factory=list)
    status: PromptStatus = "running"
    error: str | None = None
    can_revert: bool = False
    context_usage: SessionContextUsage | None = None
    mode: TurnMode = "execute"
    commands: list[str] = Field(default_factory=list)
    questions: list[QuestionItem] = Field(default_factory=list)
    question_answers: list[QuestionAnswer] = Field(default_factory=list)
    answered_by_entry_id: str | None = None
    plan: PlanDocument | None = None
    reconciliation: ReconciliationDocument | None = None
    created_at: str = Field(default_factory=utc_now_iso)


class PromptCheckpoint(CamelModel):
    """Pre-prompt snapshot of committed graph, staging, plan, and reconciliation state."""

    project_name: str
    nodes: list[GraphNode] = Field(default_factory=list)
    edges: list[GraphEdge] = Field(default_factory=list)
    staged_changes: list[StagedChange] = Field(default_factory=list)
    plan_mode: bool = False
    active_plan_id: str | None = None
    grill_active: bool = False
    reconciliation_mode: bool = False
    active_reconciliation_id: str | None = None
    reconciliation_baseline_id: str | None = None
    pending_context_notes: list[str] = Field(default_factory=list)


class ProjectSummary(CamelModel):
    """Lightweight project metadata returned in project list responses."""

    id: str
    name: str
    repo_path: str | None = None
    node_count: int = 0
    staged_count: int = 0
    created_at: str
    updated_at: str


class Project(CamelModel):
    """Complete Dashkit project state including graph, staging, and prompt history."""

    id: str
    name: str
    repo_path: str | None = None
    nodes: list[GraphNode] = Field(default_factory=list)
    edges: list[GraphEdge] = Field(default_factory=list)
    staged_changes: list[StagedChange] = Field(default_factory=list)
    prompt_history: list[PromptEntry] = Field(default_factory=list)
    plan_mode: bool = False
    active_plan_id: str | None = None
    grill_active: bool = False
    reconciliation_mode: bool = False
    active_reconciliation_id: str | None = None
    reconciliation_baseline_id: str | None = None
    pending_context_notes: list[str] = Field(default_factory=list)
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)

    def to_summary(self) -> ProjectSummary:
        """Build a lightweight summary view of this project."""
        return ProjectSummary(
            id=self.id,
            name=self.name,
            repo_path=self.repo_path,
            node_count=len(self.nodes),
            staged_count=len(self.staged_changes),
            created_at=self.created_at,
            updated_at=self.updated_at,
        )


class CreateProjectRequest(CamelModel):
    """Request payload for creating a new project."""

    name: str | None = None
    repo_path: str | None = None


class UpdateProjectRequest(CamelModel):
    """Request payload for updating project-level metadata."""

    name: str | None = None
    repo_path: str | None = None


class CreateNodeRequest(CamelModel):
    """Request payload for adding a committed node directly to a project."""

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
    """Request payload for patching fields of an existing graph node."""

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
    """Request payload for adding a committed edge directly to a project."""

    id: str | None = None
    source: str
    target: str
    label: str = ""
    kind: EdgeKind = "relation"


class SetStagedStatusRequest(CamelModel):
    """Request payload for marking a staged change pending, accepted, or rejected."""

    status: StagedStatus


class ApplyStagingRequest(CamelModel):
    """Request payload for applying staged changes to the committed graph."""

    mode: ApplyMode = "all_non_rejected"


class StageChangeRequest(CamelModel):
    """Internal request payload for appending a proposed graph mutation to staging."""

    op: StagedOp
    target_id: str | None = None
    summary: str = ""
    payload: dict[str, Any] = Field(default_factory=dict)
    source_node_id: str | None = None


class ReportToolResultRequest(CamelModel):
    """Internal request payload reporting an MCP tool call's output or error."""

    scope: str | None = None
    tool_name: str
    input: dict[str, Any] | None = None
    status: ToolCallStatus
    output: str | None = None


class AskQuestionPayload(CamelModel):
    """Single clarifying question payload submitted from MCP ask_question."""

    question: str
    options: list[str]
    is_multi_select: bool = False


class AskQuestionsRequest(CamelModel):
    """Internal request payload attaching clarifying questions to the active turn."""

    scope: str | None = None
    questions: list[AskQuestionPayload]


class SavePlanRequest(CamelModel):
    """Internal request payload attaching a Markdown architecture plan to the active turn."""

    scope: str | None = None
    title: str
    markdown: str


class SaveReconciliationRequest(CamelModel):
    """Internal request payload attaching a reconciliation summary to the active turn."""

    scope: str | None = None
    title: str
    summary: str = ""
    markdown: str


class UnstageChangesRequest(CamelModel):
    """Internal request payload removing previously staged preview changes."""

    change_ids: list[str]


class HealthResponse(CamelModel):
    """Response payload for the backend health-check endpoint."""

    status: str = "healthy"


class ProjectListResponse(CamelModel):
    """Response payload wrapping project summaries."""

    projects: list[ProjectSummary]


class DeleteProjectResponse(CamelModel):
    """Response payload confirming project deletion."""

    deleted: bool = True
    id: str


class ApplyStagingResponse(CamelModel):
    """Response payload summarizing which staged changes were applied or skipped."""

    project: Project
    applied_ids: list[str]
    skipped_ids: list[str]


class ProjectedGraphResponse(CamelModel):
    """Internal response exposing committed + non-rejected staged graph state."""

    project_id: str
    name: str
    repo_path: str | None = None
    nodes: list[GraphNode]
    edges: list[GraphEdge]
    staged_changes: list[StagedChange]


class StageChangeResponse(CamelModel):
    """Internal response returning newly staged entries and the full staging queue."""

    staged: list[StagedChange]
    staged_changes: list[StagedChange]
