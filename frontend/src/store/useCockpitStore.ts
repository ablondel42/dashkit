import { create } from "zustand";
import { CockpitSocket } from "@/lib/api";
import { buildPreviewGraph } from "@/lib/layout/preview";
import { createAgentActions } from "@/store/actions/agent-actions";
import { createGraphActions } from "@/store/actions/graph-actions";
import { createProjectActions } from "@/store/actions/project-actions";
import { createPromptActions } from "@/store/actions/prompt-actions";
import { createStagingActions } from "@/store/actions/staging-actions";
import { findRootNode } from "@/store/helpers";
import { createWsEventDispatcher } from "@/store/ws-handler";
import type { CockpitState, StoreSocketBridge } from "@/types/store";

let activeSocket: CockpitSocket | null = null;
let connectionEpoch = 0;
let loadProjectsEpoch = 0;

function closeActiveSocket(): void {
  if (activeSocket) {
    activeSocket.close();
    activeSocket = null;
  }
}

export const useCockpitStore = create<CockpitState>((set, get) => {
  const wsDispatcher = createWsEventDispatcher(set);

  const bridge: StoreSocketBridge = {
    attachProjectSocket: (projectId, epoch) => {
      closeActiveSocket();
      wsDispatcher.reset();
      activeSocket = new CockpitSocket({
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
    activeTab: "inspector",
    leftPanelOpen: true,
    bottomPanelOpen: true,
    rightPanelOpen: true,
    expandNodePanelsRequestId: 0,
    focusPromptRequestId: 0,
    panelToggleRequest: null,
    diagramView: "architecture",
    architectureFocusNodeId: null,
    architectureExpandedAll: false,
    flowFocusNodeId: null,
    showFlowArrowheads: true,
    showFlowEdgeLabels: false,
    componentsLayoutMode: "radial",
    componentsLayoutDirection: "DOWN",
    flowLayoutMode: "radial",
    flowLayoutDirection: "DOWN",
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
    ...createStagingActions(set, get),
    ...createPromptActions(set, get, bridge),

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
    requestFocusPrompt: () =>
      set((state) => ({
        focusPromptRequestId: state.focusPromptRequestId + 1,
      })),
    requestTogglePanel: (panel) =>
      set((state) => ({
        panelToggleRequest: {
          panel,
          seq: (state.panelToggleRequest?.seq ?? 0) + 1,
        },
      })),
    setDiagramView: (view) =>
      set({ diagramView: view, canvasFocusNodeId: null }),
    setArchitectureFocusNodeId: (nodeId) =>
      set((state) => {
        if (!nodeId) {
          return {
            architectureFocusNodeId: null,
            architectureExpandedAll: false,
            canvasFocusNodeId: null,
          };
        }
        const project = state.activeProject;
        if (project) {
          const preview = buildPreviewGraph(
            project.nodes,
            project.edges,
            project.stagedChanges,
          );
          const root = findRootNode(preview.nodes);
          if (root && root.id === nodeId) {
            return {
              architectureFocusNodeId: null,
              architectureExpandedAll: false,
              canvasFocusNodeId: null,
            };
          }
        }
        return {
          architectureFocusNodeId: nodeId,
          architectureExpandedAll: false,
          canvasFocusNodeId: null,
        };
      }),
    setArchitectureExpandedAll: (expanded) =>
      set({
        architectureExpandedAll: expanded,
        architectureFocusNodeId: null,
        selectedNodeId: null,
        canvasFocusNodeId: null,
      }),
    setFlowFocusNodeId: (nodeId) =>
      set({
        flowFocusNodeId: nodeId,
        canvasFocusNodeId: nodeId,
      }),
    setShowFlowArrowheads: (show) => set({ showFlowArrowheads: show }),
    setShowFlowEdgeLabels: (show) => set({ showFlowEdgeLabels: show }),
    setComponentsLayoutMode: (mode) => set({ componentsLayoutMode: mode }),
    setComponentsLayoutDirection: (direction) =>
      set({ componentsLayoutDirection: direction }),
    setFlowLayoutMode: (mode) => set({ flowLayoutMode: mode }),
    setFlowLayoutDirection: (direction) =>
      set({ flowLayoutDirection: direction }),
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
