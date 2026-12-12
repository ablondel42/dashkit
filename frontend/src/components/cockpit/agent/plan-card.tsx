/** Plan bubble card styled like Summary with a bottom-right blue Proceed CTA. */

import { memo, useMemo } from "react";
import { Check, FileText, Maximize2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { extractResponsePreview } from "@/lib/inspector";
import type { PlanDocument } from "@/types/cockpit";

interface PlanSummaryCardProps {
  plan: PlanDocument;
  activePlanId: string | null;
  canProceed: boolean;
  onExpand: () => void;
  onProceed: (planId: string) => void;
}

/** Compact Markdown Plan bubble with expand action and bottom-right blue Proceed button. */
export const PlanSummaryCard = memo(function PlanSummaryCard({
  plan,
  activePlanId,
  canProceed,
  onExpand,
  onProceed,
}: PlanSummaryCardProps) {
  const preview = useMemo(
    () => extractResponsePreview(plan.markdown),
    [plan.markdown],
  );
  const isActiveDraft = plan.status === "draft" && plan.id === activePlanId;

  return (
    <div
      onClick={onExpand}
      className="group w-full cursor-pointer rounded-lg border border-border bg-card/70 px-3 py-2.5 transition-colors hover:border-foreground/20 hover:bg-muted/40"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-semibold text-foreground">
            {plan.title}
          </span>
          {plan.version > 1 && (
            <Badge
              variant="secondary"
              className="h-4 shrink-0 px-1.5 font-mono text-[10px]"
            >
              v{plan.version}
            </Badge>
          )}
        </div>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onExpand();
          }}
          aria-label="Expand plan"
          title="Expand full plan"
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Maximize2 className="size-3.5" />
        </button>
      </div>

      {preview.summary.length > 0 && (
        <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-muted-foreground">
          {preview.summary}
        </p>
      )}

      <div className="mt-2.5 flex items-center justify-end gap-2">
        {isActiveDraft ? (
          <Button
            type="button"
            size="xs"
            disabled={!canProceed}
            onClick={(event) => {
              event.stopPropagation();
              onProceed(plan.id);
            }}
            className="h-6.5 cursor-pointer rounded-md bg-blue-600 px-2.5 text-xs font-medium text-white hover:bg-blue-500 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            Proceed
          </Button>
        ) : plan.status === "approved" ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            <Check className="size-3" />
            Approved
          </span>
        ) : (
          <span className="text-[11px] text-muted-foreground">
            {plan.status === "superseded" ? "Superseded" : "Cancelled"}
          </span>
        )}
      </div>
    </div>
  );
});
