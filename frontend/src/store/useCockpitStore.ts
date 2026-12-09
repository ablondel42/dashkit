/** Zustand store for Dashkit projects, graph edits, staging review, and live WS events. */

import { create } from "zustand";
import {
  CockpitSocket,
  applyStagedChanges as apiApplyStagedChanges,
  createEdge as apiCreateEdge,
  createNode as apiCreateNode,
  createProject as apiCreateProject,
  deleteEdge as apiDeleteEdge,
  deleteNode as apiDeleteNode,
  deleteProject as apiDeleteProject,
  discardStagedChanges as apiDiscardStagedChanges,
  flipEdge as apiFlipEdge,
  getProject as apiGetProject,
  listProjects as apiListProjects,
  setStagedChangeStatus as apiSetStagedChangeStatus,
  updateNode as apiUpdateNode,
  updateProject as apiUpdateProject,
} from "@/lib/api";
import type {
  ApplyStagedMode,
  ApplyStagedResponse,
  CockpitTab,
  CreateNodeInput,
  CreateProjectInput,
  DiagramViewId,
  EdgeFilterMode,
  EdgeKind,
  GraphNode,
  LayoutDirection,
  Project,
  ProjectSummary,
  PromptEntry,
  StagedStatus,
  ToolCallRecord,
  UpdateNodeInput,
  UpdateProjectInput,
  WsConnectionStatus,
  WsServerEvent,
} from "@/types/cockpit";

export interface CockpitState {
  projects: ProjectSummary[];
  activeProject: Project | null;
  loading: boolean;
  error: string | null;
  wsStatus: WsConnectionStatus;
  selectedNodeId: string | null;
  activeTab: CockpitTab;
  sidePanelOpen: boolean;
  ghostPreview: boolean;
  diagramView: DiagramViewId;
  architectureFocusNodeId: string | null;
  rootCollapsed: boolean;
  layoutDirection: LayoutDirection;
  edgeFilter: EdgeFilterMode;
  runningNodeIds: Record<string, boolean>;

  loadProjects: () => Promise<void>;
  selectProject: (projectId: string) => Promise<void>;
  createProject: (input?: CreateProjectInput) => Promise<Project | null>;
  updateProject: (
    projectId: string,
    input: UpdateProjectInput,
  ) => Promise<void>;
  deleteProject: (projectId: string) => Promise<void>;
  updateNode: (nodeId: string, input: UpdateNodeInput) => Promise<void>;
  addChildNode: (
    parentId: string,
    input?: Partial<CreateNodeInput>,
  ) => Promise<void>;
  deleteNode: (nodeId: string) => Promise<void>;
  toggleCollapseNode: (nodeId: string) => Promise<void>;
  connectNodes: (
    source: string,
    target: string,
    label?: string,
    kind?: EdgeKind,
  ) => Promise<void>;
  deleteEdge: (edgeId: string) => Promise<void>;
  flipEdge: (edgeId: string) => Promise<void>;
  sendPrompt: (
    nodeId: string,
    prompt: string,
    isolatedSession?: boolean,
  ) => boolean;
  cancelPrompt: (nodeId?: string, isolatedSession?: boolean) => boolean;
  setStagedStatus: (changeId: string, status: StagedStatus) => Promise<void>;
  applyStaged: (mode?: ApplyStagedMode) => Promise<ApplyStagedResponse | null>;
  discardStaged: () => Promise<void>;
  setSelectedNodeId: (nodeId: string | null) => void;
  setActiveTab: (tab: CockpitTab) => void;
  setSidePanelOpen: (open: boolean) => void;
  setGhostPreview: (enabled: boolean) => void;
  setDiagramView: (view: DiagramViewId) => void;
  setArchitectureFocusNodeId: (nodeId: string | null) => void;
  setLayoutDirection: (direction: LayoutDirection) => void;
  setEdgeFilter: (mode: EdgeFilterMode) => void;
  clearError: () => void;
  handleWsEvent: (event: WsServerEvent) => void;
  disconnect: () => void;
}

let activeSocket: CockpitSocket | null = null;
let connectionEpoch = 0;
let loadProjectsEpoch = 0;

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return "Unexpected error";
}

function sortProjectsByUpdatedAt(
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

function upsertProjectSummary(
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

function resolveSelectedNodeId(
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

function resolveArchitectureFocusNodeId(
  project: Project,
  currentFocusId: string | null,
): string | null {
  if (!currentFocusId || currentFocusId === "system") {
    return null;
  }
  if (project.nodes.some((node) => node.id === currentFocusId)) {
    return currentFocusId;
  }
  const hasStagedCreate = project.stagedChanges.some(
    (change) =>
      change.status !== "rejected" &&
      change.op === "create_node" &&
      (change.targetId === currentFocusId ||
        change.payload.id === currentFocusId),
  );
  return hasStagedCreate ? currentFocusId : null;
}

function isRootSystemNode(node: GraphNode): boolean {
  return node.id === "system" || node.kind === "system";
}

function getRootChildSets(project: Project): {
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

function countRootDirectChildren(project: Project): number {
  return getRootChildSets(project).all.size;
}

function resolveNextRootCollapsed(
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

function withRootCollapseState(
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

function deriveRunningNodeIds(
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

function upsertPromptEntry(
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

function upsertToolCall(
  toolCalls: ToolCallRecord[],
  toolCall: ToolCallRecord,
): ToolCallRecord[] {
  const index = toolCalls.findIndex((item) => item.id === toolCall.id);
  if (index === -1) {
    return [...toolCalls, toolCall];
  }
  return toolCalls.map((item, idx) => (idx === index ? toolCall : item));
}

function removeRunningNode(
  runningNodeIds: Record<string, boolean>,
  nodeId: string,
): Record<string, boolean> {
  if (!(nodeId in runningNodeIds)) return runningNodeIds;
  const next = { ...runningNodeIds };
  delete next[nodeId];
  return next;
}

function closeActiveSocket(): void {
  if (activeSocket) {
    activeSocket.close();
    activeSocket = null;
  }
}

export const useCockpitStore = create<CockpitState>((set, get) => {
  const attachProjectSocket = (projectId: string, epoch: number): void => {
    closeActiveSocket();
    activeSocket = new CockpitSocket({
      projectId,
      onEvent: (event) => {
        if (epoch === connectionEpoch) {
          get().handleWsEvent(event);
        }
      },
      onStatusChange: (status) => {
        if (epoch === connectionEpoch) {
          set({ wsStatus: status });
        }
      },
    });
  };

  return {
    projects: [],
    activeProject: null,
    loading: false,
    error: null,
    wsStatus: "disconnected",
    selectedNodeId: null,
    activeTab: "inspector",
    sidePanelOpen: true,
    ghostPreview: true,
    diagramView: "architecture",
    architectureFocusNodeId: null,
    rootCollapsed: false,
    layoutDirection: "DOWN",
    edgeFilter: "all",
    runningNodeIds: {},

    loadProjects: async () => {
      const loadEpoch = ++loadProjectsEpoch;
      const initialConnectionEpoch = connectionEpoch;
      set({ loading: true, error: null });
      try {
        const projects = sortProjectsByUpdatedAt(await apiListProjects());
        if (loadEpoch !== loadProjectsEpoch) return;

        const shouldAutoOpenLatest =
          projects.length > 0 &&
          get().activeProject === null &&
          connectionEpoch === initialConnectionEpoch;

        if (shouldAutoOpenLatest) {
          set({ projects });
          await get().selectProject(projects[0].id);
          return;
        }

        set({ projects, loading: false });
      } catch (err) {
        if (loadEpoch !== loadProjectsEpoch) return;
        set({ loading: false, error: toErrorMessage(err) });
      }
    },

    selectProject: async (projectId) => {
      const epoch = ++connectionEpoch;
      closeActiveSocket();
      set({
        loading: true,
        error: null,
        wsStatus: "connecting",
        runningNodeIds: {},
        architectureFocusNodeId: null,
        rootCollapsed: false,
      });

      try {
        const project = await apiGetProject(projectId);
        if (epoch !== connectionEpoch) return;

        set((state) => ({
          activeProject: withRootCollapseState(project, false),
          projects: upsertProjectSummary(state.projects, project),
          selectedNodeId: resolveSelectedNodeId(project, state.selectedNodeId),
          architectureFocusNodeId: null,
          rootCollapsed: false,
          runningNodeIds: deriveRunningNodeIds(project.promptHistory),
          loading: false,
          error: null,
        }));

        attachProjectSocket(project.id, epoch);
      } catch (err) {
        if (epoch !== connectionEpoch) return;
        set({
          loading: false,
          error: toErrorMessage(err),
          wsStatus: "disconnected",
        });
      }
    },

    createProject: async (input) => {
      set({ loading: true, error: null });
      try {
        const project = await apiCreateProject(input);
        const epoch = ++connectionEpoch;

        set((state) => ({
          projects: upsertProjectSummary(state.projects, project),
          activeProject: withRootCollapseState(project, false),
          selectedNodeId: resolveSelectedNodeId(project, null),
          architectureFocusNodeId: null,
          rootCollapsed: false,
          runningNodeIds: {},
          loading: false,
          error: null,
          wsStatus: "connecting",
        }));

        attachProjectSocket(project.id, epoch);
        return project;
      } catch (err) {
        set({ loading: false, error: toErrorMessage(err) });
        return null;
      }
    },

    updateProject: async (projectId, input) => {
      set({ error: null });
      try {
        const updated = await apiUpdateProject(projectId, input);
        set((state) => {
          if (state.activeProject?.id !== updated.id) {
            return { projects: upsertProjectSummary(state.projects, updated) };
          }
          const nextRootCollapsed = resolveNextRootCollapsed(
            state.activeProject,
            updated,
            state.rootCollapsed,
          );
          return {
            projects: upsertProjectSummary(state.projects, updated),
            rootCollapsed: nextRootCollapsed,
            activeProject: withRootCollapseState(updated, nextRootCollapsed),
          };
        });
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    deleteProject: async (projectId) => {
      set({ error: null });
      try {
        await apiDeleteProject(projectId);
        const isActive = get().activeProject?.id === projectId;
        const remaining = sortProjectsByUpdatedAt(
          get().projects.filter((item) => item.id !== projectId),
        );
        if (isActive) {
          get().disconnect();
        }
        set((state) => ({
          projects: remaining,
          activeProject: isActive ? null : state.activeProject,
          selectedNodeId: isActive ? null : state.selectedNodeId,
          architectureFocusNodeId: isActive ? null : state.architectureFocusNodeId,
          rootCollapsed: isActive ? false : state.rootCollapsed,
        }));
        if (isActive && remaining.length > 0) {
          await get().selectProject(remaining[0].id);
        }
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    updateNode: async (nodeId, input) => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const updated = await apiUpdateNode(project.id, nodeId, input);
        set((state) => {
          const nextRootCollapsed = resolveNextRootCollapsed(
            state.activeProject,
            updated,
            state.rootCollapsed,
          );
          return {
            activeProject: withRootCollapseState(updated, nextRootCollapsed),
            projects: upsertProjectSummary(state.projects, updated),
            rootCollapsed: nextRootCollapsed,
            architectureFocusNodeId: resolveArchitectureFocusNodeId(
              updated,
              state.architectureFocusNodeId,
            ),
          };
        });
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    addChildNode: async (parentId, input) => {
      const project = get().activeProject;
      if (!project) return;
      const previousIds = new Set(project.nodes.map((node) => node.id));
      const trimmedName = input?.name?.trim();
      set({ error: null });
      try {
        const updated = await apiCreateNode(project.id, {
          kind: "component",
          ...input,
          name: trimmedName && trimmedName.length > 0 ? trimmedName : "New Component",
          parentId,
        });
        const createdNode = updated.nodes.find(
          (node) => !previousIds.has(node.id),
        );
        set((state) => {
          const rootNode = updated.nodes.find(isRootSystemNode);
          const isAddingToRoot =
            parentId === "system" || rootNode?.id === parentId;
          const nextRootCollapsed = isAddingToRoot
            ? false
            : resolveNextRootCollapsed(
                state.activeProject,
                updated,
                state.rootCollapsed,
              );
          return {
            activeProject: withRootCollapseState(updated, nextRootCollapsed),
            projects: upsertProjectSummary(state.projects, updated),
            rootCollapsed: nextRootCollapsed,
            selectedNodeId: createdNode?.id ?? state.selectedNodeId,
          };
        });
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    deleteNode: async (nodeId) => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const updated = await apiDeleteNode(project.id, nodeId);
        set((state) => {
          const nextRootCollapsed = resolveNextRootCollapsed(
            state.activeProject,
            updated,
            state.rootCollapsed,
          );
          return {
            activeProject: withRootCollapseState(updated, nextRootCollapsed),
            projects: upsertProjectSummary(state.projects, updated),
            rootCollapsed: nextRootCollapsed,
            selectedNodeId: resolveSelectedNodeId(
              updated,
              state.selectedNodeId === nodeId ? null : state.selectedNodeId,
            ),
            architectureFocusNodeId: resolveArchitectureFocusNodeId(
              updated,
              state.architectureFocusNodeId,
            ),
          };
        });
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    toggleCollapseNode: async (nodeId) => {
      const project = get().activeProject;
      if (!project) return;
      const target = project.nodes.find((node) => node.id === nodeId);
      if (!target) return;

      const nextCollapsed = !target.collapsed;

      if (isRootSystemNode(target)) {
        const effectiveCollapsed =
          countRootDirectChildren(project) > 0 ? nextCollapsed : false;
        set({
          error: null,
          rootCollapsed: effectiveCollapsed,
          activeProject: withRootCollapseState(project, effectiveCollapsed),
        });
        return;
      }

      const previousNodes = project.nodes;

      set({
        error: null,
        activeProject: {
          ...project,
          nodes: project.nodes.map((node) =>
            node.id === nodeId ? { ...node, collapsed: nextCollapsed } : node,
          ),
        },
      });

      try {
        const updated = await apiUpdateNode(project.id, nodeId, {
          collapsed: nextCollapsed,
        });
        set((state) => {
          const nextRootCollapsed = resolveNextRootCollapsed(
            state.activeProject,
            updated,
            state.rootCollapsed,
          );
          return {
            activeProject: withRootCollapseState(updated, nextRootCollapsed),
            projects: upsertProjectSummary(state.projects, updated),
            rootCollapsed: nextRootCollapsed,
            architectureFocusNodeId: resolveArchitectureFocusNodeId(
              updated,
              state.architectureFocusNodeId,
            ),
          };
        });
      } catch (err) {
        set((state) => ({
          error: toErrorMessage(err),
          activeProject:
            state.activeProject?.id === project.id
              ? { ...state.activeProject, nodes: previousNodes }
              : state.activeProject,
        }));
      }
    },

    connectNodes: async (source, target, label = "", kind = "relation") => {
      const project = get().activeProject;
      if (!project || source === target) return;
      set({ error: null });
      try {
        const updated = await apiCreateEdge(project.id, {
          source,
          target,
          label,
          kind,
        });
        set((state) => {
          const nextRootCollapsed = resolveNextRootCollapsed(
            state.activeProject,
            updated,
            state.rootCollapsed,
          );
          return {
            activeProject: withRootCollapseState(updated, nextRootCollapsed),
            projects: upsertProjectSummary(state.projects, updated),
            rootCollapsed: nextRootCollapsed,
            architectureFocusNodeId: resolveArchitectureFocusNodeId(
              updated,
              state.architectureFocusNodeId,
            ),
          };
        });
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    deleteEdge: async (edgeId) => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const updated = await apiDeleteEdge(project.id, edgeId);
        set((state) => {
          const nextRootCollapsed = resolveNextRootCollapsed(
            state.activeProject,
            updated,
            state.rootCollapsed,
          );
          return {
            activeProject: withRootCollapseState(updated, nextRootCollapsed),
            projects: upsertProjectSummary(state.projects, updated),
            rootCollapsed: nextRootCollapsed,
            architectureFocusNodeId: resolveArchitectureFocusNodeId(
              updated,
              state.architectureFocusNodeId,
            ),
          };
        });
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    flipEdge: async (edgeId) => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const updated = await apiFlipEdge(project.id, edgeId);
        set((state) => {
          const nextRootCollapsed = resolveNextRootCollapsed(
            state.activeProject,
            updated,
            state.rootCollapsed,
          );
          return {
            activeProject: withRootCollapseState(updated, nextRootCollapsed),
            projects: upsertProjectSummary(state.projects, updated),
            rootCollapsed: nextRootCollapsed,
            architectureFocusNodeId: resolveArchitectureFocusNodeId(
              updated,
              state.architectureFocusNodeId,
            ),
          };
        });
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    sendPrompt: (nodeId, prompt, isolatedSession) => {
      const trimmed = prompt.trim();
      if (trimmed.length === 0) return false;
      const sent =
        activeSocket?.send({
          type: "prompt.send",
          nodeId,
          prompt: trimmed,
          diagramView: get().diagramView,
          ...(isolatedSession !== undefined ? { isolatedSession } : {}),
        }) ?? false;

      if (!sent) {
        set({ error: "Not connected to project WebSocket" });
        return false;
      }

      set((state) => ({
        error: null,
        runningNodeIds: { ...state.runningNodeIds, [nodeId]: true },
        activeProject: state.activeProject
          ? {
              ...state.activeProject,
              nodes: state.activeProject.nodes.map((node) =>
                node.id === nodeId ? { ...node, prompt: trimmed } : node,
              ),
            }
          : state.activeProject,
      }));
      return true;
    },

    cancelPrompt: (nodeId, isolatedSession) => {
      const sent =
        activeSocket?.send({
          type: "prompt.cancel",
          ...(nodeId ? { nodeId } : {}),
          ...(isolatedSession !== undefined ? { isolatedSession } : {}),
        }) ?? false;

      if (!sent) {
        set({ error: "Not connected to project WebSocket" });
        return false;
      }
      return true;
    },

    setStagedStatus: async (changeId, status) => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const updated = await apiSetStagedChangeStatus(
          project.id,
          changeId,
          status,
        );
        set((state) => {
          const nextRootCollapsed = resolveNextRootCollapsed(
            state.activeProject,
            updated,
            state.rootCollapsed,
          );
          return {
            activeProject: withRootCollapseState(updated, nextRootCollapsed),
            projects: upsertProjectSummary(state.projects, updated),
            rootCollapsed: nextRootCollapsed,
            architectureFocusNodeId: resolveArchitectureFocusNodeId(
              updated,
              state.architectureFocusNodeId,
            ),
          };
        });
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    applyStaged: async (mode = "all_non_rejected") => {
      const project = get().activeProject;
      if (!project) return null;
      set({ error: null });
      try {
        const result = await apiApplyStagedChanges(project.id, mode);
        set((state) => {
          const nextRootCollapsed = resolveNextRootCollapsed(
            state.activeProject,
            result.project,
            state.rootCollapsed,
          );
          return {
            activeProject: withRootCollapseState(
              result.project,
              nextRootCollapsed,
            ),
            projects: upsertProjectSummary(state.projects, result.project),
            rootCollapsed: nextRootCollapsed,
            selectedNodeId: resolveSelectedNodeId(
              result.project,
              state.selectedNodeId,
            ),
            architectureFocusNodeId: resolveArchitectureFocusNodeId(
              result.project,
              state.architectureFocusNodeId,
            ),
          };
        });
        return result;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return null;
      }
    },

    discardStaged: async () => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const updated = await apiDiscardStagedChanges(project.id);
        set((state) => {
          const nextRootCollapsed = resolveNextRootCollapsed(
            state.activeProject,
            updated,
            state.rootCollapsed,
          );
          return {
            activeProject: withRootCollapseState(updated, nextRootCollapsed),
            projects: upsertProjectSummary(state.projects, updated),
            rootCollapsed: nextRootCollapsed,
            architectureFocusNodeId: resolveArchitectureFocusNodeId(
              updated,
              state.architectureFocusNodeId,
            ),
          };
        });
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    setSelectedNodeId: (nodeId) => set({ selectedNodeId: nodeId }),
    setActiveTab: (tab) => set({ activeTab: tab }),
    setSidePanelOpen: (open) => set({ sidePanelOpen: open }),
    setGhostPreview: (enabled) => set({ ghostPreview: enabled }),
    setDiagramView: (view) => set({ diagramView: view }),
    setArchitectureFocusNodeId: (nodeId) =>
      set({
        architectureFocusNodeId: nodeId && nodeId !== "system" ? nodeId : null,
      }),
    setLayoutDirection: (direction) => set({ layoutDirection: direction }),
    setEdgeFilter: (mode) => set({ edgeFilter: mode }),
    clearError: () => set({ error: null }),

    handleWsEvent: (event) => {
      switch (event.type) {
        case "pong":
          return;

        case "project.snapshot":
        case "project.updated": {
          set((state) => {
            const nextRootCollapsed = resolveNextRootCollapsed(
              state.activeProject,
              event.project,
              state.rootCollapsed,
            );
            return {
              activeProject: withRootCollapseState(
                event.project,
                nextRootCollapsed,
              ),
              projects: upsertProjectSummary(state.projects, event.project),
              rootCollapsed: nextRootCollapsed,
              selectedNodeId: resolveSelectedNodeId(
                event.project,
                state.selectedNodeId,
              ),
              architectureFocusNodeId: resolveArchitectureFocusNodeId(
                event.project,
                state.architectureFocusNodeId,
              ),
              runningNodeIds: deriveRunningNodeIds(event.project.promptHistory),
            };
          });
          return;
        }

        case "staging.updated": {
          set((state) => {
            if (!state.activeProject) return state;
            const nextProject: Project = {
              ...state.activeProject,
              stagedChanges: event.stagedChanges,
            };
            const nextRootCollapsed = resolveNextRootCollapsed(
              state.activeProject,
              nextProject,
              state.rootCollapsed,
            );
            return {
              activeProject: withRootCollapseState(
                nextProject,
                nextRootCollapsed,
              ),
              projects: upsertProjectSummary(state.projects, nextProject),
              rootCollapsed: nextRootCollapsed,
              architectureFocusNodeId: resolveArchitectureFocusNodeId(
                nextProject,
                state.architectureFocusNodeId,
              ),
            };
          });
          return;
        }

        case "agent.turn_started": {
          set((state) => {
            const nextRunning = {
              ...state.runningNodeIds,
              [event.nodeId]: true,
            };
            if (!state.activeProject) {
              return { runningNodeIds: nextRunning, error: null };
            }

            const startedEntry: PromptEntry = event.entry ?? {
              id: event.entryId,
              nodeId: event.nodeId,
              sessionScope: event.sessionScope ?? event.nodeId,
              prompt: event.prompt ?? "",
              response: "",
              thoughts: "",
              toolCalls: [],
              status: "running",
              error: null,
              createdAt: event.createdAt ?? new Date().toISOString(),
            };

            const promptText = startedEntry.prompt.trim();
            const nextNodes =
              promptText.length > 0
                ? state.activeProject.nodes.map((node) =>
                    node.id === event.nodeId
                      ? { ...node, prompt: promptText }
                      : node,
                  )
                : state.activeProject.nodes;

            const nextHistory = upsertPromptEntry(
              state.activeProject.promptHistory,
              startedEntry.id,
              startedEntry.nodeId,
              () => startedEntry,
              startedEntry,
            );

            return {
              error: null,
              runningNodeIds: nextRunning,
              activeProject: {
                ...state.activeProject,
                nodes: nextNodes,
                promptHistory: nextHistory,
              },
            };
          });
          return;
        }

        case "agent.chunk": {
          set((state) => {
            const nextRunning = {
              ...state.runningNodeIds,
              [event.nodeId]: true,
            };
            if (!state.activeProject) {
              return { runningNodeIds: nextRunning };
            }

            const nextHistory = upsertPromptEntry(
              state.activeProject.promptHistory,
              event.entryId,
              event.nodeId,
              (existing) => ({
                ...existing,
                response: existing.response + event.text,
              }),
            );

            return {
              runningNodeIds: nextRunning,
              activeProject: {
                ...state.activeProject,
                promptHistory: nextHistory,
              },
            };
          });
          return;
        }

        case "agent.thought": {
          set((state) => {
            const nextRunning = {
              ...state.runningNodeIds,
              [event.nodeId]: true,
            };
            if (!state.activeProject) {
              return { runningNodeIds: nextRunning };
            }

            const nextHistory = upsertPromptEntry(
              state.activeProject.promptHistory,
              event.entryId,
              event.nodeId,
              (existing) => ({
                ...existing,
                thoughts: existing.thoughts + event.text,
              }),
            );

            return {
              runningNodeIds: nextRunning,
              activeProject: {
                ...state.activeProject,
                promptHistory: nextHistory,
              },
            };
          });
          return;
        }

        case "agent.tool_call": {
          set((state) => {
            const nextRunning = {
              ...state.runningNodeIds,
              [event.nodeId]: true,
            };
            if (!state.activeProject) {
              return { runningNodeIds: nextRunning };
            }

            const nextHistory = upsertPromptEntry(
              state.activeProject.promptHistory,
              event.entryId,
              event.nodeId,
              (existing) => ({
                ...existing,
                toolCalls: upsertToolCall(existing.toolCalls, event.toolCall),
              }),
            );

            return {
              runningNodeIds: nextRunning,
              activeProject: {
                ...state.activeProject,
                promptHistory: nextHistory,
              },
            };
          });
          return;
        }

        case "agent.turn_finished": {
          set((state) => {
            if (!state.activeProject) {
              return {
                runningNodeIds: removeRunningNode(
                  state.runningNodeIds,
                  event.nodeId,
                ),
                error:
                  event.status === "error" && event.error
                    ? event.error
                    : state.error,
              };
            }

            const nextHistory = upsertPromptEntry(
              state.activeProject.promptHistory,
              event.entryId,
              event.nodeId,
              (existing) =>
                event.entry
                  ? event.entry
                  : {
                      ...existing,
                      status: event.status,
                      error:
                        event.error !== undefined ? event.error : existing.error,
                    },
              {
                status: event.status,
                error: event.error ?? null,
              },
            );

            const stillRunning = nextHistory.some(
              (entry) =>
                entry.nodeId === event.nodeId && entry.status === "running",
            );
            const nextRunning = stillRunning
              ? state.runningNodeIds
              : removeRunningNode(state.runningNodeIds, event.nodeId);

            return {
              activeProject: {
                ...state.activeProject,
                promptHistory: nextHistory,
              },
              runningNodeIds: nextRunning,
              error:
                event.status === "error" && event.error
                  ? event.error
                  : state.error,
            };
          });
          return;
        }

        case "agent.error": {
          const message = event.message || event.error || "Agent error";
          set((state) => {
            let nextProject = state.activeProject;
            if (nextProject && event.entryId) {
              const targetEntryId = event.entryId;
              nextProject = {
                ...nextProject,
                promptHistory: nextProject.promptHistory.map((entry) =>
                  entry.id === targetEntryId
                    ? { ...entry, status: "error", error: message }
                    : entry,
                ),
              };
            }

            const nextRunning = event.nodeId
              ? removeRunningNode(state.runningNodeIds, event.nodeId)
              : {};

            return {
              error: message,
              activeProject: nextProject,
              runningNodeIds: nextRunning,
            };
          });
          return;
        }
      }
    },

    disconnect: () => {
      connectionEpoch += 1;
      loadProjectsEpoch += 1;
      closeActiveSocket();
      set({ wsStatus: "disconnected", runningNodeIds: {} });
    },
  };
});
