import { useMemo, useState } from "react";
import type { ChangeEvent } from "react";
import { Trash2, X } from "lucide-react";
import {
  compileAgentPromptPreview,
  isAgentDraftDirty,
} from "@/lib/agents";
import { HoverScrollArea } from "@/components/layout/hover-scroll-area";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { useWorkspaceStore } from "@/store/use-workspace-store";
import type { AgentEditorSection } from "@/types/agents";
import type { ChatMode } from "@/types/chat";

const MODE_LABELS: Record<ChatMode, string> = {
  execute: "Execute",
  plan: "Plan",
  grill: "Grill",
  reconcile: "Reconcile",
};

const MODE_DESCRIPTIONS: Record<ChatMode, string> = {
  execute:
    "Applied during direct execution turns (initial architecture or after clicking Proceed).",
  plan: "Applied in read-only /plan mode before staging any components or edges.",
  grill:
    "Applied in interactive /grill-me interviews using ask_question before drafting a plan.",
  reconcile:
    "Applied when modifying an existing committed graph with live staged diffs.",
};

function sectionToModeKey(section: AgentEditorSection): ChatMode | null {
  if (section === "mode-execute") return "execute";
  if (section === "mode-plan") return "plan";
  if (section === "mode-grill") return "grill";
  if (section === "mode-reconcile") return "reconcile";
  return null;
}

export function AgentEditor() {
  const agents = useWorkspaceStore((state) => state.agents);
  const selectedAgentId = useWorkspaceStore((state) => state.selectedAgentId);
  const selectedAgentSection = useWorkspaceStore(
    (state) => state.selectedAgentSection,
  );
  const selectedSkillId = useWorkspaceStore((state) => state.selectedSkillId);
  const agentDraft = useWorkspaceStore((state) => state.agentDraft);
  const agentSaving = useWorkspaceStore((state) => state.agentSaving);
  const updateAgentDraft = useWorkspaceStore((state) => state.updateAgentDraft);
  const saveAgentDraft = useWorkspaceStore((state) => state.saveAgentDraft);
  const discardAgentDraft = useWorkspaceStore((state) => state.discardAgentDraft);
  const selectAgentSection = useWorkspaceStore(
    (state) => state.selectAgentSection,
  );
  const setAgentEditorOpen = useWorkspaceStore(
    (state) => state.setAgentEditorOpen,
  );

  const [viewMode, setViewMode] = useState<"edit" | "preview">("edit");
  const [previewMode, setPreviewMode] = useState<ChatMode>("execute");

  const savedAgent = useMemo(
    () => agents.find((item) => item.id === selectedAgentId) ?? null,
    [agents, selectedAgentId],
  );

  const isDirty = useMemo(
    () => isAgentDraftDirty(savedAgent, agentDraft),
    [agentDraft, savedAgent],
  );

  const activeSkill = useMemo(() => {
    if (!agentDraft || selectedAgentSection !== "skill" || !selectedSkillId) {
      return null;
    }
    return (
      agentDraft.skills.find((skill) => skill.id === selectedSkillId) ?? null
    );
  }, [agentDraft, selectedAgentSection, selectedSkillId]);

  const activeModeKey = sectionToModeKey(selectedAgentSection);

  const compiledPreview = useMemo(() => {
    if (!agentDraft) return "";
    return compileAgentPromptPreview(agentDraft, previewMode);
  }, [agentDraft, previewMode]);

  if (!agentDraft) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas text-xs text-muted-foreground">
        Select an agent from the sidebar to edit its prompts and skills.
      </div>
    );
  }

  const sectionLabel =
    selectedAgentSection === "system"
      ? "System Prompt"
      : selectedAgentSection === "skill"
        ? (activeSkill?.name ?? "Skill")
        : activeModeKey
          ? `Mode · ${MODE_LABELS[activeModeKey]}`
          : "Prompt";

  const handleCloseEditor = (): void => {
    setAgentEditorOpen(false);
  };

  const handleSave = (): void => {
    void saveAgentDraft();
  };

  const handleDiscard = (): void => {
    discardAgentDraft();
  };

  const handleAgentNameChange = (
    event: ChangeEvent<HTMLInputElement>,
  ): void => {
    const value = event.target.value;
    updateAgentDraft((draft) => ({ ...draft, name: value }));
  };

  const handleAgentDescriptionChange = (
    event: ChangeEvent<HTMLInputElement>,
  ): void => {
    const value = event.target.value;
    updateAgentDraft((draft) => ({ ...draft, description: value }));
  };

  const handleSystemPromptChange = (
    event: ChangeEvent<HTMLTextAreaElement>,
  ): void => {
    const value = event.target.value;
    updateAgentDraft((draft) => ({ ...draft, systemPrompt: value }));
  };

  const handleSkillNameChange = (
    event: ChangeEvent<HTMLInputElement>,
  ): void => {
    if (!activeSkill) return;
    const value = event.target.value;
    updateAgentDraft((draft) => ({
      ...draft,
      skills: draft.skills.map((skill) =>
        skill.id === activeSkill.id ? { ...skill, name: value } : skill,
      ),
    }));
  };

  const handleSkillDescriptionChange = (
    event: ChangeEvent<HTMLInputElement>,
  ): void => {
    if (!activeSkill) return;
    const value = event.target.value;
    updateAgentDraft((draft) => ({
      ...draft,
      skills: draft.skills.map((skill) =>
        skill.id === activeSkill.id ? { ...skill, description: value } : skill,
      ),
    }));
  };

  const handleSkillEnabledChange = (checked: boolean): void => {
    if (!activeSkill) return;
    updateAgentDraft((draft) => ({
      ...draft,
      skills: draft.skills.map((skill) =>
        skill.id === activeSkill.id ? { ...skill, enabled: checked } : skill,
      ),
    }));
  };

  const handleSkillContentChange = (
    event: ChangeEvent<HTMLTextAreaElement>,
  ): void => {
    if (!activeSkill) return;
    const value = event.target.value;
    updateAgentDraft((draft) => ({
      ...draft,
      skills: draft.skills.map((skill) =>
        skill.id === activeSkill.id ? { ...skill, content: value } : skill,
      ),
    }));
  };

  const handleDeleteSkill = (): void => {
    if (!activeSkill) return;
    updateAgentDraft((draft) => ({
      ...draft,
      skills: draft.skills.filter((skill) => skill.id !== activeSkill.id),
    }));
    selectAgentSection("system");
  };

  const handleModeContentChange = (
    event: ChangeEvent<HTMLTextAreaElement>,
  ): void => {
    if (!activeModeKey) return;
    const value = event.target.value;
    updateAgentDraft((draft) => ({
      ...draft,
      modes: {
        ...draft.modes,
        [activeModeKey]: value,
      },
    }));
  };

  const handleOpenPreview = (): void => {
    if (activeModeKey) {
      setPreviewMode(activeModeKey);
    }
    setViewMode("preview");
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-canvas text-foreground">
      <div className="flex min-h-12.25 shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-4 py-2">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <span className="truncate font-semibold text-foreground">
            {agentDraft.name || "Untitled Agent"}
          </span>
          <span className="text-muted-foreground">/</span>
          <span className="truncate text-muted-foreground">{sectionLabel}</span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setViewMode("edit")}
              className={cn(
                "h-7 cursor-pointer rounded-md px-2 text-xs transition-colors",
                viewMode === "edit"
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted/40 hover:text-foreground",
              )}
            >
              Edit
            </button>
            <button
              type="button"
              onClick={handleOpenPreview}
              className={cn(
                "h-7 cursor-pointer rounded-md px-2 text-xs transition-colors",
                viewMode === "preview"
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted/40 hover:text-foreground",
              )}
            >
              Preview
            </button>
          </div>

          <div className="h-4 w-px bg-border" />

          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!isDirty || agentSaving}
            onClick={handleDiscard}
          >
            Discard
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={
              !isDirty || agentSaving || agentDraft.name.trim().length === 0
            }
            onClick={handleSave}
          >
            {agentSaving ? "Saving…" : "Save"}
          </Button>

          <button
            type="button"
            onClick={handleCloseEditor}
            aria-label="Back to canvas"
            title="Back to canvas"
            className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X
              className="size-4"
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {viewMode === "preview" ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 items-center gap-1 border-b border-border px-6 py-2">
            {(Object.keys(MODE_LABELS) as ChatMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setPreviewMode(mode)}
                className={cn(
                  "h-7 cursor-pointer rounded-md px-2.5 text-xs transition-colors",
                  previewMode === mode
                    ? "bg-accent font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/40 hover:text-foreground",
                )}
              >
                {MODE_LABELS[mode]}
              </button>
            ))}
          </div>
          <HoverScrollArea className="min-h-0 flex-1 overflow-hidden">
            <pre className="px-6 py-4 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-break-word text-foreground/90">
              {compiledPreview}
            </pre>
          </HoverScrollArea>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {selectedAgentSection === "system" && (
            <>
              <div className="grid shrink-0 gap-3 border-b border-border px-6 py-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="block text-[11px] font-medium text-muted-foreground">
                    Name
                  </span>
                  <Input
                    value={agentDraft.name}
                    onChange={handleAgentNameChange}
                    placeholder="Agent name"
                    className="h-8 text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] font-medium text-muted-foreground">
                    Description
                  </span>
                  <Input
                    value={agentDraft.description}
                    onChange={handleAgentDescriptionChange}
                    placeholder="Short description"
                    className="h-8 text-xs"
                  />
                </label>
              </div>
              <div className="min-h-0 flex-1 px-6 py-4">
                <textarea
                  value={agentDraft.systemPrompt}
                  onChange={handleSystemPromptChange}
                  placeholder="Write system prompt instructions in Markdown…"
                  aria-label="System prompt Markdown"
                  className="h-full w-full resize-none overflow-y-auto bg-transparent font-mono text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground"
                />
              </div>
            </>
          )}

          {selectedAgentSection === "skill" && activeSkill && (
            <>
              <div className="shrink-0 space-y-3 border-b border-border px-6 py-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="block text-[11px] font-medium text-muted-foreground">
                      Skill name
                    </span>
                    <Input
                      value={activeSkill.name}
                      onChange={handleSkillNameChange}
                      placeholder="Skill name"
                      className="h-8 text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11px] font-medium text-muted-foreground">
                      Description
                    </span>
                    <Input
                      value={activeSkill.description}
                      onChange={handleSkillDescriptionChange}
                      placeholder="When or why this skill applies"
                      className="h-8 text-xs"
                    />
                  </label>
                </div>
                <div className="flex items-center justify-between">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                    <Switch
                      size="sm"
                      checked={activeSkill.enabled}
                      onCheckedChange={(checked) =>
                        handleSkillEnabledChange(Boolean(checked))
                      }
                    />
                    <span>Enabled in prompts</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleDeleteSkill}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                  >
                    <Trash2
                      className="size-3.5"
                      aria-hidden="true"
                    />
                    <span>Delete skill</span>
                  </button>
                </div>
              </div>
              <div className="min-h-0 flex-1 px-6 py-4">
                <textarea
                  value={activeSkill.content}
                  onChange={handleSkillContentChange}
                  placeholder="Write skill instructions in Markdown…"
                  aria-label="Skill Markdown"
                  className="h-full w-full resize-none overflow-y-auto bg-transparent font-mono text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground"
                />
              </div>
            </>
          )}

          {activeModeKey && (
            <>
              <div className="shrink-0 border-b border-border px-6 py-2.5 text-xs text-muted-foreground">
                {MODE_DESCRIPTIONS[activeModeKey]}
              </div>
              <div className="min-h-0 flex-1 px-6 py-4">
                <textarea
                  value={agentDraft.modes[activeModeKey]}
                  onChange={handleModeContentChange}
                  placeholder={`Write ${MODE_LABELS[activeModeKey]} mode instructions in Markdown…`}
                  aria-label={`${MODE_LABELS[activeModeKey]} mode Markdown`}
                  className="h-full w-full resize-none overflow-y-auto bg-transparent font-mono text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground"
                />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
