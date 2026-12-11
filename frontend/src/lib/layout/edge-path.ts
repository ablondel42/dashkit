/** SVG path builder for rounded orthogonal edge polylines. */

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
