/** Pure neighborhood highlighting and display decoration helpers for canvas nodes and edges. */

import type {
  CanvasFocusState,
  CanvasLayoutState,
  CockpitCanvasNode,
  CockpitFlowEdge,
  FocusNeighborhood,
} from "@/types/canvas";
import type { DiagramViewId } from "@/types/cockpit";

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
    (node) => node.id === focusNodeId,
  );
  if (!focusTargetNode || focusTargetNode.type !== "cockpit") {
    return createEmptyFocusNeighborhood();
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

  const isCenteredArchRoot =
    diagramView === "architecture" &&
    (focusTargetNode.data.node.kind === "system" ||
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
  },
): CockpitCanvasNode[] {
  const { selectedNodeId, runningNodeIds, focusState, isArchEntranceReady } =
    options;

  return nodes.map((node) => {
    const isSelected = selectedNodeId === node.id;
    const isRunning = Boolean(runningNodeIds[node.id]);

    if (node.type === "systemBoundary") {
      if (node.selected === isSelected && node.data.isRunning === isRunning) {
        return node;
      }
      return {
        ...node,
        selected: isSelected,
        data: {
          ...node.data,
          isRunning,
        },
      };
    }

    if (node.type === "miniSatellite") {
      const highlighted = focusState.hover.highlightedNodeIds.has(node.id);
      const subtleHighlighted = focusState.hover.subtleHighlightedNodeIds.has(
        node.id,
      );
      const selectionHighlighted =
        focusState.selection.highlightedNodeIds.has(node.id);
      const subtleSelectionHighlighted =
        focusState.selection.subtleHighlightedNodeIds.has(node.id);
      const dimmed = false;
      if (
        Boolean(node.data.highlighted) === highlighted &&
        Boolean(node.data.subtleHighlighted) === subtleHighlighted &&
        Boolean(node.data.selectionHighlighted) === selectionHighlighted &&
        Boolean(node.data.subtleSelectionHighlighted) ===
          subtleSelectionHighlighted &&
        Boolean(node.data.dimmed) === dimmed &&
        node.data.entranceReady === isArchEntranceReady
      ) {
        return node;
      }
      return {
        ...node,
        data: {
          ...node.data,
          entranceReady: isArchEntranceReady,
          highlighted,
          subtleHighlighted,
          selectionHighlighted,
          subtleSelectionHighlighted,
          dimmed,
        },
      };
    }

    const highlighted = focusState.hover.highlightedNodeIds.has(node.id);
    const isFocusTarget = focusState.hover.targetId === node.id;
    const selectionHighlighted = focusState.selection.highlightedNodeIds.has(
      node.id,
    );
    const dimmed = false;
    if (
      node.selected === isSelected &&
      node.data.isRunning === isRunning &&
      Boolean(node.data.highlighted) === highlighted &&
      Boolean(node.data.isFocusTarget) === isFocusTarget &&
      Boolean(node.data.selectionHighlighted) === selectionHighlighted &&
      Boolean(node.data.dimmed) === dimmed &&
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
        isRunning,
        highlighted,
        isFocusTarget,
        selectionHighlighted,
        dimmed,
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
  },
): CockpitFlowEdge[] {
  const { focusState, isArchEntranceReady } = options;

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
    const dimmed = false;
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
      Boolean(edge.data.dimmed) === dimmed &&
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
            highlighted,
            subtleHighlighted,
            selectionHighlighted,
            subtleSelectionHighlighted,
            dimmed,
          }
        : edge.data,
    };
  });
}
