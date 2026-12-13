import { memo } from "react";
import {
  EdgeLabelRenderer,
  Position,
  getSmoothStepPath,
  useInternalNode,
} from "@xyflow/react";
import type { Edge, EdgeProps } from "@xyflow/react";
import { resolveRoutedEdgeStyle } from "@/lib/canvas/focus";
import {
  buildArrowheadPath,
  buildRoundedOrthogonalPath,
  getPolylineEndTangent,
  getPolylineMidpoint,
  getPolylineStartTangent,
  shortenPolylineEnd,
  shortenPolylineStart,
} from "@/lib/layout/edge-path";
import {
  computeParallelStraightLabelPoint,
  getParallelFloatingEdgeParams,
} from "@/lib/layout/floating-edge";
import { cn } from "@/lib/utils";
import type { CockpitEdgeData, EdgeRoutePoint } from "@/types/cockpit";

type CockpitFlowEdge = Edge<CockpitEdgeData, "routed">;

function combineArrowPaths(
  endArrow: string | null,
  startArrow: string | null,
): string | null {
  if (endArrow && startArrow) return `${endArrow} ${startArrow}`;
  return endArrow ?? startArrow;
}

function getTargetPositionTangent(
  position: Position,
): { ux: number; uy: number } {
  if (position === Position.Top) return { ux: 0, uy: 1 };
  if (position === Position.Bottom) return { ux: 0, uy: -1 };
  if (position === Position.Left) return { ux: 1, uy: 0 };
  return { ux: -1, uy: 0 };
}

function RoutedEdgeInner({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  data,
}: EdgeProps<CockpitFlowEdge>) {
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);

  const entranceReady = data?.entranceReady ?? true;
  if (!entranceReady) {
    return null;
  }

  const route = data?.route ?? null;
  const edgeStyle = data?.edgeStyle ?? "orthogonal";
  const showArrowhead = Boolean(data?.showArrowhead);
  const isBidirectional = Boolean(data?.bidirectional);
  const edgeLabelText = data?.edge.label?.trim() ?? "";
  const showLabel = Boolean(data?.showLabel) && edgeLabelText.length > 0;
  const parallelIndex = data?.parallelIndex ?? 0;
  const parallelCount = data?.parallelCount ?? 1;

  const sourceMoved =
    route && sourceNode
      ? Math.hypot(
          sourceNode.internals.positionAbsolute.x - route.sourceOrigin.x,
          sourceNode.internals.positionAbsolute.y - route.sourceOrigin.y,
        ) > 1
      : false;

  const targetMoved =
    route && targetNode
      ? Math.hypot(
          targetNode.internals.positionAbsolute.x - route.targetOrigin.x,
          targetNode.internals.positionAbsolute.y - route.targetOrigin.y,
        ) > 1
      : false;

  const entranceKey = data?.entranceKey;
  const suppressEntrance = Boolean(data?.suppressEntrance);
  const entranceDelayMs = data?.entranceDelayMs;
  const entranceDurationMs = data?.entranceDurationMs;

  let edgePath: string;
  let arrowheadPath: string | null = null;
  let labelPoint: EdgeRoutePoint | null = null;

  if (edgeStyle === "straight") {
    const pts =
      sourceNode && targetNode
        ? getParallelFloatingEdgeParams(
            sourceNode,
            targetNode,
            parallelIndex,
            parallelCount,
          )
        : { sx: sourceX, sy: sourceY, tx: targetX, ty: targetY };
    const dx = pts.tx - pts.sx;
    const dy = pts.ty - pts.sy;
    const len = Math.hypot(dx, dy);
    if (showArrowhead && len > (isBidirectional ? 18 : 10)) {
      const ux = dx / len;
      const uy = dy / len;
      const endTipX = pts.tx - ux * 1.5;
      const endTipY = pts.ty - uy * 1.5;
      const shaftEndX = pts.tx - ux * 7.5;
      const shaftEndY = pts.ty - uy * 7.5;
      const shaftStartX = isBidirectional ? pts.sx + ux * 7.5 : pts.sx;
      const shaftStartY = isBidirectional ? pts.sy + uy * 7.5 : pts.sy;
      const endArrow = buildArrowheadPath(endTipX, endTipY, ux, uy);
      const startArrow = isBidirectional
        ? buildArrowheadPath(pts.sx + ux * 1.5, pts.sy + uy * 1.5, -ux, -uy)
        : null;
      edgePath = `M ${shaftStartX} ${shaftStartY} L ${shaftEndX} ${shaftEndY}`;
      arrowheadPath = combineArrowPaths(endArrow, startArrow);
    } else {
      edgePath = `M ${pts.sx} ${pts.sy} L ${pts.tx} ${pts.ty}`;
    }
    if (showLabel) {
      labelPoint = computeParallelStraightLabelPoint({
        sx: pts.sx,
        sy: pts.sy,
        tx: pts.tx,
        ty: pts.ty,
        sourceId: source,
        targetId: target,
        parallelIndex,
        parallelCount,
      });
    }
  } else if (
    !sourceMoved &&
    !targetMoved &&
    route &&
    route.points.length >= 2
  ) {
    if (showArrowhead) {
      const endTangent = getPolylineEndTangent(route.points);
      const startTangent = isBidirectional
        ? getPolylineStartTangent(route.points)
        : null;
      let trimmed = endTangent
        ? shortenPolylineEnd(route.points, 7.5)
        : route.points;
      if (startTangent) {
        trimmed = shortenPolylineStart(trimmed, 7.5);
      }
      const endArrow = endTangent
        ? buildArrowheadPath(
            endTangent.tip.x - endTangent.ux * 1.5,
            endTangent.tip.y - endTangent.uy * 1.5,
            endTangent.ux,
            endTangent.uy,
          )
        : null;
      const startArrow = startTangent
        ? buildArrowheadPath(
            startTangent.tip.x - startTangent.ux * 1.5,
            startTangent.tip.y - startTangent.uy * 1.5,
            startTangent.ux,
            startTangent.uy,
          )
        : null;
      arrowheadPath = combineArrowPaths(endArrow, startArrow);
      edgePath = buildRoundedOrthogonalPath(trimmed, 10);
    } else {
      edgePath = buildRoundedOrthogonalPath(route.points, 10);
    }
    if (showLabel) {
      labelPoint = getPolylineMidpoint(route.points);
    }
  } else {
    const [fallbackPath, labelX, labelY] = getSmoothStepPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
      borderRadius: 10,
    });
    edgePath = fallbackPath;
    if (showArrowhead) {
      const endTangent = getTargetPositionTangent(targetPosition);
      const endArrow = buildArrowheadPath(
        targetX - endTangent.ux * 1.5,
        targetY - endTangent.uy * 1.5,
        endTangent.ux,
        endTangent.uy,
      );
      const startArrow = isBidirectional
        ? (() => {
            const startTangent = getTargetPositionTangent(sourcePosition);
            return buildArrowheadPath(
              sourceX - startTangent.ux * 1.5,
              sourceY - startTangent.uy * 1.5,
              startTangent.ux,
              startTangent.uy,
            );
          })()
        : null;
      arrowheadPath = combineArrowPaths(endArrow, startArrow);
    }
    if (showLabel) {
      labelPoint = { x: labelX, y: labelY };
    }
  }

  const { stroke, strokeDasharray, strokeWidth, opacity } =
    resolveRoutedEdgeStyle(data);
  const isEdgeHighlighted = Boolean(
    data?.highlighted || data?.selectionHighlighted,
  );
  const ghostState = data?.ghostState ?? null;

  const paths = (
    <>
      <path
        id={id}
        d={edgePath}
        fill="none"
        strokeLinecap="round"
        pointerEvents="none"
        className="react-flow__edge-path"
        style={{
          ...style,
          stroke,
          strokeWidth,
          strokeDasharray,
          opacity,
          pointerEvents: "none",
          transition: "opacity 150ms ease, stroke 150ms ease",
        }}
      />
      {arrowheadPath && (
        <path
          d={arrowheadPath}
          stroke="none"
          pointerEvents="none"
          style={{
            fill: stroke,
            opacity,
            pointerEvents: "none",
            transition: "opacity 150ms ease, fill 150ms ease",
          }}
        />
      )}
    </>
  );

  const labelEl =
    showLabel && labelPoint ? (
      <EdgeLabelRenderer>
        <div
          className="nodrag nopan pointer-events-none z-5 select-none"
          style={{
            position: "absolute",
            transform: `translate(-50%, -50%) translate(${labelPoint.x}px, ${labelPoint.y}px)`,
          }}
        >
          <span
            className={cn(
              "block truncate rounded border border-border/70 bg-background/90 px-1.5 py-0.5 text-[10px] leading-tight text-muted-foreground shadow-2xs transition-colors",
              isBidirectional ? "max-w-[240px]" : "max-w-[160px]",
              isEdgeHighlighted &&
                !ghostState &&
                "border-foreground/30 text-foreground",
              ghostState === "proposed" &&
                "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
              ghostState === "deleted" &&
                "border-destructive/40 bg-destructive/10 text-destructive line-through opacity-70",
            )}
          >
            {edgeLabelText}
          </span>
        </div>
      </EdgeLabelRenderer>
    ) : null;

  if (entranceDelayMs !== undefined && !suppressEntrance) {
    return (
      <>
        <g
          key={entranceKey}
          className="dashkit-edge-fade-in"
          style={{
            animationDelay: `${entranceDelayMs}ms`,
            ...(entranceDurationMs !== undefined
              ? { animationDuration: `${entranceDurationMs}ms` }
              : {}),
          }}
        >
          {paths}
        </g>
        {labelEl}
      </>
    );
  }

  return (
    <>
      <g>{paths}</g>
      {labelEl}
    </>
  );
}

export const RoutedEdge = memo(RoutedEdgeInner);
RoutedEdge.displayName = "RoutedEdge";
