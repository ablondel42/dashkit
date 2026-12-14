import { useMemo, useState } from "react";
import type { MouseEvent } from "react";
import { ChevronRight, MoreHorizontal, Plus } from "lucide-react";
import {
  isAgentDraftDirty,
  makeUniqueSkillId,
} from "@/components/agents-panel/prompt-preview";
import { HoverScrollArea } from "@/components/layout/hover-scroll-area";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { AgentDefinition, AgentEditorSection } from "@/types/agents";

const MODE_ITEMS: ReadonlyArray<{
  section: Extract<
    AgentEditorSection,
    "mode-execute" | "mode-plan" | "mode-grill" | "mode-reconcile"
  >;
  label: string;
}> = [
  { section: "mode-execute", label: "Execute" },
  { section: "mode-plan", label: "Plan" },
  { section: "mode-grill", label: "Grill" },
  { section: "mode-reconcile", label: "Reconcile" },
];

type PendingGuardAction =
  | { type: "select"; agentId: string }
  | { type: "create" }
  | { type: "duplicate"; agentId: string };

function nextNewAgentName(agents: AgentDefinition[]): string {
  const names = new Set(agents.map((item) => item.name.toLowerCase()));
  if (!names.has("new agent")) return "New Agent";
  let index = 2;
  while (names.has(`new agent ${index}`)) {
    index += 1;
  }
  return `New Agent ${index}`;
}

export function AgentsPanel() {
  const agents = useCockpitStore((state) => state.agents);
  const agentsLoading = useCockpitStore((state) => state.agentsLoading);
  const selectedAgentId = useCockpitStore((state) => state.selectedAgentId);
  const selectedAgentSection = useCockpitStore(
    (state) => state.selectedAgentSection,
  );
  const selectedSkillId = useCockpitStore((state) => state.selectedSkillId);
  const agentDraft = useCockpitStore((state) => state.agentDraft);
  const activeProjectAgentId = useCockpitStore(
    (state) => state.activeProject?.agentId ?? "software-architect",
  );
  const selectAgent = useCockpitStore((state) => state.selectAgent);
  const selectAgentSection = useCockpitStore(
    (state) => state.selectAgentSection,
  );
  const updateAgentDraft = useCockpitStore((state) => state.updateAgentDraft);
  const createAgent = useCockpitStore((state) => state.createAgent);
  const duplicateAgent = useCockpitStore((state) => state.duplicateAgent);
  const deleteAgent = useCockpitStore((state) => state.deleteAgent);
  const resetAgent = useCockpitStore((state) => state.resetAgent);

  const [pendingGuard, setPendingGuard] = useState<PendingGuardAction | null>(
    null,
  );

  const savedSelectedAgent = useMemo(
    () => agents.find((item) => item.id === selectedAgentId) ?? null,
    [agents, selectedAgentId],
  );

  const isDirty = useMemo(
    () => isAgentDraftDirty(savedSelectedAgent, agentDraft),
    [agentDraft, savedSelectedAgent],
  );

  const executeGuardedAction = (action: PendingGuardAction): void => {
    if (action.type === "select") {
      selectAgent(action.agentId);
      return;
    }
    if (action.type === "create") {
      void createAgent({ name: nextNewAgentName(agents) });
      return;
    }
    void duplicateAgent(action.agentId);
  };

  const runWithUnsavedGuard = (action: PendingGuardAction): void => {
    if (isDirty) {
      setPendingGuard(action);
      return;
    }
    executeGuardedAction(action);
  };

  const handleCreateAgentClick = (): void => {
    runWithUnsavedGuard({ type: "create" });
  };

  const handleSelectAgentClick = (agentId: string): void => {
    if (agentId === selectedAgentId) {
      selectAgentSection("system");
      return;
    }
    runWithUnsavedGuard({ type: "select", agentId });
  };

  const handleConfirmDiscardAndContinue = (): void => {
    if (!pendingGuard) return;
    const action = pendingGuard;
    setPendingGuard(null);
    executeGuardedAction(action);
  };

  const handleCancelGuard = (): void => {
    setPendingGuard(null);
  };

  const handleAddSkill = (): void => {
    if (!agentDraft) return;
    const existingIds = agentDraft.skills.map((skill) => skill.id);
    const existingNames = new Set(
      agentDraft.skills.map((skill) => skill.name.toLowerCase()),
    );
    let skillName = "New Skill";
    let idx = 2;
    while (existingNames.has(skillName.toLowerCase())) {
      skillName = `New Skill ${idx}`;
      idx += 1;
    }
    const skillId = makeUniqueSkillId(skillName, existingIds);
    updateAgentDraft((draft) => ({
      ...draft,
      skills: [
        ...draft.skills,
        {
          id: skillId,
          name: skillName,
          description: "",
          enabled: true,
          content: "",
        },
      ],
    }));
    selectAgentSection("skill", skillId);
  };

  const handleToggleSkillEnabled = (
    skillId: string,
    enabled: boolean,
  ): void => {
    updateAgentDraft((draft) => ({
      ...draft,
      skills: draft.skills.map((skill) =>
        skill.id === skillId ? { ...skill, enabled } : skill,
      ),
    }));
  };

  const handleStopSwitchPropagation = (
    event: MouseEvent<HTMLElement>,
  ): void => {
    event.stopPropagation();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex min-h-12.25 shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2">
        <h2 className="text-sm font-semibold text-foreground">Agents</h2>
        <button
          type="button"
          onClick={handleCreateAgentClick}
          aria-label="New agent"
          title="New agent"
          className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <Plus
            className="size-4"
            aria-hidden="true"
          />
        </button>
      </div>

      <HoverScrollArea className="min-h-0 flex-1 overflow-hidden">
        <div className="space-y-1 p-3">
          {agentsLoading && agents.length === 0 && (
            <p className="px-2 py-3 text-xs text-muted-foreground">
              Loading agents…
            </p>
          )}

          {agents.map((agent) => {
            const isSelected = agent.id === selectedAgentId;
            const isProjectActive = agent.id === activeProjectAgentId;
            const displaySkills =
              isSelected && agentDraft ? agentDraft.skills : agent.skills;
            const displayName =
              isSelected && agentDraft ? agentDraft.name : agent.name;

            return (
              <div
                key={agent.id}
                className="space-y-0.5"
              >
                <div
                  className={cn(
                    "group flex items-center gap-1 rounded-md px-1 py-1 transition-colors",
                    isSelected ? "bg-accent/70" : "hover:bg-muted/40",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectAgentClick(agent.id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                  >
                    <ChevronRight
                      className={cn(
                        "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
                        isSelected && "rotate-90",
                      )}
                      aria-hidden="true"
                    />
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate text-xs leading-snug",
                        isSelected
                          ? "font-semibold text-foreground"
                          : "font-medium text-foreground/90",
                      )}
                    >
                      {displayName}
                    </span>
                    {isProjectActive && (
                      <span
                        title="Active in current project"
                        className="size-1.5 shrink-0 rounded-full bg-foreground/60"
                        aria-hidden="true"
                      />
                    )}
                  </button>

                  <DropdownMenu>
                    <DropdownMenuTrigger
                      type="button"
                      aria-label={`Actions for ${agent.name}`}
                      className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100 data-popup-open:opacity-100"
                    >
                      <MoreHorizontal
                        className="size-3.5"
                        aria-hidden="true"
                      />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      side="bottom"
                      sideOffset={4}
                    >
                      <DropdownMenuItem
                        onClick={() =>
                          runWithUnsavedGuard({
                            type: "duplicate",
                            agentId: agent.id,
                          })
                        }
                      >
                        Duplicate
                      </DropdownMenuItem>
                      {agent.isBuiltIn ? (
                        <DropdownMenuItem
                          onClick={() => void resetAgent(agent.id)}
                        >
                          Reset to default
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => void deleteAgent(agent.id)}
                        >
                          Delete
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                {isSelected && (
                  <div className="pl-2.5">
                    <div className="space-y-2 border-l border-border/70 py-1 pl-2.5">
                      <button
                        type="button"
                        onClick={() => selectAgentSection("system")}
                        className={cn(
                          "flex w-full cursor-pointer items-center rounded-md px-2 py-1 text-left text-xs transition-colors",
                          selectedAgentSection === "system"
                            ? "bg-accent font-medium text-foreground"
                            : "text-foreground/85 hover:bg-muted/40",
                        )}
                      >
                        System Prompt
                      </button>

                      <div className="space-y-0.5">
                        <div className="flex items-center justify-between px-2 py-0.5">
                          <span className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                            Skills
                          </span>
                          <button
                            type="button"
                            onClick={handleAddSkill}
                            aria-label="Add skill"
                            title="Add skill"
                            className="flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            <Plus
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          </button>
                        </div>

                        {displaySkills.length === 0 ? (
                          <p className="px-2 py-1 text-xs text-muted-foreground">
                            No skills
                          </p>
                        ) : (
                          displaySkills.map((skill) => {
                            const isSkillActive =
                              selectedAgentSection === "skill" &&
                              selectedSkillId === skill.id;
                            return (
                              <div
                                key={skill.id}
                                className={cn(
                                  "flex items-center justify-between gap-2 rounded-md px-2 py-1 transition-colors",
                                  isSkillActive
                                    ? "bg-accent text-foreground"
                                    : "hover:bg-muted/40",
                                )}
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    selectAgentSection("skill", skill.id)
                                  }
                                  className={cn(
                                    "min-w-0 flex-1 cursor-pointer truncate text-left text-xs",
                                    isSkillActive
                                      ? "font-medium text-foreground"
                                      : skill.enabled
                                        ? "text-foreground/85"
                                        : "text-muted-foreground",
                                  )}
                                >
                                  {skill.name}
                                </button>
                                <div onClick={handleStopSwitchPropagation}>
                                  <Switch
                                    size="sm"
                                    checked={skill.enabled}
                                    aria-label={`Toggle ${skill.name}`}
                                    onCheckedChange={(checked) =>
                                      handleToggleSkillEnabled(
                                        skill.id,
                                        Boolean(checked),
                                      )
                                    }
                                  />
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>

                      <div className="space-y-0.5">
                        <div className="px-2 py-0.5">
                          <span className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                            Modes
                          </span>
                        </div>
                        {MODE_ITEMS.map((item) => {
                          const isModeActive =
                            selectedAgentSection === item.section;
                          return (
                            <button
                              key={item.section}
                              type="button"
                              onClick={() => selectAgentSection(item.section)}
                              className={cn(
                                "flex w-full cursor-pointer items-center rounded-md px-2 py-1 text-left text-xs transition-colors",
                                isModeActive
                                  ? "bg-accent font-medium text-foreground"
                                  : "text-foreground/85 hover:bg-muted/40",
                              )}
                            >
                              {item.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </HoverScrollArea>

      <Dialog
        open={pendingGuard !== null}
        onOpenChange={(open) => {
          if (!open) handleCancelGuard();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unsaved changes</DialogTitle>
            <DialogDescription>
              You have unsaved edits on {agentDraft?.name ?? "this agent"}.
              Discard them and continue?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleCancelGuard}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={handleConfirmDiscardAndContinue}
            >
              Discard changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
