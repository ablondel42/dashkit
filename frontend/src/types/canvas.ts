import type { Edge, Node } from "@xyflow/react";
import type {
  CockpitEdgeData,
  CockpitNodeData,
  MiniSatelliteNodeData,
} from "@/types/cockpit";
import type {
  ArchitectureBreadcrumb,
  SatelliteEntranceSchedule,
} from "@/types/layout";

export type CockpitFlowNode = Node<CockpitNodeData, "cockpit">;

export type MiniSatelliteFlowNode = Node<
  MiniSatelliteNodeData,
  "miniSatellite"
>;

export type CockpitCanvasNode =
  | CockpitFlowNode
  | MiniSatelliteFlowNode;

export type CockpitFlowEdge = Edge<CockpitEdgeData, "routed">;

export interface FocusNeighborhood {
  targetId: string | null;
  highlightedNodeIds: Set<string>;
  highlightedEdgeIds: Set<string>;
  subtleHighlightedNodeIds: Set<string>;
  subtleHighlightedEdgeIds: Set<string>;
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
  nodes: CockpitCanvasNode[];
  edges: CockpitFlowEdge[];
}

export interface ArchEntranceEntry {
  schedule: SatelliteEntranceSchedule;
  completedAtMs: number;
}

export interface ArchEntranceTracker {
  scopeKey: string;
  parentVisibleAtById: Map<string, number>;
  ringEntriesById: Map<string, ArchEntranceEntry>;
  satelliteEntriesById: Map<string, ArchEntranceEntry>;
}

export interface ArchEntranceCommit {
  scopeKey: string;
  parentVisibleDurationById: Map<string, number>;
  ringSchedulesById: Map<string, SatelliteEntranceSchedule>;
  satelliteSchedulesById: Map<string, SatelliteEntranceSchedule>;
}

export interface CanvasLayoutRunResult {
  nodes: CockpitCanvasNode[];
  edges: CockpitFlowEdge[];
  fitSignature: string;
  viewScopeKey: string;
  breadcrumbs: ArchitectureBreadcrumb[];
  activeRingCount: number;
  skipLayerDelays?: boolean;
  archEntranceCommit: ArchEntranceCommit | null;
}
