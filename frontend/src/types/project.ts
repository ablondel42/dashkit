import type { ChangeKind, PendingChange } from "@/types/changes";
import type { ChatMessage } from "@/types/chat";

export type NodeKind = "system" | "component";
export type ContainerType =
  | "frontend"
  | "service"
  | "database"
  | "queue"
  | "external";
export type EdgeKind = "hierarchy" | "connection";
export type NodeAuthor = "user" | "agent";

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

export interface ProjectedNode extends GraphNode {
  changeState: ChangeKind | null;
  pendingChangeId: string | null;
}

export interface ProjectedEdge extends GraphEdge {
  changeState: ChangeKind | null;
  bidirectional?: boolean;
}

export interface ProjectedGraph {
  nodes: ProjectedNode[];
  edges: ProjectedEdge[];
}

export interface ProjectSummary {
  id: string;
  name: string;
  repoPath: string | null;
  nodeCount: number;
  pendingChangeCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  name: string;
  repoPath: string | null;
  agentId?: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  pendingChanges: PendingChange[];
  messages: ChatMessage[];
  planMode?: boolean;
  activePlanId?: string | null;
  grillActive?: boolean;
  reconciliationMode?: boolean;
  activeReconciliationId?: string | null;
  reconciliationBaselineId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectInput {
  name?: string;
  repoPath?: string | null;
}

export interface UpdateProjectInput {
  name?: string;
  repoPath?: string | null;
  agentId?: string | null;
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
