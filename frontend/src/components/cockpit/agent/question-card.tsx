/** Interactive clarifying question card rendered inside agent turns during /grill-me. */

import { memo, useState } from "react";
import { ArrowRight, Check, CheckSquare, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { cn } from "@/lib/utils";
import type { QuestionAnswer, QuestionItem } from "@/types/cockpit";

interface QuestionCardProps {
  entryId: string;
  questions: QuestionItem[];
  questionAnswers?: QuestionAnswer[];
  interactive: boolean;
  onSubmit: (
    answeredEntryId: string,
    answers: QuestionAnswer[],
    promptText: string,
  ) => void;
}

/** Format user selections into a concise readable prompt string sent to ACP. */
function formatAnswersPrompt(
  questions: QuestionItem[],
  answers: QuestionAnswer[],
): string {
  if (questions.length === 1 && answers.length === 1) {
    const only = answers[0];
    const parts = [
      ...only.selectedOptions,
      ...(only.customText ? [only.customText] : []),
    ];
    return parts.join(", ");
  }
  const byId = new Map(answers.map((ans) => [ans.questionId, ans]));
  return questions
    .map((q) => {
      const ans = byId.get(q.id);
      if (!ans) return "";
      const parts = [
        ...ans.selectedOptions,
        ...(ans.customText ? [ans.customText] : []),
      ];
      return `${q.question} -> ${parts.join(", ")}`;
    })
    .filter((line) => line.length > 0)
    .join("\n");
}

interface QuestionDraft {
  selected: string[];
  other: string;
}

/** Render interactive or read-only clarifying question cards for /grill-me turns. */
export const QuestionCard = memo(function QuestionCard({
  entryId,
  questions,
  questionAnswers,
  interactive,
  onSubmit,
}: QuestionCardProps) {
  const [drafts, setDrafts] = useState<Record<string, QuestionDraft>>({});
  const hasRecordedAnswers = (questionAnswers?.length ?? 0) > 0;
  const isSingleQuickPick =
    questions.length === 1 && !questions[0].isMultiSelect;
  const answersById = new Map(
    (questionAnswers ?? []).map((ans) => [ans.questionId, ans]),
  );

  const getDraft = (questionId: string): QuestionDraft =>
    drafts[questionId] ?? { selected: [], other: "" };

  const setQuestionDraft = (
    questionId: string,
    updater: (current: QuestionDraft) => QuestionDraft,
  ): void => {
    setDrafts((prev) => ({
      ...prev,
      [questionId]: updater(prev[questionId] ?? { selected: [], other: "" }),
    }));
  };

  const handleOptionClick = (q: QuestionItem, optionRaw: string): void => {
    if (!interactive || hasRecordedAnswers) return;
    if (isSingleQuickPick) {
      const answers: QuestionAnswer[] = [
        { questionId: q.id, selectedOptions: [optionRaw] },
      ];
      onSubmit(entryId, answers, optionRaw);
      return;
    }

    setQuestionDraft(q.id, (current) => {
      if (q.isMultiSelect) {
        const exists = current.selected.includes(optionRaw);
        return {
          ...current,
          selected: exists
            ? current.selected.filter((item) => item !== optionRaw)
            : [...current.selected, optionRaw],
        };
      }
      return { selected: [optionRaw], other: "" };
    });
  };

  const handleOtherSubmitSingle = (q: QuestionItem): void => {
    if (!interactive || hasRecordedAnswers) return;
    const text = getDraft(q.id).other.trim();
    if (!text) return;
    const answers: QuestionAnswer[] = [
      { questionId: q.id, selectedOptions: [], customText: text },
    ];
    onSubmit(entryId, answers, text);
  };

  const canSubmitMulti = questions.every((q) => {
    const draft = getDraft(q.id);
    return draft.selected.length > 0 || draft.other.trim().length > 0;
  });

  const handleMultiSubmit = (): void => {
    if (!interactive || hasRecordedAnswers || !canSubmitMulti) return;
    const answers: QuestionAnswer[] = questions.map((q) => {
      const draft = getDraft(q.id);
      const custom = draft.other.trim();
      return {
        questionId: q.id,
        selectedOptions: draft.selected,
        ...(custom.length > 0 ? { customText: custom } : {}),
      };
    });
    const promptText = formatAnswersPrompt(questions, answers);
    if (!promptText) return;
    onSubmit(entryId, answers, promptText);
  };

  return (
    <div className="w-full space-y-3">
      {questions.map((q, qIdx) => {
        const recorded = answersById.get(q.id);
        const draft = getDraft(q.id);
        const selectedSet = new Set(
          hasRecordedAnswers
            ? (recorded?.selectedOptions ?? [])
            : draft.selected,
        );
        const recordedCustom = recorded?.customText?.trim() ?? "";

        return (
          <div
            key={q.id}
            className="space-y-2"
          >
            <div className="text-xs font-medium text-foreground">
              {questions.length > 1 ? `${qIdx + 1}. ` : ""}
              {q.question}
            </div>

            <div className="space-y-1.5">
              {q.options.map((rawOption, optIdx) => {
                const isSelected = selectedSet.has(rawOption);

                return (
                  <button
                    key={rawOption}
                    type="button"
                    disabled={!interactive || hasRecordedAnswers}
                    onClick={() => handleOptionClick(q, rawOption)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors",
                      isSelected
                        ? "border-blue-500/60 bg-blue-500/12 text-foreground"
                        : "border-input bg-transparent text-foreground/90 dark:bg-input/30",
                      interactive && !hasRecordedAnswers
                        ? "cursor-pointer hover:bg-muted/50 dark:hover:bg-input/50"
                        : "cursor-default",
                      !interactive && !hasRecordedAnswers && "opacity-60",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {q.isMultiSelect ? (
                        isSelected ? (
                          <CheckSquare className="size-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                        ) : (
                          <Square className="size-3.5 shrink-0 text-muted-foreground" />
                        )
                      ) : (
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                          {optIdx + 1}.
                        </span>
                      )}
                      <span className="wrap-break-word">{rawOption}</span>
                    </div>

                    {isSelected && !q.isMultiSelect && (
                      <Check className="size-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                    )}
                  </button>
                );
              })}

              {hasRecordedAnswers && recordedCustom.length > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-500/60 bg-blue-500/12 px-2.5 py-2 text-xs text-foreground">
                  <span className="wrap-break-word">{recordedCustom}</span>
                  <Check className="size-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                </div>
              )}

              {interactive && !hasRecordedAnswers && (
                <InputGroup className="h-9 rounded-lg border-input bg-transparent focus-within:border-input! focus-within:ring-0! has-disabled:bg-transparent! has-disabled:opacity-100! dark:bg-input/30 dark:has-disabled:bg-input/30!">
                  <InputGroupAddon
                    align="inline-start"
                    className="pr-0 pl-2.5"
                  >
                    <span className="shrink-0 font-mono text-[11px] font-normal text-muted-foreground tabular-nums">
                      {q.options.length + 1}.
                    </span>
                  </InputGroupAddon>
                  <InputGroupInput
                    value={draft.other}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      setQuestionDraft(q.id, (current) => ({
                        selected:
                          !q.isMultiSelect && nextValue.trim().length > 0
                            ? []
                            : current.selected,
                        other: nextValue,
                      }));
                    }}
                    onKeyDown={(event) => {
                      if (
                        isSingleQuickPick &&
                        event.key === "Enter" &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        handleOtherSubmitSingle(q);
                      }
                    }}
                    placeholder="Write in..."
                    aria-label="Write in custom answer"
                    className="h-full pl-2 text-xs md:text-xs placeholder:text-muted-foreground"
                  />
                  {isSingleQuickPick && (
                    <InputGroupAddon
                      align="inline-end"
                      className="pr-2"
                    >
                      <InputGroupButton
                        type="button"
                        variant="default"
                        size="icon-xs"
                        disabled={draft.other.trim().length === 0}
                        onClick={() => handleOtherSubmitSingle(q)}
                        aria-label="Submit custom answer"
                        className="size-6 rounded-md"
                      >
                        <ArrowRight className="size-3.5" />
                      </InputGroupButton>
                    </InputGroupAddon>
                  )}
                </InputGroup>
              )}
            </div>
          </div>
        );
      })}

      {interactive && !hasRecordedAnswers && !isSingleQuickPick && (
        <div className="flex justify-end pt-1">
          <Button
            type="button"
            size="xs"
            disabled={!canSubmitMulti}
            onClick={handleMultiSubmit}
            className="h-6.5 cursor-pointer rounded-md bg-blue-600 px-2.5 text-xs font-medium text-white hover:bg-blue-500 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            Submit
          </Button>
        </div>
      )}
    </div>
  );
});
