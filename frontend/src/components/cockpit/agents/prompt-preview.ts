import type { AgentDefinition, AgentModeKey } from "@/types/agents";

const MODE_HEADERS: Record<AgentModeKey, string> = {
  execute: "STRICT RULES:",
  plan: "ACTIVE MODE — STRICT PLAN MODE (READ-ONLY):",
  grill: "ACTIVE MODE — STRICT PLAN/GRILL MODE (READ-ONLY):",
  reconcile: "ACTIVE MODE — INTERACTIVE MODIFICATION & RECONCILIATION:",
};

export function cloneAgentDefinition(agent: AgentDefinition): AgentDefinition {
  return {
    ...agent,
    modes: { ...agent.modes },
    skills: agent.skills.map((skill) => ({ ...skill })),
  };
}

export function isAgentDraftDirty(
  saved: AgentDefinition | null,
  draft: AgentDefinition | null,
): boolean {
  if (!saved || !draft) return false;
  if (saved.id !== draft.id) return true;
  if (saved.name !== draft.name) return true;
  if (saved.description !== draft.description) return true;
  if (saved.systemPrompt !== draft.systemPrompt) return true;
  if (
    saved.modes.execute !== draft.modes.execute ||
    saved.modes.plan !== draft.modes.plan ||
    saved.modes.grill !== draft.modes.grill ||
    saved.modes.reconcile !== draft.modes.reconcile
  ) {
    return true;
  }
  if (saved.skills.length !== draft.skills.length) return true;
  for (let idx = 0; idx < saved.skills.length; idx += 1) {
    const a = saved.skills[idx];
    const b = draft.skills[idx];
    if (
      a.id !== b.id ||
      a.name !== b.name ||
      a.description !== b.description ||
      a.enabled !== b.enabled ||
      a.content !== b.content
    ) {
      return true;
    }
  }
  return false;
}

export function makeUniqueSkillId(name: string, existingIds: string[]): string {
  const taken = new Set(existingIds);
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "skill";
  if (!taken.has(slug)) return slug;
  let index = 2;
  while (taken.has(`${slug}-${index}`)) {
    index += 1;
  }
  return `${slug}-${index}`;
}

export function compileAgentPromptPreview(
  agent: AgentDefinition,
  mode: AgentModeKey,
): string {
  const lines: string[] = [];
  const systemPrompt = agent.systemPrompt.trim();
  if (systemPrompt) {
    lines.push(systemPrompt);
  }
  lines.push("Active Diagram View: Components Diagram (Ownership hierarchy view)");

  const enabledSkills = agent.skills.filter(
    (skill) => skill.enabled && skill.content.trim().length > 0,
  );
  if (enabledSkills.length > 0) {
    lines.push("");
    lines.push("Enabled Skills:");
    for (const skill of enabledSkills) {
      lines.push(`## ${skill.name}`);
      lines.push(skill.content.trim());
    }
  }

  lines.push(MODE_HEADERS[mode]);
  const modeBody = agent.modes[mode].trim();
  if (modeBody) {
    lines.push(modeBody);
  }

  return lines.join("\n");
}
