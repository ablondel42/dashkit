/** Pre-canvas staging review panel with graph diffs and apply/discard controls. */

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCheck,
  GitCompareArrows,
  Loader2,
  Trash2,
  X,
} from "lucide-react";
import { StagedChangeCard } from "@/components/cockpit/review/staged-change-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { readTrimmedString } from "@/lib/payload";
import { computeDependencyWarnings } from "@/lib/review-diff";
import { isNodeStagedChange } from "@/lib/staging";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { ApplyStagedMode, StagedStatus } from "@/types/cockpit";
import type { ApplyFeedback } from "@/types/review";

/**
 * Review diff panel for inspecting staged MCP graph proposals,
 * accepting/rejecting individual items, and applying or discarding changes.
 */
export function ReviewDiffPanel() {
  const activeProject = useCockpitStore((state) => state.activeProject);
  const storeError = useCockpitStore((state) => state.error);
  const setStagedStatus = useCockpitStore((state) => state.setStagedStatus);
  const applyStaged = useCockpitStore((state) => state.applyStaged);
  const discardStaged = useCockpitStore((state) => state.discardStaged);
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const setActiveTab = useCockpitStore((state) => state.setActiveTab);

  const [updatingIds, setUpdatingIds] = useState<Record<string, boolean>>({});
  const [isApplying, setIsApplying] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [applyFeedback, setApplyFeedback] = useState<ApplyFeedback | null>(
    null,
  );

  const stagedChanges = useMemo(
    () => activeProject?.stagedChanges ?? [],
    [activeProject?.stagedChanges],
  );

  const nodeChanges = useMemo(
    () => stagedChanges.filter(isNodeStagedChange),
    [stagedChanges],
  );

  const hasApplicableEdges = useMemo(
    () =>
      stagedChanges.some(
        (change) => !isNodeStagedChange(change) && change.status !== "rejected",
      ),
    [stagedChanges],
  );

  const counts = useMemo(() => {
    let pending = 0;
    let accepted = 0;
    let rejected = 0;
    for (const change of nodeChanges) {
      if (change.status === "pending") pending += 1;
      else if (change.status === "accepted") accepted += 1;
      else rejected += 1;
    }
    return { pending, accepted, rejected, applicable: pending + accepted };
  }, [nodeChanges]);

  const canApplyAll =
    counts.applicable > 0 || (nodeChanges.length === 0 && hasApplicableEdges);

  const nodeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of activeProject?.nodes ?? []) {
      map.set(node.id, node.name);
    }
    for (const change of stagedChanges) {
      if (change.op === "create_node") {
        const stagedName = readTrimmedString(change.payload.name);
        if (stagedName) map.set(change.targetId, stagedName);
      } else if (
        (change.op === "update_node" || change.op === "delete_node") &&
        !map.has(change.targetId)
      ) {
        const beforeName = readTrimmedString(change.before?.name);
        if (beforeName) map.set(change.targetId, beforeName);
      }
    }
    return map;
  }, [activeProject?.nodes, stagedChanges]);

  const dependencyWarnings = useMemo(
    () =>
      computeDependencyWarnings(
        activeProject?.nodes ?? [],
        stagedChanges,
        nodeNameById,
      ),
    [activeProject?.nodes, stagedChanges, nodeNameById],
  );

  const handleSetStatus = async (
    changeId: string,
    status: StagedStatus,
  ): Promise<void> => {
    setApplyFeedback(null);
    setUpdatingIds((prev) => ({ ...prev, [changeId]: true }));
    try {
      await setStagedStatus(changeId, status);
    } finally {
      setUpdatingIds((prev) => {
        const next = { ...prev };
        delete next[changeId];
        return next;
      });
    }
  };

  const handleApply = async (mode: ApplyStagedMode): Promise<void> => {
    if (isApplying || isDiscarding) return;
    setIsApplying(true);
    setApplyFeedback(null);
    const nodeChangeIds = new Set(nodeChanges.map((change) => change.id));
    try {
      const result = await applyStaged(mode);
      if (result) {
        const appliedCount =
          nodeChangeIds.size > 0
            ? result.appliedIds.filter((id) => nodeChangeIds.has(id)).length
            : result.appliedIds.length;
        const skippedCount =
          nodeChangeIds.size > 0
            ? result.skippedIds.filter((id) => nodeChangeIds.has(id)).length
            : result.skippedIds.length;
        setApplyFeedback({
          appliedCount,
          skippedCount,
        });
      }
    } finally {
      setIsApplying(false);
    }
  };

  const handleDiscard = async (): Promise<void> => {
    if (isApplying || isDiscarding || stagedChanges.length === 0) return;
    setIsDiscarding(true);
    setApplyFeedback(null);
    try {
      await discardStaged();
    } finally {
      setIsDiscarding(false);
    }
  };

  const handleSelectSourceNode = (nodeId: string): void => {
    setSelectedNodeId(nodeId);
    setActiveTab("inspector");
  };

  const primaryApplyLabel =
    nodeChanges.length === 0 && hasApplicableEdges
      ? "Apply Changes"
      : counts.accepted > 0 && counts.pending === 0
        ? `Apply Accepted (${counts.accepted})`
        : `Apply Changes (${counts.applicable})`;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Header Controls */}
      <div className="shrink-0 space-y-3 border-b border-border px-4 py-3">
        {/* Summary Counts */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <Badge
            variant="outline"
            className={cn(
              "h-5 px-2 text-[10px]",
              counts.pending > 0
                ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                : "text-muted-foreground",
            )}
          >
            {counts.pending} pending
          </Badge>
          <Badge
            variant="outline"
            className={cn(
              "h-5 px-2 text-[10px]",
              counts.accepted > 0
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "text-muted-foreground",
            )}
          >
            {counts.accepted} accepted
          </Badge>
          <Badge
            variant="outline"
            className={cn(
              "h-5 px-2 text-[10px]",
              counts.rejected > 0
                ? "border-destructive/30 bg-destructive/10 text-destructive"
                : "text-muted-foreground",
            )}
          >
            {counts.rejected} rejected
          </Badge>
        </div>

        {/* Bulk Apply / Discard Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            className="flex-1"
            disabled={!canApplyAll || isApplying || isDiscarding}
            onClick={() => void handleApply("all_non_rejected")}
          >
            {isApplying ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <CheckCheck className="size-3.5" />
            )}
            {primaryApplyLabel}
          </Button>

          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={stagedChanges.length === 0 || isApplying || isDiscarding}
            onClick={() => void handleDiscard()}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            {isDiscarding ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Trash2 className="size-3.5" />
            )}
            Discard All
          </Button>
        </div>

        {counts.accepted > 0 && counts.pending > 0 && (
          <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
            <span>Only commit explicitly accepted items?</span>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={isApplying || isDiscarding}
              onClick={() => void handleApply("accepted_only")}
            >
              Apply Accepted Only ({counts.accepted})
            </Button>
          </div>
        )}

        {applyFeedback && (
          <div
            className={cn(
              "flex items-start justify-between gap-2 rounded-md border px-2.5 py-2 text-[11px]",
              applyFeedback.skippedCount > 0
                ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
            )}
          >
            <span>
              Applied {applyFeedback.appliedCount} change
              {applyFeedback.appliedCount === 1 ? "" : "s"}
              {applyFeedback.skippedCount > 0
                ? `; skipped ${applyFeedback.skippedCount} due to missing or rejected dependencies.`
                : "."}
            </span>
            <button
              type="button"
              onClick={() => setApplyFeedback(null)}
              className="rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
              aria-label="Dismiss apply summary"
            >
              <X className="size-3" />
            </button>
          </div>
        )}

        {storeError && (
          <div className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span className="break-words">{storeError}</span>
          </div>
        )}
      </div>

      {/* Diff List or Empty State */}
      {nodeChanges.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-full border border-border bg-muted/50 text-muted-foreground">
            <GitCompareArrows className="size-5" />
          </div>
          {stagedChanges.length === 0 ? (
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                No staged changes
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Agent MCP graph proposals will stream here for review on the
                canvas before modifying your committed architecture.
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                No node changes
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Only connection updates are staged. Apply or discard them above.
              </p>
            </div>
          )}
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1 overflow-hidden">
          <div className="space-y-2.5 p-4">
            {dependencyWarnings.size > 0 && (
              <>
                <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    {dependencyWarnings.size} staged item
                    {dependencyWarnings.size === 1 ? "" : "s"} will be skipped
                    on apply due to rejected or deleted dependencies.
                  </span>
                </div>
                <Separator />
              </>
            )}

            {nodeChanges.map((change) => (
              <StagedChangeCard
                key={change.id}
                change={change}
                nodeNameById={nodeNameById}
                warning={dependencyWarnings.get(change.id) ?? null}
                isUpdating={Boolean(updatingIds[change.id])}
                onSelectSourceNode={handleSelectSourceNode}
                onSetStatus={(changeId, status) =>
                  void handleSetStatus(changeId, status)
                }
              />
            ))}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
