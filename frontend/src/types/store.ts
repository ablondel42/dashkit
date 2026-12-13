import type { StoreApi } from "zustand";
import type {
  ApplyStagedResponse,
  CockpitTab,
  CreateProjectInput,
  DiagramViewId,
  LayoutDirection,
  LayoutMode,
  Project,
  ProjectSummary,
  QuestionAnswer,
  StagedStatus,
  WsClientCommand,
  WsConnectionStatus,
} from "@/types/cockpit";

export interface SendPromptOptions {
  answeredEntryId?: string;
  questionAnswers?: QuestionAnswer[];
}

export type WorkspacePanelId = "left" | "bottom" | "right";

interface PanelToggleRequest {
  panel: WorkspacePanelId;
  seq: number;
}

export interface CockpitState {
  projects: ProjectSummary[];
  activeProject: Project | null;
  loading: boolean;
  error: string | null;
  wsStatus: WsConnectionStatus;
  selectedNodeId: string | null;
  canvasFocusNodeId: string | null;
  activeTab: CockpitTab;
  leftPanelOpen: boolean;
  bottomPanelOpen: boolean;
  rightPanelOpen: boolean;
  expandNodePanelsRequestId: number;
  focusPromptRequestId: number;
  panelToggleRequest: PanelToggleRequest | null;
  diagramView: DiagramViewId;
  architectureFocusNodeId: string | null;
  architectureExpandedAll: boolean;
  flowFocusNodeId: string | null;
  showFlowArrowheads: boolean;
  showFlowEdgeLabels: boolean;
  componentsLayoutMode: LayoutMode;
  componentsLayoutDirection: LayoutDirection;
  flowLayoutMode: LayoutMode;
  flowLayoutDirection: LayoutDirection;
  runningNodeIds: Record<string, boolean>;
  clearedContextMarkers: Record<string, string>;

  loadProjects: () => Promise<void>;
  selectProject: (projectId: string) => Promise<void>;
  createProject: (input?: CreateProjectInput) => Promise<Project | null>;
  deleteProject: (projectId: string) => Promise<void>;
  toggleCollapseNode: (nodeId: string) => Promise<void>;
  sendPrompt: (
    nodeId: string | null,
    prompt: string,
    isolatedSession?: boolean,
    options?: SendPromptOptions,
  ) => boolean;
  proceedWithPlan: (
    planId: string,
    nodeId: string | null,
    isolatedSession?: boolean,
  ) => boolean;
  exitPlanMode: () => Promise<boolean>;
  applyReconciliation: (reconciliationId: string) => Promise<boolean>;
  revertReconciliation: (reconciliationId: string) => Promise<boolean>;
  cancelPrompt: (nodeId?: string | null, isolatedSession?: boolean) => boolean;
  revertPrompt: (entryId: string) => Promise<boolean>;
  clearNodeContext: (nodeId: string) => Promise<boolean>;
  setStagedStatus: (changeId: string, status: StagedStatus) => Promise<void>;
  setStagedChangesStatus: (
    changeIds: string[],
    status: StagedStatus,
  ) => Promise<void>;
  acceptStagedChange: (changeId: string) => Promise<ApplyStagedResponse | null>;
  acceptStagedChanges: (
    changeIds: string[],
  ) => Promise<ApplyStagedResponse | null>;
  applyStaged: () => Promise<ApplyStagedResponse | null>;
  discardStaged: () => Promise<void>;
  setSelectedNodeId: (
    nodeId: string | null,
    options?: { focusCanvas?: boolean },
  ) => void;
  setActiveTab: (tab: CockpitTab) => void;
  setLeftPanelOpen: (open: boolean) => void;
  setBottomPanelOpen: (open: boolean) => void;
  setRightPanelOpen: (open: boolean) => void;
  requestExpandNodePanels: () => void;
  requestFocusPrompt: () => void;
  requestTogglePanel: (panel: WorkspacePanelId) => void;
  setDiagramView: (view: DiagramViewId) => void;
  setArchitectureFocusNodeId: (nodeId: string | null) => void;
  setArchitectureExpandedAll: (expanded: boolean) => void;
  setFlowFocusNodeId: (nodeId: string | null) => void;
  setShowFlowArrowheads: (show: boolean) => void;
  setShowFlowEdgeLabels: (show: boolean) => void;
  setComponentsLayoutMode: (mode: LayoutMode) => void;
  setComponentsLayoutDirection: (direction: LayoutDirection) => void;
  setFlowLayoutMode: (mode: LayoutMode) => void;
  setFlowLayoutDirection: (direction: LayoutDirection) => void;
  clearError: () => void;
  disconnect: () => void;
}

export type CockpitSet = StoreApi<CockpitState>["setState"];

export type CockpitGet = StoreApi<CockpitState>["getState"];

export interface StoreSocketBridge {
  attachProjectSocket: (projectId: string, epoch: number) => void;
  closeActiveSocket: () => void;
  sendCommand: (command: WsClientCommand) => boolean;
  nextConnectionEpoch: () => number;
  getConnectionEpoch: () => number;
  nextLoadProjectsEpoch: () => number;
  getLoadProjectsEpoch: () => number;
}
