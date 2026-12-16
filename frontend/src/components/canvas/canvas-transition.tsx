import { useLayoutEffect, useMemo, useRef } from "react";
import type { RefObject } from "react";
import { useReactFlow } from "@xyflow/react";
import { CanvasNodeCard } from "@/components/canvas/canvas-node-card";
import { DashedNodeBorder } from "@/components/canvas/dashed-node-border";
import {
  ANCESTOR_NODE_HEIGHT,
  ANCESTOR_NODE_WIDTH,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/canvas";
import { evaluateHierarchyTransitionFrame } from "@/lib/canvas/hierarchy-transition";
import type {
  HierarchyTransitionFrame,
  HierarchyTransitionPlan,
} from "@/lib/canvas/hierarchy-transition";
import {
  getCanvasCardFrameClasses,
  getCanvasChangeBorderStrokeClass,
  getDashedNodeBorderClassName,
} from "@/lib/canvas/focus";
import { cn } from "@/lib/utils";
import type { CanvasNode } from "@/types/canvas";

interface CanvasTransitionProps {
  plan: HierarchyTransitionPlan;
  latestFrameRef: RefObject<{
    plan: HierarchyTransitionPlan;
    frame: HierarchyTransitionFrame;
  } | null>;
  onComplete: (plan: HierarchyTransitionPlan) => void;
}

interface EdgeDomRefs {
  shaftEl: SVGPathElement | null;
  arrowEl: SVGPathElement | null;
}

interface NodeDomRefs {
  boxEl: HTMLDivElement | null;
  borderSvgEl: SVGSVGElement | null;
  fromContentEl: HTMLDivElement | null;
  toContentEl: HTMLDivElement | null;
  fromClassName: string;
  toClassName: string;
  currentPhase: "from" | "to" | null;
}

function resolveItemFrameClass(
  node: CanvasNode | null,
  fallback: string,
): string {
  if (!node) return fallback;
  const {
    node: graphNode,
    isFocusedSubtreeRoot = false,
    isConnectionsFocusCenter = false,
    isAncestor = false,
    changeState,
    highlighted = false,
    selectionHighlighted = false,
    isFocusTarget = false,
  } = node.data;
  const isRootCard =
    (!isAncestor && !graphNode.parentId) || isFocusedSubtreeRoot;
  return cn(
    getCanvasCardFrameClasses({
      isRootCard,
      isConnectionsFocusCenter,
      isAncestor,
      selected: Boolean(node.selected),
      isFocusTarget,
      selectionHighlighted,
      highlighted,
      changeState,
    }),
    "text-base transition-colors duration-300",
  );
}

function resolveItemBorderStrokeClass(
  node: CanvasNode | null,
): string | null {
  if (!node) return null;
  return getCanvasChangeBorderStrokeClass(node.data.changeState);
}

function resolveCardInteriorSize(node: CanvasNode): {
  width: number;
  height: number;
} {
  if (node.data.isAncestor) {
    return {
      width: ANCESTOR_NODE_WIDTH - 2,
      height: ANCESTOR_NODE_HEIGHT - 2,
    };
  }
  const isRootCard =
    (!node.data.isAncestor && !node.data.node.parentId) ||
    Boolean(node.data.isFocusedSubtreeRoot);
  return {
    width: (isRootCard ? ROOT_NODE_WIDTH : DEFAULT_NODE_WIDTH) - 2,
    height: (isRootCard ? ROOT_NODE_HEIGHT : DEFAULT_NODE_HEIGHT) - 2,
  };
}

function renderCardReadOnlyContent(node: CanvasNode) {
  const {
    node: graphNode,
    isFocusedSubtreeRoot = false,
    isAncestor = false,
    directChildCount = 0,
    isRunning = false,
    changeState,
  } = node.data;
  const isTopRoot = !graphNode.parentId;
  const isRootCard = (!isAncestor && isTopRoot) || isFocusedSubtreeRoot;
  const showCountBadge = directChildCount > 0;

  return (
    <CanvasNodeCard
      node={graphNode}
      isRootCard={isRootCard}
      isTopRoot={isTopRoot}
      compactHeaderOnly={isAncestor}
      isRunning={isRunning}
      changeState={changeState}
      headerActions={
        showCountBadge ? (
          <span className="inline-flex h-5 items-center rounded-md border border-border bg-muted/70 px-1.5 text-[10px] font-medium tabular-nums text-muted-foreground">
            {directChildCount}
          </span>
        ) : undefined
      }
    />
  );
}

export function CanvasTransition({
  plan,
  latestFrameRef,
  onComplete,
}: CanvasTransitionProps) {
  const { setViewport } = useReactFlow();
  const worldRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Map<string, NodeDomRefs>>(new Map());
  const edgeRefs = useRef<Map<string, EdgeDomRefs>>(new Map());

  const itemClassesByKey = useMemo(() => {
    const map = new Map<
      string,
      {
        fromClassName: string;
        toClassName: string;
        fromBorderStrokeClass: string | null;
        toBorderStrokeClass: string | null;
      }
    >();
    for (const item of plan.nodes) {
      const fromClass = resolveItemFrameClass(item.fromNode, "");
      const toClass = resolveItemFrameClass(item.toNode, fromClass);
      const fromBorder = resolveItemBorderStrokeClass(item.fromNode);
      const toBorder = resolveItemBorderStrokeClass(item.toNode);
      map.set(item.key, {
        fromClassName: fromClass || toClass,
        toClassName: toClass || fromClass,
        fromBorderStrokeClass: item.fromNode ? fromBorder : toBorder,
        toBorderStrokeClass: item.toNode ? toBorder : fromBorder,
      });
    }
    return map;
  }, [plan]);

  useLayoutEffect(() => {
    let rafId = 0;
    let cancelled = false;
    const startTime = performance.now();

    const applyFrame = (frame: HierarchyTransitionFrame) => {
      const worldEl = worldRef.current;
      if (worldEl) {
        worldEl.style.transform = `translate3d(${frame.viewport.x}px, ${frame.viewport.y}px, 0) scale(${frame.viewport.zoom})`;
      }
      void setViewport(frame.viewport, { duration: 0 });

      for (const ef of frame.edges) {
        const edgeEntry = edgeRefs.current.get(ef.key);
        const pathEl = edgeEntry?.shaftEl;
        if (!pathEl) continue;
        pathEl.setAttribute("d", ef.d);
        pathEl.style.opacity = String(ef.opacity);
        pathEl.style.stroke = ef.stroke;
        pathEl.style.strokeWidth = String(ef.strokeWidth);
        if (ef.strokeDasharray) {
          pathEl.style.strokeDasharray = ef.strokeDasharray;
        } else {
          pathEl.style.removeProperty("stroke-dasharray");
        }
        const arrowEl = edgeEntry?.arrowEl;
        if (arrowEl) {
          if (ef.arrowD) {
            arrowEl.setAttribute("d", ef.arrowD);
            arrowEl.style.fill = ef.stroke;
            arrowEl.style.opacity = String(ef.opacity);
            arrowEl.style.display = "";
          } else {
            arrowEl.style.display = "none";
          }
        }
      }

      for (const nf of frame.nodes) {
        const refs = nodeRefs.current.get(nf.key);
        if (!refs?.boxEl) continue;
        const classes = itemClassesByKey.get(nf.key);
        refs.boxEl.style.transform = `translate3d(${nf.x}px, ${nf.y}px, 0)`;
        refs.boxEl.style.width = `${nf.width}px`;
        refs.boxEl.style.height = `${nf.height}px`;
        refs.boxEl.style.opacity = String(nf.opacity);
        refs.boxEl.style.zIndex = String(nf.zIndex);
        if (refs.currentPhase !== nf.borderPhase && classes) {
          refs.currentPhase = nf.borderPhase;
          refs.boxEl.className = `absolute left-0 top-0 ${nf.borderPhase === "from" ? classes.fromClassName : classes.toClassName}`;
          if (refs.borderSvgEl) {
            const nextStroke =
              nf.borderPhase === "from"
                ? classes.fromBorderStrokeClass
                : classes.toBorderStrokeClass;
            refs.borderSvgEl.setAttribute(
              "class",
              getDashedNodeBorderClassName(nextStroke),
            );
            refs.borderSvgEl.style.display = nextStroke ? "" : "none";
          }
        }
        if (refs.fromContentEl) {
          refs.fromContentEl.style.opacity = String(nf.fromContentOpacity);
        }
        if (refs.toContentEl) {
          refs.toContentEl.style.opacity = String(nf.toContentOpacity);
        }
      }
    };

    const initialFrame = evaluateHierarchyTransitionFrame(plan, 0);
    latestFrameRef.current = { plan, frame: initialFrame };
    applyFrame(initialFrame);

    const tick = (now: number) => {
      if (cancelled) return;
      const elapsed = now - startTime;
      const frame = evaluateHierarchyTransitionFrame(plan, elapsed);
      latestFrameRef.current = { plan, frame };
      applyFrame(frame);

      if (frame.done) {
        void setViewport(plan.toViewport, { duration: 0 });
        onComplete(plan);
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [itemClassesByKey, latestFrameRef, onComplete, plan, setViewport]);

  const getOrCreateDomRefs = (key: string): NodeDomRefs => {
    let entry = nodeRefs.current.get(key);
    if (!entry) {
      entry = {
        boxEl: null,
        borderSvgEl: null,
        fromContentEl: null,
        toContentEl: null,
        fromClassName: "",
        toClassName: "",
        currentPhase: null,
      };
      nodeRefs.current.set(key, entry);
    }
    return entry;
  };

  const getOrCreateEdgeDomRefs = (key: string): EdgeDomRefs => {
    let entry = edgeRefs.current.get(key);
    if (!entry) {
      entry = { shaftEl: null, arrowEl: null };
      edgeRefs.current.set(key, entry);
    }
    return entry;
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-4 overflow-hidden"
    >
      <div
        ref={worldRef}
        className="absolute left-0 top-0 origin-top-left will-change-transform"
        style={{
          transform: `translate3d(${plan.fromViewport.x}px, ${plan.fromViewport.y}px, 0) scale(${plan.fromViewport.zoom})`,
        }}
      >
        <svg
          className="pointer-events-none absolute left-0 top-0 overflow-visible"
          width={1}
          height={1}
        >
          {plan.edges.map((edge) => (
            <g key={edge.key}>
              <path
                ref={(el) => {
                  getOrCreateEdgeDomRefs(edge.key).shaftEl = el;
                }}
                fill="none"
                strokeLinecap="round"
              />
              <path
                ref={(el) => {
                  getOrCreateEdgeDomRefs(edge.key).arrowEl = el;
                }}
                fill="none"
                stroke="none"
                style={{ display: "none" }}
              />
            </g>
          ))}
        </svg>

        {plan.nodes.map((item) => {
          const classes = itemClassesByKey.get(item.key);
          const resolvedFromClass = classes?.fromClassName ?? "";
          const hasDashedBorder = Boolean(
            classes?.fromBorderStrokeClass || classes?.toBorderStrokeClass,
          );

          return (
            <div
              key={item.key}
              ref={(el) => {
                getOrCreateDomRefs(item.key).boxEl = el;
              }}
              className={`absolute left-0 top-0 ${resolvedFromClass}`}
              style={{
                width: item.fromBox.width,
                height: item.fromBox.height,
                transform: `translate3d(${item.fromBox.cx - item.fromBox.width / 2}px, ${item.fromBox.cy - item.fromBox.height / 2}px, 0)`,
              }}
            >
              <div className="pointer-events-none relative size-full overflow-hidden rounded-[calc(var(--radius-lg)-1px)]">
                {item.fromNode && (
                  <div
                    ref={(el) => {
                      getOrCreateDomRefs(item.key).fromContentEl = el;
                    }}
                    className="pointer-events-none absolute left-0 top-0 flex flex-col"
                    style={resolveCardInteriorSize(item.fromNode)}
                  >
                    {renderCardReadOnlyContent(item.fromNode)}
                  </div>
                )}

                {item.toNode && (
                  <div
                    ref={(el) => {
                      getOrCreateDomRefs(item.key).toContentEl = el;
                    }}
                    className="pointer-events-none absolute left-0 top-0 flex flex-col"
                    style={{
                      ...resolveCardInteriorSize(item.toNode),
                      opacity: 0,
                    }}
                  >
                    {renderCardReadOnlyContent(item.toNode)}
                  </div>
                )}
              </div>

              {hasDashedBorder && (
                <DashedNodeBorder
                  ref={(el) => {
                    getOrCreateDomRefs(item.key).borderSvgEl = el;
                  }}
                  strokeClassName={classes?.fromBorderStrokeClass ?? null}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
