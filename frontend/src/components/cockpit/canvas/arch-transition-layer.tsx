import { useLayoutEffect, useMemo, useRef } from "react";
import type { RefObject } from "react";
import { useReactFlow } from "@xyflow/react";
import { Check, X } from "lucide-react";
import { CockpitNodeCardContent } from "@/components/nodes/cockpit-node-card-content";
import { DashedNodeBorder } from "@/components/nodes/dashed-node-border";
import {
  ANCESTOR_NODE_HEIGHT,
  ANCESTOR_NODE_WIDTH,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import { evaluateArchTransitionFrame } from "@/lib/canvas/arch-transition";
import type {
  ArchTransitionFrame,
  ArchTransitionPlan,
} from "@/lib/canvas/arch-transition";
import {
  getCockpitCardFrameClasses,
  getCockpitGhostBorderStrokeClass,
  getDashedNodeBorderClassName,
} from "@/lib/canvas/focus";
import { cn } from "@/lib/utils";
import type { CockpitFlowNode } from "@/types/canvas";

interface ArchTransitionLayerProps {
  plan: ArchTransitionPlan;
  latestFrameRef: RefObject<{
    plan: ArchTransitionPlan;
    frame: ArchTransitionFrame;
  } | null>;
  onComplete: (plan: ArchTransitionPlan) => void;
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
  node: CockpitFlowNode | null,
  fallback: string,
): string {
  if (!node) return fallback;
  const {
    node: graphNode,
    isFocusedSubtreeRoot = false,
    isFlowFocusCenter = false,
    isAncestor = false,
    ghostState,
    highlighted = false,
    selectionHighlighted = false,
    isFocusTarget = false,
  } = node.data;
  const isRootCard =
    (!isAncestor && !graphNode.parentId) || isFocusedSubtreeRoot;
  return cn(
    getCockpitCardFrameClasses({
      isRootCard,
      isFlowFocusCenter,
      isAncestor,
      selected: Boolean(node.selected),
      isFocusTarget,
      selectionHighlighted,
      highlighted,
      ghostState,
    }),
    "text-base transition-colors duration-300",
  );
}

function resolveItemBorderStrokeClass(
  node: CockpitFlowNode | null,
): string | null {
  if (!node) return null;
  return getCockpitGhostBorderStrokeClass(node.data.ghostState);
}

function resolveCardInteriorSize(node: CockpitFlowNode): {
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

function renderCardReadOnlyContent(node: CockpitFlowNode) {
  const {
    node: graphNode,
    isFocusedSubtreeRoot = false,
    isAncestor = false,
    internalChildCount = 0,
    isRunning = false,
    ghostState,
    stagedChangeId = null,
  } = node.data;
  const isTopRoot = !graphNode.parentId;
  const isRootCard = (!isAncestor && isTopRoot) || isFocusedSubtreeRoot;
  const showCountBadge = internalChildCount > 0;
  const showStagedActions =
    !isAncestor && ghostState !== null && Boolean(stagedChangeId);

  return (
    <CockpitNodeCardContent
      node={graphNode}
      isRootCard={isRootCard}
      isTopRoot={isTopRoot}
      compactHeaderOnly={isAncestor}
      isRunning={isRunning}
      ghostState={ghostState}
      hasEndActions={showStagedActions}
      headerActions={
        showCountBadge ? (
          <span className="inline-flex h-5 items-center rounded-md border border-border bg-muted/70 px-1.5 text-[10px] font-medium tabular-nums text-muted-foreground">
            {internalChildCount}
          </span>
        ) : undefined
      }
      footerActions={
        showStagedActions ? (
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <span className="inline-flex size-5 items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
              <Check className="size-3" />
            </span>
            <span className="inline-flex size-5 items-center justify-center rounded-md border border-destructive/40 bg-destructive/10 text-destructive">
              <X className="size-3" />
            </span>
          </div>
        ) : undefined
      }
    />
  );
}

export function ArchTransitionLayer({
  plan,
  latestFrameRef,
  onComplete,
}: ArchTransitionLayerProps) {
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

    const applyFrame = (frame: ArchTransitionFrame) => {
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

    const initialFrame = evaluateArchTransitionFrame(plan, 0);
    latestFrameRef.current = { plan, frame: initialFrame };
    applyFrame(initialFrame);

    const tick = (now: number) => {
      if (cancelled) return;
      const elapsed = now - startTime;
      const frame = evaluateArchTransitionFrame(plan, elapsed);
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
