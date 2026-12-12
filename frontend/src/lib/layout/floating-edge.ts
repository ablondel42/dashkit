/** Floating Bezier border intersection geometry for handleless cards and satellites. */

import { Position } from "@xyflow/react";
import type { InternalNode } from "@xyflow/react";
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  MINI_SATELLITE_SIZE,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import { resolveDimension } from "@/lib/layout/geometry";
import type { CockpitNodeData, EdgeRoutePoint } from "@/types/cockpit";
import type { FloatingEdgeParams } from "@/types/layout";

/** Resolve measured or fallback box dimensions for an internal React Flow node. */
function getInternalNodeDimensions(node: InternalNode): {
  width: number;
  height: number;
} {
  if (node.type === "miniSatellite") {
    return {
      width: resolveDimension(
        node.measured?.width ?? node.width,
        MINI_SATELLITE_SIZE,
      ),
      height: resolveDimension(
        node.measured?.height ?? node.height,
        MINI_SATELLITE_SIZE,
      ),
    };
  }
  const data = node.data as Partial<CockpitNodeData> | undefined;
  const isRootCard =
    !data?.node?.parentId || Boolean(data?.isFocusedSubtreeRoot);
  const fallbackWidth = isRootCard ? ROOT_NODE_WIDTH : DEFAULT_NODE_WIDTH;
  const fallbackHeight = isRootCard ? ROOT_NODE_HEIGHT : DEFAULT_NODE_HEIGHT;
  return {
    width: resolveDimension(node.measured?.width ?? node.width, fallbackWidth),
    height: resolveDimension(
      node.measured?.height ?? node.height,
      fallbackHeight,
    ),
  };
}

/** Find where the center-to-center ray leaves a rounded-rectangle border. */
export function getRoundedRectBorderPoint(
  fromCenterX: number,
  fromCenterY: number,
  fromWidth: number,
  fromHeight: number,
  fromRadius: number,
  toCenterX: number,
  toCenterY: number,
): EdgeRoutePoint {
  const halfW = fromWidth / 2;
  const halfH = fromHeight / 2;
  const dx = toCenterX - fromCenterX;
  const dy = toCenterY - fromCenterY;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) {
    return { x: fromCenterX, y: fromCenterY };
  }

  const ux = dx / dist;
  const uy = dy / dist;
  const ax = Math.abs(ux);
  const ay = Math.abs(uy);
  const tRect = Math.min(
    ax > 1e-6 ? halfW / ax : Number.POSITIVE_INFINITY,
    ay > 1e-6 ? halfH / ay : Number.POSITIVE_INFINITY,
  );
  const r = Math.min(Math.max(0, fromRadius), halfW, halfH);

  if (r > 0) {
    const px = ax * tRect;
    const py = ay * tRect;
    const cx = halfW - r;
    const cy = halfH - r;

    if (px > cx && py > cy) {
      const b = ax * cx + ay * cy;
      const c = cx * cx + cy * cy - r * r;
      const tCorner = b + Math.sqrt(Math.max(0, b * b - c));
      return {
        x: fromCenterX + ux * tCorner,
        y: fromCenterY + uy * tCorner,
      };
    }
  }

  return {
    x: fromCenterX + ux * tRect,
    y: fromCenterY + uy * tRect,
  };
}

/** Find where the center-to-center ray leaves a rectangular or rounded-square node border. */
function getNodeBorderIntersection(
  fromNode: InternalNode,
  toNode: InternalNode,
): EdgeRoutePoint {
  const { width: fromW, height: fromH } = getInternalNodeDimensions(fromNode);
  const { width: toW, height: toH } = getInternalNodeDimensions(toNode);
  const fromPos = fromNode.internals.positionAbsolute;
  const toPos = toNode.internals.positionAbsolute;

  return getRoundedRectBorderPoint(
    fromPos.x + fromW / 2,
    fromPos.y + fromH / 2,
    fromW,
    fromH,
    fromNode.type === "miniSatellite" ? 10 : 0,
    toPos.x + toW / 2,
    toPos.y + toH / 2,
  );
}

/** Determine the nearest cardinal border side for a given intersection point. */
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

/** Compute dynamic border intersection endpoints and nearest sides for a floating Bezier edge. */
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
