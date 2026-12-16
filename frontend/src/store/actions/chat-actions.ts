import * as api from "@/lib/api";
import {
  buildChangesMutationPatch,
  buildGraphMutationPatch,
  deriveRunningNodeIds,
  ensureRootExpanded,
  ensureRunningNode,
  preserveCanvasFocus,
  preserveSelectionAfterMutation,
  resolveHierarchyFocusNodeId,
  resolveSelectedNodeId,
  syncNodePromptOnProject,
  toErrorMessage,
  upsertProjectSummary,
} from "@/store/helpers";
import type {
  StoreSocketBridge,
  WorkspaceGet,
  WorkspaceSet,
  WorkspaceState,
} from "@/types/store";

type ChatActionKeys =
  | "sendMessage"
  | "proceedWithPlan"
  | "exitPlanMode"
  | "applyReconciliation"
  | "revertReconciliation"
  | "cancelMessage"
  | "revertMessage"
  | "clearNodeContext";

export function createChatActions(
  set: WorkspaceSet,
  get: WorkspaceGet,
  bridge: StoreSocketBridge,
): Pick<WorkspaceState, ChatActionKeys> {
  return {
    sendMessage: (nodeId, prompt, isolatedSession, options) => {
      const trimmed = prompt.trim();
      if (trimmed.length === 0) return false;
      const sent = bridge.sendCommand({
        type: "chat.send",
        nodeId,
        prompt: trimmed,
        canvasView: get().canvasView,
        ...(isolatedSession !== undefined ? { isolatedSession } : {}),
        ...(options?.answeredEntryId !== undefined
          ? { answeredEntryId: options.answeredEntryId }
          : {}),
        ...(options?.questionAnswers !== undefined
          ? { questionAnswers: options.questionAnswers }
          : {}),
      });

      if (!sent) {
        set({ error: "Not connected to project WebSocket" });
        return false;
      }

      set((state) => ({
        error: null,
        runningNodeIds: ensureRunningNode(state.runningNodeIds, nodeId),
        activeProject: state.activeProject
          ? syncNodePromptOnProject(state.activeProject, nodeId, trimmed)
          : state.activeProject,
      }));
      return true;
    },

    proceedWithPlan: (planId, nodeId, isolatedSession) => {
      const sent = bridge.sendCommand({
        type: "plan.proceed",
        planId,
        nodeId,
        canvasView: get().canvasView,
        ...(isolatedSession !== undefined ? { isolatedSession } : {}),
      });

      if (!sent) {
        set({ error: "Not connected to project WebSocket" });
        return false;
      }

      set((state) => ({
        error: null,
        runningNodeIds: ensureRunningNode(state.runningNodeIds, nodeId),
      }));
      return true;
    },

    exitPlanMode: async () => {
      const projectId = get().activeProject?.id;
      if (!projectId) return false;
      try {
        const updated = await api.exitPlanMode(projectId);
        set((state) => ({
          ...buildGraphMutationPatch(state, updated),
          error: null,
        }));
        return true;
      } catch (error) {
        set({ error: toErrorMessage(error) });
        return false;
      }
    },

    applyReconciliation: async (reconciliationId) => {
      const projectId = get().activeProject?.id;
      if (!projectId) return false;
      try {
        const result = await api.applyReconciliation(
          projectId,
          reconciliationId,
        );
        set((state) => ({
          ...buildChangesMutationPatch(state, result.project),
          error: null,
        }));
        return true;
      } catch (error) {
        set({ error: toErrorMessage(error) });
        return false;
      }
    },

    revertReconciliation: async (reconciliationId) => {
      const projectId = get().activeProject?.id;
      if (!projectId) return false;
      try {
        const updated = await api.revertReconciliation(
          projectId,
          reconciliationId,
        );
        set((state) => ({
          ...buildGraphMutationPatch(state, updated),
          error: null,
        }));
        return true;
      } catch (error) {
        set({ error: toErrorMessage(error) });
        return false;
      }
    },

    cancelMessage: (nodeId, isolatedSession) => {
      const sent = bridge.sendCommand({
        type: "chat.cancel",
        ...(nodeId ? { nodeId } : {}),
        ...(isolatedSession !== undefined ? { isolatedSession } : {}),
      });

      if (!sent) {
        set({ error: "Not connected to project WebSocket" });
        return false;
      }
      return true;
    },

    revertMessage: async (messageId) => {
      const projectId = get().activeProject?.id;
      if (!projectId) return false;
      try {
        const updated = await api.revertMessage(projectId, messageId);
        const lastMessageId = updated.messages.at(-1)?.id;
        const nextMarkers: Record<string, string> = lastMessageId
          ? { "*": lastMessageId }
          : {};
        set((state) => {
          const preserved = preserveSelectionAfterMutation(
            updated,
            state.selectedNodeId,
          );
          const nextSelectedId =
            preserved ?? resolveSelectedNodeId(updated, null);
          const nextHierarchyFocusId = resolveHierarchyFocusNodeId(
            updated,
            state.hierarchyFocusNodeId,
          );
          return {
            activeProject: ensureRootExpanded(updated),
            projects: upsertProjectSummary(state.projects, updated),
            selectedNodeId: nextSelectedId,
            canvasFocusNodeId: preserveCanvasFocus(
              updated,
              state.canvasFocusNodeId,
              nextSelectedId,
              nextHierarchyFocusId,
              state.hierarchyFocusNodeId,
            ),
            hierarchyFocusNodeId: nextHierarchyFocusId,
            runningNodeIds: deriveRunningNodeIds(updated.messages),
            clearedContextMarkers: nextMarkers,
            error: null,
          };
        });
        return true;
      } catch (error) {
        set({ error: toErrorMessage(error) });
        return false;
      }
    },

    clearNodeContext: async (nodeId) => {
      const projectId = get().activeProject?.id;
      if (!projectId) return false;
      try {
        const updated = await api.clearNodeContext(projectId, nodeId);
        const lastMessageId = updated.messages.at(-1)?.id;
        const scopeKey = `node:${nodeId}`;
        set((state) => {
          const nextMarkers = { ...state.clearedContextMarkers };
          if (lastMessageId) {
            nextMarkers[scopeKey] = lastMessageId;
          } else {
            delete nextMarkers[scopeKey];
          }
          return {
            ...buildGraphMutationPatch(state, updated),
            clearedContextMarkers: nextMarkers,
            error: null,
          };
        });
        return true;
      } catch (error) {
        set({ error: toErrorMessage(error) });
        return false;
      }
    },
  };
}
