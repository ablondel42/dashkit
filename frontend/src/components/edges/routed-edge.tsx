/** Custom rounded orthogonal and floating Bezier edge component with clean endpoints. */

import { memo } from "react";
import {
  BaseEdge,
  getBezierPath,
  getSmoothStepPath,
  useInternalNode,
} from "@xyflow/react";
import type { Edge, EdgeProps } from "@xyflow/react";
import { buildRoundedOrthogonalPath, getFloatingEdgeParams } from "@/lib/layout";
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
  let strokeDasharray: string | undefined = isHierarchy ? undefined : "6 6";
  let strokeWidth = isSatellite
    ? isFocused
      ? isSelectionFocused && isHoverFocused
        ? 1.9
        : 1.75
      : isSubtleFocused
        ? 1.35
        : 1.15
    : isHierarchy
      ? isFocused
        ? isSelectionFocused && isHoverFocused
          ? 2.25
          : 2
        : 1.25
      : isFocused
        ? 2.25
        : 1.6;
  let opacity = isDimmed
    ? 0.12
    : isSelectionFocused
      ? isHierarchy
        ? isHoverFocused
          ? 1
          : 0.95
        : 1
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
              : 0.82;

  if (ghostState === "proposed") {
    stroke = "#10b981";
    strokeDasharray = "6 6";
    strokeWidth = isSatellite
      ? isFocused
        ? 1.9
        : isSubtleFocused
          ? 1.55
          : 1.35
      : isFocused
        ? 2.25
        : 1.75;
    opacity = isDimmed ? 0.18 : 0.95;
  } else if (ghostState === "deleted") {
    stroke = "var(--destructive)";
    strokeDasharray = "4 4";
    strokeWidth = isSatellite
      ? isFocused
        ? 1.6
        : isSubtleFocused
          ? 1.3
          : 1.15
      : isFocused
        ? 2
        : 1.5;
    opacity = isDimmed ? 0.12 : isSubtleFocused && isSatellite ? 0.65 : 0.55;
  }

  const isFlowStyle =
    !isSatellite &&
    (!isHierarchy || ghostState === "proposed") &&
    ghostState !== "deleted";

  if (!isFlowStyle) {
    if (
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
              transition: "stroke 150ms ease, stroke-width 150ms ease",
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
          <BaseEdge
            id={id}
            path={edgePath}
            interactionWidth={0}
            style={{
              ...style,
              stroke,
              strokeWidth,
              strokeDasharray,
              opacity,
              pointerEvents: "none",
              transition:
                "opacity 150ms ease, stroke 150ms ease, stroke-width 150ms ease",
            }}
          />
        </g>
      );
    }
    return (
      <BaseEdge
        id={id}
        path={edgePath}
        interactionWidth={0}
        style={{
          ...style,
          stroke,
          strokeWidth,
          strokeDasharray,
          opacity,
          pointerEvents: "none",
          transition:
            "opacity 150ms ease, stroke 150ms ease, stroke-width 150ms ease",
        }}
      />
    );
  }

  if (isBidirectional) {
    return (
      <path
        id={id}
        d={edgePath}
        fill="none"
        strokeLinecap="round"
        pointerEvents="none"
        className={
          isDimmed
            ? "react-flow__edge-path"
            : isFocused
              ? "react-flow__edge-path dashkit-edge-bidirectional-focused"
              : "react-flow__edge-path dashkit-edge-bidirectional-animated"
        }
        style={{
          stroke,
          strokeWidth: isFocused ? 2.4 : 1.75,
          opacity: isDimmed ? 0.14 : isFocused ? 0.95 : 0.85,
          transition:
            "opacity 150ms ease, stroke 150ms ease, stroke-width 150ms ease",
        }}
      />
    );
  }

  return (
    <g
      key={entranceKey}
      className={
        entranceDelayMs !== undefined ? "dashkit-edge-fade-in" : undefined
      }
      style={
        entranceDelayMs !== undefined
          ? {
              animationDelay: `${entranceDelayMs}ms`,
              ...(entranceDurationMs !== undefined
                ? { animationDuration: `${entranceDurationMs}ms` }
                : {}),
            }
          : undefined
      }
    >
      <BaseEdge
        id={id}
        path={edgePath}
        interactionWidth={0}
        style={{
          ...style,
          stroke,
          strokeWidth: isSatellite
            ? isFocused
              ? 1.65
              : 1.1
            : isFocused
              ? 2.25
              : 1.5,
          strokeDasharray: undefined,
          opacity: isDimmed ? 0.1 : isFocused ? 0.28 : 0.18,
          pointerEvents: "none",
          transition:
            "opacity 150ms ease, stroke 150ms ease, stroke-width 150ms ease",
        }}
      />
      <path
        d={edgePath}
        fill="none"
        stroke={stroke}
        strokeWidth={
          isSatellite ? (isFocused ? 1.9 : 1.35) : isFocused ? 2.4 : 1.75
        }
        strokeDasharray="6 6"
        strokeLinecap="round"
        opacity={isDimmed ? 0.18 : isFocused ? 1 : 0.85}
        pointerEvents="none"
        className={
          isDimmed
            ? undefined
            : isFocused
              ? "dashkit-edge-flow-focused"
              : "dashkit-edge-flow-animated"
        }
        style={{
          transition:
            "opacity 150ms ease, stroke 150ms ease, stroke-width 150ms ease",
        }}
      />
    </g>
  );
}

export const RoutedEdge = memo(RoutedEdgeInner);
RoutedEdge.displayName = "RoutedEdge";
