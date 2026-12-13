import { GRAPH_DASH_ARRAY, GRAPH_STROKE_WIDTH } from "@/constants/layout";
import { cn } from "@/lib/utils";
import type {
  CanvasFocusState,
  CanvasLayoutState,
  CockpitCanvasNode,
  CockpitFlowEdge,
  FocusNeighborhood,
} from "@/types/canvas";
import type { CockpitEdgeData, GhostDiffKind } from "@/types/cockpit";

export interface EdgeVisualStyle {
  stroke: string;
  strokeDasharray: string | undefined;
  strokeWidth: number;
  opacity: number;
}

export function resolveRoutedEdgeStyle(
  data: CockpitEdgeData | undefined,
): EdgeVisualStyle {
  const isSelectionFocused = Boolean(data?.selectionHighlighted);
  const isHoverFocused = Boolean(data?.highlighted);
  const isFocused = isSelectionFocused || isHoverFocused;
  const isHierarchy = data?.edge.kind === "hierarchy";
  const ghostState = data?.ghostState ?? null;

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

  if (ghostState === "proposed") {
    stroke = "#10b981";
    strokeDasharray = GRAPH_DASH_ARRAY;
    opacity = 1;
  } else if (ghostState === "deleted") {
    stroke = "var(--destructive)";
    strokeDasharray = GRAPH_DASH_ARRAY;
    opacity = 0.55;
  }

  return { stroke, strokeDasharray, strokeWidth, opacity };
}

export function getCockpitGhostBorderStrokeClass(
  ghostState: GhostDiffKind | null,
): string | null {
  if (ghostState === "proposed") return "stroke-emerald-500/80";
  if (ghostState === "modified") return "stroke-amber-500/80";
  if (ghostState === "deleted") return "stroke-destructive/80";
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

export function getCockpitCardFrameClasses(options: {
  isRootCard: boolean;
  isFlowFocusCenter?: boolean;
  isAncestor: boolean;
  selected: boolean;
  isFocusTarget: boolean;
  selectionHighlighted: boolean;
  highlighted: boolean;
  ghostState: GhostDiffKind | null;
}): string {
  const {
    isRootCard,
    isFlowFocusCenter = false,
    isAncestor,
    selected,
    isFocusTarget,
    selectionHighlighted,
    highlighted,
    ghostState,
  } = options;

  return cn(
    "flex select-none flex-col rounded-lg border border-border bg-card text-card-foreground shadow-xs ring-0 outline-none transition-[color,background-color,border-color,box-shadow,opacity] hover:ring-0",
    (isRootCard || isFlowFocusCenter) &&
      !selected &&
      !isFocusTarget &&
      !selectionHighlighted &&
      !ghostState &&
      "border-primary/30 shadow-sm",
    ghostState === "proposed" &&
      "border-transparent bg-emerald-500/5 in-[.selected]:border-transparent",
    ghostState === "modified" &&
      "border-transparent in-[.selected]:border-transparent",
    ghostState === "deleted" &&
      "border-transparent bg-destructive/5 opacity-65 in-[.selected]:border-transparent",
    highlighted &&
      !isFocusTarget &&
      !selected &&
      !selectionHighlighted &&
      !ghostState &&
      "border-foreground/25 shadow-xs",
    isFocusTarget &&
      !selected &&
      !ghostState &&
      "border-foreground/40 shadow-sm",
    selected &&
      !ghostState &&
      "border-foreground/85 in-[.selected]:border-foreground/85 shadow-md in-[.selected]:shadow-md",
    selected &&
      (ghostState === "proposed" || ghostState === "modified") &&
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
  edges: CockpitFlowEdge[],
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
  nodes: CockpitCanvasNode[],
  options: {
    selectedNodeId: string | null;
    runningNodeIds: Record<string, boolean>;
    focusState: CanvasFocusState;
    isArchEntranceReady: boolean;
    settledNodeIds?: ReadonlySet<string>;
  },
): CockpitCanvasNode[] {
  const {
    selectedNodeId,
    runningNodeIds,
    focusState,
    isArchEntranceReady,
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
      node.data.entranceReady === isArchEntranceReady
    ) {
      return node;
    }
    return {
      ...node,
      selected: isSelected,
      data: {
        ...node.data,
        entranceReady: isArchEntranceReady,
        suppressEntrance,
        isRunning,
        highlighted,
        isFocusTarget,
        selectionHighlighted,
      },
    };
  });
}

export interface ExplorerFocusPlan {
  architectureFocusNodeId: string | null;
  selectedNodeId: string | null;
  focusCanvas: boolean;
}

export function resolveExplorerFocusPlan(
  node: { id: string; parentId: string | null },
  hasChildren: boolean,
  isExpanding: boolean,
): ExplorerFocusPlan {
  if (!node.parentId) {
    return {
      architectureFocusNodeId: null,
      selectedNodeId: null,
      focusCanvas: false,
    };
  }
  const architectureFocusNodeId = hasChildren
    ? isExpanding
      ? node.id
      : node.parentId
    : node.parentId;
  return {
    architectureFocusNodeId,
    selectedNodeId: node.id,
    focusCanvas: true,
  };
}

export function decorateDisplayEdges(
  edges: CockpitFlowEdge[],
  options: {
    focusState: CanvasFocusState;
    isArchEntranceReady: boolean;
    settledEdgeIds?: ReadonlySet<string>;
    showFlowArrowheads?: boolean;
    showFlowEdgeLabels?: boolean;
  },
): CockpitFlowEdge[] {
  const {
    focusState,
    isArchEntranceReady,
    settledEdgeIds,
    showFlowArrowheads = false,
    showFlowEdgeLabels = false,
  } = options;

  return edges.map((edge) => {
    const highlighted = focusState.hover.highlightedEdgeIds.has(edge.id);
    const selectionHighlighted = focusState.selection.highlightedEdgeIds.has(
      edge.id,
    );
    const suppressEntrance = Boolean(settledEdgeIds?.has(edge.id));
    const isFlowEdge = edge.data?.edge.kind === "relation";
    const showArrowhead = isFlowEdge && showFlowArrowheads;
    const showLabel = isFlowEdge && showFlowEdgeLabels;
    const nextZIndex = selectionHighlighted ? 6 : highlighted ? 5 : 0;

    if (
      edge.data &&
      Boolean(edge.data.highlighted) === highlighted &&
      Boolean(edge.data.selectionHighlighted) === selectionHighlighted &&
      Boolean(edge.data.suppressEntrance) === suppressEntrance &&
      Boolean(edge.data.showArrowhead) === showArrowhead &&
      Boolean(edge.data.showLabel) === showLabel &&
      edge.data.entranceReady === isArchEntranceReady &&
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
            entranceReady: isArchEntranceReady,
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
