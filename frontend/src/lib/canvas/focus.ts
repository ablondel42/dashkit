/** Pure neighborhood highlighting and display decoration helpers for canvas nodes and edges. */

import { GRAPH_STROKE_WIDTH } from "@/constants/layout";
import { cn } from "@/lib/utils";
import type {
  CanvasFocusState,
  CanvasLayoutState,
  CockpitCanvasNode,
  CockpitFlowEdge,
  FocusNeighborhood,
} from "@/types/canvas";
import type {
  CockpitEdgeData,
  DiagramViewId,
  GhostDiffKind,
} from "@/types/cockpit";

export interface EdgeVisualStyle {
  stroke: string;
  strokeDasharray: string | undefined;
  strokeWidth: number;
  opacity: number;
}

/** Resolve stroke, dasharray, width, and opacity for a routed or transitioning edge. */
export function resolveRoutedEdgeStyle(
  data: CockpitEdgeData | undefined,
): EdgeVisualStyle {
  const isSelectionFocused = Boolean(data?.selectionHighlighted);
  const isSubtleSelectionFocused =
    Boolean(data?.subtleSelectionHighlighted) && !isSelectionFocused;
  const isHoverFocused = Boolean(data?.highlighted);
  const isSubtleHoverFocused =
    Boolean(data?.subtleHighlighted) && !isHoverFocused;
  const isFocused = isSelectionFocused || isHoverFocused;
  const isSubtleFocused =
    !isFocused && (isSubtleSelectionFocused || isSubtleHoverFocused);
  const isHierarchy = data?.edge.kind === "hierarchy";
  const isSatellite = Boolean(data?.isSatellite);
  const ghostState = data?.ghostState ?? null;

  let stroke =
    isSelectionFocused || isSubtleSelectionFocused
      ? "var(--selection-accent)"
      : isHoverFocused
        ? isHierarchy
          ? "var(--foreground)"
          : "var(--primary)"
        : isHierarchy
          ? "var(--muted-foreground)"
          : "var(--primary)";
  let strokeDasharray: string | undefined = isHierarchy ? undefined : "6 6";
  const strokeWidth = GRAPH_STROKE_WIDTH;
  let opacity = isSelectionFocused
    ? 1
    : isHoverFocused
      ? isHierarchy
        ? 0.9
        : 1
      : isSubtleSelectionFocused && isSatellite
        ? 0.55
        : isSubtleHoverFocused && isSatellite
          ? 0.65
          : isHierarchy
            ? isSatellite
              ? 0.48
              : 0.42
            : 0.82;

  if (ghostState === "proposed") {
    stroke =
      isSelectionFocused || isSubtleSelectionFocused
        ? "var(--selection-accent)"
        : "#10b981";
    strokeDasharray = isHierarchy ? "5 5" : "6 6";
    opacity = 1;
  } else if (ghostState === "deleted") {
    stroke = "var(--destructive)";
    strokeDasharray = "4 4";
    opacity = isSubtleFocused && isSatellite ? 0.65 : 0.55;
  }

  return { stroke, strokeDasharray, strokeWidth, opacity };
}

/** Resolve shared outer card border, background, and highlight classes for a component card. */
export function getCockpitCardFrameClasses(options: {
  isRootCard: boolean;
  isAncestor: boolean;
  selected: boolean;
  isFocusTarget: boolean;
  selectionHighlighted: boolean;
  highlighted: boolean;
  ghostState: GhostDiffKind | null;
}): string {
  const {
    isRootCard,
    isAncestor,
    selected,
    isFocusTarget,
    selectionHighlighted,
    highlighted,
    ghostState,
  } = options;

  return cn(
    "flex select-none flex-col rounded-lg border border-border bg-card text-card-foreground shadow-xs ring-0 transition-[color,background-color,border-color,box-shadow,opacity] hover:ring-0",
    isRootCard &&
      !selected &&
      !isFocusTarget &&
      !selectionHighlighted &&
      !ghostState &&
      "border-primary/45 shadow-sm",
    ghostState === "proposed" &&
      "border-dashed border-emerald-500/80 bg-emerald-500/5 dark:border-emerald-500/80",
    ghostState === "modified" &&
      "border-dashed border-amber-500/80 dark:border-amber-500/80",
    ghostState === "deleted" &&
      "border-dashed border-destructive/80 bg-destructive/5 opacity-65 dark:border-destructive/80",
    highlighted &&
      !isFocusTarget &&
      !selected &&
      !selectionHighlighted &&
      !ghostState &&
      "border-foreground/25 shadow-xs",
    selectionHighlighted &&
      !selected &&
      ghostState !== "deleted" &&
      "border-blue-500/75 shadow-sm dark:border-blue-400/75",
    isFocusTarget &&
      !selected &&
      !ghostState &&
      "border-foreground/85 shadow-md",
    selected &&
      ghostState !== "deleted" &&
      "border-blue-500 in-[.selected]:border-blue-500 shadow-md dark:border-blue-400 dark:in-[.selected]:border-blue-400",
    isAncestor &&
      !selected &&
      !selectionHighlighted &&
      !highlighted &&
      !isFocusTarget &&
      "opacity-80 hover:opacity-100",
  );
}

/** Resolve outer border and shadow classes for a mini-satellite node. */
export function getSatelliteFrameClasses(options: {
  ghostState: GhostDiffKind | null;
  isSelectionTarget: boolean;
  selectionHighlighted: boolean;
  highlighted: boolean;
  subtleSelectionHighlighted: boolean;
  subtleHighlighted: boolean;
}): string {
  const {
    ghostState,
    isSelectionTarget,
    selectionHighlighted,
    highlighted,
    subtleSelectionHighlighted,
    subtleHighlighted,
  } = options;

  return cn(
    "flex size-8 cursor-pointer select-none items-center justify-center overflow-hidden rounded-lg border border-border bg-card shadow-xs transition-all",
    ghostState === "proposed" &&
      "border-dashed border-emerald-500/85 shadow-xs dark:border-emerald-500/85",
    ghostState === "modified" && "border-dashed border-amber-500/85",
    ghostState === "deleted" &&
      "border-dashed border-destructive/80 opacity-65",
    isSelectionTarget &&
      ghostState !== "deleted" &&
      "border-blue-500 ring-2 ring-blue-500/30 shadow-md dark:border-blue-400 dark:ring-blue-400/30",
    !isSelectionTarget &&
      selectionHighlighted &&
      ghostState !== "deleted" &&
      "border-blue-500 shadow-sm dark:border-blue-400",
    !isSelectionTarget &&
      !selectionHighlighted &&
      highlighted &&
      (ghostState === "proposed"
        ? "border-emerald-500 shadow-sm dark:border-emerald-400"
        : !ghostState && "border-foreground/75 shadow-sm"),
    !isSelectionTarget &&
      !selectionHighlighted &&
      !highlighted &&
      subtleSelectionHighlighted &&
      ghostState !== "deleted" &&
      "border-blue-500/55 shadow-xs dark:border-blue-400/55",
    !isSelectionTarget &&
      !selectionHighlighted &&
      !highlighted &&
      !subtleSelectionHighlighted &&
      subtleHighlighted &&
      (ghostState === "proposed"
        ? "border-emerald-500/95 shadow-xs dark:border-emerald-400/95"
        : !ghostState && "border-foreground/35 shadow-xs"),
  );
}

/** Resolve inner background and foreground classes for a mini-satellite icon or overflow count. */
export function getSatelliteInnerFillClasses(options: {
  isOverflow: boolean;
  isSelectionTarget: boolean;
  ghostState: GhostDiffKind | null;
}): string {
  const { isOverflow, isSelectionTarget, ghostState } = options;

  if (isOverflow) {
    return cn(
      "flex size-full items-center justify-center text-[10px] font-semibold tracking-tight",
      isSelectionTarget && ghostState !== "deleted"
        ? "bg-blue-500/15 text-blue-600 dark:text-blue-400"
        : ghostState === "proposed"
          ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
          : "bg-muted/80 text-muted-foreground",
    );
  }

  return cn(
    "flex size-full items-center justify-center",
    isSelectionTarget && ghostState !== "deleted"
      ? "bg-blue-500/15 text-blue-600 dark:text-blue-400"
      : ghostState === "proposed"
        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
        : ghostState === "modified"
          ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
          : ghostState === "deleted"
            ? "bg-destructive/10 text-destructive"
            : "bg-muted/70 text-foreground/75",
  );
}

/** Create an empty focus neighborhood set bundle. */
export function createEmptyFocusNeighborhood(): FocusNeighborhood {
  return {
    targetId: null,
    highlightedNodeIds: new Set<string>(),
    highlightedEdgeIds: new Set<string>(),
    subtleHighlightedNodeIds: new Set<string>(),
    subtleHighlightedEdgeIds: new Set<string>(),
  };
}

/** Walk incoming hierarchy edges upward in a cycle-safe loop to highlight the ancestor spine. */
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

/** Collect directly connected nodes, edges, and subtle root satellites around focusNodeId. */
export function collectNodeFocusNeighborhood(
  focusNodeId: string | null,
  layoutState: CanvasLayoutState,
  diagramView: DiagramViewId,
): FocusNeighborhood {
  if (!focusNodeId) {
    return createEmptyFocusNeighborhood();
  }

  const focusTargetNode = layoutState.nodes.find(
    (node) => node.type === "cockpit" && node.id === focusNodeId,
  );
  if (!focusTargetNode || focusTargetNode.type !== "cockpit") {
    const matchedSat = layoutState.nodes.find(
      (node) =>
        node.type === "miniSatellite" &&
        (node.id === focusNodeId ||
          node.data.nodeId === focusNodeId ||
          node.data.overflowNodeIds?.includes(focusNodeId)),
    );
    if (!matchedSat || matchedSat.type !== "miniSatellite") {
      return createEmptyFocusNeighborhood();
    }

    const parentId = matchedSat.data.parentId;
    const highlightedNodeIds = new Set<string>([matchedSat.id, parentId]);
    const highlightedEdgeIds = new Set<string>();
    const subtleHighlightedNodeIds = new Set<string>();
    const subtleHighlightedEdgeIds = new Set<string>();

    for (const edge of layoutState.edges) {
      if (edge.source === parentId && edge.target === matchedSat.id) {
        highlightedEdgeIds.add(edge.id);
      }
    }
    collectUpstreamHierarchyPath(
      parentId,
      layoutState.edges,
      highlightedNodeIds,
      highlightedEdgeIds,
    );

    return {
      targetId: matchedSat.id,
      highlightedNodeIds,
      highlightedEdgeIds,
      subtleHighlightedNodeIds,
      subtleHighlightedEdgeIds,
    };
  }

  const highlightedNodeIds = new Set<string>([focusTargetNode.id]);
  const highlightedEdgeIds = new Set<string>();
  const subtleHighlightedNodeIds = new Set<string>();
  const subtleHighlightedEdgeIds = new Set<string>();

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

  const isCenteredArchRoot =
    diagramView === "architecture" &&
    !focusTargetNode.data.isAncestor &&
    (!focusTargetNode.data.node.parentId ||
      Boolean(focusTargetNode.data.isFocusedSubtreeRoot));

  if (isCenteredArchRoot) {
    for (const edge of layoutState.edges) {
      if (edge.data?.isSatellite && highlightedNodeIds.has(edge.source)) {
        subtleHighlightedEdgeIds.add(edge.id);
        subtleHighlightedNodeIds.add(edge.target);
      }
    }
  }

  return {
    targetId: focusTargetNode.id,
    highlightedNodeIds,
    highlightedEdgeIds,
    subtleHighlightedNodeIds,
    subtleHighlightedEdgeIds,
  };
}

/** Apply selection, hover, running, and entrance readiness flags while preserving referential stability. */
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

    if (node.type === "miniSatellite") {
      const highlighted = focusState.hover.highlightedNodeIds.has(node.id);
      const subtleHighlighted = focusState.hover.subtleHighlightedNodeIds.has(
        node.id,
      );
      const selectionHighlighted = focusState.selection.highlightedNodeIds.has(
        node.id,
      );
      const subtleSelectionHighlighted =
        focusState.selection.subtleHighlightedNodeIds.has(node.id);
      const isSelectionTarget = focusState.selection.targetId === node.id;
      if (
        Boolean(node.data.highlighted) === highlighted &&
        Boolean(node.data.subtleHighlighted) === subtleHighlighted &&
        Boolean(node.data.selectionHighlighted) === selectionHighlighted &&
        Boolean(node.data.subtleSelectionHighlighted) ===
          subtleSelectionHighlighted &&
        Boolean(node.data.isSelectionTarget) === isSelectionTarget &&
        Boolean(node.data.suppressEntrance) === suppressEntrance &&
        node.data.entranceReady === isArchEntranceReady
      ) {
        return node;
      }
      return {
        ...node,
        data: {
          ...node.data,
          entranceReady: isArchEntranceReady,
          suppressEntrance,
          highlighted,
          subtleHighlighted,
          selectionHighlighted,
          subtleSelectionHighlighted,
          isSelectionTarget,
        },
      };
    }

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

/** Apply selection, hover, zIndex, and entrance readiness flags to canvas edges cleanly. */
export function decorateDisplayEdges(
  edges: CockpitFlowEdge[],
  options: {
    focusState: CanvasFocusState;
    isArchEntranceReady: boolean;
    settledEdgeIds?: ReadonlySet<string>;
  },
): CockpitFlowEdge[] {
  const { focusState, isArchEntranceReady, settledEdgeIds } = options;

  return edges.map((edge) => {
    const highlighted = focusState.hover.highlightedEdgeIds.has(edge.id);
    const subtleHighlighted = focusState.hover.subtleHighlightedEdgeIds.has(
      edge.id,
    );
    const selectionHighlighted = focusState.selection.highlightedEdgeIds.has(
      edge.id,
    );
    const subtleSelectionHighlighted =
      focusState.selection.subtleHighlightedEdgeIds.has(edge.id);
    const suppressEntrance = Boolean(settledEdgeIds?.has(edge.id));
    const nextZIndex = selectionHighlighted
      ? 6
      : highlighted
        ? 5
        : subtleSelectionHighlighted || subtleHighlighted
          ? 4
          : 0;

    if (
      edge.data &&
      Boolean(edge.data.highlighted) === highlighted &&
      Boolean(edge.data.subtleHighlighted) === subtleHighlighted &&
      Boolean(edge.data.selectionHighlighted) === selectionHighlighted &&
      Boolean(edge.data.subtleSelectionHighlighted) ===
        subtleSelectionHighlighted &&
      Boolean(edge.data.suppressEntrance) === suppressEntrance &&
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
            subtleHighlighted,
            selectionHighlighted,
            subtleSelectionHighlighted,
          }
        : edge.data,
    };
  });
}
