/** Staging review, apply, and discard actions for the cockpit Zustand store. */

import {
  applyStagedChanges as apiApplyStagedChanges,
  discardStagedChanges as apiDiscardStagedChanges,
  setStagedChangeStatus as apiSetStagedChangeStatus,
} from "@/lib/api";
import {
  computeAcceptedOnlyEdgeStatusUpdates,
  computeLinkedDeleteEdgeStatusUpdates,
} from "@/lib/staging";
import { buildStagingMutationPatch, toErrorMessage } from "@/store/helpers";
import type { CockpitGet, CockpitSet, CockpitState } from "@/types/store";

type StagingActionKeys = "setStagedStatus" | "applyStaged" | "discardStaged";

/** Create staged diff review, apply, and discard actions with edge status synchronization. */
export function createStagingActions(
  set: CockpitSet,
  get: CockpitGet,
): Pick<CockpitState, StagingActionKeys> {
  return {
    setStagedStatus: async (changeId, status) => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const linkedUpdates = computeLinkedDeleteEdgeStatusUpdates(
          project,
          changeId,
          status,
        );
        let updated = await apiSetStagedChangeStatus(
          project.id,
          changeId,
          status,
        );
        for (const item of linkedUpdates) {
          updated = await apiSetStagedChangeStatus(
            project.id,
            item.changeId,
            item.status,
          );
        }
        set((state) => buildStagingMutationPatch(state, updated));
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    applyStaged: async (mode = "all_non_rejected") => {
      const project = get().activeProject;
      if (!project) return null;
      set({ error: null });
      try {
        if (mode === "accepted_only") {
          const edgeUpdates = computeAcceptedOnlyEdgeStatusUpdates(project);
          for (const item of edgeUpdates) {
            await apiSetStagedChangeStatus(
              project.id,
              item.changeId,
              item.status,
            );
          }
        }
        const result = await apiApplyStagedChanges(project.id, mode);
        set((state) => buildStagingMutationPatch(state, result.project));
        return result;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return null;
      }
    },

    discardStaged: async () => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const updated = await apiDiscardStagedChanges(project.id);
        set((state) => buildStagingMutationPatch(state, updated));
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },
  };
}
