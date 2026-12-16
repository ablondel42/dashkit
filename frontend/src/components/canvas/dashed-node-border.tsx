import type { Ref } from "react";
import {
  GRAPH_DASH_ARRAY,
  GRAPH_NODE_CORNER_RADIUS,
  GRAPH_STROKE_WIDTH,
} from "@/constants/canvas";
import { getDashedNodeBorderClassName } from "@/lib/canvas/focus";

interface DashedNodeBorderProps {
  strokeClassName: string | null;
  ref?: Ref<SVGSVGElement>;
}

const STROKE_RADIUS = GRAPH_NODE_CORNER_RADIUS - GRAPH_STROKE_WIDTH / 2;

export function DashedNodeBorder({
  strokeClassName,
  ref,
}: DashedNodeBorderProps) {
  return (
    <svg
      ref={ref}
      aria-hidden="true"
      className={getDashedNodeBorderClassName(strokeClassName)}
      style={strokeClassName ? undefined : { display: "none" }}
    >
      <rect
        x={0}
        y={0}
        width="100%"
        height="100%"
        rx={STROKE_RADIUS}
        ry={STROKE_RADIUS}
        fill="none"
        strokeWidth={GRAPH_STROKE_WIDTH}
        strokeDasharray={GRAPH_DASH_ARRAY}
        strokeLinecap="round"
      />
    </svg>
  );
}
