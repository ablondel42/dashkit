import {
  createProject as apiCreateProject,
  deleteProject as apiDeleteProject,
  getProject as apiGetProject,
  listProjects as apiListProjects,
} from "@/lib/api";
import {
  deriveRunningNodeIds,
  ensureRootExpanded,
  resolveSelectedNodeId,
  sortProjectsByUpdatedAt,
  toErrorMessage,
  upsertProjectSummary,
} from "@/store/helpers";
import type {
  StoreSocketBridge,
  WorkspaceGet,
  WorkspaceSet,
  WorkspaceState,
} from "@/types/store";

type ProjectActionKeys =
  | "loadProjects"
  | "selectProject"
  | "createProject"
  | "deleteProject";

export function createProjectActions(
  set: WorkspaceSet,
  get: WorkspaceGet,
  bridge: StoreSocketBridge,
): Pick<WorkspaceState, ProjectActionKeys> {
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
        hierarchyFocusNodeId: null,
        hierarchyExpandedAll: false,
        connectionsFocusNodeId: null,
      });

      try {
        const project = await apiGetProject(projectId);
        if (epoch !== bridge.getConnectionEpoch()) return;

        set((state) => ({
          activeProject: ensureRootExpanded(project),
          projects: upsertProjectSummary(state.projects, project),
          selectedNodeId: resolveSelectedNodeId(project, state.selectedNodeId),
          canvasFocusNodeId: null,
          hierarchyFocusNodeId: null,
          hierarchyExpandedAll: false,
          connectionsFocusNodeId: null,
          runningNodeIds: deriveRunningNodeIds(project.messages),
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
          activeProject: ensureRootExpanded(project),
          selectedNodeId: resolveSelectedNodeId(project, null),
          canvasFocusNodeId: null,
          hierarchyFocusNodeId: null,
          hierarchyExpandedAll: false,
          connectionsFocusNodeId: null,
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
          hierarchyFocusNodeId: isActive
            ? null
            : state.hierarchyFocusNodeId,
          hierarchyExpandedAll: isActive
            ? false
            : state.hierarchyExpandedAll,
          connectionsFocusNodeId: isActive
            ? null
            : state.connectionsFocusNodeId,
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
