/** Custom memoized React Flow node card for Dashkit system and component nodes. */

import { memo, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, MouseEvent } from "react";
import { Handle, Position } from "@xyflow/react";
import type { Node, NodeProps } from "@xyflow/react";
import {
  ChevronDown,
  ChevronRight,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
} from "lucide-react";
import {
  BaseNode,
  BaseNodeContent,
  BaseNodeHeader,
  BaseNodeHeaderTitle,
} from "@/components/base/base-node";
import { BoxIcon } from "@/components/ui/box";
import type { BoxIconHandle } from "@/components/ui/box";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { CockpitNodeData } from "@/types/cockpit";

type CockpitFlowNode = Node<CockpitNodeData, "cockpit">;

function SingleLineTags({ tags }: { tags: string[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const overflowRef = useRef<HTMLSpanElement>(null);
  const [visibleCount, setVisibleCount] = useState<number>(tags.length);

  useLayoutEffect(() => {
    if (tags.length === 0) return;

    const measure = () => {
      const container = containerRef.current;
      const measureRow = measureRef.current;
      if (!container || !measureRow) return;

      const available = container.clientWidth;
      if (available <= 0) {
        setVisibleCount(tags.length);
        return;
      }

      const gap = 4;
      const tagEls = Array.from(
        measureRow.querySelectorAll<HTMLElement>("[data-tag-measure]"),
      );
      const overflowWidth = overflowRef.current?.offsetWidth ?? 28;

      let totalWidth = 0;
      for (let i = 0; i < tagEls.length; i += 1) {
        totalWidth += (i > 0 ? gap : 0) + tagEls[i].offsetWidth;
      }

      if (totalWidth <= available) {
        setVisibleCount(tags.length);
        return;
      }

      let usedWidth = 0;
      let count = 0;
      for (let i = 0; i < tagEls.length; i += 1) {
        const nextWidth = (i > 0 ? gap : 0) + tagEls[i].offsetWidth;
        if (usedWidth + nextWidth + gap + overflowWidth <= available) {
          usedWidth += nextWidth;
          count += 1;
        } else {
          break;
        }
      }

      setVisibleCount(Math.max(1, count));
    };

    measure();

    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) {
        measure();
      }
    });

    return () => {
      cancelled = true;
    };
  }, [tags]);

  if (tags.length === 0) return null;

  const clampedVisible = Math.min(Math.max(1, visibleCount), tags.length);
  const shownTags = tags.slice(0, clampedVisible);
  const hiddenTags = tags.slice(clampedVisible);
  const singleTruncatedTag = shownTags.length === 1 && hiddenTags.length > 0;

  return (
    <div ref={containerRef} className="relative h-4 shrink-0 overflow-hidden">
      <div
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute top-0 left-0 flex flex-nowrap items-center gap-1 whitespace-nowrap"
      >
        {tags.map((tag) => (
          <span key={tag} data-tag-measure="" className="inline-flex shrink-0">
            <Badge
              variant="secondary"
              className="h-4 shrink-0 px-1.5 text-[10px] font-normal"
            >
              {tag}
            </Badge>
          </span>
        ))}
        <span ref={overflowRef} className="inline-flex shrink-0">
          <Badge
            variant="outline"
            className="h-4 shrink-0 px-1.5 text-[10px] font-normal"
          >
            +{tags.length}
          </Badge>
        </span>
      </div>

      <div className="flex h-4 flex-nowrap items-center gap-1 overflow-hidden">
        {shownTags.map((tag) => (
          <Badge
            key={tag}
            variant="secondary"
            className={cn(
              "h-4 px-1.5 text-[10px] font-normal",
              singleTruncatedTag ? "min-w-0 max-w-full shrink" : "shrink-0",
            )}
            title={tag}
          >
            <span className={cn(singleTruncatedTag && "truncate")}>{tag}</span>
          </Badge>
        ))}
        {hiddenTags.length > 0 && (
          <Badge
            variant="outline"
            className="h-4 shrink-0 px-1.5 text-[10px] font-normal text-muted-foreground"
            title={hiddenTags.join(", ")}
          >
            +{hiddenTags.length}
          </Badge>
        )}
      </div>
    </div>
  );
}

function CockpitNodeInner({ data, selected }: NodeProps<CockpitFlowNode>) {
  const toggleCollapseNode = useCockpitStore(
    (state) => state.toggleCollapseNode,
  );
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const setArchitectureFocusNodeId = useCockpitStore(
    (state) => state.setArchitectureFocusNodeId,
  );

  const {
    node,
    diagramView = "graph",
    directChildCount = 0,
    internalChildCount = 0,
    isFocusedSubtreeRoot = false,
    parentFocusId = null,
    parentFocusName,
    hiddenDescendantCount,
    hasChildren = false,
    isRunning,
    ghostState,
    layoutDirection,
    highlighted = false,
    selectionHighlighted = false,
    isFocusTarget = false,
    dimmed = false,
    entranceKey,
    entranceReady = true,
    entranceDelayMs = 0,
    entranceDurationMs,
    entranceOffset,
  } = data;

  const boxIconRef = useRef<BoxIconHandle | null>(null);

  const enterStyle: CSSProperties &
    Record<"--dashkit-enter-x" | "--dashkit-enter-y", string> = {
    animationDelay: `${entranceDelayMs}ms`,
    ...(entranceDurationMs !== undefined
      ? { animationDuration: `${entranceDurationMs}ms` }
      : {}),
    "--dashkit-enter-x": `${entranceOffset?.x ?? 0}px`,
    "--dashkit-enter-y": `${entranceOffset?.y ?? 8}px`,
  };

  const isSystem = node.kind === "system";
  const showArchDrilldown =
    diagramView === "architecture" &&
    !isSystem &&
    !isFocusedSubtreeRoot &&
    internalChildCount > 0;
  const showArchReturn =
    diagramView === "architecture" && isFocusedSubtreeRoot;
  const showCollapseControl =
    (diagramView !== "architecture" || isSystem) &&
    (hasChildren || node.collapsed || hiddenDescendantCount > 0);
  const hasDescription = node.description.trim().length > 0;

  const targetPosition =
    layoutDirection === "DOWN" ? Position.Top : Position.Left;
  const sourcePosition =
    layoutDirection === "DOWN" ? Position.Bottom : Position.Right;

  const handleToggleCollapse = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (event.detail > 1) return;
    if (ghostState === "proposed") return;
    void toggleCollapseNode(node.id);
  };

  const handleDrillDown = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (event.detail > 1) return;
    setArchitectureFocusNodeId(node.id);
    if (ghostState !== "proposed") {
      setSelectedNodeId(node.id);
    }
  };

  const handleReturnToParent = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (event.detail > 1) return;
    setArchitectureFocusNodeId(parentFocusId ?? null);
    setSelectedNodeId(parentFocusId ?? "system");
  };

  const handleStopDoubleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
  };

  return (
    <>
      <Handle
        type="target"
        position={targetPosition}
        isConnectable={false}
        isConnectableStart={false}
        isConnectableEnd={false}
        aria-hidden="true"
        className="!pointer-events-none !size-0 !min-h-0 !min-w-0 !border-0 !bg-transparent !opacity-0"
      />
      <div
        key={entranceKey}
        className={entranceReady ? "dashkit-node-enter" : "opacity-0"}
        style={entranceReady ? enterStyle : undefined}
      >
        <BaseNode
          onMouseEnter={() => {
            if (!isSystem) boxIconRef.current?.startAnimation();
          }}
          onMouseLeave={() => {
            if (!isSystem) boxIconRef.current?.stopAnimation();
          }}
          className={cn(
            "flex h-[136px] w-[280px] select-none flex-col rounded-lg border-border bg-card text-card-foreground shadow-xs transition-all",
            (isSystem || isFocusedSubtreeRoot) &&
              !selected &&
              !isFocusTarget &&
              !selectionHighlighted &&
              "border-primary/45 shadow-sm",
            highlighted &&
              !isFocusTarget &&
              !selected &&
              !selectionHighlighted &&
              "border-foreground/25 shadow-xs",
            selectionHighlighted &&
              !selected &&
              !isFocusTarget &&
              "border-blue-500/65 ring-1 ring-blue-500/20 shadow-sm dark:border-blue-400/65 dark:ring-blue-400/20",
            isFocusTarget &&
              !selected &&
              "border-foreground/85 ring-1 ring-foreground/25 shadow-md",
            selected &&
              "border-blue-500 in-[.selected]:border-blue-500 ring-2 hover:ring-2 ring-blue-500/35 shadow-md dark:border-blue-400 dark:in-[.selected]:border-blue-400 dark:ring-blue-400/30",
            dimmed && (selected ? "opacity-75" : "opacity-40"),
            ghostState === "proposed" &&
              "border-dashed border-emerald-500/80 bg-emerald-500/5",
            ghostState === "modified" &&
              "border-dashed border-amber-500/80 ring-2 ring-amber-500/20",
            ghostState === "deleted" &&
              "border-dashed border-destructive/80 bg-destructive/5 opacity-65",
          )}
        >
          <BaseNodeHeader className="mb-0 shrink-0 gap-2 border-b border-border/60 px-3 py-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-md",
                  isSystem
                    ? "bg-primary/12 text-primary"
                    : "bg-muted text-foreground/80",
                )}
              >
                {isSystem ? (
                  <Layers className="size-3.5" aria-hidden="true" />
                ) : (
                  <BoxIcon
                    ref={boxIconRef}
                    size={14}
                    className="inline-flex items-center justify-center"
                    aria-hidden="true"
                  />
                )}
              </span>
              <BaseNodeHeaderTitle
                className={cn(
                  "truncate text-sm leading-tight font-semibold text-foreground",
                  ghostState === "deleted" &&
                    "line-through text-muted-foreground",
                )}
                title={node.name}
              >
                {node.name}
              </BaseNodeHeaderTitle>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {isRunning && (
                <Loader2
                  className="size-3.5 animate-spin text-primary"
                  aria-label="Agent running"
                />
              )}

              {ghostState === "proposed" && (
                <Badge
                  variant="outline"
                  className="h-4 border-emerald-500/50 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
                >
                  Proposed
                </Badge>
              )}

              {ghostState === "modified" && (
                <Badge
                  variant="outline"
                  className="h-4 border-amber-500/50 bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
                >
                  Modified
                </Badge>
              )}

              {ghostState === "deleted" && (
                <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                  Remove?
                </Badge>
              )}

              {showArchDrilldown && (
                <button
                  type="button"
                  onClick={handleDrillDown}
                  onDoubleClick={handleStopDoubleClick}
                  aria-label={
                    directChildCount > 0 && directChildCount !== internalChildCount
                      ? `Expand subtree (${directChildCount} direct, ${internalChildCount} total)`
                      : `Expand subtree (${internalChildCount} component${internalChildCount === 1 ? "" : "s"})`
                  }
                  title={
                    directChildCount > 0 && directChildCount !== internalChildCount
                      ? `Expand subtree (${directChildCount} direct, ${internalChildCount} total)`
                      : `Expand subtree (${internalChildCount} component${internalChildCount === 1 ? "" : "s"})`
                  }
                  className="nodrag nopan inline-flex h-5 cursor-pointer items-center gap-0.5 rounded-md border border-border bg-muted/70 px-1.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  <Maximize2 className="size-2.5" aria-hidden="true" />
                  <span>+{internalChildCount}</span>
                </button>
              )}

              {showArchReturn && (
                <button
                  type="button"
                  onClick={handleReturnToParent}
                  onDoubleClick={handleStopDoubleClick}
                  aria-label={`Return to ${parentFocusName ?? "parent"}`}
                  title={`Return to ${parentFocusName ?? "parent"}`}
                  className="nodrag nopan inline-flex h-5 cursor-pointer items-center gap-0.5 rounded-md border border-border bg-muted/70 px-1.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  <Minimize2 className="size-2.5" aria-hidden="true" />
                </button>
              )}

              {showCollapseControl && (
                <button
                  type="button"
                  onClick={handleToggleCollapse}
                  onDoubleClick={handleStopDoubleClick}
                  disabled={ghostState === "proposed"}
                  aria-label={
                    node.collapsed ? "Expand subtree" : "Collapse subtree"
                  }
                  title={node.collapsed ? "Expand subtree" : "Collapse subtree"}
                  className={cn(
                    "nodrag nopan inline-flex h-5 items-center gap-0.5 rounded-md border border-border bg-muted/70 px-1 text-[10px] font-medium text-muted-foreground transition-colors",
                    ghostState !== "proposed" &&
                      "cursor-pointer hover:bg-accent hover:text-accent-foreground",
                    ghostState === "proposed" && "cursor-not-allowed opacity-50",
                  )}
                >
                  {node.collapsed ? (
                    <ChevronRight className="size-3" />
                  ) : (
                    <ChevronDown className="size-3" />
                  )}
                  {node.collapsed && hiddenDescendantCount > 0 && (
                    <span>+{hiddenDescendantCount}</span>
                  )}
                </button>
              )}
            </div>
          </BaseNodeHeader>

          <BaseNodeContent className="flex min-h-0 flex-1 flex-col justify-between gap-2 overflow-hidden px-3 py-2.5">
            {hasDescription ? (
              <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                {node.description}
              </p>
            ) : (
              <span
                className="text-[11px] italic text-muted-foreground/50"
                aria-hidden="true"
              >
                No description yet
              </span>
            )}

            <SingleLineTags tags={node.tags} />
          </BaseNodeContent>
        </BaseNode>
      </div>

      <Handle
        type="source"
        position={sourcePosition}
        isConnectable={false}
        isConnectableStart={false}
        isConnectableEnd={false}
        aria-hidden="true"
        className="!pointer-events-none !size-0 !min-h-0 !min-w-0 !border-0 !bg-transparent !opacity-0"
      />
    </>
  );
}

export const CockpitNode = memo(CockpitNodeInner);
CockpitNode.displayName = "CockpitNode";
