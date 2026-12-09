/** Pure graph preview, collapse filtering, and ELK layered layout helpers. */

import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk.bundled.js";
import { Position } from "@xyflow/react";
import type { Edge, InternalNode, Node } from "@xyflow/react";
import { isContainerType } from "@/lib/containerMeta";
import type {
  CockpitEdgeData,
  CockpitNodeData,
  EdgeRouteData,
  EdgeRoutePoint,
  GhostDiffKind,
  GraphEdge,
  GraphNode,
  LayoutDirection,
  MiniSatelliteNodeData,
  StagedChange,
} from "@/types/cockpit";

export const DEFAULT_NODE_WIDTH = 280;
export const DEFAULT_NODE_HEIGHT = 136;
export const MINI_SATELLITE_SIZE = 32;
export const MAX_VISIBLE_SATELLITES = 8;

export interface PreviewNode extends GraphNode {
  ghostState: GhostDiffKind | null;
}

export interface PreviewEdge extends GraphEdge {
  ghostState: GhostDiffKind | null;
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

const elk = new ELK();

function readString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function buildProposedNode(change: StagedChange): GraphNode {
  const payload = change.payload;
  const id = readString(payload.id) ?? change.targetId;
  const rawParentId =
    "parentId" in payload ? payload.parentId : payload.parent_id;
  const rawIsolated =
    typeof payload.isolatedSession === "boolean"
      ? payload.isolatedSession
      : payload.isolated_session;
  const rawCreatedBy =
    payload.createdBy !== undefined ? payload.createdBy : payload.created_by;
  const rawContainerType =
    "containerType" in payload
      ? payload.containerType
      : payload.container_type;

  return {
    id,
    kind: payload.kind === "system" ? "system" : "component",
    containerType: isContainerType(rawContainerType) ? rawContainerType : null,
    name: readString(payload.name) ?? id,
    description: typeof payload.description === "string" ? payload.description : "",
    tags: readStringArray(payload.tags),
    prompt: typeof payload.prompt === "string" ? payload.prompt : "",
    parentId: readNullableString(rawParentId),
    isolatedSession: typeof rawIsolated === "boolean" ? rawIsolated : false,
    collapsed: typeof payload.collapsed === "boolean" ? payload.collapsed : false,
    createdBy: rawCreatedBy === "user" ? "user" : "agent",
  };
}

function applyNodePatch(
  node: PreviewNode,
  payload: Record<string, unknown>,
): PreviewNode {
  const next: PreviewNode = { ...node };
  if (typeof payload.name === "string") next.name = payload.name;
  if (typeof payload.description === "string") {
    next.description = payload.description;
  }
  if (Array.isArray(payload.tags)) next.tags = readStringArray(payload.tags);
  if (typeof payload.prompt === "string") next.prompt = payload.prompt;
  if (payload.kind === "system" || payload.kind === "component") {
    next.kind = payload.kind;
  }
  if ("containerType" in payload) {
    next.containerType = isContainerType(payload.containerType)
      ? payload.containerType
      : null;
  } else if ("container_type" in payload) {
    next.containerType = isContainerType(payload.container_type)
      ? payload.container_type
      : null;
  }
  if ("parentId" in payload) {
    next.parentId = readNullableString(payload.parentId);
  } else if ("parent_id" in payload) {
    next.parentId = readNullableString(payload.parent_id);
  }
  if (typeof payload.isolatedSession === "boolean") {
    next.isolatedSession = payload.isolatedSession;
  } else if (typeof payload.isolated_session === "boolean") {
    next.isolatedSession = payload.isolated_session;
  }
  if (typeof payload.collapsed === "boolean") {
    next.collapsed = payload.collapsed;
  }
  next.ghostState = node.ghostState === "proposed" ? "proposed" : "modified";
  return next;
}

/**
 * Project committed nodes and edges with optional non-rejected staged diff overlays.
 */
export function buildPreviewGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  stagedChanges: StagedChange[],
  ghostPreview: boolean,
): PreviewGraph {
  if (!ghostPreview) {
    return {
      nodes: nodes.map((node) => ({ ...node, ghostState: null })),
      edges: edges.map((edge) => ({ ...edge, ghostState: null })),
    };
  }

  const nodeMap = new Map<string, PreviewNode>();
  for (const node of nodes) {
    nodeMap.set(node.id, { ...node, ghostState: null });
  }

  const edgeMap = new Map<string, PreviewEdge>();
  for (const edge of edges) {
    edgeMap.set(edge.id, { ...edge, ghostState: null });
  }

  for (const change of stagedChanges) {
    if (change.status === "rejected") continue;

    switch (change.op) {
      case "create_node": {
        const created = buildProposedNode(change);
        nodeMap.set(created.id, { ...created, ghostState: "proposed" });
        break;
      }
      case "update_node": {
        const existing = nodeMap.get(change.targetId);
        if (!existing) break;
        const patched = applyNodePatch(existing, change.payload);
        nodeMap.set(existing.id, patched);

        if ("parentId" in change.payload || "parent_id" in change.payload) {
          for (const [edgeId, edge] of edgeMap) {
            if (edge.kind === "hierarchy" && edge.target === existing.id) {
              if (edge.ghostState === "proposed") {
                edgeMap.delete(edgeId);
              } else {
                edgeMap.set(edgeId, { ...edge, ghostState: "deleted" });
              }
            }
          }
          if (patched.parentId && nodeMap.has(patched.parentId)) {
            const hasActiveHierarchy = Array.from(edgeMap.values()).some(
              (edge) =>
                edge.kind === "hierarchy" &&
                edge.source === patched.parentId &&
                edge.target === existing.id &&
                edge.ghostState !== "deleted",
            );
            if (!hasActiveHierarchy) {
              const previewEdgeId = `preview-hier-${patched.parentId}-${existing.id}`;
              edgeMap.set(previewEdgeId, {
                id: previewEdgeId,
                source: patched.parentId,
                target: existing.id,
                label: "",
                kind: "hierarchy",
                ghostState: "proposed",
              });
            }
          }
        }
        break;
      }
      case "delete_node": {
        if (change.targetId === "system") break;
        const existing = nodeMap.get(change.targetId);
        if (existing) {
          nodeMap.set(existing.id, { ...existing, ghostState: "deleted" });
        }
        break;
      }
      case "create_edge": {
        const id = readString(change.payload.id) ?? change.targetId;
        const source = readString(change.payload.source);
        const target = readString(change.payload.target);
        if (!source || !target || source === target) break;
        const sourceNode = nodeMap.get(source);
        const targetNode = nodeMap.get(target);
        if (!sourceNode || !targetNode) break;
        const label =
          typeof change.payload.label === "string" ? change.payload.label : "";
        const kind =
          change.payload.kind === "hierarchy" ? "hierarchy" : "relation";

        if (kind === "hierarchy") {
          for (const [edgeId, edge] of edgeMap) {
            if (edge.kind === "hierarchy" && edge.target === target) {
              if (edge.ghostState === "proposed") {
                edgeMap.delete(edgeId);
              } else {
                edgeMap.set(edgeId, { ...edge, ghostState: "deleted" });
              }
            }
          }
          nodeMap.set(target, { ...targetNode, parentId: source });
        }

        edgeMap.set(id, {
          id,
          source,
          target,
          label,
          kind,
          ghostState: "proposed",
        });
        break;
      }
      case "delete_edge": {
        const existing = edgeMap.get(change.targetId);
        if (existing) {
          edgeMap.set(existing.id, { ...existing, ghostState: "deleted" });
          if (existing.kind === "hierarchy") {
            const targetNode = nodeMap.get(existing.target);
            if (targetNode && targetNode.parentId === existing.source) {
              nodeMap.set(existing.target, { ...targetNode, parentId: null });
            }
          }
        }
        break;
      }
    }
  }

  let deletedPropagationChanged = true;
  while (deletedPropagationChanged) {
    deletedPropagationChanged = false;
    for (const [nodeId, node] of nodeMap) {
      if (nodeId === "system" || node.ghostState === "deleted") continue;
      if (node.parentId && nodeMap.get(node.parentId)?.ghostState === "deleted") {
        nodeMap.set(nodeId, { ...node, ghostState: "deleted" });
        deletedPropagationChanged = true;
      }
    }
    for (const edge of edgeMap.values()) {
      if (
        edge.kind === "hierarchy" &&
        edge.ghostState !== "deleted" &&
        edge.target !== "system" &&
        nodeMap.get(edge.source)?.ghostState === "deleted"
      ) {
        const targetNode = nodeMap.get(edge.target);
        if (targetNode && targetNode.ghostState !== "deleted") {
          nodeMap.set(edge.target, { ...targetNode, ghostState: "deleted" });
          deletedPropagationChanged = true;
        }
      }
    }
  }

  for (const [edgeId, edge] of edgeMap) {
    const sourceNode = nodeMap.get(edge.source);
    const targetNode = nodeMap.get(edge.target);
    if (
      (sourceNode?.ghostState === "deleted" ||
        targetNode?.ghostState === "deleted") &&
      edge.ghostState !== "deleted"
    ) {
      edgeMap.set(edgeId, { ...edge, ghostState: "deleted" });
    }
  }

  return {
    nodes: Array.from(nodeMap.values()),
    edges: Array.from(edgeMap.values()),
  };
}

/**
 * Hide strict descendants of collapsed nodes along parentId and hierarchy edges.
 */
export function filterCollapsedSubtrees<
  TNode extends GraphNode,
  TEdge extends GraphEdge,
>(nodes: TNode[], edges: TEdge[]): CollapsedSubtreeResult<TNode, TEdge> {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const childrenByParent = new Map<string, Set<string>>();

  const addChild = (parentId: string, childId: string): void => {
    if (parentId === childId) return;
    if (!nodeIds.has(parentId) || !nodeIds.has(childId)) return;
    let children = childrenByParent.get(parentId);
    if (!children) {
      children = new Set<string>();
      childrenByParent.set(parentId, children);
    }
    children.add(childId);
  };

  for (const node of nodes) {
    if (node.parentId) {
      addChild(node.parentId, node.id);
    }
  }

  for (const edge of edges) {
    if (edge.kind === "hierarchy") {
      addChild(edge.source, edge.target);
    }
  }

  const collectStrictDescendants = (rootId: string): Set<string> => {
    const descendants = new Set<string>();
    const queue = Array.from(childrenByParent.get(rootId) ?? []);
    let index = 0;

    while (index < queue.length) {
      const current = queue[index++];
      if (current === rootId || descendants.has(current)) continue;
      descendants.add(current);
      const nextChildren = childrenByParent.get(current);
      if (nextChildren) {
        for (const child of nextChildren) {
          if (child !== rootId && !descendants.has(child)) {
            queue.push(child);
          }
        }
      }
    }

    return descendants;
  };

  const hiddenIds = new Set<string>();
  const descendantsByCollapsed = new Map<string, Set<string>>();

  for (const node of nodes) {
    if (!node.collapsed) continue;
    const descendants = collectStrictDescendants(node.id);
    descendantsByCollapsed.set(node.id, descendants);
    for (const descendantId of descendants) {
      hiddenIds.add(descendantId);
    }
  }

  const visibleNodes = nodes.filter((node) => !hiddenIds.has(node.id));
  const visibleNodeIds = new Set(visibleNodes.map((node) => node.id));
  const visibleEdges = edges.filter(
    (edge) => visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target),
  );

  const hiddenDescendantCounts = new Map<string, number>();
  for (const node of visibleNodes) {
    if (!node.collapsed) continue;
    hiddenDescendantCounts.set(
      node.id,
      descendantsByCollapsed.get(node.id)?.size ?? 0,
    );
  }

  return {
    nodes: visibleNodes,
    edges: visibleEdges,
    hiddenDescendantCounts,
  };
}

export interface ElkLayoutOptions {
  direction?: LayoutDirection;
}

export interface ElkLayoutResult<
  TNode extends Node = Node<CockpitNodeData>,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
> {
  nodes: TNode[];
  edges: TEdge[];
}

function resolveDimension(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function cleanOrthogonalPoints(rawPoints: EdgeRoutePoint[]): EdgeRoutePoint[] {
  const deduped: EdgeRoutePoint[] = [];
  for (const pt of rawPoints) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.5) {
      deduped.push({ x: pt.x, y: pt.y });
    }
  }
  if (deduped.length <= 2) {
    return deduped;
  }

  const simplified: EdgeRoutePoint[] = [deduped[0]];
  for (let i = 1; i < deduped.length - 1; i++) {
    const a = simplified[simplified.length - 1];
    const b = deduped[i];
    const c = deduped[i + 1];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const bcx = c.x - b.x;
    const bcy = c.y - b.y;
    const lenAB = Math.hypot(abx, aby);
    const lenBC = Math.hypot(bcx, bcy);
    if (lenAB < 0.5 || lenBC < 0.5) continue;
    const cross = abx * bcy - aby * bcx;
    const dot = abx * bcx + aby * bcy;
    if (Math.abs(cross) <= 0.5 && dot > 0) {
      continue;
    }
    simplified.push(b);
  }
  simplified.push(deduped[deduped.length - 1]);
  return simplified;
}

/**
 * Compute layered ELK node coordinates and orthogonal edge routes.
 */
export async function computeElkLayout<
  TNode extends Node = Node<CockpitNodeData>,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
>(
  rfNodes: TNode[],
  rfEdges: TEdge[],
  options: LayoutDirection | ElkLayoutOptions = "DOWN",
): Promise<ElkLayoutResult<TNode, TEdge>> {
  if (rfNodes.length === 0) {
    return { nodes: [], edges: rfEdges };
  }

  const direction: LayoutDirection =
    typeof options === "string" ? options : (options.direction ?? "DOWN");

  const nodeIds = new Set(rfNodes.map((node) => node.id));
  const validEdges = rfEdges.filter(
    (edge) =>
      edge.source !== edge.target &&
      nodeIds.has(edge.source) &&
      nodeIds.has(edge.target),
  );

  const elkEdges: ElkExtendedEdge[] = validEdges.map((edge) => ({
    id: edge.id,
    sources: [edge.source],
    targets: [edge.target],
  }));

  const elkGraph: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction,
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.mergeEdges": "false",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.crossingMinimization.greedySwitch.type": "TWO_SIDED",
      "elk.layered.thoroughness": "20",
      "elk.spacing.nodeNode": "64",
      "elk.spacing.edgeNode": "28",
      "elk.spacing.edgeEdge": "16",
      "elk.layered.spacing.nodeNodeBetweenLayers": "96",
      "elk.layered.spacing.edgeNodeBetweenLayers": "28",
      "elk.layered.spacing.edgeEdgeBetweenLayers": "16",
    },
    children: rfNodes.map((node) => ({
      id: node.id,
      width: resolveDimension(
        node.measured?.width ?? node.width,
        DEFAULT_NODE_WIDTH,
      ),
      height: resolveDimension(
        node.measured?.height ?? node.height,
        DEFAULT_NODE_HEIGHT,
      ),
    })),
    edges: elkEdges,
  };

  const layouted = await elk.layout(elkGraph);
  const positionById = new Map<string, EdgeRoutePoint>();
  for (const child of layouted.children ?? []) {
    positionById.set(child.id, {
      x: child.x ?? 0,
      y: child.y ?? 0,
    });
  }

  const elkEdgeById = new Map<string, ElkExtendedEdge>();
  for (const edge of layouted.edges ?? []) {
    elkEdgeById.set(edge.id, edge);
  }

  const sourcePosition =
    direction === "DOWN" ? Position.Bottom : Position.Right;
  const targetPosition = direction === "DOWN" ? Position.Top : Position.Left;

  const layoutedNodes = rfNodes.map((node) => {
    const pos = positionById.get(node.id) ?? node.position;
    return {
      ...node,
      position: { x: pos.x, y: pos.y },
      sourcePosition,
      targetPosition,
    };
  });

  const layoutedEdges = rfEdges.map((edge) => {
    const elkEdge = elkEdgeById.get(edge.id);
    const section = elkEdge?.sections?.[0];
    const sourceOrigin = positionById.get(edge.source);
    const targetOrigin = positionById.get(edge.target);

    if (!section || !sourceOrigin || !targetOrigin) {
      if (!edge.data) return edge;
      return {
        ...edge,
        data: {
          ...edge.data,
          route: null,
        },
      };
    }

    const points = cleanOrthogonalPoints([
      section.startPoint,
      ...(section.bendPoints ?? []),
      section.endPoint,
    ]);

    const route: EdgeRouteData = {
      points,
      sourceOrigin,
      targetOrigin,
    };

    if (!edge.data) return edge;
    return {
      ...edge,
      data: {
        ...edge.data,
        route,
      },
    };
  });

  return {
    nodes: layoutedNodes,
    edges: layoutedEdges,
  };
}

/**
 * Compute compound ELK layout with a System Boundary group enclosing internal
 * containers and external containers positioned outside, transforming coordinates
 * cleanly between boundary-relative React Flow child nodes and absolute edge routes.
 */
export async function computeCompoundElkLayout<
  TBoundary extends Node,
  TContainer extends Node,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
>(
  boundaryNode: TBoundary,
  internalNodes: TContainer[],
  externalNodes: TContainer[],
  rfEdges: TEdge[],
  options: LayoutDirection | ElkLayoutOptions = "DOWN",
): Promise<ElkLayoutResult<TBoundary | TContainer, TEdge>> {
  const direction: LayoutDirection =
    typeof options === "string" ? options : (options.direction ?? "DOWN");

  const internalIds = new Set(internalNodes.map((node) => node.id));
  const externalIds = new Set(externalNodes.map((node) => node.id));
  const allContainerIds = new Set([...internalIds, ...externalIds]);

  const validEdges = rfEdges.filter(
    (edge) =>
      edge.source !== edge.target &&
      allContainerIds.has(edge.source) &&
      allContainerIds.has(edge.target),
  );

  const internalElkEdges: ElkExtendedEdge[] = [];
  const rootElkEdges: ElkExtendedEdge[] = [];

  for (const edge of validEdges) {
    const elkEdge: ElkExtendedEdge = {
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target],
    };
    if (internalIds.has(edge.source) && internalIds.has(edge.target)) {
      internalElkEdges.push(elkEdge);
    } else {
      rootElkEdges.push(elkEdge);
    }
  }

  const elkBoundary: ElkNode = {
    id: boundaryNode.id,
    layoutOptions: {
      "elk.padding": "[top=72,left=36,bottom=36,right=36]",
      "elk.spacing.nodeNode": "56",
      "elk.spacing.edgeNode": "24",
      "elk.spacing.edgeEdge": "14",
      "elk.layered.spacing.nodeNodeBetweenLayers": "88",
      "elk.layered.spacing.edgeNodeBetweenLayers": "24",
      "elk.layered.spacing.edgeEdgeBetweenLayers": "14",
    },
    children: internalNodes.map((node) => ({
      id: node.id,
      width: resolveDimension(
        node.measured?.width ?? node.width,
        DEFAULT_NODE_WIDTH,
      ),
      height: resolveDimension(
        node.measured?.height ?? node.height,
        DEFAULT_NODE_HEIGHT,
      ),
    })),
    edges: internalElkEdges,
  };

  const elkExternal: ElkNode[] = externalNodes.map((node) => ({
    id: node.id,
    width: resolveDimension(
      node.measured?.width ?? node.width,
      DEFAULT_NODE_WIDTH,
    ),
    height: resolveDimension(
      node.measured?.height ?? node.height,
      DEFAULT_NODE_HEIGHT,
    ),
  }));

  const elkGraph: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction,
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.mergeEdges": "false",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.crossingMinimization.greedySwitch.type": "TWO_SIDED",
      "elk.layered.thoroughness": "20",
      "elk.spacing.nodeNode": "64",
      "elk.spacing.edgeNode": "28",
      "elk.spacing.edgeEdge": "16",
      "elk.layered.spacing.nodeNodeBetweenLayers": "96",
      "elk.layered.spacing.edgeNodeBetweenLayers": "28",
      "elk.layered.spacing.edgeEdgeBetweenLayers": "16",
    },
    children: [elkBoundary, ...elkExternal],
    edges: rootElkEdges,
  };

  const layouted = await elk.layout(elkGraph);
  const layoutedChildren = layouted.children ?? [];
  const layoutedBoundary = layoutedChildren.find(
    (child) => child.id === boundaryNode.id,
  );

  const boundaryPos: EdgeRoutePoint = {
    x: layoutedBoundary?.x ?? 0,
    y: layoutedBoundary?.y ?? 0,
  };
  const boundaryWidth = Math.max(layoutedBoundary?.width ?? 0, 340);
  const boundaryHeight = Math.max(layoutedBoundary?.height ?? 0, 220);

  const relativeInternalPosById = new Map<string, EdgeRoutePoint>();
  const absPosById = new Map<string, EdgeRoutePoint>();

  for (const child of layoutedBoundary?.children ?? []) {
    const relPos = { x: child.x ?? 0, y: child.y ?? 0 };
    relativeInternalPosById.set(child.id, relPos);
    absPosById.set(child.id, {
      x: boundaryPos.x + relPos.x,
      y: boundaryPos.y + relPos.y,
    });
  }

  for (const ext of layoutedChildren) {
    if (ext.id === boundaryNode.id) continue;
    absPosById.set(ext.id, { x: ext.x ?? 0, y: ext.y ?? 0 });
  }

  const elkEdgeById = new Map<
    string,
    { elkEdge: ElkExtendedEdge; isInternal: boolean }
  >();
  for (const edge of layoutedBoundary?.edges ?? []) {
    elkEdgeById.set(edge.id, { elkEdge: edge, isInternal: true });
  }
  for (const edge of layouted.edges ?? []) {
    elkEdgeById.set(edge.id, { elkEdge: edge, isInternal: false });
  }

  const sourcePosition =
    direction === "DOWN" ? Position.Bottom : Position.Right;
  const targetPosition = direction === "DOWN" ? Position.Top : Position.Left;

  const positionedBoundary: TBoundary = {
    ...boundaryNode,
    position: boundaryPos,
    width: boundaryWidth,
    height: boundaryHeight,
    style: {
      ...(boundaryNode.style ?? {}),
      width: boundaryWidth,
      height: boundaryHeight,
    },
    zIndex: -10,
    draggable: false,
    deletable: false,
  };

  const positionedInternal: TContainer[] = internalNodes.map((node) => ({
    ...node,
    parentId: boundaryNode.id,
    position: relativeInternalPosById.get(node.id) ?? node.position,
    zIndex: 10,
    sourcePosition,
    targetPosition,
  }));

  const positionedExternal: TContainer[] = externalNodes.map((node) => ({
    ...node,
    parentId: undefined,
    position: absPosById.get(node.id) ?? node.position,
    zIndex: 10,
    sourcePosition,
    targetPosition,
  }));

  const layoutedEdges = rfEdges.map((edge) => {
    const found = elkEdgeById.get(edge.id);
    const section = found?.elkEdge.sections?.[0];
    const sourceOrigin = absPosById.get(edge.source);
    const targetOrigin = absPosById.get(edge.target);

    if (!found || !section || !sourceOrigin || !targetOrigin) {
      if (!edge.data) return edge;
      return {
        ...edge,
        data: {
          ...edge.data,
          route: null,
        },
      };
    }

    const offset =
      found.isInternal || found.elkEdge.container === boundaryNode.id
        ? boundaryPos
        : { x: 0, y: 0 };

    const translate = (pt: EdgeRoutePoint): EdgeRoutePoint => ({
      x: pt.x + offset.x,
      y: pt.y + offset.y,
    });

    const points = cleanOrthogonalPoints([
      translate(section.startPoint),
      ...(section.bendPoints ?? []).map(translate),
      translate(section.endPoint),
    ]);

    const route: EdgeRouteData = {
      points,
      sourceOrigin,
      targetOrigin,
    };

    if (!edge.data) return edge;
    return {
      ...edge,
      data: {
        ...edge.data,
        route,
      },
    };
  });

  return {
    nodes: [positionedBoundary, ...positionedInternal, ...positionedExternal],
    edges: layoutedEdges,
  };
}

export interface FloatingEdgeParams {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  sourcePos: Position;
  targetPos: Position;
}

function getInternalNodeDimensions(node: InternalNode): {
  width: number;
  height: number;
} {
  const fallbackWidth =
    node.type === "miniSatellite" ? MINI_SATELLITE_SIZE : DEFAULT_NODE_WIDTH;
  const fallbackHeight =
    node.type === "miniSatellite" ? MINI_SATELLITE_SIZE : DEFAULT_NODE_HEIGHT;
  return {
    width: resolveDimension(node.measured?.width ?? node.width, fallbackWidth),
    height: resolveDimension(
      node.measured?.height ?? node.height,
      fallbackHeight,
    ),
  };
}

function getNodeBorderIntersection(
  fromNode: InternalNode,
  toNode: InternalNode,
): EdgeRoutePoint {
  const { width: fromW, height: fromH } = getInternalNodeDimensions(fromNode);
  const { width: toW, height: toH } = getInternalNodeDimensions(toNode);
  const fromPos = fromNode.internals.positionAbsolute;
  const toPos = toNode.internals.positionAbsolute;

  const halfW = fromW / 2;
  const halfH = fromH / 2;
  const x1 = fromPos.x + halfW;
  const y1 = fromPos.y + halfH;
  const x2 = toPos.x + toW / 2;
  const y2 = toPos.y + toH / 2;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) {
    return { x: x1, y: y1 };
  }

  if (fromNode.type === "miniSatellite") {
    const circleRadius = Math.min(halfW, halfH);
    const tCircle = circleRadius / dist;
    return {
      x: x1 + dx * tCircle,
      y: y1 + dy * tCircle,
    };
  }

  const scaleX = Math.abs(dx) > 1e-6 ? halfW / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const scaleY = Math.abs(dy) > 1e-6 ? halfH / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const t = Math.min(scaleX, scaleY);

  return {
    x: x1 + dx * t,
    y: y1 + dy * t,
  };
}

function getClosestBorderPosition(
  node: InternalNode,
  point: EdgeRoutePoint,
): Position {
  const { width, height } = getInternalNodeDimensions(node);
  const pos = node.internals.positionAbsolute;

  const distLeft = Math.abs(point.x - pos.x);
  const distRight = Math.abs(point.x - (pos.x + width));
  const distTop = Math.abs(point.y - pos.y);
  const distBottom = Math.abs(point.y - (pos.y + height));

  let closest = Position.Left;
  let minDist = distLeft;

  if (distRight < minDist) {
    minDist = distRight;
    closest = Position.Right;
  }
  if (distTop < minDist) {
    minDist = distTop;
    closest = Position.Top;
  }
  if (distBottom < minDist) {
    closest = Position.Bottom;
  }
  return closest;
}

/**
 * Compute dynamic border intersection endpoints and nearest sides for a floating Bezier edge.
 */
export function getFloatingEdgeParams(
  source: InternalNode,
  target: InternalNode,
): FloatingEdgeParams {
  const sourcePoint = getNodeBorderIntersection(source, target);
  const targetPoint = getNodeBorderIntersection(target, source);

  return {
    sx: sourcePoint.x,
    sy: sourcePoint.y,
    tx: targetPoint.x,
    ty: targetPoint.y,
    sourcePos: getClosestBorderPosition(source, sourcePoint),
    targetPos: getClosestBorderPosition(target, targetPoint),
  };
}

interface SatellitePlacement {
  dx: number;
  dy: number;
  phi: number;
}

interface LocalBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function pointOnRoundedContour(
  angle: number,
  a: number,
  b: number,
  exponent = 3.5,
): EdgeRoutePoint {
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const denom =
    (Math.abs(cosA) / a) ** exponent + (Math.abs(sinA) / b) ** exponent;
  const r = denom > 1e-12 ? denom ** (-1 / exponent) : a;
  return {
    x: r * cosA,
    y: r * sinA,
  };
}

function computeSatelliteArcOffsets(
  parentAngle: number,
  parentWidth: number,
  parentHeight: number,
  count: number,
): SatellitePlacement[] {
  if (count <= 0) return [];
  const rx = parentWidth / 2 + 66;
  const ry = parentHeight / 2 + 66;

  if (count === 1) {
    const pt = pointOnRoundedContour(parentAngle, rx, ry);
    return [
      {
        dx: pt.x,
        dy: pt.y,
        phi: parentAngle,
      },
    ];
  }

  const halfSpan = Math.min(
    Math.PI * 0.44,
    Math.max(0.24, ((count - 1) * 48) / (2 * Math.min(rx, ry))),
  );
  const startAngle = parentAngle - halfSpan;
  const endAngle = parentAngle + halfSpan;

  const sampleSteps = 64;
  const sampleAngles: number[] = [];
  const samplePoints: EdgeRoutePoint[] = [];
  const cumulativeLen: number[] = [0];

  for (let s = 0; s <= sampleSteps; s += 1) {
    const t = s / sampleSteps;
    const phi = startAngle + (endAngle - startAngle) * t;
    const pt = pointOnRoundedContour(phi, rx, ry);
    sampleAngles.push(phi);
    samplePoints.push(pt);
    if (s > 0) {
      const prev = samplePoints[s - 1];
      cumulativeLen.push(
        cumulativeLen[s - 1] + Math.hypot(pt.x - prev.x, pt.y - prev.y),
      );
    }
  }

  const totalLen = cumulativeLen[sampleSteps];
  const placements: SatellitePlacement[] = [];

  for (let i = 0; i < count; i += 1) {
    const targetLen = (totalLen * i) / (count - 1);
    let segIdx = 0;
    while (
      segIdx < sampleSteps - 1 &&
      cumulativeLen[segIdx + 1] < targetLen
    ) {
      segIdx += 1;
    }
    const segStartLen = cumulativeLen[segIdx];
    const segEndLen = cumulativeLen[segIdx + 1];
    const segSpan = segEndLen - segStartLen;
    const frac = segSpan > 1e-6 ? (targetLen - segStartLen) / segSpan : 0;
    const phi =
      sampleAngles[segIdx] +
      (sampleAngles[segIdx + 1] - sampleAngles[segIdx]) * frac;
    const pt = pointOnRoundedContour(phi, rx, ry);
    placements.push({
      dx: pt.x,
      dy: pt.y,
      phi,
    });
  }

  return placements;
}

export interface SatelliteEntranceSchedule {
  edgeDelayMs: number;
  edgeDurationMs: number;
  nodeDelayMs: number;
  nodeDurationMs: number;
}

export interface RadialLayoutResult<
  TNode extends Node = Node<CockpitNodeData>,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
> extends ElkLayoutResult<TNode, TEdge> {
  parentVisibleDurationById: Map<string, number>;
  satelliteSchedulesById: Map<string, SatelliteEntranceSchedule>;
}

export interface RadialLayoutOptions<
  TSatNode extends Node<MiniSatelliteNodeData> = Node<
    MiniSatelliteNodeData,
    "miniSatellite"
  >,
> {
  satellitesByParentId?: Map<string, TSatNode[]>;
  parentRemainingVisibleMsById?: Map<string, number>;
  preservedSatelliteSchedules?: Map<string, SatelliteEntranceSchedule>;
}

/**
 * Place the root/focus node at center (0, 0) and space direct children evenly
 * on a collision-free circle (accounting for any outward satellite clusters)
 * with floating Bezier edges and layer-by-layer (root -> subtrees -> satellites) entrance timing.
 */
export function computeRadialLayout<
  TNode extends Node<CockpitNodeData> = Node<CockpitNodeData>,
  TSatNode extends Node<MiniSatelliteNodeData> = Node<
    MiniSatelliteNodeData,
    "miniSatellite"
  >,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
>(
  rootNode: TNode | null,
  ringNodes: TNode[],
  rfEdges: TEdge[],
  options?: RadialLayoutOptions<TSatNode>,
): RadialLayoutResult<TNode | TSatNode, TEdge> {
  const ROOT_DELAY_MS = 0;
  const ROOT_DURATION_MS = 160;
  const RING_EDGE_DELAY_MS = 160;
  const RING_EDGE_DURATION_MS = 190;
  const RING_NODE_DELAY_MS = 260;
  const RING_NODE_DURATION_MS = 220;
  const RING_VISIBLE_MS = RING_NODE_DELAY_MS + RING_NODE_DURATION_MS;
  const SAT_EDGE_DELAY_MS = RING_VISIBLE_MS;
  const SAT_EDGE_DURATION_MS = 240;
  const SAT_NODE_LEAD_MS = 120;
  const SAT_NODE_DURATION_MS = 360;

  const rootWidth = rootNode
    ? resolveDimension(rootNode.measured?.width ?? rootNode.width, DEFAULT_NODE_WIDTH)
    : DEFAULT_NODE_WIDTH;
  const rootHeight = rootNode
    ? resolveDimension(
        rootNode.measured?.height ?? rootNode.height,
        DEFAULT_NODE_HEIGHT,
      )
    : DEFAULT_NODE_HEIGHT;

  const positionedRoot: TNode | null = rootNode
    ? {
        ...rootNode,
        parentId: undefined,
        position: {
          x: Math.round(-rootWidth / 2),
          y: Math.round(-rootHeight / 2),
        },
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
        data: {
          ...rootNode.data,
          entranceDelayMs: ROOT_DELAY_MS,
          entranceDurationMs: ROOT_DURATION_MS,
          entranceOffset: { x: 0, y: 0 },
        },
      }
    : null;

  const count = ringNodes.length;
  if (count === 0) {
    const radialEdges = rfEdges.map((edge) =>
      edge.data
        ? {
            ...edge,
            data: {
              ...edge.data,
              route: null,
              edgeStyle: "bezier" as const,
            },
          }
        : edge,
    );
    return {
      nodes: positionedRoot ? [positionedRoot] : [],
      edges: radialEdges,
      parentVisibleDurationById: new Map(),
      satelliteSchedulesById: new Map(),
    };
  }

  const ringSizes = ringNodes.map((node) => ({
    width: resolveDimension(node.measured?.width ?? node.width, DEFAULT_NODE_WIDTH),
    height: resolveDimension(
      node.measured?.height ?? node.height,
      DEFAULT_NODE_HEIGHT,
    ),
  }));

  const angles = ringNodes.map((_, index) =>
    count === 2
      ? index === 0
        ? 0
        : Math.PI
      : -Math.PI / 2 + (2 * Math.PI * index) / count,
  );

  const satellitesByParent = options?.satellitesByParentId;
  const parentRemainingVisibleMsById = options?.parentRemainingVisibleMsById;
  const preservedSatelliteSchedules = options?.preservedSatelliteSchedules;
  const satHalf = MINI_SATELLITE_SIZE / 2;

  const ringSatNodes = ringNodes.map(
    (node) => (satellitesByParent?.get(node.id) ?? []) as TSatNode[],
  );
  const ringSatPlacements = ringNodes.map((_, index) =>
    computeSatelliteArcOffsets(
      angles[index],
      ringSizes[index].width,
      ringSizes[index].height,
      ringSatNodes[index].length,
    ),
  );

  const compositeBounds: LocalBounds[] = ringNodes.map((_, index) => {
    const halfW = ringSizes[index].width / 2;
    const halfH = ringSizes[index].height / 2;
    let minX = -halfW;
    let maxX = halfW;
    let minY = -halfH;
    let maxY = halfH;

    for (const placement of ringSatPlacements[index]) {
      minX = Math.min(minX, placement.dx - satHalf);
      maxX = Math.max(maxX, placement.dx + satHalf);
      minY = Math.min(minY, placement.dy - satHalf);
      maxY = Math.max(maxY, placement.dy + satHalf);
    }

    return { minX, maxX, minY, maxY };
  });

  const centerGap = 84;
  const siblingGap = 48;
  const minRadius = 260;

  let requiredRadius = minRadius;

  for (let i = 0; i < count; i += 1) {
    const cosA = Math.cos(angles[i]);
    const sinA = Math.sin(angles[i]);
    const bounds = compositeBounds[i];
    const reqX =
      cosA > 1e-6
        ? (rootWidth / 2 + centerGap - bounds.minX) / cosA
        : cosA < -1e-6
          ? (rootWidth / 2 + centerGap + bounds.maxX) / -cosA
          : Number.POSITIVE_INFINITY;
    const reqY =
      sinA > 1e-6
        ? (rootHeight / 2 + centerGap - bounds.minY) / sinA
        : sinA < -1e-6
          ? (rootHeight / 2 + centerGap + bounds.maxY) / -sinA
          : Number.POSITIVE_INFINITY;
    const minCenterRadius = Math.min(reqX, reqY);
    if (Number.isFinite(minCenterRadius) && minCenterRadius > requiredRadius) {
      requiredRadius = minCenterRadius;
    }
  }

  for (let i = 0; i < count; i += 1) {
    for (let j = i + 1; j < count; j += 1) {
      const dxUnit = Math.cos(angles[j]) - Math.cos(angles[i]);
      const dyUnit = Math.sin(angles[j]) - Math.sin(angles[i]);
      const boundsI = compositeBounds[i];
      const boundsJ = compositeBounds[j];
      const reqX =
        dxUnit > 1e-6
          ? (boundsI.maxX - boundsJ.minX + siblingGap) / dxUnit
          : dxUnit < -1e-6
            ? (boundsJ.maxX - boundsI.minX + siblingGap) / -dxUnit
            : Number.POSITIVE_INFINITY;
      const reqY =
        dyUnit > 1e-6
          ? (boundsI.maxY - boundsJ.minY + siblingGap) / dyUnit
          : dyUnit < -1e-6
            ? (boundsJ.maxY - boundsI.minY + siblingGap) / -dyUnit
            : Number.POSITIVE_INFINITY;
      const minPairRadius = Math.min(reqX, reqY);
      if (Number.isFinite(minPairRadius) && minPairRadius > requiredRadius) {
        requiredRadius = minPairRadius;
      }
    }
  }

  const radius = Math.ceil(requiredRadius);

  const edgeScheduleByTargetId = new Map<
    string,
    { delayMs: number; durationMs: number }
  >();

  const positionedRing: TNode[] = [];
  const positionedSatellites: TSatNode[] = [];
  const parentVisibleDurationById = new Map<string, number>();
  const satelliteSchedulesById = new Map<string, SatelliteEntranceSchedule>();

  ringNodes.forEach((node, index) => {
    const theta = angles[index];
    const centerX = radius * Math.cos(theta);
    const centerY = radius * Math.sin(theta);
    const { width, height } = ringSizes[index];

    const absCos = Math.abs(Math.cos(theta));
    const absSin = Math.abs(Math.sin(theta));
    const targetPosition =
      absCos >= absSin
        ? Math.cos(theta) >= 0
          ? Position.Left
          : Position.Right
        : Math.sin(theta) >= 0
          ? Position.Top
          : Position.Bottom;

    edgeScheduleByTargetId.set(node.id, {
      delayMs: RING_EDGE_DELAY_MS,
      durationMs: RING_EDGE_DURATION_MS,
    });

    positionedRing.push({
      ...node,
      parentId: undefined,
      position: {
        x: Math.round(centerX - width / 2),
        y: Math.round(centerY - height / 2),
      },
      sourcePosition: Position.Bottom,
      targetPosition,
      data: {
        ...node.data,
        entranceDelayMs: RING_NODE_DELAY_MS,
        entranceDurationMs: RING_NODE_DURATION_MS,
        entranceOffset: {
          x: Math.round(-12 * Math.cos(theta)),
          y: Math.round(-12 * Math.sin(theta)),
        },
      },
    });

    const satNodes = ringSatNodes[index];
    const satPlacements = ringSatPlacements[index];
    parentVisibleDurationById.set(node.id, RING_VISIBLE_MS);

    const parentRemainingMs = parentRemainingVisibleMsById?.get(node.id);
    const liveEdgeDelayMs =
      parentRemainingMs !== undefined
        ? Math.max(0, parentRemainingMs)
        : SAT_EDGE_DELAY_MS;

    satNodes.forEach((satNode, satIdx) => {
      const placement = satPlacements[satIdx];
      const preserved = preservedSatelliteSchedules?.get(satNode.id);
      const satSchedule: SatelliteEntranceSchedule = preserved ?? {
        edgeDelayMs: liveEdgeDelayMs,
        edgeDurationMs: SAT_EDGE_DURATION_MS,
        nodeDelayMs: liveEdgeDelayMs + SAT_NODE_LEAD_MS,
        nodeDurationMs: SAT_NODE_DURATION_MS,
      };

      satelliteSchedulesById.set(satNode.id, satSchedule);
      edgeScheduleByTargetId.set(satNode.id, {
        delayMs: satSchedule.edgeDelayMs,
        durationMs: satSchedule.edgeDurationMs,
      });

      positionedSatellites.push({
        ...satNode,
        parentId: undefined,
        position: {
          x: Math.round(centerX + placement.dx - satHalf),
          y: Math.round(centerY + placement.dy - satHalf),
        },
        width: MINI_SATELLITE_SIZE,
        height: MINI_SATELLITE_SIZE,
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
        data: {
          ...satNode.data,
          entranceDelayMs: satSchedule.nodeDelayMs,
          entranceDurationMs: satSchedule.nodeDurationMs,
          entranceOffset: {
            x: Math.round(-8 * Math.cos(placement.phi)),
            y: Math.round(-8 * Math.sin(placement.phi)),
          },
        },
      });
    });
  });

  const radialEdges = rfEdges.map((edge) => {
    if (!edge.data) return edge;
    const edgeSchedule = edgeScheduleByTargetId.get(edge.target);
    return {
      ...edge,
      data: {
        ...edge.data,
        route: null,
        edgeStyle: "bezier" as const,
        ...(edgeSchedule
          ? {
              entranceDelayMs: edgeSchedule.delayMs,
              entranceDurationMs: edgeSchedule.durationMs,
            }
          : {}),
      },
    };
  });

  return {
    nodes: [
      ...(positionedRoot ? [positionedRoot] : []),
      ...positionedRing,
      ...positionedSatellites,
    ],
    edges: radialEdges,
    parentVisibleDurationById,
    satelliteSchedulesById,
  };
}

/**
 * Build an SVG path with rounded quadratic corners along orthogonal route points.
 */
export function buildRoundedOrthogonalPath(
  points: EdgeRoutePoint[],
  radius = 10,
): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  const parts: string[] = [`M ${points[0].x} ${points[0].y}`];

  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const len1 = Math.hypot(v1x, v1y);

    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len2 = Math.hypot(v2x, v2y);

    const clampedRadius = Math.min(radius, len1 / 2, len2 / 2);
    if (clampedRadius <= 0.5 || len1 < 0.5 || len2 < 0.5) {
      parts.push(`L ${curr.x} ${curr.y}`);
      continue;
    }

    const p1x = curr.x - (v1x / len1) * clampedRadius;
    const p1y = curr.y - (v1y / len1) * clampedRadius;
    const p2x = curr.x + (v2x / len2) * clampedRadius;
    const p2y = curr.y + (v2y / len2) * clampedRadius;

    parts.push(`L ${p1x} ${p1y} Q ${curr.x} ${curr.y} ${p2x} ${p2y}`);
  }

  const last = points[points.length - 1];
  parts.push(`L ${last.x} ${last.y}`);
  return parts.join(" ");
}
