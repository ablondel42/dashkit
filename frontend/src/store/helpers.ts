/** Pure helpers for project summaries, selection focus preservation, root expansion, and prompt history. */

import type {
  GraphNode,
  Project,
  ProjectSummary,
  PromptEntry,
  ToolCallRecord,
} from "@/types/cockpit";
import type { CockpitState } from "@/types/store";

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
  const systemNode = project.nodes.find((node) => node.id === "system");
  return systemNode?.id ?? project.nodes[0]?.id ?? null;
}

/** Check whether a node ID exists either committed or as an active staged create_node. */
function hasPreviewNode(project: Project, nodeId: string): boolean {
  if (project.nodes.some((node) => node.id === nodeId)) {
    return true;
  }
  return project.stagedChanges.some(
    (change) =>
      change.status !== "rejected" &&
      change.op === "create_node" &&
      (change.targetId === nodeId || change.payload.id === nodeId),
  );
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

/** Keep focused Architecture subtree ID if valid in preview, otherwise return to system root. */
export function resolveArchitectureFocusNodeId(
  project: Project,
  currentFocusId: string | null,
): string | null {
  if (!currentFocusId || currentFocusId === "system") {
    return null;
  }
  return hasPreviewNode(project, currentFocusId) ? currentFocusId : null;
}

/** Return true for the root system node of a Dashkit project. */
export function isRootSystemNode(node: GraphNode): boolean {
  return node.id === "system" || node.kind === "system";
}

/** Ensure the root system node stays expanded in canvas projections. */
export function ensureRootExpanded(project: Project): Project {
  const root = project.nodes.find(isRootSystemNode);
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
      running[entry.nodeId] = true;
    }
  }
  return running;
}

/** Insert or update one PromptEntry inside promptHistory. */
export function upsertPromptEntry(
  history: PromptEntry[],
  entryId: string,
  nodeId: string,
  updater: (existing: PromptEntry) => PromptEntry,
  fallback?: Partial<PromptEntry>,
): PromptEntry[] {
  const index = history.findIndex((entry) => entry.id === entryId);
  if (index === -1) {
    const base: PromptEntry = {
      id: entryId,
      nodeId,
      sessionScope: fallback?.sessionScope ?? nodeId,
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

/** Return runningNodeIds unchanged when nodeId is already marked running. */
export function ensureRunningNode(
  runningNodeIds: Record<string, boolean>,
  nodeId: string,
): Record<string, boolean> {
  if (runningNodeIds[nodeId]) return runningNodeIds;
  return { ...runningNodeIds, [nodeId]: true };
}

/** Return a copy of runningNodeIds without nodeId when present. */
export function removeRunningNode(
  runningNodeIds: Record<string, boolean>,
  nodeId: string,
): Record<string, boolean> {
  if (!(nodeId in runningNodeIds)) return runningNodeIds;
  const next = { ...runningNodeIds };
  delete next[nodeId];
  return next;
}

/** Sync the latest prompt text onto either a committed node or an active proposed create_node. */
export function syncNodePromptOnProject(
  project: Project,
  nodeId: string,
  prompt: string,
): Project {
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
