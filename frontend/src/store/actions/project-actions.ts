/** Project CRUD and active-project selection actions for the cockpit Zustand store. */

import {
  createProject as apiCreateProject,
  deleteProject as apiDeleteProject,
  getProject as apiGetProject,
  listProjects as apiListProjects,
  updateProject as apiUpdateProject,
} from "@/lib/api";
import {
  deriveRunningNodeIds,
  resolveNextRootCollapsed,
  resolveSelectedNodeId,
  sortProjectsByUpdatedAt,
  toErrorMessage,
  upsertProjectSummary,
  withRootCollapseState,
} from "@/store/helpers";
import type {
  CockpitGet,
  CockpitSet,
  CockpitState,
  StoreSocketBridge,
} from "@/types/store";

type ProjectActionKeys =
  | "loadProjects"
  | "selectProject"
  | "createProject"
  | "updateProject"
  | "deleteProject";

/** Create project-level store actions with epoch-safe WebSocket switching. */
export function createProjectActions(
  set: CockpitSet,
  get: CockpitGet,
  bridge: StoreSocketBridge,
): Pick<CockpitState, ProjectActionKeys> {
  return {
    loadProjects: async () => {
      const loadEpoch = bridge.nextLoadProjectsEpoch();
      const initialConnectionEpoch = bridge.getConnectionEpoch();
      set({ loading: true, error: null });
      try {
        const projects = sortProjectsByUpdatedAt(await apiListProjects());
        if (loadEpoch !== bridge.getLoadProjectsEpoch()) return;

        const shouldAutoOpenLatest =
          projects.length > 0 &&
          get().activeProject === null &&
          bridge.getConnectionEpoch() === initialConnectionEpoch;

        if (shouldAutoOpenLatest) {
          set({ projects });
          await get().selectProject(projects[0].id);
          return;
        }

        set({ projects, loading: false });
      } catch (err) {
        if (loadEpoch !== bridge.getLoadProjectsEpoch()) return;
        set({ loading: false, error: toErrorMessage(err) });
      }
    },

    selectProject: async (projectId) => {
      const epoch = bridge.nextConnectionEpoch();
      bridge.closeActiveSocket();
      set({
        loading: true,
        error: null,
        wsStatus: "connecting",
        runningNodeIds: {},
        canvasFocusNodeId: null,
        architectureFocusNodeId: null,
        rootCollapsed: false,
      });

      try {
        const project = await apiGetProject(projectId);
        if (epoch !== bridge.getConnectionEpoch()) return;

        set((state) => ({
          activeProject: withRootCollapseState(project, false),
          projects: upsertProjectSummary(state.projects, project),
          selectedNodeId: resolveSelectedNodeId(project, state.selectedNodeId),
          canvasFocusNodeId: null,
          architectureFocusNodeId: null,
          rootCollapsed: false,
          runningNodeIds: deriveRunningNodeIds(project.promptHistory),
          loading: false,
          error: null,
        }));

        bridge.attachProjectSocket(project.id, epoch);
      } catch (err) {
        if (epoch !== bridge.getConnectionEpoch()) return;
        set({
          loading: false,
          error: toErrorMessage(err),
          wsStatus: "disconnected",
        });
      }
    },

    createProject: async (input) => {
      set({ loading: true, error: null });
      try {
        const project = await apiCreateProject(input);
        const epoch = bridge.nextConnectionEpoch();

        set((state) => ({
          projects: upsertProjectSummary(state.projects, project),
          activeProject: withRootCollapseState(project, false),
          selectedNodeId: resolveSelectedNodeId(project, null),
          canvasFocusNodeId: null,
          architectureFocusNodeId: null,
          rootCollapsed: false,
          runningNodeIds: {},
          loading: false,
          error: null,
          wsStatus: "connecting",
        }));

        bridge.attachProjectSocket(project.id, epoch);
        return project;
      } catch (err) {
        set({ loading: false, error: toErrorMessage(err) });
        return null;
      }
    },

    updateProject: async (projectId, input) => {
      set({ error: null });
      try {
        const updated = await apiUpdateProject(projectId, input);
        set((state) => {
          if (state.activeProject?.id !== updated.id) {
            return { projects: upsertProjectSummary(state.projects, updated) };
          }
          const nextRootCollapsed = resolveNextRootCollapsed(
            state.activeProject,
            updated,
            state.rootCollapsed,
          );
          return {
            projects: upsertProjectSummary(state.projects, updated),
            rootCollapsed: nextRootCollapsed,
            activeProject: withRootCollapseState(updated, nextRootCollapsed),
          };
        });
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    deleteProject: async (projectId) => {
      set({ error: null });
      try {
        await apiDeleteProject(projectId);
        const isActive = get().activeProject?.id === projectId;
        const remaining = sortProjectsByUpdatedAt(
          get().projects.filter((item) => item.id !== projectId),
        );
        if (isActive) {
          get().disconnect();
        }
        set((state) => ({
          projects: remaining,
          activeProject: isActive ? null : state.activeProject,
          selectedNodeId: isActive ? null : state.selectedNodeId,
          canvasFocusNodeId: isActive ? null : state.canvasFocusNodeId,
          architectureFocusNodeId: isActive
            ? null
            : state.architectureFocusNodeId,
          rootCollapsed: isActive ? false : state.rootCollapsed,
        }));
        if (isActive && remaining.length > 0) {
          await get().selectProject(remaining[0].id);
        }
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },
  };
}
