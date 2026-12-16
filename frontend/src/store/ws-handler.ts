import {
  buildChangesMutationPatch,
  deriveRunningNodeIds,
  ensureRootExpanded,
  ensureRunningNode,
  preserveCanvasFocus,
  preserveSelectionAfterMutation,
  removeRunningNode,
  resolveHierarchyFocusNodeId,
  resolveSelectedNodeId,
  syncNodePromptOnProject,
  upsertChatMessage,
  upsertProjectSummary,
  upsertToolCall,
} from "@/store/helpers";
import type { ChatMessage, ToolCall } from "@/types/chat";
import type { Project } from "@/types/project";
import type { WorkspaceSet, WorkspaceState } from "@/types/store";
import type { WsServerEvent } from "@/types/ws";

const STREAM_FLUSH_INTERVAL_MS = 50;

interface BufferedStreamDelta {
  messageId: string;
  nodeId: string | null;
  response: string;
  thoughts: string;
  toolCalls: ToolCall[];
}

function applyBufferedStreamDeltas(
  state: WorkspaceState,
  deltas: BufferedStreamDelta[],
): Partial<WorkspaceState> | WorkspaceState {
  if (deltas.length === 0) return state;

  let nextRunning = state.runningNodeIds;
  for (const delta of deltas) {
    nextRunning = ensureRunningNode(nextRunning, delta.nodeId);
  }

  if (!state.activeProject) {
    return nextRunning === state.runningNodeIds
      ? state
      : { runningNodeIds: nextRunning };
  }

  let nextMessages = state.activeProject.messages;
  for (const delta of deltas) {
    nextMessages = upsertChatMessage(
      nextMessages,
      delta.messageId,
      delta.nodeId,
      (existing) => {
        let mergedToolCalls = existing.toolCalls;
        for (const tc of delta.toolCalls) {
          mergedToolCalls = upsertToolCall(mergedToolCalls, tc);
        }
        return {
          ...existing,
          response:
            delta.response.length > 0
              ? existing.response + delta.response
              : existing.response,
          thoughts:
            delta.thoughts.length > 0
              ? existing.thoughts + delta.thoughts
              : existing.thoughts,
          toolCalls: mergedToolCalls,
        };
      },
    );
  }

  return {
    runningNodeIds: nextRunning,
    activeProject: {
      ...state.activeProject,
      messages: nextMessages,
    },
  };
}

export function createWsEventDispatcher(set: WorkspaceSet): {
  dispatch: (event: WsServerEvent) => void;
  reset: () => void;
} {
  const pendingDeltas = new Map<string, BufferedStreamDelta>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let lastFlushAt = 0;

  const clearTimer = (): void => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  const flush = (): void => {
    clearTimer();
    if (pendingDeltas.size === 0) return;
    const deltas = Array.from(pendingDeltas.values());
    pendingDeltas.clear();
    lastFlushAt = performance.now();
    set((state) => applyBufferedStreamDeltas(state, deltas));
  };

  const reset = (): void => {
    clearTimer();
    pendingDeltas.clear();
    lastFlushAt = 0;
  };

  const bufferStreamEvent = (
    event: Extract<
      WsServerEvent,
      { type: "chat.chunk" | "chat.thought" | "chat.tool_call" }
    >,
  ): void => {
    const key = `${event.messageId}\0${event.nodeId ?? ""}`;
    let delta = pendingDeltas.get(key);
    if (!delta) {
      delta = {
        messageId: event.messageId,
        nodeId: event.nodeId,
        response: "",
        thoughts: "",
        toolCalls: [],
      };
      pendingDeltas.set(key, delta);
    }

    if (event.type === "chat.chunk") {
      delta.response += event.text;
    } else if (event.type === "chat.thought") {
      delta.thoughts += event.text;
    } else {
      delta.toolCalls = upsertToolCall(delta.toolCalls, event.toolCall);
    }

    if (flushTimer !== null) return;
    const elapsed = performance.now() - lastFlushAt;
    if (elapsed >= STREAM_FLUSH_INTERVAL_MS) {
      flush();
      return;
    }
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flush();
    }, STREAM_FLUSH_INTERVAL_MS - elapsed);
  };

  const dispatch = (event: WsServerEvent): void => {
    switch (event.type) {
      case "pong":
        return;

      case "chat.chunk":
      case "chat.thought":
      case "chat.tool_call":
        bufferStreamEvent(event);
        return;

      case "project.snapshot":
        reset();
        applyWsServerEvent(event, set);
        return;

      case "changes.updated":
        applyWsServerEvent(event, set);
        return;

      case "chat.message_started":
      case "chat.questions":
      case "chat.plan":
      case "chat.reconciliation":
      case "chat.usage":
      case "chat.message_finished":
      case "chat.error":
      case "project.updated":
        flush();
        applyWsServerEvent(event, set);
        return;
    }
  };

  return { dispatch, reset };
}

export function applyWsServerEvent(
  event: WsServerEvent,
  set: WorkspaceSet,
): void {
  switch (event.type) {
    case "pong":
      return;

    case "project.snapshot":
    case "project.updated": {
      set((state) => {
        const isDifferentProject =
          event.type === "project.snapshot" &&
          state.activeProject?.id !== event.project.id;
        const nextSelectedId = isDifferentProject
          ? resolveSelectedNodeId(event.project, null)
          : preserveSelectionAfterMutation(event.project, state.selectedNodeId);
        const nextHierarchyFocusId = isDifferentProject
          ? null
          : resolveHierarchyFocusNodeId(
              event.project,
              state.hierarchyFocusNodeId,
            );
        const nextCanvasFocus = isDifferentProject
          ? null
          : preserveCanvasFocus(
              event.project,
              state.canvasFocusNodeId,
              nextSelectedId,
              nextHierarchyFocusId,
              state.hierarchyFocusNodeId,
            );
        return {
          activeProject: ensureRootExpanded(event.project),
          projects: upsertProjectSummary(state.projects, event.project),
          selectedNodeId: nextSelectedId,
          canvasFocusNodeId: nextCanvasFocus,
          hierarchyFocusNodeId: nextHierarchyFocusId,
          runningNodeIds: deriveRunningNodeIds(event.project.messages),
          ...(isDifferentProject ? { clearedContextMarkers: {} } : {}),
        };
      });
      return;
    }

    case "changes.updated": {
      set((state) => {
        if (!state.activeProject) return state;
        const nextProject: Project = {
          ...state.activeProject,
          pendingChanges: event.pendingChanges,
        };
        return buildChangesMutationPatch(state, nextProject);
      });
      return;
    }

    case "chat.message_started": {
      set((state) => {
        const nextRunning = ensureRunningNode(
          state.runningNodeIds,
          event.nodeId,
        );
        if (!state.activeProject) {
          return { runningNodeIds: nextRunning, error: null };
        }

        const startedMessage: ChatMessage = event.message ?? {
          id: event.messageId,
          nodeId: event.nodeId,
          sessionScope:
            event.sessionScope ??
            (event.nodeId ? `node:${event.nodeId}` : "project"),
          prompt: event.prompt ?? "",
          response: "",
          thoughts: "",
          toolCalls: [],
          status: "running",
          error: null,
          createdAt: event.createdAt ?? new Date().toISOString(),
        };

        const promptText = startedMessage.prompt.trim();
        const syncedProject =
          promptText.length > 0
            ? syncNodePromptOnProject(
                state.activeProject,
                event.nodeId,
                promptText,
              )
            : state.activeProject;

        const nextMessages = upsertChatMessage(
          state.activeProject.messages,
          startedMessage.id,
          startedMessage.nodeId,
          () => startedMessage,
          startedMessage,
        );

        return {
          error: null,
          runningNodeIds: nextRunning,
          activeProject: {
            ...syncedProject,
            ...(event.planMode !== undefined ? { planMode: event.planMode } : {}),
            ...(event.activePlanId !== undefined
              ? { activePlanId: event.activePlanId }
              : {}),
            ...(event.grillActive !== undefined
              ? { grillActive: event.grillActive }
              : {}),
            ...(event.reconciliationMode !== undefined
              ? { reconciliationMode: event.reconciliationMode }
              : {}),
            ...(event.activeReconciliationId !== undefined
              ? { activeReconciliationId: event.activeReconciliationId }
              : {}),
            messages: nextMessages,
          },
        };
      });
      return;
    }

    case "chat.chunk":
    case "chat.thought": {
      const field = event.type === "chat.chunk" ? "response" : "thoughts";
      set((state) => {
        const nextRunning = ensureRunningNode(
          state.runningNodeIds,
          event.nodeId,
        );
        if (!state.activeProject) {
          return { runningNodeIds: nextRunning };
        }

        const nextMessages = upsertChatMessage(
          state.activeProject.messages,
          event.messageId,
          event.nodeId,
          (existing) => ({
            ...existing,
            [field]: existing[field] + event.text,
          }),
        );

        return {
          runningNodeIds: nextRunning,
          activeProject: {
            ...state.activeProject,
            messages: nextMessages,
          },
        };
      });
      return;
    }

    case "chat.tool_call": {
      set((state) => {
        const nextRunning = ensureRunningNode(
          state.runningNodeIds,
          event.nodeId,
        );
        if (!state.activeProject) {
          return { runningNodeIds: nextRunning };
        }

        const nextMessages = upsertChatMessage(
          state.activeProject.messages,
          event.messageId,
          event.nodeId,
          (existing) => ({
            ...existing,
            toolCalls: upsertToolCall(existing.toolCalls, event.toolCall),
          }),
        );

        return {
          runningNodeIds: nextRunning,
          activeProject: {
            ...state.activeProject,
            messages: nextMessages,
          },
        };
      });
      return;
    }

    case "chat.questions": {
      set((state) => {
        if (!state.activeProject) return state;
        const nextMessages = upsertChatMessage(
          state.activeProject.messages,
          event.messageId,
          event.nodeId,
          (existing) => ({
            ...existing,
            questions: event.questions,
          }),
        );
        return {
          activeProject: {
            ...state.activeProject,
            messages: nextMessages,
          },
        };
      });
      return;
    }

    case "chat.plan": {
      set((state) => {
        if (!state.activeProject) return state;
        const withPlan = upsertChatMessage(
          state.activeProject.messages,
          event.messageId,
          event.nodeId,
          (existing) => ({
            ...existing,
            plan: event.plan,
          }),
        );
        const nextMessages = withPlan.map((message) => {
          if (
            message.id !== event.messageId &&
            message.plan &&
            message.plan.status === "draft"
          ) {
            return {
              ...message,
              plan: { ...message.plan, status: "superseded" as const },
            };
          }
          return message;
        });
        return {
          activeProject: {
            ...state.activeProject,
            activePlanId: event.activePlanId,
            grillActive: false,
            messages: nextMessages,
          },
        };
      });
      return;
    }

    case "chat.reconciliation": {
      set((state) => {
        if (!state.activeProject) return state;
        const withRec = upsertChatMessage(
          state.activeProject.messages,
          event.messageId,
          event.nodeId,
          (existing) => ({
            ...existing,
            reconciliation: event.reconciliation,
          }),
        );
        const nextMessages = withRec.map((message) => {
          if (
            message.id !== event.messageId &&
            message.reconciliation &&
            message.reconciliation.status === "pending"
          ) {
            return {
              ...message,
              reconciliation: {
                ...message.reconciliation,
                status: "superseded" as const,
              },
            };
          }
          return message;
        });
        return {
          activeProject: {
            ...state.activeProject,
            reconciliationMode: true,
            activeReconciliationId: event.activeReconciliationId,
            messages: nextMessages,
          },
        };
      });
      return;
    }

    case "chat.usage": {
      set((state) => {
        if (!state.activeProject) return state;
        const nextMessages = upsertChatMessage(
          state.activeProject.messages,
          event.messageId,
          event.nodeId,
          (existing) => ({
            ...existing,
            contextUsage: event.usage,
          }),
        );
        return {
          activeProject: {
            ...state.activeProject,
            messages: nextMessages,
          },
        };
      });
      return;
    }

    case "chat.message_finished": {
      set((state) => {
        if (!state.activeProject) {
          return {
            runningNodeIds: removeRunningNode(
              state.runningNodeIds,
              event.nodeId,
            ),
            error:
              event.status === "error" && event.error
                ? event.error
                : state.error,
          };
        }

        const nextMessages = upsertChatMessage(
          state.activeProject.messages,
          event.messageId,
          event.nodeId,
          (existing) =>
            event.message
              ? event.message
              : {
                  ...existing,
                  status: event.status,
                  error:
                    event.error !== undefined ? event.error : existing.error,
                },
          {
            status: event.status,
            error: event.error ?? null,
          },
        );

        const stillRunning = nextMessages.some(
          (message) =>
            message.nodeId === event.nodeId && message.status === "running",
        );
        const nextRunning = stillRunning
          ? state.runningNodeIds
          : removeRunningNode(state.runningNodeIds, event.nodeId);

        return {
          activeProject: {
            ...state.activeProject,
            ...(event.planMode !== undefined ? { planMode: event.planMode } : {}),
            ...(event.activePlanId !== undefined
              ? { activePlanId: event.activePlanId }
              : {}),
            ...(event.grillActive !== undefined
              ? { grillActive: event.grillActive }
              : {}),
            ...(event.reconciliationMode !== undefined
              ? { reconciliationMode: event.reconciliationMode }
              : {}),
            ...(event.activeReconciliationId !== undefined
              ? { activeReconciliationId: event.activeReconciliationId }
              : {}),
            messages: nextMessages,
          },
          runningNodeIds: nextRunning,
          error:
            event.status === "error" && event.error ? event.error : state.error,
        };
      });
      return;
    }

    case "chat.error": {
      const errorText = event.message || event.error || "Chat error";
      set((state) => {
        let nextProject = state.activeProject;
        if (nextProject && event.messageId) {
          const targetMessageId = event.messageId;
          nextProject = {
            ...nextProject,
            messages: nextProject.messages.map((message) =>
              message.id === targetMessageId
                ? { ...message, status: "error", error: errorText }
                : message,
            ),
          };
        }

        const nextRunning =
          event.nodeId !== undefined
            ? removeRunningNode(state.runningNodeIds, event.nodeId)
            : {};

        return {
          error: errorText,
          activeProject: nextProject,
          runningNodeIds: nextRunning,
        };
      });
      return;
    }
  }
}
