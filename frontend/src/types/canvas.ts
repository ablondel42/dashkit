import type { Edge, Node } from "@xyflow/react";
import type { CockpitEdgeData, CockpitNodeData } from "@/types/cockpit";
import type {
  ArchitectureBreadcrumb,
  NodeEntranceSchedule,
} from "@/types/layout";

export type CockpitFlowNode = Node<CockpitNodeData, "cockpit">;

export type CockpitCanvasNode = CockpitFlowNode;

export type CockpitFlowEdge = Edge<CockpitEdgeData, "routed">;

export interface FocusNeighborhood {
  targetId: string | null;
  highlightedNodeIds: Set<string>;
  highlightedEdgeIds: Set<string>;
}

export interface CanvasFocusState {
  selection: FocusNeighborhood;
  hover: FocusNeighborhood;
}

export interface CanvasLayoutState {
  projectId: string | null;
  scopeKey: string | null;
  breadcrumbs: ArchitectureBreadcrumb[];
  activeRingCount: number;
  totalPreviewNodeCount: number;
  nodes: CockpitCanvasNode[];
  edges: CockpitFlowEdge[];
}

export interface ArchEntranceEntry {
  schedule: NodeEntranceSchedule;
  completedAtMs: number;
}

export interface ArchEntranceTracker {
  scopeKey: string;
  ringEntriesById: Map<string, ArchEntranceEntry>;
}

export interface ArchEntranceCommit {
  scopeKey: string;
  ringSchedulesById: Map<string, NodeEntranceSchedule>;
}

export interface CanvasLayoutRunResult {
  nodes: CockpitCanvasNode[];
  edges: CockpitFlowEdge[];
  fitSignature: string;
  viewScopeKey: string;
  breadcrumbs: ArchitectureBreadcrumb[];
  activeRingCount: number;
  totalPreviewNodeCount: number;
  skipLayerDelays?: boolean;
  archEntranceCommit: ArchEntranceCommit | null;
}
