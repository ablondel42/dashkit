/** Pure helpers for inspector draft diffs, tag merging, prompt formatting, and subtree counts. */

import { readParentIdField } from "@/lib/payload";
import type {
  GraphEdge,
  GraphNode,
  PromptStatus,
  StagedChange,
  ToolCallStatus,
} from "@/types/cockpit";
import type {
  NodeDraftOverrides,
  PromptStatusMeta,
  SessionScopeMeta,
} from "@/types/inspector";

/** Return draft overrides without any unsaved prompt text field. */
export function withoutPromptDraft(
  draft: NodeDraftOverrides,
): NodeDraftOverrides {
  const next: NodeDraftOverrides = {};
  if (draft.name !== undefined) next.name = draft.name;
  if (draft.description !== undefined) next.description = draft.description;
  if (draft.tags !== undefined) next.tags = draft.tags;
  return next;
}

/** Check exact element-by-element equality between two tag lists. */
export function tagsEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

/** Split comma-separated input and append unique non-empty tags onto existing ones. */
export function mergeTags(existing: string[], rawInput: string): string[] {
  const candidates = rawInput
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (candidates.length === 0) return existing;
  const seen = new Set(existing);
  const next = [...existing];
  for (const tag of candidates) {
    if (!seen.has(tag)) {
      seen.add(tag);
      next.push(tag);
    }
  }
  return next;
}

/** Format an ISO timestamp into HH:MM:SS for prompt turn headers. */
export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

/** Normalize raw backend sessionScope strings into Project vs Isolated badge metadata. */
export function formatSessionScope(
  scope: string,
  nodeId: string,
): SessionScopeMeta {
  const normalized = scope.trim().toLowerCase();
  if (normalized === "project" || normalized === "shared") {
    return { label: "Project", isIsolated: false };
  }
  if (
    normalized === "isolated" ||
    normalized === nodeId.toLowerCase() ||
    normalized.startsWith("node:") ||
    normalized.startsWith("isolated:")
  ) {
    return { label: "Isolated", isIsolated: true };
  }
  return { label: scope || "Project", isIsolated: false };
}

/** Return display label and styling classes for a prompt turn status badge. */
export function getPromptStatusMeta(status: PromptStatus): PromptStatusMeta {
  switch (status) {
    case "running":
      return {
        label: "Running",
        className:
          "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
      };
    case "completed":
      return {
        label: "Completed",
        className:
          "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      };
    case "cancelled":
      return {
        label: "Cancelled",
        className:
          "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      };
    case "error":
      return {
        label: "Error",
        className: "border-destructive/30 bg-destructive/10 text-destructive",
      };
  }
}

/** Return badge border/fill/text utility classes for a tool call status. */
export function getToolStatusClass(status: ToolCallStatus): string {
  switch (status) {
    case "running":
      return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";
    case "completed":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
    case "denied":
      return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
    case "error":
      return "border-destructive/30 bg-destructive/10 text-destructive";
  }
}

/** Collect rootId and all committed descendant node IDs in a subtree. */
export function collectSubtreeNodeIds(
  nodes: GraphNode[],
  edges: GraphEdge[],
  rootId: string,
): Set<string> {
  if (rootId === "system") return new Set();
  const subtree = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of nodes) {
      if (
        node.id !== "system" &&
        node.parentId &&
        subtree.has(node.parentId) &&
        !subtree.has(node.id)
      ) {
        subtree.add(node.id);
        changed = true;
      }
    }
    for (const edge of edges) {
      if (
        edge.kind === "hierarchy" &&
        edge.target !== "system" &&
        subtree.has(edge.source) &&
        !subtree.has(edge.target)
      ) {
        subtree.add(edge.target);
        changed = true;
      }
    }
  }
  return subtree;
}

/** Count pending/accepted/rejected staged diffs that reference a subtree being deleted. */
export function countDependentStagedChanges(
  subtreeNodeIds: Set<string>,
  edges: GraphEdge[],
  stagedChanges: StagedChange[],
): number {
  if (stagedChanges.length === 0 || subtreeNodeIds.size === 0) return 0;

  const removedNodeIds = new Set<string>(subtreeNodeIds);
  let changed = true;
  while (changed) {
    changed = false;
    for (const change of stagedChanges) {
      if (change.op !== "create_node") continue;
      const parentId = readParentIdField(change.payload, false).value;
      const createdId =
        typeof change.payload.id === "string" && change.payload.id.length > 0
          ? change.payload.id
          : change.targetId;
      if (
        removedNodeIds.has(change.targetId) ||
        removedNodeIds.has(createdId) ||
        (parentId !== null && removedNodeIds.has(parentId))
      ) {
        if (change.targetId && !removedNodeIds.has(change.targetId)) {
          removedNodeIds.add(change.targetId);
          changed = true;
        }
        if (createdId && !removedNodeIds.has(createdId)) {
          removedNodeIds.add(createdId);
          changed = true;
        }
      }
    }
  }

  const removedEdgeIds = new Set<string>();
  for (const edge of edges) {
    if (removedNodeIds.has(edge.source) || removedNodeIds.has(edge.target)) {
      removedEdgeIds.add(edge.id);
    }
  }
  for (const change of stagedChanges) {
    if (change.op !== "create_edge") continue;
    const source = change.payload.source;
    const target = change.payload.target;
    if (
      (typeof source === "string" && removedNodeIds.has(source)) ||
      (typeof target === "string" && removedNodeIds.has(target))
    ) {
      removedEdgeIds.add(change.targetId);
      if (typeof change.payload.id === "string" && change.payload.id.length > 0) {
        removedEdgeIds.add(change.payload.id);
      }
    }
  }

  let count = 0;
  for (const change of stagedChanges) {
    if (change.op === "create_node") {
      const parentId = readParentIdField(change.payload, false).value;
      const createdId = change.payload.id;
      if (
        removedNodeIds.has(change.targetId) ||
        (typeof createdId === "string" && removedNodeIds.has(createdId)) ||
        (parentId !== null && removedNodeIds.has(parentId))
      ) {
        count += 1;
      }
    } else if (change.op === "update_node") {
      const parentId = readParentIdField(change.payload, false).value;
      if (
        removedNodeIds.has(change.targetId) ||
        (parentId !== null && removedNodeIds.has(parentId))
      ) {
        count += 1;
      }
    } else if (change.op === "delete_node") {
      if (removedNodeIds.has(change.targetId)) {
        count += 1;
      }
    } else if (change.op === "create_edge") {
      const source = change.payload.source;
      const target = change.payload.target;
      if (
        removedEdgeIds.has(change.targetId) ||
        (typeof source === "string" && removedNodeIds.has(source)) ||
        (typeof target === "string" && removedNodeIds.has(target))
      ) {
        count += 1;
      }
    } else if (change.op === "delete_edge") {
      const beforeSource = change.before?.source;
      const beforeTarget = change.before?.target;
      if (
        removedEdgeIds.has(change.targetId) ||
        (typeof beforeSource === "string" && removedNodeIds.has(beforeSource)) ||
        (typeof beforeTarget === "string" && removedNodeIds.has(beforeTarget))
      ) {
        count += 1;
      }
    }
  }
  return count;
}
