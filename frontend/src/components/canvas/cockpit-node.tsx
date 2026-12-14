import { memo } from "react";
import type { CSSProperties, MouseEvent } from "react";
import { Handle, Position } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { BaseNode } from "@/components/canvas/base-node";
import { CockpitNodeCardContent } from "@/components/canvas/cockpit-node-card-content";
import { DashedNodeBorder } from "@/components/canvas/dashed-node-border";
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
  const showRootNodeCount = !isAncestor && isTopRoot && directChildCount > 0;
  const showArchDrilldown =
    diagramView === "architecture" &&
    !isAncestor &&
    !isTopRoot &&
    !isFocusedSubtreeRoot &&
    directChildCount > 0;
  const showArchReturn =
    diagramView === "architecture" &&
    isFocusedSubtreeRoot &&
    directChildCount > 0;
  const showArchAncestorJump =
    diagramView === "architecture" && isAncestor && directChildCount > 0;
  const ghostBorderStrokeClass = getCockpitGhostBorderStrokeClass(ghostState);
  const countTooltip =
    internalChildCount > directChildCount
      ? `${directChildCount} direct, ${internalChildCount} total nodes`
      : `${directChildCount} node${directChildCount === 1 ? "" : "s"}`;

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
            headerActions={
              <>
                {showRootNodeCount && (
                  <span
                    aria-label={countTooltip}
                    title={countTooltip}
                    className="inline-flex h-5 items-center rounded-md border border-border bg-muted/70 px-1.5 text-[10px] font-medium tabular-nums text-muted-foreground"
                  >
                    {directChildCount}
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
                    <span>{directChildCount}</span>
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
                    <span>{directChildCount}</span>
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
                    <span>{directChildCount}</span>
                  </button>
                )}
              </>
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
