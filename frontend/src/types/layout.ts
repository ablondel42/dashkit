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

export interface PreviewNode extends GraphNode {
  ghostState: GhostDiffKind | null;
  stagedChangeId: string | null;
}

export interface PreviewEdge extends GraphEdge {
  ghostState: GhostDiffKind | null;
}

export interface PreviewGraph {
  nodes: PreviewNode[];
  edges: PreviewEdge[];
}

export interface CollapsedSubtreeResult<
  TNode extends GraphNode = GraphNode,
  TEdge extends GraphEdge = GraphEdge,
> {
  nodes: TNode[];
  edges: TEdge[];
  hiddenDescendantCounts: Map<string, number>;
}

export interface ElkLayoutOptions {
  direction?: LayoutDirection;
}

export interface ElkLayoutResult<
  TNode extends Node = Node<CockpitNodeData>,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
> {
  nodes: TNode[];
  edges: TEdge[];
}

export interface FloatingEdgeParams {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  sourcePos: Position;
  targetPos: Position;
}

export interface SatellitePlacement {
  dx: number;
  dy: number;
  phi: number;
}

export interface LocalBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface ViewportBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SatelliteEntranceSchedule {
  nodeDelayMs: number;
  nodeDurationMs: number;
}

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

export interface RadialLayoutResult<
  TNode extends Node = Node<CockpitNodeData>,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
> extends ElkLayoutResult<TNode, TEdge> {
  parentVisibleDurationById: Map<string, number>;
  ringSchedulesById: Map<string, SatelliteEntranceSchedule>;
  satelliteSchedulesById: Map<string, SatelliteEntranceSchedule>;
}

export interface DiagramViewMeta {
  id: DiagramViewId;
  label: string;
  shortLabel: string;
  description: string;
  supportsDirection: boolean;
  supportsEdgeFilter: boolean;
}

export interface ArchitectureBreadcrumb {
  id: string;
  name: string;
  kind: NodeKind;
}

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
