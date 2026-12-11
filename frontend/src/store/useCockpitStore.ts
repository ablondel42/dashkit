/** Zustand store for Dashkit projects, graph edits, staging review, and live WS events. */

import { create } from "zustand";
import { CockpitSocket } from "@/lib/api";
import { createGraphActions } from "@/store/actions/graph-actions";
import { createProjectActions } from "@/store/actions/project-actions";
import { createPromptActions } from "@/store/actions/prompt-actions";
import { createStagingActions } from "@/store/actions/staging-actions";
import { createWsEventDispatcher } from "@/store/ws-handler";
import type { CockpitState, StoreSocketBridge } from "@/types/store";

let activeSocket: CockpitSocket | null = null;
let connectionEpoch = 0;
let loadProjectsEpoch = 0;

/** Close the currently open project WebSocket instance if any. */
function closeActiveSocket(): void {
  if (activeSocket) {
    activeSocket.close();
    activeSocket = null;
  }
}

/** Zustand store entry point for Dashkit UI components and hooks. */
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
    panelToggleRequest: null,
    diagramView: "architecture",
    architectureFocusNodeId: null,
    layoutDirection: "DOWN",
    edgeFilter: "all",
    runningNodeIds: {},
    clearedContextMarkers: {},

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
      set({
        architectureFocusNodeId: nodeId && nodeId !== "system" ? nodeId : null,
        canvasFocusNodeId: null,
      }),
    setLayoutDirection: (direction) => set({ layoutDirection: direction }),
    setEdgeFilter: (mode) => set({ edgeFilter: mode }),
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
