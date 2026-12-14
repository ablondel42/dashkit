import type { Edge, Node, Position } from "@xyflow/react";
import type {
  CockpitEdgeData,
  CockpitNodeData,
  GhostDiffKind,
  GraphEdge,
  GraphNode,
  LayoutDirection,
  NodeKind,
} from "@/types/cockpit";

export interface PreviewNode extends GraphNode {
  ghostState: GhostDiffKind | null;
  stagedChangeId: string | null;
}

export interface PreviewEdge extends GraphEdge {
  ghostState: GhostDiffKind | null;
  bidirectional?: boolean;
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
  preserveNodeOrder?: boolean;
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

export interface NodeEntranceSchedule {
  nodeDelayMs: number;
  nodeDurationMs: number;
}

export interface RadialLayoutOptions<
  TNode extends Node<CockpitNodeData> = Node<CockpitNodeData>,
> {
  ancestorNodes?: TNode[];
  directionAngle?: number | null;
  preservedRingSchedules?: Map<string, NodeEntranceSchedule>;
  isLiveGeneration?: boolean;
  centerGapX?: number;
  centerGapY?: number;
}

export interface RadialLayoutResult<
  TNode extends Node = Node<CockpitNodeData>,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
> extends ElkLayoutResult<TNode, TEdge> {
  ringSchedulesById: Map<string, NodeEntranceSchedule>;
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
  isExpandedAll: boolean;
  fallbackTriggered: boolean;
  breadcrumbs: ArchitectureBreadcrumb[];
  ancestors: PreviewNode[];
  ancestorEdges: PreviewEdge[];
  directionAngle: number | null;
  containers: PreviewNode[];
  rootHasChildren: boolean;
  directChildCountById: Map<string, number>;
  internalChildCountById: Map<string, number>;
  edges: PreviewEdge[];
}

export interface FlowOverviewProjection {
  nodes: PreviewNode[];
  edges: PreviewEdge[];
}

export interface FlowFocusProjection {
  focusNode: PreviewNode | null;
  neighbors: PreviewNode[];
  edges: PreviewEdge[];
  fallbackTriggered: boolean;
}
