/** Shared layout geometry, zoom, stroke, and entrance timing constants. */

import type { FitViewOptions } from "@xyflow/react";

export const DEFAULT_NODE_WIDTH = 280;
export const DEFAULT_NODE_HEIGHT = 136;
export const ROOT_NODE_WIDTH = 352;
export const ROOT_NODE_HEIGHT = 204;
export const ARCH_AUTO_FIT_MAX_ZOOM = 1;
export const MINI_SATELLITE_SIZE = 32;
export const MAX_VISIBLE_SATELLITES = 8;
export const GRAPH_STROKE_WIDTH = 1;
export const EDGE_SWEEP_CYCLE_MS = 4800;
export const ENABLE_EDGE_ANIMATIONS: boolean = false;

export const GENERATION_BURST_COALESCE_MS = 350;
export const GENERATION_WAVE_INTERVAL_MS = 650;

export const CANVAS_FIT_VIEW_OPTIONS: FitViewOptions = {
  padding: {
    top: "64px",
    right: "28px",
    bottom: "28px",
    left: "28px",
  },
  maxZoom: ARCH_AUTO_FIT_MAX_ZOOM,
};
