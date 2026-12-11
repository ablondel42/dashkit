/** Shared React Flow canvas node, edge, focus, layout, and entrance types. */

import type { Edge, Node } from "@xyflow/react";
import type {
  CockpitEdgeData,
  CockpitNodeData,
  MiniSatelliteNodeData,
  SystemBoundaryNodeData,
} from "@/types/cockpit";
import type {
  ArchitectureBreadcrumb,
  SatelliteEntranceSchedule,
} from "@/types/layout";

/** React Flow node wrapping a primary cockpit system or component card. */
export type CockpitFlowNode = Node<CockpitNodeData, "cockpit">;

/** React Flow node wrapping a system boundary frame container. */
export type SystemBoundaryFlowNode = Node<
  SystemBoundaryNodeData,
  "systemBoundary"
>;

/** React Flow node wrapping a compact satellite badge around a ring node. */
export type MiniSatelliteFlowNode = Node<
  MiniSatelliteNodeData,
  "miniSatellite"
>;

/** Union of all node variants rendered on the React Flow cockpit canvas. */
export type CockpitCanvasNode =
  | CockpitFlowNode
  | SystemBoundaryFlowNode
  | MiniSatelliteFlowNode;

/** React Flow edge rendered through Dashkit's custom RoutedEdge component. */
export type CockpitFlowEdge = Edge<CockpitEdgeData, "routed">;

/** Highlighted direct and subtle neighbor sets for a focused or hovered node. */
export interface FocusNeighborhood {
  targetId: string | null;
  highlightedNodeIds: Set<string>;
  highlightedEdgeIds: Set<string>;
  subtleHighlightedNodeIds: Set<string>;
  subtleHighlightedEdgeIds: Set<string>;
}

/** Combined selection and hover highlight neighborhoods for the active canvas. */
export interface CanvasFocusState {
  selection: FocusNeighborhood;
  hover: FocusNeighborhood;
}

/** Active positioned canvas graph and Architecture navigation metadata. */
export interface CanvasLayoutState {
  projectId: string | null;
  scopeKey: string | null;
  breadcrumbs: ArchitectureBreadcrumb[];
  activeRingCount: number;
  nodes: CockpitCanvasNode[];
  edges: CockpitFlowEdge[];
}

/** Scheduled entrance window paired with its monotonic completion timestamp. */
export interface ArchEntranceEntry {
  schedule: SatelliteEntranceSchedule;
  completedAtMs: number;
}

/** Tracks active entrance completion times across incremental same-scope updates. */
export interface ArchEntranceTracker {
  scopeKey: string;
  parentVisibleAtById: Map<string, number>;
  ringEntriesById: Map<string, ArchEntranceEntry>;
  satelliteEntriesById: Map<string, ArchEntranceEntry>;
}

/** Pending Architecture entrance timing data awaiting DOM measurement readiness. */
export interface ArchEntranceCommit {
  scopeKey: string;
  parentVisibleDurationById: Map<string, number>;
  ringSchedulesById: Map<string, SatelliteEntranceSchedule>;
  satelliteSchedulesById: Map<string, SatelliteEntranceSchedule>;
}

/** Completed async layout calculation payload ready for canvas state commit. */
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
