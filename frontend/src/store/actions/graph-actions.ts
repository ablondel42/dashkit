/** Committed node and edge mutation actions for the cockpit Zustand store. */

import {
  createNode as apiCreateNode,
  deleteEdge as apiDeleteEdge,
  deleteNode as apiDeleteNode,
  flipEdge as apiFlipEdge,
  updateNode as apiUpdateNode,
} from "@/lib/api";
import {
  buildGraphMutationPatch,
  ensureRootExpanded,
  isRootSystemNode,
  preserveSelectionAfterMutation,
  resolveArchitectureFocusNodeId,
  toErrorMessage,
  upsertProjectSummary,
} from "@/store/helpers";
import type { CockpitGet, CockpitSet, CockpitState } from "@/types/store";

type GraphActionKeys =
  | "updateNode"
  | "addChildNode"
  | "deleteNode"
  | "toggleCollapseNode"
  | "deleteEdge"
  | "flipEdge";

/** Create node and edge mutation actions preserving selection and collapse invariants. */
export function createGraphActions(
  set: CockpitSet,
  get: CockpitGet,
): Pick<CockpitState, GraphActionKeys> {
  return {
    updateNode: async (nodeId, input) => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const updated = await apiUpdateNode(project.id, nodeId, input);
        set((state) => buildGraphMutationPatch(state, updated));
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    addChildNode: async (parentId, input) => {
      const project = get().activeProject;
      if (!project) return;
      const previousIds = new Set(project.nodes.map((node) => node.id));
      const trimmedName = input?.name?.trim();
      set({ error: null });
      try {
        const updated = await apiCreateNode(project.id, {
          kind: "component",
          ...input,
          name:
            trimmedName && trimmedName.length > 0
              ? trimmedName
              : "New Component",
          parentId,
        });
        const createdNode = updated.nodes.find(
          (node) => !previousIds.has(node.id),
        );
        set((state) => ({
          activeProject: ensureRootExpanded(updated),
          projects: upsertProjectSummary(state.projects, updated),
          selectedNodeId: createdNode?.id ?? state.selectedNodeId,
          canvasFocusNodeId: null,
        }));
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    deleteNode: async (nodeId) => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const updated = await apiDeleteNode(project.id, nodeId);
        set((state) => {
          const nextSelectedId =
            state.selectedNodeId === nodeId
              ? null
              : preserveSelectionAfterMutation(updated, state.selectedNodeId);
          const nextArchFocusId = resolveArchitectureFocusNodeId(
            updated,
            state.architectureFocusNodeId,
          );
          return {
            activeProject: ensureRootExpanded(updated),
            projects: upsertProjectSummary(state.projects, updated),
            selectedNodeId: nextSelectedId,
            canvasFocusNodeId: null,
            architectureFocusNodeId: nextArchFocusId,
          };
        });
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    toggleCollapseNode: async (nodeId) => {
      const project = get().activeProject;
      if (!project) return;
      const target = project.nodes.find((node) => node.id === nodeId);
      if (!target) return;

      const nextCollapsed = !target.collapsed;

      if (isRootSystemNode(target)) {
        return;
      }

      const previousNodes = project.nodes;

      set({
        error: null,
        activeProject: {
          ...project,
          nodes: project.nodes.map((node) =>
            node.id === nodeId ? { ...node, collapsed: nextCollapsed } : node,
          ),
        },
      });

      try {
        const updated = await apiUpdateNode(project.id, nodeId, {
          collapsed: nextCollapsed,
        });
        set((state) => buildGraphMutationPatch(state, updated));
      } catch (err) {
        set((state) => ({
          error: toErrorMessage(err),
          activeProject:
            state.activeProject?.id === project.id
              ? { ...state.activeProject, nodes: previousNodes }
              : state.activeProject,
        }));
      }
    },

    deleteEdge: async (edgeId) => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const updated = await apiDeleteEdge(project.id, edgeId);
        set((state) => buildGraphMutationPatch(state, updated));
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    flipEdge: async (edgeId) => {
      const project = get().activeProject;
      if (!project) return;
      set({ error: null });
      try {
        const updated = await apiFlipEdge(project.id, edgeId);
        set((state) => buildGraphMutationPatch(state, updated));
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },
  };
}
