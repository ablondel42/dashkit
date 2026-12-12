/** Shared layout, projection, geometry, and diagram-view metadata types. */

import type { Edge, Node, Position } from "@xyflow/react";
import type {
  CockpitEdgeData,
  CockpitNodeData,
  DiagramViewId,
  GhostDiffKind,
  GraphEdge,
  GraphNode,
  LayoutDirection,
  MiniSatelliteNodeData,
  NodeKind,
} from "@/types/cockpit";

/** Graph node annotated with an optional pending staging diff state. */
export interface PreviewNode extends GraphNode {
  ghostState: GhostDiffKind | null;
  stagedChangeId: string | null;
}

/** Graph edge annotated with an optional pending staging diff state. */
export interface PreviewEdge extends GraphEdge {
  ghostState: GhostDiffKind | null;
}

/** Projected graph nodes and edges combining committed state and staged overlays. */
export interface PreviewGraph {
  nodes: PreviewNode[];
  edges: PreviewEdge[];
}

/** Result of filtering out strict descendants beneath collapsed nodes. */
export interface CollapsedSubtreeResult<
  TNode extends GraphNode = GraphNode,
  TEdge extends GraphEdge = GraphEdge,
> {
  nodes: TNode[];
  edges: TEdge[];
  hiddenDescendantCounts: Map<string, number>;
}

/** Options for layered ELK graph computation. */
export interface ElkLayoutOptions {
  direction?: LayoutDirection;
}

/** Positioned React Flow nodes and routed edges returned by a layout pass. */
export interface ElkLayoutResult<
  TNode extends Node = Node<CockpitNodeData>,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
> {
  nodes: TNode[];
  edges: TEdge[];
}

/** Border-intersection endpoints and anchor sides for a floating Bezier edge. */
export interface FloatingEdgeParams {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  sourcePos: Position;
  targetPos: Position;
}

/** Local polar-to-Cartesian placement of a satellite badge around its parent card. */
export interface SatellitePlacement {
  dx: number;
  dy: number;
  phi: number;
}

/** Axis-aligned local bounding box relative to a node or canvas origin. */
export interface LocalBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Canvas viewport rectangle covering visible nodes. */
export interface ViewportBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Staggered entrance delay and duration for a ring node or satellite and its edge. */
export interface SatelliteEntranceSchedule {
  nodeDelayMs: number;
  nodeDurationMs: number;
}

/** Input options for computing an elliptical radial Architecture layout. */
export interface RadialLayoutOptions<
  TSatNode extends Node<MiniSatelliteNodeData> = Node<
    MiniSatelliteNodeData,
    "miniSatellite"
  >,
  TNode extends Node<CockpitNodeData> = Node<CockpitNodeData>,
> {
  satellitesByParentId?: Map<string, TSatNode[]>;
  ancestorNodes?: TNode[];
  directionAngle?: number | null;
  parentRemainingVisibleMsById?: Map<string, number>;
  preservedRingSchedules?: Map<string, SatelliteEntranceSchedule>;
  preservedSatelliteSchedules?: Map<string, SatelliteEntranceSchedule>;
  isLiveGeneration?: boolean;
}

/** Positioned radial layout result including computed per-node entrance schedules. */
export interface RadialLayoutResult<
  TNode extends Node = Node<CockpitNodeData>,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
> extends ElkLayoutResult<TNode, TEdge> {
  parentVisibleDurationById: Map<string, number>;
  ringSchedulesById: Map<string, SatelliteEntranceSchedule>;
  satelliteSchedulesById: Map<string, SatelliteEntranceSchedule>;
}

/** Metadata describing a selectable canvas diagram view mode. */
export interface DiagramViewMeta {
  id: DiagramViewId;
  label: string;
  shortLabel: string;
  description: string;
  supportsDirection: boolean;
  supportsEdgeFilter: boolean;
}

/** Breadcrumb entry tracing the focused ancestor chain in Architecture view. */
export interface ArchitectureBreadcrumb {
  id: string;
  name: string;
  kind: NodeKind;
}

/** Projected Architecture / Container ring graph centered on system or subtree focus. */
export interface ArchitectureProjection {
  systemNode: PreviewNode | null;
  focusNode: PreviewNode | null;
  isSubtree: boolean;
  fallbackTriggered: boolean;
  breadcrumbs: ArchitectureBreadcrumb[];
  ancestors: PreviewNode[];
  ancestorEdges: PreviewEdge[];
  directionAngle: number | null;
  containers: PreviewNode[];
  rootHasChildren: boolean;
  directChildCountById: Map<string, number>;
  internalChildCountById: Map<string, number>;
  directChildrenById: Map<string, PreviewNode[]>;
  satelliteEdgesByParentId: Map<string, PreviewEdge[]>;
  ancestorSiblingsById: Map<string, PreviewNode[]>;
  ancestorSatelliteEdgesById: Map<string, PreviewEdge[]>;
  edges: PreviewEdge[];
}
