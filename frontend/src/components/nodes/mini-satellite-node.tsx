/** Non-interactive circular satellite mini-node for radial child previews in Architecture view. */

import { memo } from "react";
import type { CSSProperties } from "react";
import { Handle, Position } from "@xyflow/react";
import type { Node, NodeProps } from "@xyflow/react";
import { BoxIcon } from "@/components/ui/box";
import { cn } from "@/lib/utils";
import type { MiniSatelliteNodeData } from "@/types/cockpit";

type MiniSatelliteFlowNode = Node<MiniSatelliteNodeData, "miniSatellite">;

function MiniSatelliteNodeInner({ data }: NodeProps<MiniSatelliteFlowNode>) {
  const {
    label,
    ghostState,
    overflowCount,
    highlighted = false,
    subtleHighlighted = false,
    selectionHighlighted = false,
    subtleSelectionHighlighted = false,
    dimmed = false,
    entranceKey,
    entranceReady = true,
    entranceDelayMs = 0,
    entranceDurationMs = 260,
    entranceOffset,
  } = data;

  const enterStyle: CSSProperties &
    Record<"--dashkit-enter-x" | "--dashkit-enter-y", string> = {
    animationDelay: `${entranceDelayMs}ms`,
    animationDuration: `${entranceDurationMs}ms`,
    "--dashkit-enter-x": `${entranceOffset?.x ?? 0}px`,
    "--dashkit-enter-y": `${entranceOffset?.y ?? 0}px`,
  };

  const isOverflow = overflowCount !== undefined && overflowCount > 0;

  return (
    <>
      <Handle
        type="target"
        position={Position.Top}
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
        <div
          title={label}
          aria-label={label}
          className={cn(
            "flex size-8 cursor-default select-none items-center justify-center rounded-full border border-border bg-card shadow-xs transition-all",
            ghostState === "proposed" &&
              "border-dashed border-emerald-500/85 shadow-xs",
            ghostState === "modified" &&
              "border-dashed border-amber-500/85",
            ghostState === "deleted" &&
              "border-dashed border-destructive/80 opacity-65",
            selectionHighlighted &&
              (ghostState === "proposed"
                ? "border-emerald-400 ring-1 ring-emerald-500/35 shadow-sm"
                : "border-blue-500/80 ring-1 ring-blue-500/25 shadow-sm dark:border-blue-400/80 dark:ring-blue-400/25"),
            !selectionHighlighted &&
              highlighted &&
              (ghostState === "proposed"
                ? "border-emerald-400 ring-1 ring-emerald-500/35 shadow-sm"
                : "border-foreground/60 shadow-sm"),
            !selectionHighlighted &&
              !highlighted &&
              subtleSelectionHighlighted &&
              (ghostState === "proposed"
                ? "border-emerald-500/95 shadow-xs"
                : "border-blue-500/45 shadow-xs dark:border-blue-400/45"),
            !selectionHighlighted &&
              !highlighted &&
              !subtleSelectionHighlighted &&
              subtleHighlighted &&
              (ghostState === "proposed"
                ? "border-emerald-500/95 shadow-xs"
                : "border-foreground/30 shadow-xs"),
            dimmed && "opacity-35",
          )}
        >
          {isOverflow ? (
            <span
              className={cn(
                "flex size-full items-center justify-center rounded-full text-[10px] font-semibold tracking-tight",
                ghostState === "proposed"
                  ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : "bg-muted/80 text-muted-foreground",
              )}
            >
              +{overflowCount}
            </span>
          ) : (
            <span
              className={cn(
                "flex size-full items-center justify-center rounded-full",
                ghostState === "proposed"
                  ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : ghostState === "modified"
                    ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                    : ghostState === "deleted"
                      ? "bg-destructive/10 text-destructive"
                      : "bg-muted/70 text-foreground/75",
              )}
            >
              <BoxIcon
                size={14}
                className="pointer-events-none inline-flex items-center justify-center"
                aria-hidden="true"
              />
            </span>
          )}
        </div>
      </div>
    </>
  );
}

export const MiniSatelliteNode = memo(MiniSatelliteNodeInner);
MiniSatelliteNode.displayName = "MiniSatelliteNode";
