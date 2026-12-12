/** Elliptical radial Architecture layout solver with collision-free satellite clusters. */

import { Position } from "@xyflow/react";
import type { Edge, Node } from "@xyflow/react";
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  MINI_SATELLITE_SIZE,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import {
  computeFlankSatelliteOffsets,
  computeForwardFanAngles,
  computeRadialRingAngles,
  computeSatelliteArcOffsets,
  rectsOverlapWithGap,
  resolveDimension,
  shrinkDimensionDown,
} from "@/lib/layout/geometry";
import type {
  CockpitEdgeData,
  CockpitNodeData,
  MiniSatelliteNodeData,
} from "@/types/cockpit";
import type {
  LocalBounds,
  RadialLayoutOptions,
  RadialLayoutResult,
  SatelliteEntranceSchedule,
} from "@/types/layout";

/**
 * Place the root/focus node at center (0, 0) and space direct children evenly
 * on a compact collision-free horizontal ellipse (accounting for outward satellite clusters)
 * with floating quadratic arc edges and layer-by-layer (root -> subtrees -> satellites) entrance timing.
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
  options?: RadialLayoutOptions<TSatNode, TNode>,
): RadialLayoutResult<TNode | TSatNode, TEdge> {
  const ROOT_DELAY_MS = 0;
  const ROOT_DURATION_MS = 160;
  const RING_NODE_DELAY_MS = 260;
  const RING_NODE_DURATION_MS = 220;
  const RING_VISIBLE_MS = RING_NODE_DELAY_MS + RING_NODE_DURATION_MS;
  const SAT_NODE_LEAD_MS = 120;
  const SAT_NODE_DURATION_MS = 360;

  const LIVE_GEN_RING_EDGE_STAGGER_MS = 140;
  const LIVE_GEN_RING_NODE_LEAD_MS = 200;
  const LIVE_GEN_RING_NODE_DURATION_MS = 560;
  const LIVE_GEN_SAT_EDGE_STAGGER_MS = 90;
  const LIVE_GEN_SAT_NODE_LEAD_MS = 160;
  const LIVE_GEN_SAT_NODE_DURATION_MS = 520;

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
  const satellitesByParent = options?.satellitesByParentId;
  const satHalf = MINI_SATELLITE_SIZE / 2;
  const edgeScheduleByTargetId = new Map<
    string,
    { delayMs: number; durationMs: number }
  >();

  const positionedAncestors: TNode[] = [];
  const positionedAncestorSatellites: TSatNode[] = [];
  const ancestorRects: LocalBounds[] = [];
  if (ancestorNodes.length > 0) {
    const dir = directionAngle ?? -Math.PI / 2;
    const bx = -Math.cos(dir);
    const by = -Math.sin(dir);

    let prevCenterX = 0;
    let prevCenterY = 0;
    let prevW = rootWidth;
    let prevH = rootHeight;
    let prevHasFlank = false;

    const reversedPositioned: TNode[] = [];
    for (let i = ancestorNodes.length - 1; i >= 0; i -= 1) {
      const ancNode = ancestorNodes[i];
      const ancW = resolveDimension(
        ancNode.measured?.width ?? ancNode.width,
        DEFAULT_NODE_WIDTH,
      );
      const ancH = resolveDimension(
        ancNode.measured?.height ?? ancNode.height,
        DEFAULT_NODE_HEIGHT,
      );
      const ancSatNodes = (satellitesByParent?.get(ancNode.id) ??
        []) as TSatNode[];
      const ancHasFlank = i > 0 && ancSatNodes.length > 0;
      const ancSatPlacements =
        ancSatNodes.length === 0
          ? []
          : i === 0
            ? computeSatelliteArcOffsets(
                dir + Math.PI,
                ancW,
                ancH,
                ancSatNodes.length,
                Math.PI * 0.48,
              )
            : computeFlankSatelliteOffsets(
                dir,
                ancW,
                ancH,
                ancSatNodes.length,
              );

      const flankPad = prevHasFlank || ancHasFlank ? 28 : 0;
      const ancestorGapX = 64 + flankPad;
      const ancestorGapY = 58 + flankPad;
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

      for (let satIdx = 0; satIdx < ancSatNodes.length; satIdx += 1) {
        const satNode = ancSatNodes[satIdx];
        const placement = ancSatPlacements[satIdx];
        if (!placement) continue;
        const satCx = cx + placement.dx;
        const satCy = cy + placement.dy;
        ancestorRects.push({
          minX: satCx - satHalf,
          maxX: satCx + satHalf,
          minY: satCy - satHalf,
          maxY: satCy + satHalf,
        });
        edgeScheduleByTargetId.set(satNode.id, {
          delayMs: 120,
          durationMs: 260,
        });
        positionedAncestorSatellites.push({
          ...satNode,
          parentId: undefined,
          position: {
            x: Math.round(satCx - satHalf),
            y: Math.round(satCy - satHalf),
          },
          width: MINI_SATELLITE_SIZE,
          height: MINI_SATELLITE_SIZE,
          data: {
            ...satNode.data,
            entranceDelayMs: 120,
            entranceDurationMs: 260,
            entranceOffset: {
              x: Math.round(-8 * Math.cos(placement.phi)),
              y: Math.round(-8 * Math.sin(placement.phi)),
            },
          },
        });
      }

      prevCenterX = cx;
      prevCenterY = cy;
      prevW = ancW;
      prevH = ancH;
      prevHasFlank = ancHasFlank;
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
          edgeStyle: "arc" as const,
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
        ...positionedAncestorSatellites,
        ...(positionedRoot ? [positionedRoot] : []),
      ],
      edges: radialEdges,
      parentVisibleDurationById: new Map(),
      ringSchedulesById: new Map(),
      satelliteSchedulesById: new Map(),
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

  const parentRemainingVisibleMsById = options?.parentRemainingVisibleMsById;
  const preservedRingSchedules = options?.preservedRingSchedules;
  const preservedSatelliteSchedules = options?.preservedSatelliteSchedules;
  const isSameScopeUpdate = preservedRingSchedules !== undefined;
  const isLiveGen = Boolean(options?.isLiveGeneration);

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

  const targetAspect = 1.42;
  const minAspect = 1.25;
  const maxAspect = 1.6;
  const centerGapX = 48;
  const centerGapY = 44;
  const siblingGapX = 22;
  const siblingGapY = 26;
  const satelliteGap = 18;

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

  const maxPairGap = Math.max(siblingGapX, siblingGapY, satelliteGap);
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
    const clusters: Array<{ card: LocalBounds; sats: LocalBounds[] }> = [];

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

      const satRects: LocalBounds[] = [];
      for (const placement of ringSatPlacements[i]) {
        const satRect: LocalBounds = {
          minX: cx + placement.dx - satHalf,
          maxX: cx + placement.dx + satHalf,
          minY: cy + placement.dy - satHalf,
          maxY: cy + placement.dy + satHalf,
        };
        if (
          rectsOverlapWithGap(rootRect, satRect, satelliteGap, satelliteGap)
        ) {
          return true;
        }
        for (const ancRect of ancestorRects) {
          if (
            rectsOverlapWithGap(ancRect, satRect, satelliteGap, satelliteGap)
          ) {
            return true;
          }
        }
        satRects.push(satRect);
      }

      clusters.push({ card: cardRect, sats: satRects });
    }

    for (let i = 0; i < count; i += 1) {
      const clusterI = clusters[i];
      for (let j = i + 1; j < count; j += 1) {
        const clusterJ = clusters[j];
        if (
          rectsOverlapWithGap(
            clusterI.card,
            clusterJ.card,
            siblingGapX,
            siblingGapY,
          )
        ) {
          return true;
        }
        for (const satI of clusterI.sats) {
          if (
            rectsOverlapWithGap(satI, clusterJ.card, satelliteGap, satelliteGap)
          ) {
            return true;
          }
          for (const satJ of clusterJ.sats) {
            if (rectsOverlapWithGap(satI, satJ, satelliteGap, satelliteGap)) {
              return true;
            }
          }
        }
        for (const satJ of clusterJ.sats) {
          if (
            rectsOverlapWithGap(clusterI.card, satJ, satelliteGap, satelliteGap)
          ) {
            return true;
          }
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
  const positionedSatellites: TSatNode[] = [];
  const parentVisibleDurationById = new Map<string, number>();
  const ringSchedulesById = new Map<string, SatelliteEntranceSchedule>();
  const satelliteSchedulesById = new Map<string, SatelliteEntranceSchedule>();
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
    const ringSchedule: SatelliteEntranceSchedule = preservedRing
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

    const satNodes = ringSatNodes[index];
    const satPlacements = ringSatPlacements[index];
    const ringVisibleDurationMs =
      ringSchedule.nodeDelayMs + ringSchedule.nodeDurationMs;
    parentVisibleDurationById.set(node.id, ringVisibleDurationMs);

    const isNewRingParent = isSameScopeUpdate && preservedRing === undefined;
    const parentRemainingMs = parentRemainingVisibleMsById?.get(node.id);
    const parentWaitMs = isNewRingParent
      ? ringVisibleDurationMs
      : parentRemainingMs !== undefined
        ? Math.max(0, parentRemainingMs)
        : isSameScopeUpdate
          ? 0
          : RING_VISIBLE_MS;
    let newSatIdx = 0;

    satNodes.forEach((satNode, satIdx) => {
      const placement = satPlacements[satIdx];
      const preserved = preservedSatelliteSchedules?.get(satNode.id);
      const satSchedule: SatelliteEntranceSchedule = preserved
        ? preserved
        : isSameScopeUpdate && isLiveGen
          ? (() => {
              const nodeDelayMs =
                parentWaitMs +
                newSatIdx * LIVE_GEN_SAT_EDGE_STAGGER_MS +
                LIVE_GEN_SAT_NODE_LEAD_MS;
              newSatIdx += 1;
              return {
                nodeDelayMs,
                nodeDurationMs: LIVE_GEN_SAT_NODE_DURATION_MS,
              };
            })()
          : {
              nodeDelayMs: parentWaitMs + SAT_NODE_LEAD_MS,
              nodeDurationMs: SAT_NODE_DURATION_MS,
            };

      satelliteSchedulesById.set(satNode.id, satSchedule);
      edgeScheduleByTargetId.set(satNode.id, {
        delayMs: satSchedule.nodeDelayMs,
        durationMs: satSchedule.nodeDurationMs,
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
        edgeStyle: "arc" as const,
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
      ...positionedAncestorSatellites,
      ...(positionedRoot ? [positionedRoot] : []),
      ...positionedRing,
      ...positionedSatellites,
    ],
    edges: radialEdges,
    parentVisibleDurationById,
    ringSchedulesById,
    satelliteSchedulesById,
  };
}
