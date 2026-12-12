/** Core domain, canvas, REST, and WebSocket types for the Dashkit cockpit. */

export type NodeKind = "system" | "component";
export type ContainerType =
  | "frontend"
  | "service"
  | "database"
  | "queue"
  | "external";
export type DiagramViewId = "architecture" | "graph";
type NodeAuthor = "user" | "agent";
type EdgeKind = "hierarchy" | "relation";
export type StagedOp =
  | "create_node"
  | "update_node"
  | "delete_node"
  | "create_edge"
  | "delete_edge";
export type StagedStatus = "pending" | "accepted" | "rejected";
export type ToolCallStatus = "running" | "completed" | "denied" | "error";
export type PromptStatus = "running" | "completed" | "error" | "cancelled";
export type TurnMode = "execute" | "plan" | "grill" | "reconcile";
export type PlanStatus = "draft" | "approved" | "superseded" | "cancelled";
export type ReconciliationStatus =
  | "pending"
  | "approved"
  | "reverted"
  | "superseded";
export type LayoutDirection = "DOWN" | "RIGHT";
export type EdgeFilterMode = "all" | "hierarchy" | "relation";
export type GhostDiffKind = "proposed" | "modified" | "deleted";
export type WsConnectionStatus = "connecting" | "connected" | "disconnected";
export type CockpitTab = "inspector" | "connections" | "review";

export interface GraphNode {
  id: string;
  kind: NodeKind;
  containerType?: ContainerType | null;
  name: string;
  description: string;
  tags: string[];
  prompt: string;
  parentId: string | null;
  isolatedSession: boolean;
  collapsed: boolean;
  createdBy: NodeAuthor;
  createdAt?: string | null;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  kind: EdgeKind;
}

export interface StagedChange {
  id: string;
  op: StagedOp;
  status: StagedStatus;
  targetId: string;
  summary: string;
  payload: Record<string, unknown>;
  before: Record<string, unknown> | null;
  sourceNodeId: string | null;
  createdAt: string;
}

export interface ToolCallRecord {
  id: string;
  name: string;
  status: ToolCallStatus;
  input: Record<string, unknown> | null;
  output: string | null;
}

export interface SessionContextUsage {
  used: number;
  size: number;
  percent: number;
  costAmount?: number | null;
  costCurrency?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  thoughtTokens?: number | null;
  cachedReadTokens?: number | null;
  cachedWriteTokens?: number | null;
  totalTokens?: number | null;
}

export interface QuestionItem {
  id: string;
  question: string;
  options: string[];
  isMultiSelect: boolean;
}

export interface QuestionAnswer {
  questionId: string;
  selectedOptions: string[];
  customText?: string | null;
}

export interface PlanDocument {
  id: string;
  title: string;
  markdown: string;
  version: number;
  status: PlanStatus;
  createdAt: string;
}

export interface ReconciliationDocument {
  id: string;
  title: string;
  summary: string;
  markdown: string;
  version: number;
  status: ReconciliationStatus;
  stagedChangeCount?: number;
  createdAt: string;
}

export interface PromptEntry {
  id: string;
  nodeId: string | null;
  sessionScope: string;
  prompt: string;
  response: string;
  thoughts: string;
  toolCalls: ToolCallRecord[];
  status: PromptStatus;
  error: string | null;
  canRevert?: boolean;
  contextUsage?: SessionContextUsage | null;
  mode?: TurnMode;
  commands?: string[];
  questions?: QuestionItem[];
  questionAnswers?: QuestionAnswer[];
  answeredByEntryId?: string | null;
  plan?: PlanDocument | null;
  reconciliation?: ReconciliationDocument | null;
  createdAt: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  repoPath: string | null;
  nodeCount: number;
  stagedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  name: string;
  repoPath: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  stagedChanges: StagedChange[];
  promptHistory: PromptEntry[];
  planMode?: boolean;
  activePlanId?: string | null;
  grillActive?: boolean;
  reconciliationMode?: boolean;
  activeReconciliationId?: string | null;
  reconciliationBaselineId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EdgeRoutePoint {
  x: number;
  y: number;
}

export interface EdgeRouteData {
  points: EdgeRoutePoint[];
  sourceOrigin: EdgeRoutePoint;
  targetOrigin: EdgeRoutePoint;
}

export interface CockpitNodeData extends Record<string, unknown> {
  node: GraphNode;
  diagramView?: DiagramViewId;
  directChildCount?: number;
  internalChildCount?: number;
  isFocusedSubtreeRoot?: boolean;
  isAncestor?: boolean;
  parentFocusId?: string | null;
  parentFocusName?: string;
  hiddenDescendantCount: number;
  hasChildren?: boolean;
  isRunning: boolean;
  ghostState: GhostDiffKind | null;
  stagedChangeId?: string | null;
  layoutDirection: LayoutDirection;
  highlighted?: boolean;
  selectionHighlighted?: boolean;
  isFocusTarget?: boolean;
  entranceKey?: string;
  entranceReady?: boolean;
  suppressEntrance?: boolean;
  entranceDelayMs?: number;
  entranceDurationMs?: number;
  entranceOffset?: EdgeRoutePoint;
}

export interface MiniSatelliteNodeData extends Record<string, unknown> {
  parentId: string;
  nodeId?: string;
  overflowNodeIds?: string[];
  label: string;
  ghostState: GhostDiffKind | null;
  overflowCount?: number;
  hasChildren?: boolean;
  highlighted?: boolean;
  subtleHighlighted?: boolean;
  selectionHighlighted?: boolean;
  subtleSelectionHighlighted?: boolean;
  isSelectionTarget?: boolean;
  entranceKey?: string;
  entranceReady?: boolean;
  suppressEntrance?: boolean;
  entranceDelayMs?: number;
  entranceDurationMs?: number;
  entranceOffset?: EdgeRoutePoint;
}

export interface CockpitEdgeData extends Record<string, unknown> {
  edge: GraphEdge;
  ghostState: GhostDiffKind | null;
  route?: EdgeRouteData | null;
  edgeStyle?: "orthogonal" | "bezier" | "arc";
  isSatellite?: boolean;
  highlighted?: boolean;
  subtleHighlighted?: boolean;
  selectionHighlighted?: boolean;
  subtleSelectionHighlighted?: boolean;
  entranceKey?: string;
  entranceReady?: boolean;
  suppressEntrance?: boolean;
  entranceDelayMs?: number;
  entranceDurationMs?: number;
}

/* REST Request / Response Payloads */

export interface CreateProjectInput {
  name?: string;
  repoPath?: string | null;
}

export interface DeleteProjectResponse {
  deleted: boolean;
  id: string;
}

export interface UpdateNodeInput {
  kind?: NodeKind;
  containerType?: ContainerType | null;
  name?: string;
  description?: string;
  tags?: string[];
  prompt?: string;
  parentId?: string | null;
  isolatedSession?: boolean;
  collapsed?: boolean;
}

export interface ApplyStagedResponse {
  project: Project;
  appliedIds: string[];
  skippedIds: string[];
}

/* WebSocket Protocol: Server -> Client */

export interface WsProjectSnapshotEvent {
  type: "project.snapshot";
  project: Project;
}

export interface WsProjectUpdatedEvent {
  type: "project.updated";
  project: Project;
}

export interface WsStagingUpdatedEvent {
  type: "staging.updated";
  stagedChanges: StagedChange[];
}

export interface WsAgentTurnStartedEvent {
  type: "agent.turn_started";
  nodeId: string | null;
  entryId: string;
  sessionScope?: string;
  prompt?: string;
  entry?: PromptEntry;
  createdAt?: string;
  planMode?: boolean;
  activePlanId?: string | null;
  grillActive?: boolean;
  reconciliationMode?: boolean;
  activeReconciliationId?: string | null;
}

export interface WsAgentChunkEvent {
  type: "agent.chunk";
  nodeId: string | null;
  entryId: string;
  text: string;
}

export interface WsAgentThoughtEvent {
  type: "agent.thought";
  nodeId: string | null;
  entryId: string;
  text: string;
}

export interface WsAgentToolCallEvent {
  type: "agent.tool_call";
  nodeId: string | null;
  entryId: string;
  toolCall: ToolCallRecord;
}

export interface WsAgentQuestionsEvent {
  type: "agent.questions";
  nodeId: string | null;
  entryId: string;
  questions: QuestionItem[];
}

export interface WsAgentPlanEvent {
  type: "agent.plan";
  nodeId: string | null;
  entryId: string;
  plan: PlanDocument;
  activePlanId: string;
}

export interface WsAgentReconciliationEvent {
  type: "agent.reconciliation";
  nodeId: string | null;
  entryId: string;
  reconciliation: ReconciliationDocument;
  activeReconciliationId: string;
}

export interface WsAgentUsageEvent {
  type: "agent.usage";
  nodeId: string | null;
  entryId: string;
  usage: SessionContextUsage;
}

export interface WsAgentTurnFinishedEvent {
  type: "agent.turn_finished";
  nodeId: string | null;
  entryId: string;
  status: Exclude<PromptStatus, "running">;
  error?: string | null;
  entry?: PromptEntry;
  planMode?: boolean;
  activePlanId?: string | null;
  grillActive?: boolean;
  reconciliationMode?: boolean;
  activeReconciliationId?: string | null;
}

export interface WsAgentErrorEvent {
  type: "agent.error";
  error?: string;
  message?: string;
  nodeId?: string | null;
  entryId?: string;
}

export interface WsPongEvent {
  type: "pong";
}

export type WsServerEvent =
  | WsProjectSnapshotEvent
  | WsProjectUpdatedEvent
  | WsStagingUpdatedEvent
  | WsAgentTurnStartedEvent
  | WsAgentChunkEvent
  | WsAgentThoughtEvent
  | WsAgentToolCallEvent
  | WsAgentQuestionsEvent
  | WsAgentPlanEvent
  | WsAgentReconciliationEvent
  | WsAgentUsageEvent
  | WsAgentTurnFinishedEvent
  | WsAgentErrorEvent
  | WsPongEvent;

/* WebSocket Protocol: Client -> Server */

export interface WsPromptSendCommand {
  type: "prompt.send";
  nodeId: string | null;
  prompt: string;
  isolatedSession?: boolean;
  diagramView?: DiagramViewId;
  answeredEntryId?: string;
  questionAnswers?: QuestionAnswer[];
}

export interface WsPlanProceedCommand {
  type: "plan.proceed";
  planId: string;
  nodeId?: string | null;
  isolatedSession?: boolean;
  diagramView?: DiagramViewId;
}

export interface WsPromptCancelCommand {
  type: "prompt.cancel";
  nodeId?: string | null;
  isolatedSession?: boolean;
}

export interface WsPingCommand {
  type: "ping";
}

export type WsClientCommand =
  | WsPromptSendCommand
  | WsPlanProceedCommand
  | WsPromptCancelCommand
  | WsPingCommand;
