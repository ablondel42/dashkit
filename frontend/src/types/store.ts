/** Shared Zustand state interface, updater types, and socket bridge contract. */

import type { StoreApi } from "zustand";
import type {
  ApplyStagedResponse,
  CockpitTab,
  CreateNodeInput,
  CreateProjectInput,
  DiagramViewId,
  EdgeFilterMode,
  LayoutDirection,
  Project,
  ProjectSummary,
  StagedStatus,
  UpdateNodeInput,
  WsClientCommand,
  WsConnectionStatus,
} from "@/types/cockpit";

/** Complete Zustand store state and action interface for Dashkit. */
export interface CockpitState {
  projects: ProjectSummary[];
  activeProject: Project | null;
  loading: boolean;
  error: string | null;
  wsStatus: WsConnectionStatus;
  selectedNodeId: string | null;
  canvasFocusNodeId: string | null;
  activeTab: CockpitTab;
  sidePanelOpen: boolean;
  diagramView: DiagramViewId;
  architectureFocusNodeId: string | null;
  layoutDirection: LayoutDirection;
  edgeFilter: EdgeFilterMode;
  runningNodeIds: Record<string, boolean>;

  loadProjects: () => Promise<void>;
  selectProject: (projectId: string) => Promise<void>;
  createProject: (input?: CreateProjectInput) => Promise<Project | null>;
  deleteProject: (projectId: string) => Promise<void>;
  updateNode: (nodeId: string, input: UpdateNodeInput) => Promise<void>;
  addChildNode: (
    parentId: string,
    input?: Partial<CreateNodeInput>,
  ) => Promise<void>;
  deleteNode: (nodeId: string) => Promise<void>;
  toggleCollapseNode: (nodeId: string) => Promise<void>;
  deleteEdge: (edgeId: string) => Promise<void>;
  flipEdge: (edgeId: string) => Promise<void>;
  sendPrompt: (
    nodeId: string,
    prompt: string,
    isolatedSession?: boolean,
  ) => boolean;
  cancelPrompt: (nodeId?: string, isolatedSession?: boolean) => boolean;
  setStagedStatus: (changeId: string, status: StagedStatus) => Promise<void>;
  acceptStagedChange: (changeId: string) => Promise<ApplyStagedResponse | null>;
  applyStaged: () => Promise<ApplyStagedResponse | null>;
  discardStaged: () => Promise<void>;
  setSelectedNodeId: (
    nodeId: string | null,
    options?: { focusCanvas?: boolean },
  ) => void;
  setActiveTab: (tab: CockpitTab) => void;
  setSidePanelOpen: (open: boolean) => void;
  setDiagramView: (view: DiagramViewId) => void;
  setArchitectureFocusNodeId: (nodeId: string | null) => void;
  setLayoutDirection: (direction: LayoutDirection) => void;
  setEdgeFilter: (mode: EdgeFilterMode) => void;
  clearError: () => void;
  disconnect: () => void;
}

/** Typed Zustand set function for CockpitState updates. */
export type CockpitSet = StoreApi<CockpitState>["setState"];

/** Typed Zustand get function for reading current CockpitState. */
export type CockpitGet = StoreApi<CockpitState>["getState"];

/** Module-level WebSocket and async request epoch lifecycle bridge for store actions. */
export interface StoreSocketBridge {
  attachProjectSocket: (projectId: string, epoch: number) => void;
  closeActiveSocket: () => void;
  sendCommand: (command: WsClientCommand) => boolean;
  nextConnectionEpoch: () => number;
  getConnectionEpoch: () => number;
  nextLoadProjectsEpoch: () => number;
  getLoadProjectsEpoch: () => number;
}
