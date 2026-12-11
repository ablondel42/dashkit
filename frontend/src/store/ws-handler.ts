/** WebSocket server event reducer updating project state, staging overlays, and streaming agent turns. */

import {
  buildStagingMutationPatch,
  deriveRunningNodeIds,
  preserveCanvasFocus,
  preserveSelectionAfterMutation,
  removeRunningNode,
  resolveArchitectureFocusNodeId,
  resolveNextRootCollapsed,
  resolveSelectedNodeId,
  upsertProjectSummary,
  upsertPromptEntry,
  upsertToolCall,
  withRootCollapseState,
} from "@/store/helpers";
import type { Project, PromptEntry, WsServerEvent } from "@/types/cockpit";
import type { CockpitSet } from "@/types/store";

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
        const nextRootCollapsed = resolveNextRootCollapsed(
          state.activeProject,
          event.project,
          state.rootCollapsed,
        );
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
          activeProject: withRootCollapseState(
            event.project,
            nextRootCollapsed,
          ),
          projects: upsertProjectSummary(state.projects, event.project),
          rootCollapsed: nextRootCollapsed,
          selectedNodeId: nextSelectedId,
          canvasFocusNodeId: nextCanvasFocus,
          architectureFocusNodeId: nextArchFocusId,
          runningNodeIds: deriveRunningNodeIds(event.project.promptHistory),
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
        const nextRunning = {
          ...state.runningNodeIds,
          [event.nodeId]: true,
        };
        if (!state.activeProject) {
          return { runningNodeIds: nextRunning, error: null };
        }

        const startedEntry: PromptEntry = event.entry ?? {
          id: event.entryId,
          nodeId: event.nodeId,
          sessionScope: event.sessionScope ?? event.nodeId,
          prompt: event.prompt ?? "",
          response: "",
          thoughts: "",
          toolCalls: [],
          status: "running",
          error: null,
          createdAt: event.createdAt ?? new Date().toISOString(),
        };

        const promptText = startedEntry.prompt.trim();
        const nextNodes =
          promptText.length > 0
            ? state.activeProject.nodes.map((node) =>
                node.id === event.nodeId
                  ? { ...node, prompt: promptText }
                  : node,
              )
            : state.activeProject.nodes;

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
            ...state.activeProject,
            nodes: nextNodes,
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
        const nextRunning = {
          ...state.runningNodeIds,
          [event.nodeId]: true,
        };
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
        const nextRunning = {
          ...state.runningNodeIds,
          [event.nodeId]: true,
        };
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

        const nextRunning = event.nodeId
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
