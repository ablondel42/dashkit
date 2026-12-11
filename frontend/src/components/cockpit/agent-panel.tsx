/** Right-hand collapsible Agent chat panel built on shadcn AI Elements Chat primitives. */

import { useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import {
  AlertCircle,
  ArrowUp,
  Box,
  Layers,
  Loader2,
  MessageCircleDashed,
  Sparkles,
  Square,
} from "lucide-react";
import { AgentTurnMessages } from "@/components/cockpit/agent/agent-turn-messages";
import { Badge } from "@/components/ui/badge";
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
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useSelectedNode } from "@/hooks/use-selected-node";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type {
  GraphNode,
  PromptEntry,
  WsConnectionStatus,
} from "@/types/cockpit";

interface AgentPanelBodyProps {
  node: GraphNode;
  isProposed: boolean;
  history: PromptEntry[];
  isRunning: boolean;
  wsStatus: WsConnectionStatus;
}

/** Render the active node's chat thread, context strip, and bottom InputGroup composer. */
function AgentPanelBody({
  node,
  isProposed,
  history,
  isRunning,
  wsStatus,
}: AgentPanelBodyProps) {
  const storeError = useCockpitStore((state) => state.error);
  const updateNode = useCockpitStore((state) => state.updateNode);
  const sendPrompt = useCockpitStore((state) => state.sendPrompt);
  const cancelPrompt = useCockpitStore((state) => state.cancelPrompt);

  const [promptText, setPromptText] = useState(() =>
    history.length === 0 ? node.prompt : "",
  );
  const [isUpdatingSession, setIsUpdatingSession] = useState(false);
  const [proposedIsolatedSession, setProposedIsolatedSession] = useState<
    boolean | null
  >(null);
  const formRef = useRef<HTMLFormElement>(null);

  const effectiveIsolatedSession = isProposed
    ? (proposedIsolatedSession ?? node.isolatedSession)
    : node.isolatedSession;

  const canSendPrompt =
    wsStatus === "connected" && promptText.trim().length > 0 && !isRunning;

  const handleIsolatedSessionChange = async (
    checked: boolean,
  ): Promise<void> => {
    if (isProposed) {
      setProposedIsolatedSession(checked);
      return;
    }
    if (isUpdatingSession) return;
    setIsUpdatingSession(true);
    try {
      await updateNode(node.id, { isolatedSession: checked });
    } finally {
      setIsUpdatingSession(false);
    }
  };

  const handleSendPrompt = (): void => {
    if (!canSendPrompt) return;
    const sent = sendPrompt(
      node.id,
      promptText.trim(),
      effectiveIsolatedSession,
    );
    if (sent) {
      setPromptText("");
    }
  };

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
        {history.length === 0 ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessageCircleDashed />
              </EmptyMedia>
              <EmptyTitle>Ask the agent</EmptyTitle>
              <EmptyDescription>
                Send a prompt below to analyze code or propose staged updates
                for {node.name}.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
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
                    render={
                      <MessageScrollerContent className="gap-5 px-4 py-4" />
                    }
                  >
                    {history.map((entry) => (
                      <AgentTurnMessages
                        key={entry.id}
                        entry={entry}
                        nodeName={node.name}
                      />
                    ))}
                  </ScrollAreaPrimitive.Content>
                </ScrollAreaPrimitive.Viewport>
                <ScrollBar />
              </ScrollAreaPrimitive.Root>
              <MessageScrollerButton />
            </MessageScroller>
          </MessageScrollerProvider>
        )}
      </div>

      {/* Slim Single-Line Target Node Context Strip */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-muted/20 px-4 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5" title={node.id}>
          {node.kind === "system" ? (
            <Layers className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <Box
              className="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          )}
          <span className="truncate text-xs font-medium text-foreground">
            {node.name}
          </span>
        </div>

        {isRunning && (
          <Badge
            variant="outline"
            className="h-5 shrink-0 gap-1 border-sky-500/30 bg-sky-500/10 px-1.5 text-[10px] text-sky-700 dark:text-sky-300"
          >
            <Loader2 className="size-2.5 animate-spin" />
            Running
          </Badge>
        )}
      </div>

      {/* Pinned Bottom InputGroup Composer */}
      <div className="shrink-0 space-y-2 border-t border-border bg-card p-3">
        {wsStatus !== "connected" && (
          <div className="flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
            <AlertCircle className="size-3.5 shrink-0" />
            <span>
              {wsStatus === "connecting"
                ? "Connecting to project WebSocket… Prompting unlocks once connected."
                : "WebSocket disconnected. Reconnect to send agent prompts."}
            </span>
          </div>
        )}

        {storeError && (
          <div className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
            <span className="break-words">{storeError}</span>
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
              <div
                onClick={(event) => event.stopPropagation()}
                className="flex items-center gap-1.5"
              >
                <Switch
                  id={`isolated-session-${node.id}`}
                  size="sm"
                  checked={effectiveIsolatedSession}
                  disabled={isUpdatingSession}
                  onCheckedChange={(checked) =>
                    void handleIsolatedSessionChange(checked)
                  }
                  aria-label="Toggle isolated agent session"
                />
                <TooltipProvider delay={300}>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <label
                          htmlFor={`isolated-session-${node.id}`}
                          className="cursor-pointer text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                        />
                      }
                    >
                      Isolated Session
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={6}>
                      {effectiveIsolatedSession
                        ? "Dedicated agent memory scoped only to this node."
                        : "Shares project-wide agent memory across all nodes."}
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>

              {isRunning ? (
                <InputGroupButton
                  type="button"
                  variant="destructive"
                  size="icon-sm"
                  aria-label="Cancel agent run"
                  title="Cancel"
                  onClick={() => cancelPrompt(node.id, effectiveIsolatedSession)}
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
  const { selectedNode, isProposed, nodeHistory, isRunning } =
    useSelectedNode();

  return (
    <aside
      aria-label="Agent prompt and activity panel"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-card text-card-foreground"
    >
      <div className="flex min-h-[49px] shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2">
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
          isProposed={isProposed}
          history={nodeHistory}
          isRunning={isRunning}
          wsStatus={wsStatus}
        />
      )}
    </aside>
  );
}
