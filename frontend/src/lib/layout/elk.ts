/** Layered ELK graph and orthogonal edge-route layout solvers. */

import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk.bundled.js";
import { Position } from "@xyflow/react";
import type { Edge, Node } from "@xyflow/react";
import { DEFAULT_NODE_HEIGHT, DEFAULT_NODE_WIDTH } from "@/constants/layout";
import { resolveDimension } from "@/lib/layout/geometry";
import type {
  CockpitEdgeData,
  CockpitNodeData,
  EdgeRouteData,
  EdgeRoutePoint,
  LayoutDirection,
} from "@/types/cockpit";
import type { ElkLayoutOptions, ElkLayoutResult } from "@/types/layout";

const elk = new ELK();

/** Deduplicate and remove collinear bends from ELK orthogonal route points. */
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

/** Compute layered ELK node coordinates and orthogonal edge routes. */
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
