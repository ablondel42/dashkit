import type { Project } from "@/types/project";

export type ChangeOp =
  | "create_node"
  | "update_node"
  | "delete_node"
  | "create_edge"
  | "delete_edge";

export type ChangeStatus = "pending" | "accepted" | "rejected";

export type ChangeKind = "added" | "modified" | "deleted";

export interface PendingChange {
  id: string;
  op: ChangeOp;
  status: ChangeStatus;
  targetId: string;
  summary: string;
  payload: Record<string, unknown>;
  before: Record<string, unknown> | null;
  sourceNodeId: string | null;
  createdAt: string;
}

export interface ApplyChangesResponse {
  project: Project;
  appliedIds: string[];
  skippedIds: string[];
}

export interface FieldChange {
  key: string;
  label: string;
  beforeText: string;
  afterText: string;
}

export interface ChangeGlyphMeta {
  symbol: "U" | "M" | "D";
  label: string;
  className: string;
}

export interface ChangeTreeNode {
  nodeId: string;
  name: string;
  parentId: string | null;
  selfChanges: PendingChange[];
  primaryChange: PendingChange | null;
  children: ChangeTreeNode[];
  pendingChangeIds: string[];
  rejectedChangeIds: string[];
  allChangeIds: string[];
  isAllRejected: boolean;
}

export interface ChangeTree {
  roots: ChangeTreeNode[];
  hasRootBranches: boolean;
  hasNestedBranches: boolean;
  autoExpandSingleRoot: boolean;
}

export interface ChangeTreeCommand {
  open: boolean;
  seq: number;
  includeRoots: boolean;
}
