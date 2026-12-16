import type { Edge, Node, Position } from "@xyflow/react";
import type { ChangeKind } from "@/types/changes";
import type {
  GraphEdge,
  GraphNode,
  NodeKind,
  ProjectedEdge,
  ProjectedNode,
} from "@/types/project";

export type CanvasView = "hierarchy" | "connections";
export type LayoutDirection = "DOWN" | "RIGHT";
export type LayoutMode = "radial" | "tree";

export interface EdgeRoutePoint {
  x: number;
  y: number;
}

export interface EdgeRouteData {
  points: EdgeRoutePoint[];
  sourceOrigin: EdgeRoutePoint;
  targetOrigin: EdgeRoutePoint;
}

export interface CanvasNodeData extends Record<string, unknown> {
  node: GraphNode;
  canvasView?: CanvasView;
  directChildCount?: number;
  internalChildCount?: number;
  isFocusedSubtreeRoot?: boolean;
  isConnectionsFocusCenter?: boolean;
  isAncestor?: boolean;
  parentFocusId?: string | null;
  parentFocusName?: string;
  hiddenDescendantCount: number;
  hasChildren?: boolean;
  isRunning: boolean;
  changeState: ChangeKind | null;
  pendingChangeId?: string | null;
  layoutDirection: LayoutDirection;
  highlighted?: boolean;
  selectionHighlighted?: boolean;
  isFocusTarget?: boolean;
  entranceKey?: string;
  entranceReady?: boolean;
  suppressEntrance?: boolean;
  entranceDelayMs?: number;
  entranceDurationMs?: number;
  entranceOffset?: EdgeRoutePoint;
}

export interface CanvasEdgeData extends Record<string, unknown> {
  edge: GraphEdge;
  changeState: ChangeKind | null;
  route?: EdgeRouteData | null;
  edgeStyle?: "orthogonal" | "straight";
  bidirectional?: boolean;
  parallelIndex?: number;
  parallelCount?: number;
  showArrowhead?: boolean;
  showLabel?: boolean;
  highlighted?: boolean;
  selectionHighlighted?: boolean;
  entranceKey?: string;
  entranceReady?: boolean;
  suppressEntrance?: boolean;
  entranceDelayMs?: number;
  entranceDurationMs?: number;
}

export type CanvasNode = Node<CanvasNodeData, "canvas">;

export type CanvasEdge = Edge<CanvasEdgeData, "canvas">;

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
  TNode extends Node = Node<CanvasNodeData>,
  TEdge extends Edge<CanvasEdgeData> = Edge<CanvasEdgeData>,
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
  TNode extends Node<CanvasNodeData> = Node<CanvasNodeData>,
> {
  ancestorNodes?: TNode[];
  directionAngle?: number | null;
  preservedRingSchedules?: Map<string, NodeEntranceSchedule>;
  isLiveGeneration?: boolean;
  centerGapX?: number;
  centerGapY?: number;
}

export interface RadialLayoutResult<
  TNode extends Node = Node<CanvasNodeData>,
  TEdge extends Edge<CanvasEdgeData> = Edge<CanvasEdgeData>,
> extends ElkLayoutResult<TNode, TEdge> {
  ringSchedulesById: Map<string, NodeEntranceSchedule>;
}

export interface HierarchyBreadcrumb {
  id: string;
  name: string;
  kind: NodeKind;
}

export interface HierarchySlice {
  systemNode: ProjectedNode | null;
  focusNode: ProjectedNode | null;
  isSubtree: boolean;
  isExpandedAll: boolean;
  fallbackTriggered: boolean;
  breadcrumbs: HierarchyBreadcrumb[];
  ancestors: ProjectedNode[];
  ancestorEdges: ProjectedEdge[];
  directionAngle: number | null;
  containers: ProjectedNode[];
  rootHasChildren: boolean;
  directChildCountById: Map<string, number>;
  internalChildCountById: Map<string, number>;
  edges: ProjectedEdge[];
}

export interface ConnectionsOverviewSlice {
  nodes: ProjectedNode[];
  edges: ProjectedEdge[];
}

export interface ConnectionsFocusSlice {
  focusNode: ProjectedNode | null;
  neighbors: ProjectedNode[];
  edges: ProjectedEdge[];
  fallbackTriggered: boolean;
}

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
  breadcrumbs: HierarchyBreadcrumb[];
  activeRingCount: number;
  totalProjectedNodeCount: number;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export interface HierarchyEntranceEntry {
  schedule: NodeEntranceSchedule;
  completedAtMs: number;
}

export interface HierarchyEntranceTracker {
  scopeKey: string;
  ringEntriesById: Map<string, HierarchyEntranceEntry>;
}

export interface HierarchyEntranceCommit {
  scopeKey: string;
  ringSchedulesById: Map<string, NodeEntranceSchedule>;
}

export interface CanvasLayoutRunResult {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  fitSignature: string;
  viewScopeKey: string;
  breadcrumbs: HierarchyBreadcrumb[];
  activeRingCount: number;
  totalProjectedNodeCount: number;
  skipLayerDelays?: boolean;
  hierarchyEntranceCommit: HierarchyEntranceCommit | null;
}
