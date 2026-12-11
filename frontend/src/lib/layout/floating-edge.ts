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
    data?.node?.kind === "system" || Boolean(data?.isFocusedSubtreeRoot);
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

/** Find where the center-to-center ray leaves a rectangular or circular node border. */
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

  const scaleX =
    Math.abs(dx) > 1e-6 ? halfW / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const scaleY =
    Math.abs(dy) > 1e-6 ? halfH / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const t = Math.min(scaleX, scaleY);

  return {
    x: x1 + dx * t,
    y: y1 + dy * t,
  };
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
