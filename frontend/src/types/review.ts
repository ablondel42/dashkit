import type { StagedChange } from "@/types/cockpit";

export interface FieldDiffEntry {
  key: string;
  label: string;
  beforeText: string;
  afterText: string;
}

export interface OpGlyphMeta {
  symbol: "U" | "M" | "D";
  label: string;
  className: string;
}

export interface StagedChangeTreeNode {
  nodeId: string;
  name: string;
  parentId: string | null;
  selfChanges: StagedChange[];
  primaryChange: StagedChange | null;
  children: StagedChangeTreeNode[];
  pendingChangeIds: string[];
  rejectedChangeIds: string[];
  allChangeIds: string[];
  isAllRejected: boolean;
}

export interface StagedChangeTree {
  roots: StagedChangeTreeNode[];
  hasRootBranches: boolean;
  hasNestedBranches: boolean;
  autoExpandSingleRoot: boolean;
}

export interface StagedTreeBulkCommand {
  open: boolean;
  seq: number;
  includeRoots: boolean;
}
