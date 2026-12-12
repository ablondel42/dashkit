/** Read-only directional incoming/outgoing edge list rendered inside the Node Inspector. */

import { ArrowLeft, ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { GraphEdge, GraphNode } from "@/types/cockpit";

interface ConnectionListGroupProps {
  direction: "outgoing" | "incoming";
  edges: GraphEdge[];
  nodesById: Map<string, GraphNode>;
  onSelectNode: (nodeId: string) => void;
}

/** Render a read-only directional group of connected edges with click-to-jump navigation. */
export function ConnectionListGroup({
  direction,
  edges,
  nodesById,
  onSelectNode,
}: ConnectionListGroupProps) {
  if (edges.length === 0) return null;

  return (
    <div className="space-y-1.5">
      <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        {direction === "outgoing"
          ? `Outgoing (${edges.length})`
          : `Incoming (${edges.length})`}
      </div>
      <div className="space-y-1.5">
        {edges.map((edge) => {
          const neighborId =
            direction === "outgoing" ? edge.target : edge.source;
          const neighbor = nodesById.get(neighborId);
          const neighborName = neighbor?.name ?? neighborId;
          const trimmedLabel = edge.label.trim();
          const labelText =
            trimmedLabel.length > 0
              ? trimmedLabel
              : edge.kind === "hierarchy"
                ? "Hierarchy link"
                : "Unlabeled flow";
          const isHierarchy = edge.kind === "hierarchy";

          return (
            <div
              key={edge.id}
              className="dashkit-connection-row flex items-start justify-between gap-2 rounded-md border border-border/80 bg-muted/30 px-2.5 py-2"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant={isHierarchy ? "secondary" : "outline"}
                    className={cn(
                      "h-4 px-1.5 text-[10px]",
                      !isHierarchy &&
                        "border-primary/40 bg-primary/10 text-primary",
                    )}
                  >
                    {isHierarchy ? "Tree" : "Flow"}
                  </Badge>
                  <button
                    type="button"
                    onClick={() => onSelectNode(neighborId)}
                    className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 text-left text-xs font-medium text-foreground transition-colors hover:text-primary hover:underline"
                    title={`Jump to ${neighborName}`}
                  >
                    {direction === "outgoing" ? (
                      <ArrowRight className="size-3 shrink-0 text-muted-foreground" />
                    ) : (
                      <ArrowLeft className="size-3 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate">{neighborName}</span>
                  </button>
                </div>
                <p
                  className={cn(
                    "text-[11px] leading-snug wrap-break-word",
                    trimmedLabel.length > 0
                      ? "text-foreground/85"
                      : "italic text-muted-foreground",
                  )}
                >
                  {labelText}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
