import type { EdgeRoutePoint } from "@/types/cockpit";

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

export function buildArrowheadPath(
  tipX: number,
  tipY: number,
  ux: number,
  uy: number,
  length = 6.5,
  halfWidth = 3.2,
): string {
  const bx = tipX - ux * length;
  const by = tipY - uy * length;
  const w1x = bx - uy * halfWidth;
  const w1y = by + ux * halfWidth;
  const w2x = bx + uy * halfWidth;
  const w2y = by - ux * halfWidth;
  return `M ${tipX} ${tipY} L ${w1x} ${w1y} L ${w2x} ${w2y} Z`;
}

export function getPolylineEndTangent(
  points: EdgeRoutePoint[],
): { tip: EdgeRoutePoint; ux: number; uy: number } | null {
  if (points.length < 2) return null;
  const tip = points[points.length - 1];
  for (let i = points.length - 2; i >= 0; i -= 1) {
    const prev = points[i];
    const dx = tip.x - prev.x;
    const dy = tip.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len > 0.5) {
      return { tip, ux: dx / len, uy: dy / len };
    }
  }
  return null;
}

export function getPolylineStartTangent(
  points: EdgeRoutePoint[],
): { tip: EdgeRoutePoint; ux: number; uy: number } | null {
  if (points.length < 2) return null;
  const tip = points[0];
  for (let i = 1; i < points.length; i += 1) {
    const next = points[i];
    const dx = tip.x - next.x;
    const dy = tip.y - next.y;
    const len = Math.hypot(dx, dy);
    if (len > 0.5) {
      return { tip, ux: dx / len, uy: dy / len };
    }
  }
  return null;
}

export function shortenPolylineEnd(
  points: EdgeRoutePoint[],
  pullBack: number,
): EdgeRoutePoint[] {
  if (points.length < 2 || pullBack <= 0) {
    return points;
  }
  const copy = points.map((pt) => ({ x: pt.x, y: pt.y }));
  let remaining = pullBack;
  while (copy.length >= 2 && remaining > 0) {
    const end = copy[copy.length - 1];
    const prev = copy[copy.length - 2];
    const dx = end.x - prev.x;
    const dy = end.y - prev.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen <= 0.5) {
      copy.pop();
      continue;
    }
    if (segLen > remaining + 0.5) {
      copy[copy.length - 1] = {
        x: end.x - (dx / segLen) * remaining,
        y: end.y - (dy / segLen) * remaining,
      };
      break;
    }
    remaining -= segLen;
    copy.pop();
  }
  if (copy.length < 2) {
    return points;
  }
  return copy;
}

export function shortenPolylineStart(
  points: EdgeRoutePoint[],
  pullBack: number,
): EdgeRoutePoint[] {
  return shortenPolylineEnd([...points].reverse(), pullBack).reverse();
}

export function getPolylineMidpoint(
  points: EdgeRoutePoint[],
): EdgeRoutePoint | null {
  if (points.length === 0) return null;
  if (points.length === 1) return points[0];
  let totalLen = 0;
  for (let i = 1; i < points.length; i += 1) {
    totalLen += Math.hypot(
      points[i].x - points[i - 1].x,
      points[i].y - points[i - 1].y,
    );
  }
  if (totalLen <= 0.5) return points[0];
  let target = totalLen / 2;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (target <= segLen && segLen > 0) {
      const t = target / segLen;
      return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
      };
    }
    target -= segLen;
  }
  return points[points.length - 1];
}
