/** Right-hand collapsible Agent chat panel built on shadcn AI Elements Chat primitives. */

import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import {
  AlertCircle,
  ArrowUp,
  Check,
  MessageCircleDashed,
  Sparkles,
  Square,
} from "lucide-react";
import {
  AgentTurnMessages,
  ContextUsageIndicator,
} from "@/components/cockpit/agent/agent-turn-messages";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { ScrollBar } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  useScopeContextUsage,
  useSelectedNode,
  useSelectedNodeHistory,
} from "@/hooks/use-selected-node";
import { formatTokenCount } from "@/lib/inspector";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type {
  GraphNode,
  PromptEntry,
  WsConnectionStatus,
} from "@/types/cockpit";

interface AgentMessageListProps {
  history: PromptEntry[];
  nodeName: string;
  isRunning: boolean;
  revertingEntryId: string | null;
  onUndoPrompt: (entry: PromptEntry) => Promise<void>;
}

/** Memoized chat thread viewport isolated from composer input state updates. */
const AgentMessageList = memo(function AgentMessageList({
  history,
  nodeName,
  isRunning,
  revertingEntryId,
  onUndoPrompt,
}: AgentMessageListProps) {
  if (history.length === 0) {
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MessageCircleDashed />
          </EmptyMedia>
          <EmptyTitle>Ask the agent</EmptyTitle>
          <EmptyDescription>
            Send a prompt below to analyze code or propose staged updates for{" "}
            {nodeName}.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <MessageScrollerProvider autoScroll>
      <MessageScroller>
        <ScrollAreaPrimitive.Root
          data-slot="scroll-area"
          className="relative size-full min-h-0 overflow-hidden"
        >
          <ScrollAreaPrimitive.Viewport
            role="region"
            aria-label="Messages"
            style={{ overflowX: "hidden", overflowY: "auto" }}
            render={<MessageScrollerViewport />}
            className="size-full rounded-[inherit] outline-none"
          >
            <ScrollAreaPrimitive.Content
              role="log"
              aria-busy={isRunning}
              style={{ minWidth: 0 }}
              render={<MessageScrollerContent className="gap-5 px-4 py-4" />}
            >
              {history.map((entry) => (
                <AgentTurnMessages
                  key={entry.id}
                  entry={entry}
                  nodeName={nodeName}
                  isUndoDisabled={isRunning || revertingEntryId !== null}
                  isReverting={revertingEntryId === entry.id}
                  onUndoPrompt={onUndoPrompt}
                />
              ))}
            </ScrollAreaPrimitive.Content>
          </ScrollAreaPrimitive.Viewport>
          <ScrollBar />
        </ScrollAreaPrimitive.Root>
        <MessageScrollerButton />
      </MessageScroller>
    </MessageScrollerProvider>
  );
});

interface AgentPanelBodyProps {
  node: GraphNode;
  history: PromptEntry[];
  isRunning: boolean;
  wsStatus: WsConnectionStatus;
}

/** Render the active node's chat thread and bottom InputGroup composer. */
function AgentPanelBody({
  node,
  history,
  isRunning,
  wsStatus,
}: AgentPanelBodyProps) {
  const storeError = useCockpitStore((state) => state.error);
  const clearNodeContext = useCockpitStore((state) => state.clearNodeContext);
  const sendPrompt = useCockpitStore((state) => state.sendPrompt);
  const cancelPrompt = useCockpitStore((state) => state.cancelPrompt);
  const revertPrompt = useCockpitStore((state) => state.revertPrompt);

  const [promptText, setPromptText] = useState(() =>
    history.length === 0 ? node.prompt : "",
  );
  const [revertingEntryId, setRevertingEntryId] = useState<string | null>(null);
  const [isClearingContext, setIsClearingContext] = useState(false);
  const [contextCleared, setContextCleared] = useState(false);
  const clearTimerRef = useRef<number | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
      }
    };
  }, []);

  const canSendPrompt =
    wsStatus === "connected" && promptText.trim().length > 0 && !isRunning;
  const activeScope = node.isolatedSession ? `node:${node.id}` : "project";
  const activeUsage = useScopeContextUsage(activeScope);

  const handleClearContext = async (): Promise<void> => {
    if (isRunning || isClearingContext) return;
    setIsClearingContext(true);
    try {
      const cleared = await clearNodeContext(node.id);
      if (cleared) {
        setContextCleared(true);
        if (clearTimerRef.current !== null) {
          window.clearTimeout(clearTimerRef.current);
        }
        clearTimerRef.current = window.setTimeout(() => {
          setContextCleared(false);
          clearTimerRef.current = null;
        }, 1500);
      }
    } finally {
      setIsClearingContext(false);
    }
  };

  const handleSendPrompt = (): void => {
    if (!canSendPrompt) return;
    const sent = sendPrompt(
      node.id,
      promptText.trim(),
      node.isolatedSession,
    );
    if (sent) {
      setPromptText("");
    }
  };

  const handleUndoPrompt = useCallback(
    async (entry: PromptEntry): Promise<void> => {
      if (isRunning || revertingEntryId !== null) return;
      setRevertingEntryId(entry.id);
      try {
        const reverted = await revertPrompt(entry.id);
        if (reverted) {
          setPromptText((current) =>
            current.trim().length === 0 ? entry.prompt : current,
          );
        }
      } finally {
        setRevertingEntryId(null);
      }
    },
    [isRunning, revertPrompt, revertingEntryId],
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    handleSendPrompt();
  };

  const handlePromptKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
  ): void => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Chat Thread Viewport */}
      <div className="min-h-0 flex-1 overflow-hidden">
        <AgentMessageList
          history={history}
          nodeName={node.name}
          isRunning={isRunning}
          revertingEntryId={revertingEntryId}
          onUndoPrompt={handleUndoPrompt}
        />
      </div>

      {/* Pinned Bottom InputGroup Composer */}
      <div className="shrink-0 space-y-2 border-t border-border bg-card p-3">
        {storeError && (
          <div className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
            <span className="wrap-break-word">{storeError}</span>
          </div>
        )}

        <form ref={formRef} onSubmit={handleSubmit} className="w-full">
          <InputGroup
            className={cn(
              !isRunning &&
                "has-disabled:bg-transparent has-disabled:opacity-100 dark:has-disabled:bg-input/30",
            )}
          >
            <InputGroupTextarea
              value={promptText}
              onChange={(event) => setPromptText(event.target.value)}
              onKeyDown={handlePromptKeyDown}
              placeholder={`Message ${node.name}…`}
              aria-label={`Message ${node.name}`}
              className="min-h-14 max-h-40 text-xs leading-relaxed"
              disabled={isRunning}
            />
            <InputGroupAddon align="block-end" className="pt-1">
              <TooltipProvider delay={300}>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <InputGroupButton
                        type="button"
                        variant="ghost"
                        size="xs"
                        disabled={isRunning || isClearingContext}
                        onClick={() => void handleClearContext()}
                        aria-label="Clear context and start a new isolated session"
                        className="text-xs text-muted-foreground hover:text-foreground"
                      />
                    }
                  >
                    {contextCleared ? (
                      <>
                        <Check className="size-3.5 text-emerald-500" />
                        <span>Context cleared</span>
                      </>
                    ) : (
                      <>
                        <ContextUsageIndicator
                          usage={activeUsage}
                          showTitle={false}
                        />
                        <span>Clear context</span>
                      </>
                    )}
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={6}>
                    {activeUsage && activeUsage.size > 0
                      ? `${formatTokenCount(activeUsage.used)} / ${formatTokenCount(activeUsage.size)} tokens (${activeUsage.percent}%) — Click to start a fresh isolated session for this node.`
                      : "Start a fresh isolated agent session for this node."}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>

              {isRunning ? (
                <InputGroupButton
                  type="button"
                  variant="destructive"
                  size="icon-sm"
                  aria-label="Cancel agent run"
                  title="Cancel"
                  onClick={() => cancelPrompt(node.id, node.isolatedSession)}
                  className="ml-auto"
                >
                  <Square className="size-3.5 fill-current" />
                </InputGroupButton>
              ) : (
                <InputGroupButton
                  type="submit"
                  variant="default"
                  size="icon-sm"
                  disabled={!canSendPrompt}
                  aria-label="Send prompt"
                  title="Send (Enter)"
                  className="ml-auto"
                >
                  <ArrowUp className="size-4" />
                </InputGroupButton>
              )}
            </InputGroupAddon>
          </InputGroup>
        </form>
      </div>
    </div>
  );
}

/** Right-hand chat-style Agent panel for prompting the selected node and viewing turn activity. */
export function AgentPanel() {
  const wsStatus = useCockpitStore((state) => state.wsStatus);
  const { selectedNode, isRunning: isNodeRunning } = useSelectedNode();
  const nodeHistory = useSelectedNodeHistory(selectedNode?.id ?? null);
  const isRunning =
    isNodeRunning || nodeHistory.some((entry) => entry.status === "running");

  return (
    <aside
      aria-label="Agent prompt and activity panel"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-card text-card-foreground"
    >
      <div className="flex min-h-12.25 shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="size-4 shrink-0 text-muted-foreground" />
          <span className="text-sm font-semibold text-foreground">Agent</span>
        </div>

        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px]",
            wsStatus === "connected"
              ? "text-emerald-600 dark:text-emerald-400"
              : wsStatus === "connecting"
                ? "text-amber-600 dark:text-amber-400"
                : "text-destructive",
          )}
        >
          <span
            className={cn(
              "size-1.5 rounded-full",
              wsStatus === "connected"
                ? "bg-emerald-500"
                : wsStatus === "connecting"
                  ? "animate-pulse bg-amber-500"
                  : "bg-destructive",
            )}
          />
          {wsStatus === "connected"
            ? "Connected"
            : wsStatus === "connecting"
              ? "Connecting…"
              : "Disconnected"}
        </span>
      </div>

      {!selectedNode ? (
        <Empty className="h-full">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Sparkles />
            </EmptyMedia>
            <EmptyTitle>No node selected</EmptyTitle>
            <EmptyDescription>
              Select a node on the canvas to prompt the agent and inspect live
              activity.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <AgentPanelBody
          key={selectedNode.id}
          node={selectedNode}
          history={nodeHistory}
          isRunning={isRunning}
          wsStatus={wsStatus}
        />
      )}
    </aside>
  );
}
