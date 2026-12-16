import { create } from "zustand";
import { WorkspaceSocket } from "@/lib/api";
import { buildProjectedGraph } from "@/lib/projected-graph";
import { createAgentActions } from "@/store/actions/agent-actions";
import { createChangeActions } from "@/store/actions/change-actions";
import { createChatActions } from "@/store/actions/chat-actions";
import { createGraphActions } from "@/store/actions/graph-actions";
import { createProjectActions } from "@/store/actions/project-actions";
import { findRootNode } from "@/store/helpers";
import { createWsEventDispatcher } from "@/store/ws-handler";
import type { StoreSocketBridge, WorkspaceState } from "@/types/store";

let activeSocket: WorkspaceSocket | null = null;
let connectionEpoch = 0;
let loadProjectsEpoch = 0;

function closeActiveSocket(): void {
  if (activeSocket) {
    activeSocket.close();
    activeSocket = null;
  }
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => {
  const wsDispatcher = createWsEventDispatcher(set);

  const bridge: StoreSocketBridge = {
    attachProjectSocket: (projectId, epoch) => {
      closeActiveSocket();
      wsDispatcher.reset();
      activeSocket = new WorkspaceSocket({
        projectId,
        onEvent: (event) => {
          if (epoch === connectionEpoch) {
            wsDispatcher.dispatch(event);
          }
        },
        onStatusChange: (status) => {
          if (epoch === connectionEpoch) {
            set({ wsStatus: status });
          }
        },
      });
    },
    closeActiveSocket: () => {
      wsDispatcher.reset();
      closeActiveSocket();
    },
    sendCommand: (command) => activeSocket?.send(command) ?? false,
    nextConnectionEpoch: () => {
      connectionEpoch += 1;
      return connectionEpoch;
    },
    getConnectionEpoch: () => connectionEpoch,
    nextLoadProjectsEpoch: () => {
      loadProjectsEpoch += 1;
      return loadProjectsEpoch;
    },
    getLoadProjectsEpoch: () => loadProjectsEpoch,
  };

  return {
    projects: [],
    activeProject: null,
    loading: false,
    error: null,
    wsStatus: "disconnected",
    selectedNodeId: null,
    canvasFocusNodeId: null,
    activeTab: "hierarchy",
    leftPanelOpen: true,
    bottomPanelOpen: true,
    rightPanelOpen: true,
    expandNodePanelsRequestId: 0,
    focusChatRequestId: 0,
    panelToggleRequest: null,
    canvasView: "hierarchy",
    hierarchyFocusNodeId: null,
    hierarchyExpandedAll: false,
    connectionsFocusNodeId: null,
    showConnectionArrowheads: true,
    showConnectionLabels: false,
    hierarchyLayoutMode: "radial",
    hierarchyLayoutDirection: "DOWN",
    connectionsLayoutMode: "radial",
    connectionsLayoutDirection: "DOWN",
    runningNodeIds: {},
    clearedContextMarkers: {},
    agents: [],
    agentsLoading: false,
    selectedAgentId: null,
    selectedAgentSection: "system",
    selectedSkillId: null,
    agentEditorOpen: false,
    agentDraft: null,
    agentSaving: false,

    ...createAgentActions(set, get),
    ...createProjectActions(set, get, bridge),
    ...createGraphActions(set, get),
    ...createChangeActions(set, get),
    ...createChatActions(set, get, bridge),

    setSelectedNodeId: (nodeId, options) =>
      set({
        selectedNodeId: nodeId,
        canvasFocusNodeId: options?.focusCanvas ? nodeId : null,
      }),
    setActiveTab: (tab) => set({ activeTab: tab }),
    setLeftPanelOpen: (open) =>
      set((state) =>
        state.leftPanelOpen === open ? state : { leftPanelOpen: open },
      ),
    setBottomPanelOpen: (open) =>
      set((state) =>
        state.bottomPanelOpen === open ? state : { bottomPanelOpen: open },
      ),
    setRightPanelOpen: (open) =>
      set((state) =>
        state.rightPanelOpen === open ? state : { rightPanelOpen: open },
      ),
    requestExpandNodePanels: () =>
      set((state) => ({
        expandNodePanelsRequestId: state.expandNodePanelsRequestId + 1,
      })),
    requestFocusChat: () =>
      set((state) => ({
        focusChatRequestId: state.focusChatRequestId + 1,
      })),
    requestTogglePanel: (panel) =>
      set((state) => ({
        panelToggleRequest: {
          panel,
          seq: (state.panelToggleRequest?.seq ?? 0) + 1,
        },
      })),
    setCanvasView: (view) =>
      set({ canvasView: view, canvasFocusNodeId: null }),
    setHierarchyFocusNodeId: (nodeId) =>
      set((state) => {
        if (!nodeId) {
          return {
            hierarchyFocusNodeId: null,
            hierarchyExpandedAll: false,
            canvasFocusNodeId: null,
          };
        }
        const project = state.activeProject;
        if (project) {
          const projected = buildProjectedGraph(
            project.nodes,
            project.edges,
            project.pendingChanges,
          );
          const root = findRootNode(projected.nodes);
          if (root && root.id === nodeId) {
            return {
              hierarchyFocusNodeId: null,
              hierarchyExpandedAll: false,
              canvasFocusNodeId: null,
            };
          }
        }
        return {
          hierarchyFocusNodeId: nodeId,
          hierarchyExpandedAll: false,
          canvasFocusNodeId: null,
        };
      }),
    setHierarchyExpandedAll: (expanded) =>
      set({
        hierarchyExpandedAll: expanded,
        hierarchyFocusNodeId: null,
        selectedNodeId: null,
        canvasFocusNodeId: null,
      }),
    setConnectionsFocusNodeId: (nodeId) =>
      set({
        connectionsFocusNodeId: nodeId,
        canvasFocusNodeId: nodeId,
      }),
    setShowConnectionArrowheads: (show) => set({ showConnectionArrowheads: show }),
    setShowConnectionLabels: (show) => set({ showConnectionLabels: show }),
    setHierarchyLayoutMode: (mode) => set({ hierarchyLayoutMode: mode }),
    setHierarchyLayoutDirection: (direction) =>
      set({ hierarchyLayoutDirection: direction }),
    setConnectionsLayoutMode: (mode) => set({ connectionsLayoutMode: mode }),
    setConnectionsLayoutDirection: (direction) =>
      set({ connectionsLayoutDirection: direction }),
    clearError: () => set({ error: null }),

    disconnect: () => {
      bridge.nextConnectionEpoch();
      bridge.nextLoadProjectsEpoch();
      bridge.closeActiveSocket();
      set({
        wsStatus: "disconnected",
        runningNodeIds: {},
        clearedContextMarkers: {},
      });
    },
  };
});
