import {
  acceptChange as apiAcceptChange,
  acceptChanges as apiAcceptChanges,
  applyChanges as apiApplyChanges,
  discardChanges as apiDiscardChanges,
  setChangeStatus as apiSetChangeStatus,
  setChangesStatus as apiSetChangesStatus,
} from "@/lib/api";
import { computeLinkedDeleteEdgeStatusUpdates } from "@/lib/changes";
import { buildChangesMutationPatch, toErrorMessage } from "@/store/helpers";
import type { ChangeStatus } from "@/types/changes";
import type { WorkspaceGet, WorkspaceSet, WorkspaceState } from "@/types/store";

type ChangeActionKeys =
  | "setChangeStatus"
  | "setChangesStatus"
  | "acceptChange"
  | "acceptChanges"
  | "applyChanges"
  | "discardChanges";

export function createChangeActions(
  set: WorkspaceSet,
  get: WorkspaceGet,
): Pick<WorkspaceState, ChangeActionKeys> {
  return {
    setChangeStatus: async (changeId, status) => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const linkedUpdates = computeLinkedDeleteEdgeStatusUpdates(
          project,
          changeId,
          status,
        );
        let updated = await apiSetChangeStatus(project.id, changeId, status);
        for (const item of linkedUpdates) {
          updated = await apiSetChangeStatus(
            project.id,
            item.changeId,
            item.status,
          );
        }
        set((state) => buildChangesMutationPatch(state, updated));
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    setChangesStatus: async (changeIds, status) => {
      const project = get().activeProject;
      const uniqueIds = Array.from(
        new Set(changeIds.map((id) => id.trim()).filter(Boolean)),
      );
      if (!project || uniqueIds.length === 0) return;
      set({ error: null });
      try {
        const idsByStatus = new Map<ChangeStatus, Set<string>>();
        const ensureBucket = (targetStatus: ChangeStatus): Set<string> => {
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

        let updated = await apiSetChangesStatus(
          project.id,
          Array.from(primaryBucket),
          status,
        );
        for (const [otherStatus, bucket] of idsByStatus.entries()) {
          if (otherStatus === status || bucket.size === 0) continue;
          updated = await apiSetChangesStatus(
            project.id,
            Array.from(bucket),
            otherStatus,
          );
        }
        set((state) => buildChangesMutationPatch(state, updated));
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    acceptChange: async (changeId) => {
      const project = get().activeProject;
      if (!project) return null;
      set({ error: null });
      try {
        const result = await apiAcceptChange(project.id, changeId);
        set((state) => buildChangesMutationPatch(state, result.project));
        return result;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return null;
      }
    },

    acceptChanges: async (changeIds) => {
      const project = get().activeProject;
      const uniqueIds = Array.from(
        new Set(changeIds.map((id) => id.trim()).filter(Boolean)),
      );
      if (!project || uniqueIds.length === 0) return null;
      set({ error: null });
      try {
        const result = await apiAcceptChanges(project.id, uniqueIds);
        set((state) => buildChangesMutationPatch(state, result.project));
        return result;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return null;
      }
    },

    applyChanges: async () => {
      const project = get().activeProject;
      if (!project) return null;
      set({ error: null });
      try {
        const result = await apiApplyChanges(project.id);
        set((state) => buildChangesMutationPatch(state, result.project));
        return result;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return null;
      }
    },

    discardChanges: async () => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const updated = await apiDiscardChanges(project.id);
        set((state) => buildChangesMutationPatch(state, updated));
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },
  };
}
