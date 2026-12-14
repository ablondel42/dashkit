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
  const preserveNodeOrder =
    typeof options === "string" ? false : Boolean(options.preserveNodeOrder);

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
      "elk.layered.crossingMinimization.greedySwitch.type": preserveNodeOrder
        ? "OFF"
        : "TWO_SIDED",
      ...(preserveNodeOrder
        ? {
            "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
            "elk.layered.crossingMinimization.forceNodeModelOrder": "true",
          }
        : {}),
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
