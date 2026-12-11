/** Custom memoized React Flow node card for Dashkit system and component nodes. */

import { memo, useLayoutEffect, useRef } from "react";
import type { CSSProperties, MouseEvent } from "react";
import { Handle, Position } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import {
  Box,
  ChevronDown,
  ChevronRight,
  Layers,
  Loader2,
} from "lucide-react";
import {
  BaseNode,
  BaseNodeContent,
  BaseNodeHeader,
  BaseNodeHeaderTitle,
} from "@/components/base/base-node";
import { SingleLineTags } from "@/components/nodes/single-line-tags";
import { Badge } from "@/components/ui/badge";
import { EDGE_SWEEP_CYCLE_MS, ENABLE_EDGE_ANIMATIONS } from "@/constants/layout";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { CockpitFlowNode } from "@/types/canvas";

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
    pulseWithEdgeSweep = false,
  } = data;

  const rootNodeRef = useRef<HTMLDivElement>(null);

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
  const isRootCard = isSystem || isFocusedSubtreeRoot;
  const shouldPulseBorder = Boolean(
    ENABLE_EDGE_ANIMATIONS && isRootCard && pulseWithEdgeSweep && entranceReady,
  );
  useLayoutEffect(() => {
    const el = rootNodeRef.current;
    if (!el) return;
    if (shouldPulseBorder) {
      el.style.animationDelay = `${-Math.round(performance.now() % EDGE_SWEEP_CYCLE_MS)}ms`;
    } else {
      el.style.removeProperty("animation-delay");
    }
  }, [shouldPulseBorder, entranceKey]);
  const baseBorderColor = selected
    ? "var(--selection-accent)"
    : ghostState === "deleted"
      ? "color-mix(in oklch, var(--destructive) 80%, transparent)"
      : ghostState === "modified"
        ? "rgb(245 158 11 / 0.8)"
        : ghostState === "proposed"
          ? "rgb(16 185 129 / 0.8)"
          : isFocusTarget
            ? "color-mix(in oklch, var(--foreground) 85%, transparent)"
            : selectionHighlighted
              ? "var(--selection-accent)"
              : highlighted
                ? "color-mix(in oklch, var(--foreground) 25%, transparent)"
                : "color-mix(in oklch, var(--primary) 45%, transparent)";
  const rootPulseStyle:
    | (CSSProperties & Record<"--dashkit-root-base-border", string>)
    | undefined = shouldPulseBorder
    ? {
        "--dashkit-root-base-border": baseBorderColor,
      }
    : undefined;
  const showRootNodeCount = isSystem && internalChildCount > 0;
  const showArchDrilldown =
    diagramView === "architecture" &&
    !isSystem &&
    !isFocusedSubtreeRoot &&
    internalChildCount > 0;
  const showArchReturn =
    diagramView === "architecture" &&
    isFocusedSubtreeRoot &&
    internalChildCount > 0;
  const showCollapseControl =
    diagramView !== "architecture" &&
    !isSystem &&
    (hasChildren || node.collapsed || hiddenDescendantCount > 0);
  const countTooltip =
    directChildCount > 0 && directChildCount !== internalChildCount
      ? `${directChildCount} direct, ${internalChildCount} total nodes`
      : `${internalChildCount} node${internalChildCount === 1 ? "" : "s"}`;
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
    setSelectedNodeId(node.id);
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
          ref={rootNodeRef}
          style={rootPulseStyle}
          className={cn(
            "flex select-none flex-col rounded-lg border border-border bg-card text-card-foreground shadow-xs ring-0 transition-all hover:ring-0",
            isRootCard ? "h-[204px] w-[352px]" : "h-[136px] w-[280px]",
            isRootCard &&
              !selected &&
              !isFocusTarget &&
              !selectionHighlighted &&
              !ghostState &&
              "border-primary/45 shadow-sm",
            highlighted &&
              !isFocusTarget &&
              !selected &&
              !selectionHighlighted &&
              !ghostState &&
              "border-foreground/25 shadow-xs",
            selectionHighlighted &&
              !selected &&
              !isFocusTarget &&
              !ghostState &&
              "border-blue-500/65 shadow-sm dark:border-blue-400/65",
            isFocusTarget &&
              !selected &&
              !ghostState &&
              "border-foreground/85 shadow-md",
            selected &&
              ghostState !== "proposed" &&
              "border-blue-500 in-[.selected]:border-blue-500 shadow-md dark:border-blue-400 dark:in-[.selected]:border-blue-400",
            dimmed && (selected ? "opacity-75" : "opacity-40"),
            ghostState === "proposed" &&
              (selected
                ? "border-emerald-500 bg-emerald-500/8 shadow-md dark:border-emerald-400"
                : "border-emerald-500/80 bg-emerald-500/5 dark:border-emerald-500/80"),
            ghostState === "modified" &&
              "border-dashed border-amber-500/80 dark:border-amber-500/80",
            ghostState === "deleted" &&
              "border-dashed border-destructive/80 bg-destructive/5 opacity-65 dark:border-destructive/80",
            shouldPulseBorder && "dashkit-root-border-pulse",
          )}
        >
          <BaseNodeHeader
            className={cn(
              "mb-0 shrink-0 gap-2 border-b border-border/60",
              isRootCard ? "px-4 py-3.5" : "px-3 py-2.5",
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span
                className={cn(
                  "flex shrink-0 items-center justify-center rounded-md",
                  isRootCard ? "size-7" : "size-6",
                  isSystem
                    ? "bg-primary/12 text-primary"
                    : "bg-muted text-foreground/80",
                )}
              >
                {isSystem ? (
                  <Layers
                    className={isRootCard ? "size-4" : "size-3.5"}
                    aria-hidden="true"
                  />
                ) : (
                  <Box
                    className={isRootCard ? "size-4" : "size-3.5"}
                    aria-hidden="true"
                  />
                )}
              </span>
              <BaseNodeHeaderTitle
                className={cn(
                  "truncate leading-tight font-semibold text-foreground",
                  isRootCard ? "text-base" : "text-sm",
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

              {showRootNodeCount && (
                <span
                  aria-label={countTooltip}
                  title={countTooltip}
                  className="inline-flex h-5 items-center rounded-md border border-border bg-muted/70 px-1.5 text-[10px] font-medium tabular-nums text-muted-foreground"
                >
                  {internalChildCount}
                </span>
              )}

              {showArchDrilldown && (
                <button
                  type="button"
                  onClick={handleDrillDown}
                  onDoubleClick={handleStopDoubleClick}
                  aria-label={`Expand subtree (${countTooltip})`}
                  title={`Expand subtree (${countTooltip})`}
                  className="nodrag nopan inline-flex h-5 cursor-pointer items-center rounded-md border border-border bg-muted/70 px-1.5 text-[10px] font-medium tabular-nums text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  <span>{internalChildCount}</span>
                </button>
              )}

              {showArchReturn && (
                <button
                  type="button"
                  onClick={handleReturnToParent}
                  onDoubleClick={handleStopDoubleClick}
                  aria-label={`Return to ${parentFocusName ?? "parent"} (${countTooltip})`}
                  title={`Return to ${parentFocusName ?? "parent"} (${countTooltip})`}
                  className="nodrag nopan inline-flex h-5 cursor-pointer items-center rounded-md border border-border bg-muted/70 px-1.5 text-[10px] font-medium tabular-nums text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  <span>{internalChildCount}</span>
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

          <BaseNodeContent
            className={cn(
              "flex min-h-0 flex-1 flex-col justify-between overflow-hidden",
              isRootCard ? "gap-3 px-4 py-3.5" : "gap-2 px-3 py-2.5",
            )}
          >
            {hasDescription ? (
              <p
                className={cn(
                  isRootCard
                    ? "line-clamp-4 text-[13px] leading-relaxed"
                    : "line-clamp-2 text-xs leading-relaxed",
                  "text-muted-foreground",
                )}
              >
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

            <SingleLineTags tags={node.tags} isExpandedWidth={isRootCard} />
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
