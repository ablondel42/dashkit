import type { StoreApi } from "zustand";
import type { Agent, AgentEditorSection, CreateAgentInput } from "@/types/agents";
import type { CanvasView, LayoutDirection, LayoutMode } from "@/types/canvas";
import type { ApplyChangesResponse, ChangeStatus } from "@/types/changes";
import type { QuestionAnswer } from "@/types/chat";
import type { CreateProjectInput, Project, ProjectSummary } from "@/types/project";
import type { WsClientCommand, WsConnectionStatus } from "@/types/ws";

export interface SendMessageOptions {
  answeredEntryId?: string;
  questionAnswers?: QuestionAnswer[];
}

export type WorkspacePanelId = "left" | "bottom" | "right";

export type SidebarTab = "hierarchy" | "connections" | "changes" | "agents";

interface PanelToggleRequest {
  panel: WorkspacePanelId;
  seq: number;
}

export interface WorkspaceState {
  projects: ProjectSummary[];
  activeProject: Project | null;
  loading: boolean;
  error: string | null;
  wsStatus: WsConnectionStatus;
  selectedNodeId: string | null;
  canvasFocusNodeId: string | null;
  activeTab: SidebarTab;
  leftPanelOpen: boolean;
  bottomPanelOpen: boolean;
  rightPanelOpen: boolean;
  expandNodePanelsRequestId: number;
  focusChatRequestId: number;
  panelToggleRequest: PanelToggleRequest | null;
  canvasView: CanvasView;
  hierarchyFocusNodeId: string | null;
  hierarchyExpandedAll: boolean;
  connectionsFocusNodeId: string | null;
  showConnectionArrowheads: boolean;
  showConnectionLabels: boolean;
  hierarchyLayoutMode: LayoutMode;
  hierarchyLayoutDirection: LayoutDirection;
  connectionsLayoutMode: LayoutMode;
  connectionsLayoutDirection: LayoutDirection;
  runningNodeIds: Record<string, boolean>;
  clearedContextMarkers: Record<string, string>;
  agents: Agent[];
  agentsLoading: boolean;
  selectedAgentId: string | null;
  selectedAgentSection: AgentEditorSection;
  selectedSkillId: string | null;
  agentEditorOpen: boolean;
  agentDraft: Agent | null;
  agentSaving: boolean;

  loadAgents: () => Promise<void>;
  selectAgent: (agentId: string) => void;
  selectAgentSection: (
    section: AgentEditorSection,
    skillId?: string | null,
  ) => void;
  setAgentEditorOpen: (open: boolean) => void;
  updateAgentDraft: (updater: (draft: Agent) => Agent) => void;
  saveAgentDraft: () => Promise<boolean>;
  discardAgentDraft: () => void;
  createAgent: (input: CreateAgentInput) => Promise<Agent | null>;
  duplicateAgent: (agentId: string, name?: string) => Promise<Agent | null>;
  deleteAgent: (agentId: string) => Promise<boolean>;
  resetAgent: (agentId: string) => Promise<boolean>;
  setProjectAgent: (agentId: string) => Promise<boolean>;
  resetProjectSession: () => Promise<boolean>;

  loadProjects: () => Promise<void>;
  selectProject: (projectId: string) => Promise<void>;
  createProject: (input?: CreateProjectInput) => Promise<Project | null>;
  deleteProject: (projectId: string) => Promise<void>;
  toggleCollapseNode: (nodeId: string) => Promise<void>;
  sendMessage: (
    nodeId: string | null,
    prompt: string,
    isolatedSession?: boolean,
    options?: SendMessageOptions,
  ) => boolean;
  proceedWithPlan: (
    planId: string,
    nodeId: string | null,
    isolatedSession?: boolean,
  ) => boolean;
  exitPlanMode: () => Promise<boolean>;
  applyReconciliation: (reconciliationId: string) => Promise<boolean>;
  revertReconciliation: (reconciliationId: string) => Promise<boolean>;
  cancelMessage: (nodeId?: string | null, isolatedSession?: boolean) => boolean;
  revertMessage: (messageId: string) => Promise<boolean>;
  clearNodeContext: (nodeId: string) => Promise<boolean>;
  setChangeStatus: (changeId: string, status: ChangeStatus) => Promise<void>;
  setChangesStatus: (
    changeIds: string[],
    status: ChangeStatus,
  ) => Promise<void>;
  acceptChange: (changeId: string) => Promise<ApplyChangesResponse | null>;
  acceptChanges: (changeIds: string[]) => Promise<ApplyChangesResponse | null>;
  applyChanges: () => Promise<ApplyChangesResponse | null>;
  discardChanges: () => Promise<void>;
  setSelectedNodeId: (
    nodeId: string | null,
    options?: { focusCanvas?: boolean },
  ) => void;
  setActiveTab: (tab: SidebarTab) => void;
  setLeftPanelOpen: (open: boolean) => void;
  setBottomPanelOpen: (open: boolean) => void;
  setRightPanelOpen: (open: boolean) => void;
  requestExpandNodePanels: () => void;
  requestFocusChat: () => void;
  requestTogglePanel: (panel: WorkspacePanelId) => void;
  setCanvasView: (view: CanvasView) => void;
  setHierarchyFocusNodeId: (nodeId: string | null) => void;
  setHierarchyExpandedAll: (expanded: boolean) => void;
  setConnectionsFocusNodeId: (nodeId: string | null) => void;
  setShowConnectionArrowheads: (show: boolean) => void;
  setShowConnectionLabels: (show: boolean) => void;
  setHierarchyLayoutMode: (mode: LayoutMode) => void;
  setHierarchyLayoutDirection: (direction: LayoutDirection) => void;
  setConnectionsLayoutMode: (mode: LayoutMode) => void;
  setConnectionsLayoutDirection: (direction: LayoutDirection) => void;
  clearError: () => void;
  disconnect: () => void;
}

export type WorkspaceSet = StoreApi<WorkspaceState>["setState"];

export type WorkspaceGet = StoreApi<WorkspaceState>["getState"];

export interface StoreSocketBridge {
  attachProjectSocket: (projectId: string, epoch: number) => void;
  closeActiveSocket: () => void;
  sendCommand: (command: WsClientCommand) => boolean;
  nextConnectionEpoch: () => number;
  getConnectionEpoch: () => number;
  nextLoadProjectsEpoch: () => number;
  getLoadProjectsEpoch: () => number;
}
