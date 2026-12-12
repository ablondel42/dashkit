/** Pure 700ms bidirectional Magic Move choreography planner and frame evaluator for Components view. */

import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  MINI_SATELLITE_SIZE,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import { resolveRoutedEdgeStyle } from "@/lib/canvas/focus";
import type { EdgeVisualStyle } from "@/lib/canvas/focus";
import { buildQuadraticArcPath } from "@/lib/layout/edge-path";
import { getRoundedRectBorderPoint } from "@/lib/layout/floating-edge";
import type {
  CockpitCanvasNode,
  CockpitFlowEdge,
  CockpitFlowNode,
  MiniSatelliteFlowNode,
} from "@/types/canvas";
import type { ArchitectureBreadcrumb } from "@/types/layout";

const BASE_TRANSITION_DURATION_MS = 850;
const ARCH_TRANSITION_TIME_SCALE = 1.5;
export const ARCH_TRANSITION_DURATION_MS = Math.round(
  BASE_TRANSITION_DURATION_MS * ARCH_TRANSITION_TIME_SCALE,
);

export interface ViewportTransform {
  x: number;
  y: number;
  zoom: number;
}

export type ArchTransitionMode = "drill-in" | "drill-out" | "sibling-jump";

export type ArchTransitionNodeKind =
  | "card-to-card"
  | "card-to-satellite"
  | "satellite-to-card"
  | "satellite-to-satellite"
  | "leaving"
  | "entering";

export interface NodeBox {
  cx: number;
  cy: number;
  width: number;
  height: number;
  cornerRadius: number;
}

export interface ArchTransitionNodeItem {
  key: string;
  kind: ArchTransitionNodeKind;
  semanticId: string;
  fromNode: CockpitCanvasNode | null;
  toNode: CockpitCanvasNode | null;
  fromBox: NodeBox;
  toBox: NodeBox;
  parentMorphKey: string | null;
  fromRelOffset: { dx: number; dy: number } | null;
  toRelOffset: { dx: number; dy: number } | null;
  enterSlideOffset: { dx: number; dy: number };
  staggerMs: number;
  convergeIntoOverflow: boolean;
  zIndex: number;
}

export interface ArchTransitionEdgeItem {
  key: string;
  kind: "morph" | "leaving" | "entering";
  sourceNodeKey: string;
  targetNodeKey: string;
  fromStyle: EdgeVisualStyle | null;
  toStyle: EdgeVisualStyle | null;
  staggerMs: number;
}

export interface ArchTransitionPlan {
  id: number;
  mode: ArchTransitionMode;
  durationMs: number;
  fromScopeKey: string;
  toScopeKey: string;
  canvasWidth: number;
  canvasHeight: number;
  fromViewport: ViewportTransform;
  toViewport: ViewportTransform;
  nodes: ArchTransitionNodeItem[];
  edges: ArchTransitionEdgeItem[];
  toNodes: CockpitCanvasNode[];
  settledNodeIds: Set<string>;
  settledEdgeIds: Set<string>;
}

export interface ArchTransitionNodeFrame {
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
  iconOpacity: number;
  iconScale: number;
  borderPhase: "from" | "to";
  zIndex: number;
}

export interface ArchTransitionEdgeFrame {
  key: string;
  d: string;
  opacity: number;
  stroke: string;
  strokeWidth: number;
  strokeDasharray: string | undefined;
}

export interface ArchTransitionFrame {
  elapsedMs: number;
  viewport: ViewportTransform;
  nodes: ArchTransitionNodeFrame[];
  edges: ArchTransitionEdgeFrame[];
  done: boolean;
}

/** Create a Newton-Raphson cubic-bezier easing function matching CSS cubic-bezier(). */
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

function windowProgress(elapsedMs: number, startMs: number, endMs: number): number {
  if (endMs <= startMs) return elapsedMs >= endMs ? 1 : 0;
  return clamp01((elapsedMs - startMs) / (endMs - startMs));
}

function resolveCanvasNodeBox(node: CockpitCanvasNode): NodeBox {
  if (node.type === "miniSatellite") {
    const w = node.measured?.width ?? node.width ?? MINI_SATELLITE_SIZE;
    const h = node.measured?.height ?? node.height ?? MINI_SATELLITE_SIZE;
    return {
      cx: node.position.x + w / 2,
      cy: node.position.y + h / 2,
      width: w,
      height: h,
      cornerRadius: 10,
    };
  }
  const isRootCard =
    (!node.data.isAncestor && !node.data.node.parentId) ||
    Boolean(node.data.isFocusedSubtreeRoot);
  const w =
    node.measured?.width ??
    node.width ??
    (isRootCard ? ROOT_NODE_WIDTH : DEFAULT_NODE_WIDTH);
  const h =
    node.measured?.height ??
    node.height ??
    (isRootCard ? ROOT_NODE_HEIGHT : DEFAULT_NODE_HEIGHT);
  return {
    cx: node.position.x + w / 2,
    cy: node.position.y + h / 2,
    width: w,
    height: h,
    cornerRadius: 10,
  };
}

function resolveFocusCardId(nodes: CockpitCanvasNode[]): string | null {
  for (const node of nodes) {
    if (
      node.type === "cockpit" &&
      (node.data.isFocusedSubtreeRoot ||
        (!node.data.isAncestor && !node.data.node.parentId))
    ) {
      return node.id;
    }
  }
  return null;
}

/** Build a complete bidirectional transition plan between two Architecture canvas scopes. */
export function buildArchTransitionPlan(params: {
  id: number;
  fromScopeKey: string;
  toScopeKey: string;
  fromBreadcrumbs: ArchitectureBreadcrumb[];
  toBreadcrumbs: ArchitectureBreadcrumb[];
  fromNodes: CockpitCanvasNode[];
  fromEdges: CockpitFlowEdge[];
  toNodes: CockpitCanvasNode[];
  toEdges: CockpitFlowEdge[];
  fromViewport: ViewportTransform;
  toViewport: ViewportTransform;
  canvasWidth: number;
  canvasHeight: number;
}): ArchTransitionPlan {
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

  const mode: ArchTransitionMode =
    toBreadcrumbs.length > fromBreadcrumbs.length
      ? "drill-in"
      : toBreadcrumbs.length < fromBreadcrumbs.length
        ? "drill-out"
        : "sibling-jump";

  const fromCards: CockpitFlowNode[] = [];
  const fromSats: MiniSatelliteFlowNode[] = [];
  for (const node of fromNodes) {
    if (node.type === "cockpit") fromCards.push(node);
    else fromSats.push(node);
  }

  const toCards: CockpitFlowNode[] = [];
  const toSats: MiniSatelliteFlowNode[] = [];
  for (const node of toNodes) {
    if (node.type === "cockpit") toCards.push(node);
    else toSats.push(node);
  }

  const toFocusId = resolveFocusCardId(toNodes);
  const toFocusNode = toCards.find((n) => n.id === toFocusId) ?? null;
  const toFocusBox = toFocusNode ? resolveCanvasNodeBox(toFocusNode) : null;
  const toRingIds = new Set(
    toCards
      .filter((n) => n.id !== toFocusId && !n.data.isAncestor)
      .map((n) => n.id),
  );

  const matchedFromIds = new Set<string>();
  const matchedToIds = new Set<string>();
  const items: ArchTransitionNodeItem[] = [];
  const cardMorphKeyByGraphId = new Map<string, string>();
  const fromCardBoxByGraphId = new Map<string, NodeBox>();
  const toCardBoxByGraphId = new Map<string, NodeBox>();
  const fromEndpointMap = new Map<string, ArchTransitionNodeItem>();
  const toEndpointMap = new Map<string, ArchTransitionNodeItem>();

  for (const card of fromCards) {
    fromCardBoxByGraphId.set(card.id, resolveCanvasNodeBox(card));
  }
  for (const card of toCards) {
    toCardBoxByGraphId.set(card.id, resolveCanvasNodeBox(card));
  }

  // 1. Card <-> Card
  const toCardById = new Map(toCards.map((c) => [c.id, c]));
  for (const fromCard of fromCards) {
    const toCard = toCardById.get(fromCard.id);
    if (!toCard) continue;
    matchedFromIds.add(fromCard.id);
    matchedToIds.add(toCard.id);
    const key = `c2c:${fromCard.id}`;
    cardMorphKeyByGraphId.set(fromCard.id, key);
    const item: ArchTransitionNodeItem = {
      key,
      kind: "card-to-card",
      semanticId: fromCard.id,
      fromNode: fromCard,
      toNode: toCard,
      fromBox: resolveCanvasNodeBox(fromCard),
      toBox: resolveCanvasNodeBox(toCard),
      parentMorphKey: null,
      fromRelOffset: null,
      toRelOffset: null,
      enterSlideOffset: { dx: 0, dy: 0 },
      staggerMs: 0,
      convergeIntoOverflow: false,
      zIndex: toCard.id === toFocusId ? 12 : 10,
    };
    items.push(item);
    fromEndpointMap.set(fromCard.id, item);
    toEndpointMap.set(toCard.id, item);
  }

  // 2. Card -> Satellite
  const overflowPrimaryAssigned = new Set<string>();
  for (const fromCard of fromCards) {
    if (matchedFromIds.has(fromCard.id)) continue;
    const directSat = toSats.find(
      (sat) => !matchedToIds.has(sat.id) && sat.data.nodeId === fromCard.id,
    );
    const overflowSat =
      directSat ??
      toSats.find((sat) => sat.data.overflowNodeIds?.includes(fromCard.id));
    if (!overflowSat) continue;

    matchedFromIds.add(fromCard.id);
    let convergeIntoOverflow = false;
    if (directSat) {
      matchedToIds.add(directSat.id);
    } else if (!overflowPrimaryAssigned.has(overflowSat.id)) {
      overflowPrimaryAssigned.add(overflowSat.id);
      matchedToIds.add(overflowSat.id);
    } else {
      convergeIntoOverflow = true;
    }

    const fromBox = resolveCanvasNodeBox(fromCard);
    const toBox = resolveCanvasNodeBox(overflowSat);
    const parentId = overflowSat.data.parentId;
    const parentMorphKey = cardMorphKeyByGraphId.get(parentId) ?? null;
    const fromParentBox = fromCardBoxByGraphId.get(parentId);
    const toParentBox = toCardBoxByGraphId.get(parentId);

    const item: ArchTransitionNodeItem = {
      key: `c2s:${fromCard.id}`,
      kind: "card-to-satellite",
      semanticId: fromCard.id,
      fromNode: fromCard,
      toNode: overflowSat,
      fromBox,
      toBox,
      parentMorphKey,
      fromRelOffset:
        parentMorphKey && fromParentBox
          ? { dx: fromBox.cx - fromParentBox.cx, dy: fromBox.cy - fromParentBox.cy }
          : null,
      toRelOffset:
        parentMorphKey && toParentBox
          ? { dx: toBox.cx - toParentBox.cx, dy: toBox.cy - toParentBox.cy }
          : null,
      enterSlideOffset: { dx: 0, dy: 0 },
      staggerMs: 0,
      convergeIntoOverflow,
      zIndex: 8,
    };
    items.push(item);
    fromEndpointMap.set(fromCard.id, item);
    if (!convergeIntoOverflow) {
      toEndpointMap.set(overflowSat.id, item);
    }
  }

  // 3. Satellite -> Card
  for (const toCard of toCards) {
    if (matchedToIds.has(toCard.id)) continue;
    // In drill-in, new ring subcomponents must enter cleanly in Beat 6 rather than morphing from old satellites.
    if (mode === "drill-in" && toRingIds.has(toCard.id)) continue;

    const directSat = fromSats.find(
      (sat) => !matchedFromIds.has(sat.id) && sat.data.nodeId === toCard.id,
    );
    const overflowSat =
      directSat ??
      fromSats.find((sat) => sat.data.overflowNodeIds?.includes(toCard.id));
    if (!overflowSat) continue;

    matchedToIds.add(toCard.id);
    matchedFromIds.add(overflowSat.id);

    const fromBox = resolveCanvasNodeBox(overflowSat);
    const toBox = resolveCanvasNodeBox(toCard);
    const parentId = overflowSat.data.parentId;
    const parentMorphKey = cardMorphKeyByGraphId.get(parentId) ?? null;
    const fromParentBox = fromCardBoxByGraphId.get(parentId);
    const toParentBox = toCardBoxByGraphId.get(parentId);

    const item: ArchTransitionNodeItem = {
      key: `s2c:${toCard.id}`,
      kind: "satellite-to-card",
      semanticId: toCard.id,
      fromNode: overflowSat,
      toNode: toCard,
      fromBox,
      toBox,
      parentMorphKey,
      fromRelOffset:
        parentMorphKey && fromParentBox
          ? { dx: fromBox.cx - fromParentBox.cx, dy: fromBox.cy - fromParentBox.cy }
          : null,
      toRelOffset:
        parentMorphKey && toParentBox
          ? { dx: toBox.cx - toParentBox.cx, dy: toBox.cy - toParentBox.cy }
          : null,
      enterSlideOffset: { dx: 0, dy: 0 },
      staggerMs: 0,
      convergeIntoOverflow: false,
      zIndex: toCard.id === toFocusId ? 12 : 10,
    };
    items.push(item);
    if (!fromEndpointMap.has(overflowSat.id)) {
      fromEndpointMap.set(overflowSat.id, item);
    }
    toEndpointMap.set(toCard.id, item);
  }

  // 4. Satellite <-> Satellite
  for (const fromSat of fromSats) {
    if (matchedFromIds.has(fromSat.id)) continue;
    const toSat = toSats.find((candidate) => {
      if (matchedToIds.has(candidate.id)) return false;
      if (fromSat.data.nodeId && candidate.data.nodeId) {
        return fromSat.data.nodeId === candidate.data.nodeId;
      }
      return (
        !fromSat.data.nodeId &&
        !candidate.data.nodeId &&
        fromSat.data.parentId === candidate.data.parentId
      );
    });
    if (!toSat) continue;

    matchedFromIds.add(fromSat.id);
    matchedToIds.add(toSat.id);
    const fromBox = resolveCanvasNodeBox(fromSat);
    const toBox = resolveCanvasNodeBox(toSat);
    const parentId = toSat.data.parentId;
    const parentMorphKey =
      fromSat.data.parentId === parentId
        ? (cardMorphKeyByGraphId.get(parentId) ?? null)
        : null;
    const fromParentBox = fromCardBoxByGraphId.get(parentId);
    const toParentBox = toCardBoxByGraphId.get(parentId);

    const item: ArchTransitionNodeItem = {
      key: `s2s:${fromSat.id}->${toSat.id}`,
      kind: "satellite-to-satellite",
      semanticId: toSat.data.nodeId ?? toSat.id,
      fromNode: fromSat,
      toNode: toSat,
      fromBox,
      toBox,
      parentMorphKey,
      fromRelOffset:
        parentMorphKey && fromParentBox
          ? { dx: fromBox.cx - fromParentBox.cx, dy: fromBox.cy - fromParentBox.cy }
          : null,
      toRelOffset:
        parentMorphKey && toParentBox
          ? { dx: toBox.cx - toParentBox.cx, dy: toBox.cy - toParentBox.cy }
          : null,
      enterSlideOffset: { dx: 0, dy: 0 },
      staggerMs: 0,
      convergeIntoOverflow: false,
      zIndex: 8,
    };
    items.push(item);
    fromEndpointMap.set(fromSat.id, item);
    toEndpointMap.set(toSat.id, item);
  }

  // 5. Leaving nodes
  for (const fromNode of fromNodes) {
    if (matchedFromIds.has(fromNode.id)) continue;
    const fromBox = resolveCanvasNodeBox(fromNode);
    const parentId =
      fromNode.type === "miniSatellite" ? fromNode.data.parentId : null;
    const parentMorphKey = parentId
      ? (cardMorphKeyByGraphId.get(parentId) ?? null)
      : null;
    const fromParentBox = parentId ? fromCardBoxByGraphId.get(parentId) : null;
    const relOffset =
      parentMorphKey && fromParentBox
        ? { dx: fromBox.cx - fromParentBox.cx, dy: fromBox.cy - fromParentBox.cy }
        : null;

    const item: ArchTransitionNodeItem = {
      key: `leave:${fromNode.id}`,
      kind: "leaving",
      semanticId: fromNode.id,
      fromNode,
      toNode: null,
      fromBox,
      toBox: fromBox,
      parentMorphKey,
      fromRelOffset: relOffset,
      toRelOffset: relOffset,
      enterSlideOffset: { dx: 0, dy: 0 },
      staggerMs: 0,
      convergeIntoOverflow: false,
      zIndex: fromNode.type === "cockpit" ? 9 : 6,
    };
    items.push(item);
    fromEndpointMap.set(fromNode.id, item);
  }

  // 6. Entering nodes
  let enteringCardIdx = 0;
  let enteringSatIdx = 0;
  for (const toNode of toNodes) {
    if (matchedToIds.has(toNode.id)) continue;
    const toBox = resolveCanvasNodeBox(toNode);
    const parentId =
      toNode.type === "miniSatellite" ? toNode.data.parentId : null;
    const parentMorphKey = parentId
      ? (cardMorphKeyByGraphId.get(parentId) ?? null)
      : null;
    const toParentBox = parentId ? toCardBoxByGraphId.get(parentId) : null;
    const relOffset =
      parentMorphKey && toParentBox
        ? { dx: toBox.cx - toParentBox.cx, dy: toBox.cy - toParentBox.cy }
        : null;

    let enterSlideOffset = { dx: 0, dy: 0 };
    if (toFocusBox) {
      const refX = toParentBox?.cx ?? toFocusBox.cx;
      const refY = toParentBox?.cy ?? toFocusBox.cy;
      const dx = toBox.cx - refX;
      const dy = toBox.cy - refY;
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        const slideDist = toNode.type === "cockpit" ? 12 : 8;
        enterSlideOffset = {
          dx: (dx / len) * slideDist,
          dy: (dy / len) * slideDist,
        };
      }
    }

    const staggerMs =
      toNode.type === "cockpit"
        ? Math.min(45, enteringCardIdx++ * 14)
        : Math.min(50, enteringSatIdx++ * 6);

    const item: ArchTransitionNodeItem = {
      key: `enter:${toNode.id}`,
      kind: "entering",
      semanticId: toNode.id,
      fromNode: null,
      toNode,
      fromBox: toBox,
      toBox,
      parentMorphKey,
      fromRelOffset: relOffset,
      toRelOffset: relOffset,
      enterSlideOffset,
      staggerMs,
      convergeIntoOverflow: false,
      zIndex: toNode.type === "cockpit" ? 10 : 7,
    };
    items.push(item);
    toEndpointMap.set(toNode.id, item);
  }

  // 7. Classify edges
  const edges: ArchTransitionEdgeItem[] = [];
  const consumedToEdgeIds = new Set<string>();
  const toEdgesByPair = new Map<string, CockpitFlowEdge[]>();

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
    const matchingToList = toEdgesByPair.get(pairKey);
    const matchingTo = matchingToList?.find((e) => !consumedToEdgeIds.has(e.id));

    if (
      matchingTo &&
      src.kind !== "leaving" &&
      src.kind !== "entering" &&
      dst.kind !== "leaving" &&
      dst.kind !== "entering"
    ) {
      consumedToEdgeIds.add(matchingTo.id);
      edges.push({
        key: `morph:${fromEdge.id}->${matchingTo.id}`,
        kind: "morph",
        sourceNodeKey: src.key,
        targetNodeKey: dst.key,
        fromStyle: resolveRoutedEdgeStyle(fromEdge.data),
        toStyle: resolveRoutedEdgeStyle(matchingTo.data),
        staggerMs: 0,
      });
    } else {
      edges.push({
        key: `leave:${fromEdge.id}`,
        kind: "leaving",
        sourceNodeKey: src.key,
        targetNodeKey: dst.key,
        fromStyle: resolveRoutedEdgeStyle(fromEdge.data),
        toStyle: null,
        staggerMs: 0,
      });
    }
  }

  for (const toEdge of toEdges) {
    if (consumedToEdgeIds.has(toEdge.id)) continue;
    const src = toEndpointMap.get(toEdge.source);
    const dst = toEndpointMap.get(toEdge.target);
    if (!src || !dst) continue;
    edges.push({
      key: `enter:${toEdge.id}`,
      kind: "entering",
      sourceNodeKey: src.key,
      targetNodeKey: dst.key,
      fromStyle: null,
      toStyle: resolveRoutedEdgeStyle(toEdge.data),
      staggerMs: dst.staggerMs,
    });
  }

  const settledNodeIds = new Set(toNodes.map((n) => n.id));
  const settledEdgeIds = new Set(toEdges.map((e) => e.id));

  return {
    id,
    mode,
    durationMs: ARCH_TRANSITION_DURATION_MS,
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

function getCameraWindow(mode: ArchTransitionMode): [number, number] {
  if (mode === "drill-in") return [230, 560];
  if (mode === "drill-out") return [170, 520];
  return [160, 520];
}

/** Evaluate exact node boxes, opacities, camera viewport, and edge SVG paths at elapsedMs. */
export function evaluateArchTransitionFrame(
  plan: ArchTransitionPlan,
  elapsedMs: number,
): ArchTransitionFrame {
  const clampedElapsedMs = Math.min(plan.durationMs, Math.max(0, elapsedMs));
  const t = Math.min(
    BASE_TRANSITION_DURATION_MS,
    clampedElapsedMs / ARCH_TRANSITION_TIME_SCALE,
  );
  const done = elapsedMs >= plan.durationMs;
  const [camStart, camEnd] = getCameraWindow(plan.mode);
  const pCam = easeMotion(windowProgress(t, camStart, camEnd));

  // Logarithmic zoom + world-center camera interpolation for drift-free pan & zoom.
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
  const nodeFrames: ArchTransitionNodeFrame[] = [];

  // Pass 1: card-to-card items (ancestors, focus cards) so tethered satellites read live parent coords.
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
    const sizeUnchanged =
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
      iconOpacity: 0,
      iconScale: 1,
      borderPhase: pMove < 0.35 ? "from" : "to",
      zIndex: item.zIndex,
    });
  }

  // Pass 2: all remaining nodes.
  for (const item of plan.nodes) {
    if (item.kind === "card-to-card") continue;

    let cx = item.fromBox.cx;
    let cy = item.fromBox.cy;
    let width = item.fromBox.width;
    let height = item.fromBox.height;
    let cornerRadius = item.fromBox.cornerRadius;
    let opacity = 1;
    let fromContentOpacity = 0;
    let toContentOpacity = 0;
    let iconOpacity = 0;
    let iconScale = 1;
    let borderPhase: "from" | "to" = "to";

    const parentLive = item.parentMorphKey
      ? liveBoxesByKey.get(item.parentMorphKey)
      : undefined;

    if (item.kind === "card-to-satellite") {
      const [cOutEnd, iInStart, iInEnd, sStart, sEnd] =
        plan.mode === "drill-in"
          ? [140, 80, 230, 180, 520]
          : plan.mode === "drill-out"
            ? [125, 70, 200, 155, 490]
            : [125, 70, 200, 160, 520];
      const pContentOut = easeFade(windowProgress(t, 0, cOutEnd));
      const pIconIn = easeFade(windowProgress(t, iInStart, iInEnd));
      const pShrink = easeMotion(windowProgress(t, sStart, sEnd));

      fromContentOpacity = 1 - pContentOut;
      iconOpacity = pIconIn;
      iconScale = lerp(0.86, 1, pIconIn);
      width = lerp(item.fromBox.width, item.toBox.width, pShrink);
      height = lerp(item.fromBox.height, item.toBox.height, pShrink);
      cornerRadius = lerp(item.fromBox.cornerRadius, item.toBox.cornerRadius, pShrink);
      borderPhase = pShrink < 0.45 ? "from" : "to";

      if (parentLive && item.fromRelOffset && item.toRelOffset) {
        cx = parentLive.cx + lerp(item.fromRelOffset.dx, item.toRelOffset.dx, pShrink);
        cy = parentLive.cy + lerp(item.fromRelOffset.dy, item.toRelOffset.dy, pShrink);
      } else {
        cx = lerp(item.fromBox.cx, item.toBox.cx, pShrink);
        cy = lerp(item.fromBox.cy, item.toBox.cy, pShrink);
      }

      if (item.convergeIntoOverflow) {
        opacity = 1 - easeFade(windowProgress(t, sEnd - 90, sEnd));
      }
    } else if (item.kind === "satellite-to-card") {
      const [gStart, gEnd, iOutStart, iOutEnd, cInStart, cInEnd] =
        plan.mode === "drill-out"
          ? [195, 545, 470, 620, 510, 810]
          : plan.mode === "sibling-jump"
            ? [160, 520, 450, 595, 490, 790]
            : [230, 560, 490, 635, 520, 820];
      const pGrow = easeMotion(windowProgress(t, gStart, gEnd));
      const pIconOut = easeFade(windowProgress(t, iOutStart, iOutEnd));
      const pContentIn = easeFade(windowProgress(t, cInStart, cInEnd));

      width = lerp(item.fromBox.width, item.toBox.width, pGrow);
      height = lerp(item.fromBox.height, item.toBox.height, pGrow);
      cornerRadius = lerp(item.fromBox.cornerRadius, item.toBox.cornerRadius, pGrow);
      iconOpacity = 1 - pIconOut;
      iconScale = lerp(1, 0.88, pIconOut);
      toContentOpacity = pContentIn;
      borderPhase = pGrow < 0.35 ? "from" : "to";

      if (parentLive && item.fromRelOffset && item.toRelOffset) {
        cx = parentLive.cx + lerp(item.fromRelOffset.dx, item.toRelOffset.dx, pGrow);
        cy = parentLive.cy + lerp(item.fromRelOffset.dy, item.toRelOffset.dy, pGrow);
      } else {
        cx = lerp(item.fromBox.cx, item.toBox.cx, pGrow);
        cy = lerp(item.fromBox.cy, item.toBox.cy, pGrow);
      }
    } else if (item.kind === "satellite-to-satellite") {
      const [sStart, sEnd] =
        plan.mode === "drill-in"
          ? [180, 520]
          : plan.mode === "drill-out"
            ? [170, 520]
            : [160, 520];
      const pGlide = easeMotion(windowProgress(t, sStart, sEnd));
      width = lerp(item.fromBox.width, item.toBox.width, pGlide);
      height = lerp(item.fromBox.height, item.toBox.height, pGlide);
      iconOpacity = 1;
      borderPhase = pGlide < 0.5 ? "from" : "to";

      if (parentLive && item.fromRelOffset && item.toRelOffset) {
        cx = parentLive.cx + lerp(item.fromRelOffset.dx, item.toRelOffset.dx, pGlide);
        cy = parentLive.cy + lerp(item.fromRelOffset.dy, item.toRelOffset.dy, pGlide);
      } else {
        cx = lerp(item.fromBox.cx, item.toBox.cx, pGlide);
        cy = lerp(item.fromBox.cy, item.toBox.cy, pGlide);
      }
    } else if (item.kind === "leaving") {
      const [lStart, lEnd] =
        plan.mode === "drill-in"
          ? [85, 235]
          : plan.mode === "drill-out"
            ? [75, 210]
            : [0, 180];
      const pLeave = easeFade(windowProgress(t, lStart, lEnd));
      opacity = 1 - pLeave;
      borderPhase = "from";
      if (item.fromNode?.type === "cockpit") {
        fromContentOpacity = 1;
      } else {
        iconOpacity = 1;
      }
      if (parentLive && item.fromRelOffset) {
        cx = parentLive.cx + item.fromRelOffset.dx;
        cy = parentLive.cy + item.fromRelOffset.dy;
      }
    } else {
      // entering
      const [eStartBase, eEndBase] =
        plan.mode === "drill-in"
          ? [460, 790]
          : plan.mode === "drill-out"
            ? [540, 810]
            : [490, 800];
      const eStart = eStartBase + item.staggerMs;
      const eEnd = Math.min(BASE_TRANSITION_DURATION_MS, eEndBase + item.staggerMs);
      const rawEnter = windowProgress(t, eStart, eEnd);
      const pEnter = easeFade(rawEnter);
      const pSlide = easeMotion(rawEnter);
      opacity = pEnter;
      borderPhase = "to";
      if (item.toNode?.type === "cockpit") {
        toContentOpacity = 1;
      } else {
        iconOpacity = 1;
      }
      const slideX = lerp(-item.enterSlideOffset.dx, 0, pSlide);
      const slideY = lerp(-item.enterSlideOffset.dy, 0, pSlide);
      if (parentLive && item.toRelOffset) {
        cx = parentLive.cx + item.toRelOffset.dx + slideX;
        cy = parentLive.cy + item.toRelOffset.dy + slideY;
      } else {
        cx = item.toBox.cx + slideX;
        cy = item.toBox.cy + slideY;
      }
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
      iconOpacity,
      iconScale,
      borderPhase,
      zIndex: item.zIndex,
    });
  }

  // Pass 3: live quadratic arc edges attached to rounded-rect borders.
  const edgeFrames: ArchTransitionEdgeFrame[] = [];
  for (const edge of plan.edges) {
    const srcBox = liveBoxesByKey.get(edge.sourceNodeKey);
    const dstBox = liveBoxesByKey.get(edge.targetNodeKey);
    if (!srcBox || !dstBox) continue;

    const sPt = getRoundedRectBorderPoint(
      srcBox.cx,
      srcBox.cy,
      srcBox.width,
      srcBox.height,
      srcBox.cornerRadius,
      dstBox.cx,
      dstBox.cy,
    );
    const tPt = getRoundedRectBorderPoint(
      dstBox.cx,
      dstBox.cy,
      dstBox.width,
      dstBox.height,
      dstBox.cornerRadius,
      srcBox.cx,
      srcBox.cy,
    );
    const d = buildQuadraticArcPath(sPt.x, sPt.y, tPt.x, tPt.y);

    const srcOp = nodeOpacityByKey.get(edge.sourceNodeKey) ?? 1;
    const dstOp = nodeOpacityByKey.get(edge.targetNodeKey) ?? 1;
    const endpointGate = Math.min(srcOp, dstOp);

    if (edge.kind === "morph" && edge.fromStyle && edge.toStyle) {
      const pEdge = easeMotion(windowProgress(t, camStart, camEnd));
      const activeStyle = pEdge < 0.35 ? edge.fromStyle : edge.toStyle;
      const baseOpacity = lerp(edge.fromStyle.opacity, edge.toStyle.opacity, pEdge);
      edgeFrames.push({
        key: edge.key,
        d,
        opacity: baseOpacity * endpointGate,
        stroke: activeStyle.stroke,
        strokeWidth: activeStyle.strokeWidth,
        strokeDasharray: activeStyle.strokeDasharray,
      });
    } else if (edge.kind === "leaving" && edge.fromStyle) {
      const [lStart, lEnd] =
        plan.mode === "drill-in"
          ? [85, 235]
          : plan.mode === "drill-out"
            ? [75, 210]
            : [0, 180];
      const pLeave = easeFade(windowProgress(t, lStart, lEnd));
      edgeFrames.push({
        key: edge.key,
        d,
        opacity: edge.fromStyle.opacity * Math.min(1 - pLeave, endpointGate),
        stroke: edge.fromStyle.stroke,
        strokeWidth: edge.fromStyle.strokeWidth,
        strokeDasharray: edge.fromStyle.strokeDasharray,
      });
    } else if (edge.kind === "entering" && edge.toStyle) {
      const [eStartBase, eEndBase] =
        plan.mode === "drill-in"
          ? [460, 790]
          : plan.mode === "drill-out"
            ? [540, 810]
            : [490, 800];
      const eStart = eStartBase + edge.staggerMs;
      const eEnd = Math.min(BASE_TRANSITION_DURATION_MS, eEndBase + edge.staggerMs);
      const pEnter = easeFade(windowProgress(t, eStart, eEnd));
      edgeFrames.push({
        key: edge.key,
        d,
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

/** Snapshot live in-flight node rects and viewport so mid-flight clicks redirect smoothly. */
export function snapshotTransitionFrame(
  plan: ArchTransitionPlan,
  frame: ArchTransitionFrame,
): {
  nodes: CockpitCanvasNode[];
  edges: CockpitFlowEdge[];
  viewport: ViewportTransform;
} {
  const frameByKey = new Map(frame.nodes.map((n) => [n.key, n]));
  const nodes: CockpitCanvasNode[] = [];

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
    } as CockpitCanvasNode);
  }

  return {
    nodes,
    edges: [],
    viewport: frame.viewport,
  };
}
