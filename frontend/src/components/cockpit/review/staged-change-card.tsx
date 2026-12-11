/** Card displaying a single staged MCP diff item with Accept/Reject controls. */

import { useMemo } from "react";
import { AlertTriangle, Check, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  readRecordField,
  readStringArray,
  readTrimmedString,
} from "@/lib/payload";
import { computeUpdateDiffs, getOpBadgeMeta } from "@/lib/review-diff";
import { cn } from "@/lib/utils";
import type { StagedChange, StagedStatus } from "@/types/cockpit";

interface StagedChangeCardProps {
  change: StagedChange;
  nodeNameById: Map<string, string>;
  warning: string | null;
  isUpdating: boolean;
  onSelectSourceNode: (nodeId: string) => void;
  onSetStatus: (changeId: string, status: StagedStatus) => void;
}

/** Render one staged node change proposal with diff details and status toggle buttons. */
export function StagedChangeCard({
  change,
  nodeNameById,
  warning,
  isUpdating,
  onSelectSourceNode,
  onSetStatus,
}: StagedChangeCardProps) {
  const opMeta = getOpBadgeMeta(change.op);
  const isAccepted = change.status === "accepted";
  const isRejected = change.status === "rejected";

  const nodeTitle =
    readTrimmedString(change.payload.name) ??
    readTrimmedString(change.before?.name) ??
    nodeNameById.get(change.targetId) ??
    change.targetId;

  const sourceNodeLabel = change.sourceNodeId
    ? (nodeNameById.get(change.sourceNodeId) ?? change.sourceNodeId)
    : null;

  const updateDiffs = useMemo(
    () =>
      change.op === "update_node"
        ? computeUpdateDiffs(change, nodeNameById)
        : [],
    [change, nodeNameById],
  );

  const createdDescription =
    change.op === "create_node"
      ? readTrimmedString(change.payload.description)
      : null;
  const createdParent =
    change.op === "create_node"
      ? readTrimmedString(
          readRecordField(change.payload, "parentId", "parent_id").value,
        )
      : null;
  const createdTags =
    change.op === "create_node" ? readStringArray(change.payload.tags) : [];
  const deletedDescription =
    change.op === "delete_node"
      ? readTrimmedString(change.before?.description)
      : null;

  return (
    <div
      className={cn(
        "space-y-2.5 rounded-lg border p-3 transition-colors",
        isRejected
          ? "border-dashed border-border bg-muted/25 opacity-65"
          : isAccepted
            ? "border-emerald-500/40 bg-emerald-500/[0.04]"
            : "border-border bg-background/70",
      )}
    >
      {/* Top Badges & Target */}
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant="outline"
              className={cn("h-5 px-1.5 font-mono text-[10px]", opMeta.className)}
            >
              {opMeta.label}
            </Badge>

            {isAccepted && (
              <Badge
                variant="outline"
                className="h-5 border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
              >
                Accepted
              </Badge>
            )}
            {isRejected && (
              <Badge
                variant="outline"
                className="h-5 border-destructive/30 bg-destructive/10 px-1.5 text-[10px] text-destructive"
              >
                Rejected
              </Badge>
            )}
          </div>

          {change.sourceNodeId && sourceNodeLabel && (
            <button
              type="button"
              onClick={() => onSelectSourceNode(change.sourceNodeId!)}
              className="max-w-[140px] truncate rounded px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              title={`Proposed from node ${sourceNodeLabel} (${change.sourceNodeId})`}
            >
              from <span className="font-medium">{sourceNodeLabel}</span>
            </button>
          )}
        </div>

        <div className="flex items-baseline justify-between gap-2 pt-0.5">
          <span
            className={cn(
              "truncate text-xs font-semibold text-foreground",
              isRejected && "line-through",
            )}
          >
            {nodeTitle}
          </span>
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
            {change.targetId}
          </span>
        </div>
      </div>

      {/* Agent Rationale / Summary */}
      {change.summary.trim().length > 0 && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {change.summary}
        </p>
      )}

      {/* Operation-specific Details */}
      {change.op === "create_node" &&
        (createdDescription || createdParent || createdTags.length > 0) && (
          <div className="space-y-1.5 rounded-md border border-border/70 bg-muted/30 p-2 text-[11px]">
            {createdParent && (
              <div className="text-muted-foreground">
                Parent:{" "}
                <span className="font-medium text-foreground">
                  {nodeNameById.get(createdParent) ?? createdParent}
                </span>
              </div>
            )}
            {createdDescription && (
              <p className="line-clamp-3 leading-snug text-foreground/90">
                {createdDescription}
              </p>
            )}
            {createdTags.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {createdTags.slice(0, 5).map((tag) => (
                  <Badge
                    key={tag}
                    variant="secondary"
                    className="h-4 px-1.5 text-[10px]"
                  >
                    {tag}
                  </Badge>
                ))}
                {createdTags.length > 5 && (
                  <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                    +{createdTags.length - 5}
                  </Badge>
                )}
              </div>
            )}
          </div>
        )}

      {change.op === "delete_node" && deletedDescription && (
        <div className="rounded-md border border-destructive/20 bg-destructive/[0.04] p-2 text-[11px] text-muted-foreground">
          <p className="line-clamp-2">{deletedDescription}</p>
        </div>
      )}

      {change.op === "update_node" && updateDiffs.length > 0 && (
        <div className="space-y-1.5 rounded-md border border-border/80 bg-muted/30 p-2">
          {updateDiffs.map((diff) => (
            <div key={diff.key} className="space-y-1 text-[11px]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {diff.label}
              </div>
              <div className="grid gap-1">
                <div className="rounded bg-destructive/10 px-1.5 py-0.5 text-destructive line-through break-words">
                  {diff.beforeText}
                </div>
                <div className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300 break-words">
                  {diff.afterText}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Dependency / Skip Warning */}
      {warning && (
        <div className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span className="leading-snug">{warning}</span>
        </div>
      )}

      {/* Accept / Reject Controls */}
      <div className="flex items-center justify-end gap-1.5 pt-0.5">
        <Button
          type="button"
          size="xs"
          variant={isAccepted ? "default" : "outline"}
          disabled={isUpdating}
          onClick={() =>
            onSetStatus(change.id, isAccepted ? "pending" : "accepted")
          }
          className={cn(
            isAccepted &&
              "bg-emerald-600 text-white hover:bg-emerald-600/90 dark:bg-emerald-600 dark:hover:bg-emerald-600/90",
          )}
        >
          <Check className="size-3" />
          {isAccepted ? "Accepted" : "Accept"}
        </Button>

        <Button
          type="button"
          size="xs"
          variant={isRejected ? "destructive" : "outline"}
          disabled={isUpdating}
          onClick={() =>
            onSetStatus(change.id, isRejected ? "pending" : "rejected")
          }
        >
          <X className="size-3" />
          {isRejected ? "Rejected" : "Reject"}
        </Button>
      </div>
    </div>
  );
}
