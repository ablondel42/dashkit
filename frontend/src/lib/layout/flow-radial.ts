import { Position } from "@xyflow/react";
import type { Edge, Node } from "@xyflow/react";
import { DEFAULT_NODE_HEIGHT, DEFAULT_NODE_WIDTH } from "@/constants/layout";
import {
  rectsOverlapWithGap,
  resolveDimension,
  shrinkDimensionDown,
} from "@/lib/layout/geometry";
import { computeRadialLayout } from "@/lib/layout/radial";
import type { CockpitEdgeData, CockpitNodeData } from "@/types/cockpit";
import type {
  LocalBounds,
  NodeEntranceSchedule,
  RadialLayoutOptions,
  RadialLayoutResult,
} from "@/types/layout";

interface NodeSize {
  width: number;
  height: number;
}

interface UndirectedEdge {
  source: string;
  target: string;
}

interface Point2D {
  x: number;
  y: number;
}

interface ConcentricCandidate {
  posById: Map<string, Point2D>;
  rectById: Map<string, LocalBounds>;
  angleById: Map<string, number>;
  outerOrdered: string[];
  r1: number;
  r2: number;
}

interface LayoutEvaluation {
  cardHits: number;
  crossings: number;
  avgEdgeLen: number;
}

const ASPECT = 1.42;

function segmentIntersectsBounds(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bounds: LocalBounds,
  pad: number,
): boolean {
  const rx = bounds.minX - pad;
  const ry = bounds.minY - pad;
  const rw = bounds.maxX - bounds.minX + pad * 2;
  const rh = bounds.maxY - bounds.minY + pad * 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - rx, rx + rw - x1, y1 - ry, ry + rh - y1];
  for (let i = 0; i < 4; i += 1) {
    if (Math.abs(p[i]) < 1e-9) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

function ccw(a: Point2D, b: Point2D, c: Point2D): boolean {
  return (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x);
}

function segmentsCross(a1: Point2D, a2: Point2D, b1: Point2D, b2: Point2D): boolean {
  return (
    ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2)
  );
}

function resolveTargetPosition(cx: number, cy: number): Position {
  if (Math.abs(cx) >= Math.abs(cy)) {
    return cx >= 0 ? Position.Left : Position.Right;
  }
  return cy >= 0 ? Position.Top : Position.Bottom;
}

function decorateStraightEdges<TEdge extends Edge<CockpitEdgeData>>(
  rfEdges: TEdge[],
  scheduleByNodeId: ReadonlyMap<string, NodeEntranceSchedule>,
): TEdge[] {
  return rfEdges.map((edge) => {
    if (!edge.data) return edge;
    const srcSchedule = scheduleByNodeId.get(edge.source);
    const dstSchedule = scheduleByNodeId.get(edge.target);
    const edgeSchedule =
      srcSchedule && dstSchedule
        ? dstSchedule.nodeDelayMs >= srcSchedule.nodeDelayMs
          ? dstSchedule
          : srcSchedule
        : (dstSchedule ?? srcSchedule);
    return {
      ...edge,
      data: {
        ...edge.data,
        route: null,
        edgeStyle: "straight" as const,
        ...(edgeSchedule
          ? {
              entranceDelayMs: edgeSchedule.nodeDelayMs,
              entranceDurationMs: edgeSchedule.nodeDurationMs,
            }
          : {}),
      },
    };
  });
}

function computeOuterTargetAngles(
  outerIds: readonly string[],
  innerAngle: ReadonlyMap<string, number>,
  adjacency: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, number> {
  const angleById = new Map<string, number>(innerAngle);

  for (const id of outerIds) {
    let sx = 0;
    let sy = 0;
    let count = 0;
    for (const nb of adjacency.get(id) ?? []) {
      const ang = innerAngle.get(nb);
      if (ang !== undefined) {
        sx += Math.cos(ang);
        sy += Math.sin(ang);
        count += 1;
      }
    }
    if (count > 0) {
      angleById.set(id, Math.atan2(sy, sx));
    }
  }

  for (let pass = 0; pass < 3; pass += 1) {
    for (const id of outerIds) {
      if (angleById.has(id)) continue;
      let sx = 0;
      let sy = 0;
      let count = 0;
      for (const nb of adjacency.get(id) ?? []) {
        const ang = angleById.get(nb);
        if (ang !== undefined) {
          sx += Math.cos(ang);
          sy += Math.sin(ang);
          count += 1;
        }
      }
      if (count > 0) {
        angleById.set(id, Math.atan2(sy, sx));
      }
    }
  }

  let fallbackIndex = 0;
  const unplacedCount = outerIds.filter((id) => !angleById.has(id)).length;
  for (const id of outerIds) {
    if (!angleById.has(id)) {
      angleById.set(
        id,
        -Math.PI / 2 +
          (2 * Math.PI * fallbackIndex) / Math.max(1, unplacedCount),
      );
      fallbackIndex += 1;
    }
  }

  return angleById;
}

function buildConcentricCandidate(params: {
  orderedInner: readonly string[];
  outerIds: readonly string[];
  preserveOuterOrder: boolean;
  shiftSteps: number;
  sizeById: ReadonlyMap<string, NodeSize>;
  orderById: ReadonlyMap<string, number>;
  adjacency: ReadonlyMap<string, ReadonlySet<string>>;
  innerEdges: readonly UndirectedEdge[];
}): ConcentricCandidate {
  const {
    orderedInner,
    outerIds,
    preserveOuterOrder,
    shiftSteps,
    sizeById,
    orderById,
    adjacency,
    innerEdges,
  } = params;

  const outerSet = new Set(outerIds);
  const innerWeights = orderedInner.map((id) => {
    let outerNeighborCount = 0;
    for (const nb of adjacency.get(id) ?? []) {
      if (outerSet.has(nb)) outerNeighborCount += 1;
    }
    return 1 + outerNeighborCount * 0.45;
  });
  const totalWeight = innerWeights.reduce((acc, value) => acc + value, 0);

  const innerAngle = new Map<string, number>();
  let cursor = -Math.PI / 2;
  for (let i = 0; i < orderedInner.length; i += 1) {
    const span =
      totalWeight > 0
        ? (2 * Math.PI * innerWeights[i]) / totalWeight
        : (2 * Math.PI) / orderedInner.length;
    innerAngle.set(orderedInner[i], cursor + span / 2);
    cursor += span;
  }

  const targetAngles = computeOuterTargetAngles(
    outerIds,
    innerAngle,
    adjacency,
  );
  const outerOrdered = preserveOuterOrder
    ? [...outerIds]
    : [...outerIds].sort((a, b) => {
        const diff = (targetAngles.get(a) ?? 0) - (targetAngles.get(b) ?? 0);
        if (Math.abs(diff) > 1e-6) return diff;
        return (orderById.get(a) ?? 0) - (orderById.get(b) ?? 0);
      });

  const outerCount = outerOrdered.length;
  let bestShift = 0;
  let bestShiftCost = Number.POSITIVE_INFINITY;
  for (let s = 0; s < shiftSteps; s += 1) {
    const shift = (s * 2 * Math.PI) / shiftSteps;
    let cost = 0;
    for (let i = 0; i < outerCount; i += 1) {
      const a = shift + (2 * Math.PI * i) / outerCount;
      const target = targetAngles.get(outerOrdered[i]) ?? 0;
      const diff = Math.atan2(Math.sin(a - target), Math.cos(a - target));
      cost += diff * diff;
    }
    if (cost < bestShiftCost) {
      bestShiftCost = cost;
      bestShift = shift;
    }
  }

  const outerAngle = new Map<string, number>();
  for (let i = 0; i < outerCount; i += 1) {
    outerAngle.set(
      outerOrdered[i],
      bestShift + (2 * Math.PI * i) / outerCount,
    );
  }

  const buildInnerRects = (radius: number): Map<string, LocalBounds> => {
    const rects = new Map<string, LocalBounds>();
    for (const id of orderedInner) {
      const a = innerAngle.get(id) ?? 0;
      const size = sizeById.get(id) ?? {
        width: DEFAULT_NODE_WIDTH,
        height: DEFAULT_NODE_HEIGHT,
      };
      const cx = radius * ASPECT * Math.cos(a);
      const cy = radius * Math.sin(a);
      rects.set(id, {
        minX: cx - size.width / 2,
        maxX: cx + size.width / 2,
        minY: cy - size.height / 2,
        maxY: cy + size.height / 2,
      });
    }
    return rects;
  };

  const hasInnerOverlap = (radius: number): boolean => {
    const rects = Array.from(buildInnerRects(radius).values());
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        if (rectsOverlapWithGap(rects[i], rects[j], 64, 56)) {
          return true;
        }
      }
    }
    return false;
  };

  const hasInnerChordHit = (radius: number): boolean => {
    const rects = buildInnerRects(radius);
    for (const edge of innerEdges) {
      const s = rects.get(edge.source);
      const t = rects.get(edge.target);
      if (!s || !t) continue;
      const sx = (s.minX + s.maxX) / 2;
      const sy = (s.minY + s.maxY) / 2;
      const tx = (t.minX + t.maxX) / 2;
      const ty = (t.minY + t.maxY) / 2;
      for (const id of orderedInner) {
        if (id === edge.source || id === edge.target) continue;
        const bounds = rects.get(id);
        if (bounds && segmentIntersectsBounds(sx, sy, tx, ty, bounds, 6)) {
          return true;
        }
      }
    }
    return false;
  };

  let r1Hi = 220;
  while (r1Hi < 3000 && hasInnerOverlap(r1Hi)) {
    r1Hi += 24;
  }
  const r1NonOverlap = shrinkDimensionDown(r1Hi, 160, hasInnerOverlap);

  let r1 = r1NonOverlap;
  const maxChordR1 = Math.min(1400, Math.ceil(r1NonOverlap * 1.65));
  if (hasInnerChordHit(r1)) {
    let scan = r1 + 16;
    while (scan <= maxChordR1) {
      if (!hasInnerOverlap(scan) && !hasInnerChordHit(scan)) {
        r1 = scan;
        break;
      }
      scan += 16;
    }
  }

  const innerRectsMap = buildInnerRects(r1);
  const innerRectsList = Array.from(innerRectsMap.values());

  const buildOuterRects = (radius: number): Map<string, LocalBounds> => {
    const rects = new Map<string, LocalBounds>();
    for (const id of outerOrdered) {
      const a = outerAngle.get(id) ?? 0;
      const size = sizeById.get(id) ?? {
        width: DEFAULT_NODE_WIDTH,
        height: DEFAULT_NODE_HEIGHT,
      };
      const cx = radius * ASPECT * Math.cos(a);
      const cy = radius * Math.sin(a);
      rects.set(id, {
        minX: cx - size.width / 2,
        maxX: cx + size.width / 2,
        minY: cy - size.height / 2,
        maxY: cy + size.height / 2,
      });
    }
    return rects;
  };

  const hasOuterCollision = (radius: number): boolean => {
    const rects = Array.from(buildOuterRects(radius).values());
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        if (rectsOverlapWithGap(rects[i], rects[j], 28, 28)) {
          return true;
        }
      }
      for (const innerRect of innerRectsList) {
        if (rectsOverlapWithGap(rects[i], innerRect, 88, 76)) {
          return true;
        }
      }
    }
    return false;
  };

  const r2Min = r1 + 220;
  let r2Hi = r2Min;
  while (r2Hi < 5000 && hasOuterCollision(r2Hi)) {
    r2Hi += 24;
  }
  const r2 = shrinkDimensionDown(r2Hi, r2Min, hasOuterCollision);

  const outerRectsMap = buildOuterRects(r2);
  const rectById = new Map<string, LocalBounds>();
  const posById = new Map<string, Point2D>();
  const angleById = new Map<string, number>();

  for (const id of orderedInner) {
    const rect = innerRectsMap.get(id);
    if (!rect) continue;
    rectById.set(id, rect);
    posById.set(id, { x: rect.minX, y: rect.minY });
    angleById.set(id, innerAngle.get(id) ?? 0);
  }
  for (const id of outerOrdered) {
    const rect = outerRectsMap.get(id);
    if (!rect) continue;
    rectById.set(id, rect);
    posById.set(id, { x: rect.minX, y: rect.minY });
    angleById.set(id, outerAngle.get(id) ?? 0);
  }

  return {
    posById,
    rectById,
    angleById,
    outerOrdered,
    r1,
    r2,
  };
}

function evaluateCandidate(
  candidate: ConcentricCandidate,
  uniqueEdges: readonly UndirectedEdge[],
  allIds: readonly string[],
): LayoutEvaluation {
  let cardHits = 0;
  let crossings = 0;
  let totalEdgeLen = 0;

  const segs: Array<{ edge: UndirectedEdge; p1: Point2D; p2: Point2D }> = [];
  for (const edge of uniqueEdges) {
    const sRect = candidate.rectById.get(edge.source);
    const tRect = candidate.rectById.get(edge.target);
    if (!sRect || !tRect) continue;
    const p1 = {
      x: (sRect.minX + sRect.maxX) / 2,
      y: (sRect.minY + sRect.maxY) / 2,
    };
    const p2 = {
      x: (tRect.minX + tRect.maxX) / 2,
      y: (tRect.minY + tRect.maxY) / 2,
    };
    totalEdgeLen += Math.hypot(p2.x - p1.x, p2.y - p1.y);
    for (const id of allIds) {
      if (id === edge.source || id === edge.target) continue;
      const bounds = candidate.rectById.get(id);
      if (bounds && segmentIntersectsBounds(p1.x, p1.y, p2.x, p2.y, bounds, 4)) {
        cardHits += 1;
      }
    }
    segs.push({ edge, p1, p2 });
  }

  for (let i = 0; i < segs.length; i += 1) {
    for (let j = i + 1; j < segs.length; j += 1) {
      const a = segs[i];
      const b = segs[j];
      if (
        a.edge.source === b.edge.source ||
        a.edge.source === b.edge.target ||
        a.edge.target === b.edge.source ||
        a.edge.target === b.edge.target
      ) {
        continue;
      }
      if (segmentsCross(a.p1, a.p2, b.p1, b.p2)) {
        crossings += 1;
      }
    }
  }

  return {
    cardHits,
    crossings,
    avgEdgeLen: segs.length > 0 ? totalEdgeLen / segs.length : 0,
  };
}

function scoreInnerCandidate(
  evaluation: LayoutEvaluation,
  r2: number,
): number {
  return (
    evaluation.cardHits * 20 +
    evaluation.crossings * 2 +
    r2 * 0.02 +
    evaluation.avgEdgeLen * 0.01
  );
}

function scoreOuterCandidate(evaluation: LayoutEvaluation): number {
  return (
    evaluation.cardHits * 20 +
    evaluation.crossings * 2 +
    evaluation.avgEdgeLen * 0.01
  );
}

export function computeFlowRadialLayout<
  TNode extends Node<CockpitNodeData> = Node<CockpitNodeData>,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
>(
  rfNodes: TNode[],
  rfEdges: TEdge[],
  options?: RadialLayoutOptions<TNode>,
): RadialLayoutResult<TNode, TEdge> {
  if (rfNodes.length === 0) {
    return {
      nodes: [],
      edges: rfEdges,
      ringSchedulesById: new Map(),
    };
  }

  const sizeById = new Map<string, NodeSize>();
  const orderById = new Map<string, number>();
  const adjacency = new Map<string, Set<string>>();

  rfNodes.forEach((node, index) => {
    orderById.set(node.id, index);
    adjacency.set(node.id, new Set<string>());
    sizeById.set(node.id, {
      width: resolveDimension(
        node.measured?.width ?? node.width,
        DEFAULT_NODE_WIDTH,
      ),
      height: resolveDimension(
        node.measured?.height ?? node.height,
        DEFAULT_NODE_HEIGHT,
      ),
    });
  });

  if (rfNodes.length === 1) {
    const only = rfNodes[0];
    const size = sizeById.get(only.id) ?? {
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    };
    const schedule: NodeEntranceSchedule =
      options?.preservedRingSchedules?.get(only.id) ?? {
        nodeDelayMs: 0,
        nodeDurationMs: 180,
      };
    const ringSchedulesById = new Map<string, NodeEntranceSchedule>([
      [only.id, schedule],
    ]);
    const positionedOnly: TNode = {
      ...only,
      parentId: undefined,
      position: {
        x: Math.round(-size.width / 2),
        y: Math.round(-size.height / 2),
      },
      width: size.width,
      height: size.height,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      data: {
        ...only.data,
        entranceDelayMs: schedule.nodeDelayMs,
        entranceDurationMs: schedule.nodeDurationMs,
        entranceOffset: { x: 0, y: 0 },
      },
    };
    return {
      nodes: [positionedOnly],
      edges: decorateStraightEdges(rfEdges, ringSchedulesById),
      ringSchedulesById,
    };
  }

  const uniqueEdgeKeys = new Set<string>();
  const uniqueEdges: UndirectedEdge[] = [];
  for (const edge of rfEdges) {
    if (
      edge.source === edge.target ||
      !orderById.has(edge.source) ||
      !orderById.has(edge.target)
    ) {
      continue;
    }
    adjacency.get(edge.source)?.add(edge.target);
    adjacency.get(edge.target)?.add(edge.source);
    const pairKey =
      edge.source < edge.target
        ? `${edge.source}|${edge.target}`
        : `${edge.target}|${edge.source}`;
    if (!uniqueEdgeKeys.has(pairKey)) {
      uniqueEdgeKeys.add(pairKey);
      uniqueEdges.push({ source: edge.source, target: edge.target });
    }
  }

  const sortedByDegree = [...rfNodes].sort((a, b) => {
    const degDiff =
      (adjacency.get(b.id)?.size ?? 0) - (adjacency.get(a.id)?.size ?? 0);
    if (degDiff !== 0) return degDiff;
    return (orderById.get(a.id) ?? 0) - (orderById.get(b.id) ?? 0);
  });

  const maxInnerHubs = Math.min(
    10,
    Math.max(3, Math.round(rfNodes.length * 0.3)),
  );
  const innerHubNodes = sortedByDegree
    .filter((node) => (adjacency.get(node.id)?.size ?? 0) >= 3)
    .slice(0, maxInnerHubs);

  if (rfNodes.length <= 8 || innerHubNodes.length <= 1) {
    const topHub = sortedByDegree[0];
    const others = rfNodes.filter((node) => node.id !== topHub.id);
    return computeRadialLayout(topHub, others, rfEdges, {
      centerGapX: 96,
      centerGapY: 80,
      isLiveGeneration: options?.isLiveGeneration,
      preservedRingSchedules: options?.preservedRingSchedules,
    });
  }

  const innerHubIds = innerHubNodes.map((node) => node.id);
  const innerSet = new Set(innerHubIds);
  const outerIds = rfNodes
    .filter((node) => !innerSet.has(node.id))
    .map((node) => node.id);

  if (outerIds.length === 0) {
    return computeRadialLayout(innerHubNodes[0], innerHubNodes.slice(1), rfEdges, {
      centerGapX: 96,
      centerGapY: 80,
      isLiveGeneration: options?.isLiveGeneration,
      preservedRingSchedules: options?.preservedRingSchedules,
    });
  }

  const innerEdges = uniqueEdges.filter(
    (edge) => innerSet.has(edge.source) && innerSet.has(edge.target),
  );
  const allIds = rfNodes.map((node) => node.id);

  const affinity = (aId: string, bId: string): number => {
    let weight = adjacency.get(aId)?.has(bId) ? 3 : 0;
    for (const nb of adjacency.get(aId) ?? []) {
      if (adjacency.get(bId)?.has(nb)) {
        weight += 2;
      }
    }
    return weight;
  };

  const seedOrder: string[] = [innerHubIds[0]];
  const remaining = new Set(innerHubIds.slice(1));
  let current = innerHubIds[0];
  while (remaining.size > 0) {
    let bestNext = "";
    let bestWeight = -1;
    for (const cand of remaining) {
      const weight = affinity(current, cand);
      if (weight > bestWeight) {
        bestWeight = weight;
        bestNext = cand;
      }
    }
    seedOrder.push(bestNext);
    remaining.delete(bestNext);
    current = bestNext;
  }

  const evaluateOrder = (order: readonly string[], shiftSteps: number) => {
    const candidate = buildConcentricCandidate({
      orderedInner: order,
      outerIds,
      preserveOuterOrder: false,
      shiftSteps,
      sizeById,
      orderById,
      adjacency,
      innerEdges,
    });
    const evaluation = evaluateCandidate(candidate, uniqueEdges, allIds);
    return {
      candidate,
      evaluation,
      score: scoreInnerCandidate(evaluation, candidate.r2),
    };
  };

  let bestOrder = seedOrder;
  let bestState = evaluateOrder(bestOrder, 24);

  for (let pass = 0; pass < 3; pass += 1) {
    let improved = false;
    for (let i = 0; i < bestOrder.length; i += 1) {
      for (let j = i + 1; j < bestOrder.length; j += 1) {
        const swapped = [...bestOrder];
        [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
        const swappedRes = evaluateOrder(swapped, 24);
        if (swappedRes.score < bestState.score - 1e-6) {
          bestOrder = swapped;
          bestState = swappedRes;
          improved = true;
          continue;
        }
        if (j - i >= 2) {
          const reversed = [
            ...bestOrder.slice(0, i),
            ...bestOrder.slice(i, j + 1).reverse(),
            ...bestOrder.slice(j + 1),
          ];
          const reversedRes = evaluateOrder(reversed, 24);
          if (reversedRes.score < bestState.score - 1e-6) {
            bestOrder = reversed;
            bestState = reversedRes;
            improved = true;
          }
        }
      }
    }
    if (!improved) break;
  }

  let finalCandidate = buildConcentricCandidate({
    orderedInner: bestOrder,
    outerIds,
    preserveOuterOrder: false,
    shiftSteps: 72,
    sizeById,
    orderById,
    adjacency,
    innerEdges,
  });
  let finalOuterOrder = finalCandidate.outerOrdered;
  let finalOuterScore = scoreOuterCandidate(
    evaluateCandidate(finalCandidate, uniqueEdges, allIds),
  );

  for (let pass = 0; pass < 2; pass += 1) {
    let improved = false;
    for (let i = 0; i < finalOuterOrder.length; i += 1) {
      const j = (i + 1) % finalOuterOrder.length;
      if (i === j) continue;
      const swappedOuter = [...finalOuterOrder];
      [swappedOuter[i], swappedOuter[j]] = [swappedOuter[j], swappedOuter[i]];
      const cand = buildConcentricCandidate({
        orderedInner: bestOrder,
        outerIds: swappedOuter,
        preserveOuterOrder: true,
        shiftSteps: 72,
        sizeById,
        orderById,
        adjacency,
        innerEdges,
      });
      const sc = scoreOuterCandidate(
        evaluateCandidate(cand, uniqueEdges, allIds),
      );
      if (sc < finalOuterScore - 1e-6) {
        finalCandidate = cand;
        finalOuterOrder = swappedOuter;
        finalOuterScore = sc;
        improved = true;
      }
    }
    if (!improved) break;
  }

  const ringSchedulesById = new Map<string, NodeEntranceSchedule>();
  const positionedNodes: TNode[] = rfNodes.map((node) => {
    const isInner = innerSet.has(node.id);
    const preserved = options?.preservedRingSchedules?.get(node.id);
    const schedule: NodeEntranceSchedule = preserved ?? {
      nodeDelayMs: isInner ? 60 : 180,
      nodeDurationMs: isInner ? 220 : 240,
    };
    ringSchedulesById.set(node.id, schedule);

    const pos = finalCandidate.posById.get(node.id) ?? { x: 0, y: 0 };
    const size = sizeById.get(node.id) ?? {
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    };
    const theta = finalCandidate.angleById.get(node.id) ?? 0;
    const cx = pos.x + size.width / 2;
    const cy = pos.y + size.height / 2;

    return {
      ...node,
      parentId: undefined,
      position: {
        x: Math.round(pos.x),
        y: Math.round(pos.y),
      },
      width: size.width,
      height: size.height,
      sourcePosition: Position.Bottom,
      targetPosition: resolveTargetPosition(cx, cy),
      data: {
        ...node.data,
        entranceDelayMs: schedule.nodeDelayMs,
        entranceDurationMs: schedule.nodeDurationMs,
        entranceOffset: {
          x: Math.round(-12 * Math.cos(theta)),
          y: Math.round(-12 * Math.sin(theta)),
        },
      },
    };
  });

  return {
    nodes: positionedNodes,
    edges: decorateStraightEdges(rfEdges, ringSchedulesById),
    ringSchedulesById,
  };
}
