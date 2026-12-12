/** Reconciliation diff bubble card styled like PlanSummaryCard with Revert and blue Reconcile CTAs. */

import { memo, useMemo } from "react";
import {
  Check,
  GitCompareArrows,
  LoaderCircle,
  Maximize2,
  RotateCcw,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { extractResponsePreview } from "@/lib/inspector";
import type { ReconciliationDocument } from "@/types/cockpit";

interface ReconciliationSummaryCardProps {
  reconciliation: ReconciliationDocument;
  activeReconciliationId: string | null;
  canReconcile: boolean;
  isBusy: boolean;
  onExpand: () => void;
  onApply: (reconciliationId: string) => void;
  onRevert: (reconciliationId: string) => void;
}

/** Compact Markdown Reconciliation bubble with expand trigger and bottom-right Revert / Reconcile CTAs. */
export const ReconciliationSummaryCard = memo(
  function ReconciliationSummaryCard({
    reconciliation,
    activeReconciliationId,
    canReconcile,
    isBusy,
    onExpand,
    onApply,
    onRevert,
  }: ReconciliationSummaryCardProps) {
    const preview = useMemo(
      () => extractResponsePreview(reconciliation.markdown),
      [reconciliation.markdown],
    );
    const summaryText =
      reconciliation.summary.trim().length > 0
        ? reconciliation.summary.trim()
        : preview.summary;
    const isActivePending =
      reconciliation.status === "pending" &&
      reconciliation.id === activeReconciliationId;

    return (
      <div
        onClick={onExpand}
        className="group w-full cursor-pointer rounded-lg border border-border bg-card/70 px-3 py-2.5 transition-colors hover:border-foreground/20 hover:bg-muted/40"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <GitCompareArrows className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-xs font-semibold text-foreground">
              {reconciliation.title}
            </span>
            {reconciliation.version > 1 && (
              <Badge
                variant="secondary"
                className="h-4 shrink-0 px-1.5 font-mono text-[10px]"
              >
                v{reconciliation.version}
              </Badge>
            )}
          </div>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onExpand();
            }}
            aria-label="Expand reconciliation summary"
            title="Expand full reconciliation diff"
            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Maximize2 className="size-3.5" />
          </button>
        </div>

        {summaryText.length > 0 && (
          <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-muted-foreground">
            {summaryText}
          </p>
        )}

        <div className="mt-2.5 flex items-center justify-end gap-1.5">
          {isActivePending ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={!canReconcile || isBusy}
                onClick={(event) => {
                  event.stopPropagation();
                  onRevert(reconciliation.id);
                }}
                className="h-6.5 cursor-pointer gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                <RotateCcw className="size-3" />
                Revert
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={!canReconcile || isBusy}
                onClick={(event) => {
                  event.stopPropagation();
                  onApply(reconciliation.id);
                }}
                className="h-6.5 cursor-pointer gap-1 rounded-md bg-blue-600 px-2.5 text-xs font-medium text-white hover:bg-blue-500 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {isBusy && <LoaderCircle className="size-3 animate-spin" />}
                Reconcile
              </Button>
            </>
          ) : reconciliation.status === "approved" ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              <Check className="size-3" />
              Reconciled
            </span>
          ) : (
            <span className="text-[11px] text-muted-foreground">
              {reconciliation.status === "reverted" ? "Reverted" : "Superseded"}
            </span>
          )}
        </div>
      </div>
    );
  },
);
