/** Canvas node collapse UI state action for the cockpit Zustand store. */

import { updateNode as apiUpdateNode } from "@/lib/api";
import {
  buildGraphMutationPatch,
  isRootNode,
  toErrorMessage,
} from "@/store/helpers";
import type { CockpitGet, CockpitSet, CockpitState } from "@/types/store";

type GraphActionKeys = "toggleCollapseNode";

/** Create node collapse action preserving selection and optimistic rollback. */
export function createGraphActions(
  set: CockpitSet,
  get: CockpitGet,
): Pick<CockpitState, GraphActionKeys> {
  return {
    toggleCollapseNode: async (nodeId) => {
      const project = get().activeProject;
      if (!project) return;
      const target = project.nodes.find((node) => node.id === nodeId);
      if (!target) return;

      const nextCollapsed = !target.collapsed;

      if (isRootNode(target)) {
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
  };
}
