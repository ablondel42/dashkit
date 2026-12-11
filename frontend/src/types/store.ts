/** Shared Zustand state interface, updater types, and socket bridge contract. */

import type { StoreApi } from "zustand";
import type {
  ApplyStagedMode,
  ApplyStagedResponse,
  CockpitTab,
  CreateNodeInput,
  CreateProjectInput,
  DiagramViewId,
  EdgeFilterMode,
  EdgeKind,
  LayoutDirection,
  Project,
  ProjectSummary,
  StagedStatus,
  UpdateNodeInput,
  UpdateProjectInput,
  WsClientCommand,
  WsConnectionStatus,
  WsServerEvent,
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
  handleWsEvent: (event: WsServerEvent) => void;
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
