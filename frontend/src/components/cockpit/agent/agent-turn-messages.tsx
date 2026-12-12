/** Chat turn message items rendering user prompts, collapsible Chain of Thought, and Markdown replies. */

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { UIEvent } from "react";
import {
  AlertCircle,
  Ban,
  BookOpen,
  Check,
  CircleAlert,
  CircleCheck,
  Copy,
  LoaderCircle,
  Maximize2,
  Undo2,
} from "lucide-react";
import { PlanSummaryCard } from "@/components/cockpit/agent/plan-card";
import { QuestionCard } from "@/components/cockpit/agent/question-card";
import { ReconciliationSummaryCard } from "@/components/cockpit/agent/reconciliation-card";
import { HoverScrollArea } from "@/components/cockpit/hover-scroll-area";
import { MarkdownContent } from "@/components/cockpit/markdown-content";
import { ResponseInspectorDialog } from "@/components/cockpit/response-inspector-dialog";
import { Badge } from "@/components/ui/badge";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import {
  Message,
  MessageContent,
  MessageFooter,
} from "@/components/ui/message";
import { MessageScrollerItem } from "@/components/ui/message-scroller";
import { Progress } from "@/components/ui/progress";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import {
  extractResponsePreview,
  formatRelativeTime,
  formatTimestamp,
  formatTokenCount,
  formatToolStepLabel,
  getToolCallTargetHint,
  groupConsecutiveToolCalls,
} from "@/lib/inspector";
import type { ToolCallGroup } from "@/lib/inspector";
import { cn, copyTextToClipboard } from "@/lib/utils";
import type {
  PromptEntry,
  QuestionAnswer,
  SessionContextUsage,
  ToolCallRecord,
  ToolCallStatus,
} from "@/types/cockpit";

interface AgentTurnMessagesProps {
  entry: PromptEntry;
  nodeName: string;
  planMode: boolean;
  activePlanId: string | null;
  reconciliationMode: boolean;
  activeReconciliationId: string | null;
  reconcilingId: string | null;
  canInteract: boolean;
  isUndoDisabled: boolean;
  isReverting: boolean;
  onUndoPrompt: (entry: PromptEntry) => Promise<void>;
  onSubmitQuestionAnswers: (
    answeredEntryId: string,
    answers: QuestionAnswer[],
    promptText: string,
  ) => void;
  onProceedPlan: (planId: string) => void;
  onApplyReconciliation: (reconciliationId: string) => void;
  onRevertReconciliation: (reconciliationId: string) => void;
}

const RING_RADIUS = 5.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/** Format reported session cost safely when currency metadata is supplied by ACP. */
function formatSessionCost(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** Compact color-coded context usage badge with hover card displaying dynamic token breakdown. */
export const ContextUsageIndicator = memo(function ContextUsageIndicator({
  usage,
}: {
  usage: SessionContextUsage | null;
}) {
  const hasSize = usage != null && usage.size > 0;
  const hasUsed = usage != null && usage.used > 0;
  const clampedPercent = hasSize
    ? Math.max(0, Math.min(100, usage.percent))
    : 0;
  const roundedPercent = Math.round(clampedPercent);
  const dashOffset = RING_CIRCUMFERENCE * (1 - clampedPercent / 100);
  const label =
    clampedPercent > 0 && clampedPercent < 1 ? "<1%" : `${roundedPercent}%`;
  const toneClass =
    roundedPercent > 70
      ? "border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-400"
      : roundedPercent >= 50
        ? "border-orange-500/40 bg-orange-500/15 text-orange-600 dark:text-orange-400"
        : "border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400";
  const progressToneClass =
    roundedPercent > 70
      ? "**:data-[slot=progress-indicator]:bg-red-500"
      : roundedPercent >= 50
        ? "**:data-[slot=progress-indicator]:bg-orange-500"
        : "**:data-[slot=progress-indicator]:bg-emerald-500";
  const headerSummary = hasSize
    ? `${formatTokenCount(usage.used)} / ${formatTokenCount(usage.size)}`
    : hasUsed
      ? formatTokenCount(usage.used)
      : "0%";

  const rows: Array<{ label: string; value: string }> = [];
  if (usage != null) {
    const hasBreakdown =
      usage.inputTokens != null ||
      usage.outputTokens != null ||
      usage.thoughtTokens != null;
    if (hasBreakdown) {
      if (usage.inputTokens != null) {
        rows.push({ label: "Input", value: formatTokenCount(usage.inputTokens) });
      }
      if (usage.outputTokens != null) {
        rows.push({
          label: "Output",
          value: formatTokenCount(usage.outputTokens),
        });
      }
      if (usage.thoughtTokens != null) {
        rows.push({
          label: "Reasoning",
          value: formatTokenCount(usage.thoughtTokens),
        });
      }
      if (usage.cachedReadTokens != null && usage.cachedReadTokens > 0) {
        rows.push({
          label: "Cached read",
          value: formatTokenCount(usage.cachedReadTokens),
        });
      }
      if (usage.cachedWriteTokens != null && usage.cachedWriteTokens > 0) {
        rows.push({
          label: "Cached write",
          value: formatTokenCount(usage.cachedWriteTokens),
        });
      }
    } else if (hasSize || hasUsed) {
      rows.push({ label: "Used", value: formatTokenCount(usage.used) });
      if (hasSize) {
        rows.push({
          label: "Remaining",
          value: formatTokenCount(Math.max(0, usage.size - usage.used)),
        });
      }
      rows.push({ label: "Utilization", value: `${clampedPercent}%` });
    }
    if (usage.costAmount != null && usage.costCurrency) {
      rows.push({
        label: "Cost",
        value: formatSessionCost(usage.costAmount, usage.costCurrency),
      });
    }
  }

  return (
    <HoverCard>
      <HoverCardTrigger
        delay={10}
        closeDelay={100}
        render={
          <span className="inline-flex cursor-default">
            <Badge
              variant="outline"
              aria-label={`Context usage ${label}`}
              className={cn(
                "h-6 cursor-default gap-1 rounded-md px-2 font-mono text-[11px] font-medium tabular-nums",
                toneClass,
              )}
            >
              <svg
                viewBox="0 0 16 16"
                aria-hidden="true"
                className="size-3 -rotate-90 shrink-0"
              >
                <circle
                  cx="8"
                  cy="8"
                  r={RING_RADIUS}
                  fill="none"
                  stroke="currentColor"
                  strokeOpacity="0.3"
                  strokeWidth="2"
                />
                <circle
                  cx="8"
                  cy="8"
                  r={RING_RADIUS}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={dashOffset}
                />
              </svg>
              <span>{label}</span>
            </Badge>
          </span>
        }
      />
      <HoverCardContent
        side="top"
        align="start"
        sideOffset={8}
        className="flex w-64 flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="font-medium">Context</span>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {headerSummary}
          </span>
        </div>
        <Progress
          value={clampedPercent}
          aria-label="Context used"
          className={progressToneClass}
        />
        {rows.length > 0 ? (
          <div className="flex flex-col gap-1 text-sm">
            {rows.map((row) => (
              <div
                key={row.label}
                className="flex justify-between gap-3"
              >
                <span className="text-muted-foreground">{row.label}</span>
                <span className="font-mono text-xs tabular-nums">
                  {row.value}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            No context usage recorded yet.
          </p>
        )}
      </HoverCardContent>
    </HoverCard>
  );
});

const RELATIVE_CLOCK_INTERVAL_MS = 30_000;
let relativeClockNow = Date.now();
const relativeClockListeners = new Set<() => void>();
let relativeClockTimer: ReturnType<typeof setInterval> | null = null;

/** Subscribe to a shared 30s clock so elapsed labels stay fresh without per-message timers. */
function subscribeRelativeClock(listener: () => void): () => void {
  relativeClockListeners.add(listener);
  if (relativeClockTimer === null) {
    relativeClockTimer = setInterval(() => {
      relativeClockNow = Date.now();
      for (const notify of relativeClockListeners) {
        notify();
      }
    }, RELATIVE_CLOCK_INTERVAL_MS);
  }
  return () => {
    relativeClockListeners.delete(listener);
    if (relativeClockListeners.size === 0 && relativeClockTimer !== null) {
      clearInterval(relativeClockTimer);
      relativeClockTimer = null;
    }
  };
}

function getRelativeClockSnapshot(): number {
  return relativeClockNow;
}

/** Leaf elapsed-time label driven by the shared 30-second clock. */
const RelativeTime = memo(function RelativeTime({ iso }: { iso: string }) {
  const nowMs = useSyncExternalStore(
    subscribeRelativeClock,
    getRelativeClockSnapshot,
  );
  const label = formatRelativeTime(iso, nowMs);
  if (!label) return null;
  const fullTimestamp = formatTimestamp(iso);

  return (
    <span
      title={fullTimestamp || undefined}
      className="tabular-nums text-[11px] text-muted-foreground"
    >
      {label}
    </span>
  );
});

type StepIconStatus = "running" | "error";

/** Render the uniform status icon used on top-level Chain-of-Thought headers. */
function StatusIcon({ status }: { status?: StepIconStatus }) {
  if (status === "running") {
    return <LoaderCircle className="animate-spin" />;
  }
  if (status === "error") {
    return <CircleAlert />;
  }
  return <CircleCheck />;
}

/** Map a single ToolCallStatus onto TraceLine status styling. */
function getSingleToolLineStatus(
  status: ToolCallStatus,
): "running" | "error" | undefined {
  if (status === "running") return "running";
  if (status === "error" || status === "denied") return "error";
  return undefined;
}

/** Lazily mounted scrollable reasoning text wrapper inside collapsible content. */
const ReasoningBody = memo(function ReasoningBody({
  text,
  streaming,
}: {
  text: string;
  streaming: boolean;
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const prevTextLengthRef = useRef(text.length);

  const handleViewportScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      const el = event.currentTarget;
      stickToBottomRef.current =
        el.scrollHeight - el.clientHeight - el.scrollTop <= 24;
    },
    [],
  );

  useLayoutEffect(() => {
    const el = viewportRef.current;
    const grew = text.length > prevTextLengthRef.current;
    prevTextLengthRef.current = text.length;
    if (!el || (!streaming && !grew)) return;
    if (stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [text, streaming]);

  return (
    <HoverScrollArea
      viewportRef={viewportRef}
      onViewportScroll={handleViewportScroll}
      className="flex max-h-60 flex-col overflow-hidden *:data-[slot=scroll-area-viewport]:max-h-60 *:data-[slot=scroll-area-viewport]:overflow-x-hidden!"
    >
      <div className="pr-3 whitespace-pre-wrap wrap-break-word">{text}</div>
    </HoverScrollArea>
  );
});

/** Render collapsible reasoning step while thinking or after completion. */
const ReasoningStepRow = memo(function ReasoningStepRow({
  text,
  running,
  streaming,
}: {
  text: string;
  running: boolean;
  streaming: boolean;
}) {
  const [open, setOpen] = useState<boolean | undefined>(undefined);

  return (
    <TraceCollapsible
      open={open ?? running}
      onOpenChange={setOpen}
    >
      <TraceCollapsibleTrigger>
        <TraceLine
          status={running ? "running" : undefined}
          className="text-xs"
        >
          <TraceTitle>{running ? "Thinking" : "Thought"}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="text-xs">
        <ReasoningBody
          text={text}
          streaming={streaming}
        />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
});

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
const ToolPayloadBox = memo(function ToolPayloadBox({
  text,
  variant = "default",
}: {
  text: string;
  variant?: "default" | "error";
}) {
  return (
    <HoverScrollArea
      bottomBlurClassName="h-4"
      className={cn(
        "flex max-h-48 flex-col overflow-hidden rounded-md border [--dashkit-scroll-fade-size:1rem] *:data-[slot=scroll-area-viewport]:max-h-48 *:data-[slot=scroll-area-viewport]:overflow-x-hidden!",
        variant === "error"
          ? "border-destructive/30 bg-destructive/10 text-destructive"
          : "border-border bg-muted/40 text-foreground/90",
      )}
    >
      <pre className="p-2 pr-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap wrap-break-word">
        {text}
      </pre>
    </HoverScrollArea>
  );
});

/** Lazily formatted tool Input & Output details mounted only when the step is expanded. */
const ToolCallDetails = memo(function ToolCallDetails({
  toolCall,
}: {
  toolCall: ToolCallRecord;
}) {
  const hasInput =
    toolCall.input !== null && Object.keys(toolCall.input).length > 0;
  const formattedInput = useMemo(
    () => (hasInput ? JSON.stringify(toolCall.input, null, 2) : null),
    [hasInput, toolCall.input],
  );
  const rawOutput = toolCall.output ?? "";
  const hasOutput = rawOutput.trim().length > 0;
  const formattedOutput = useMemo(
    () => (hasOutput ? formatToolOutput(rawOutput) : null),
    [hasOutput, rawOutput],
  );
  const isFinished = toolCall.status !== "running";
  const isFailure =
    toolCall.status === "error" || toolCall.status === "denied";

  return (
    <>
      <div className="truncate font-mono text-[10px] text-muted-foreground/80">
        {toolCall.name}
      </div>

      {(formattedInput !== null || isFinished) && (
        <div>
          <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Input
          </div>
          {formattedInput !== null ? (
            <ToolPayloadBox text={formattedInput} />
          ) : (
            <p className="rounded-md border border-dashed border-border/80 bg-muted/20 px-2.5 py-1.5 text-[11px] text-muted-foreground">
              No input parameters.
            </p>
          )}
        </div>
      )}

      {(formattedOutput !== null || isFinished) && (
        <div>
          <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Output
          </div>
          {formattedOutput !== null ? (
            <ToolPayloadBox
              text={formattedOutput}
              variant={isFailure ? "error" : "default"}
            />
          ) : (
            <p className="rounded-md border border-dashed border-border/80 bg-muted/20 px-2.5 py-1.5 text-[11px] text-muted-foreground">
              No output recorded for this tool call.
            </p>
          )}
        </div>
      )}
    </>
  );
});

/** Render one standalone or grouped-child MCP tool invocation row. */
const ToolStepRow = memo(function ToolStepRow({
  toolCall,
  groupedIndex,
}: {
  toolCall: ToolCallRecord;
  groupedIndex?: number;
}) {
  const hasInput =
    toolCall.input !== null && Object.keys(toolCall.input).length > 0;
  const hasOutput = (toolCall.output ?? "").trim().length > 0;
  const isFinished = toolCall.status !== "running";
  const hasDetails = hasInput || hasOutput || isFinished;
  const lineStatus = getSingleToolLineStatus(toolCall.status);
  const targetHint = getToolCallTargetHint(toolCall);

  let label: string;
  if (groupedIndex === undefined) {
    label = formatToolStepLabel(toolCall.name, toolCall.status, 1, targetHint);
  } else {
    const statusPrefix =
      toolCall.status === "running"
        ? "Running · "
        : toolCall.status === "error"
          ? "Failed · "
          : toolCall.status === "denied"
            ? "Denied · "
            : "";
    label = `${statusPrefix}${targetHint ?? toolCall.name}`;
  }

  const line = (
    <TraceLine
      status={lineStatus}
      className="text-xs"
    >
      <TraceTitle>{label}</TraceTitle>
      {groupedIndex !== undefined && (
        <TraceDescription className="font-mono text-[10px]">
          #{groupedIndex}
        </TraceDescription>
      )}
    </TraceLine>
  );

  if (!hasDetails) {
    return line;
  }

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="space-y-2 text-xs">
        <ToolCallDetails toolCall={toolCall} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
});

/** Lazily mounted nested list of tool calls inside an expanded identical-tool group. */
const ToolGroupItems = memo(function ToolGroupItems({
  items,
}: {
  items: ToolCallRecord[];
}) {
  return (
    <Trace className="gap-1.5">
      {items.map((item, idx) => (
        <ToolStepRow
          key={item.id}
          toolCall={item}
          groupedIndex={idx + 1}
        />
      ))}
    </Trace>
  );
});

/** Collapse a consecutive run of identically named tool calls into one expandable row with count badge. */
const ToolGroupStepRow = memo(function ToolGroupStepRow({
  group,
}: {
  group: ToolCallGroup;
}) {
  let runningCount = 0;
  let deniedCount = 0;
  let failedCount = 0;

  for (const item of group.items) {
    if (item.status === "running") {
      runningCount += 1;
    } else if (item.status === "denied") {
      deniedCount += 1;
      failedCount += 1;
    } else if (item.status === "error") {
      failedCount += 1;
    }
  }

  const count = group.items.length;
  let lineStatus: "running" | "error" | undefined;
  let labelStatus: ToolCallStatus;

  if (runningCount > 0) {
    lineStatus = "running";
    labelStatus = "running";
  } else if (deniedCount === count) {
    lineStatus = "error";
    labelStatus = "denied";
  } else if (failedCount > 0) {
    lineStatus = "error";
    labelStatus = failedCount === count ? "error" : "completed";
  } else {
    labelStatus = "completed";
  }

  const label = formatToolStepLabel(group.name, labelStatus, count);
  const hasPartialFailure = failedCount > 0 && failedCount < count;
  const countBadge = hasPartialFailure
    ? `×${count} · ${failedCount} failed`
    : `×${count}`;

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceLine
          status={lineStatus}
          className="text-xs"
        >
          <TraceTitle>{label}</TraceTitle>
          <TraceDescription
            className={cn(
              "rounded px-1.5 py-0.5 font-mono text-[10px] leading-none",
              failedCount > 0
                ? "bg-destructive/15 text-destructive"
                : "bg-muted text-muted-foreground",
            )}
          >
            {countBadge}
          </TraceDescription>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <ToolGroupItems items={group.items} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
});

/** Lazily mounted structured steps inside an expanded Chain of Thought container. */
const ChainOfThoughtSteps = memo(function ChainOfThoughtSteps({
  thoughts,
  hasThoughts,
  streaming,
  toolCallGroups,
}: {
  thoughts: string;
  hasThoughts: boolean;
  streaming: boolean;
  toolCallGroups: ToolCallGroup[];
}) {
  return (
    <Trace className="gap-2">
      {hasThoughts && (
        <ReasoningStepRow
          text={thoughts}
          running={false}
          streaming={streaming}
        />
      )}
      {toolCallGroups.map((group) =>
        group.items.length === 1 ? (
          <ToolStepRow
            key={group.items[0].id}
            toolCall={group.items[0]}
          />
        ) : (
          <ToolGroupStepRow
            key={group.key}
            group={group}
          />
        ),
      )}
    </Trace>
  );
});

/** Render structured, collapsible Chain of Thought for an assistant prompt turn. */
const ChainOfThought = memo(function ChainOfThought({
  entry,
}: {
  entry: PromptEntry;
}) {
  const [open, setOpen] = useState<boolean | undefined>(undefined);
  const toolCallGroups = useMemo(
    () => groupConsecutiveToolCalls(entry.toolCalls),
    [entry.toolCalls],
  );

  const hasThoughts = entry.thoughts.trim().length > 0;
  const isRunningPhase =
    entry.status === "running" && entry.response.length === 0;

  if (!hasThoughts && toolCallGroups.length === 0) {
    if (!isRunningPhase) return null;
    return (
      <Trace>
        <TraceLine
          status="running"
          className="text-xs"
        >
          <TraceIcon>
            <StatusIcon status="running" />
          </TraceIcon>
          <TraceTitle>Thinking…</TraceTitle>
        </TraceLine>
      </Trace>
    );
  }

  if (hasThoughts && toolCallGroups.length === 0) {
    return (
      <Trace>
        <TraceCollapsible
          open={open ?? isRunningPhase}
          onOpenChange={setOpen}
        >
          <TraceCollapsibleTrigger>
            <TraceLine
              status={isRunningPhase ? "running" : undefined}
              className="text-xs"
            >
              <TraceIcon>
                <StatusIcon status={isRunningPhase ? "running" : undefined} />
              </TraceIcon>
              <TraceTitle>{isRunningPhase ? "Thinking" : "Thought"}</TraceTitle>
            </TraceLine>
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent className="text-xs">
            <ReasoningBody
              text={entry.thoughts}
              streaming={entry.status === "running"}
            />
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </Trace>
    );
  }

  const stepCount = (hasThoughts ? 1 : 0) + toolCallGroups.length;
  const failedCalls = entry.toolCalls.filter(
    (tc) => tc.status === "error" || tc.status === "denied",
  ).length;
  const lineStatus = isRunningPhase
    ? "running"
    : failedCalls > 0
      ? "error"
      : undefined;
  const iconStatus: StepIconStatus | undefined = isRunningPhase
    ? "running"
    : failedCalls > 0
      ? "error"
      : undefined;
  const title = isRunningPhase
    ? "Working"
    : `Worked in ${stepCount} ${stepCount === 1 ? "step" : "steps"}${
        failedCalls > 0 ? `, ${failedCalls} failed` : ""
      }`;

  return (
    <Trace>
      <TraceCollapsible
        open={open ?? isRunningPhase}
        onOpenChange={setOpen}
      >
        <TraceCollapsibleTrigger>
          <TraceLine
            status={lineStatus}
            className="text-xs"
          >
            <TraceIcon>
              <StatusIcon status={iconStatus} />
            </TraceIcon>
            <TraceTitle>{title}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <ChainOfThoughtSteps
            thoughts={entry.thoughts}
            hasThoughts={hasThoughts}
            streaming={entry.status === "running"}
            toolCallGroups={toolCallGroups}
          />
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
});

/** Compact artifact-style summary block with an inline expand trigger for full Markdown inspection. */
const ResponseSummaryCard = memo(function ResponseSummaryCard({
  response,
  onExpand,
}: {
  response: string;
  onExpand: () => void;
}) {
  const preview = useMemo(() => extractResponsePreview(response), [response]);

  return (
    <div
      onClick={onExpand}
      className="group w-full cursor-pointer rounded-lg border border-border bg-card/70 px-3 py-2.5 transition-colors hover:border-foreground/20 hover:bg-muted/40"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <BookOpen className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-semibold text-foreground">
            {preview.title}
          </span>
        </div>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onExpand();
          }}
          aria-label="Expand agent response"
          title="Expand full response"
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
    </div>
  );
});

const LEADING_COMMAND_CHUNK_RE = /^(\s*)((?:\/(?:plan|grill-me)(?=\s|$)\s*)+)([\s\S]*)$/i;
const COMMAND_TOKEN_SPLIT_RE = /(\/(?:plan|grill-me))/gi;

/** Render user prompt text with subtle pills on leading /plan and /grill-me tokens. */
function UserPromptText({
  prompt,
  hasCommands,
}: {
  prompt: string;
  hasCommands: boolean;
}) {
  if (!hasCommands) {
    return <>{prompt}</>;
  }
  const match = LEADING_COMMAND_CHUNK_RE.exec(prompt);
  if (!match) {
    return <>{prompt}</>;
  }
  const [, leadingWs, cmdChunk, rest] = match;
  const segments = cmdChunk.split(COMMAND_TOKEN_SPLIT_RE).filter(Boolean);

  return (
    <>
      {leadingWs}
      {segments.map((part, index) => {
        if (/^\/(?:plan|grill-me)$/i.test(part)) {
          return (
            <span
              key={`${part}-${index}`}
              className="mr-1 inline-flex items-center rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-[11px] font-medium text-blue-600 dark:text-blue-400"
            >
              {part}
            </span>
          );
        }
        return part;
      })}
      {rest}
    </>
  );
}

/** Render a single prompt turn as a scroll-anchored user bubble and an assistant message row. */
function AgentTurnMessagesInner({
  entry,
  nodeName,
  planMode,
  activePlanId,
  reconciliationMode,
  activeReconciliationId,
  reconcilingId,
  canInteract,
  isUndoDisabled,
  isReverting,
  onUndoPrompt,
  onSubmitQuestionAnswers,
  onProceedPlan,
  onApplyReconciliation,
  onRevertReconciliation,
}: AgentTurnMessagesProps) {
  const [inspectorTarget, setInspectorTarget] = useState<
    "summary" | "plan" | "reconciliation" | null
  >(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const promptCopyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (promptCopyTimerRef.current !== null) {
        window.clearTimeout(promptCopyTimerRef.current);
      }
    };
  }, []);

  const handleOpenSummaryInspector = useCallback(() => {
    setInspectorTarget("summary");
  }, []);

  const handleOpenPlanInspector = useCallback(() => {
    setInspectorTarget("plan");
  }, []);

  const handleOpenReconciliationInspector = useCallback(() => {
    setInspectorTarget("reconciliation");
  }, []);

  const handleInspectorOpenChange = useCallback((open: boolean) => {
    if (!open) {
      setInspectorTarget(null);
    }
  }, []);

  const handleCopyPrompt = async () => {
    const ok = await copyTextToClipboard(entry.prompt);
    if (!ok) return;
    setCopiedPrompt(true);
    if (promptCopyTimerRef.current !== null) {
      window.clearTimeout(promptCopyTimerRef.current);
    }
    promptCopyTimerRef.current = window.setTimeout(() => {
      setCopiedPrompt(false);
      promptCopyTimerRef.current = null;
    }, 1500);
  };

  const timestamp = formatTimestamp(entry.createdAt);

  const hasPrompt = entry.prompt.trim().length > 0;
  const hasCommands = (entry.commands?.length ?? 0) > 0;
  const questions = entry.questions ?? [];
  const hasQuestions = questions.length > 0;
  const plan = entry.plan ?? null;
  const hasPlan = plan !== null;
  const reconciliation = entry.reconciliation ?? null;
  const hasReconciliation = reconciliation !== null;
  const isPlanOrGrillMode =
    entry.mode !== undefined && entry.mode !== "execute";
  const showFooter =
    entry.response.length > 0 ||
    hasPlan ||
    hasReconciliation ||
    hasQuestions ||
    entry.status !== "running";

  return (
    <>
      {hasPrompt && (
        <MessageScrollerItem messageId={`${entry.id}:user`}>
          <Message align="end">
            <MessageContent className="gap-1">
              <Bubble
                align="end"
                variant="muted"
              >
                <BubbleContent className="whitespace-pre-wrap text-xs">
                  <UserPromptText
                    prompt={entry.prompt}
                    hasCommands={hasCommands}
                  />
                </BubbleContent>
              </Bubble>
              <MessageFooter className="gap-1.5 px-1 pt-0 text-[11px] font-normal text-muted-foreground">
                <RelativeTime iso={entry.createdAt} />
                <button
                  type="button"
                  onClick={() => void handleCopyPrompt()}
                  aria-label="Copy prompt"
                  title={copiedPrompt ? "Copied" : "Copy prompt"}
                  className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  {copiedPrompt ? (
                    <Check className="size-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                </button>
                {Boolean(entry.canRevert) && (
                  <button
                    type="button"
                    disabled={isUndoDisabled}
                    onClick={() => void onUndoPrompt(entry)}
                    aria-label="Undo prompt and revert changes"
                    title="Undo prompt and revert changes"
                    className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                  >
                    {isReverting ? (
                      <LoaderCircle className="size-3.5 animate-spin" />
                    ) : (
                      <Undo2 className="size-3.5" />
                    )}
                  </button>
                )}
              </MessageFooter>
            </MessageContent>
          </Message>
        </MessageScrollerItem>
      )}

      <MessageScrollerItem messageId={`${entry.id}:assistant`}>
        <Message>
          <MessageContent className="max-w-[80%] gap-2.5">
            <ChainOfThought entry={entry} />

            {hasQuestions && (
              <QuestionCard
                entryId={entry.id}
                questions={questions}
                questionAnswers={entry.questionAnswers}
                interactive={
                  canInteract &&
                  (planMode || reconciliationMode) &&
                  (entry.questionAnswers?.length ?? 0) === 0
                }
                onSubmit={onSubmitQuestionAnswers}
              />
            )}

            {hasPlan ? (
              <PlanSummaryCard
                plan={plan}
                activePlanId={activePlanId}
                canProceed={canInteract}
                onExpand={handleOpenPlanInspector}
                onProceed={onProceedPlan}
              />
            ) : hasReconciliation ? (
              <ReconciliationSummaryCard
                reconciliation={reconciliation}
                activeReconciliationId={activeReconciliationId}
                canReconcile={canInteract && reconcilingId === null}
                isBusy={reconcilingId === reconciliation.id}
                onExpand={handleOpenReconciliationInspector}
                onApply={onApplyReconciliation}
                onRevert={onRevertReconciliation}
              />
            ) : !hasQuestions && entry.response.length > 0 ? (
              isPlanOrGrillMode ? (
                <MarkdownContent
                  content={entry.response}
                  variant="compact"
                />
              ) : (
                <ResponseSummaryCard
                  response={entry.response}
                  onExpand={handleOpenSummaryInspector}
                />
              )
            ) : null}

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
              <MessageFooter className="w-full justify-start gap-1.5 px-1 pt-0 text-[11px] font-normal text-muted-foreground">
                <RelativeTime iso={entry.createdAt} />
                {!hasPrompt && Boolean(entry.canRevert) && (
                  <button
                    type="button"
                    disabled={isUndoDisabled}
                    onClick={() => void onUndoPrompt(entry)}
                    aria-label="Undo prompt and revert changes"
                    title="Undo prompt and revert changes"
                    className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                  >
                    {isReverting ? (
                      <LoaderCircle className="size-3.5 animate-spin" />
                    ) : (
                      <Undo2 className="size-3.5" />
                    )}
                  </button>
                )}
              </MessageFooter>
            )}

            {inspectorTarget !== null &&
              (inspectorTarget === "plan"
                ? hasPlan
                : inspectorTarget === "reconciliation"
                  ? hasReconciliation
                  : entry.response.length > 0) && (
                <ResponseInspectorDialog
                  open
                  onOpenChange={handleInspectorOpenChange}
                  entry={entry}
                  nodeName={nodeName}
                  timestamp={timestamp}
                  plan={inspectorTarget === "plan" ? plan : null}
                  isActivePlan={
                    inspectorTarget === "plan" &&
                    plan !== null &&
                    plan.status === "draft" &&
                    plan.id === activePlanId
                  }
                  canProceed={canInteract}
                  onProceed={onProceedPlan}
                  reconciliation={
                    inspectorTarget === "reconciliation" ? reconciliation : null
                  }
                  isActiveReconciliation={
                    inspectorTarget === "reconciliation" &&
                    reconciliation !== null &&
                    reconciliation.status === "pending" &&
                    reconciliation.id === activeReconciliationId
                  }
                  canReconcile={canInteract && reconcilingId === null}
                  isReconcileBusy={
                    reconciliation !== null &&
                    reconcilingId === reconciliation.id
                  }
                  onApplyReconciliation={onApplyReconciliation}
                  onRevertReconciliation={onRevertReconciliation}
                />
              )}
          </MessageContent>
        </Message>
      </MessageScrollerItem>
    </>
  );
}

/** Memoized chat turn item preventing unchanged historical turns from re-rendering during streaming. */
export const AgentTurnMessages = memo(AgentTurnMessagesInner);
AgentTurnMessages.displayName = "AgentTurnMessages";
