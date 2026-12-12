/** Geometric helpers for node sizing, ellipse collision solving, satellite arcs, and viewport bounds. */

import type { Node } from "@xyflow/react";
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  MINI_SATELLITE_SIZE,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import type { CockpitNodeData, EdgeRoutePoint } from "@/types/cockpit";
import type { LocalBounds, SatellitePlacement, ViewportBounds } from "@/types/layout";

/** Return a valid positive finite dimension or the provided fallback. */
export function resolveDimension(
  value: number | undefined,
  fallback: number,
): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

/** Check whether two local bounding boxes overlap once symmetric spacing gaps are applied. */
export function rectsOverlapWithGap(
  a: LocalBounds,
  b: LocalBounds,
  gapX: number,
  gapY: number,
): boolean {
  return (
    a.minX - gapX < b.maxX &&
    a.maxX + gapX > b.minX &&
    a.minY - gapY < b.maxY &&
    a.maxY + gapY > b.minY
  );
}

/** Shrink a numeric layout radius or axis downward until just before a collision occurs. */
export function shrinkDimensionDown(
  start: number,
  floor: number,
  collides: (value: number) => boolean,
): number {
  const best = Math.ceil(start);
  const floorVal = Math.ceil(floor);
  if (best <= floorVal) {
    return floorVal;
  }

  let current = best;
  while (current - 8 >= floorVal && !collides(current - 8)) {
    current -= 8;
  }
  while (current - 1 >= floorVal && !collides(current - 1)) {
    current -= 1;
  }
  return current;
}

/** Compute evenly spaced radial ring angles matching top-level Architecture placement. */
export function computeRadialRingAngles(count: number): number[] {
  if (count <= 0) return [];
  if (count === 2) return [0, Math.PI];
  return Array.from(
    { length: count },
    (_, index) => -Math.PI / 2 + (2 * Math.PI * index) / count,
  );
}

/** Compute evenly spaced angles fanning outward along directionAngle in the forward half-plane. */
export function computeForwardFanAngles(
  directionAngle: number,
  count: number,
): number[] {
  if (count <= 0) return [];
  if (count === 1) return [directionAngle];
  const halfSpan = Math.min(1.42, 0.34 + (count - 1) * 0.22);
  const startAngle = directionAngle - halfSpan;
  const endAngle = directionAngle + halfSpan;
  return Array.from(
    { length: count },
    (_, index) => startAngle + ((endAngle - startAngle) * index) / (count - 1),
  );
}

/** Sample a point on a superellipse contour centered around the origin. */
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

/** Compute arc-length-even local offsets for satellite badges outside a ring node. */
export function computeSatelliteArcOffsets(
  parentAngle: number,
  parentWidth: number,
  parentHeight: number,
  count: number,
  maxHalfSpan = Math.PI * 0.44,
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
    maxHalfSpan,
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

/** Compute satellite offsets split across the two flanks perpendicular to a spine angle. */
export function computeFlankSatelliteOffsets(
  spineAngle: number,
  parentWidth: number,
  parentHeight: number,
  count: number,
): SatellitePlacement[] {
  if (count <= 0) return [];
  const leftCount = Math.ceil(count / 2);
  const rightCount = count - leftCount;
  const left = computeSatelliteArcOffsets(
    spineAngle - Math.PI / 2,
    parentWidth,
    parentHeight,
    leftCount,
    Math.PI * 0.28,
  );
  const right = computeSatelliteArcOffsets(
    spineAngle + Math.PI / 2,
    parentWidth,
    parentHeight,
    rightCount,
    Math.PI * 0.28,
  );
  return [...left, ...right];
}

/** Compute tight Architecture viewport bounds covering all visible root, ring, and satellite nodes. */
export function computeArchitectureViewportBounds(
  nodes: Node[],
): ViewportBounds {
  if (nodes.length === 0) {
    return {
      x: -ROOT_NODE_WIDTH / 2,
      y: -ROOT_NODE_HEIGHT / 2,
      width: ROOT_NODE_WIDTH,
      height: ROOT_NODE_HEIGHT,
    };
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const node of nodes) {
    const isSatellite = node.type === "miniSatellite";
    const data = node.data as Partial<CockpitNodeData> | undefined;
    const isRootCard =
      !isSatellite &&
      !data?.isAncestor &&
      (!data?.node?.parentId || Boolean(data?.isFocusedSubtreeRoot));
    const fallbackWidth = isSatellite
      ? MINI_SATELLITE_SIZE
      : isRootCard
        ? ROOT_NODE_WIDTH
        : DEFAULT_NODE_WIDTH;
    const fallbackHeight = isSatellite
      ? MINI_SATELLITE_SIZE
      : isRootCard
        ? ROOT_NODE_HEIGHT
        : DEFAULT_NODE_HEIGHT;
    const width = resolveDimension(
      node.measured?.width ?? node.width,
      fallbackWidth,
    );
    const height = resolveDimension(
      node.measured?.height ?? node.height,
      fallbackHeight,
    );
    minX = Math.min(minX, node.position.x);
    maxX = Math.max(maxX, node.position.x + width);
    minY = Math.min(minY, node.position.y);
    maxY = Math.max(maxY, node.position.y + height);
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}
