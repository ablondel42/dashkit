import { Position } from "@xyflow/react";
import type { Edge, Node } from "@xyflow/react";
import {
  ANCESTOR_NODE_HEIGHT,
  ANCESTOR_NODE_WIDTH,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import {
  computeForwardFanAngles,
  computeRadialRingAngles,
  rectsOverlapWithGap,
  resolveDimension,
  shrinkDimensionDown,
} from "@/lib/layout/geometry";
import type { CockpitEdgeData, CockpitNodeData } from "@/types/cockpit";
import type {
  LocalBounds,
  NodeEntranceSchedule,
  RadialLayoutOptions,
  RadialLayoutResult,
} from "@/types/layout";

export function computeRadialLayout<
  TNode extends Node<CockpitNodeData> = Node<CockpitNodeData>,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
>(
  rootNode: TNode | null,
  ringNodes: TNode[],
  rfEdges: TEdge[],
  options?: RadialLayoutOptions<TNode>,
): RadialLayoutResult<TNode, TEdge> {
  const ROOT_DELAY_MS = 0;
  const ROOT_DURATION_MS = 160;
  const RING_NODE_DELAY_MS = 260;
  const RING_NODE_DURATION_MS = 220;

  const LIVE_GEN_RING_EDGE_STAGGER_MS = 140;
  const LIVE_GEN_RING_NODE_LEAD_MS = 200;
  const LIVE_GEN_RING_NODE_DURATION_MS = 560;

  const rootWidth = rootNode
    ? resolveDimension(
        rootNode.measured?.width ?? rootNode.width,
        ROOT_NODE_WIDTH,
      )
    : ROOT_NODE_WIDTH;
  const rootHeight = rootNode
    ? resolveDimension(
        rootNode.measured?.height ?? rootNode.height,
        ROOT_NODE_HEIGHT,
      )
    : ROOT_NODE_HEIGHT;

  const positionedRoot: TNode | null = rootNode
    ? {
        ...rootNode,
        parentId: undefined,
        position: {
          x: Math.round(-rootWidth / 2),
          y: Math.round(-rootHeight / 2),
        },
        width: rootWidth,
        height: rootHeight,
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

  const ancestorNodes = options?.ancestorNodes ?? [];
  const directionAngle = options?.directionAngle ?? null;
  const edgeScheduleByTargetId = new Map<
    string,
    { delayMs: number; durationMs: number }
  >();

  const positionedAncestors: TNode[] = [];
  const ancestorRects: LocalBounds[] = [];
  if (ancestorNodes.length > 0) {
    const dir = directionAngle ?? -Math.PI / 2;
    const bx = -Math.cos(dir);
    const by = -Math.sin(dir);

    let prevCenterX = 0;
    let prevCenterY = 0;
    let prevW = rootWidth;
    let prevH = rootHeight;

    const reversedPositioned: TNode[] = [];
    for (let i = ancestorNodes.length - 1; i >= 0; i -= 1) {
      const ancNode = ancestorNodes[i];
      const ancW = resolveDimension(
        ancNode.measured?.width ?? ancNode.width,
        ANCESTOR_NODE_WIDTH,
      );
      const ancH = resolveDimension(
        ancNode.measured?.height ?? ancNode.height,
        ANCESTOR_NODE_HEIGHT,
      );

      const isImmediateParent = i === ancestorNodes.length - 1;
      const ancestorGapX = isImmediateParent ? 52 : 44;
      const ancestorGapY = isImmediateParent ? 44 : 30;
      const stepDist = Math.min(
        Math.abs(bx) > 1e-6
          ? ((prevW + ancW) / 2 + ancestorGapX) / Math.abs(bx)
          : Number.POSITIVE_INFINITY,
        Math.abs(by) > 1e-6
          ? ((prevH + ancH) / 2 + ancestorGapY) / Math.abs(by)
          : Number.POSITIVE_INFINITY,
      );
      const cx = prevCenterX + bx * stepDist;
      const cy = prevCenterY + by * stepDist;

      ancestorRects.push({
        minX: cx - ancW / 2,
        maxX: cx + ancW / 2,
        minY: cy - ancH / 2,
        maxY: cy + ancH / 2,
      });

      edgeScheduleByTargetId.set(ancNode.id, {
        delayMs: ROOT_DELAY_MS,
        durationMs: ROOT_DURATION_MS,
      });

      reversedPositioned.push({
        ...ancNode,
        parentId: undefined,
        position: {
          x: Math.round(cx - ancW / 2),
          y: Math.round(cy - ancH / 2),
        },
        width: ancW,
        height: ancH,
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
        data: {
          ...ancNode.data,
          entranceDelayMs: ROOT_DELAY_MS,
          entranceDurationMs: ROOT_DURATION_MS,
          entranceOffset: { x: 0, y: 0 },
        },
      });

      prevCenterX = cx;
      prevCenterY = cy;
      prevW = ancW;
      prevH = ancH;
    }

    reversedPositioned.reverse();
    positionedAncestors.push(...reversedPositioned);
  }

  if (positionedRoot) {
    edgeScheduleByTargetId.set(positionedRoot.id, {
      delayMs: ROOT_DELAY_MS,
      durationMs: ROOT_DURATION_MS,
    });
  }

  const count = ringNodes.length;
  if (count === 0) {
    const radialEdges = rfEdges.map((edge) => {
      if (!edge.data) return edge;
      const edgeSchedule = edgeScheduleByTargetId.get(edge.target);
      return {
        ...edge,
        data: {
          ...edge.data,
          route: null,
          edgeStyle: "straight" as const,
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
        ...positionedAncestors,
        ...(positionedRoot ? [positionedRoot] : []),
      ],
      edges: radialEdges,
      ringSchedulesById: new Map(),
    };
  }

  const ringSizes = ringNodes.map((node) => ({
    width: resolveDimension(
      node.measured?.width ?? node.width,
      DEFAULT_NODE_WIDTH,
    ),
    height: resolveDimension(
      node.measured?.height ?? node.height,
      DEFAULT_NODE_HEIGHT,
    ),
  }));

  const angles =
    directionAngle !== null
      ? computeForwardFanAngles(directionAngle, count)
      : computeRadialRingAngles(count);

  const preservedRingSchedules = options?.preservedRingSchedules;
  const isSameScopeUpdate = preservedRingSchedules !== undefined;
  const isLiveGen = Boolean(options?.isLiveGeneration);

  const compositeBounds: LocalBounds[] = ringNodes.map((_, index) => {
    const halfW = ringSizes[index].width / 2;
    const halfH = ringSizes[index].height / 2;
    return {
      minX: -halfW,
      maxX: halfW,
      minY: -halfH,
      maxY: halfH,
    };
  });

  const targetAspect = 1.42;
  const minAspect = 1.25;
  const maxAspect = 1.6;
  const centerGapX = options?.centerGapX ?? 48;
  const centerGapY = options?.centerGapY ?? 44;
  const siblingGapX = 22;
  const siblingGapY = 26;

  const maxRingWidth = ringSizes.reduce(
    (maxW, size) => Math.max(maxW, size.width),
    DEFAULT_NODE_WIDTH,
  );
  const maxRingHeight = ringSizes.reduce(
    (maxH, size) => Math.max(maxH, size.height),
    DEFAULT_NODE_HEIGHT,
  );
  const minRadiusX = Math.ceil(rootWidth / 2 + maxRingWidth / 2 + centerGapX);
  const minRadiusY = Math.max(
    220,
    Math.ceil(rootHeight / 2 + maxRingHeight / 2 + centerGapY),
  );

  const sMin = Math.max(minRadiusY, minRadiusX / targetAspect);
  const centerHalfW = rootWidth / 2 + centerGapX;
  const centerHalfH = rootHeight / 2 + centerGapY;
  let sUpper = sMin;

  for (let i = 0; i < count; i += 1) {
    const cosA = targetAspect * Math.cos(angles[i]);
    const sinA = Math.sin(angles[i]);
    const bounds = compositeBounds[i];
    const reqX =
      cosA > 1e-6
        ? (centerHalfW - bounds.minX) / cosA
        : cosA < -1e-6
          ? (centerHalfW + bounds.maxX) / -cosA
          : Number.POSITIVE_INFINITY;
    const reqY =
      sinA > 1e-6
        ? (centerHalfH - bounds.minY) / sinA
        : sinA < -1e-6
          ? (centerHalfH + bounds.maxY) / -sinA
          : Number.POSITIVE_INFINITY;
    const minCenterScale = Math.min(reqX, reqY);
    if (Number.isFinite(minCenterScale) && minCenterScale > sUpper) {
      sUpper = minCenterScale;
    }
  }

  const maxPairGap = Math.max(siblingGapX, siblingGapY);
  for (let i = 0; i < count; i += 1) {
    for (let j = i + 1; j < count; j += 1) {
      const dxUnit = targetAspect * (Math.cos(angles[j]) - Math.cos(angles[i]));
      const dyUnit = Math.sin(angles[j]) - Math.sin(angles[i]);
      const boundsI = compositeBounds[i];
      const boundsJ = compositeBounds[j];
      const reqX =
        dxUnit > 1e-6
          ? (boundsI.maxX - boundsJ.minX + maxPairGap) / dxUnit
          : dxUnit < -1e-6
            ? (boundsJ.maxX - boundsI.minX + maxPairGap) / -dxUnit
            : Number.POSITIVE_INFINITY;
      const reqY =
        dyUnit > 1e-6
          ? (boundsI.maxY - boundsJ.minY + maxPairGap) / dyUnit
          : dyUnit < -1e-6
            ? (boundsJ.maxY - boundsI.minY + maxPairGap) / -dyUnit
            : Number.POSITIVE_INFINITY;
      const minPairScale = Math.min(reqX, reqY);
      if (Number.isFinite(minPairScale) && minPairScale > sUpper) {
        sUpper = minPairScale;
      }
    }
  }
  sUpper = Math.ceil(sUpper) + 8;

  const rootRect: LocalBounds = {
    minX: -rootWidth / 2,
    maxX: rootWidth / 2,
    minY: -rootHeight / 2,
    maxY: rootHeight / 2,
  };

  const hasEllipseCollision = (rx: number, ry: number): boolean => {
    const cardRects: LocalBounds[] = [];

    for (let i = 0; i < count; i += 1) {
      const theta = angles[i];
      const cx = rx * Math.cos(theta);
      const cy = ry * Math.sin(theta);
      const halfW = ringSizes[i].width / 2;
      const halfH = ringSizes[i].height / 2;
      const cardRect: LocalBounds = {
        minX: cx - halfW,
        maxX: cx + halfW,
        minY: cy - halfH,
        maxY: cy + halfH,
      };
      if (rectsOverlapWithGap(rootRect, cardRect, centerGapX, centerGapY)) {
        return true;
      }
      for (const ancRect of ancestorRects) {
        if (rectsOverlapWithGap(ancRect, cardRect, centerGapX, centerGapY)) {
          return true;
        }
      }
      cardRects.push(cardRect);
    }

    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        if (
          rectsOverlapWithGap(
            cardRects[i],
            cardRects[j],
            siblingGapX,
            siblingGapY,
          )
        ) {
          return true;
        }
      }
    }

    return false;
  };

  while (
    sUpper < 6000 &&
    hasEllipseCollision(Math.ceil(sUpper * targetAspect), sUpper)
  ) {
    sUpper += 16;
  }

  const sOpt = shrinkDimensionDown(sUpper, sMin, (s) =>
    hasEllipseCollision(Math.ceil(s * targetAspect), Math.ceil(s)),
  );
  let radiusX = Math.ceil(sOpt * targetAspect);
  let radiusY = Math.ceil(sOpt);

  radiusY = shrinkDimensionDown(
    radiusY,
    Math.max(minRadiusY, radiusX / maxAspect),
    (y) => hasEllipseCollision(radiusX, y),
  );
  radiusX = shrinkDimensionDown(
    radiusX,
    Math.max(minRadiusX, radiusY * minAspect),
    (x) => hasEllipseCollision(x, radiusY),
  );

  const positionedRing: TNode[] = [];
  const ringSchedulesById = new Map<string, NodeEntranceSchedule>();
  let newRingIdx = 0;

  ringNodes.forEach((node, index) => {
    const theta = angles[index];
    const centerX = radiusX * Math.cos(theta);
    const centerY = radiusY * Math.sin(theta);
    const { width, height } = ringSizes[index];

    const absX = Math.abs(centerX);
    const absY = Math.abs(centerY);
    const targetPosition =
      absX >= absY
        ? centerX >= 0
          ? Position.Left
          : Position.Right
        : centerY >= 0
          ? Position.Top
          : Position.Bottom;

    const preservedRing = preservedRingSchedules?.get(node.id);
    const ringSchedule: NodeEntranceSchedule = preservedRing
      ? preservedRing
      : isSameScopeUpdate
        ? isLiveGen
          ? (() => {
              const nodeDelayMs =
                newRingIdx * LIVE_GEN_RING_EDGE_STAGGER_MS +
                LIVE_GEN_RING_NODE_LEAD_MS;
              newRingIdx += 1;
              return {
                nodeDelayMs,
                nodeDurationMs: LIVE_GEN_RING_NODE_DURATION_MS,
              };
            })()
          : {
              nodeDelayMs: 100,
              nodeDurationMs: RING_NODE_DURATION_MS,
            }
        : {
            nodeDelayMs: RING_NODE_DELAY_MS,
            nodeDurationMs: RING_NODE_DURATION_MS,
          };

    ringSchedulesById.set(node.id, ringSchedule);
    edgeScheduleByTargetId.set(node.id, {
      delayMs: ringSchedule.nodeDelayMs,
      durationMs: ringSchedule.nodeDurationMs,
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
        entranceDelayMs: ringSchedule.nodeDelayMs,
        entranceDurationMs: ringSchedule.nodeDurationMs,
        entranceOffset: {
          x: Math.round(-12 * Math.cos(theta)),
          y: Math.round(-12 * Math.sin(theta)),
        },
      },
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
        edgeStyle: "straight" as const,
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
      ...positionedAncestors,
      ...(positionedRoot ? [positionedRoot] : []),
      ...positionedRing,
    ],
    edges: radialEdges,
    ringSchedulesById,
  };
}

export function computeExpandedRadialTreeLayout<
  TNode extends Node<CockpitNodeData> = Node<CockpitNodeData>,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
>(
  rootNode: TNode | null,
  descendantNodes: TNode[],
  rfEdges: TEdge[],
  options?: RadialLayoutOptions<TNode>,
): RadialLayoutResult<TNode, TEdge> {
  if (!rootNode) {
    return {
      nodes: [],
      edges: rfEdges,
      ringSchedulesById: new Map(),
    };
  }

  const rootWidth = resolveDimension(
    rootNode.measured?.width ?? rootNode.width,
    ROOT_NODE_WIDTH,
  );
  const rootHeight = resolveDimension(
    rootNode.measured?.height ?? rootNode.height,
    ROOT_NODE_HEIGHT,
  );

  const positionedRoot: TNode = {
    ...rootNode,
    parentId: undefined,
    position: {
      x: Math.round(-rootWidth / 2),
      y: Math.round(-rootHeight / 2),
    },
    width: rootWidth,
    height: rootHeight,
    sourcePosition: Position.Bottom,
    targetPosition: Position.Top,
    data: {
      ...rootNode.data,
      entranceDelayMs: 0,
      entranceDurationMs: 160,
      entranceOffset: { x: 0, y: 0 },
    },
  };

  if (descendantNodes.length === 0) {
    const radialEdges = rfEdges.map((edge) =>
      edge.data
        ? {
            ...edge,
            data: {
              ...edge.data,
              route: null,
              edgeStyle: "straight" as const,
            },
          }
        : edge,
    );
    return {
      nodes: [positionedRoot],
      edges: radialEdges,
      ringSchedulesById: new Map(),
    };
  }

  const nodeById = new Map<string, TNode>([[rootNode.id, rootNode]]);
  for (const node of descendantNodes) {
    nodeById.set(node.id, node);
  }

  const childrenByParent = new Map<string, TNode[]>();
  const resolvedParentById = new Map<string, string>();
  for (const node of descendantNodes) {
    const rawParent = node.data.node.parentId;
    const parentId =
      rawParent && rawParent !== node.id && nodeById.has(rawParent)
        ? rawParent
        : rootNode.id;
    resolvedParentById.set(node.id, parentId);
    const list = childrenByParent.get(parentId);
    if (list) {
      list.push(node);
    } else {
      childrenByParent.set(parentId, [node]);
    }
  }

  const depthById = new Map<string, number>([[rootNode.id, 0]]);
  const levels: TNode[][] = [[rootNode]];
  const queue: string[] = [rootNode.id];
  for (let i = 0; i < queue.length; i += 1) {
    const id = queue[i];
    const d = depthById.get(id) ?? 0;
    for (const child of childrenByParent.get(id) ?? []) {
      if (depthById.has(child.id)) continue;
      depthById.set(child.id, d + 1);
      if (!levels[d + 1]) {
        levels[d + 1] = [];
      }
      levels[d + 1].push(child);
      queue.push(child.id);
    }
  }

  const leafCountById = new Map<string, number>();
  const computeLeafCount = (id: string): number => {
    const depth = depthById.get(id) ?? 0;
    const kids = (childrenByParent.get(id) ?? []).filter(
      (child) => depthById.get(child.id) === depth + 1,
    );
    if (kids.length === 0) {
      leafCountById.set(id, 1);
      return 1;
    }
    let sum = 0;
    for (const child of kids) {
      sum += computeLeafCount(child.id);
    }
    leafCountById.set(id, sum);
    return sum;
  };
  computeLeafCount(rootNode.id);

  const angleById = new Map<string, number>([[rootNode.id, 0]]);
  const assignWedges = (
    parentId: string,
    start: number,
    span: number,
    isRoot: boolean,
  ): void => {
    const parentDepth = depthById.get(parentId) ?? 0;
    const kids = (childrenByParent.get(parentId) ?? []).filter(
      (child) => depthById.get(child.id) === parentDepth + 1,
    );
    if (kids.length === 0) return;

    if (isRoot && kids.length === 1) {
      const singleSpan = (165 * Math.PI) / 180;
      angleById.set(kids[0].id, -Math.PI / 2);
      assignWedges(
        kids[0].id,
        -Math.PI / 2 - singleSpan / 2,
        singleSpan,
        false,
      );
      return;
    }

    let weights = kids.map((child) => leafCountById.get(child.id) ?? 1);
    if (isRoot && kids.length >= 2) {
      const maxShare = 165 / 360;
      const shares = new Array<number>(kids.length).fill(0);
      const capped = new Array<boolean>(kids.length).fill(false);
      let remaining = 1;
      for (let iter = 0; iter < kids.length; iter += 1) {
        let freeWeight = 0;
        for (let i = 0; i < kids.length; i += 1) {
          if (!capped[i]) freeWeight += weights[i];
        }
        if (freeWeight <= 0) break;
        let anyNew = false;
        for (let i = 0; i < kids.length; i += 1) {
          if (capped[i]) continue;
          const share = remaining * (weights[i] / freeWeight);
          if (share > maxShare) {
            shares[i] = maxShare;
            capped[i] = true;
            remaining -= maxShare;
            anyNew = true;
          } else {
            shares[i] = share;
          }
        }
        if (!anyNew) break;
      }
      weights = shares;
    }

    const totalWeight = weights.reduce((acc, value) => acc + value, 0);
    let cursor = start;
    if (isRoot && totalWeight > 0) {
      const firstSpan = span * (weights[0] / totalWeight);
      cursor = -Math.PI / 2 - firstSpan / 2;
    }
    for (let i = 0; i < kids.length; i += 1) {
      const childSpan =
        totalWeight > 0 ? span * (weights[i] / totalWeight) : span / kids.length;
      const midAngle = cursor + childSpan / 2;
      angleById.set(kids[i].id, midAngle);
      assignWedges(kids[i].id, cursor, childSpan, false);
      cursor += childSpan;
    }
  };
  assignWedges(rootNode.id, -Math.PI / 2, Math.PI * 2, true);

  const aspect = 1.38;
  const gapX = 24;
  const gapY = 26;
  const ringGapX = 48;
  const ringGapY = 44;
  const minRadialStep = 180;

  const sizeById = new Map<string, { width: number; height: number }>();
  for (const node of descendantNodes) {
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
  }

  const placedRects: LocalBounds[] = [
    {
      minX: -rootWidth / 2,
      maxX: rootWidth / 2,
      minY: -rootHeight / 2,
      maxY: rootHeight / 2,
    },
  ];
  const radiusById = new Map<string, number>([[rootNode.id, 0]]);
  const preservedRingSchedules = options?.preservedRingSchedules;
  const ringSchedulesById = new Map<string, NodeEntranceSchedule>();
  const edgeScheduleByTargetId = new Map<
    string,
    { delayMs: number; durationMs: number }
  >();
  const positionedDescendants: TNode[] = [];

  for (let d = 1; d < levels.length; d += 1) {
    const groups = new Map<string, TNode[]>();
    for (const node of levels[d]) {
      const parentId = resolvedParentById.get(node.id) ?? rootNode.id;
      const group = groups.get(parentId);
      if (group) {
        group.push(node);
      } else {
        groups.set(parentId, [node]);
      }
    }

    for (const [parentId, group] of groups) {
      const parentR = radiusById.get(parentId) ?? 0;
      const collides = (r: number): boolean => {
        const rx = r * aspect;
        const ry = r;
        const rects: LocalBounds[] = [];
        for (const node of group) {
          const theta = angleById.get(node.id) ?? 0;
          const { width, height } = sizeById.get(node.id) ?? {
            width: DEFAULT_NODE_WIDTH,
            height: DEFAULT_NODE_HEIGHT,
          };
          const cx = rx * Math.cos(theta);
          const cy = ry * Math.sin(theta);
          const rect: LocalBounds = {
            minX: cx - width / 2,
            maxX: cx + width / 2,
            minY: cy - height / 2,
            maxY: cy + height / 2,
          };
          for (const prev of placedRects) {
            if (rectsOverlapWithGap(prev, rect, ringGapX, ringGapY)) {
              return true;
            }
          }
          rects.push(rect);
        }
        for (let i = 0; i < rects.length; i += 1) {
          for (let j = i + 1; j < rects.length; j += 1) {
            if (rectsOverlapWithGap(rects[i], rects[j], gapX, gapY)) {
              return true;
            }
          }
        }
        return false;
      };

      const minR = parentR + minRadialStep;
      let hi = minR;
      while (hi < 16000 && collides(hi)) {
        hi = Math.ceil(hi * 1.2 + 32);
      }
      let lo = Math.max(minR, Math.floor(hi / 1.2 - 32));
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (collides(mid)) lo = mid + 1;
        else hi = mid;
      }
      const rOpt = lo;
      const rx = rOpt * aspect;
      const ry = rOpt;

      for (const node of group) {
        const theta = angleById.get(node.id) ?? 0;
        const { width, height } = sizeById.get(node.id) ?? {
          width: DEFAULT_NODE_WIDTH,
          height: DEFAULT_NODE_HEIGHT,
        };
        const cx = rx * Math.cos(theta);
        const cy = ry * Math.sin(theta);
        const absX = Math.abs(cx);
        const absY = Math.abs(cy);
        const targetPosition =
          absX >= absY
            ? cx >= 0
              ? Position.Left
              : Position.Right
            : cy >= 0
              ? Position.Top
              : Position.Bottom;

        const preserved = preservedRingSchedules?.get(node.id);
        const schedule: NodeEntranceSchedule = preserved ?? {
          nodeDelayMs: Math.min(480, 120 + (d - 1) * 90),
          nodeDurationMs: 240,
        };
        ringSchedulesById.set(node.id, schedule);
        edgeScheduleByTargetId.set(node.id, {
          delayMs: schedule.nodeDelayMs,
          durationMs: schedule.nodeDurationMs,
        });

        radiusById.set(node.id, rOpt);
        placedRects.push({
          minX: cx - width / 2,
          maxX: cx + width / 2,
          minY: cy - height / 2,
          maxY: cy + height / 2,
        });
        positionedDescendants.push({
          ...node,
          parentId: undefined,
          position: {
            x: Math.round(cx - width / 2),
            y: Math.round(cy - height / 2),
          },
          sourcePosition: Position.Bottom,
          targetPosition,
          data: {
            ...node.data,
            entranceDelayMs: schedule.nodeDelayMs,
            entranceDurationMs: schedule.nodeDurationMs,
            entranceOffset: {
              x: Math.round(-12 * Math.cos(theta)),
              y: Math.round(-12 * Math.sin(theta)),
            },
          },
        });
      }
    }
  }

  const radialEdges = rfEdges.map((edge) => {
    if (!edge.data) return edge;
    const targetSchedule = edgeScheduleByTargetId.get(edge.target);
    const sourceSchedule = edgeScheduleByTargetId.get(edge.source);
    const edgeSchedule =
      targetSchedule && sourceSchedule
        ? targetSchedule.delayMs >= sourceSchedule.delayMs
          ? targetSchedule
          : sourceSchedule
        : (targetSchedule ?? sourceSchedule);
    return {
      ...edge,
      data: {
        ...edge.data,
        route: null,
        edgeStyle: "straight" as const,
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
    nodes: [positionedRoot, ...positionedDescendants],
    edges: radialEdges,
    ringSchedulesById,
  };
}
