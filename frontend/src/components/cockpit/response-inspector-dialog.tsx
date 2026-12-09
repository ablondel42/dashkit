/** Wide modal reader for inspecting rendered or raw Markdown agent responses. */

import { useEffect, useRef, useState } from "react";
import { Check, Code2, Copy, Eye, X } from "lucide-react";
import { MarkdownContent } from "@/components/cockpit/markdown-content";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn, copyTextToClipboard } from "@/lib/utils";
import type { PromptEntry } from "@/types/cockpit";

interface ResponseInspectorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entry: PromptEntry;
  nodeName: string;
  statusLabel: string;
  statusClassName: string;
  scopeLabel: string;
  isIsolatedScope: boolean;
  timestamp: string;
}

/**
 * Modal dialog displaying full-width formatted Markdown or raw source for an agent prompt turn.
 */
export function ResponseInspectorDialog({
  open,
  onOpenChange,
  entry,
  nodeName,
  statusLabel,
  statusClassName,
  scopeLabel,
  isIsolatedScope,
  timestamp,
}: ResponseInspectorDialogProps) {
  const [viewMode, setViewMode] = useState<"rendered" | "raw">("rendered");
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(entry.response);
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
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-3">
          <DialogHeader className="min-w-0 flex-1 gap-1.5">
            <DialogTitle className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
              <span>Agent Response</span>
              <span className="truncate font-normal text-muted-foreground">
                — {nodeName}
              </span>
            </DialogTitle>
            <DialogDescription className="sr-only">
              Inspect formatted or raw Markdown output from the agent prompt turn.
            </DialogDescription>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant="outline"
                className={cn("h-5 px-1.5 text-[10px]", statusClassName)}
              >
                {statusLabel}
              </Badge>
              <Badge
                variant="secondary"
                className={cn(
                  "h-5 px-1.5 text-[10px]",
                  isIsolatedScope
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : "bg-secondary text-secondary-foreground",
                )}
              >
                {scopeLabel}
              </Badge>
              {timestamp && (
                <span className="font-mono text-[10px] text-muted-foreground">
                  {timestamp}
                </span>
              )}
            </div>
          </DialogHeader>

          <div className="flex shrink-0 items-center gap-2">
            <div
              role="group"
              aria-label="Response view mode"
              className="inline-flex items-center rounded-md border border-border bg-muted/50 p-0.5"
            >
              <Button
                type="button"
                variant={viewMode === "rendered" ? "secondary" : "ghost"}
                size="xs"
                aria-pressed={viewMode === "rendered"}
                onClick={() => setViewMode("rendered")}
                className="gap-1 px-2 text-[11px]"
              >
                <Eye className="size-3" />
                <span>Rendered</span>
              </Button>
              <Button
                type="button"
                variant={viewMode === "raw" ? "secondary" : "ghost"}
                size="xs"
                aria-pressed={viewMode === "raw"}
                onClick={() => setViewMode("raw")}
                className="gap-1 px-2 text-[11px]"
              >
                <Code2 className="size-3" />
                <span>Raw</span>
              </Button>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopy()}
              aria-label="Copy response markdown"
              className="gap-1.5 text-xs"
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
                />
              }
            >
              <X className="size-4" />
            </DialogClose>
          </div>
        </div>

        {entry.prompt.trim().length > 0 && (
          <div
            title={entry.prompt}
            className="flex shrink-0 items-baseline gap-2 border-b border-border/70 bg-muted/30 px-4 py-2 text-xs text-muted-foreground"
          >
            <span className="shrink-0 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Prompt
            </span>
            <span className="line-clamp-2 min-w-0 text-foreground/85">
              {entry.prompt}
            </span>
          </div>
        )}

        <ScrollArea className="min-h-0 flex-1 overflow-hidden">
          <div className="min-w-0 p-5">
            {viewMode === "rendered" ? (
              <MarkdownContent content={entry.response} variant="reader" />
            ) : (
              <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-muted/35 p-4 font-mono text-xs leading-relaxed text-foreground/90">
                {entry.response}
              </pre>
            )}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
