/** Pure React Flow node/edge builders for Architecture radial and Full Graph views. */

import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  ENABLE_EDGE_ANIMATIONS,
  GRAPH_STROKE_WIDTH,
  MAX_VISIBLE_SATELLITES,
  MINI_SATELLITE_SIZE,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import { extractPreservedArchSchedules } from "@/lib/canvas/entrance";
import { resolveContainerType } from "@/lib/containerMeta";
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
export function computeParentChildPresence(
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
export function buildFlowEdge(
  edge: PreviewEdge,
  options?: {
    bidirectional?: boolean;
    rolledUpCount?: number;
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
    strokeDasharray = undefined;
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
      bidirectional: options?.bidirectional ?? false,
      rolledUpCount: options?.rolledUpCount ?? 1,
      highlighted: false,
      dimmed: false,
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
  const boundaryPosById = new Map<string, { x: number; y: number }>();
  for (const node of nodes) {
    if (node.type === "systemBoundary") {
      boundaryPosById.set(node.id, node.position);
    }
  }

  const cardNodes = nodes.filter(
    (node): node is CockpitFlowNode => node.type === "cockpit",
  );
  const absPosition = (node: CockpitFlowNode): { x: number; y: number } => {
    const parentOffset = node.parentId
      ? boundaryPosById.get(node.parentId)
      : undefined;
    return {
      x: node.position.x + (parentOffset?.x ?? 0),
      y: node.position.y + (parentOffset?.y ?? 0),
    };
  };

  const bucketSize = direction === "DOWN" ? 80 : 120;
  const primaryCoord = (node: CockpitFlowNode): number => {
    const abs = absPosition(node);
    return direction === "DOWN" ? abs.y : abs.x;
  };
  const secondaryCoord = (node: CockpitFlowNode): number => {
    const abs = absPosition(node);
    return direction === "DOWN" ? abs.x : abs.y;
  };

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
      entranceDelayMs:
        node.type === "systemBoundary" ? 0 : (delayById.get(node.id) ?? 0),
      ...(isLiveGeneration && node.type !== "systemBoundary"
        ? { entranceDurationMs: 520 }
        : {}),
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
  const edgeDurationMs = ENABLE_EDGE_ANIMATIONS
    ? isLiveGeneration
      ? 480
      : undefined
    : isLiveGeneration
      ? 520
      : undefined;

  return edges.map((edge) => {
    if (!edge.data) return edge;
    if (ENABLE_EDGE_ANIMATIONS && edge.data.edge.kind !== "hierarchy") {
      return edge;
    }
    const targetDelay = nodeDelayById.get(edge.target) ?? 0;
    const entranceDelayMs = ENABLE_EDGE_ANIMATIONS
      ? Math.max(0, targetDelay - 100)
      : Math.max(nodeDelayById.get(edge.source) ?? 0, targetDelay);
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
    return false;
  }

  if (node.data.node.kind === "system") {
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

  const focusId = projection.focusNode?.id ?? "system";
  const archScopeKey = `${activeProjectId}:architecture:${focusId}`;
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
  const centerResolvedType =
    projection.focusNode && projection.focusNode.kind !== "system"
      ? (projection.resolvedTypesById.get(projection.focusNode.id) ??
        resolveContainerType(projection.focusNode))
      : undefined;

  const hasProposedRootEdge = projection.focusNode
    ? projection.edges.some(
        (edge) =>
          edge.ghostState === "proposed" &&
          (edge.source === projection.focusNode!.id ||
            edge.target === projection.focusNode!.id),
      )
    : false;

  const rootRfNode: CockpitFlowNode | null = projection.focusNode
    ? (() => {
        const previewNode = projection.focusNode;
        const dims = measuredDims.get(`${previewNode.id}:root`);
        const { ghostState, ...graphNode } = previewNode;
        return {
          id: previewNode.id,
          type: "cockpit",
          zIndex: 10,
          position: { x: 0, y: 0 },
          width: dims?.width ?? ROOT_NODE_WIDTH,
          height: dims?.height ?? ROOT_NODE_HEIGHT,
          draggable: false,
          deletable: false,
          ...(dims ? { measured: dims } : {}),
          data: {
            node: graphNode,
            ...(centerResolvedType
              ? {
                  resolvedContainerType: centerResolvedType,
                  isExternal: centerResolvedType === "external",
                }
              : {}),
            diagramView: "architecture",
            isFocusedSubtreeRoot: projection.isSubtree,
            parentFocusId: parentBreadcrumb?.id ?? null,
            parentFocusName: parentBreadcrumb?.name,
            directChildCount:
              projection.directChildCountById.get(previewNode.id) ?? 0,
            internalChildCount:
              projection.internalChildCountById.get(previewNode.id) ?? 0,
            hiddenDescendantCount: projection.rootHiddenCount,
            hasChildren: projection.rootHasChildren,
            isRunning: false,
            ghostState,
            layoutDirection,
            entranceKey: archScopeKey,
            pulseWithEdgeSweep: hasProposedRootEdge,
          },
        };
      })()
    : null;

  const ringRfNodes: CockpitFlowNode[] = projection.containers.map(
    (previewNode) => {
      const dims = measuredDims.get(`${previewNode.id}:card`);
      const { ghostState, ...graphNode } = previewNode;
      const resolvedType =
        projection.resolvedTypesById.get(previewNode.id) ??
        resolveContainerType(previewNode);
      return {
        id: previewNode.id,
        type: "cockpit",
        zIndex: 10,
        position: { x: 0, y: 0 },
        width: dims?.width ?? DEFAULT_NODE_WIDTH,
        height: dims?.height ?? DEFAULT_NODE_HEIGHT,
        draggable: false,
        deletable: false,
        ...(dims ? { measured: dims } : {}),
        data: {
          node: graphNode,
          resolvedContainerType: resolvedType,
          isExternal: resolvedType === "external",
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
    const edgeByChildId = new Map(childEdges.map((edge) => [edge.target, edge]));

    const hasOverflow = children.length > MAX_VISIBLE_SATELLITES;
    const shownCount = hasOverflow
      ? MAX_VISIBLE_SATELLITES - 1
      : children.length;
    const shownChildren = children.slice(0, shownCount);
    const overflowChildren = hasOverflow ? children.slice(shownCount) : [];

    const parentSatNodes: MiniSatelliteFlowNode[] = [];

    for (const child of shownChildren) {
      const satId = `sat:${container.id}:${child.id}`;
      nextSatelliteIds.add(satId);
      const resolvedType =
        projection.resolvedTypesById.get(child.id) ??
        resolveContainerType(child);
      parentSatNodes.push({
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
          parentId: container.id,
          label:
            child.ghostState === "proposed"
              ? `${child.name} (Proposed)`
              : child.ghostState === "modified"
                ? `${child.name} (Modified)`
                : child.ghostState === "deleted"
                  ? `${child.name} (Removed?)`
                  : child.name,
          resolvedContainerType: resolvedType,
          ghostState: child.ghostState,
          entranceKey: archScopeKey,
        },
      });

      const rawEdge = edgeByChildId.get(child.id);
      satelliteEdges.push(
        buildFlowEdge(
          {
            id: `sat-edge:${container.id}:${child.id}`,
            source: container.id,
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
      const satId = `sat:${container.id}:overflow`;
      nextSatelliteIds.add(satId);
      const anyProposed = overflowChildren.some(
        (child) => child.ghostState === "proposed",
      );
      const overflowGhostState = anyProposed ? "proposed" : null;
      parentSatNodes.push({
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
          parentId: container.id,
          label: `+${overflowChildren.length} more component${overflowChildren.length === 1 ? "" : "s"}`,
          resolvedContainerType: "service",
          ghostState: overflowGhostState,
          overflowCount: overflowChildren.length,
          entranceKey: archScopeKey,
        },
      });

      satelliteEdges.push(
        buildFlowEdge(
          {
            id: `sat-edge:${container.id}:overflow`,
            source: container.id,
            target: satId,
            label: "",
            kind: "hierarchy",
            ghostState: overflowGhostState,
          },
          { entranceKey: archScopeKey, isSatellite: true },
        ),
      );
    }

    satellitesByParentId.set(container.id, parentSatNodes);
  }

  const radialEdges = projection.edges.map((edge) =>
    buildFlowEdge(edge, { entranceKey: archScopeKey }),
  );
  const visibleNodeKey = [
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
  const visibleEdgeKey = projection.edges
    .map((edge) => `${edge.source}->${edge.target}`)
    .sort()
    .join(",");
  const fitSignature = `${activeProjectId}:architecture-radial:${focusId}:${dimsVersion}:${visibleNodeKey}|${visibleEdgeKey}`;

  const laid = computeRadialLayout(
    rootRfNode,
    ringRfNodes,
    [...radialEdges, ...satelliteEdges],
    {
      satellitesByParentId,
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
    filtered.nodes
      .filter((node) => node.kind === "system")
      .map((node) => node.id),
  );

  const filteredByKind = filtered.edges.filter((edge) =>
    edgeFilter === "all" ? true : edge.kind === edgeFilter,
  );
  const hasProposedSystemEdge = filteredByKind.some(
    (edge) =>
      edge.ghostState === "proposed" &&
      (edge.source === "system" || edge.target === "system"),
  );

  const initialNodes: CockpitFlowNode[] = filtered.nodes.map((previewNode) => {
    const isRootCard = previewNode.kind === "system";
    const dims = measuredDims.get(
      `${previewNode.id}:${isRootCard ? "root" : "card"}`,
    );
    const { ghostState, ...graphNode } = previewNode;
    const resolvedType =
      previewNode.kind === "system"
        ? undefined
        : resolveContainerType(previewNode);
    return {
      id: previewNode.id,
      type: "cockpit",
      zIndex: 10,
      position: { x: 0, y: 0 },
      width:
        dims?.width ?? (isRootCard ? ROOT_NODE_WIDTH : DEFAULT_NODE_WIDTH),
      height:
        dims?.height ?? (isRootCard ? ROOT_NODE_HEIGHT : DEFAULT_NODE_HEIGHT),
      draggable: false,
      deletable: false,
      ...(dims ? { measured: dims } : {}),
      data: {
        node: graphNode,
        ...(resolvedType
          ? {
              resolvedContainerType: resolvedType,
              isExternal: resolvedType === "external",
            }
          : {}),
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
        layoutDirection,
        entranceKey,
        pulseWithEdgeSweep: isRootCard && hasProposedSystemEdge,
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
