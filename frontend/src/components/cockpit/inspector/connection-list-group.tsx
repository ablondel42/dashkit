/** Directional incoming/outgoing edge list rendered inside the Node Inspector. */

import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Loader2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { GraphEdge, GraphNode } from "@/types/cockpit";

interface ConnectionListGroupProps {
  direction: "outgoing" | "incoming";
  edges: GraphEdge[];
  nodesById: Map<string, GraphNode>;
  reverseRelationEdgeIds: Set<string>;
  proposedEdgeIds?: Set<string>;
  deletingEdgeId: string | null;
  flippingEdgeId: string | null;
  onSelectNode: (nodeId: string) => void;
  onFlipEdge: (edgeId: string) => Promise<void>;
  onDeleteEdge: (edgeId: string) => Promise<void>;
}

/** Render a directional group of connected edges with navigation and flip/remove actions. */
export function ConnectionListGroup({
  direction,
  edges,
  nodesById,
  reverseRelationEdgeIds,
  proposedEdgeIds,
  deletingEdgeId,
  flippingEdgeId,
  onSelectNode,
  onFlipEdge,
  onDeleteEdge,
}: ConnectionListGroupProps) {
  if (edges.length === 0) return null;

  const isBusy = deletingEdgeId !== null || flippingEdgeId !== null;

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
          const isProposedEdge = Boolean(proposedEdgeIds?.has(edge.id));
          const hasReverseRelation = reverseRelationEdgeIds.has(edge.id);
          const isFlippingEdge = flippingEdgeId === edge.id;
          const isDeletingEdge = deletingEdgeId === edge.id;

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

              {!isProposedEdge && (
                <div className="mt-0.5 flex shrink-0 items-center gap-0.5">
                  {!isHierarchy && (
                    <button
                      type="button"
                      disabled={isBusy || hasReverseRelation}
                      onClick={() => void onFlipEdge(edge.id)}
                      aria-label={
                        hasReverseRelation
                          ? `Two-way connection already exists (${neighborName})`
                          : `Flip direction for ${labelText} (${neighborName})`
                      }
                      title={
                        hasReverseRelation
                          ? "Two-way connection already exists"
                          : "Flip direction"
                      }
                      className="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {isFlippingEdge ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <ArrowLeftRight className="size-3" />
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onDeleteEdge(edge.id)}
                    aria-label={`Remove connection ${labelText} (${neighborName})`}
                    title="Remove connection"
                    className="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isDeletingEdge ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <X className="size-3" />
                    )}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
