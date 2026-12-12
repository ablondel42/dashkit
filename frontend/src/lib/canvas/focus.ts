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
  },
): CockpitCanvasNode[] {
  const { selectedNodeId, runningNodeIds, focusState, isArchEntranceReady } =
    options;

  return nodes.map((node) => {
    const isSelected = selectedNodeId === node.id;
    const isRunning = Boolean(runningNodeIds[node.id]);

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
          }
        : edge.data,
    };
  });
}
