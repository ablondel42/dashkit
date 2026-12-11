/** Pre-canvas staging review panel with graph diffs and apply/discard controls. */

import { useCallback, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCheck,
  GitCompareArrows,
  Loader2,
  Trash2,
  X,
} from "lucide-react";
import { HoverScrollArea } from "@/components/cockpit/hover-scroll-area";
import { StagedChangeCard } from "@/components/cockpit/review/staged-change-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { readTrimmedString } from "@/lib/payload";
import { computeDependencyWarnings } from "@/lib/review-diff";
import { isNodeStagedChange } from "@/lib/staging";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { ApplyFeedback } from "@/types/review";

/**
 * Review diff panel for inspecting staged MCP graph proposals,
 * accepting/rejecting individual items, and applying or discarding changes.
 */
export function ReviewDiffPanel() {
  const projectNodes = useCockpitStore((state) => state.activeProject?.nodes);
  const projectStaged = useCockpitStore(
    (state) => state.activeProject?.stagedChanges,
  );
  const storeError = useCockpitStore((state) => state.error);
  const acceptStagedChange = useCockpitStore(
    (state) => state.acceptStagedChange,
  );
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

  const stagedChanges = useMemo(() => projectStaged ?? [], [projectStaged]);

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
    let rejected = 0;
    for (const change of nodeChanges) {
      if (change.status === "rejected") rejected += 1;
      else pending += 1;
    }
    return { pending, rejected, applicable: pending };
  }, [nodeChanges]);

  const canApplyAll =
    counts.applicable > 0 || (nodeChanges.length === 0 && hasApplicableEdges);

  const nodeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of projectNodes ?? []) {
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
  }, [projectNodes, stagedChanges]);

  const dependencyWarnings = useMemo(
    () =>
      computeDependencyWarnings(
        projectNodes ?? [],
        stagedChanges,
        nodeNameById,
      ),
    [projectNodes, stagedChanges, nodeNameById],
  );

  const handleToggleReject = useCallback(
    (changeId: string, status: "rejected" | "pending"): void => {
      setApplyFeedback(null);
      setUpdatingIds((prev) => ({ ...prev, [changeId]: true }));
      void setStagedStatus(changeId, status).finally(() => {
        setUpdatingIds((prev) => {
          const next = { ...prev };
          delete next[changeId];
          return next;
        });
      });
    },
    [setStagedStatus],
  );

  const handleAccept = useCallback(
    (changeId: string): void => {
      if (isApplying || isDiscarding) return;
      setApplyFeedback(null);
      setUpdatingIds((prev) => ({ ...prev, [changeId]: true }));
      const nodeChangeIds = new Set(nodeChanges.map((change) => change.id));
      void acceptStagedChange(changeId)
        .then((result) => {
          if (result) {
            const appliedNodeCount = result.appliedIds.filter((id) =>
              nodeChangeIds.has(id),
            ).length;
            const appliedCount =
              appliedNodeCount > 0 ? appliedNodeCount : result.appliedIds.length;
            setApplyFeedback({
              appliedCount,
              skippedCount: 0,
            });
          }
        })
        .finally(() => {
          setUpdatingIds((prev) => {
            const next = { ...prev };
            delete next[changeId];
            return next;
          });
        });
    },
    [acceptStagedChange, isApplying, isDiscarding, nodeChanges],
  );

  const handleApply = async (): Promise<void> => {
    if (isApplying || isDiscarding) return;
    setIsApplying(true);
    setApplyFeedback(null);
    const nodeChangeIds = new Set(nodeChanges.map((change) => change.id));
    try {
      const result = await applyStaged();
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

  const handleSelectSourceNode = useCallback(
    (nodeId: string): void => {
      setSelectedNodeId(nodeId);
      setActiveTab("inspector");
    },
    [setActiveTab, setSelectedNodeId],
  );

  const primaryApplyLabel =
    nodeChanges.length === 0 && hasApplicableEdges
      ? "Accept All"
      : `Accept All (${counts.applicable})`;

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
            onClick={() => void handleApply()}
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
            <span className="wrap-break-word">{storeError}</span>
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
        <HoverScrollArea className="min-h-0 flex-1 overflow-hidden">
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
                onAccept={handleAccept}
                onToggleReject={handleToggleReject}
              />
            ))}
          </div>
        </HoverScrollArea>
      )}
    </div>
  );
}
