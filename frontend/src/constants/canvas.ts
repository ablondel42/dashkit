import type { FitViewOptions } from "@xyflow/react";

export const DEFAULT_NODE_WIDTH = 280;
export const DEFAULT_NODE_HEIGHT = 136;
export const ROOT_NODE_WIDTH = 352;
export const ROOT_NODE_HEIGHT = 204;
export const ANCESTOR_NODE_WIDTH = 280;
export const ANCESTOR_NODE_HEIGHT = 44;
export const CANVAS_AUTO_FIT_MAX_ZOOM = 1;
export const GRAPH_STROKE_WIDTH = 1;
export const GRAPH_DASH_ARRAY = "5 5";
export const GRAPH_NODE_CORNER_RADIUS = 10;

export const GENERATION_BURST_COALESCE_MS = 350;
export const GENERATION_WAVE_INTERVAL_MS = 650;

export const CANVAS_FIT_VIEW_OPTIONS: FitViewOptions = {
  padding: {
    top: "64px",
    right: "28px",
    bottom: "28px",
    left: "28px",
  },
  maxZoom: CANVAS_AUTO_FIT_MAX_ZOOM,
};
