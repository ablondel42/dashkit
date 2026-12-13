import { Position } from "@xyflow/react";
import type { InternalNode } from "@xyflow/react";
import {
  ANCESTOR_NODE_HEIGHT,
  ANCESTOR_NODE_WIDTH,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  GRAPH_NODE_CORNER_RADIUS,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import { resolveDimension } from "@/lib/layout/geometry";
import type { CockpitNodeData, EdgeRoutePoint } from "@/types/cockpit";
import type { FloatingEdgeParams } from "@/types/layout";

function getInternalNodeDimensions(node: InternalNode): {
  width: number;
  height: number;
} {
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
  return {
    width: resolveDimension(node.measured?.width ?? node.width, fallbackWidth),
    height: resolveDimension(
      node.measured?.height ?? node.height,
      fallbackHeight,
    ),
  };
}

export function getOffsetRoundedRectBorderPoint(
  centerX: number,
  centerY: number,
  width: number,
  height: number,
  radius: number,
  offsetX: number,
  offsetY: number,
  dirX: number,
  dirY: number,
): EdgeRoutePoint {
  const halfW = width / 2;
  const halfH = height / 2;
  const dist = Math.hypot(dirX, dirY);
  if (dist < 1e-6) {
    return { x: centerX, y: centerY };
  }

  const vx = dirX / dist;
  const vy = dirY / dist;
  const maxOx = Math.max(0, halfW - 1);
  const maxOy = Math.max(0, halfH - 1);
  const ox = Math.max(-maxOx, Math.min(maxOx, offsetX));
  const oy = Math.max(-maxOy, Math.min(maxOy, offsetY));

  const tx =
    vx > 1e-6
      ? (halfW - ox) / vx
      : vx < -1e-6
        ? (-halfW - ox) / vx
        : Number.POSITIVE_INFINITY;
  const ty =
    vy > 1e-6
      ? (halfH - oy) / vy
      : vy < -1e-6
        ? (-halfH - oy) / vy
        : Number.POSITIVE_INFINITY;
  const tRect = Math.max(0, Math.min(tx, ty));
  const r = Math.min(Math.max(0, radius), halfW, halfH);

  if (r > 0) {
    const px = ox + vx * tRect;
    const py = oy + vy * tRect;
    if (Math.abs(px) > halfW - r && Math.abs(py) > halfH - r) {
      const cx = Math.sign(px) * (halfW - r);
      const cy = Math.sign(py) * (halfH - r);
      const fx = ox - cx;
      const fy = oy - cy;
      const b = fx * vx + fy * vy;
      const c = fx * fx + fy * fy - r * r;
      const tCorner = Math.max(0, -b + Math.sqrt(Math.max(0, b * b - c)));
      return {
        x: centerX + ox + vx * tCorner,
        y: centerY + oy + vy * tCorner,
      };
    }
  }

  return {
    x: centerX + ox + vx * tRect,
    y: centerY + oy + vy * tRect,
  };
}

export function getRoundedRectBorderPoint(
  fromCenterX: number,
  fromCenterY: number,
  fromWidth: number,
  fromHeight: number,
  fromRadius: number,
  toCenterX: number,
  toCenterY: number,
): EdgeRoutePoint {
  return getOffsetRoundedRectBorderPoint(
    fromCenterX,
    fromCenterY,
    fromWidth,
    fromHeight,
    fromRadius,
    0,
    0,
    toCenterX - fromCenterX,
    toCenterY - fromCenterY,
  );
}

export interface StraightBox {
  cx: number;
  cy: number;
  width: number;
  height: number;
  cornerRadius: number;
}

export function computeParallelStraightEndpoints(params: {
  srcBox: StraightBox;
  dstBox: StraightBox;
  sourceId: string;
  targetId: string;
  parallelIndex?: number;
  parallelCount?: number;
}): {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  ux: number;
  uy: number;
} {
  const {
    srcBox,
    dstBox,
    sourceId,
    targetId,
    parallelIndex = 0,
    parallelCount = 1,
  } = params;
  const dx = dstBox.cx - srcBox.cx;
  const dy = dstBox.cy - srcBox.cy;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) {
    return {
      sx: srcBox.cx,
      sy: srcBox.cy,
      tx: dstBox.cx,
      ty: dstBox.cy,
      ux: 1,
      uy: 0,
    };
  }

  const ux = dx / dist;
  const uy = dy / dist;
  const count = Math.max(1, parallelCount);
  let offset = 0;

  if (count > 1) {
    const canonicalSign = sourceId < targetId ? 1 : -1;
    const spacing = count === 2 ? 22 : 16;
    const rawOffset = (parallelIndex - (count - 1) / 2) * spacing;
    const maxOffset = Math.max(
      0,
      Math.min(srcBox.width, srcBox.height, dstBox.width, dstBox.height) / 2 -
        Math.max(srcBox.cornerRadius, dstBox.cornerRadius) -
        10,
    );
    offset = Math.max(-maxOffset, Math.min(maxOffset, rawOffset)) * canonicalSign;
  }

  const nx = -uy;
  const ny = ux;
  const ox = nx * offset;
  const oy = ny * offset;

  const sPt = getOffsetRoundedRectBorderPoint(
    srcBox.cx,
    srcBox.cy,
    srcBox.width,
    srcBox.height,
    srcBox.cornerRadius,
    ox,
    oy,
    ux,
    uy,
  );
  const tPt = getOffsetRoundedRectBorderPoint(
    dstBox.cx,
    dstBox.cy,
    dstBox.width,
    dstBox.height,
    dstBox.cornerRadius,
    ox,
    oy,
    -ux,
    -uy,
  );

  return {
    sx: sPt.x,
    sy: sPt.y,
    tx: tPt.x,
    ty: tPt.y,
    ux,
    uy,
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

export function computeParallelStraightLabelPoint(params: {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  sourceId: string;
  targetId: string;
  parallelIndex?: number;
  parallelCount?: number;
}): EdgeRoutePoint {
  const {
    sx,
    sy,
    tx,
    ty,
    sourceId,
    targetId,
    parallelIndex = 0,
    parallelCount = 1,
  } = params;
  const dx = tx - sx;
  const dy = ty - sy;
  const len = Math.hypot(dx, dy);
  if (parallelCount <= 1 || len < 1e-6) {
    return { x: (sx + tx) / 2, y: (sy + ty) / 2 };
  }

  const isForward = sourceId < targetId;
  const ux = dx / len;
  const uy = dy / len;
  const ucx = isForward ? ux : -ux;
  const ucy = isForward ? uy : -uy;
  const ncx = -ucy;
  const ncy = ucx;

  const slot = parallelIndex - (parallelCount - 1) / 2;
  const staggerSign = ucy * ncy >= 0 ? 1 : -1;
  const maxStagger = parallelCount === 2 ? 0.22 : 0.28;
  const step = (2 * maxStagger) / (parallelCount - 1);
  const tCanonical = 0.5 + slot * step * staggerSign;
  const rawT = isForward ? tCanonical : 1 - tCanonical;
  const padT = Math.min(0.32, 26 / len);
  const t = Math.max(padT, Math.min(1 - padT, rawT));
  const outward = (slot === 0 ? 0 : Math.sign(slot)) * 7 * Math.abs(ncy);

  return {
    x: sx + dx * t + ncx * outward,
    y: sy + dy * t + ncy * outward,
  };
}

export function getParallelFloatingEdgeParams(
  source: InternalNode,
  target: InternalNode,
  parallelIndex = 0,
  parallelCount = 1,
): FloatingEdgeParams {
  const { width: srcW, height: srcH } = getInternalNodeDimensions(source);
  const { width: dstW, height: dstH } = getInternalNodeDimensions(target);
  const srcPos = source.internals.positionAbsolute;
  const dstPos = target.internals.positionAbsolute;

  const { sx, sy, tx, ty } = computeParallelStraightEndpoints({
    srcBox: {
      cx: srcPos.x + srcW / 2,
      cy: srcPos.y + srcH / 2,
      width: srcW,
      height: srcH,
      cornerRadius: GRAPH_NODE_CORNER_RADIUS,
    },
    dstBox: {
      cx: dstPos.x + dstW / 2,
      cy: dstPos.y + dstH / 2,
      width: dstW,
      height: dstH,
      cornerRadius: GRAPH_NODE_CORNER_RADIUS,
    },
    sourceId: source.id,
    targetId: target.id,
    parallelIndex,
    parallelCount,
  });

  return {
    sx,
    sy,
    tx,
    ty,
    sourcePos: getClosestBorderPosition(source, { x: sx, y: sy }),
    targetPos: getClosestBorderPosition(target, { x: tx, y: ty }),
  };
}

export function getFloatingEdgeParams(
  source: InternalNode,
  target: InternalNode,
): FloatingEdgeParams {
  return getParallelFloatingEdgeParams(source, target, 0, 1);
}
