/** Zero-rerender world-space rAF overlay driving 700ms bidirectional Components transitions. */

import { useLayoutEffect, useMemo, useRef } from "react";
import type { RefObject } from "react";
import { useReactFlow } from "@xyflow/react";
import { Box, Check, X } from "lucide-react";
import { CockpitNodeCardContent } from "@/components/nodes/cockpit-node-card-content";
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import { evaluateArchTransitionFrame } from "@/lib/canvas/arch-transition";
import type {
  ArchTransitionFrame,
  ArchTransitionNodeItem,
  ArchTransitionPlan,
} from "@/lib/canvas/arch-transition";
import {
  getCockpitCardFrameClasses,
  getSatelliteFrameClasses,
  getSatelliteInnerFillClasses,
} from "@/lib/canvas/focus";
import { cn } from "@/lib/utils";
import type { CockpitFlowNode, MiniSatelliteFlowNode } from "@/types/canvas";

interface ArchTransitionLayerProps {
  plan: ArchTransitionPlan;
  latestFrameRef: RefObject<{
    plan: ArchTransitionPlan;
    frame: ArchTransitionFrame;
  } | null>;
  onComplete: (plan: ArchTransitionPlan) => void;
}

interface NodeDomRefs {
  boxEl: HTMLDivElement | null;
  fromContentEl: HTMLDivElement | null;
  toContentEl: HTMLDivElement | null;
  iconEl: HTMLDivElement | null;
  fromClassName: string;
  toClassName: string;
  currentPhase: "from" | "to" | null;
}

function resolveItemFrameClass(
  node: CockpitFlowNode | MiniSatelliteFlowNode | null,
  fallback: string,
): string {
  if (!node) return fallback;
  if (node.type === "cockpit") {
    const {
      node: graphNode,
      isFocusedSubtreeRoot = false,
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
        isAncestor,
        selected: Boolean(node.selected),
        isFocusTarget,
        selectionHighlighted,
        highlighted,
        ghostState,
      }),
      "overflow-hidden text-base transition-colors duration-300",
    );
  }

  return cn(
    getSatelliteFrameClasses({
      ghostState: node.data.ghostState,
      isSelectionTarget: Boolean(node.data.isSelectionTarget),
      selectionHighlighted: Boolean(node.data.selectionHighlighted),
      highlighted: Boolean(node.data.highlighted),
      subtleSelectionHighlighted: Boolean(node.data.subtleSelectionHighlighted),
      subtleHighlighted: Boolean(node.data.subtleHighlighted),
    }),
    "size-auto transition-colors duration-300",
  );
}

function resolveCardInteriorSize(node: CockpitFlowNode): {
  width: number;
  height: number;
} {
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
  const showStagedActions = ghostState !== null && Boolean(stagedChangeId);

  return (
    <CockpitNodeCardContent
      node={graphNode}
      isRootCard={isRootCard}
      isTopRoot={isTopRoot}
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

function resolveSatelliteInfo(item: ArchTransitionNodeItem): {
  showIcon: boolean;
  isOverflow: boolean;
  overflowCount: number;
  fillClass: string;
} {
  const satNode =
    item.toNode?.type === "miniSatellite"
      ? item.toNode
      : item.fromNode?.type === "miniSatellite"
        ? item.fromNode
        : null;
  const cardNode =
    item.fromNode?.type === "cockpit"
      ? item.fromNode
      : item.toNode?.type === "cockpit"
        ? item.toNode
        : null;

  if (satNode) {
    const overflowCount = satNode.data.overflowCount ?? 0;
    const isOverflow = overflowCount > 0;
    return {
      showIcon: true,
      isOverflow,
      overflowCount,
      fillClass: getSatelliteInnerFillClasses({
        isOverflow,
        isSelectionTarget: Boolean(satNode.data.isSelectionTarget),
        ghostState: satNode.data.ghostState,
      }),
    };
  }

  if (
    cardNode &&
    (item.kind === "card-to-satellite" || item.kind === "satellite-to-card")
  ) {
    return {
      showIcon: true,
      isOverflow: false,
      overflowCount: 0,
      fillClass: getSatelliteInnerFillClasses({
        isOverflow: false,
        isSelectionTarget: Boolean(cardNode.selected),
        ghostState: cardNode.data.ghostState,
      }),
    };
  }

  return {
    showIcon: false,
    isOverflow: false,
    overflowCount: 0,
    fillClass: "",
  };
}

/** Render and drive the world-space rAF stage for an active Architecture scope transition. */
export function ArchTransitionLayer({
  plan,
  latestFrameRef,
  onComplete,
}: ArchTransitionLayerProps) {
  const { setViewport } = useReactFlow();
  const worldRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Map<string, NodeDomRefs>>(new Map());
  const edgeRefs = useRef<Map<string, SVGPathElement | null>>(new Map());

  const itemClassesByKey = useMemo(() => {
    const map = new Map<
      string,
      { fromClassName: string; toClassName: string }
    >();
    for (const item of plan.nodes) {
      const fromClass = resolveItemFrameClass(item.fromNode, "");
      const toClass = resolveItemFrameClass(item.toNode, fromClass);
      map.set(item.key, {
        fromClassName: fromClass || toClass,
        toClassName: toClass || fromClass,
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
        const pathEl = edgeRefs.current.get(ef.key);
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
        }
        if (refs.fromContentEl) {
          refs.fromContentEl.style.opacity = String(nf.fromContentOpacity);
        }
        if (refs.toContentEl) {
          refs.toContentEl.style.opacity = String(nf.toContentOpacity);
        }
        if (refs.iconEl) {
          refs.iconEl.style.opacity = String(nf.iconOpacity);
          refs.iconEl.style.transform = `scale(${nf.iconScale})`;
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
        fromContentEl: null,
        toContentEl: null,
        iconEl: null,
        fromClassName: "",
        toClassName: "",
        currentPhase: null,
      };
      nodeRefs.current.set(key, entry);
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
            <path
              key={edge.key}
              ref={(el) => {
                edgeRefs.current.set(edge.key, el);
              }}
              fill="none"
              strokeLinecap="round"
            />
          ))}
        </svg>

        {plan.nodes.map((item) => {
          const classes = itemClassesByKey.get(item.key);
          const resolvedFromClass = classes?.fromClassName ?? "";
          const satInfo = resolveSatelliteInfo(item);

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
              {item.fromNode?.type === "cockpit" && (
                <div
                  ref={(el) => {
                    getOrCreateDomRefs(item.key).fromContentEl = el;
                  }}
                  className="pointer-events-none absolute left-0 top-0 flex flex-col"
                  style={
                    item.kind === "card-to-card"
                      ? {
                          width: resolveCardInteriorSize(item.fromNode).width,
                          height: "100%",
                        }
                      : resolveCardInteriorSize(item.fromNode)
                  }
                >
                  {renderCardReadOnlyContent(item.fromNode)}
                </div>
              )}

              {item.toNode?.type === "cockpit" && (
                <div
                  ref={(el) => {
                    getOrCreateDomRefs(item.key).toContentEl = el;
                  }}
                  className="pointer-events-none absolute left-0 top-0 flex flex-col"
                  style={
                    item.kind === "card-to-card"
                      ? {
                          width: resolveCardInteriorSize(item.toNode).width,
                          height: "100%",
                          opacity: 0,
                        }
                      : {
                          ...resolveCardInteriorSize(item.toNode),
                          opacity: 0,
                        }
                  }
                >
                  {renderCardReadOnlyContent(item.toNode)}
                </div>
              )}

              {satInfo.showIcon && (
                <div
                  ref={(el) => {
                    getOrCreateDomRefs(item.key).iconEl = el;
                  }}
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                  style={{ opacity: 0 }}
                >
                  <span className={satInfo.fillClass}>
                    {satInfo.isOverflow ? (
                      `+${satInfo.overflowCount}`
                    ) : (
                      <Box className="size-3.5" aria-hidden="true" />
                    )}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
