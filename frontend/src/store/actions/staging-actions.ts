import {
  acceptStagedChange as apiAcceptStagedChange,
  acceptStagedChanges as apiAcceptStagedChanges,
  applyStagedChanges as apiApplyStagedChanges,
  discardStagedChanges as apiDiscardStagedChanges,
  setStagedChangeStatus as apiSetStagedChangeStatus,
  setStagedChangesStatus as apiSetStagedChangesStatus,
} from "@/lib/api";
import { computeLinkedDeleteEdgeStatusUpdates } from "@/lib/staging";
import { buildStagingMutationPatch, toErrorMessage } from "@/store/helpers";
import type { StagedStatus } from "@/types/cockpit";
import type { CockpitGet, CockpitSet, CockpitState } from "@/types/store";

type StagingActionKeys =
  | "setStagedStatus"
  | "setStagedChangesStatus"
  | "acceptStagedChange"
  | "acceptStagedChanges"
  | "applyStaged"
  | "discardStaged";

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

    setStagedChangesStatus: async (changeIds, status) => {
      const project = get().activeProject;
      const uniqueIds = Array.from(
        new Set(changeIds.map((id) => id.trim()).filter(Boolean)),
      );
      if (!project || uniqueIds.length === 0) return;
      set({ error: null });
      try {
        const idsByStatus = new Map<StagedStatus, Set<string>>();
        const ensureBucket = (targetStatus: StagedStatus): Set<string> => {
          let bucket = idsByStatus.get(targetStatus);
          if (!bucket) {
            bucket = new Set<string>();
            idsByStatus.set(targetStatus, bucket);
          }
          return bucket;
        };
        const primaryBucket = ensureBucket(status);
        for (const id of uniqueIds) {
          primaryBucket.add(id);
          const linked = computeLinkedDeleteEdgeStatusUpdates(
            project,
            id,
            status,
          );
          for (const item of linked) {
            if (!uniqueIds.includes(item.changeId)) {
              ensureBucket(item.status).add(item.changeId);
            }
          }
        }

        let updated = await apiSetStagedChangesStatus(
          project.id,
          Array.from(primaryBucket),
          status,
        );
        for (const [otherStatus, bucket] of idsByStatus.entries()) {
          if (otherStatus === status || bucket.size === 0) continue;
          updated = await apiSetStagedChangesStatus(
            project.id,
            Array.from(bucket),
            otherStatus,
          );
        }
        set((state) => buildStagingMutationPatch(state, updated));
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    acceptStagedChange: async (changeId) => {
      const project = get().activeProject;
      if (!project) return null;
      set({ error: null });
      try {
        const result = await apiAcceptStagedChange(project.id, changeId);
        set((state) => buildStagingMutationPatch(state, result.project));
        return result;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return null;
      }
    },

    acceptStagedChanges: async (changeIds) => {
      const project = get().activeProject;
      const uniqueIds = Array.from(
        new Set(changeIds.map((id) => id.trim()).filter(Boolean)),
      );
      if (!project || uniqueIds.length === 0) return null;
      set({ error: null });
      try {
        const result = await apiAcceptStagedChanges(project.id, uniqueIds);
        set((state) => buildStagingMutationPatch(state, result.project));
        return result;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return null;
      }
    },

    applyStaged: async () => {
      const project = get().activeProject;
      if (!project) return null;
      set({ error: null });
      try {
        const result = await apiApplyStagedChanges(project.id);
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
