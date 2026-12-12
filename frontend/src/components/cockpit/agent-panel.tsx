/** Right-hand collapsible Agent chat panel built on shadcn AI Elements Chat primitives. */

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import {
  AlertCircle,
  ArrowRight,
  MessageCircleDashed,
  Sparkles,
  Square,
} from "lucide-react";
import {
  AgentTurnMessages,
  ContextUsageIndicator,
} from "@/components/cockpit/agent/agent-turn-messages";
import {
  HoverScrollBar,
  HoverScrollBottomBlur,
} from "@/components/cockpit/hover-scroll-area";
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
import {
  useScopeContextUsage,
  useSelectedNode,
} from "@/hooks/use-selected-node";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type {
  GraphNode,
  PromptEntry,
  WsConnectionStatus,
} from "@/types/cockpit";

interface AgentMessageListProps {
  history: PromptEntry[];
  projectName: string;
  nodeNamesById: Map<string, string>;
  isRunning: boolean;
  revertingEntryId: string | null;
  onUndoPrompt: (entry: PromptEntry) => Promise<void>;
}

/** Memoized chat thread viewport isolated from composer input state updates. */
const AgentMessageList = memo(function AgentMessageList({
  history,
  projectName,
  nodeNamesById,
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
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <MessageScrollerProvider autoScroll>
      <MessageScroller>
        <ScrollAreaPrimitive.Root
          data-slot="scroll-area"
          overflowEdgeThreshold={{ yEnd: 2 }}
          className="relative size-full min-h-0 overflow-hidden data-overflow-y-end:*:data-[slot=scroll-area-bottom-blur]:opacity-100"
        >
          <ScrollAreaPrimitive.Viewport
            role="region"
            aria-label="Messages"
            style={{
              overflowX: "hidden",
              overflowY: "auto",
              scrollbarWidth: "none",
            }}
            render={<MessageScrollerViewport />}
            className="no-scrollbar scroll-fade-none dashkit-scroll-fade-b size-full rounded-[inherit] outline-none"
          >
            <ScrollAreaPrimitive.Content
              role="log"
              aria-busy={isRunning}
              style={{ minWidth: 0 }}
              render={
                <MessageScrollerContent className="justify-end gap-5 px-4 py-4" />
              }
            >
              {history.map((entry) => {
                const entryTitle =
                  (entry.nodeId ? nodeNamesById.get(entry.nodeId) : null) ??
                  projectName;
                return (
                  <AgentTurnMessages
                    key={entry.id}
                    entry={entry}
                    nodeName={entryTitle}
                    isUndoDisabled={isRunning || revertingEntryId !== null}
                    isReverting={revertingEntryId === entry.id}
                    onUndoPrompt={onUndoPrompt}
                  />
                );
              })}
            </ScrollAreaPrimitive.Content>
          </ScrollAreaPrimitive.Viewport>
          <HoverScrollBottomBlur />
          <HoverScrollBar />
        </ScrollAreaPrimitive.Root>
        <MessageScrollerButton />
      </MessageScroller>
    </MessageScrollerProvider>
  );
});

interface AgentPanelBodyProps {
  projectName: string;
  selectedNode: GraphNode | null;
  nodeNamesById: Map<string, string>;
  history: PromptEntry[];
  isRunning: boolean;
  wsStatus: WsConnectionStatus;
}

/** Render the active project's unified chat thread and target-aware InputGroup composer. */
function AgentPanelBody({
  projectName,
  selectedNode,
  nodeNamesById,
  history,
  isRunning,
  wsStatus,
}: AgentPanelBodyProps) {
  const storeError = useCockpitStore((state) => state.error);
  const sendPrompt = useCockpitStore((state) => state.sendPrompt);
  const cancelPrompt = useCockpitStore((state) => state.cancelPrompt);
  const revertPrompt = useCockpitStore((state) => state.revertPrompt);

  const [promptText, setPromptText] = useState("");
  const [revertingEntryId, setRevertingEntryId] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    textareaRef.current?.dispatchEvent(new Event("scroll"));
  }, [promptText]);

  const targetName = selectedNode?.name ?? projectName;
  const canSendPrompt =
    wsStatus === "connected" && promptText.trim().length > 0 && !isRunning;
  const activeScope = selectedNode?.isolatedSession
    ? `node:${selectedNode.id}`
    : "project";
  const activeUsage = useScopeContextUsage(activeScope);
  const activeRunningEntry = history.findLast(
    (entry) => entry.status === "running",
  );

  const handleSendPrompt = (): void => {
    if (!canSendPrompt) return;
    const sent = sendPrompt(
      selectedNode?.id ?? null,
      promptText.trim(),
      selectedNode?.isolatedSession,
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
          projectName={projectName}
          nodeNamesById={nodeNamesById}
          isRunning={isRunning}
          revertingEntryId={revertingEntryId}
          onUndoPrompt={handleUndoPrompt}
        />
      </div>

      {/* Pinned Bottom InputGroup Composer */}
      <div className="shrink-0 space-y-2 bg-card p-4">
        {storeError && (
          <div className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
            <span className="wrap-break-word">{storeError}</span>
          </div>
        )}

        <form
          ref={formRef}
          onSubmit={handleSubmit}
          className="w-full"
        >
          <InputGroup
            className={cn(
              "rounded-xl focus-within:border-input! focus-within:ring-0!",
              !isRunning &&
                "has-disabled:bg-transparent! has-disabled:opacity-100! dark:has-disabled:bg-input/30!",
            )}
          >
            <ScrollAreaPrimitive.Root
              data-slot="scroll-area"
              className="relative w-full min-w-0 overflow-hidden rounded-t-[inherit]"
            >
              <ScrollAreaPrimitive.Viewport
                role={undefined}
                tabIndex={undefined}
                data-slot="input-group-control"
                style={{
                  overflowX: "hidden",
                  overflowY: "auto",
                  scrollbarWidth: "none",
                }}
                render={
                  <InputGroupTextarea
                    ref={textareaRef}
                    value={promptText}
                    onChange={(event) => setPromptText(event.target.value)}
                    onKeyDown={handlePromptKeyDown}
                    placeholder={`Message ${targetName}…`}
                    aria-label={`Message ${targetName}`}
                    className="no-scrollbar min-h-14 max-h-[calc(10lh+1rem+1px)] w-full pr-3 text-xs leading-relaxed"
                    disabled={isRunning}
                  />
                }
              />
              <HoverScrollBar className="py-1.5" />
            </ScrollAreaPrimitive.Root>
            <InputGroupAddon
              align="block-end"
              className="p-1.5"
            >
              <ContextUsageIndicator usage={activeUsage} />

              {isRunning ? (
                <InputGroupButton
                  type="button"
                  variant="destructive"
                  size="icon-sm"
                  aria-label="Cancel agent run"
                  title="Cancel"
                  onClick={() =>
                    cancelPrompt(
                      activeRunningEntry
                        ? activeRunningEntry.nodeId
                        : (selectedNode?.id ?? null),
                      selectedNode?.isolatedSession,
                    )
                  }
                  className="ml-auto size-6.5 rounded-md"
                >
                  <Square className="size-3 fill-current" />
                </InputGroupButton>
              ) : (
                <InputGroupButton
                  type="submit"
                  variant="default"
                  size="icon-sm"
                  disabled={!canSendPrompt}
                  aria-label="Send prompt"
                  title="Send (Enter)"
                  className="ml-auto size-6.5 rounded-md"
                >
                  <ArrowRight className="size-3.5" />
                </InputGroupButton>
              )}
            </InputGroupAddon>
          </InputGroup>
        </form>
      </div>
    </div>
  );
}

/** Right-hand chat-style Agent panel for project/node prompting and live turn activity. */
export function AgentPanel() {
  const wsStatus = useCockpitStore((state) => state.wsStatus);
  const activeProject = useCockpitStore((state) => state.activeProject);
  const runningNodeIds = useCockpitStore((state) => state.runningNodeIds);
  const { preview, selectedNode } = useSelectedNode();

  const nodeNamesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of preview?.nodes ?? []) {
      map.set(node.id, node.name);
    }
    return map;
  }, [preview]);

  const history = activeProject?.promptHistory ?? [];
  const isRunning =
    Object.values(runningNodeIds).some(Boolean) ||
    history.some((entry) => entry.status === "running");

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

      {!activeProject ? (
        <Empty className="h-full">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Sparkles />
            </EmptyMedia>
            <EmptyTitle>No project open</EmptyTitle>
            <EmptyDescription>
              Create or open a project to prompt the agent and inspect live
              activity.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <AgentPanelBody
          key={activeProject.id}
          projectName={activeProject.name}
          selectedNode={selectedNode}
          nodeNamesById={nodeNamesById}
          history={history}
          isRunning={isRunning}
          wsStatus={wsStatus}
        />
      )}
    </aside>
  );
}
