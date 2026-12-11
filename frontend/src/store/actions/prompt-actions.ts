/** Prompt send and cancellation actions routed over the active project WebSocket. */

import type {
  CockpitGet,
  CockpitSet,
  CockpitState,
  StoreSocketBridge,
} from "@/types/store";

type PromptActionKeys = "sendPrompt" | "cancelPrompt";

/** Create WebSocket prompt execution and cancellation store actions. */
export function createPromptActions(
  set: CockpitSet,
  get: CockpitGet,
  bridge: StoreSocketBridge,
): Pick<CockpitState, PromptActionKeys> {
  return {
    sendPrompt: (nodeId, prompt, isolatedSession) => {
      const trimmed = prompt.trim();
      if (trimmed.length === 0) return false;
      const sent = bridge.sendCommand({
        type: "prompt.send",
        nodeId,
        prompt: trimmed,
        diagramView: get().diagramView,
        ...(isolatedSession !== undefined ? { isolatedSession } : {}),
      });

      if (!sent) {
        set({ error: "Not connected to project WebSocket" });
        return false;
      }

      set((state) => ({
        error: null,
        runningNodeIds: { ...state.runningNodeIds, [nodeId]: true },
        activeProject: state.activeProject
          ? {
              ...state.activeProject,
              nodes: state.activeProject.nodes.map((node) =>
                node.id === nodeId ? { ...node, prompt: trimmed } : node,
              ),
            }
          : state.activeProject,
      }));
      return true;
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
  };
}
