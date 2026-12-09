/** Custom React Flow group node framing internal containers in Architecture view. */

import { memo } from "react";
import type { Node, NodeProps } from "@xyflow/react";
import { Layers, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { SystemBoundaryNodeData } from "@/types/cockpit";

type SystemBoundaryFlowNode = Node<SystemBoundaryNodeData, "systemBoundary">;

function SystemBoundaryNodeInner({
  data,
  selected,
}: NodeProps<SystemBoundaryFlowNode>) {
  const { node, containerCount, isRunning, entranceDelayMs = 0 } = data;

  return (
    <div
      className={cn(
        "dashkit-node-enter pointer-events-none h-full w-full rounded-2xl border border-dashed transition-colors",
        selected
          ? "border-blue-500/80 bg-blue-500/[0.04] ring-1 ring-blue-500/30 dark:border-blue-400/80 dark:ring-blue-400/25"
          : "border-border/80 bg-muted/15",
      )}
      style={{ animationDelay: `${entranceDelayMs}ms` }}
    >
      <div className="pointer-events-none p-3">
        <div
          className={cn(
            "pointer-events-auto inline-flex max-w-full cursor-pointer items-center gap-2 rounded-lg border bg-card/95 px-2.5 py-1 shadow-xs backdrop-blur transition-colors",
            selected
              ? "border-blue-500 ring-2 ring-blue-500/30 dark:border-blue-400 dark:ring-blue-400/25"
              : "border-border/90 hover:border-primary/50 hover:bg-card",
          )}
          title={`Inspect ${node.name} system prompt and spec`}
        >
          <span className="flex size-5 shrink-0 items-center justify-center rounded bg-primary/12 text-primary">
            <Layers className="size-3" aria-hidden="true" />
          </span>

          <span className="max-w-[260px] truncate text-xs font-semibold text-foreground">
            {node.name}
          </span>

          <Badge
            variant="outline"
            className="h-4 border-primary/30 bg-primary/8 px-1.5 text-[10px] font-medium text-primary"
          >
            System Boundary
          </Badge>

          <span className="text-[10px] text-muted-foreground">
            {containerCount} {containerCount === 1 ? "container" : "containers"}
          </span>

          {isRunning && (
            <Loader2
              className="size-3 shrink-0 animate-spin text-primary"
              aria-label="Agent running"
            />
          )}
        </div>
      </div>
    </div>
  );
}

export const SystemBoundaryNode = memo(SystemBoundaryNodeInner);
SystemBoundaryNode.displayName = "SystemBoundaryNode";
