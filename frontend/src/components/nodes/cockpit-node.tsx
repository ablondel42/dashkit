/** Custom memoized React Flow node card for Dashkit system and component nodes. */

import { memo, useState } from "react";
import type { CSSProperties, MouseEvent } from "react";
import { Handle, Position } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import {
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  Layers,
  Loader2,
  X,
} from "lucide-react";
import {
  BaseNode,
  BaseNodeContent,
  BaseNodeHeader,
  BaseNodeHeaderTitle,
} from "@/components/base/base-node";
import { SingleLineTags } from "@/components/nodes/single-line-tags";
import { Badge } from "@/components/ui/badge";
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
  const acceptStagedChange = useCockpitStore(
    (state) => state.acceptStagedChange,
  );
  const setStagedStatus = useCockpitStore((state) => state.setStagedStatus);
  const [pendingDecision, setPendingDecision] = useState<
    "accepted" | "rejected" | null
  >(null);

  const {
    node,
    diagramView = "graph",
    directChildCount = 0,
    internalChildCount = 0,
    isFocusedSubtreeRoot = false,
    isAncestor = false,
    parentFocusId = null,
    parentFocusName,
    hiddenDescendantCount,
    hasChildren = false,
    isRunning,
    ghostState,
    stagedChangeId = null,
    layoutDirection,
    highlighted = false,
    selectionHighlighted = false,
    isFocusTarget = false,
    entranceKey,
    entranceReady = true,
    entranceDelayMs = 0,
    entranceDurationMs,
    entranceOffset,
  } = data;

  const enterStyle: CSSProperties &
    Record<"--dashkit-enter-x" | "--dashkit-enter-y", string> = {
    animationDelay: `${entranceDelayMs}ms`,
    ...(entranceDurationMs !== undefined
      ? { animationDuration: `${entranceDurationMs}ms` }
      : {}),
    "--dashkit-enter-x": `${entranceOffset?.x ?? 0}px`,
    "--dashkit-enter-y": `${entranceOffset?.y ?? 8}px`,
  };

  const isTopRoot = !node.parentId;
  const isRootCard = (!isAncestor && isTopRoot) || isFocusedSubtreeRoot;
  const showRootNodeCount = !isAncestor && isTopRoot && internalChildCount > 0;
  const showArchDrilldown =
    diagramView === "architecture" &&
    !isAncestor &&
    !isTopRoot &&
    !isFocusedSubtreeRoot &&
    internalChildCount > 0;
  const showArchReturn =
    diagramView === "architecture" &&
    isFocusedSubtreeRoot &&
    internalChildCount > 0;
  const showArchAncestorJump =
    diagramView === "architecture" && isAncestor && internalChildCount > 0;
  const showCollapseControl =
    diagramView !== "architecture" &&
    !isTopRoot &&
    (hasChildren || node.collapsed || hiddenDescendantCount > 0);
  const showStagedActions = ghostState !== null && Boolean(stagedChangeId);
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
    setSelectedNodeId(node.id, { focusCanvas: true });
  };

  const handleReturnToParent = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (event.detail > 1) return;
    const targetId = parentFocusId ?? null;
    setArchitectureFocusNodeId(targetId);
    setSelectedNodeId(targetId, { focusCanvas: targetId !== null });
  };

  const handleJumpToAncestor = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (event.detail > 1) return;
    setArchitectureFocusNodeId(isTopRoot ? null : node.id);
    setSelectedNodeId(isTopRoot ? null : node.id, {
      focusCanvas: !isTopRoot,
    });
  };

  const handleStopDoubleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
  };

  const handleStagedDecision = async (
    event: MouseEvent<HTMLButtonElement>,
    decision: "accepted" | "rejected",
  ): Promise<void> => {
    event.stopPropagation();
    if (event.detail > 1) return;
    if (!stagedChangeId || pendingDecision !== null || isRunning) return;
    setPendingDecision(decision);
    try {
      if (decision === "accepted") {
        await acceptStagedChange(stagedChangeId);
      } else {
        await setStagedStatus(stagedChangeId, "rejected");
      }
    } finally {
      setPendingDecision(null);
    }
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
        className="pointer-events-none! size-0! min-h-0! min-w-0! border-0! bg-transparent! opacity-0!"
      />
      <div
        key={entranceKey}
        className={entranceReady ? "dashkit-node-enter" : "opacity-0"}
        style={entranceReady ? enterStyle : undefined}
      >
        <BaseNode
          className={cn(
            "flex select-none flex-col rounded-lg border border-border bg-card text-card-foreground shadow-xs ring-0 transition-all hover:ring-0",
            isRootCard ? "h-51 w-88" : "h-34 w-70",
            isRootCard &&
              !selected &&
              !isFocusTarget &&
              !selectionHighlighted &&
              !ghostState &&
              "border-primary/45 shadow-sm",
            ghostState === "proposed" &&
              "border-dashed border-emerald-500/80 bg-emerald-500/5 dark:border-emerald-500/80",
            ghostState === "modified" &&
              "border-dashed border-amber-500/80 dark:border-amber-500/80",
            ghostState === "deleted" &&
              "border-dashed border-destructive/80 bg-destructive/5 opacity-65 dark:border-destructive/80",
            highlighted &&
              !isFocusTarget &&
              !selected &&
              !selectionHighlighted &&
              !ghostState &&
              "border-foreground/25 shadow-xs",
            selectionHighlighted &&
              !selected &&
              ghostState !== "deleted" &&
              "border-blue-500/75 shadow-sm dark:border-blue-400/75",
            isFocusTarget &&
              !selected &&
              !ghostState &&
              "border-foreground/85 shadow-md",
            selected &&
              ghostState !== "deleted" &&
              "border-blue-500 in-[.selected]:border-blue-500 shadow-md dark:border-blue-400 dark:in-[.selected]:border-blue-400",
            isAncestor &&
              !selected &&
              !selectionHighlighted &&
              !highlighted &&
              !isFocusTarget &&
              "opacity-80 hover:opacity-100",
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
                  isTopRoot
                    ? "bg-primary/12 text-primary"
                    : "bg-muted text-foreground/80",
                )}
              >
                {isTopRoot ? (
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
                <Badge
                  variant="destructive"
                  className="h-4 px-1.5 text-[10px]"
                >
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

              {showArchAncestorJump && (
                <button
                  type="button"
                  onClick={handleJumpToAncestor}
                  onDoubleClick={handleStopDoubleClick}
                  aria-label={`Return to ${node.name} (${countTooltip})`}
                  title={`Return to ${node.name} (${countTooltip})`}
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
                    ghostState === "proposed" &&
                      "cursor-not-allowed opacity-50",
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

            {(node.tags.length > 0 || showStagedActions) && (
              <div className="flex h-5 shrink-0 items-center justify-between gap-2">
                <SingleLineTags
                  tags={node.tags}
                  isExpandedWidth={isRootCard}
                  hasEndActions={showStagedActions}
                  className="min-w-0 flex-1"
                />
                {showStagedActions && (
                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={(event) =>
                        void handleStagedDecision(event, "accepted")
                      }
                      onDoubleClick={handleStopDoubleClick}
                      disabled={pendingDecision !== null || isRunning}
                      aria-label="Accept node"
                      title="Accept"
                      className="nodrag nopan inline-flex size-5 cursor-pointer items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/12 text-emerald-600 transition-colors hover:bg-emerald-500/22 disabled:cursor-not-allowed disabled:opacity-50 dark:text-emerald-400"
                    >
                      {pendingDecision === "accepted" ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <Check className="size-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(event) =>
                        void handleStagedDecision(event, "rejected")
                      }
                      onDoubleClick={handleStopDoubleClick}
                      disabled={pendingDecision !== null || isRunning}
                      aria-label="Reject node"
                      title="Reject"
                      className="nodrag nopan inline-flex size-5 cursor-pointer items-center justify-center rounded-md border border-destructive/40 bg-destructive/10 text-destructive transition-colors hover:bg-destructive/20 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {pendingDecision === "rejected" ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <X className="size-3" />
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}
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
        className="pointer-events-none! size-0! min-h-0! min-w-0! border-0! bg-transparent! opacity-0!"
      />
    </>
  );
}

export const CockpitNode = memo(CockpitNodeInner);
CockpitNode.displayName = "CockpitNode";
