/** Pure helpers for project summaries, selection focus preservation, root collapse, and prompt history. */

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
export function projectToSummary(project: Project): ProjectSummary {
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
export function hasPreviewNode(project: Project, nodeId: string): boolean {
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

/** Collect direct child IDs of the root node across committed state and non-rejected staged additions. */
export function getRootChildSets(project: Project): {
  rootId: string | null;
  committed: Set<string>;
  all: Set<string>;
} {
  const root = project.nodes.find(isRootSystemNode);
  if (!root) {
    return { rootId: null, committed: new Set(), all: new Set() };
  }

  const committed = new Set<string>();
  const all = new Set<string>();

  for (const node of project.nodes) {
    if (node.id !== root.id && node.parentId === root.id) {
      committed.add(node.id);
      all.add(node.id);
    }
  }

  for (const edge of project.edges) {
    if (
      edge.kind === "hierarchy" &&
      edge.source === root.id &&
      edge.target !== root.id
    ) {
      committed.add(edge.target);
      all.add(edge.target);
    }
  }

  for (const change of project.stagedChanges) {
    if (change.status === "rejected" || change.op !== "create_node") continue;
    const rawParent = change.payload.parentId;
    const resolvedParent =
      typeof rawParent === "string" && rawParent.length > 0
        ? rawParent
        : (change.sourceNodeId ?? root.id);
    if (resolvedParent === root.id) {
      const stagedChildId =
        typeof change.payload.id === "string" && change.payload.id.length > 0
          ? change.payload.id
          : change.targetId || change.id;
      all.add(stagedChildId);
    }
  }

  return { rootId: root.id, committed, all };
}

/** Count all direct root child IDs across committed and active staged graph items. */
export function countRootDirectChildren(project: Project): number {
  return getRootChildSets(project).all.size;
}

/** Resolve next rootCollapsed flag without hiding newly added root children. */
export function resolveNextRootCollapsed(
  prevProject: Project | null,
  nextProject: Project,
  prevRootCollapsed: boolean,
): boolean {
  const nextCounts = getRootChildSets(nextProject);
  if (nextCounts.all.size === 0) {
    return false;
  }
  if (!prevProject || prevProject.id !== nextProject.id) {
    return false;
  }
  const prevCounts = getRootChildSets(prevProject);
  if (
    nextCounts.all.size > prevCounts.all.size ||
    nextCounts.committed.size > prevCounts.committed.size
  ) {
    return false;
  }
  return prevRootCollapsed;
}

/** Sync root node collapsed property onto project when root has direct children. */
export function withRootCollapseState(
  project: Project,
  rootCollapsed: boolean,
): Project {
  const root = project.nodes.find(isRootSystemNode);
  if (!root) return project;
  const effectiveCollapsed =
    countRootDirectChildren(project) > 0 ? rootCollapsed : false;
  if (root.collapsed === effectiveCollapsed) {
    return project;
  }
  return {
    ...project,
    nodes: project.nodes.map((node) =>
      node.id === root.id ? { ...node, collapsed: effectiveCollapsed } : node,
    ),
  };
}

/** Derive partial store update for committed node/edge mutations that keep existing selection. */
export function buildGraphMutationPatch(
  state: CockpitState,
  updated: Project,
): Partial<CockpitState> {
  const nextRootCollapsed = resolveNextRootCollapsed(
    state.activeProject,
    updated,
    state.rootCollapsed,
  );
  const nextArchFocusId = resolveArchitectureFocusNodeId(
    updated,
    state.architectureFocusNodeId,
  );
  return {
    activeProject: withRootCollapseState(updated, nextRootCollapsed),
    projects: upsertProjectSummary(state.projects, updated),
    rootCollapsed: nextRootCollapsed,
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
  const nextRootCollapsed = resolveNextRootCollapsed(
    state.activeProject,
    updated,
    state.rootCollapsed,
  );
  const nextSelectedId = preserveSelectionAfterMutation(
    updated,
    state.selectedNodeId,
  );
  const nextArchFocusId = resolveArchitectureFocusNodeId(
    updated,
    state.architectureFocusNodeId,
  );
  return {
    activeProject: withRootCollapseState(updated, nextRootCollapsed),
    projects: upsertProjectSummary(state.projects, updated),
    rootCollapsed: nextRootCollapsed,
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
