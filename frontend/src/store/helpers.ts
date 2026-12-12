/** Pure helpers for project summaries, selection focus preservation, root expansion, and prompt history. */

import { buildPreviewGraph } from "@/lib/layout/preview";
import type {
  GraphNode,
  Project,
  ProjectSummary,
  PromptEntry,
  ToolCallRecord,
} from "@/types/cockpit";
import type { CockpitState } from "@/types/store";

export const PROJECT_PROMPT_KEY = "__project__";

/** Map a prompt target node ID (or null for project-level prompts) to a store running key. */
export function toRunningKey(nodeId: string | null): string {
  return nodeId ?? PROJECT_PROMPT_KEY;
}

/** Return true for the single parentless root component (including legacy "system" roots). */
export function isRootNode(
  node: Pick<GraphNode, "id" | "kind" | "parentId">,
): boolean {
  return !node.parentId || node.kind === "system" || node.id === "system";
}

/** Return the single root node in a collection, or null when empty. */
export function findRootNode<
  T extends Pick<GraphNode, "id" | "kind" | "parentId">,
>(nodes: readonly T[]): T | null {
  return (
    nodes.find((node) => !node.parentId) ??
    nodes.find((node) => node.kind === "system" || node.id === "system") ??
    null
  );
}

/** Normalize an unknown thrown value into a displayable error message. */
export function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return "Unexpected error";
}

/** Return project summaries sorted newest-edited first. */
export function sortProjectsByUpdatedAt(
  projects: ProjectSummary[],
): ProjectSummary[] {
  return [...projects].sort((left, right) => {
    const leftMs = Date.parse(left.updatedAt);
    const rightMs = Date.parse(right.updatedAt);
    if (!Number.isNaN(leftMs) && !Number.isNaN(rightMs) && leftMs !== rightMs) {
      return rightMs - leftMs;
    }
    return right.updatedAt.localeCompare(left.updatedAt);
  });
}

/** Project a full Project payload into its lightweight summary entry. */
function projectToSummary(project: Project): ProjectSummary {
  return {
    id: project.id,
    name: project.name,
    repoPath: project.repoPath,
    nodeCount: project.nodes.length,
    stagedCount: project.stagedChanges.length,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

/** Insert or replace a project summary in an ordered summary list. */
export function upsertProjectSummary(
  projects: ProjectSummary[],
  project: Project,
): ProjectSummary[] {
  const summary = projectToSummary(project);
  const index = projects.findIndex((item) => item.id === project.id);
  const next =
    index === -1
      ? [summary, ...projects]
      : projects.map((item, idx) => (idx === index ? summary : item));
  return sortProjectsByUpdatedAt(next);
}

/** Pick an initial or preserved node selection falling back to root when opening a project. */
export function resolveSelectedNodeId(
  project: Project,
  currentSelectedId: string | null,
): string | null {
  if (
    currentSelectedId &&
    project.nodes.some((node) => node.id === currentSelectedId)
  ) {
    return currentSelectedId;
  }
  return findRootNode(project.nodes)?.id ?? project.nodes[0]?.id ?? null;
}

/** Check whether a node ID exists either committed or as a reachable staged create_node. */
function hasPreviewNode(project: Project, nodeId: string): boolean {
  const preview = buildPreviewGraph(
    project.nodes,
    project.edges,
    project.stagedChanges,
  );
  return preview.nodes.some((node) => node.id === nodeId);
}

/** Preserve currentSelectedId across mutations only while the node remains visible; never fall back to root. */
export function preserveSelectionAfterMutation(
  project: Project,
  currentSelectedId: string | null,
): string | null {
  if (currentSelectedId !== null && hasPreviewNode(project, currentSelectedId)) {
    return currentSelectedId;
  }
  return null;
}

/** Preserve explicit canvas highlight focus only while selection and Architecture scope stay unchanged. */
export function preserveCanvasFocus(
  project: Project,
  currentFocusNodeId: string | null,
  nextSelectedId: string | null,
  nextArchFocusId: string | null,
  prevArchFocusId: string | null,
): string | null {
  if (
    currentFocusNodeId !== null &&
    currentFocusNodeId === nextSelectedId &&
    nextArchFocusId === prevArchFocusId &&
    hasPreviewNode(project, currentFocusNodeId)
  ) {
    return currentFocusNodeId;
  }
  return null;
}

/** Keep focused Architecture subtree ID if valid in preview, otherwise return to root view. */
export function resolveArchitectureFocusNodeId(
  project: Project,
  currentFocusId: string | null,
): string | null {
  if (!currentFocusId) {
    return null;
  }
  const preview = buildPreviewGraph(
    project.nodes,
    project.edges,
    project.stagedChanges,
  );
  const root = findRootNode(preview.nodes);
  if (root && currentFocusId === root.id) {
    return null;
  }
  return preview.nodes.some((node) => node.id === currentFocusId)
    ? currentFocusId
    : null;
}

/** Ensure the root component stays expanded in canvas projections. */
export function ensureRootExpanded(project: Project): Project {
  const root = findRootNode(project.nodes);
  if (!root || !root.collapsed) {
    return project;
  }
  return {
    ...project,
    nodes: project.nodes.map((node) =>
      node.id === root.id ? { ...node, collapsed: false } : node,
    ),
  };
}

/** Derive partial store update for committed node/edge mutations that keep existing selection. */
export function buildGraphMutationPatch(
  state: CockpitState,
  updated: Project,
): Partial<CockpitState> {
  const nextArchFocusId = resolveArchitectureFocusNodeId(
    updated,
    state.architectureFocusNodeId,
  );
  return {
    activeProject: ensureRootExpanded(updated),
    projects: upsertProjectSummary(state.projects, updated),
    canvasFocusNodeId: preserveCanvasFocus(
      updated,
      state.canvasFocusNodeId,
      state.selectedNodeId,
      nextArchFocusId,
      state.architectureFocusNodeId,
    ),
    architectureFocusNodeId: nextArchFocusId,
  };
}

/** Derive partial store update for staging/apply mutations that revalidate selection without root fallback. */
export function buildStagingMutationPatch(
  state: CockpitState,
  updated: Project,
): Partial<CockpitState> {
  const nextSelectedId = preserveSelectionAfterMutation(
    updated,
    state.selectedNodeId,
  );
  const nextArchFocusId = resolveArchitectureFocusNodeId(
    updated,
    state.architectureFocusNodeId,
  );
  return {
    activeProject: ensureRootExpanded(updated),
    projects: upsertProjectSummary(state.projects, updated),
    selectedNodeId: nextSelectedId,
    canvasFocusNodeId: preserveCanvasFocus(
      updated,
      state.canvasFocusNodeId,
      nextSelectedId,
      nextArchFocusId,
      state.architectureFocusNodeId,
    ),
    architectureFocusNodeId: nextArchFocusId,
  };
}

/** Build runningNodeIds map from currently running prompt history turns. */
export function deriveRunningNodeIds(
  promptHistory: PromptEntry[],
): Record<string, boolean> {
  const running: Record<string, boolean> = {};
  for (const entry of promptHistory) {
    if (entry.status === "running") {
      running[toRunningKey(entry.nodeId)] = true;
    }
  }
  return running;
}

/** Insert or update one PromptEntry inside promptHistory. */
export function upsertPromptEntry(
  history: PromptEntry[],
  entryId: string,
  nodeId: string | null,
  updater: (existing: PromptEntry) => PromptEntry,
  fallback?: Partial<PromptEntry>,
): PromptEntry[] {
  const index = history.findIndex((entry) => entry.id === entryId);
  if (index === -1) {
    const base: PromptEntry = {
      id: entryId,
      nodeId,
      sessionScope:
        fallback?.sessionScope ?? (nodeId ? `node:${nodeId}` : "project"),
      prompt: fallback?.prompt ?? "",
      response: fallback?.response ?? "",
      thoughts: fallback?.thoughts ?? "",
      toolCalls: fallback?.toolCalls ?? [],
      status: fallback?.status ?? "running",
      error: fallback?.error ?? null,
      createdAt: fallback?.createdAt ?? new Date().toISOString(),
    };
    return [...history, updater(base)];
  }
  return history.map((entry, idx) => (idx === index ? updater(entry) : entry));
}

/** Insert or update one ToolCallRecord inside an entry's toolCalls array. */
export function upsertToolCall(
  toolCalls: ToolCallRecord[],
  toolCall: ToolCallRecord,
): ToolCallRecord[] {
  const index = toolCalls.findIndex((item) => item.id === toolCall.id);
  if (index === -1) {
    return [...toolCalls, toolCall];
  }
  return toolCalls.map((item, idx) => (idx === index ? toolCall : item));
}

/** Return runningNodeIds unchanged when target key is already marked running. */
export function ensureRunningNode(
  runningNodeIds: Record<string, boolean>,
  nodeId: string | null,
): Record<string, boolean> {
  const key = toRunningKey(nodeId);
  if (runningNodeIds[key]) return runningNodeIds;
  return { ...runningNodeIds, [key]: true };
}

/** Return a copy of runningNodeIds without target key when present. */
export function removeRunningNode(
  runningNodeIds: Record<string, boolean>,
  nodeId: string | null,
): Record<string, boolean> {
  const key = toRunningKey(nodeId);
  if (!(key in runningNodeIds)) return runningNodeIds;
  const next = { ...runningNodeIds };
  delete next[key];
  return next;
}

/** Sync the latest prompt text onto either a committed node or an active proposed create_node. */
export function syncNodePromptOnProject(
  project: Project,
  nodeId: string | null,
  prompt: string,
): Project {
  if (!nodeId) return project;
  const existingNode = project.nodes.find((node) => node.id === nodeId);
  if (existingNode) {
    if (existingNode.prompt === prompt) return project;
    return {
      ...project,
      nodes: project.nodes.map((node) =>
        node.id === nodeId ? { ...node, prompt } : node,
      ),
    };
  }

  let matched = false;
  let changed = false;
  const nextStaged = project.stagedChanges.map((change) => {
    if (
      matched ||
      change.status === "rejected" ||
      change.op !== "create_node" ||
      (change.targetId !== nodeId && change.payload.id !== nodeId)
    ) {
      return change;
    }
    matched = true;
    if (change.payload.prompt === prompt) {
      return change;
    }
    changed = true;
    return {
      ...change,
      payload: { ...change.payload, prompt },
    };
  });

  if (!changed) {
    return project;
  }
  return {
    ...project,
    stagedChanges: nextStaged,
  };
}
