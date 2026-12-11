/** Card displaying a single prompt turn with collapsible thoughts, tool calls, and Markdown response. */

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Ban,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Maximize2,
  Wrench,
} from "lucide-react";
import { ToolCallPill } from "@/components/cockpit/inspector/tool-call-pill";
import { MarkdownContent } from "@/components/cockpit/markdown-content";
import { ResponseInspectorDialog } from "@/components/cockpit/response-inspector-dialog";
import { Badge } from "@/components/ui/badge";
import {
  formatSessionScope,
  formatTimestamp,
  getPromptStatusMeta,
} from "@/lib/inspector";
import { cn, copyTextToClipboard } from "@/lib/utils";
import type { PromptEntry } from "@/types/cockpit";

interface PromptTurnCardProps {
  entry: PromptEntry;
  nodeName: string;
}

/** Render one prompt turn including prompt text, thoughts, tool calls, response, and errors. */
export function PromptTurnCard({ entry, nodeName }: PromptTurnCardProps) {
  const [thoughtsOpen, setThoughtsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [copiedResponse, setCopiedResponse] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyResponse = async () => {
    const ok = await copyTextToClipboard(entry.response);
    if (!ok) return;
    setCopiedResponse(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedResponse(false);
      copyTimerRef.current = null;
    }, 1500);
  };

  const scopeInfo = formatSessionScope(entry.sessionScope, entry.nodeId);
  const statusMeta = getPromptStatusMeta(entry.status);
  const timestamp = formatTimestamp(entry.createdAt);
  const hasThoughts = entry.thoughts.trim().length > 0;
  const runningTools = entry.toolCalls.filter(
    (tc) => tc.status === "running",
  ).length;
  const flaggedTools = entry.toolCalls.filter(
    (tc) => tc.status === "error" || tc.status === "denied",
  ).length;

  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-border bg-background/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant="outline"
            className={cn("h-5 gap-1 px-1.5 text-[10px]", statusMeta.className)}
          >
            {entry.status === "running" && (
              <Loader2 className="size-2.5 animate-spin" />
            )}
            {entry.status === "completed" && <Check className="size-2.5" />}
            {entry.status === "cancelled" && <Ban className="size-2.5" />}
            {entry.status === "error" && <AlertCircle className="size-2.5" />}
            {statusMeta.label}
          </Badge>

          <Badge
            variant="secondary"
            className={cn(
              "h-5 px-1.5 text-[10px]",
              scopeInfo.isIsolated
                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                : "bg-secondary text-secondary-foreground",
            )}
          >
            {scopeInfo.label}
          </Badge>
        </div>

        {timestamp && (
          <span className="font-mono text-[10px] text-muted-foreground">
            {timestamp}
          </span>
        )}
      </div>

      {entry.prompt.trim().length > 0 && (
        <div className="rounded-md bg-muted/60 px-2.5 py-2 text-xs leading-relaxed text-foreground">
          <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Prompt
          </div>
          <p className="whitespace-pre-wrap break-words">{entry.prompt}</p>
        </div>
      )}

      {hasThoughts && (
        <div className="rounded-md border border-border/80 bg-muted/30">
          <button
            type="button"
            aria-expanded={thoughtsOpen}
            onClick={() => setThoughtsOpen((prev) => !prev)}
            className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {thoughtsOpen ? (
              <ChevronDown className="size-3.5 shrink-0" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0" />
            )}
            <Brain className="size-3 shrink-0" />
            <span>Thoughts</span>
          </button>
          {thoughtsOpen && (
            <div className="border-t border-border/70 px-2.5 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-muted-foreground">
              {entry.thoughts}
            </div>
          )}
        </div>
      )}

      {entry.toolCalls.length > 0 && (
        <div className="rounded-md border border-border/80 bg-muted/30">
          <button
            type="button"
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span className="flex items-center gap-1.5">
              {toolsOpen ? (
                <ChevronDown className="size-3.5 shrink-0" />
              ) : (
                <ChevronRight className="size-3.5 shrink-0" />
              )}
              <Wrench className="size-3 shrink-0" />
              <span>Tool Calls ({entry.toolCalls.length})</span>
            </span>
            {(runningTools > 0 || flaggedTools > 0) && (
              <span className="flex items-center gap-1.5 text-[10px]">
                {runningTools > 0 && (
                  <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
                    <Loader2 className="size-2.5 animate-spin" />
                    {runningTools}
                  </span>
                )}
                {flaggedTools > 0 && (
                  <span className="text-amber-600 dark:text-amber-400">
                    {flaggedTools} flagged
                  </span>
                )}
              </span>
            )}
          </button>
          {toolsOpen && (
            <div className="flex flex-wrap gap-1.5 border-t border-border/70 px-2.5 py-2">
              {entry.toolCalls.map((toolCall) => (
                <ToolCallPill key={toolCall.id} toolCall={toolCall} />
              ))}
            </div>
          )}
        </div>
      )}

      {entry.response.length > 0 ? (
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-1">
            <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Response
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleCopyResponse()}
                aria-label="Copy response markdown"
                title="Copy Markdown"
                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {copiedResponse ? (
                  <>
                    <Check className="size-2.5 text-emerald-500" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-2.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setInspectorOpen(true)}
                aria-label="Inspect agent response"
                title="Open Markdown inspector"
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-border/80 bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <Maximize2 className="size-2.5" />
                <span>Inspect</span>
              </button>
            </div>
          </div>

          <MarkdownContent content={entry.response} variant="compact" />

          <ResponseInspectorDialog
            open={inspectorOpen}
            onOpenChange={setInspectorOpen}
            entry={entry}
            nodeName={nodeName}
            statusLabel={statusMeta.label}
            statusClassName={statusMeta.className}
            scopeLabel={scopeInfo.label}
            isIsolatedScope={scopeInfo.isIsolated}
            timestamp={timestamp}
          />
        </div>
      ) : entry.status === "running" ? (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" />
          <span>Waiting for agent output…</span>
        </div>
      ) : null}

      {entry.error && (
        <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span className="whitespace-pre-wrap break-words">{entry.error}</span>
        </div>
      )}
    </div>
  );
}
