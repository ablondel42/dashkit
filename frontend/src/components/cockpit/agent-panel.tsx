/** Right-hand collapsible Agent chat panel built on shadcn AI Elements Chat primitives. */

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ChangeEvent, FormEvent, KeyboardEvent, MouseEvent } from "react";
import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import {
  AlertCircle,
  ArrowRight,
  AudioLines,
  MessageCircleDashed,
  Mic,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { useVoiceMode } from "@/hooks/use-voice-mode";
import type {
  VoiceCommandOutcome,
  VoiceStatus,
} from "@/hooks/use-voice-mode";
import {
  describeComponent,
  interpretVoiceCommand,
  resolveDisambiguationChoice,
} from "@/lib/voice-commands";
import {
  AgentTurnMessages,
  ContextUsageIndicator,
} from "@/components/cockpit/agent/agent-turn-messages";
import { SlashCommandMenu } from "@/components/cockpit/agent/slash-command-menu";
import {
  composePromptWithCommands,
  consumeSlashTrigger,
  detectSlashTrigger,
  extractLeadingSlashCommands,
  getMatchingSlashCommands,
  getSlashCommandById,
  mergeSlashCommandIds,
} from "@/lib/slash-commands";
import type { SlashCommandId, SlashCommandItem } from "@/lib/slash-commands";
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
  QuestionAnswer,
  WsConnectionStatus,
} from "@/types/cockpit";
import type { PreviewEdge, PreviewNode } from "@/types/layout";

interface AgentMessageListProps {
  history: PromptEntry[];
  projectName: string;
  planMode: boolean;
  activePlanId: string | null;
  reconciliationMode: boolean;
  activeReconciliationId: string | null;
  reconcilingId: string | null;
  nodeNamesById: Map<string, string>;
  isRunning: boolean;
  canInteract: boolean;
  revertingEntryId: string | null;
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

/** Memoized chat thread viewport isolated from composer input state updates. */
const AgentMessageList = memo(function AgentMessageList({
  history,
  projectName,
  planMode,
  activePlanId,
  reconciliationMode,
  activeReconciliationId,
  reconcilingId,
  nodeNamesById,
  isRunning,
  canInteract,
  revertingEntryId,
  onUndoPrompt,
  onSubmitQuestionAnswers,
  onProceedPlan,
  onApplyReconciliation,
  onRevertReconciliation,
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
                    planMode={planMode}
                    activePlanId={activePlanId}
                    reconciliationMode={reconciliationMode}
                    activeReconciliationId={activeReconciliationId}
                    reconcilingId={reconcilingId}
                    canInteract={canInteract}
                    isUndoDisabled={isRunning || revertingEntryId !== null}
                    isReverting={revertingEntryId === entry.id}
                    onUndoPrompt={onUndoPrompt}
                    onSubmitQuestionAnswers={onSubmitQuestionAnswers}
                    onProceedPlan={onProceedPlan}
                    onApplyReconciliation={onApplyReconciliation}
                    onRevertReconciliation={onRevertReconciliation}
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
  planMode: boolean;
  activePlanId: string | null;
  reconciliationMode: boolean;
  activeReconciliationId: string | null;
  selectedNode: GraphNode | null;
  previewNodes: PreviewNode[];
  previewEdges: PreviewEdge[];
  nodeNamesById: Map<string, string>;
  history: PromptEntry[];
  isRunning: boolean;
  wsStatus: WsConnectionStatus;
}

const VOICE_BUTTON_LABEL: Record<VoiceStatus, string> = {
  off: "Turn on Lulu always-listening voice",
  standby: 'Lulu is listening for "Okay Lulu" (click to turn off)',
  listening: "Lulu is listening (click to turn off)",
  waiting: "Lulu is waiting for the agent (click to turn off)",
  speaking: "Lulu is speaking (click to interrupt)",
};

const VOICE_BUTTON_TONE: Record<VoiceStatus, string> = {
  off: "text-muted-foreground",
  standby: "text-emerald-600 dark:text-emerald-400",
  listening: "animate-pulse text-primary",
  waiting: "text-foreground",
  speaking: "text-primary",
};

/** Render the active project's unified chat thread and target-aware InputGroup composer. */
function AgentPanelBody({
  projectName,
  planMode,
  activePlanId,
  reconciliationMode,
  activeReconciliationId,
  selectedNode,
  previewNodes,
  previewEdges,
  nodeNamesById,
  history,
  isRunning,
  wsStatus,
}: AgentPanelBodyProps) {
  const storeError = useCockpitStore((state) => state.error);
  const rightPanelOpen = useCockpitStore((state) => state.rightPanelOpen);
  const focusPromptRequestId = useCockpitStore(
    (state) => state.focusPromptRequestId,
  );
  const architectureFocusNodeId = useCockpitStore(
    (state) => state.architectureFocusNodeId,
  );
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const setArchitectureFocusNodeId = useCockpitStore(
    (state) => state.setArchitectureFocusNodeId,
  );
  const setDiagramView = useCockpitStore((state) => state.setDiagramView);
  const sendPrompt = useCockpitStore((state) => state.sendPrompt);
  const proceedWithPlan = useCockpitStore((state) => state.proceedWithPlan);
  const applyReconciliation = useCockpitStore(
    (state) => state.applyReconciliation,
  );
  const revertReconciliation = useCockpitStore(
    (state) => state.revertReconciliation,
  );
  const cancelPrompt = useCockpitStore((state) => state.cancelPrompt);
  const revertPrompt = useCockpitStore((state) => state.revertPrompt);

  const [promptText, setPromptText] = useState("");
  const [selectedCommands, setSelectedCommands] = useState<SlashCommandId[]>(
    [],
  );
  const [caretIndex, setCaretIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0);
  const [revertingEntryId, setRevertingEntryId] = useState<string | null>(null);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);
  const [pendingChoices, setPendingChoices] = useState<PreviewNode[] | null>(
    null,
  );
  const [luluNotice, setLuluNotice] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hasComposerDraftRef = useRef(false);
  const lastFocusPromptRequestRef = useRef(focusPromptRequestId);
  const pendingPromptFocusRef = useRef(false);

  useEffect(() => {
    hasComposerDraftRef.current =
      promptText.trim().length > 0 || selectedCommands.length > 0;
  }, [promptText, selectedCommands]);

  useEffect(() => {
    if (focusPromptRequestId !== lastFocusPromptRequestRef.current) {
      lastFocusPromptRequestRef.current = focusPromptRequestId;
      pendingPromptFocusRef.current = true;
    }
    if (!pendingPromptFocusRef.current || !rightPanelOpen) return;
    pendingPromptFocusRef.current = false;

    const frame = requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusPromptRequestId, rightPanelOpen]);

  useLayoutEffect(() => {
    textareaRef.current?.dispatchEvent(new Event("scroll"));
  }, [promptText]);

  const targetName = selectedNode?.name ?? projectName;
  const canInteract = wsStatus === "connected" && !isRunning;
  const canSendPrompt =
    canInteract &&
    (promptText.trim().length > 0 || selectedCommands.length > 0);
  const activeScope = selectedNode?.isolatedSession
    ? `node:${selectedNode.id}`
    : "project";
  const activeUsage = useScopeContextUsage(activeScope);
  const activeRunningEntry = history.findLast(
    (entry) => entry.status === "running",
  );

  const slashTrigger =
    !isRunning && !slashDismissed
      ? detectSlashTrigger(promptText, caretIndex, selectedCommands)
      : null;
  const slashMatches = useMemo(
    () => getMatchingSlashCommands(slashTrigger),
    [slashTrigger],
  );
  const safeSlashIndex =
    slashMatches.length > 0
      ? Math.min(slashSelectedIndex, slashMatches.length - 1)
      : 0;

  const handleSelectSlashCommand = useCallback(
    (item: SlashCommandItem): void => {
      if (!slashTrigger) return;
      const { nextText, nextCaret } = consumeSlashTrigger(
        promptText,
        slashTrigger,
      );
      setSelectedCommands((prev) => mergeSlashCommandIds(prev, [item.id]));
      setPromptText(nextText);
      setCaretIndex(nextCaret);
      setSlashDismissed(false);
      setSlashSelectedIndex(0);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      });
    },
    [promptText, slashTrigger],
  );

  const handleRemoveSelectedCommand = (id: SlashCommandId): void => {
    if (isRunning) return;
    setSelectedCommands((prev) => prev.filter((item) => item !== id));
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const handleSendPrompt = (): void => {
    if (!canSendPrompt) return;
    const composedPrompt = composePromptWithCommands(
      selectedCommands,
      promptText,
    );
    if (!composedPrompt) return;
    const sent = sendPrompt(
      selectedNode?.id ?? null,
      composedPrompt,
      selectedNode?.isolatedSession,
    );
    if (sent) {
      setPromptText("");
      setSelectedCommands([]);
      setCaretIndex(0);
      setSlashDismissed(false);
      setSlashSelectedIndex(0);
    }
  };

  const focusComponentOnCanvas = (target: PreviewNode): void => {
    if (!target.parentId) {
      setArchitectureFocusNodeId(null);
      setSelectedNodeId(null);
      return;
    }
    const hasChildren = previewNodes.some((node) => node.parentId === target.id);
    setArchitectureFocusNodeId(hasChildren ? target.id : target.parentId);
    setSelectedNodeId(target.id, { focusCanvas: true });
  };

  const handleVoiceLiveText = (liveText: string): void => {
    setPromptText(liveText);
  };

  const handleVoiceWakeReady = (): void => {
    setLuluNotice("Listening… speak your prompt.");
  };

  const voiceRef = useRef<ReturnType<typeof useVoiceMode> | null>(null);

  const handleVoiceCommand = (cmd: string): VoiceCommandOutcome => {
    const speak = (text: string, opts?: { expectFollowUp?: boolean }): void => {
      voiceRef.current?.speak(text, opts);
    };

    if (pendingChoices) {
      const choice = resolveDisambiguationChoice(cmd, pendingChoices);
      if (choice === "cancel") {
        setPendingChoices(null);
        setLuluNotice(null);
        setPromptText("");
        speak("Okay, cancelled.");
        return "handled";
      }
      if (choice !== null) {
        setPendingChoices(null);
        setPromptText("");
        focusComponentOnCanvas(choice);
        const description = describeComponent(choice, previewNodes, previewEdges);
        setLuluNotice(description);
        speak(description, { expectFollowUp: true });
        return "handled";
      }
    }

    const action = interpretVoiceCommand(cmd, previewNodes);
    if (action.kind === "reset_root") {
      setPendingChoices(null);
      setLuluNotice(null);
      setPromptText("");
      setArchitectureFocusNodeId(null);
      setSelectedNodeId(null);
      speak("Back to project overview.");
      return "handled";
    }
    if (action.kind === "go_back") {
      setPendingChoices(null);
      setLuluNotice(null);
      setPromptText("");
      const currentId = selectedNode?.id ?? architectureFocusNodeId;
      const current = previewNodes.find((n) => n.id === currentId);
      const parent = current?.parentId
        ? previewNodes.find((n) => n.id === current.parentId)
        : null;
      if (parent) focusComponentOnCanvas(parent);
      else {
        setArchitectureFocusNodeId(null);
        setSelectedNodeId(null);
      }
      speak("Going back.");
      return "handled";
    }
    if (action.kind === "set_view") {
      setPendingChoices(null);
      setLuluNotice(null);
      setPromptText("");
      setDiagramView(action.view);
      speak(
        action.view === "graph"
          ? "Switched to Graph view."
          : "Switched to Components view.",
      );
      return "handled";
    }
    if (action.kind === "zoom_matches") {
      setPromptText("");
      if (action.matches.length === 0) {
        setPendingChoices(null);
        setLuluNotice(`No component matched "${action.query}".`);
        speak(`I couldn't find a component matching ${action.query}.`);
        return "handled";
      }
      if (action.matches.length === 1) {
        setPendingChoices(null);
        focusComponentOnCanvas(action.matches[0]);
        const description = describeComponent(
          action.matches[0],
          previewNodes,
          previewEdges,
        );
        setLuluNotice(description);
        speak(description, { expectFollowUp: true });
        return "handled";
      }
      setPendingChoices(action.matches);
      const summary = action.matches
        .map((node, index) => `${index + 1}. ${node.name}`)
        .join(" · ");
      const spokenList = action.matches
        .map((node, index) => `${index + 1}, ${node.name}`)
        .join(". ");
      setLuluNotice(`Which component? ${summary}`);
      speak(`Which one? ${spokenList}.`, { expectFollowUp: true });
      return "handled";
    }

    setPendingChoices(null);
    setLuluNotice(null);
    const composedPrompt = composePromptWithCommands(
      selectedCommands,
      action.prompt,
    );
    const sent =
      canInteract &&
      Boolean(composedPrompt) &&
      sendPrompt(
        selectedNode?.id ?? null,
        composedPrompt,
        selectedNode?.isolatedSession,
      );
    if (sent) {
      setPromptText("");
      setSelectedCommands([]);
      setCaretIndex(0);
      setSlashDismissed(false);
      setSlashSelectedIndex(0);
      return "sent_to_agent";
    }
    setPromptText(action.prompt);
    return "failed";
  };

  const voice = useVoiceMode(
    handleVoiceCommand,
    handleVoiceLiveText,
    handleVoiceWakeReady,
  );
  const { status: voiceStatus, speak: speakReply } = voice;

  useEffect(() => {
    voiceRef.current = voice;
  }, [voice]);
  const voiceButtonTitle = !voice.isSupported
    ? "Voice input requires Chrome, Edge, or Safari"
    : voiceStatus === "standby"
      ? `Say "Ok ${voice.nickname}…" to prompt (click to turn off)`
      : VOICE_BUTTON_LABEL[voiceStatus];
  const wasRunningRef = useRef(isRunning);

  useEffect(() => {
    const turnFinished = wasRunningRef.current && !isRunning;
    wasRunningRef.current = isRunning;
    if (!turnFinished || voiceStatus === "off") return;
    speakReply(history.at(-1)?.response ?? "");
  }, [history, isRunning, speakReply, voiceStatus]);

  const handleSubmitQuestionAnswers = useCallback(
    (
      answeredEntryId: string,
      answers: QuestionAnswer[],
      text: string,
    ): void => {
      if (!canInteract) return;
      sendPrompt(
        selectedNode?.id ?? null,
        text,
        selectedNode?.isolatedSession,
        { answeredEntryId, questionAnswers: answers },
      );
    },
    [canInteract, selectedNode?.id, selectedNode?.isolatedSession, sendPrompt],
  );

  const handleProceedPlan = useCallback(
    (planId: string): void => {
      if (!canInteract) return;
      proceedWithPlan(
        planId,
        selectedNode?.id ?? null,
        selectedNode?.isolatedSession,
      );
    },
    [
      canInteract,
      proceedWithPlan,
      selectedNode?.id,
      selectedNode?.isolatedSession,
    ],
  );

  const handleApplyReconciliation = useCallback(
    (reconciliationId: string): void => {
      if (!canInteract || reconcilingId !== null) return;
      setReconcilingId(reconciliationId);
      void applyReconciliation(reconciliationId).finally(() => {
        setReconcilingId(null);
      });
    },
    [applyReconciliation, canInteract, reconcilingId],
  );

  const handleRevertReconciliation = useCallback(
    (reconciliationId: string): void => {
      if (!canInteract || reconcilingId !== null) return;
      setReconcilingId(reconciliationId);
      void revertReconciliation(reconciliationId).finally(() => {
        setReconcilingId(null);
      });
    },
    [canInteract, reconcilingId, revertReconciliation],
  );

  const handleUndoPrompt = useCallback(
    async (entry: PromptEntry): Promise<void> => {
      if (isRunning || revertingEntryId !== null) return;
      setRevertingEntryId(entry.id);
      try {
        const reverted = await revertPrompt(entry.id);
        if (
          reverted &&
          entry.prompt.trim().length > 0 &&
          !hasComposerDraftRef.current
        ) {
          const { extracted, remainingText } = extractLeadingSlashCommands(
            entry.prompt,
            true,
          );
          setSelectedCommands(extracted);
          setPromptText(remainingText);
          setCaretIndex(remainingText.length);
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
    if (slashMatches.length > 0 && !event.nativeEvent.isComposing) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSlashSelectedIndex((safeSlashIndex + 1) % slashMatches.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSlashSelectedIndex(
          (safeSlashIndex - 1 + slashMatches.length) % slashMatches.length,
        );
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setSlashDismissed(true);
        return;
      }
      if ((event.key === "Tab" || event.key === "Enter") && !event.shiftKey) {
        event.preventDefault();
        handleSelectSlashCommand(slashMatches[safeSlashIndex]);
        return;
      }
    }

    if (
      event.key === "Backspace" &&
      selectedCommands.length > 0 &&
      !event.nativeEvent.isComposing
    ) {
      const target = event.currentTarget;
      if (target.selectionStart === 0 && target.selectionEnd === 0) {
        event.preventDefault();
        setSelectedCommands((prev) => prev.slice(0, -1));
        return;
      }
    }

    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  };

  const syncCaretFromTarget = (target: HTMLTextAreaElement): void => {
    setCaretIndex(target.selectionStart ?? target.value.length);
  };

  const handlePromptChange = (
    event: ChangeEvent<HTMLTextAreaElement>,
  ): void => {
    const rawValue = event.target.value;
    const rawCaret = event.target.selectionStart ?? rawValue.length;
    const { extracted, remainingText } = extractLeadingSlashCommands(rawValue);
    if (extracted.length > 0) {
      const strippedLen = rawValue.length - remainingText.length;
      const nextCaret = Math.max(0, rawCaret - strippedLen);
      setSelectedCommands((prev) => mergeSlashCommandIds(prev, extracted));
      setPromptText(remainingText);
      setCaretIndex(nextCaret);
      setSlashDismissed(false);
      setSlashSelectedIndex(0);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.setSelectionRange(nextCaret, nextCaret);
      });
      return;
    }
    setPromptText(rawValue);
    setCaretIndex(rawCaret);
    setSlashDismissed(false);
    setSlashSelectedIndex(0);
  };

  const handleCommandStripClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (!(event.target as HTMLElement).closest("button")) {
      textareaRef.current?.focus();
    }
  };

  const handleCancelPrompt = (): void => {
    cancelPrompt(
      activeRunningEntry
        ? activeRunningEntry.nodeId
        : (selectedNode?.id ?? null),
      selectedNode?.isolatedSession,
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Chat Thread Viewport */}
      <div className="min-h-0 flex-1 overflow-hidden">
        <AgentMessageList
          history={history}
          projectName={projectName}
          planMode={planMode}
          activePlanId={activePlanId}
          reconciliationMode={reconciliationMode}
          activeReconciliationId={activeReconciliationId}
          reconcilingId={reconcilingId}
          nodeNamesById={nodeNamesById}
          isRunning={isRunning}
          canInteract={canInteract}
          revertingEntryId={revertingEntryId}
          onUndoPrompt={handleUndoPrompt}
          onSubmitQuestionAnswers={handleSubmitQuestionAnswers}
          onProceedPlan={handleProceedPlan}
          onApplyReconciliation={handleApplyReconciliation}
          onRevertReconciliation={handleRevertReconciliation}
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

        {luluNotice && (
          <p className="text-xs text-muted-foreground">{luluNotice}</p>
        )}

        <form
          ref={formRef}
          onSubmit={handleSubmit}
          className="relative w-full"
        >
          <SlashCommandMenu
            items={slashMatches}
            selectedIndex={safeSlashIndex}
            onSelect={handleSelectSlashCommand}
          />
          <InputGroup
            className={cn(
              "rounded-xl focus-within:border-input! focus-within:ring-0!",
              !isRunning &&
                "has-disabled:bg-transparent! has-disabled:opacity-100! dark:has-disabled:bg-input/30!",
            )}
          >
            {selectedCommands.length > 0 && (
              <InputGroupAddon
                align="block-start"
                onClick={handleCommandStripClick}
                className="flex-wrap gap-1.5 px-2.5 pt-2 pb-0"
              >
                {selectedCommands.map((cmdId) => {
                  const item = getSlashCommandById(cmdId);
                  const Icon = item.icon;
                  return (
                    <span
                      key={cmdId}
                      className="inline-flex h-6 items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/15 pr-1 pl-2 font-mono text-[11px] font-medium text-blue-600 dark:text-blue-400"
                    >
                      <Icon className="size-3 shrink-0" />
                      <span>{item.command}</span>
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => handleRemoveSelectedCommand(cmdId)}
                        aria-label={`Remove ${item.command} command`}
                        title={`Remove ${item.command}`}
                        className="inline-flex size-4 cursor-pointer items-center justify-center rounded-sm transition-colors hover:bg-blue-500/20 disabled:pointer-events-none disabled:opacity-40"
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  );
                })}
              </InputGroupAddon>
            )}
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
                    onChange={handlePromptChange}
                    onClick={(event) =>
                      syncCaretFromTarget(event.currentTarget)
                    }
                    onKeyUp={(event) =>
                      syncCaretFromTarget(event.currentTarget)
                    }
                    onSelect={(event) =>
                      syncCaretFromTarget(event.currentTarget)
                    }
                    onKeyDown={handlePromptKeyDown}
                    placeholder={`Message ${targetName}…`}
                    aria-label={`Message ${targetName}`}
                    className={cn(
                      "no-scrollbar max-h-[calc(10lh+1rem+1px)] w-full pr-3 text-xs leading-relaxed",
                      selectedCommands.length > 0 ? "min-h-11" : "min-h-14",
                    )}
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

              <InputGroupButton
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={voiceButtonTitle}
                aria-pressed={voiceStatus !== "off"}
                title={voiceButtonTitle}
                disabled={!voice.isSupported}
                onClick={voice.toggle}
                className={cn(
                  "ml-auto size-6.5 rounded-md",
                  VOICE_BUTTON_TONE[voiceStatus],
                )}
              >
                {voiceStatus === "speaking" ? (
                  <AudioLines className="size-3.5" />
                ) : (
                  <Mic className="size-3.5" />
                )}
              </InputGroupButton>

              {isRunning ? (
                <InputGroupButton
                  type="button"
                  variant="destructive"
                  size="icon-sm"
                  aria-label="Cancel agent run"
                  title="Cancel"
                  onClick={handleCancelPrompt}
                  className="size-6.5 rounded-md"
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
                  className="size-6.5 rounded-md"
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
        <h2 className="text-sm font-semibold text-foreground">Agent</h2>

        <span
          title={
            wsStatus === "connected"
              ? "ACP connected"
              : wsStatus === "connecting"
                ? "ACP connecting…"
                : "ACP disconnected"
          }
          aria-label={
            wsStatus === "connected"
              ? "ACP connected"
              : wsStatus === "connecting"
                ? "ACP connecting…"
                : "ACP disconnected"
          }
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 text-[11px]",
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
          ACP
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
          planMode={Boolean(activeProject.planMode)}
          activePlanId={activeProject.activePlanId ?? null}
          reconciliationMode={Boolean(activeProject.reconciliationMode)}
          activeReconciliationId={activeProject.activeReconciliationId ?? null}
          selectedNode={selectedNode}
          previewNodes={preview?.nodes ?? []}
          previewEdges={preview?.edges ?? []}
          nodeNamesById={nodeNamesById}
          history={history}
          isRunning={isRunning}
          wsStatus={wsStatus}
        />
      )}
    </aside>
  );
}
