import { GRAPH_DASH_ARRAY, GRAPH_STROKE_WIDTH } from "@/constants/canvas";
import { cn } from "@/lib/utils";
import type {
  CanvasFocusState,
  CanvasLayoutState,
  CanvasNode,
  CanvasEdge,
  FocusNeighborhood,
} from "@/types/canvas";
import type { CanvasEdgeData } from "@/types/canvas";
import type { ChangeKind } from "@/types/changes";

export interface EdgeVisualStyle {
  stroke: string;
  strokeDasharray: string | undefined;
  strokeWidth: number;
  opacity: number;
}

export function resolveCanvasEdgeStyle(
  data: CanvasEdgeData | undefined,
): EdgeVisualStyle {
  const isSelectionFocused = Boolean(data?.selectionHighlighted);
  const isHoverFocused = Boolean(data?.highlighted);
  const isFocused = isSelectionFocused || isHoverFocused;
  const isHierarchy = data?.edge.kind === "hierarchy";
  const changeState = data?.changeState ?? null;

  let stroke = isFocused
    ? isHierarchy
      ? "var(--foreground)"
      : "var(--primary)"
    : isHierarchy
      ? "var(--muted-foreground)"
      : "var(--primary)";
  let strokeDasharray: string | undefined = isHierarchy
    ? undefined
    : GRAPH_DASH_ARRAY;
  const strokeWidth = GRAPH_STROKE_WIDTH;
  let opacity = isSelectionFocused
    ? 1
    : isHoverFocused
      ? isHierarchy
        ? 0.9
        : 1
      : isHierarchy
        ? 0.42
        : 0.82;

  if (changeState === "added") {
    stroke = "#10b981";
    strokeDasharray = GRAPH_DASH_ARRAY;
    opacity = 1;
  } else if (changeState === "deleted") {
    stroke = "var(--destructive)";
    strokeDasharray = GRAPH_DASH_ARRAY;
    opacity = 0.55;
  }

  return { stroke, strokeDasharray, strokeWidth, opacity };
}

export function getCanvasChangeBorderStrokeClass(
  changeState: ChangeKind | null,
): string | null {
  if (changeState === "added") return "stroke-emerald-500/80";
  if (changeState === "modified") return "stroke-amber-500/80";
  if (changeState === "deleted") return "stroke-destructive/80";
  return null;
}

export function getDashedNodeBorderClassName(
  strokeClassName: string | null,
): string {
  return cn(
    "pointer-events-none absolute -top-[0.5px] -left-[0.5px] h-[calc(100%+1px)] w-[calc(100%+1px)] overflow-visible transition-colors",
    strokeClassName,
  );
}

export function getCanvasCardFrameClasses(options: {
  isRootCard: boolean;
  isConnectionsFocusCenter?: boolean;
  isAncestor: boolean;
  selected: boolean;
  isFocusTarget: boolean;
  selectionHighlighted: boolean;
  highlighted: boolean;
  changeState: ChangeKind | null;
}): string {
  const {
    isRootCard,
    isConnectionsFocusCenter = false,
    isAncestor,
    selected,
    isFocusTarget,
    selectionHighlighted,
    highlighted,
    changeState,
  } = options;

  return cn(
    "flex select-none flex-col rounded-lg border border-border bg-card text-card-foreground shadow-xs ring-0 outline-none transition-[color,background-color,border-color,box-shadow,opacity] hover:ring-0",
    (isRootCard || isConnectionsFocusCenter) &&
      !selected &&
      !isFocusTarget &&
      !selectionHighlighted &&
      !changeState &&
      "border-primary/30 shadow-sm",
    changeState === "added" &&
      "border-transparent bg-emerald-500/5 in-[.selected]:border-transparent",
    changeState === "modified" &&
      "border-transparent in-[.selected]:border-transparent",
    changeState === "deleted" &&
      "border-transparent bg-destructive/5 opacity-65 in-[.selected]:border-transparent",
    highlighted &&
      !isFocusTarget &&
      !selected &&
      !selectionHighlighted &&
      !changeState &&
      "border-foreground/25 shadow-xs",
    isFocusTarget &&
      !selected &&
      !changeState &&
      "border-foreground/40 shadow-sm",
    selected &&
      !changeState &&
      "border-foreground/85 in-[.selected]:border-foreground/85 shadow-md in-[.selected]:shadow-md",
    selected &&
      (changeState === "added" || changeState === "modified") &&
      "shadow-sm",
    isAncestor &&
      !selected &&
      !selectionHighlighted &&
      !highlighted &&
      !isFocusTarget &&
      "opacity-80 hover:opacity-100",
  );
}

export function createEmptyFocusNeighborhood(): FocusNeighborhood {
  return {
    targetId: null,
    highlightedNodeIds: new Set<string>(),
    highlightedEdgeIds: new Set<string>(),
  };
}

function collectUpstreamHierarchyPath(
  startNodeId: string,
  edges: CanvasEdge[],
  highlightedNodeIds: Set<string>,
  highlightedEdgeIds: Set<string>,
): void {
  const visited = new Set<string>([startNodeId]);
  const queue: string[] = [startNodeId];
  while (queue.length > 0) {
    const currId = queue.shift()!;
    for (const edge of edges) {
      if (
        edge.target === currId &&
        edge.data?.edge.kind === "hierarchy" &&
        !visited.has(edge.source)
      ) {
        visited.add(edge.source);
        highlightedEdgeIds.add(edge.id);
        highlightedNodeIds.add(edge.source);
        queue.push(edge.source);
      }
    }
  }
}

export function collectNodeFocusNeighborhood(
  focusNodeId: string | null,
  layoutState: CanvasLayoutState,
): FocusNeighborhood {
  if (!focusNodeId) {
    return createEmptyFocusNeighborhood();
  }

  const focusTargetNode = layoutState.nodes.find(
    (node) => node.id === focusNodeId,
  );
  if (!focusTargetNode) {
    return createEmptyFocusNeighborhood();
  }

  const highlightedNodeIds = new Set<string>([focusTargetNode.id]);
  const highlightedEdgeIds = new Set<string>();

  for (const edge of layoutState.edges) {
    if (
      edge.source === focusTargetNode.id ||
      edge.target === focusTargetNode.id
    ) {
      highlightedEdgeIds.add(edge.id);
      highlightedNodeIds.add(edge.source);
      highlightedNodeIds.add(edge.target);
    }
  }
  collectUpstreamHierarchyPath(
    focusTargetNode.id,
    layoutState.edges,
    highlightedNodeIds,
    highlightedEdgeIds,
  );

  return {
    targetId: focusTargetNode.id,
    highlightedNodeIds,
    highlightedEdgeIds,
  };
}

export function decorateDisplayNodes(
  nodes: CanvasNode[],
  options: {
    selectedNodeId: string | null;
    runningNodeIds: Record<string, boolean>;
    focusState: CanvasFocusState;
    isHierarchyEntranceReady: boolean;
    settledNodeIds?: ReadonlySet<string>;
  },
): CanvasNode[] {
  const {
    selectedNodeId,
    runningNodeIds,
    focusState,
    isHierarchyEntranceReady,
    settledNodeIds,
  } = options;

  return nodes.map((node) => {
    const isSelected = selectedNodeId === node.id;
    const isRunning = Boolean(runningNodeIds[node.id]);
    const suppressEntrance = Boolean(settledNodeIds?.has(node.id));
    const highlighted = focusState.hover.highlightedNodeIds.has(node.id);
    const isFocusTarget = focusState.hover.targetId === node.id;
    const selectionHighlighted = focusState.selection.highlightedNodeIds.has(
      node.id,
    );
    if (
      node.selected === isSelected &&
      node.data.isRunning === isRunning &&
      Boolean(node.data.highlighted) === highlighted &&
      Boolean(node.data.isFocusTarget) === isFocusTarget &&
      Boolean(node.data.selectionHighlighted) === selectionHighlighted &&
      Boolean(node.data.suppressEntrance) === suppressEntrance &&
      node.data.entranceReady === isHierarchyEntranceReady
    ) {
      return node;
    }
    return {
      ...node,
      selected: isSelected,
      data: {
        ...node.data,
        entranceReady: isHierarchyEntranceReady,
        suppressEntrance,
        isRunning,
        highlighted,
        isFocusTarget,
        selectionHighlighted,
      },
    };
  });
}

export interface NodeTreeFocusPlan {
  hierarchyFocusNodeId: string | null;
  selectedNodeId: string | null;
  focusCanvas: boolean;
}

export function resolveNodeTreeFocusPlan(
  node: { id: string; parentId: string | null },
  hasChildren: boolean,
  isExpanding: boolean,
): NodeTreeFocusPlan {
  if (!node.parentId) {
    return {
      hierarchyFocusNodeId: null,
      selectedNodeId: null,
      focusCanvas: false,
    };
  }
  const hierarchyFocusNodeId = hasChildren
    ? isExpanding
      ? node.id
      : node.parentId
    : node.parentId;
  return {
    hierarchyFocusNodeId,
    selectedNodeId: node.id,
    focusCanvas: true,
  };
}

export function decorateDisplayEdges(
  edges: CanvasEdge[],
  options: {
    focusState: CanvasFocusState;
    isHierarchyEntranceReady: boolean;
    settledEdgeIds?: ReadonlySet<string>;
    showConnectionArrowheads?: boolean;
    showConnectionLabels?: boolean;
  },
): CanvasEdge[] {
  const {
    focusState,
    isHierarchyEntranceReady,
    settledEdgeIds,
    showConnectionArrowheads = false,
    showConnectionLabels = false,
  } = options;

  return edges.map((edge) => {
    const highlighted = focusState.hover.highlightedEdgeIds.has(edge.id);
    const selectionHighlighted = focusState.selection.highlightedEdgeIds.has(
      edge.id,
    );
    const suppressEntrance = Boolean(settledEdgeIds?.has(edge.id));
    const isFlowEdge = edge.data?.edge.kind === "connection";
    const showArrowhead = isFlowEdge && showConnectionArrowheads;
    const showLabel = isFlowEdge && showConnectionLabels;
    const nextZIndex = selectionHighlighted ? 6 : highlighted ? 5 : 0;

    if (
      edge.data &&
      Boolean(edge.data.highlighted) === highlighted &&
      Boolean(edge.data.selectionHighlighted) === selectionHighlighted &&
      Boolean(edge.data.suppressEntrance) === suppressEntrance &&
      Boolean(edge.data.showArrowhead) === showArrowhead &&
      Boolean(edge.data.showLabel) === showLabel &&
      edge.data.entranceReady === isHierarchyEntranceReady &&
      (edge.zIndex ?? 0) === nextZIndex
    ) {
      return edge;
    }

    return {
      ...edge,
      zIndex: nextZIndex,
      data: edge.data
        ? {
            ...edge.data,
            entranceReady: isHierarchyEntranceReady,
            suppressEntrance,
            highlighted,
            selectionHighlighted,
            showArrowhead,
            showLabel,
          }
        : edge.data,
    };
  });
}
