import {
  ANCESTOR_NODE_HEIGHT,
  ANCESTOR_NODE_WIDTH,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  GRAPH_DASH_ARRAY,
  GRAPH_STROKE_WIDTH,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import { extractPreservedArchSchedules } from "@/lib/canvas/entrance";
import {
  projectArchitectureGraph,
  projectFlowFocusGraph,
  projectFlowOverviewGraph,
} from "@/lib/diagrams";
import { computeArchitectureTreeLayout } from "@/lib/layout/arch-tree";
import { computeFlowRadialLayout } from "@/lib/layout/flow-radial";
import {
  computeExpandedRadialTreeLayout,
  computeRadialLayout,
} from "@/lib/layout/radial";
import type {
  ArchEntranceTracker,
  CanvasLayoutRunResult,
  CockpitCanvasNode,
  CockpitFlowEdge,
  CockpitFlowNode,
} from "@/types/canvas";
import type {
  DiagramViewId,
  LayoutDirection,
  LayoutMode,
} from "@/types/cockpit";
import type { PreviewEdge, PreviewGraph } from "@/types/layout";

function buildModeSegment(
  layoutMode: LayoutMode,
  layoutDirection: LayoutDirection,
): string {
  return `${layoutMode}:${layoutMode === "tree" ? layoutDirection : "radial"}`;
}

function annotateParallelEdges(edges: CockpitFlowEdge[]): CockpitFlowEdge[] {
  const groups = new Map<string, CockpitFlowEdge[]>();
  for (const edge of edges) {
    const key =
      edge.source < edge.target
        ? `${edge.source}|${edge.target}`
        : `${edge.target}|${edge.source}`;
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(edge);
    } else {
      groups.set(key, [edge]);
    }
  }

  const metaById = new Map<
    string,
    { parallelIndex: number; parallelCount: number }
  >();
  for (const bucket of groups.values()) {
    const sorted = [...bucket].sort((a, b) => {
      const aForward = a.source < a.target ? 0 : 1;
      const bForward = b.source < b.target ? 0 : 1;
      if (aForward !== bForward) return aForward - bForward;
      return a.id.localeCompare(b.id);
    });
    const count = sorted.length;
    sorted.forEach((edge, index) => {
      metaById.set(edge.id, { parallelIndex: index, parallelCount: count });
    });
  }

  return edges.map((edge) => {
    const meta = metaById.get(edge.id);
    if (!edge.data || !meta) return edge;
    return {
      ...edge,
      data: {
        ...edge.data,
        parallelIndex: meta.parallelIndex,
        parallelCount: meta.parallelCount,
      },
    };
  });
}

function buildFlowEdge(
  edge: PreviewEdge,
  options?: {
    entranceKey?: string;
  },
): CockpitFlowEdge {
  const isHierarchy = edge.kind === "hierarchy";
  const isProposed = edge.ghostState === "proposed";
  const isDeleted = edge.ghostState === "deleted";

  let stroke = isHierarchy ? "var(--muted-foreground)" : "var(--primary)";
  let strokeDasharray: string | undefined = isHierarchy
    ? undefined
    : GRAPH_DASH_ARRAY;
  let opacity = isHierarchy ? 0.34 : 0.78;

  if (isProposed) {
    stroke = "#10b981";
    strokeDasharray = GRAPH_DASH_ARRAY;
    opacity = 1;
  } else if (isDeleted) {
    stroke = "var(--destructive)";
    strokeDasharray = GRAPH_DASH_ARRAY;
    opacity = 0.55;
  }

  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: "routed",
    zIndex: 0,
    animated: false,
    selectable: false,
    focusable: false,
    deletable: false,
    interactionWidth: 0,
    style: {
      stroke,
      strokeWidth: GRAPH_STROKE_WIDTH,
      strokeDasharray,
      opacity,
    },
    data: {
      edge,
      ghostState: edge.ghostState,
      route: null,
      bidirectional: Boolean(edge.bidirectional),
      highlighted: false,
      ...(options?.entranceKey ? { entranceKey: options.entranceKey } : {}),
    },
  };
}

export function assignEntranceDelays(
  nodes: CockpitCanvasNode[],
  direction: LayoutDirection,
  isLiveGeneration = false,
): CockpitCanvasNode[] {
  const cardNodes = nodes;

  const bucketSize = direction === "DOWN" ? 80 : 120;
  const primaryCoord = (node: CockpitFlowNode): number =>
    direction === "DOWN" ? node.position.y : node.position.x;
  const secondaryCoord = (node: CockpitFlowNode): number =>
    direction === "DOWN" ? node.position.x : node.position.y;

  const layers = new Map<number, CockpitFlowNode[]>();
  for (const node of cardNodes) {
    const bucket = Math.round(primaryCoord(node) / bucketSize);
    const group = layers.get(bucket);
    if (group) {
      group.push(node);
    } else {
      layers.set(bucket, [node]);
    }
  }

  const sortedBuckets = Array.from(layers.keys()).sort((a, b) => a - b);
  const delayById = new Map<string, number>();
  const layerStep = isLiveGeneration ? 140 : 65;
  const colStep = isLiveGeneration ? 70 : 25;
  const maxDelay = isLiveGeneration ? 900 : 520;

  sortedBuckets.forEach((bucket, layerIdx) => {
    const row = layers.get(bucket) ?? [];
    row.sort((a, b) => secondaryCoord(a) - secondaryCoord(b));
    row.forEach((node, colIdx) => {
      delayById.set(
        node.id,
        Math.min(maxDelay, layerIdx * layerStep + colIdx * colStep),
      );
    });
  });

  return nodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      entranceDelayMs: delayById.get(node.id) ?? 0,
      ...(isLiveGeneration ? { entranceDurationMs: 520 } : {}),
    },
  })) as CockpitCanvasNode[];
}

export function applyFullGraphEdgeDelays(
  nodes: CockpitCanvasNode[],
  edges: CockpitFlowEdge[],
  isLiveGeneration: boolean,
): CockpitFlowEdge[] {
  const nodeDelayById = new Map<string, number>();
  for (const node of nodes) {
    nodeDelayById.set(node.id, node.data.entranceDelayMs ?? 0);
  }
  const edgeDurationMs = isLiveGeneration ? 520 : undefined;

  return edges.map((edge) => {
    if (!edge.data) return edge;
    const targetDelay = nodeDelayById.get(edge.target) ?? 0;
    const entranceDelayMs = Math.max(
      nodeDelayById.get(edge.source) ?? 0,
      targetDelay,
    );
    return {
      ...edge,
      data: {
        ...edge.data,
        entranceDelayMs,
        ...(edgeDurationMs !== undefined
          ? { entranceDurationMs: edgeDurationMs }
          : {}),
      },
    };
  });
}

export function hasNodeDoubleClickAction(
  node: CockpitCanvasNode,
  diagramView: DiagramViewId,
): boolean {
  if (diagramView === "architecture" && node.data.isAncestor) {
    return true;
  }

  if (!node.data.node.parentId) {
    return false;
  }

  if (diagramView === "architecture") {
    if (node.data.isFocusedSubtreeRoot) {
      return true;
    }
    return (node.data.internalChildCount ?? 0) > 0;
  }

  return false;
}

function prepareArchitectureNodesAndEdges(options: {
  preview: PreviewGraph;
  activeProjectId: string;
  architectureFocusNodeId: string | null;
  architectureExpandedAll: boolean;
  layoutMode: LayoutMode;
  layoutDirection: LayoutDirection;
  dimsVersion: number;
  measuredDims: Map<string, { width: number; height: number }>;
}) {
  const {
    preview,
    activeProjectId,
    architectureFocusNodeId,
    architectureExpandedAll,
    layoutMode,
    layoutDirection,
    dimsVersion,
    measuredDims,
  } = options;

  const projection = projectArchitectureGraph(
    preview,
    architectureFocusNodeId,
    architectureExpandedAll,
  );
  const nextRootCardIds = new Set<string>();
  if (projection.focusNode) {
    nextRootCardIds.add(projection.focusNode.id);
  }
  const nextAncestorCardIds = new Set<string>(
    projection.ancestors.map((node) => node.id),
  );

  const fallbackNextFocusId =
    !architectureExpandedAll &&
    architectureFocusNodeId !== null &&
    projection.fallbackTriggered
      ? projection.isSubtree && projection.focusNode
        ? projection.focusNode.id
        : null
      : undefined;

  const archScopeSegment = architectureExpandedAll
    ? "__expanded__"
    : projection.isSubtree && projection.focusNode
      ? projection.focusNode.id
      : "__root__";
  const modeSegment = buildModeSegment(layoutMode, layoutDirection);
  const archScopeKey = `${activeProjectId}:architecture:${modeSegment}:${archScopeSegment}`;

  const parentBreadcrumb =
    projection.breadcrumbs.length >= 2
      ? projection.breadcrumbs[projection.breadcrumbs.length - 2]
      : null;

  const rootRfNode: CockpitFlowNode | null = projection.focusNode
    ? (() => {
        const previewNode = projection.focusNode;
        const dims = measuredDims.get(`${previewNode.id}:root`);
        const { ghostState, stagedChangeId, ...graphNode } = previewNode;
        return {
          id: previewNode.id,
          type: "cockpit",
          zIndex: 10,
          position: { x: 0, y: 0 },
          width: dims?.width ?? ROOT_NODE_WIDTH,
          height: dims?.height ?? ROOT_NODE_HEIGHT,
          draggable: false,
          deletable: false,
          data: {
            node: graphNode,
            diagramView: "architecture",
            isFocusedSubtreeRoot: projection.isSubtree,
            parentFocusId:
              projection.breadcrumbs.length > 2
                ? (parentBreadcrumb?.id ?? null)
                : null,
            parentFocusName: parentBreadcrumb?.name,
            directChildCount:
              projection.directChildCountById.get(previewNode.id) ?? 0,
            internalChildCount:
              projection.internalChildCountById.get(previewNode.id) ?? 0,
            hiddenDescendantCount: 0,
            hasChildren: projection.rootHasChildren,
            isRunning: false,
            ghostState,
            stagedChangeId,
            layoutDirection,
            entranceKey: archScopeKey,
          },
        };
      })()
    : null;

  const ringRfNodes: CockpitFlowNode[] = projection.containers.map(
    (previewNode) => {
      const dims = measuredDims.get(`${previewNode.id}:card`);
      const { ghostState, stagedChangeId, ...graphNode } = previewNode;
      return {
        id: previewNode.id,
        type: "cockpit",
        zIndex: 10,
        position: { x: 0, y: 0 },
        width: dims?.width ?? DEFAULT_NODE_WIDTH,
        height: dims?.height ?? DEFAULT_NODE_HEIGHT,
        draggable: false,
        deletable: false,
        data: {
          node: graphNode,
          diagramView: "architecture",
          isFocusedSubtreeRoot: false,
          directChildCount:
            projection.directChildCountById.get(previewNode.id) ?? 0,
          internalChildCount:
            projection.internalChildCountById.get(previewNode.id) ?? 0,
          hiddenDescendantCount: 0,
          hasChildren: false,
          isRunning: false,
          ghostState,
          stagedChangeId,
          layoutDirection,
          entranceKey: archScopeKey,
        },
      };
    },
  );

  const ancestorRfNodes: CockpitFlowNode[] = projection.ancestors.map(
    (previewNode) => {
      const dims = measuredDims.get(`${previewNode.id}:ancestor`);
      const { ghostState, stagedChangeId, ...graphNode } = previewNode;
      return {
        id: previewNode.id,
        type: "cockpit",
        zIndex: 9,
        position: { x: 0, y: 0 },
        width: dims?.width ?? ANCESTOR_NODE_WIDTH,
        height: dims?.height ?? ANCESTOR_NODE_HEIGHT,
        draggable: false,
        deletable: false,
        data: {
          node: graphNode,
          diagramView: "architecture",
          isFocusedSubtreeRoot: false,
          isAncestor: true,
          directChildCount:
            projection.directChildCountById.get(previewNode.id) ?? 0,
          internalChildCount:
            projection.internalChildCountById.get(previewNode.id) ?? 0,
          hiddenDescendantCount: 0,
          hasChildren: false,
          isRunning: false,
          ghostState,
          stagedChangeId,
          layoutDirection,
          entranceKey: archScopeKey,
        },
      };
    },
  );

  const ancestorRfEdges = projection.ancestorEdges.map((edge) =>
    buildFlowEdge(edge, { entranceKey: archScopeKey }),
  );

  const radialEdges = projection.edges.map((edge) =>
    buildFlowEdge(edge, { entranceKey: archScopeKey }),
  );
  const visibleNodeKey = [
    ...projection.ancestors.map((node) => `anc:${node.id}`),
    ...(projection.focusNode
      ? [
          `${projection.focusNode.id}:${!projection.isSubtree && projection.focusNode.collapsed ? "c" : "e"}`,
        ]
      : []),
    ...projection.containers.map((node) => node.id),
  ]
    .sort()
    .join(",");
  const visibleEdgeKey = [...projection.ancestorEdges, ...projection.edges]
    .map((edge) => `${edge.source}->${edge.target}`)
    .sort()
    .join(",");
  const fitSignature = `${activeProjectId}:architecture-${modeSegment}:${archScopeSegment}:${dimsVersion}:${visibleNodeKey}|${visibleEdgeKey}`;

  return {
    projection,
    nextRootCardIds,
    nextAncestorCardIds,
    fallbackNextFocusId,
    archScopeKey,
    rootRfNode,
    ringRfNodes,
    ancestorRfNodes,
    ancestorRfEdges,
    radialEdges,
    fitSignature,
    totalPreviewNodeCount: preview.nodes.length,
  };
}

export function buildArchitectureFlowGraph(options: {
  preview: PreviewGraph;
  activeProjectId: string;
  architectureFocusNodeId: string | null;
  architectureExpandedAll: boolean;
  layoutDirection: LayoutDirection;
  dimsVersion: number;
  measuredDims: Map<string, { width: number; height: number }>;
  archEntranceTracker: ArchEntranceTracker | null;
  isLiveGeneration: boolean;
}): {
  result: CanvasLayoutRunResult;
  nextRootCardIds: Set<string>;
  nextAncestorCardIds: Set<string>;
  fallbackNextFocusId: string | null | undefined;
} {
  const prep = prepareArchitectureNodesAndEdges({
    ...options,
    layoutMode: "radial",
  });
  const { isSameScope, preservedRingSchedules } =
    extractPreservedArchSchedules(
      options.archEntranceTracker,
      prep.archScopeKey,
      performance.now(),
    );

  const laid = prep.projection.isExpandedAll
    ? computeExpandedRadialTreeLayout(
        prep.rootRfNode,
        prep.ringRfNodes,
        prep.radialEdges,
        {
          isLiveGeneration: options.isLiveGeneration,
          ...(isSameScope ? { preservedRingSchedules } : {}),
        },
      )
    : computeRadialLayout(
        prep.rootRfNode,
        prep.ringRfNodes,
        [...prep.ancestorRfEdges, ...prep.radialEdges],
        {
          ancestorNodes: prep.ancestorRfNodes,
          directionAngle: prep.projection.directionAngle,
          isLiveGeneration: options.isLiveGeneration,
          ...(isSameScope ? { preservedRingSchedules } : {}),
        },
      );

  return {
    nextRootCardIds: prep.nextRootCardIds,
    nextAncestorCardIds: prep.nextAncestorCardIds,
    fallbackNextFocusId: prep.fallbackNextFocusId,
    result: {
      nodes: laid.nodes,
      edges: laid.edges,
      fitSignature: prep.fitSignature,
      viewScopeKey: prep.archScopeKey,
      breadcrumbs: prep.projection.breadcrumbs,
      activeRingCount: prep.projection.containers.length,
      totalPreviewNodeCount: prep.totalPreviewNodeCount,
      skipLayerDelays: true,
      archEntranceCommit: {
        scopeKey: prep.archScopeKey,
        ringSchedulesById: laid.ringSchedulesById,
      },
    },
  };
}

export function buildArchitectureFocusedTreeGraph(options: {
  preview: PreviewGraph;
  activeProjectId: string;
  architectureFocusNodeId: string | null;
  layoutDirection: LayoutDirection;
  dimsVersion: number;
  measuredDims: Map<string, { width: number; height: number }>;
  archEntranceTracker: ArchEntranceTracker | null;
  isLiveGeneration: boolean;
}): {
  result: CanvasLayoutRunResult;
  nextRootCardIds: Set<string>;
  nextAncestorCardIds: Set<string>;
  fallbackNextFocusId: string | null | undefined;
} {
  const prep = prepareArchitectureNodesAndEdges({
    ...options,
    architectureExpandedAll: false,
    layoutMode: "tree",
  });
  const { isSameScope, preservedRingSchedules } =
    extractPreservedArchSchedules(
      options.archEntranceTracker,
      prep.archScopeKey,
      performance.now(),
    );

  const laid = computeArchitectureTreeLayout(
    prep.rootRfNode,
    prep.ringRfNodes,
    [...prep.ancestorRfEdges, ...prep.radialEdges],
    {
      direction: options.layoutDirection,
      ancestorNodes: prep.ancestorRfNodes,
      isLiveGeneration: options.isLiveGeneration,
      ...(isSameScope ? { preservedRingSchedules } : {}),
    },
  );

  return {
    nextRootCardIds: prep.nextRootCardIds,
    nextAncestorCardIds: prep.nextAncestorCardIds,
    fallbackNextFocusId: prep.fallbackNextFocusId,
    result: {
      nodes: laid.nodes,
      edges: laid.edges,
      fitSignature: prep.fitSignature,
      viewScopeKey: prep.archScopeKey,
      breadcrumbs: prep.projection.breadcrumbs,
      activeRingCount: prep.projection.containers.length,
      totalPreviewNodeCount: prep.totalPreviewNodeCount,
      skipLayerDelays: true,
      archEntranceCommit: {
        scopeKey: prep.archScopeKey,
        ringSchedulesById: laid.ringSchedulesById,
      },
    },
  };
}

export function buildArchitectureTreeGraph(options: {
  preview: PreviewGraph;
  activeProjectId: string;
  architectureFocusNodeId: string | null;
  architectureExpandedAll: boolean;
  layoutDirection: LayoutDirection;
  dimsVersion: number;
  measuredDims: Map<string, { width: number; height: number }>;
}): {
  initialNodes: CockpitFlowNode[];
  nextEdges: CockpitFlowEdge[];
  nextRootCardIds: Set<string>;
  nextAncestorCardIds: Set<string>;
  fallbackNextFocusId: string | null | undefined;
  fitSignature: string;
  viewScopeKey: string;
  breadcrumbs: CanvasLayoutRunResult["breadcrumbs"];
  activeRingCount: number;
  totalPreviewNodeCount: number;
} {
  const prep = prepareArchitectureNodesAndEdges({
    ...options,
    layoutMode: "tree",
  });
  return {
    initialNodes: [
      ...prep.ancestorRfNodes,
      ...(prep.rootRfNode ? [prep.rootRfNode] : []),
      ...prep.ringRfNodes,
    ],
    nextEdges: [...prep.ancestorRfEdges, ...prep.radialEdges],
    nextRootCardIds: prep.nextRootCardIds,
    nextAncestorCardIds: prep.nextAncestorCardIds,
    fallbackNextFocusId: prep.fallbackNextFocusId,
    fitSignature: prep.fitSignature,
    viewScopeKey: prep.archScopeKey,
    breadcrumbs: prep.projection.breadcrumbs,
    activeRingCount: prep.projection.containers.length,
    totalPreviewNodeCount: prep.totalPreviewNodeCount,
  };
}

function prepareFullFlowGraph(options: {
  preview: PreviewGraph;
  activeProjectId: string;
  layoutMode: LayoutMode;
  layoutDirection: LayoutDirection;
  dimsVersion: number;
  measuredDims: Map<string, { width: number; height: number }>;
}): {
  initialNodes: CockpitFlowNode[];
  nextEdges: CockpitFlowEdge[];
  nextRootCardIds: Set<string>;
  fitSignature: string;
  viewScopeKey: string;
  totalPreviewNodeCount: number;
} {
  const {
    preview,
    activeProjectId,
    layoutMode,
    layoutDirection,
    dimsVersion,
    measuredDims,
  } = options;

  const modeSegment = buildModeSegment(layoutMode, layoutDirection);
  const entranceKey = `${activeProjectId}:graph:${modeSegment}:all`;
  const overview = projectFlowOverviewGraph(preview);
  const nextRootCardIds = new Set(
    overview.nodes.filter((node) => !node.parentId).map((node) => node.id),
  );

  const initialNodes: CockpitFlowNode[] = overview.nodes.map((previewNode) => {
    const isRootCard = !previewNode.parentId;
    const dims = measuredDims.get(
      `${previewNode.id}:${isRootCard ? "root" : "card"}`,
    );
    const { ghostState, stagedChangeId, ...graphNode } = previewNode;
    return {
      id: previewNode.id,
      type: "cockpit",
      zIndex: 10,
      position: { x: 0, y: 0 },
      width: dims?.width ?? (isRootCard ? ROOT_NODE_WIDTH : DEFAULT_NODE_WIDTH),
      height:
        dims?.height ?? (isRootCard ? ROOT_NODE_HEIGHT : DEFAULT_NODE_HEIGHT),
      draggable: false,
      deletable: false,
      data: {
        node: graphNode,
        diagramView: "graph",
        isFlowFocusCenter: false,
        hiddenDescendantCount: 0,
        hasChildren: false,
        isRunning: false,
        ghostState,
        stagedChangeId,
        layoutDirection,
        entranceKey,
      },
    };
  });

  const nextEdges = annotateParallelEdges(
    overview.edges.map((edge) => buildFlowEdge(edge, { entranceKey })),
  );
  const visibleNodeKey = overview.nodes
    .map((node) => node.id)
    .sort()
    .join(",");
  const visibleEdgeKey = overview.edges
    .map((edge) => `${edge.source}->${edge.target}:${edge.id}`)
    .sort()
    .join(",");
  const fitSignature = `${activeProjectId}:graph-${modeSegment}:all:${dimsVersion}:${visibleNodeKey}|${visibleEdgeKey}`;

  return {
    initialNodes,
    nextEdges,
    nextRootCardIds,
    fitSignature,
    viewScopeKey: entranceKey,
    totalPreviewNodeCount: preview.nodes.length,
  };
}

export function buildFullFlowGraph(options: {
  preview: PreviewGraph;
  activeProjectId: string;
  layoutDirection: LayoutDirection;
  dimsVersion: number;
  measuredDims: Map<string, { width: number; height: number }>;
}) {
  return prepareFullFlowGraph({
    ...options,
    layoutMode: "tree",
  });
}

export function buildFlowRadialOverviewGraph(options: {
  preview: PreviewGraph;
  activeProjectId: string;
  layoutDirection: LayoutDirection;
  dimsVersion: number;
  measuredDims: Map<string, { width: number; height: number }>;
  archEntranceTracker: ArchEntranceTracker | null;
  isLiveGeneration: boolean;
}): {
  result: CanvasLayoutRunResult;
  nextRootCardIds: Set<string>;
} {
  const prep = prepareFullFlowGraph({
    ...options,
    layoutMode: "radial",
  });
  const { isSameScope, preservedRingSchedules } =
    extractPreservedArchSchedules(
      options.archEntranceTracker,
      prep.viewScopeKey,
      performance.now(),
    );

  if (prep.initialNodes.length === 0) {
    return {
      nextRootCardIds: prep.nextRootCardIds,
      result: {
        nodes: [],
        edges: [],
        fitSignature: prep.fitSignature,
        viewScopeKey: prep.viewScopeKey,
        breadcrumbs: [],
        activeRingCount: 0,
        totalPreviewNodeCount: prep.totalPreviewNodeCount,
        archEntranceCommit: null,
      },
    };
  }

  const laid = computeFlowRadialLayout(prep.initialNodes, prep.nextEdges, {
    isLiveGeneration: options.isLiveGeneration,
    ...(isSameScope ? { preservedRingSchedules } : {}),
  });

  return {
    nextRootCardIds: prep.nextRootCardIds,
    result: {
      nodes: laid.nodes,
      edges: laid.edges,
      fitSignature: prep.fitSignature,
      viewScopeKey: prep.viewScopeKey,
      breadcrumbs: [],
      activeRingCount: Math.max(0, laid.nodes.length - 1),
      totalPreviewNodeCount: prep.totalPreviewNodeCount,
      skipLayerDelays: true,
      archEntranceCommit: {
        scopeKey: prep.viewScopeKey,
        ringSchedulesById: laid.ringSchedulesById,
      },
    },
  };
}

function prepareFlowFocusGraph(options: {
  preview: PreviewGraph;
  activeProjectId: string;
  flowFocusNodeId: string;
  layoutMode: LayoutMode;
  layoutDirection: LayoutDirection;
  dimsVersion: number;
  measuredDims: Map<string, { width: number; height: number }>;
}) {
  const {
    preview,
    activeProjectId,
    flowFocusNodeId,
    layoutMode,
    layoutDirection,
    dimsVersion,
    measuredDims,
  } = options;

  const projection = projectFlowFocusGraph(preview, flowFocusNodeId);
  if (projection.fallbackTriggered || !projection.focusNode) {
    return null;
  }

  const focusPreviewNode = projection.focusNode;
  const isFocusTopRoot = !focusPreviewNode.parentId;
  const nextRootCardIds = new Set<string>();
  if (isFocusTopRoot) {
    nextRootCardIds.add(focusPreviewNode.id);
  }

  const modeSegment = buildModeSegment(layoutMode, layoutDirection);
  const flowScopeKey = `${activeProjectId}:graph:${modeSegment}:focus:${focusPreviewNode.id}`;

  const centerDims = measuredDims.get(
    `${focusPreviewNode.id}:${isFocusTopRoot ? "root" : "card"}`,
  );
  const { ghostState, stagedChangeId, ...focusGraphNode } = focusPreviewNode;
  const centerRfNode: CockpitFlowNode = {
    id: focusPreviewNode.id,
    type: "cockpit",
    zIndex: 10,
    position: { x: 0, y: 0 },
    width:
      centerDims?.width ??
      (isFocusTopRoot ? ROOT_NODE_WIDTH : DEFAULT_NODE_WIDTH),
    height:
      centerDims?.height ??
      (isFocusTopRoot ? ROOT_NODE_HEIGHT : DEFAULT_NODE_HEIGHT),
    draggable: false,
    deletable: false,
    data: {
      node: focusGraphNode,
      diagramView: "graph",
      isFlowFocusCenter: true,
      hiddenDescendantCount: 0,
      hasChildren: false,
      isRunning: false,
      ghostState,
      stagedChangeId,
      layoutDirection,
      entranceKey: flowScopeKey,
    },
  };

  const neighborRfNodes: CockpitFlowNode[] = projection.neighbors.map(
    (previewNode) => {
      const isTopRoot = !previewNode.parentId;
      const dims = measuredDims.get(
        `${previewNode.id}:${isTopRoot ? "root" : "card"}`,
      );
      const {
        ghostState: neighborGhost,
        stagedChangeId: neighborStagedId,
        ...graphNode
      } = previewNode;
      if (isTopRoot) {
        nextRootCardIds.add(previewNode.id);
      }
      return {
        id: previewNode.id,
        type: "cockpit",
        zIndex: 10,
        position: { x: 0, y: 0 },
        width: dims?.width ?? (isTopRoot ? ROOT_NODE_WIDTH : DEFAULT_NODE_WIDTH),
        height:
          dims?.height ?? (isTopRoot ? ROOT_NODE_HEIGHT : DEFAULT_NODE_HEIGHT),
        draggable: false,
        deletable: false,
        data: {
          node: graphNode,
          diagramView: "graph",
          isFlowFocusCenter: false,
          hiddenDescendantCount: 0,
          hasChildren: false,
          isRunning: false,
          ghostState: neighborGhost,
          stagedChangeId: neighborStagedId,
          layoutDirection,
          entranceKey: flowScopeKey,
        },
      };
    },
  );

  const visibleNodeKey = [
    focusPreviewNode.id,
    ...projection.neighbors.map((node) => node.id),
  ]
    .sort()
    .join(",");
  const visibleEdgeKey = projection.edges
    .map((edge) => `${edge.source}->${edge.target}:${edge.id}`)
    .sort()
    .join(",");
  const fitSignature = `${activeProjectId}:graph-${modeSegment}:${focusPreviewNode.id}:${dimsVersion}:${visibleNodeKey}|${visibleEdgeKey}`;

  return {
    projection,
    focusPreviewNode,
    nextRootCardIds,
    flowScopeKey,
    centerRfNode,
    neighborRfNodes,
    fitSignature,
    totalPreviewNodeCount: preview.nodes.length,
  };
}

export function buildFlowFocusGraph(options: {
  preview: PreviewGraph;
  activeProjectId: string;
  flowFocusNodeId: string;
  layoutDirection: LayoutDirection;
  dimsVersion: number;
  measuredDims: Map<string, { width: number; height: number }>;
  archEntranceTracker: ArchEntranceTracker | null;
  isLiveGeneration: boolean;
}): {
  result: CanvasLayoutRunResult | null;
  nextRootCardIds: Set<string>;
  fallbackTriggered: boolean;
} {
  const prep = prepareFlowFocusGraph({
    ...options,
    layoutMode: "radial",
  });
  if (!prep) {
    return {
      result: null,
      nextRootCardIds: new Set<string>(),
      fallbackTriggered: true,
    };
  }

  const { isSameScope, preservedRingSchedules } =
    extractPreservedArchSchedules(
      options.archEntranceTracker,
      prep.flowScopeKey,
      performance.now(),
    );

  const parallelEdges = annotateParallelEdges(
    prep.projection.edges.map((edge) =>
      buildFlowEdge(edge, { entranceKey: prep.flowScopeKey }),
    ),
  );

  const laid = computeRadialLayout(
    prep.centerRfNode,
    prep.neighborRfNodes,
    parallelEdges,
    {
      centerGapX: 110,
      centerGapY: 88,
      isLiveGeneration: options.isLiveGeneration,
      ...(isSameScope ? { preservedRingSchedules } : {}),
    },
  );

  return {
    nextRootCardIds: prep.nextRootCardIds,
    fallbackTriggered: false,
    result: {
      nodes: laid.nodes,
      edges: laid.edges,
      fitSignature: prep.fitSignature,
      viewScopeKey: prep.flowScopeKey,
      breadcrumbs: [],
      activeRingCount: prep.projection.neighbors.length,
      totalPreviewNodeCount: prep.totalPreviewNodeCount,
      skipLayerDelays: true,
      archEntranceCommit: {
        scopeKey: prep.flowScopeKey,
        ringSchedulesById: laid.ringSchedulesById,
      },
    },
  };
}

export function buildFlowFocusTreeGraph(options: {
  preview: PreviewGraph;
  activeProjectId: string;
  flowFocusNodeId: string;
  layoutDirection: LayoutDirection;
  dimsVersion: number;
  measuredDims: Map<string, { width: number; height: number }>;
}): {
  initialNodes: CockpitFlowNode[];
  nextEdges: CockpitFlowEdge[];
  nextRootCardIds: Set<string>;
  fallbackTriggered: boolean;
  fitSignature: string;
  viewScopeKey: string;
  totalPreviewNodeCount: number;
} {
  const prep = prepareFlowFocusGraph({
    ...options,
    layoutMode: "tree",
  });
  if (!prep) {
    return {
      initialNodes: [],
      nextEdges: [],
      nextRootCardIds: new Set<string>(),
      fallbackTriggered: true,
      fitSignature: "",
      viewScopeKey: "",
      totalPreviewNodeCount: options.preview.nodes.length,
    };
  }

  const focusId = prep.focusPreviewNode.id;
  let incomingOnlyCount = 0;
  let outgoingOnlyCount = 0;
  for (const edge of prep.projection.edges) {
    if (edge.bidirectional) continue;
    if (edge.target === focusId) incomingOnlyCount += 1;
    else if (edge.source === focusId) outgoingOnlyCount += 1;
  }
  const biAsIncoming = incomingOnlyCount === 0 && outgoingOnlyCount > 0;

  const orientedEdges = prep.projection.edges.map((edge) => {
    if (!edge.bidirectional) return edge;
    const neighborId = edge.source === focusId ? edge.target : edge.source;
    const nextSource = biAsIncoming ? neighborId : focusId;
    const nextTarget = biAsIncoming ? focusId : neighborId;
    if (edge.source === nextSource && edge.target === nextTarget) {
      return edge;
    }
    return {
      ...edge,
      source: nextSource,
      target: nextTarget,
    };
  });

  const nextEdges = annotateParallelEdges(
    orientedEdges.map((edge) =>
      buildFlowEdge(edge, { entranceKey: prep.flowScopeKey }),
    ),
  );

  return {
    initialNodes: [prep.centerRfNode, ...prep.neighborRfNodes],
    nextEdges,
    nextRootCardIds: prep.nextRootCardIds,
    fallbackTriggered: false,
    fitSignature: prep.fitSignature,
    viewScopeKey: prep.flowScopeKey,
    totalPreviewNodeCount: prep.totalPreviewNodeCount,
  };
}
