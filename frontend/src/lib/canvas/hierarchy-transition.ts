import {
  ANCESTOR_NODE_HEIGHT,
  ANCESTOR_NODE_WIDTH,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  GRAPH_NODE_CORNER_RADIUS,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/canvas";
import { resolveCanvasEdgeStyle } from "@/lib/canvas/focus";
import type { EdgeVisualStyle } from "@/lib/canvas/focus";
import {
  buildArrowheadPath,
  buildRoundedOrthogonalPath,
  getPolylineEndTangent,
  getPolylineStartTangent,
  shortenPolylineEnd,
  shortenPolylineStart,
} from "@/lib/canvas/edge-path";
import { computeParallelStraightEndpoints } from "@/lib/canvas/floating-edge";
import type {
  CanvasEdge,
  CanvasNode,
} from "@/types/canvas";
import type { EdgeRoutePoint } from "@/types/canvas";
import type { HierarchyBreadcrumb } from "@/types/canvas";

const BASE_TRANSITION_DURATION_MS = 850;
const ARCH_TRANSITION_TIME_SCALE = 1.5;
export const HIERARCHY_TRANSITION_DURATION_MS = Math.round(
  BASE_TRANSITION_DURATION_MS * ARCH_TRANSITION_TIME_SCALE,
);

export interface ViewportTransform {
  x: number;
  y: number;
  zoom: number;
}

export type HierarchyTransitionMode = "drill-in" | "drill-out" | "sibling-jump";

export type HierarchyTransitionNodeKind = "card-to-card" | "leaving" | "entering";

export interface NodeBox {
  cx: number;
  cy: number;
  width: number;
  height: number;
  cornerRadius: number;
}

export interface HierarchyTransitionNodeItem {
  key: string;
  kind: HierarchyTransitionNodeKind;
  semanticId: string;
  fromNode: CanvasNode | null;
  toNode: CanvasNode | null;
  fromBox: NodeBox;
  toBox: NodeBox;
  enterSlideOffset: { dx: number; dy: number };
  staggerMs: number;
  zIndex: number;
}

export interface HierarchyTransitionEdgeItem {
  key: string;
  edgeId: string;
  kind: "morph" | "leaving" | "entering";
  sourceNodeKey: string;
  targetNodeKey: string;
  sourceId: string;
  targetId: string;
  fromStyle: EdgeVisualStyle | null;
  toStyle: EdgeVisualStyle | null;
  fromEdgeStyle: "orthogonal" | "straight";
  toEdgeStyle: "orthogonal" | "straight";
  fromRoutePoints: EdgeRoutePoint[] | null;
  toRoutePoints: EdgeRoutePoint[] | null;
  fromParallelIndex: number;
  fromParallelCount: number;
  toParallelIndex: number;
  toParallelCount: number;
  fromShowArrowhead: boolean;
  toShowArrowhead: boolean;
  fromBidirectional: boolean;
  toBidirectional: boolean;
  staggerMs: number;
}

export interface HierarchyTransitionPlan {
  id: number;
  mode: HierarchyTransitionMode;
  durationMs: number;
  fromScopeKey: string;
  toScopeKey: string;
  canvasWidth: number;
  canvasHeight: number;
  fromViewport: ViewportTransform;
  toViewport: ViewportTransform;
  nodes: HierarchyTransitionNodeItem[];
  edges: HierarchyTransitionEdgeItem[];
  toNodes: CanvasNode[];
  settledNodeIds: Set<string>;
  settledEdgeIds: Set<string>;
}

export interface HierarchyTransitionNodeFrame {
  key: string;
  cx: number;
  cy: number;
  x: number;
  y: number;
  width: number;
  height: number;
  cornerRadius: number;
  opacity: number;
  fromContentOpacity: number;
  toContentOpacity: number;
  borderPhase: "from" | "to";
  zIndex: number;
}

export interface HierarchyTransitionEdgeFrame {
  key: string;
  d: string;
  arrowD: string | null;
  opacity: number;
  stroke: string;
  strokeWidth: number;
  strokeDasharray: string | undefined;
}

export interface HierarchyTransitionFrame {
  elapsedMs: number;
  viewport: ViewportTransform;
  nodes: HierarchyTransitionNodeFrame[];
  edges: HierarchyTransitionEdgeFrame[];
  done: boolean;
}

function createCubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): (t: number) => number {
  const sampleCurveX = (t: number): number =>
    ((3 * x1 - 3 * x2 + 1) * t + (3 * x2 - 6 * x1)) * t * t + 3 * x1 * t;
  const sampleCurveY = (t: number): number =>
    ((3 * y1 - 3 * y2 + 1) * t + (3 * y2 - 6 * y1)) * t * t + 3 * y1 * t;
  const sampleDerivX = (t: number): number =>
    (3 * (3 * x1 - 3 * x2 + 1) * t + 2 * (3 * x2 - 6 * x1)) * t + 3 * x1;

  return (t: number): number => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let u = t;
    for (let i = 0; i < 6; i += 1) {
      const err = sampleCurveX(u) - t;
      if (Math.abs(err) < 1e-5) break;
      const d = sampleDerivX(u);
      if (Math.abs(d) < 1e-6) break;
      u -= err / d;
    }
    return Math.min(1, Math.max(0, sampleCurveY(Math.min(1, Math.max(0, u)))));
  };
}

const easeMotion = createCubicBezier(0.4, 0, 0.2, 1);
const easeFade = createCubicBezier(0.45, 0, 0.55, 1);

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function windowProgress(
  elapsedMs: number,
  startMs: number,
  endMs: number,
): number {
  if (endMs <= startMs) return elapsedMs >= endMs ? 1 : 0;
  return clamp01((elapsedMs - startMs) / (endMs - startMs));
}

function resolveCanvasNodeBox(node: CanvasNode): NodeBox {
  const isAncestor = Boolean(node.data.isAncestor);
  const isRootCard =
    (!isAncestor && !node.data.node.parentId) ||
    Boolean(node.data.isFocusedSubtreeRoot);
  const w =
    node.measured?.width ??
    node.width ??
    (isAncestor
      ? ANCESTOR_NODE_WIDTH
      : isRootCard
        ? ROOT_NODE_WIDTH
        : DEFAULT_NODE_WIDTH);
  const h =
    node.measured?.height ??
    node.height ??
    (isAncestor
      ? ANCESTOR_NODE_HEIGHT
      : isRootCard
        ? ROOT_NODE_HEIGHT
        : DEFAULT_NODE_HEIGHT);
  return {
    cx: node.position.x + w / 2,
    cy: node.position.y + h / 2,
    width: w,
    height: h,
    cornerRadius: GRAPH_NODE_CORNER_RADIUS,
  };
}

function resolveFocusCardId(nodes: CanvasNode[]): string | null {
  for (const node of nodes) {
    if (
      node.data.isConnectionsFocusCenter ||
      node.data.isFocusedSubtreeRoot ||
      (!node.data.isAncestor && !node.data.node.parentId)
    ) {
      return node.id;
    }
  }
  return null;
}

function resolveTransitionMode(
  fromScopeKey: string,
  toScopeKey: string,
  fromBreadcrumbs: HierarchyBreadcrumb[],
  toBreadcrumbs: HierarchyBreadcrumb[],
): HierarchyTransitionMode {
  if (fromScopeKey.includes(":graph:") && toScopeKey.includes(":graph:")) {
    const fromIsFocus = fromScopeKey.includes(":focus:");
    const toIsFocus = toScopeKey.includes(":focus:");
    if (!fromIsFocus && toIsFocus) return "drill-in";
    if (fromIsFocus && !toIsFocus) return "drill-out";
    return "sibling-jump";
  }
  return toBreadcrumbs.length > fromBreadcrumbs.length
    ? "drill-in"
    : toBreadcrumbs.length < fromBreadcrumbs.length
      ? "drill-out"
      : "sibling-jump";
}

function combineArrowPaths(
  endArrow: string | null,
  startArrow: string | null,
): string | null {
  if (endArrow && startArrow) return `${endArrow} ${startArrow}`;
  return endArrow ?? startArrow;
}

function buildStaticOrthogonalFrame(
  routePoints: EdgeRoutePoint[],
  showArrowhead: boolean,
  bidirectional: boolean,
): { d: string; arrowD: string | null } {
  if (showArrowhead) {
    const endTangent = getPolylineEndTangent(routePoints);
    const startTangent = bidirectional
      ? getPolylineStartTangent(routePoints)
      : null;
    let trimmed = endTangent
      ? shortenPolylineEnd(routePoints, 7.5)
      : routePoints;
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
    return {
      d: buildRoundedOrthogonalPath(trimmed, 10),
      arrowD: combineArrowPaths(endArrow, startArrow),
    };
  }
  return {
    d: buildRoundedOrthogonalPath(routePoints, 10),
    arrowD: null,
  };
}

function buildStraightEdgeFrame(params: {
  srcBox: NodeBox;
  dstBox: NodeBox;
  sourceId: string;
  targetId: string;
  parallelIndex: number;
  parallelCount: number;
  showArrowhead: boolean;
  bidirectional: boolean;
}): { d: string; arrowD: string | null } {
  const { sx, sy, tx, ty, ux, uy } = computeParallelStraightEndpoints(params);
  const len = Math.hypot(tx - sx, ty - sy);
  if (params.showArrowhead && len > (params.bidirectional ? 18 : 10)) {
    const shaftEndX = tx - ux * 7.5;
    const shaftEndY = ty - uy * 7.5;
    const shaftStartX = params.bidirectional ? sx + ux * 7.5 : sx;
    const shaftStartY = params.bidirectional ? sy + uy * 7.5 : sy;
    const endArrow = buildArrowheadPath(
      tx - ux * 1.5,
      ty - uy * 1.5,
      ux,
      uy,
    );
    const startArrow = params.bidirectional
      ? buildArrowheadPath(sx + ux * 1.5, sy + uy * 1.5, -ux, -uy)
      : null;
    return {
      d: `M ${shaftStartX} ${shaftStartY} L ${shaftEndX} ${shaftEndY}`,
      arrowD: combineArrowPaths(endArrow, startArrow),
    };
  }
  return {
    d: `M ${sx} ${sy} L ${tx} ${ty}`,
    arrowD: null,
  };
}

export function buildHierarchyTransitionPlan(params: {
  id: number;
  fromScopeKey: string;
  toScopeKey: string;
  fromBreadcrumbs: HierarchyBreadcrumb[];
  toBreadcrumbs: HierarchyBreadcrumb[];
  fromNodes: CanvasNode[];
  fromEdges: CanvasEdge[];
  toNodes: CanvasNode[];
  toEdges: CanvasEdge[];
  fromViewport: ViewportTransform;
  toViewport: ViewportTransform;
  canvasWidth: number;
  canvasHeight: number;
}): HierarchyTransitionPlan {
  const {
    id,
    fromScopeKey,
    toScopeKey,
    fromBreadcrumbs,
    toBreadcrumbs,
    fromNodes,
    fromEdges,
    toNodes,
    toEdges,
    fromViewport,
    toViewport,
    canvasWidth,
    canvasHeight,
  } = params;

  const mode = resolveTransitionMode(
    fromScopeKey,
    toScopeKey,
    fromBreadcrumbs,
    toBreadcrumbs,
  );

  const toFocusId = resolveFocusCardId(toNodes);
  const toFocusNode = toNodes.find((n) => n.id === toFocusId) ?? null;
  const toFocusBox = toFocusNode ? resolveCanvasNodeBox(toFocusNode) : null;

  const matchedFromIds = new Set<string>();
  const matchedToIds = new Set<string>();
  const items: HierarchyTransitionNodeItem[] = [];
  const fromEndpointMap = new Map<string, HierarchyTransitionNodeItem>();
  const toEndpointMap = new Map<string, HierarchyTransitionNodeItem>();

  const toNodeById = new Map(toNodes.map((c) => [c.id, c]));
  for (const fromCard of fromNodes) {
    const toCard = toNodeById.get(fromCard.id);
    if (!toCard) continue;
    matchedFromIds.add(fromCard.id);
    matchedToIds.add(toCard.id);
    const item: HierarchyTransitionNodeItem = {
      key: `c2c:${fromCard.id}`,
      kind: "card-to-card",
      semanticId: fromCard.id,
      fromNode: fromCard,
      toNode: toCard,
      fromBox: resolveCanvasNodeBox(fromCard),
      toBox: resolveCanvasNodeBox(toCard),
      enterSlideOffset: { dx: 0, dy: 0 },
      staggerMs: 0,
      zIndex: toCard.id === toFocusId ? 12 : 10,
    };
    items.push(item);
    fromEndpointMap.set(fromCard.id, item);
    toEndpointMap.set(toCard.id, item);
  }

  for (const fromNode of fromNodes) {
    if (matchedFromIds.has(fromNode.id)) continue;
    const fromBox = resolveCanvasNodeBox(fromNode);
    const item: HierarchyTransitionNodeItem = {
      key: `leave:${fromNode.id}`,
      kind: "leaving",
      semanticId: fromNode.id,
      fromNode,
      toNode: null,
      fromBox,
      toBox: fromBox,
      enterSlideOffset: { dx: 0, dy: 0 },
      staggerMs: 0,
      zIndex: 9,
    };
    items.push(item);
    fromEndpointMap.set(fromNode.id, item);
  }

  let enteringCardIdx = 0;
  for (const toNode of toNodes) {
    if (matchedToIds.has(toNode.id)) continue;
    const toBox = resolveCanvasNodeBox(toNode);

    let enterSlideOffset = { dx: 0, dy: 0 };
    if (toFocusBox) {
      const dx = toBox.cx - toFocusBox.cx;
      const dy = toBox.cy - toFocusBox.cy;
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        enterSlideOffset = {
          dx: (dx / len) * 12,
          dy: (dy / len) * 12,
        };
      }
    }

    const item: HierarchyTransitionNodeItem = {
      key: `enter:${toNode.id}`,
      kind: "entering",
      semanticId: toNode.id,
      fromNode: null,
      toNode,
      fromBox: toBox,
      toBox,
      enterSlideOffset,
      staggerMs: Math.min(45, enteringCardIdx++ * 14),
      zIndex: 10,
    };
    items.push(item);
    toEndpointMap.set(toNode.id, item);
  }

  const edges: HierarchyTransitionEdgeItem[] = [];
  const consumedToEdgeIds = new Set<string>();
  const toEdgesByPair = new Map<string, CanvasEdge[]>();

  for (const toEdge of toEdges) {
    const src = toEndpointMap.get(toEdge.source);
    const dst = toEndpointMap.get(toEdge.target);
    if (!src || !dst) continue;
    const pairKey = `${src.key}->${dst.key}`;
    const bucket = toEdgesByPair.get(pairKey);
    if (bucket) bucket.push(toEdge);
    else toEdgesByPair.set(pairKey, [toEdge]);
  }

  for (const fromEdge of fromEdges) {
    const src = fromEndpointMap.get(fromEdge.source);
    const dst = fromEndpointMap.get(fromEdge.target);
    if (!src || !dst) continue;

    const pairKey = `${src.key}->${dst.key}`;
    const reversePairKey = `${dst.key}->${src.key}`;
    const matchingToList = toEdgesByPair.get(pairKey);
    const reverseToList = fromEdge.data?.bidirectional
      ? toEdgesByPair.get(reversePairKey)
      : undefined;
    const matchingTo =
      matchingToList?.find(
        (e) => !consumedToEdgeIds.has(e.id) && e.id === fromEdge.id,
      ) ??
      matchingToList?.find((e) => !consumedToEdgeIds.has(e.id)) ??
      reverseToList?.find(
        (e) =>
          !consumedToEdgeIds.has(e.id) &&
          Boolean(e.data?.bidirectional) &&
          e.id === fromEdge.id,
      ) ??
      reverseToList?.find(
        (e) => !consumedToEdgeIds.has(e.id) && Boolean(e.data?.bidirectional),
      );

    const fromEdgeStyle = fromEdge.data?.edgeStyle ?? "orthogonal";
    const toEdgeStyle = matchingTo?.data?.edgeStyle ?? "orthogonal";

    if (
      matchingTo &&
      fromEdgeStyle === "straight" &&
      toEdgeStyle === "straight" &&
      src.kind !== "leaving" &&
      src.kind !== "entering" &&
      dst.kind !== "leaving" &&
      dst.kind !== "entering"
    ) {
      consumedToEdgeIds.add(matchingTo.id);
      const matchSrc = toEndpointMap.get(matchingTo.source) ?? src;
      const matchDst = toEndpointMap.get(matchingTo.target) ?? dst;
      edges.push({
        key: `morph:${fromEdge.id}->${matchingTo.id}`,
        edgeId: matchingTo.id,
        kind: "morph",
        sourceNodeKey: matchSrc.key,
        targetNodeKey: matchDst.key,
        sourceId: matchingTo.source,
        targetId: matchingTo.target,
        fromStyle: resolveCanvasEdgeStyle(fromEdge.data),
        toStyle: resolveCanvasEdgeStyle(matchingTo.data),
        fromEdgeStyle,
        toEdgeStyle,
        fromRoutePoints: null,
        toRoutePoints: null,
        fromParallelIndex: fromEdge.data?.parallelIndex ?? 0,
        fromParallelCount: fromEdge.data?.parallelCount ?? 1,
        toParallelIndex: matchingTo.data?.parallelIndex ?? 0,
        toParallelCount: matchingTo.data?.parallelCount ?? 1,
        fromShowArrowhead: Boolean(fromEdge.data?.showArrowhead),
        toShowArrowhead: Boolean(matchingTo.data?.showArrowhead),
        fromBidirectional: Boolean(fromEdge.data?.bidirectional),
        toBidirectional: Boolean(matchingTo.data?.bidirectional),
        staggerMs: 0,
      });
    } else {
      edges.push({
        key: `leave:${fromEdge.id}`,
        edgeId: fromEdge.id,
        kind: "leaving",
        sourceNodeKey: src.key,
        targetNodeKey: dst.key,
        sourceId: fromEdge.source,
        targetId: fromEdge.target,
        fromStyle: resolveCanvasEdgeStyle(fromEdge.data),
        toStyle: null,
        fromEdgeStyle,
        toEdgeStyle: fromEdgeStyle,
        fromRoutePoints: fromEdge.data?.route?.points ?? null,
        toRoutePoints: null,
        fromParallelIndex: fromEdge.data?.parallelIndex ?? 0,
        fromParallelCount: fromEdge.data?.parallelCount ?? 1,
        toParallelIndex: 0,
        toParallelCount: 1,
        fromShowArrowhead: Boolean(fromEdge.data?.showArrowhead),
        toShowArrowhead: false,
        fromBidirectional: Boolean(fromEdge.data?.bidirectional),
        toBidirectional: false,
        staggerMs: 0,
      });
    }
  }

  for (const toEdge of toEdges) {
    if (consumedToEdgeIds.has(toEdge.id)) continue;
    const src = toEndpointMap.get(toEdge.source);
    const dst = toEndpointMap.get(toEdge.target);
    if (!src || !dst) continue;
    const toEdgeStyle = toEdge.data?.edgeStyle ?? "orthogonal";
    edges.push({
      key: `enter:${toEdge.id}`,
      edgeId: toEdge.id,
      kind: "entering",
      sourceNodeKey: src.key,
      targetNodeKey: dst.key,
      sourceId: toEdge.source,
      targetId: toEdge.target,
      fromStyle: null,
      toStyle: resolveCanvasEdgeStyle(toEdge.data),
      fromEdgeStyle: toEdgeStyle,
      toEdgeStyle,
      fromRoutePoints: null,
      toRoutePoints: toEdge.data?.route?.points ?? null,
      fromParallelIndex: 0,
      fromParallelCount: 1,
      toParallelIndex: toEdge.data?.parallelIndex ?? 0,
      toParallelCount: toEdge.data?.parallelCount ?? 1,
      fromShowArrowhead: false,
      toShowArrowhead: Boolean(toEdge.data?.showArrowhead),
      fromBidirectional: false,
      toBidirectional: Boolean(toEdge.data?.bidirectional),
      staggerMs: dst.staggerMs,
    });
  }

  const settledNodeIds = new Set(toNodes.map((n) => n.id));
  const settledEdgeIds = new Set(toEdges.map((e) => e.id));

  return {
    id,
    mode,
    durationMs: HIERARCHY_TRANSITION_DURATION_MS,
    fromScopeKey,
    toScopeKey,
    canvasWidth,
    canvasHeight,
    fromViewport,
    toViewport,
    nodes: items,
    edges,
    toNodes,
    settledNodeIds,
    settledEdgeIds,
  };
}

function getCameraWindow(mode: HierarchyTransitionMode): [number, number] {
  if (mode === "drill-in") return [120, 490];
  return [110, 480];
}

export function evaluateHierarchyTransitionFrame(
  plan: HierarchyTransitionPlan,
  elapsedMs: number,
): HierarchyTransitionFrame {
  const clampedElapsedMs = Math.min(plan.durationMs, Math.max(0, elapsedMs));
  const t = Math.min(
    BASE_TRANSITION_DURATION_MS,
    clampedElapsedMs / ARCH_TRANSITION_TIME_SCALE,
  );
  const done = elapsedMs >= plan.durationMs;
  const [camStart, camEnd] = getCameraWindow(plan.mode);
  const pCam = easeMotion(windowProgress(t, camStart, camEnd));

  const vp0 = plan.fromViewport;
  const vp1 = plan.toViewport;
  const wcx0 = (plan.canvasWidth / 2 - vp0.x) / vp0.zoom;
  const wcy0 = (plan.canvasHeight / 2 - vp0.y) / vp0.zoom;
  const wcx1 = (plan.canvasWidth / 2 - vp1.x) / vp1.zoom;
  const wcy1 = (plan.canvasHeight / 2 - vp1.y) / vp1.zoom;
  const wcx = lerp(wcx0, wcx1, pCam);
  const wcy = lerp(wcy0, wcy1, pCam);
  const zoom = vp0.zoom * Math.pow(vp1.zoom / vp0.zoom, pCam);
  const viewport: ViewportTransform = {
    x: plan.canvasWidth / 2 - wcx * zoom,
    y: plan.canvasHeight / 2 - wcy * zoom,
    zoom,
  };

  const liveBoxesByKey = new Map<string, NodeBox>();
  const nodeOpacityByKey = new Map<string, number>();
  const nodeFrames: HierarchyTransitionNodeFrame[] = [];

  for (const item of plan.nodes) {
    if (item.kind !== "card-to-card") continue;
    const pMove = easeMotion(windowProgress(t, camStart, camEnd));
    const cx = lerp(item.fromBox.cx, item.toBox.cx, pMove);
    const cy = lerp(item.fromBox.cy, item.toBox.cy, pMove);
    const width = lerp(item.fromBox.width, item.toBox.width, pMove);
    const height = lerp(item.fromBox.height, item.toBox.height, pMove);
    const cornerRadius = lerp(
      item.fromBox.cornerRadius,
      item.toBox.cornerRadius,
      pMove,
    );
    const roleChanged =
      Boolean(item.fromNode?.data.isAncestor) !==
      Boolean(item.toNode?.data.isAncestor);
    const sizeUnchanged =
      !roleChanged &&
      Math.abs(item.fromBox.width - item.toBox.width) < 1 &&
      Math.abs(item.fromBox.height - item.toBox.height) < 1;
    const crossEnd = camStart + (camEnd - camStart) * 0.75;
    const pCross = easeFade(windowProgress(t, camStart, crossEnd));
    const fromContentOpacity = sizeUnchanged ? 1 : 1 - pCross;
    const toContentOpacity = sizeUnchanged ? 0 : pCross;
    const box: NodeBox = { cx, cy, width, height, cornerRadius };
    liveBoxesByKey.set(item.key, box);
    nodeOpacityByKey.set(item.key, 1);
    nodeFrames.push({
      key: item.key,
      cx,
      cy,
      x: cx - width / 2,
      y: cy - height / 2,
      width,
      height,
      cornerRadius,
      opacity: 1,
      fromContentOpacity,
      toContentOpacity,
      borderPhase: pMove < 0.35 ? "from" : "to",
      zIndex: item.zIndex,
    });
  }

  for (const item of plan.nodes) {
    if (item.kind === "card-to-card") continue;

    let cx = item.fromBox.cx;
    let cy = item.fromBox.cy;
    const width = item.fromBox.width;
    const height = item.fromBox.height;
    const cornerRadius = item.fromBox.cornerRadius;
    let opacity = 1;
    let fromContentOpacity = 0;
    let toContentOpacity = 0;
    let borderPhase: "from" | "to" = "to";

    if (item.kind === "leaving") {
      const pLeave = easeFade(windowProgress(t, 0, 190));
      opacity = 1 - pLeave;
      borderPhase = "from";
      fromContentOpacity = 1;
    } else {
      const eStart = 360 + item.staggerMs;
      const eEnd = Math.min(BASE_TRANSITION_DURATION_MS, 740 + item.staggerMs);
      const rawEnter = windowProgress(t, eStart, eEnd);
      const pEnter = easeFade(rawEnter);
      const pSlide = easeMotion(rawEnter);
      opacity = pEnter;
      borderPhase = "to";
      toContentOpacity = 1;
      const slideX = lerp(-item.enterSlideOffset.dx, 0, pSlide);
      const slideY = lerp(-item.enterSlideOffset.dy, 0, pSlide);
      cx = item.toBox.cx + slideX;
      cy = item.toBox.cy + slideY;
    }

    const box: NodeBox = { cx, cy, width, height, cornerRadius };
    liveBoxesByKey.set(item.key, box);
    nodeOpacityByKey.set(item.key, opacity);
    nodeFrames.push({
      key: item.key,
      cx,
      cy,
      x: cx - width / 2,
      y: cy - height / 2,
      width,
      height,
      cornerRadius,
      opacity,
      fromContentOpacity,
      toContentOpacity,
      borderPhase,
      zIndex: item.zIndex,
    });
  }

  const edgeFrames: HierarchyTransitionEdgeFrame[] = [];
  for (const edge of plan.edges) {
    const srcBox = liveBoxesByKey.get(edge.sourceNodeKey);
    const dstBox = liveBoxesByKey.get(edge.targetNodeKey);
    if (!srcBox || !dstBox) continue;

    const srcOp = nodeOpacityByKey.get(edge.sourceNodeKey) ?? 1;
    const dstOp = nodeOpacityByKey.get(edge.targetNodeKey) ?? 1;
    const endpointGate = Math.min(srcOp, dstOp);

    if (edge.kind === "morph" && edge.fromStyle && edge.toStyle) {
      const pEdge = easeMotion(windowProgress(t, camStart, camEnd));
      const activePhase = pEdge < 0.35;
      const activeStyle = activePhase ? edge.fromStyle : edge.toStyle;
      const { d, arrowD } = buildStraightEdgeFrame({
        srcBox,
        dstBox,
        sourceId: edge.sourceId,
        targetId: edge.targetId,
        parallelIndex: activePhase
          ? edge.fromParallelIndex
          : edge.toParallelIndex,
        parallelCount: activePhase
          ? edge.fromParallelCount
          : edge.toParallelCount,
        showArrowhead: activePhase
          ? edge.fromShowArrowhead
          : edge.toShowArrowhead,
        bidirectional: activePhase
          ? edge.fromBidirectional
          : edge.toBidirectional,
      });
      const baseOpacity = lerp(
        edge.fromStyle.opacity,
        edge.toStyle.opacity,
        pEdge,
      );
      edgeFrames.push({
        key: edge.key,
        d,
        arrowD,
        opacity: baseOpacity * endpointGate,
        stroke: activeStyle.stroke,
        strokeWidth: activeStyle.strokeWidth,
        strokeDasharray: activeStyle.strokeDasharray,
      });
    } else if (edge.kind === "leaving" && edge.fromStyle) {
      const isStaticOrtho =
        edge.fromEdgeStyle === "orthogonal" &&
        edge.fromRoutePoints !== null &&
        edge.fromRoutePoints.length >= 2;
      const pLeave = easeFade(windowProgress(t, 0, isStaticOrtho ? 135 : 190));
      const { d, arrowD } = isStaticOrtho
        ? buildStaticOrthogonalFrame(
            edge.fromRoutePoints!,
            edge.fromShowArrowhead,
            edge.fromBidirectional,
          )
        : buildStraightEdgeFrame({
            srcBox,
            dstBox,
            sourceId: edge.sourceId,
            targetId: edge.targetId,
            parallelIndex: edge.fromParallelIndex,
            parallelCount: edge.fromParallelCount,
            showArrowhead: edge.fromShowArrowhead,
            bidirectional: edge.fromBidirectional,
          });
      edgeFrames.push({
        key: edge.key,
        d,
        arrowD,
        opacity: edge.fromStyle.opacity * Math.min(1 - pLeave, endpointGate),
        stroke: edge.fromStyle.stroke,
        strokeWidth: edge.fromStyle.strokeWidth,
        strokeDasharray: edge.fromStyle.strokeDasharray,
      });
    } else if (edge.kind === "entering" && edge.toStyle) {
      const isStaticOrtho =
        edge.toEdgeStyle === "orthogonal" &&
        edge.toRoutePoints !== null &&
        edge.toRoutePoints.length >= 2;
      const eStart = isStaticOrtho ? 420 : 360 + edge.staggerMs;
      const eEnd = isStaticOrtho
        ? 760
        : Math.min(BASE_TRANSITION_DURATION_MS, 740 + edge.staggerMs);
      const pEnter = easeFade(windowProgress(t, eStart, eEnd));
      const { d, arrowD } = isStaticOrtho
        ? buildStaticOrthogonalFrame(
            edge.toRoutePoints!,
            edge.toShowArrowhead,
            edge.toBidirectional,
          )
        : buildStraightEdgeFrame({
            srcBox,
            dstBox,
            sourceId: edge.sourceId,
            targetId: edge.targetId,
            parallelIndex: edge.toParallelIndex,
            parallelCount: edge.toParallelCount,
            showArrowhead: edge.toShowArrowhead,
            bidirectional: edge.toBidirectional,
          });
      edgeFrames.push({
        key: edge.key,
        d,
        arrowD,
        opacity: edge.toStyle.opacity * Math.min(pEnter, endpointGate),
        stroke: edge.toStyle.stroke,
        strokeWidth: edge.toStyle.strokeWidth,
        strokeDasharray: edge.toStyle.strokeDasharray,
      });
    }
  }

  return {
    elapsedMs: clampedElapsedMs,
    viewport,
    nodes: nodeFrames,
    edges: edgeFrames,
    done,
  };
}

export function snapshotTransitionFrame(
  plan: HierarchyTransitionPlan,
  frame: HierarchyTransitionFrame,
): {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport: ViewportTransform;
} {
  const frameByKey = new Map(frame.nodes.map((n) => [n.key, n]));
  const nodes: CanvasNode[] = [];

  for (const item of plan.nodes) {
    const nf = frameByKey.get(item.key);
    if (!nf || nf.opacity <= 0.05) continue;
    const baseNode = item.toNode ?? item.fromNode;
    if (!baseNode) continue;

    nodes.push({
      ...baseNode,
      position: { x: nf.x, y: nf.y },
      width: nf.width,
      height: nf.height,
      measured: { width: nf.width, height: nf.height },
    } as CanvasNode);
  }

  return {
    nodes,
    edges: [],
    viewport: frame.viewport,
  };
}
