/** Custom rounded orthogonal and floating Bezier edge component with clean endpoints. */

import { memo, useState } from "react";
import {
  getBezierPath,
  getSmoothStepPath,
  useInternalNode,
} from "@xyflow/react";
import type { Edge, EdgeProps } from "@xyflow/react";
import {
  EDGE_SWEEP_CYCLE_MS,
  ENABLE_EDGE_ANIMATIONS,
  GRAPH_STROKE_WIDTH,
} from "@/constants/layout";
import { buildRoundedOrthogonalPath } from "@/lib/layout/edge-path";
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
  const [sweepPhaseDelayMs] = useState(
    () => -Math.round(performance.now() % EDGE_SWEEP_CYCLE_MS),
  );

  const entranceReady = data?.entranceReady ?? true;
  if (!entranceReady) {
    return null;
  }

  const route = data?.route ?? null;
  const isBezier = data?.edgeStyle === "bezier";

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

  const isSelectionFocused = Boolean(data?.selectionHighlighted);
  const isSubtleSelectionFocused =
    Boolean(data?.subtleSelectionHighlighted) && !isSelectionFocused;
  const isHoverFocused = Boolean(data?.highlighted);
  const isSubtleHoverFocused =
    Boolean(data?.subtleHighlighted) && !isHoverFocused;
  const isFocused = isSelectionFocused || isHoverFocused;
  const isSubtleFocused =
    !isFocused && (isSubtleSelectionFocused || isSubtleHoverFocused);
  const isDimmed = Boolean(data?.dimmed && !isFocused && !isSubtleFocused);
  const isHierarchy = data?.edge.kind === "hierarchy";
  const isBidirectional = Boolean(data?.bidirectional);
  const isSatellite = Boolean(data?.isSatellite);
  const ghostState = data?.ghostState ?? null;
  const entranceKey = data?.entranceKey;
  const entranceDelayMs = data?.entranceDelayMs;
  const entranceDurationMs = data?.entranceDurationMs;

  let edgePath: string;
  if (isBezier) {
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
  } else if (!sourceMoved && !targetMoved && route && route.points.length >= 2) {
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

  let stroke =
    isSelectionFocused || isSubtleSelectionFocused
      ? "var(--selection-accent)"
      : isHoverFocused
        ? isHierarchy
          ? "var(--foreground)"
          : "var(--primary)"
        : isHierarchy
          ? "var(--muted-foreground)"
          : "var(--primary)";
  let strokeDasharray: string | undefined =
    isHierarchy || isBidirectional ? undefined : "6 6";
  const strokeWidth = GRAPH_STROKE_WIDTH;
  let opacity = isDimmed
    ? 0.12
    : isSelectionFocused
      ? 1
      : isHoverFocused
        ? isHierarchy
          ? 0.9
          : 1
        : isSubtleSelectionFocused && isSatellite
          ? 0.55
          : isSubtleHoverFocused && isSatellite
            ? 0.65
            : isHierarchy
              ? isSatellite
                ? 0.48
                : 0.42
              : isBidirectional
                ? 0.85
                : 0.82;

  if (ghostState === "proposed") {
    stroke = "#10b981";
    strokeDasharray = undefined;
    opacity = isDimmed ? 0.18 : 1;
  } else if (ghostState === "deleted") {
    stroke = "var(--destructive)";
    strokeDasharray = "4 4";
    opacity = isDimmed ? 0.12 : isSubtleFocused && isSatellite ? 0.65 : 0.55;
  }

  if (ENABLE_EDGE_ANIMATIONS && ghostState === "proposed" && !isDimmed) {
    const sweepGroup = (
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
            strokeDasharray: undefined,
            opacity: isFocused ? 0.42 : 0.28,
            pointerEvents: "none",
            transition: "opacity 150ms ease, stroke 150ms ease",
          }}
        />
        <path
          d={edgePath}
          pathLength={1}
          fill="none"
          strokeLinecap="round"
          pointerEvents="none"
          className={
            isSatellite
              ? "react-flow__edge-path dashkit-edge-sweep-satellite"
              : "react-flow__edge-path dashkit-edge-sweep-root"
          }
          style={{
            stroke,
            strokeWidth,
            strokeDasharray: "0.32 1.32",
            animationDelay: `${sweepPhaseDelayMs}ms`,
            opacity: isFocused ? 1 : 0.95,
            pointerEvents: "none",
            transition: "opacity 150ms ease, stroke 150ms ease",
          }}
        />
      </>
    );

    if (entranceDelayMs !== undefined) {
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
          {sweepGroup}
        </g>
      );
    }

    return <g>{sweepGroup}</g>;
  }

  if (
    ENABLE_EDGE_ANIMATIONS &&
    entranceDelayMs !== undefined &&
    ghostState !== "deleted" &&
    strokeDasharray === undefined
  ) {
    return (
      <g style={{ opacity, transition: "opacity 150ms ease" }}>
        <path
          key={entranceKey}
          id={id}
          d={edgePath}
          pathLength={1}
          fill="none"
          strokeLinecap="round"
          pointerEvents="none"
          className="react-flow__edge-path dashkit-edge-draw"
          style={{
            stroke,
            strokeWidth,
            animationDelay: `${entranceDelayMs}ms`,
            ...(entranceDurationMs !== undefined
              ? { animationDuration: `${entranceDurationMs}ms` }
              : {}),
            transition: "stroke 150ms ease",
          }}
        />
      </g>
    );
  }

  if (entranceDelayMs !== undefined) {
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
