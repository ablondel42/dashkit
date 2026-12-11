/** Core domain, canvas, REST, and WebSocket types for the Dashkit cockpit. */

export type NodeKind = "system" | "component";
export type ContainerType =
  | "webapp"
  | "service"
  | "database"
  | "queue"
  | "external";
export type DiagramViewId = "architecture" | "graph";
export type NodeAuthor = "user" | "agent";
export type EdgeKind = "hierarchy" | "relation";
export type StagedOp =
  | "create_node"
  | "update_node"
  | "delete_node"
  | "create_edge"
  | "delete_edge";
export type StagedStatus = "pending" | "accepted" | "rejected";
export type ToolCallStatus = "running" | "completed" | "denied" | "error";
export type PromptStatus = "running" | "completed" | "error" | "cancelled";
export type LayoutDirection = "DOWN" | "RIGHT";
export type EdgeFilterMode = "all" | "hierarchy" | "relation";
export type GhostDiffKind = "proposed" | "modified" | "deleted";
export type WsConnectionStatus = "connecting" | "connected" | "disconnected";
export type CockpitTab = "inspector" | "review";
export type ApplyStagedMode = "all_non_rejected" | "accepted_only";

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

export interface PromptEntry {
  id: string;
  nodeId: string;
  sessionScope: string;
  prompt: string;
  response: string;
  thoughts: string;
  toolCalls: ToolCallRecord[];
  status: PromptStatus;
  error: string | null;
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
  resolvedContainerType?: ContainerType;
  isExternal?: boolean;
  diagramView?: DiagramViewId;
  directChildCount?: number;
  internalChildCount?: number;
  isFocusedSubtreeRoot?: boolean;
  parentFocusId?: string | null;
  parentFocusName?: string;
  hiddenDescendantCount: number;
  hasChildren?: boolean;
  isRunning: boolean;
  ghostState: GhostDiffKind | null;
  layoutDirection: LayoutDirection;
  highlighted?: boolean;
  selectionHighlighted?: boolean;
  dimmed?: boolean;
  isFocusTarget?: boolean;
  entranceKey?: string;
  entranceReady?: boolean;
  entranceDelayMs?: number;
  entranceDurationMs?: number;
  entranceOffset?: EdgeRoutePoint;
  pulseWithEdgeSweep?: boolean;
}

export interface MiniSatelliteNodeData extends Record<string, unknown> {
  parentId: string;
  label: string;
  resolvedContainerType: ContainerType;
  ghostState: GhostDiffKind | null;
  overflowCount?: number;
  highlighted?: boolean;
  subtleHighlighted?: boolean;
  selectionHighlighted?: boolean;
  subtleSelectionHighlighted?: boolean;
  dimmed?: boolean;
  entranceKey?: string;
  entranceReady?: boolean;
  entranceDelayMs?: number;
  entranceDurationMs?: number;
  entranceOffset?: EdgeRoutePoint;
}

export interface SystemBoundaryNodeData extends Record<string, unknown> {
  node: GraphNode;
  containerCount: number;
  externalCount: number;
  isRunning: boolean;
  layoutDirection: LayoutDirection;
  entranceDelayMs?: number;
}

export interface CockpitEdgeData extends Record<string, unknown> {
  edge: GraphEdge;
  ghostState: GhostDiffKind | null;
  route?: EdgeRouteData | null;
  edgeStyle?: "orthogonal" | "bezier";
  isSatellite?: boolean;
  bidirectional?: boolean;
  rolledUpCount?: number;
  highlighted?: boolean;
  subtleHighlighted?: boolean;
  selectionHighlighted?: boolean;
  subtleSelectionHighlighted?: boolean;
  dimmed?: boolean;
  entranceKey?: string;
  entranceReady?: boolean;
  entranceDelayMs?: number;
  entranceDurationMs?: number;
}

/* REST Request / Response Payloads */

export interface CreateProjectInput {
  name?: string;
  repoPath?: string | null;
}

export interface UpdateProjectInput {
  name?: string;
  repoPath?: string | null;
}

export interface DeleteProjectResponse {
  deleted: boolean;
  id: string;
}

export interface CreateNodeInput {
  id?: string;
  kind?: NodeKind;
  containerType?: ContainerType | null;
  name: string;
  description?: string;
  tags?: string[];
  prompt?: string;
  parentId?: string | null;
  isolatedSession?: boolean;
  collapsed?: boolean;
  createdBy?: NodeAuthor;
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

export interface CreateEdgeInput {
  id?: string;
  source: string;
  target: string;
  label?: string;
  kind?: EdgeKind;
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
  nodeId: string;
  entryId: string;
  sessionScope?: string;
  prompt?: string;
  entry?: PromptEntry;
  createdAt?: string;
}

export interface WsAgentChunkEvent {
  type: "agent.chunk";
  nodeId: string;
  entryId: string;
  text: string;
}

export interface WsAgentThoughtEvent {
  type: "agent.thought";
  nodeId: string;
  entryId: string;
  text: string;
}

export interface WsAgentToolCallEvent {
  type: "agent.tool_call";
  nodeId: string;
  entryId: string;
  toolCall: ToolCallRecord;
}

export interface WsAgentTurnFinishedEvent {
  type: "agent.turn_finished";
  nodeId: string;
  entryId: string;
  status: Exclude<PromptStatus, "running">;
  error?: string | null;
  entry?: PromptEntry;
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
  | WsAgentTurnFinishedEvent
  | WsAgentErrorEvent
  | WsPongEvent;

/* WebSocket Protocol: Client -> Server */

export interface WsPromptSendCommand {
  type: "prompt.send";
  nodeId: string;
  prompt: string;
  isolatedSession?: boolean;
  diagramView?: DiagramViewId;
}

export interface WsPromptCancelCommand {
  type: "prompt.cancel";
  nodeId?: string;
  isolatedSession?: boolean;
}

export interface WsPingCommand {
  type: "ping";
}

export type WsClientCommand =
  | WsPromptSendCommand
  | WsPromptCancelCommand
  | WsPingCommand;
