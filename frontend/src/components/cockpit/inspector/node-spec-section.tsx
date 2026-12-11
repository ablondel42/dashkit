/** Editable or read-only node Name, Description, Tags, and Save controls section. */

import type { KeyboardEvent } from "react";
import { Check, Loader2, RotateCcw, Save, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

interface NodeSpecSectionProps {
  nodeId: string;
  isProposed: boolean;
  nameValue: string;
  trimmedName: string;
  descriptionValue: string;
  tagsValue: string[];
  tagInput: string;
  isDirty: boolean;
  isSaving: boolean;
  justSaved: boolean;
  canSave: boolean;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onTagInputChange: (value: string) => void;
  onTagKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onCommitTagInput: () => void;
  onRemoveTag: (tag: string) => void;
  onFormKeyDown: (
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => void;
  onSave: () => Promise<void>;
  onRevert: () => void;
}

/** Render node metadata fields in editable (committed) or read-only (proposed) mode. */
export function NodeSpecSection({
  nodeId,
  isProposed,
  nameValue,
  trimmedName,
  descriptionValue,
  tagsValue,
  tagInput,
  isDirty,
  isSaving,
  justSaved,
  canSave,
  onNameChange,
  onDescriptionChange,
  onTagInputChange,
  onTagKeyDown,
  onCommitTagInput,
  onRemoveTag,
  onFormKeyDown,
  onSave,
  onRevert,
}: NodeSpecSectionProps) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Architecture Spec
        </h3>
        {!isProposed && isDirty ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
            <span className="size-1.5 rounded-full bg-amber-500" />
            Unsaved
          </span>
        ) : !isProposed && justSaved ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            <Check className="size-3" />
            Saved
          </span>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor={`node-name-${nodeId}`}
          className="text-xs font-medium text-foreground"
        >
          Name
        </label>
        <Input
          id={`node-name-${nodeId}`}
          value={nameValue}
          readOnly={isProposed}
          onChange={
            isProposed ? undefined : (event) => onNameChange(event.target.value)
          }
          onKeyDown={isProposed ? undefined : onFormKeyDown}
          placeholder="Component or system name"
          aria-invalid={trimmedName.length === 0}
        />
        {!isProposed && trimmedName.length === 0 && (
          <p className="text-[11px] text-destructive">
            Node name cannot be empty.
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor={`node-description-${nodeId}`}
          className="text-xs font-medium text-foreground"
        >
          Description / Architecture Spec
        </label>
        <Textarea
          id={`node-description-${nodeId}`}
          value={descriptionValue}
          readOnly={isProposed}
          onChange={
            isProposed
              ? undefined
              : (event) => onDescriptionChange(event.target.value)
          }
          onKeyDown={isProposed ? undefined : onFormKeyDown}
          placeholder="Describe responsibilities, interfaces, data flow, and constraints…"
          className="min-h-20 resize-y text-xs leading-relaxed"
        />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor={`node-tags-${nodeId}`}
          className="text-xs font-medium text-foreground"
        >
          Tags
        </label>
        {tagsValue.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {tagsValue.map((tag) => (
              <Badge
                key={tag}
                variant="secondary"
                className={cn("gap-1 text-[11px]", !isProposed && "pr-1")}
              >
                <span>{tag}</span>
                {!isProposed && (
                  <button
                    type="button"
                    onClick={() => onRemoveTag(tag)}
                    className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                    aria-label={`Remove tag ${tag}`}
                  >
                    <X className="size-2.5" />
                  </button>
                )}
              </Badge>
            ))}
          </div>
        ) : isProposed ? (
          <p className="text-[11px] italic text-muted-foreground">No tags</p>
        ) : null}
        {!isProposed && (
          <div className="flex items-center gap-1.5">
            <Input
              id={`node-tags-${nodeId}`}
              value={tagInput}
              onChange={(event) => onTagInputChange(event.target.value)}
              onKeyDown={onTagKeyDown}
              placeholder="Add tags (comma or Enter)…"
              className="text-xs"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onCommitTagInput}
              disabled={tagInput.trim().length === 0}
            >
              Add
            </Button>
          </div>
        )}
      </div>

      {isProposed ? (
        <p className="text-[11px] leading-snug text-muted-foreground">
          Proposed node. Prompt the agent in the right panel to refine it before
          accepting, or click Accept to commit it and edit specs manually.
        </p>
      ) : (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[11px] text-muted-foreground">
            ⌘/Ctrl+Enter to save
          </span>
          <div className="flex items-center gap-1.5">
            {isDirty && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onRevert}
                disabled={isSaving}
              >
                <RotateCcw className="size-3.5" />
                Revert
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              onClick={() => void onSave()}
              disabled={!canSave}
            >
              {isSaving ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Save className="size-3.5" />
              )}
              Save Changes
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
