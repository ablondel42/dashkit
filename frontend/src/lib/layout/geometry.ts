import type { Node } from "@xyflow/react";
import {
  ANCESTOR_NODE_HEIGHT,
  ANCESTOR_NODE_WIDTH,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import type { CockpitNodeData } from "@/types/cockpit";
import type { LocalBounds, ViewportBounds } from "@/types/layout";

export function resolveDimension(
  value: number | undefined,
  fallback: number,
): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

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

export function computeRadialRingAngles(count: number): number[] {
  if (count <= 0) return [];
  if (count === 2) return [Math.PI, 0];
  return Array.from(
    { length: count },
    (_, index) => -Math.PI / 2 + (2 * Math.PI * index) / count,
  );
}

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
    const data = node.data as Partial<CockpitNodeData> | undefined;
    const isAncestor = Boolean(data?.isAncestor);
    const isRootCard =
      !isAncestor &&
      (!data?.node?.parentId || Boolean(data?.isFocusedSubtreeRoot));
    const fallbackWidth = isAncestor
      ? ANCESTOR_NODE_WIDTH
      : isRootCard
        ? ROOT_NODE_WIDTH
        : DEFAULT_NODE_WIDTH;
    const fallbackHeight = isAncestor
      ? ANCESTOR_NODE_HEIGHT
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
