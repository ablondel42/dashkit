import { FileText, MessagesSquare } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type SlashCommandId = "plan" | "grill-me";

export interface SlashCommandItem {
  id: SlashCommandId;
  command: string;
  description: string;
  icon: LucideIcon;
}

export const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    id: "plan",
    command: "/plan",
    description: "Draft or refine an architecture plan before staging nodes",
    icon: FileText,
  },
  {
    id: "grill-me",
    command: "/grill-me",
    description: "Answer clarifying questions first to align on components",
    icon: MessagesSquare,
  },
];

export interface SlashTriggerMatch {
  start: number;
  end: number;
  query: string;
  existingIds: Set<SlashCommandId>;
}

const LEADING_SLASH_TRIGGER_RE = /^\s*((?:\/(?:plan|grill-me)\s+)*)(\/[a-z-]*)$/i;
const LEADING_COMPLETED_PREFIX_RE = /^\s*((?:\/(?:plan|grill-me)\s+)+)/i;
const LEADING_ALL_PREFIX_RE = /^\s*((?:\/(?:plan|grill-me)(?=\s|$)\s*)+)/i;
const COMMAND_TOKEN_RE = /\/(plan|grill-me)/gi;

export function getSlashCommandById(id: SlashCommandId): SlashCommandItem {
  return SLASH_COMMANDS.find((item) => item.id === id) ?? SLASH_COMMANDS[0];
}

export function mergeSlashCommandIds(
  current: readonly SlashCommandId[],
  incoming: readonly SlashCommandId[],
): SlashCommandId[] {
  if (incoming.length === 0) return [...current];
  const seen = new Set(current);
  const next = [...current];
  for (const id of incoming) {
    if (!seen.has(id)) {
      seen.add(id);
      next.push(id);
    }
  }
  return next;
}

export function detectSlashTrigger(
  text: string,
  caret: number,
  selectedIds: readonly SlashCommandId[] = [],
): SlashTriggerMatch | null {
  if (caret < 0 || caret > text.length) return null;
  if (caret < text.length && !/\s/.test(text[caret])) return null;

  const beforeCaret = text.slice(0, caret);
  const match = LEADING_SLASH_TRIGGER_RE.exec(beforeCaret);
  if (!match) return null;

  const existingIds = new Set<SlashCommandId>(selectedIds);
  const prefix = match[1];
  for (const tokenMatch of prefix.matchAll(COMMAND_TOKEN_RE)) {
    existingIds.add(tokenMatch[1].toLowerCase() as SlashCommandId);
  }

  const token = match[2];
  return {
    start: caret - token.length,
    end: caret,
    query: token.slice(1).toLowerCase(),
    existingIds,
  };
}

export function getMatchingSlashCommands(
  trigger: SlashTriggerMatch | null,
): SlashCommandItem[] {
  if (!trigger) return [];
  return SLASH_COMMANDS.filter(
    (item) =>
      !trigger.existingIds.has(item.id) &&
      item.id.startsWith(trigger.query),
  );
}

export function consumeSlashTrigger(
  text: string,
  trigger: SlashTriggerMatch,
): { nextText: string; nextCaret: number } {
  const before = text.slice(0, trigger.start);
  const after = text.slice(trigger.end);
  if (before.trim().length === 0) {
    return { nextText: after.replace(/^[ \t]+/, ""), nextCaret: 0 };
  }
  const normalizedAfter = /\s$/.test(before) ? after.replace(/^ /, "") : after;
  return {
    nextText: `${before}${normalizedAfter}`,
    nextCaret: before.length,
  };
}

export function extractLeadingSlashCommands(
  text: string,
  includeExactMatch = false,
): { extracted: SlashCommandId[]; remainingText: string } {
  const regex = includeExactMatch
    ? LEADING_ALL_PREFIX_RE
    : LEADING_COMPLETED_PREFIX_RE;
  const match = regex.exec(text);
  if (!match) {
    return { extracted: [], remainingText: text };
  }

  const seen = new Set<SlashCommandId>();
  const extracted: SlashCommandId[] = [];
  for (const tokenMatch of match[1].matchAll(COMMAND_TOKEN_RE)) {
    const id = tokenMatch[1].toLowerCase() as SlashCommandId;
    if (!seen.has(id)) {
      seen.add(id);
      extracted.push(id);
    }
  }

  return {
    extracted,
    remainingText: text.slice(match[0].length),
  };
}

export function composePromptWithCommands(
  commands: readonly SlashCommandId[],
  body: string,
): string {
  const prefix = commands.map((id) => `/${id}`).join(" ");
  const trimmedBody = body.trim();
  if (prefix && trimmedBody) {
    return `${prefix} ${trimmedBody}`;
  }
  return prefix || trimmedBody;
}
