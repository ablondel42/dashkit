/** WebSocket server event reducer updating project state, staging overlays, and streaming agent turns. */

import {
  buildStagingMutationPatch,
  deriveRunningNodeIds,
  ensureRootExpanded,
  ensureRunningNode,
  preserveCanvasFocus,
  preserveSelectionAfterMutation,
  removeRunningNode,
  resolveArchitectureFocusNodeId,
  resolveSelectedNodeId,
  syncNodePromptOnProject,
  upsertProjectSummary,
  upsertPromptEntry,
  upsertToolCall,
} from "@/store/helpers";
import type {
  Project,
  PromptEntry,
  ToolCallRecord,
  WsServerEvent,
} from "@/types/cockpit";
import type { CockpitSet, CockpitState } from "@/types/store";

const STREAM_FLUSH_INTERVAL_MS = 50;

interface BufferedStreamDelta {
  entryId: string;
  nodeId: string | null;
  response: string;
  thoughts: string;
  toolCalls: ToolCallRecord[];
}

/** Commit all coalesced chunk, thought, and toolCall stream deltas in one store update. */
function applyBufferedStreamDeltas(
  state: CockpitState,
  deltas: BufferedStreamDelta[],
): Partial<CockpitState> | CockpitState {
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

  let nextHistory = state.activeProject.promptHistory;
  for (const delta of deltas) {
    nextHistory = upsertPromptEntry(
      nextHistory,
      delta.entryId,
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
      promptHistory: nextHistory,
    },
  };
}

/** Create a throttled WebSocket dispatcher coalescing rapid stream deltas across a 50ms window. */
export function createWsEventDispatcher(set: CockpitSet): {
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
      { type: "agent.chunk" | "agent.thought" | "agent.tool_call" }
    >,
  ): void => {
    const key = `${event.entryId}\0${event.nodeId ?? ""}`;
    let delta = pendingDeltas.get(key);
    if (!delta) {
      delta = {
        entryId: event.entryId,
        nodeId: event.nodeId,
        response: "",
        thoughts: "",
        toolCalls: [],
      };
      pendingDeltas.set(key, delta);
    }

    if (event.type === "agent.chunk") {
      delta.response += event.text;
    } else if (event.type === "agent.thought") {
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

      case "agent.chunk":
      case "agent.thought":
      case "agent.tool_call":
        bufferStreamEvent(event);
        return;

      case "project.snapshot":
        reset();
        applyWsServerEvent(event, set);
        return;

      case "staging.updated":
        applyWsServerEvent(event, set);
        return;

      case "agent.turn_started":
      case "agent.questions":
      case "agent.plan":
      case "agent.reconciliation":
      case "agent.usage":
      case "agent.turn_finished":
      case "agent.error":
      case "project.updated":
        flush();
        applyWsServerEvent(event, set);
        return;
    }
  };

  return { dispatch, reset };
}

/** Apply a single incoming server WebSocket event onto the Zustand cockpit store. */
export function applyWsServerEvent(
  event: WsServerEvent,
  set: CockpitSet,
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
        const nextArchFocusId = isDifferentProject
          ? null
          : resolveArchitectureFocusNodeId(
              event.project,
              state.architectureFocusNodeId,
            );
        const nextCanvasFocus = isDifferentProject
          ? null
          : preserveCanvasFocus(
              event.project,
              state.canvasFocusNodeId,
              nextSelectedId,
              nextArchFocusId,
              state.architectureFocusNodeId,
            );
        return {
          activeProject: ensureRootExpanded(event.project),
          projects: upsertProjectSummary(state.projects, event.project),
          selectedNodeId: nextSelectedId,
          canvasFocusNodeId: nextCanvasFocus,
          architectureFocusNodeId: nextArchFocusId,
          runningNodeIds: deriveRunningNodeIds(event.project.promptHistory),
          ...(isDifferentProject ? { clearedContextMarkers: {} } : {}),
        };
      });
      return;
    }

    case "staging.updated": {
      set((state) => {
        if (!state.activeProject) return state;
        const nextProject: Project = {
          ...state.activeProject,
          stagedChanges: event.stagedChanges,
        };
        return buildStagingMutationPatch(state, nextProject);
      });
      return;
    }

    case "agent.turn_started": {
      set((state) => {
        const nextRunning = ensureRunningNode(
          state.runningNodeIds,
          event.nodeId,
        );
        if (!state.activeProject) {
          return { runningNodeIds: nextRunning, error: null };
        }

        const startedEntry: PromptEntry = event.entry ?? {
          id: event.entryId,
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

        const promptText = startedEntry.prompt.trim();
        const syncedProject =
          promptText.length > 0
            ? syncNodePromptOnProject(
                state.activeProject,
                event.nodeId,
                promptText,
              )
            : state.activeProject;

        const nextHistory = upsertPromptEntry(
          state.activeProject.promptHistory,
          startedEntry.id,
          startedEntry.nodeId,
          () => startedEntry,
          startedEntry,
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
            promptHistory: nextHistory,
          },
        };
      });
      return;
    }

    case "agent.chunk":
    case "agent.thought": {
      const field = event.type === "agent.chunk" ? "response" : "thoughts";
      set((state) => {
        const nextRunning = ensureRunningNode(
          state.runningNodeIds,
          event.nodeId,
        );
        if (!state.activeProject) {
          return { runningNodeIds: nextRunning };
        }

        const nextHistory = upsertPromptEntry(
          state.activeProject.promptHistory,
          event.entryId,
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
            promptHistory: nextHistory,
          },
        };
      });
      return;
    }

    case "agent.tool_call": {
      set((state) => {
        const nextRunning = ensureRunningNode(
          state.runningNodeIds,
          event.nodeId,
        );
        if (!state.activeProject) {
          return { runningNodeIds: nextRunning };
        }

        const nextHistory = upsertPromptEntry(
          state.activeProject.promptHistory,
          event.entryId,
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
            promptHistory: nextHistory,
          },
        };
      });
      return;
    }

    case "agent.questions": {
      set((state) => {
        if (!state.activeProject) return state;
        const nextHistory = upsertPromptEntry(
          state.activeProject.promptHistory,
          event.entryId,
          event.nodeId,
          (existing) => ({
            ...existing,
            questions: event.questions,
          }),
        );
        return {
          activeProject: {
            ...state.activeProject,
            promptHistory: nextHistory,
          },
        };
      });
      return;
    }

    case "agent.plan": {
      set((state) => {
        if (!state.activeProject) return state;
        const withPlan = upsertPromptEntry(
          state.activeProject.promptHistory,
          event.entryId,
          event.nodeId,
          (existing) => ({
            ...existing,
            plan: event.plan,
          }),
        );
        const nextHistory = withPlan.map((entry) => {
          if (
            entry.id !== event.entryId &&
            entry.plan &&
            entry.plan.status === "draft"
          ) {
            return {
              ...entry,
              plan: { ...entry.plan, status: "superseded" as const },
            };
          }
          return entry;
        });
        return {
          activeProject: {
            ...state.activeProject,
            activePlanId: event.activePlanId,
            grillActive: false,
            promptHistory: nextHistory,
          },
        };
      });
      return;
    }

    case "agent.reconciliation": {
      set((state) => {
        if (!state.activeProject) return state;
        const withRec = upsertPromptEntry(
          state.activeProject.promptHistory,
          event.entryId,
          event.nodeId,
          (existing) => ({
            ...existing,
            reconciliation: event.reconciliation,
          }),
        );
        const nextHistory = withRec.map((entry) => {
          if (
            entry.id !== event.entryId &&
            entry.reconciliation &&
            entry.reconciliation.status === "pending"
          ) {
            return {
              ...entry,
              reconciliation: {
                ...entry.reconciliation,
                status: "superseded" as const,
              },
            };
          }
          return entry;
        });
        return {
          activeProject: {
            ...state.activeProject,
            reconciliationMode: true,
            activeReconciliationId: event.activeReconciliationId,
            promptHistory: nextHistory,
          },
        };
      });
      return;
    }

    case "agent.usage": {
      set((state) => {
        if (!state.activeProject) return state;
        const nextHistory = upsertPromptEntry(
          state.activeProject.promptHistory,
          event.entryId,
          event.nodeId,
          (existing) => ({
            ...existing,
            contextUsage: event.usage,
          }),
        );
        return {
          activeProject: {
            ...state.activeProject,
            promptHistory: nextHistory,
          },
        };
      });
      return;
    }

    case "agent.turn_finished": {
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

        const nextHistory = upsertPromptEntry(
          state.activeProject.promptHistory,
          event.entryId,
          event.nodeId,
          (existing) =>
            event.entry
              ? event.entry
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

        const stillRunning = nextHistory.some(
          (entry) =>
            entry.nodeId === event.nodeId && entry.status === "running",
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
            promptHistory: nextHistory,
          },
          runningNodeIds: nextRunning,
          error:
            event.status === "error" && event.error ? event.error : state.error,
        };
      });
      return;
    }

    case "agent.error": {
      const message = event.message || event.error || "Agent error";
      set((state) => {
        let nextProject = state.activeProject;
        if (nextProject && event.entryId) {
          const targetEntryId = event.entryId;
          nextProject = {
            ...nextProject,
            promptHistory: nextProject.promptHistory.map((entry) =>
              entry.id === targetEntryId
                ? { ...entry, status: "error", error: message }
                : entry,
            ),
          };
        }

        const nextRunning =
          event.nodeId !== undefined
            ? removeRunningNode(state.runningNodeIds, event.nodeId)
            : {};

        return {
          error: message,
          activeProject: nextProject,
          runningNodeIds: nextRunning,
        };
      });
      return;
    }
  }
}
