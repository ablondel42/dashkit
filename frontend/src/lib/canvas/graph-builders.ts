/** Pure React Flow node/edge builders for Architecture radial and Full Graph views. */

import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  GRAPH_STROKE_WIDTH,
  MAX_VISIBLE_SATELLITES,
  MINI_SATELLITE_SIZE,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import { extractPreservedArchSchedules } from "@/lib/canvas/entrance";
import { projectArchitectureGraph } from "@/lib/diagrams";
import { filterCollapsedSubtrees } from "@/lib/layout/collapse";
import { computeRadialLayout } from "@/lib/layout/radial";
import type {
  ArchEntranceTracker,
  CanvasLayoutRunResult,
  CockpitCanvasNode,
  CockpitFlowEdge,
  CockpitFlowNode,
  MiniSatelliteFlowNode,
} from "@/types/canvas";
import type {
  DiagramViewId,
  EdgeFilterMode,
  LayoutDirection,
} from "@/types/cockpit";
import type { PreviewEdge, PreviewGraph, PreviewNode } from "@/types/layout";

/** Collect node IDs that act as hierarchy parents via parentId or hierarchy edges. */
function computeParentChildPresence(
  nodes: PreviewNode[],
  edges: PreviewEdge[],
): Set<string> {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const parentsWithChildren = new Set<string>();

  for (const node of nodes) {
    if (
      node.parentId &&
      node.parentId !== node.id &&
      nodeIds.has(node.parentId)
    ) {
      parentsWithChildren.add(node.parentId);
    }
  }

  for (const edge of edges) {
    if (
      edge.kind === "hierarchy" &&
      edge.source !== edge.target &&
      nodeIds.has(edge.source) &&
      nodeIds.has(edge.target)
    ) {
      parentsWithChildren.add(edge.source);
    }
  }

  return parentsWithChildren;
}

/** Build a non-interactive styled React Flow edge from a preview edge descriptor. */
function buildFlowEdge(
  edge: PreviewEdge,
  options?: {
    entranceKey?: string;
    isSatellite?: boolean;
  },
): CockpitFlowEdge {
  const isHierarchy = edge.kind === "hierarchy";
  const isSatellite = Boolean(options?.isSatellite);
  const isProposed = edge.ghostState === "proposed";
  const isDeleted = edge.ghostState === "deleted";

  let stroke = isHierarchy ? "var(--muted-foreground)" : "var(--primary)";
  let strokeDasharray: string | undefined = isHierarchy ? undefined : "6 6";
  let opacity = isHierarchy ? (isSatellite ? 0.45 : 0.34) : 0.78;

  if (isProposed) {
    stroke = "#10b981";
    strokeDasharray = isHierarchy ? "5 5" : "6 6";
    opacity = 1;
  } else if (isDeleted) {
    stroke = "var(--destructive)";
    strokeDasharray = "4 4";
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
      ...(isSatellite ? { isSatellite: true } : {}),
      highlighted: false,
      ...(options?.entranceKey ? { entranceKey: options.entranceKey } : {}),
    },
  };
}

/** Assign staggered directional entrance delays across positioned Full Graph nodes. */
export function assignEntranceDelays(
  nodes: CockpitCanvasNode[],
  direction: LayoutDirection,
  isLiveGeneration = false,
): CockpitCanvasNode[] {
  const cardNodes = nodes.filter(
    (node): node is CockpitFlowNode => node.type === "cockpit",
  );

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

/** Synchronize Full Graph edge entrance delays with their connected node fade-in timing. */
export function applyFullGraphEdgeDelays(
  nodes: CockpitCanvasNode[],
  edges: CockpitFlowEdge[],
  isLiveGeneration: boolean,
): CockpitFlowEdge[] {
  const nodeDelayById = new Map<string, number>();
  for (const node of nodes) {
    if (node.type === "cockpit") {
      nodeDelayById.set(node.id, node.data.entranceDelayMs ?? 0);
    }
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

/** Return true if double-clicking node navigates a subtree or expands a collapsed card. */
export function hasNodeDoubleClickAction(
  node: CockpitCanvasNode,
  diagramView: DiagramViewId,
): boolean {
  if (node.type !== "cockpit") {
    return diagramView === "architecture";
  }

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

  return Boolean(
    node.data.node.collapsed && node.data.ghostState !== "proposed",
  );
}

/** Build mini-satellite nodes and edges for a parent node's child list. */
function buildParentSatellites(
  parentId: string,
  children: PreviewNode[],
  childEdges: PreviewEdge[],
  directChildCountById: Map<string, number>,
  archScopeKey: string,
): {
  satNodes: MiniSatelliteFlowNode[];
  satEdges: CockpitFlowEdge[];
  satIds: string[];
} {
  const edgeByChildId = new Map(childEdges.map((edge) => [edge.target, edge]));
  const hasOverflow = children.length > MAX_VISIBLE_SATELLITES;
  const shownCount = hasOverflow ? MAX_VISIBLE_SATELLITES - 1 : children.length;
  const shownChildren = children.slice(0, shownCount);
  const overflowChildren = hasOverflow ? children.slice(shownCount) : [];

  const satNodes: MiniSatelliteFlowNode[] = [];
  const satEdges: CockpitFlowEdge[] = [];
  const satIds: string[] = [];

  for (const child of shownChildren) {
    const satId = `sat:${parentId}:${child.id}`;
    satIds.push(satId);
    satNodes.push({
      id: satId,
      type: "miniSatellite",
      zIndex: 8,
      position: { x: 0, y: 0 },
      width: MINI_SATELLITE_SIZE,
      height: MINI_SATELLITE_SIZE,
      selectable: false,
      draggable: false,
      connectable: false,
      deletable: false,
      focusable: false,
      data: {
        parentId,
        nodeId: child.id,
        label:
          child.ghostState === "proposed"
            ? `${child.name} (Proposed)`
            : child.ghostState === "modified"
              ? `${child.name} (Modified)`
              : child.ghostState === "deleted"
                ? `${child.name} (Removed?)`
                : child.name,
        ghostState: child.ghostState,
        hasChildren: (directChildCountById.get(child.id) ?? 0) > 0,
        entranceKey: archScopeKey,
      },
    });

    const rawEdge = edgeByChildId.get(child.id);
    satEdges.push(
      buildFlowEdge(
        {
          id: `sat-edge:${parentId}:${child.id}`,
          source: parentId,
          target: satId,
          label: "",
          kind: "hierarchy",
          ghostState: rawEdge?.ghostState ?? child.ghostState,
        },
        { entranceKey: archScopeKey, isSatellite: true },
      ),
    );
  }

  if (hasOverflow) {
    const satId = `sat:${parentId}:overflow`;
    satIds.push(satId);
    const anyProposed = overflowChildren.some(
      (child) => child.ghostState === "proposed",
    );
    const overflowGhostState = anyProposed ? "proposed" : null;
    satNodes.push({
      id: satId,
      type: "miniSatellite",
      zIndex: 8,
      position: { x: 0, y: 0 },
      width: MINI_SATELLITE_SIZE,
      height: MINI_SATELLITE_SIZE,
      selectable: false,
      draggable: false,
      connectable: false,
      deletable: false,
      focusable: false,
      data: {
        parentId,
        overflowNodeIds: overflowChildren.map((child) => child.id),
        label: `+${overflowChildren.length} more component${overflowChildren.length === 1 ? "" : "s"}`,
        ghostState: overflowGhostState,
        overflowCount: overflowChildren.length,
        entranceKey: archScopeKey,
      },
    });

    satEdges.push(
      buildFlowEdge(
        {
          id: `sat-edge:${parentId}:overflow`,
          source: parentId,
          target: satId,
          label: "",
          kind: "hierarchy",
          ghostState: overflowGhostState,
        },
        { entranceKey: archScopeKey, isSatellite: true },
      ),
    );
  }

  return { satNodes, satEdges, satIds };
}

/** Build and solve the complete radial Architecture canvas graph for a focused scope. */
export function buildArchitectureFlowGraph(options: {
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
  nextSatelliteIds: Set<string>;
  fallbackNextFocusId: string | null | undefined;
} {
  const {
    preview,
    activeProjectId,
    architectureFocusNodeId,
    layoutDirection,
    dimsVersion,
    measuredDims,
    archEntranceTracker,
    isLiveGeneration,
  } = options;

  const projection = projectArchitectureGraph(preview, architectureFocusNodeId);
  const nextRootCardIds = new Set<string>();
  if (projection.focusNode) {
    nextRootCardIds.add(projection.focusNode.id);
  }

  const fallbackNextFocusId =
    architectureFocusNodeId !== null && projection.fallbackTriggered
      ? projection.isSubtree && projection.focusNode
        ? projection.focusNode.id
        : null
      : undefined;

  const focusId = projection.focusNode?.id ?? "__empty__";
  const archScopeSegment =
    projection.isSubtree && projection.focusNode
      ? projection.focusNode.id
      : "__root__";
  const archScopeKey = `${activeProjectId}:architecture:${archScopeSegment}`;
  const {
    isSameScope,
    parentRemainingVisibleMsById,
    preservedRingSchedules,
    preservedSatelliteSchedules,
  } = extractPreservedArchSchedules(
    archEntranceTracker,
    archScopeKey,
    performance.now(),
  );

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

  const satellitesByParentId = new Map<string, MiniSatelliteFlowNode[]>();
  const satelliteEdges: CockpitFlowEdge[] = [];
  const nextSatelliteIds = new Set<string>();

  for (const container of projection.containers) {
    const children = projection.directChildrenById.get(container.id) ?? [];
    if (children.length === 0) continue;

    const childEdges =
      projection.satelliteEdgesByParentId.get(container.id) ?? [];
    const { satNodes, satEdges, satIds } = buildParentSatellites(
      container.id,
      children,
      childEdges,
      projection.directChildCountById,
      archScopeKey,
    );
    for (const satId of satIds) nextSatelliteIds.add(satId);
    satelliteEdges.push(...satEdges);
    satellitesByParentId.set(container.id, satNodes);
  }

  for (const ancestor of projection.ancestors) {
    const siblings = projection.ancestorSiblingsById.get(ancestor.id) ?? [];
    if (siblings.length === 0) continue;

    const sibEdges =
      projection.ancestorSatelliteEdgesById.get(ancestor.id) ?? [];
    const { satNodes, satEdges, satIds } = buildParentSatellites(
      ancestor.id,
      siblings,
      sibEdges,
      projection.directChildCountById,
      archScopeKey,
    );
    for (const satId of satIds) nextSatelliteIds.add(satId);
    satelliteEdges.push(...satEdges);
    satellitesByParentId.set(ancestor.id, satNodes);
  }

  const ancestorRfNodes: CockpitFlowNode[] = projection.ancestors.map(
    (previewNode) => {
      const dims = measuredDims.get(`${previewNode.id}:card`);
      const { ghostState, stagedChangeId, ...graphNode } = previewNode;
      return {
        id: previewNode.id,
        type: "cockpit",
        zIndex: 9,
        position: { x: 0, y: 0 },
        width: dims?.width ?? DEFAULT_NODE_WIDTH,
        height: dims?.height ?? DEFAULT_NODE_HEIGHT,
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
    ...Array.from(nextSatelliteIds),
  ]
    .sort()
    .join(",");
  const visibleEdgeKey = [
    ...projection.ancestorEdges,
    ...projection.edges,
  ]
    .map((edge) => `${edge.source}->${edge.target}`)
    .sort()
    .join(",");
  const fitSignature = `${activeProjectId}:architecture-radial:${focusId}:${dimsVersion}:${visibleNodeKey}|${visibleEdgeKey}`;

  const laid = computeRadialLayout(
    rootRfNode,
    ringRfNodes,
    [...ancestorRfEdges, ...radialEdges, ...satelliteEdges],
    {
      satellitesByParentId,
      ancestorNodes: ancestorRfNodes,
      directionAngle: projection.directionAngle,
      isLiveGeneration,
      ...(isSameScope
        ? {
            parentRemainingVisibleMsById,
            preservedRingSchedules,
            preservedSatelliteSchedules,
          }
        : {}),
    },
  );

  return {
    nextRootCardIds,
    nextSatelliteIds,
    fallbackNextFocusId,
    result: {
      nodes: laid.nodes,
      edges: laid.edges,
      fitSignature,
      viewScopeKey: archScopeKey,
      breadcrumbs: projection.breadcrumbs,
      activeRingCount: projection.containers.length,
      skipLayerDelays: true,
      archEntranceCommit: {
        scopeKey: archScopeKey,
        parentVisibleDurationById: laid.parentVisibleDurationById,
        ringSchedulesById: laid.ringSchedulesById,
        satelliteSchedulesById: laid.satelliteSchedulesById,
      },
    },
  };
}

/** Build initial unpositioned nodes, filtered edges, and fit signature for Full Graph view. */
export function buildFullFlowGraph(options: {
  preview: PreviewGraph;
  activeProjectId: string;
  layoutDirection: LayoutDirection;
  edgeFilter: EdgeFilterMode;
  dimsVersion: number;
  measuredDims: Map<string, { width: number; height: number }>;
}): {
  initialNodes: CockpitFlowNode[];
  nextEdges: CockpitFlowEdge[];
  nextRootCardIds: Set<string>;
  fitSignature: string;
  viewScopeKey: string;
} {
  const {
    preview,
    activeProjectId,
    layoutDirection,
    edgeFilter,
    dimsVersion,
    measuredDims,
  } = options;

  const entranceKey = `${activeProjectId}:graph`;
  const parentsWithChildren = computeParentChildPresence(
    preview.nodes,
    preview.edges,
  );
  const filtered = filterCollapsedSubtrees(preview.nodes, preview.edges);
  const nextRootCardIds = new Set(
    filtered.nodes.filter((node) => !node.parentId).map((node) => node.id),
  );

  const filteredByKind = filtered.edges.filter((edge) =>
    edgeFilter === "all" ? true : edge.kind === edgeFilter,
  );

  const initialNodes: CockpitFlowNode[] = filtered.nodes.map((previewNode) => {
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
        ...(isRootCard
          ? {
              directChildCount: preview.nodes.filter(
                (candidate) =>
                  candidate.id !== previewNode.id &&
                  candidate.parentId === previewNode.id,
              ).length,
              internalChildCount: Math.max(0, preview.nodes.length - 1),
            }
          : {}),
        hiddenDescendantCount:
          filtered.hiddenDescendantCounts.get(previewNode.id) ?? 0,
        hasChildren: parentsWithChildren.has(previewNode.id),
        isRunning: false,
        ghostState,
        stagedChangeId,
        layoutDirection,
        entranceKey,
      },
    };
  });

  const nextEdges = filteredByKind.map((edge) =>
    buildFlowEdge(edge, { entranceKey }),
  );
  const visibleNodeKey = filtered.nodes
    .map((node) => node.id)
    .sort()
    .join(",");
  const visibleEdgeKey = filteredByKind
    .map((edge) => `${edge.source}->${edge.target}:${edge.kind}`)
    .sort()
    .join(",");
  const fitSignature = `${activeProjectId}:graph:${layoutDirection}:${edgeFilter}:${dimsVersion}:${visibleNodeKey}|${visibleEdgeKey}`;

  return {
    initialNodes,
    nextEdges,
    nextRootCardIds,
    fitSignature,
    viewScopeKey: entranceKey,
  };
}
