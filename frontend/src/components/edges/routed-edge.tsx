/** Custom rounded orthogonal, floating Bezier, and quadratic arc edge component with clean endpoints. */

import { memo } from "react";
import {
  getBezierPath,
  getSmoothStepPath,
  useInternalNode,
} from "@xyflow/react";
import type { Edge, EdgeProps } from "@xyflow/react";
import { resolveRoutedEdgeStyle } from "@/lib/canvas/focus";
import {
  buildQuadraticArcPath,
  buildRoundedOrthogonalPath,
} from "@/lib/layout/edge-path";
import { getFloatingEdgeParams } from "@/lib/layout/floating-edge";
import type { CockpitEdgeData } from "@/types/cockpit";

type CockpitFlowEdge = Edge<CockpitEdgeData, "routed">;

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
  if (edgeStyle === "arc") {
    if (sourceNode && targetNode) {
      const { sx, sy, tx, ty } = getFloatingEdgeParams(sourceNode, targetNode);
      edgePath = buildQuadraticArcPath(sx, sy, tx, ty);
    } else {
      edgePath = buildQuadraticArcPath(sourceX, sourceY, targetX, targetY);
    }
  } else if (edgeStyle === "bezier") {
    if (sourceNode && targetNode) {
      const { sx, sy, tx, ty, sourcePos, targetPos } = getFloatingEdgeParams(
        sourceNode,
        targetNode,
      );
      const [floatingBezier] = getBezierPath({
        sourceX: sx,
        sourceY: sy,
        sourcePosition: sourcePos,
        targetX: tx,
        targetY: ty,
        targetPosition: targetPos,
      });
      edgePath = floatingBezier;
    } else {
      const [fallbackBezier] = getBezierPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
      });
      edgePath = fallbackBezier;
    }
  } else if (
    !sourceMoved &&
    !targetMoved &&
    route &&
    route.points.length >= 2
  ) {
    edgePath = buildRoundedOrthogonalPath(route.points, 10);
  } else {
    const [fallbackPath] = getSmoothStepPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
      borderRadius: 10,
    });
    edgePath = fallbackPath;
  }

  const { stroke, strokeDasharray, strokeWidth, opacity } =
    resolveRoutedEdgeStyle(data);

  if (entranceDelayMs !== undefined && !suppressEntrance) {
    return (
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
      </g>
    );
  }

  return (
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
  );
}

export const RoutedEdge = memo(RoutedEdgeInner);
RoutedEdge.displayName = "RoutedEdge";
