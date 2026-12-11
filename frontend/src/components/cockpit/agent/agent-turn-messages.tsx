/** Chat turn message items rendering user prompts, collapsible agent traces, and Markdown replies. */

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Ban,
  Check,
  CircleCheck,
  Copy,
  LoaderCircle,
  Maximize2,
  ShieldAlert,
  Wrench,
  XCircle,
} from "lucide-react";
import { MarkdownContent } from "@/components/cockpit/markdown-content";
import { ResponseInspectorDialog } from "@/components/cockpit/response-inspector-dialog";
import { Badge } from "@/components/ui/badge";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import {
  Message,
  MessageContent,
  MessageFooter,
} from "@/components/ui/message";
import { MessageScrollerItem } from "@/components/ui/message-scroller";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import {
  formatSessionScope,
  formatTimestamp,
  getPromptStatusMeta,
} from "@/lib/inspector";
import { cn, copyTextToClipboard } from "@/lib/utils";
import type { PromptEntry, ToolCallRecord } from "@/types/cockpit";

interface AgentTurnMessagesProps {
  entry: PromptEntry;
  nodeName: string;
}

/** Return visual status metadata for an agent tool call trace row. */
function getToolTracePresentation(status: ToolCallRecord["status"]) {
  switch (status) {
    case "running":
      return {
        lineStatus: "running" as const,
        verb: "Running",
        icon: <LoaderCircle className="animate-spin" />,
      };
    case "denied":
      return {
        lineStatus: "error" as const,
        verb: "Denied",
        icon: <ShieldAlert />,
      };
    case "error":
      return {
        lineStatus: "error" as const,
        verb: "Failed",
        icon: <XCircle />,
      };
    case "completed":
      return {
        lineStatus: undefined,
        verb: "Ran",
        icon: <Wrench />,
      };
  }
}

/** Render collapsible reasoning steps while thinking or after completion. */
function ReasoningTraceRow({
  text,
  running,
}: {
  text: string;
  running: boolean;
}) {
  const [open, setOpen] = useState<boolean | undefined>(undefined);

  return (
    <TraceCollapsible
      open={open ?? running}
      onOpenChange={(next) => setOpen(next)}
    >
      <TraceCollapsibleTrigger>
        <TraceLine
          status={running ? "running" : undefined}
          className="text-xs"
        >
          <TraceIcon>
            {running ? (
              <LoaderCircle className="animate-spin" />
            ) : (
              <CircleCheck />
            )}
          </TraceIcon>
          <TraceTitle>{running ? "Thinking" : "Thought"}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="whitespace-pre-wrap text-xs">
        {text}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

/** Pretty-print JSON tool output strings when possible, otherwise return trimmed text. */
function formatToolOutput(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

/** Render a bounded scrollable payload block styled with Dashkit's custom ScrollArea scrollbar. */
function ToolPayloadBox({
  text,
  variant = "default",
}: {
  text: string;
  variant?: "default" | "error";
}) {
  return (
    <ScrollArea
      className={cn(
        "flex max-h-48 flex-col overflow-hidden rounded-md border *:data-[slot=scroll-area-viewport]:max-h-48 *:data-[slot=scroll-area-viewport]:overflow-x-hidden!",
        variant === "error"
          ? "border-destructive/30 bg-destructive/10 text-destructive"
          : "border-border bg-muted/40 text-foreground/90",
      )}
    >
      <pre className="p-2 pr-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap wrap-break-word">
        {text}
      </pre>
    </ScrollArea>
  );
}

/** Render one MCP tool invocation row with expandable input and output details. */
function ToolTraceRow({ toolCall }: { toolCall: ToolCallRecord }) {
  const hasInput =
    toolCall.input !== null && Object.keys(toolCall.input).length > 0;
  const rawOutput = toolCall.output ?? "";
  const hasOutput = rawOutput.trim().length > 0;
  const isFinished = toolCall.status !== "running";
  const isFailure = toolCall.status === "error" || toolCall.status === "denied";
  const hasDetails = hasInput || hasOutput || isFinished;
  const { lineStatus, verb, icon } = getToolTracePresentation(toolCall.status);

  const line = (
    <TraceLine
      status={lineStatus}
      className="text-xs"
    >
      <TraceIcon>{icon}</TraceIcon>
      <TraceTitle>
        {verb} <span className="font-mono text-xs">{toolCall.name}</span>
      </TraceTitle>
    </TraceLine>
  );

  if (!hasDetails) {
    return line;
  }

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="space-y-2 text-xs">
        {(hasInput || isFinished) && (
          <div>
            <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Input
            </div>
            {hasInput ? (
              <ToolPayloadBox text={JSON.stringify(toolCall.input, null, 2)} />
            ) : (
              <p className="rounded-md border border-dashed border-border/80 bg-muted/20 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                No input parameters.
              </p>
            )}
          </div>
        )}
        {(hasOutput || isFinished) && (
          <div>
            <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Output
            </div>
            {hasOutput ? (
              <ToolPayloadBox
                text={formatToolOutput(rawOutput)}
                variant={isFailure ? "error" : "default"}
              />
            ) : (
              <p className="rounded-md border border-dashed border-border/80 bg-muted/20 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                No output recorded for this tool call.
              </p>
            )}
          </div>
        )}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

/** Render a single prompt turn as a scroll-anchored user bubble and an assistant message row. */
export function AgentTurnMessages({ entry, nodeName }: AgentTurnMessagesProps) {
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

  const hasPrompt = entry.prompt.trim().length > 0;
  const hasThoughts = entry.thoughts.trim().length > 0;
  const hasRunningTool = entry.toolCalls.some(
    (toolCall) => toolCall.status === "running",
  );
  const isReasoningStreaming =
    entry.status === "running" &&
    entry.response.length === 0 &&
    !hasRunningTool &&
    entry.toolCalls.length === 0;
  const showFallbackThinking =
    entry.status === "running" &&
    entry.response.length === 0 &&
    !hasRunningTool &&
    !(hasThoughts && isReasoningStreaming);
  const showTrace =
    hasThoughts || entry.toolCalls.length > 0 || showFallbackThinking;
  const showFooter = entry.response.length > 0 || entry.status !== "running";

  return (
    <>
      {hasPrompt && (
        <MessageScrollerItem
          messageId={`${entry.id}:user`}
          scrollAnchor
        >
          <Message align="end">
            <MessageContent>
              <Bubble
                align="end"
                variant="muted"
              >
                <BubbleContent className="whitespace-pre-wrap text-xs">
                  {entry.prompt}
                </BubbleContent>
              </Bubble>
            </MessageContent>
          </Message>
        </MessageScrollerItem>
      )}

      <MessageScrollerItem messageId={`${entry.id}:assistant`}>
        <Message>
          <MessageContent className="gap-2.5">
            {showTrace && (
              <Trace>
                {hasThoughts && (
                  <ReasoningTraceRow
                    text={entry.thoughts}
                    running={isReasoningStreaming}
                  />
                )}
                {entry.toolCalls.map((toolCall) => (
                  <ToolTraceRow
                    key={toolCall.id}
                    toolCall={toolCall}
                  />
                ))}
                {showFallbackThinking && (
                  <TraceLine
                    status="running"
                    className="text-xs"
                  >
                    <TraceIcon>
                      <LoaderCircle className="animate-spin" />
                    </TraceIcon>
                    <TraceTitle>Thinking…</TraceTitle>
                  </TraceLine>
                )}
              </Trace>
            )}

            {entry.response.length > 0 && (
              <MarkdownContent
                content={entry.response}
                variant="compact"
              />
            )}

            {entry.error && (
              <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <span className="whitespace-pre-wrap wrap-break-word">
                  {entry.error}
                </span>
              </div>
            )}

            {entry.status === "cancelled" && !entry.error && (
              <div className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                <Ban className="size-3.5 shrink-0" />
                <span>Turn cancelled</span>
              </div>
            )}

            {showFooter && (
              <MessageFooter className="justify-between gap-2 px-0 pt-0.5">
                <div className="flex items-center gap-1">
                  {entry.response.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleCopyResponse()}
                        aria-label="Copy response markdown"
                        title="Copy Markdown"
                        className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        {copiedResponse ? (
                          <>
                            <Check className="size-3 text-emerald-500" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="size-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => setInspectorOpen(true)}
                        aria-label="Inspect agent response"
                        title="Open Markdown inspector"
                        className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <Maximize2 className="size-3" />
                        <span>Inspect</span>
                      </button>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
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
                  {timestamp && (
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {timestamp}
                    </span>
                  )}
                </div>
              </MessageFooter>
            )}

            {entry.response.length > 0 && (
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
            )}
          </MessageContent>
        </Message>
      </MessageScrollerItem>
    </>
  );
}
