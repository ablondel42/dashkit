/** SVG path builders for rounded orthogonal polylines and subtle quadratic arcs. */

import type { EdgeRoutePoint } from "@/types/cockpit";

/** Build an SVG path with rounded quadratic corners along orthogonal route points. */
export function buildRoundedOrthogonalPath(
  points: EdgeRoutePoint[],
  radius = 10,
): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  const parts: string[] = [`M ${points[0].x} ${points[0].y}`];

  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const len1 = Math.hypot(v1x, v1y);

    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len2 = Math.hypot(v2x, v2y);

    const clampedRadius = Math.min(radius, len1 / 2, len2 / 2);
    if (clampedRadius <= 0.5 || len1 < 0.5 || len2 < 0.5) {
      parts.push(`L ${curr.x} ${curr.y}`);
      continue;
    }

    const p1x = curr.x - (v1x / len1) * clampedRadius;
    const p1y = curr.y - (v1y / len1) * clampedRadius;
    const p2x = curr.x + (v2x / len2) * clampedRadius;
    const p2y = curr.y + (v2y / len2) * clampedRadius;

    parts.push(`L ${p1x} ${p1y} Q ${curr.x} ${curr.y} ${p2x} ${p2y}`);
  }

  const last = points[points.length - 1];
  parts.push(`L ${last.x} ${last.y}`);
  return parts.join(" ");
}

/** Build a symmetric quadratic Bezier arc between two endpoints with zero axis inflection. */
export function buildQuadraticArcPath(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  curvature = 0.24,
  maxOffset = 48,
): string {
  const dx = tx - sx;
  const dy = ty - sy;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) {
    return `M ${sx} ${sy} L ${tx} ${ty}`;
  }

  const sin2Theta = (2 * dx * dy) / (dist * dist);
  const rawOffset = dist * curvature * sin2Theta;
  const offset =
    Math.sign(rawOffset) * Math.min(Math.abs(rawOffset), maxOffset);
  if (Math.abs(offset) < 0.25) {
    return `M ${sx} ${sy} L ${tx} ${ty}`;
  }

  const mx = (sx + tx) / 2;
  const my = (sy + ty) / 2;
  const cx = mx + (-dy / dist) * offset;
  const cy = my + (dx / dist) * offset;
  return `M ${sx} ${sy} Q ${cx} ${cy} ${tx} ${ty}`;
}
