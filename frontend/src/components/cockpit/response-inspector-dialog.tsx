/** Wide modal reader for inspecting formatted Markdown agent responses. */

import { useEffect, useRef, useState } from "react";
import { Check, Copy, LoaderCircle, RotateCcw, X } from "lucide-react";
import { HoverScrollArea } from "@/components/cockpit/hover-scroll-area";
import { MarkdownContent } from "@/components/cockpit/markdown-content";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { copyTextToClipboard } from "@/lib/utils";
import type {
  PlanDocument,
  PromptEntry,
  ReconciliationDocument,
} from "@/types/cockpit";

interface ResponseInspectorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entry: PromptEntry;
  nodeName: string;
  timestamp: string;
  plan?: PlanDocument | null;
  isActivePlan?: boolean;
  canProceed?: boolean;
  onProceed?: (planId: string) => void;
  reconciliation?: ReconciliationDocument | null;
  isActiveReconciliation?: boolean;
  canReconcile?: boolean;
  isReconcileBusy?: boolean;
  onApplyReconciliation?: (reconciliationId: string) => void;
  onRevertReconciliation?: (reconciliationId: string) => void;
}

/**
 * Modal dialog displaying full-width formatted Markdown for an agent response, plan, or reconciliation.
 */
export function ResponseInspectorDialog({
  open,
  onOpenChange,
  entry,
  nodeName,
  timestamp,
  plan,
  isActivePlan = false,
  canProceed = false,
  onProceed,
  reconciliation,
  isActiveReconciliation = false,
  canReconcile = false,
  isReconcileBusy = false,
  onApplyReconciliation,
  onRevertReconciliation,
}: ResponseInspectorDialogProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const markdownContent = plan
    ? plan.markdown
    : reconciliation
      ? reconciliation.markdown
      : entry.response;
  const headerTitle = plan
    ? plan.title
    : reconciliation
      ? reconciliation.title
      : nodeName;
  const headerKind = plan
    ? "Plan"
    : reconciliation
      ? "Reconciliation"
      : "Summary";

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(markdownContent);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1500);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[85vh] max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl lg:max-w-4xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-4 py-2.5">
          <DialogHeader className="min-w-0 flex-1">
            <DialogTitle className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
              <span className="shrink-0">{headerKind}</span>
              <span className="shrink-0 font-normal text-muted-foreground">
                -
              </span>
              <span className="min-w-0 truncate font-normal text-muted-foreground">
                {headerTitle}
              </span>
              {timestamp && (
                <>
                  <span className="shrink-0 font-normal text-muted-foreground">
                    -
                  </span>
                  <span className="shrink-0 font-normal tabular-nums text-muted-foreground">
                    {timestamp}
                  </span>
                </>
              )}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Inspect formatted Markdown output from the agent prompt turn.
            </DialogDescription>
          </DialogHeader>

          <div className="flex shrink-0 items-center gap-1.5">
            {plan && isActivePlan && onProceed && (
              <Button
                type="button"
                size="xs"
                disabled={!canProceed}
                onClick={() => {
                  onProceed(plan.id);
                  onOpenChange(false);
                }}
                className="h-7 cursor-pointer rounded-md bg-blue-600 px-2.5 text-xs font-medium text-white hover:bg-blue-500 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                Proceed
              </Button>
            )}

            {reconciliation &&
              isActiveReconciliation &&
              onApplyReconciliation &&
              onRevertReconciliation && (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={!canReconcile || isReconcileBusy}
                    onClick={() => {
                      onRevertReconciliation(reconciliation.id);
                      onOpenChange(false);
                    }}
                    className="h-7 cursor-pointer gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    <RotateCcw className="size-3" />
                    Revert
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    disabled={!canReconcile || isReconcileBusy}
                    onClick={() => {
                      onApplyReconciliation(reconciliation.id);
                      onOpenChange(false);
                    }}
                    className="h-7 cursor-pointer gap-1 rounded-md bg-blue-600 px-2.5 text-xs font-medium text-white hover:bg-blue-500 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    {isReconcileBusy && (
                      <LoaderCircle className="size-3 animate-spin" />
                    )}
                    Reconcile
                  </Button>
                </>
              )}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void handleCopy()}
              aria-label={plan ? "Copy plan markdown" : "Copy response markdown"}
              className="gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              {copied ? (
                <>
                  <Check className="size-3.5 text-emerald-500" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="size-3.5" />
                  <span>Copy</span>
                </>
              )}
            </Button>

            <DialogClose
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Close response inspector"
                  className="text-muted-foreground hover:text-foreground"
                />
              }
            >
              <X className="size-4" />
            </DialogClose>
          </div>
        </div>

        <HoverScrollArea className="min-h-0 flex-1 overflow-hidden">
          <div className="min-w-0 p-5">
            <MarkdownContent content={markdownContent} variant="reader" />
          </div>
        </HoverScrollArea>
      </DialogContent>
    </Dialog>
  );
}
