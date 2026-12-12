/** Prompt send, cancellation, and checkpoint revert actions for Dashkit. */

import * as api from "@/lib/api";
import {
  buildGraphMutationPatch,
  buildStagingMutationPatch,
  deriveRunningNodeIds,
  ensureRootExpanded,
  ensureRunningNode,
  preserveCanvasFocus,
  preserveSelectionAfterMutation,
  resolveArchitectureFocusNodeId,
  resolveSelectedNodeId,
  syncNodePromptOnProject,
  toErrorMessage,
  upsertProjectSummary,
} from "@/store/helpers";
import type {
  CockpitGet,
  CockpitSet,
  CockpitState,
  StoreSocketBridge,
} from "@/types/store";

type PromptActionKeys =
  | "sendPrompt"
  | "proceedWithPlan"
  | "exitPlanMode"
  | "applyReconciliation"
  | "revertReconciliation"
  | "cancelPrompt"
  | "revertPrompt"
  | "clearNodeContext";

/** Create WebSocket prompt execution, cancellation, and checkpoint revert store actions. */
export function createPromptActions(
  set: CockpitSet,
  get: CockpitGet,
  bridge: StoreSocketBridge,
): Pick<CockpitState, PromptActionKeys> {
  return {
    sendPrompt: (nodeId, prompt, isolatedSession, options) => {
      const trimmed = prompt.trim();
      if (trimmed.length === 0) return false;
      const sent = bridge.sendCommand({
        type: "prompt.send",
        nodeId,
        prompt: trimmed,
        diagramView: get().diagramView,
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
        diagramView: get().diagramView,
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
          ...buildStagingMutationPatch(state, result.project),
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

    cancelPrompt: (nodeId, isolatedSession) => {
      const sent = bridge.sendCommand({
        type: "prompt.cancel",
        ...(nodeId ? { nodeId } : {}),
        ...(isolatedSession !== undefined ? { isolatedSession } : {}),
      });

      if (!sent) {
        set({ error: "Not connected to project WebSocket" });
        return false;
      }
      return true;
    },

    revertPrompt: async (entryId) => {
      const projectId = get().activeProject?.id;
      if (!projectId) return false;
      try {
        const updated = await api.revertPrompt(projectId, entryId);
        const lastEntryId = updated.promptHistory.at(-1)?.id;
        const nextMarkers: Record<string, string> = lastEntryId
          ? { "*": lastEntryId }
          : {};
        set((state) => {
          const preserved = preserveSelectionAfterMutation(
            updated,
            state.selectedNodeId,
          );
          const nextSelectedId =
            preserved ?? resolveSelectedNodeId(updated, null);
          const nextArchFocusId = resolveArchitectureFocusNodeId(
            updated,
            state.architectureFocusNodeId,
          );
          return {
            activeProject: ensureRootExpanded(updated),
            projects: upsertProjectSummary(state.projects, updated),
            selectedNodeId: nextSelectedId,
            canvasFocusNodeId: preserveCanvasFocus(
              updated,
              state.canvasFocusNodeId,
              nextSelectedId,
              nextArchFocusId,
              state.architectureFocusNodeId,
            ),
            architectureFocusNodeId: nextArchFocusId,
            runningNodeIds: deriveRunningNodeIds(updated.promptHistory),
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
        const lastEntryId = updated.promptHistory.at(-1)?.id;
        const scopeKey = `node:${nodeId}`;
        set((state) => {
          const nextMarkers = { ...state.clearedContextMarkers };
          if (lastEntryId) {
            nextMarkers[scopeKey] = lastEntryId;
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
