export type AgentModeKey = "execute" | "plan" | "grill" | "reconcile";

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  content: string;
}

export interface AgentModes {
  execute: string;
  plan: string;
  grill: string;
  reconcile: string;
}

export interface AgentDefinition {
  id: string;
  name: string;
  description: string;
  isBuiltIn: boolean;
  systemPrompt: string;
  modes: AgentModes;
  skills: AgentSkill[];
  createdAt: string;
  updatedAt: string;
}

export type AgentEditorSection =
  | "system"
  | "skill"
  | "mode-execute"
  | "mode-plan"
  | "mode-grill"
  | "mode-reconcile";

export interface CreateAgentInput {
  name: string;
  description?: string;
  systemPrompt?: string;
  modes?: Partial<AgentModes>;
  skills?: AgentSkill[];
}

export interface UpdateAgentInput {
  name: string;
  description: string;
  systemPrompt: string;
  modes: AgentModes;
  skills: AgentSkill[];
}

export interface DeleteAgentResponse {
  deleted: boolean;
  id: string;
}

export interface ResetSessionResponse {
  reset: boolean;
  projectId: string;
}
