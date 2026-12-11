/** Zustand store for Dashkit projects, graph edits, staging review, and live WS events. */

import { create } from "zustand";
import { CockpitSocket } from "@/lib/api";
import { createGraphActions } from "@/store/actions/graph-actions";
import { createProjectActions } from "@/store/actions/project-actions";
import { createPromptActions } from "@/store/actions/prompt-actions";
import { createStagingActions } from "@/store/actions/staging-actions";
import { applyWsServerEvent } from "@/store/ws-handler";
import type { CockpitState, StoreSocketBridge } from "@/types/store";

export type { CockpitState };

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
  const bridge: StoreSocketBridge = {
    attachProjectSocket: (projectId, epoch) => {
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
    },
    closeActiveSocket,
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
    sidePanelOpen: true,
    diagramView: "architecture",
    architectureFocusNodeId: null,
    rootCollapsed: false,
    layoutDirection: "DOWN",
    edgeFilter: "all",
    runningNodeIds: {},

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
    setSidePanelOpen: (open) => set({ sidePanelOpen: open }),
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

    handleWsEvent: (event) => applyWsServerEvent(event, set),

    disconnect: () => {
      bridge.nextConnectionEpoch();
      bridge.nextLoadProjectsEpoch();
      bridge.closeActiveSocket();
      set({ wsStatus: "disconnected", runningNodeIds: {} });
    },
  };
});
