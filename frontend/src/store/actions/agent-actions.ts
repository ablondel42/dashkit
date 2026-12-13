import { cloneAgentDefinition } from "@/components/cockpit/agents/prompt-preview";
import * as api from "@/lib/api";
import { toErrorMessage, upsertProjectSummary } from "@/store/helpers";
import type { AgentDefinition } from "@/types/agents";
import type { CockpitGet, CockpitSet, CockpitState } from "@/types/store";

type AgentActionKeys =
  | "loadAgents"
  | "selectAgent"
  | "selectAgentSection"
  | "setAgentEditorOpen"
  | "updateAgentDraft"
  | "saveAgentDraft"
  | "discardAgentDraft"
  | "createAgent"
  | "duplicateAgent"
  | "deleteAgent"
  | "resetAgent"
  | "setProjectAgent"
  | "resetProjectSession";

const DEFAULT_AGENT_ID = "software-architect";

function sortAgents(agents: AgentDefinition[]): AgentDefinition[] {
  return [...agents].sort((left, right) => {
    if (left.isBuiltIn !== right.isBuiltIn) {
      return left.isBuiltIn ? -1 : 1;
    }
    const nameDiff = left.name.localeCompare(right.name);
    if (nameDiff !== 0) return nameDiff;
    return left.id.localeCompare(right.id);
  });
}

function resolveDefaultAgentId(
  agents: AgentDefinition[],
  preferredId: string | null,
): string | null {
  if (preferredId && agents.some((item) => item.id === preferredId)) {
    return preferredId;
  }
  const builtIn = agents.find((item) => item.id === DEFAULT_AGENT_ID);
  return builtIn?.id ?? agents[0]?.id ?? null;
}

export function createAgentActions(
  set: CockpitSet,
  get: CockpitGet,
): Pick<CockpitState, AgentActionKeys> {
  return {
    loadAgents: async () => {
      set({ agentsLoading: true });
      try {
        const agents = sortAgents(await api.listAgents());
        set((state) => {
          const nextSelectedId = resolveDefaultAgentId(
            agents,
            state.selectedAgentId,
          );
          const selected =
            agents.find((item) => item.id === nextSelectedId) ?? null;
          return {
            agents,
            agentsLoading: false,
            selectedAgentId: nextSelectedId,
            agentDraft: selected ? cloneAgentDefinition(selected) : null,
          };
        });
      } catch (err) {
        set({ agentsLoading: false, error: toErrorMessage(err) });
      }
    },

    selectAgent: (agentId) => {
      const target = get().agents.find((item) => item.id === agentId);
      if (!target) return;
      set({
        selectedAgentId: target.id,
        selectedAgentSection: "system",
        selectedSkillId: null,
        agentDraft: cloneAgentDefinition(target),
        agentEditorOpen: true,
      });
    },

    selectAgentSection: (section, skillId) => {
      set({
        selectedAgentSection: section,
        selectedSkillId: skillId ?? null,
        agentEditorOpen: true,
      });
    },

    setAgentEditorOpen: (open) => {
      set({ agentEditorOpen: open });
    },

    updateAgentDraft: (updater) => {
      set((state) => {
        if (!state.agentDraft) return state;
        return { agentDraft: updater(state.agentDraft) };
      });
    },

    saveAgentDraft: async () => {
      const draft = get().agentDraft;
      if (!draft || get().agentSaving) return false;
      set({ agentSaving: true, error: null });
      try {
        const saved = await api.updateAgent(draft.id, {
          name: draft.name,
          description: draft.description,
          systemPrompt: draft.systemPrompt,
          modes: draft.modes,
          skills: draft.skills,
        });
        set((state) => ({
          agents: sortAgents(
            state.agents.map((item) => (item.id === saved.id ? saved : item)),
          ),
          selectedAgentId: saved.id,
          agentDraft: cloneAgentDefinition(saved),
          agentSaving: false,
          error: null,
        }));
        return true;
      } catch (err) {
        set({ agentSaving: false, error: toErrorMessage(err) });
        return false;
      }
    },

    discardAgentDraft: () => {
      const { agents, selectedAgentId } = get();
      const saved = agents.find((item) => item.id === selectedAgentId) ?? null;
      set({
        agentDraft: saved ? cloneAgentDefinition(saved) : null,
      });
    },

    createAgent: async (input) => {
      set({ error: null });
      try {
        const created = await api.createAgent(input);
        set((state) => ({
          agents: sortAgents([...state.agents, created]),
          selectedAgentId: created.id,
          selectedAgentSection: "system",
          selectedSkillId: null,
          agentDraft: cloneAgentDefinition(created),
          agentEditorOpen: true,
          error: null,
        }));
        return created;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return null;
      }
    },

    duplicateAgent: async (agentId, name) => {
      set({ error: null });
      try {
        const duplicated = await api.duplicateAgent(agentId, name);
        set((state) => ({
          agents: sortAgents([...state.agents, duplicated]),
          selectedAgentId: duplicated.id,
          selectedAgentSection: "system",
          selectedSkillId: null,
          agentDraft: cloneAgentDefinition(duplicated),
          agentEditorOpen: true,
          error: null,
        }));
        return duplicated;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return null;
      }
    },

    deleteAgent: async (agentId) => {
      set({ error: null });
      try {
        await api.deleteAgent(agentId);
        set((state) => {
          const remaining = state.agents.filter((item) => item.id !== agentId);
          const nextSelectedId =
            state.selectedAgentId === agentId
              ? resolveDefaultAgentId(remaining, null)
              : state.selectedAgentId;
          const nextSelected =
            remaining.find((item) => item.id === nextSelectedId) ?? null;
          const nextProject =
            state.activeProject && state.activeProject.agentId === agentId
              ? { ...state.activeProject, agentId: DEFAULT_AGENT_ID }
              : state.activeProject;
          return {
            agents: remaining,
            selectedAgentId: nextSelectedId,
            selectedAgentSection:
              state.selectedAgentId === agentId
                ? "system"
                : state.selectedAgentSection,
            selectedSkillId:
              state.selectedAgentId === agentId ? null : state.selectedSkillId,
            agentDraft:
              state.selectedAgentId === agentId
                ? nextSelected
                  ? cloneAgentDefinition(nextSelected)
                  : null
                : state.agentDraft,
            activeProject: nextProject,
            error: null,
          };
        });
        return true;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return false;
      }
    },

    resetAgent: async (agentId) => {
      set({ error: null });
      try {
        const restored = await api.resetAgent(agentId);
        set((state) => ({
          agents: sortAgents(
            state.agents.map((item) =>
              item.id === restored.id ? restored : item,
            ),
          ),
          agentDraft:
            state.selectedAgentId === restored.id
              ? cloneAgentDefinition(restored)
              : state.agentDraft,
          error: null,
        }));
        return true;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return false;
      }
    },

    setProjectAgent: async (agentId) => {
      const projectId = get().activeProject?.id;
      if (!projectId) return false;
      set({ error: null });
      try {
        const updated = await api.updateProject(projectId, { agentId });
        set((state) => ({
          activeProject: state.activeProject
            ? { ...state.activeProject, agentId: updated.agentId ?? agentId }
            : updated,
          projects: upsertProjectSummary(state.projects, updated),
          error: null,
        }));
        return true;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return false;
      }
    },

    resetProjectSession: async () => {
      const projectId = get().activeProject?.id;
      if (!projectId) return false;
      set({ error: null });
      try {
        await api.resetProjectSession(projectId);
        return true;
      } catch (err) {
        set({ error: toErrorMessage(err) });
        return false;
      }
    },
  };
}
