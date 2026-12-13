import { memo, useState } from "react";
import type { CSSProperties, MouseEvent } from "react";
import { Handle, Position } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { Check, Loader2, X } from "lucide-react";
import { BaseNode } from "@/components/base/base-node";
import { CockpitNodeCardContent } from "@/components/nodes/cockpit-node-card-content";
import { DashedNodeBorder } from "@/components/nodes/dashed-node-border";
import {
  getCockpitCardFrameClasses,
  getCockpitGhostBorderStrokeClass,
} from "@/lib/canvas/focus";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { CockpitFlowNode } from "@/types/canvas";

function CockpitNodeInner({ data, selected }: NodeProps<CockpitFlowNode>) {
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
    isFlowFocusCenter = false,
    isAncestor = false,
    parentFocusId = null,
    parentFocusName,
    isRunning,
    ghostState,
    stagedChangeId = null,
    layoutDirection,
    highlighted = false,
    selectionHighlighted = false,
    isFocusTarget = false,
    entranceKey,
    entranceReady = true,
    suppressEntrance = false,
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
  const showStagedActions = ghostState !== null && Boolean(stagedChangeId);
  const ghostBorderStrokeClass = getCockpitGhostBorderStrokeClass(ghostState);
  const countTooltip =
    directChildCount > 0 && directChildCount !== internalChildCount
      ? `${directChildCount} direct, ${internalChildCount} total nodes`
      : `${internalChildCount} node${internalChildCount === 1 ? "" : "s"}`;

  const targetPosition =
    layoutDirection === "DOWN" ? Position.Top : Position.Left;
  const sourcePosition =
    layoutDirection === "DOWN" ? Position.Bottom : Position.Right;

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
        className={
          !entranceReady
            ? "opacity-0"
            : suppressEntrance
              ? undefined
              : "dashkit-node-enter"
        }
        style={entranceReady && !suppressEntrance ? enterStyle : undefined}
      >
        <BaseNode
          className={cn(
            getCockpitCardFrameClasses({
              isRootCard,
              isFlowFocusCenter,
              isAncestor,
              selected: Boolean(selected),
              isFocusTarget,
              selectionHighlighted,
              highlighted,
              ghostState,
            }),
            isAncestor ? "h-11 w-70" : isRootCard ? "h-51 w-88" : "h-34 w-70",
          )}
        >
          <CockpitNodeCardContent
            node={node}
            isRootCard={isRootCard}
            isTopRoot={isTopRoot}
            compactHeaderOnly={isAncestor}
            isRunning={isRunning}
            ghostState={ghostState}
            hasEndActions={!isAncestor && showStagedActions}
            headerActions={
              <>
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
              </>
            }
            footerActions={
              !isAncestor && showStagedActions ? (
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
              ) : undefined
            }
          />
          {ghostBorderStrokeClass && (
            <DashedNodeBorder strokeClassName={ghostBorderStrokeClass} />
          )}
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
