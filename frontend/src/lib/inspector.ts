/** Pure helpers for inspector draft diffs, tag merging, prompt formatting, and subtree counts. */

import { readParentIdField, readTrimmedString } from "@/lib/payload";
import type {
  GraphEdge,
  GraphNode,
  PromptStatus,
  StagedChange,
  ToolCallRecord,
  ToolCallStatus,
} from "@/types/cockpit";
import type {
  PromptStatusMeta,
  SessionScopeMeta,
} from "@/types/inspector";

const TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});

const TOOL_NAME_PREFIXES = [
  "mcp__dashkit__",
  "mcp_dashkit_",
  "dashkit__",
  "dashkit:",
  "dashkit/",
  "dashkit.",
] as const;

interface ToolStepCopy {
  verbs: Record<ToolCallStatus, string>;
  singularFallback: string;
  pluralNoun: string;
  allowTargetHint: boolean;
}

const TOOL_STEP_COPY: Record<string, ToolStepCopy> = {
  get_graph: {
    verbs: {
      running: "Reading",
      completed: "Read",
      error: "Failed to read",
      denied: "Denied reading",
    },
    singularFallback: "architecture graph",
    pluralNoun: "architecture graph",
    allowTargetHint: false,
  },
  stage_create_node: {
    verbs: {
      running: "Staging",
      completed: "Staged",
      error: "Failed to stage",
      denied: "Denied staging",
    },
    singularFallback: "component",
    pluralNoun: "components",
    allowTargetHint: true,
  },
  stage_update_node: {
    verbs: {
      running: "Updating",
      completed: "Updated",
      error: "Failed to update",
      denied: "Denied updating",
    },
    singularFallback: "component",
    pluralNoun: "components",
    allowTargetHint: true,
  },
  stage_delete_node: {
    verbs: {
      running: "Removing",
      completed: "Removed",
      error: "Failed to remove",
      denied: "Denied removing",
    },
    singularFallback: "component",
    pluralNoun: "components",
    allowTargetHint: true,
  },
  stage_connect_nodes: {
    verbs: {
      running: "Connecting",
      completed: "Connected",
      error: "Failed to connect",
      denied: "Denied connecting",
    },
    singularFallback: "nodes",
    pluralNoun: "nodes",
    allowTargetHint: true,
  },
  stage_disconnect_nodes: {
    verbs: {
      running: "Disconnecting",
      completed: "Disconnected",
      error: "Failed to disconnect",
      denied: "Denied disconnecting",
    },
    singularFallback: "nodes",
    pluralNoun: "nodes",
    allowTargetHint: true,
  },
};

const FALLBACK_TOOL_VERBS: Record<ToolCallStatus, string> = {
  running: "Running",
  completed: "Ran",
  error: "Failed",
  denied: "Denied",
};

/** Consecutive run of identically named MCP tool calls in chronological order. */
export interface ToolCallGroup {
  key: string;
  name: string;
  items: ToolCallRecord[];
}

/** Compact title and plain-text summary extracted from a Markdown agent response. */
export interface ResponsePreview {
  title: string;
  summary: string;
}

const MAX_RESPONSE_SUMMARY_CHARS = 420;
const SHORT_LEAD_PARAGRAPH_CHARS = 120;

/** Clean inline Markdown syntax into readable plain text while preserving identifiers. */
function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/(^|[\s([{"'])\*([^*\n]+)\*(?=$|[\s.,;:!?)\]}"'])/g, "$1$2")
    .replace(/(^|[\s([{"'])_([^_\n]+)_(?=$|[\s.,;:!?)\]}"'])/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** Trim plain summary text cleanly on a word boundary within maxLength characters. */
function clampSummaryText(text: string, maxLength = MAX_RESPONSE_SUMMARY_CHARS): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  const sliced = normalized.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(" ");
  const boundary =
    lastSpace >= Math.floor(maxLength * 0.6) ? sliced.slice(0, lastSpace) : sliced;
  return `${boundary.replace(/[:;,.\s-]+$/, "")}…`;
}

/** Extract a concise card title and plain-text summary from a Markdown agent response. */
export function extractResponsePreview(markdown: string): ResponsePreview {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");

  let title = "Summary";
  let titleLineIndex = -1;
  let inCodeFence = false;
  let fenceChar = "";

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const fenceMatch = /^(```+|~~~+)/.exec(trimmed);
    if (fenceMatch) {
      inCodeFence = true;
      fenceChar = fenceMatch[1][0];
      break;
    }
    const headingMatch = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const cleanedTitle = stripInlineMarkdown(headingMatch[1]);
      if (cleanedTitle) {
        title = cleanedTitle;
      }
      titleLineIndex = i;
    }
    break;
  }

  interface PreviewBlock {
    kind: "heading" | "paragraph" | "bullet";
    text: string;
  }

  const blocks: PreviewBlock[] = [];
  const tableLines: string[] = [];
  let paragraphLines: string[] = [];

  const flushParagraph = (): void => {
    if (paragraphLines.length === 0) return;
    const cleaned = stripInlineMarkdown(paragraphLines.join(" "));
    if (cleaned) {
      blocks.push({ kind: "paragraph", text: cleaned });
    }
    paragraphLines = [];
  };

  inCodeFence = false;
  fenceChar = "";

  for (let i = 0; i < lines.length; i += 1) {
    if (i === titleLineIndex) continue;

    const trimmed = lines[i].trim();
    const fenceMatch = /^(```+|~~~+)/.exec(trimmed);
    if (fenceMatch) {
      flushParagraph();
      if (!inCodeFence) {
        inCodeFence = true;
        fenceChar = fenceMatch[1][0];
      } else if (trimmed.startsWith(fenceChar.repeat(3))) {
        inCodeFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inCodeFence) continue;

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      flushParagraph();
      continue;
    }

    if (/^\|?[\s:-]+\|[\s|:-]*$/.test(trimmed)) {
      flushParagraph();
      continue;
    }

    if (trimmed.startsWith("|")) {
      flushParagraph();
      const cells = trimmed
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((cell) => stripInlineMarkdown(cell))
        .filter((cell) => cell.length > 0);
      if (cells.length > 0) {
        tableLines.push(cells.join(" — "));
      }
      continue;
    }

    const headingMatch = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushParagraph();
      const cleanedHeading = stripInlineMarkdown(headingMatch[1]);
      if (cleanedHeading) {
        blocks.push({ kind: "heading", text: cleanedHeading });
      }
      continue;
    }

    const unquoted = trimmed.replace(/^(?:>\s*)+/, "");
    if (!unquoted) {
      flushParagraph();
      continue;
    }

    const bulletMatch = /^(?:[-*+]|\d+[.)])\s+(.+)$/.exec(unquoted);
    if (bulletMatch) {
      flushParagraph();
      const cleanedBullet = stripInlineMarkdown(bulletMatch[1]);
      if (cleanedBullet) {
        blocks.push({ kind: "bullet", text: cleanedBullet });
      }
      continue;
    }

    paragraphLines.push(unquoted);
  }
  flushParagraph();

  const proseBlocks = blocks.filter((block) => block.kind !== "heading");
  let rawSummary = "";

  if (proseBlocks.length > 0) {
    const lead = proseBlocks[0];
    rawSummary = lead.text;

    if (
      lead.text.length < SHORT_LEAD_PARAGRAPH_CHARS ||
      lead.text.endsWith(":")
    ) {
      for (const nextBlock of proseBlocks.slice(1)) {
        if (rawSummary.length >= MAX_RESPONSE_SUMMARY_CHARS) break;
        if (rawSummary.endsWith(":")) {
          rawSummary = `${rawSummary.slice(0, -1)} — ${nextBlock.text}`;
        } else if (/[.!?]$/.test(rawSummary)) {
          rawSummary = `${rawSummary} ${nextBlock.text}`;
        } else if (nextBlock.kind === "bullet") {
          rawSummary = `${rawSummary}; ${nextBlock.text}`;
        } else {
          rawSummary = `${rawSummary} ${nextBlock.text}`;
        }
      }

      if (rawSummary.endsWith(":") && tableLines.length > 0) {
        rawSummary = `${rawSummary.slice(0, -1)} — ${tableLines.join("; ")}`;
      }
    }
  } else if (tableLines.length > 0) {
    rawSummary = tableLines.join("; ");
  } else {
    const headingFallbacks = blocks
      .filter((block) => block.kind === "heading")
      .map((block) => block.text);
    if (headingFallbacks.length > 0) {
      rawSummary = headingFallbacks.join(" · ");
    } else {
      const strippedFallback = stripInlineMarkdown(
        normalized.replace(/^(?:```+|~~~+).*$/gm, ""),
      );
      if (strippedFallback && strippedFallback !== title) {
        rawSummary = strippedFallback;
      }
    }
  }

  return {
    title,
    summary: clampSummaryText(rawSummary.replace(/:+$/, "")),
  };
}

/** Check exact element-by-element equality between two tag lists. */
export function tagsEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

/** Split comma-separated input and append unique non-empty tags onto existing ones. */
export function mergeTags(existing: string[], rawInput: string): string[] {
  const candidates = rawInput
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (candidates.length === 0) return existing;
  const seen = new Set(existing);
  const next = [...existing];
  for (const tag of candidates) {
    if (!seen.has(tag)) {
      seen.add(tag);
      next.push(tag);
    }
  }
  return next;
}

/** Format an ISO timestamp into HH:MM:SS for prompt turn headers. */
export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return TIME_FORMATTER.format(date);
}

/** Format an ISO timestamp as concise elapsed time (e.g. "just now", "6m ago", "2h ago"). */
export function formatRelativeTime(iso: string, nowMs = Date.now()): string {
  const createdMs = Date.parse(iso);
  if (Number.isNaN(createdMs)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - createdMs) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 30) return `${Math.floor(diffSec / 86400)}d ago`;
  return SHORT_DATE_FORMATTER.format(new Date(createdMs));
}

/** Format a token count cleanly using compact k/M suffixes (e.g. 24k, 1.5M). */
export function formatTokenCount(count: number): string {
  const safe = Math.max(0, count);
  if (safe >= 1_000_000) {
    return `${(safe / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (safe >= 1_000) {
    return `${(safe / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(safe));
}

/** Group adjacent identical tool calls while preserving chronological phase order. */
export function groupConsecutiveToolCalls(
  toolCalls: ToolCallRecord[],
): ToolCallGroup[] {
  const groups: ToolCallGroup[] = [];
  for (const toolCall of toolCalls) {
    const current = groups.at(-1);
    if (current && current.name === toolCall.name) {
      current.items.push(toolCall);
    } else {
      groups.push({
        key: `${toolCall.name}:${toolCall.id}`,
        name: toolCall.name,
        items: [toolCall],
      });
    }
  }
  return groups;
}

/** Extract a concise target component or connection hint from tool call input. */
export function getToolCallTargetHint(toolCall: ToolCallRecord): string | null {
  const input = toolCall.input;
  if (!input) return null;
  const source =
    readTrimmedString(input.source_id) ??
    readTrimmedString(input.sourceId) ??
    readTrimmedString(input.source);
  const target =
    readTrimmedString(input.target_id) ??
    readTrimmedString(input.targetId) ??
    readTrimmedString(input.target);
  if (source && target) {
    return `${source.trim()} → ${target.trim()}`;
  }
  for (const key of ["name", "node_id", "nodeId", "edge_id", "edgeId"] as const) {
    const candidate = readTrimmedString(input[key]);
    if (candidate) {
      return candidate.trim();
    }
  }
  return null;
}

function normalizeToolName(rawName: string): string {
  const candidate = rawName.trim().toLowerCase();
  for (const prefix of TOOL_NAME_PREFIXES) {
    if (candidate.startsWith(prefix)) {
      const remainder = candidate.slice(prefix.length).trim();
      if (remainder.length > 0) return remainder;
    }
  }
  return candidate;
}

/** Format a human-readable Chain-of-Thought step label for a single or grouped MCP tool call. */
export function formatToolStepLabel(
  toolName: string,
  status: ToolCallStatus,
  count: number,
  targetHint?: string | null,
): string {
  const copy = TOOL_STEP_COPY[normalizeToolName(toolName)];
  if (!copy) {
    return `${FALLBACK_TOOL_VERBS[status]} ${toolName}`;
  }
  const verb = copy.verbs[status];
  if (count > 1) {
    return `${verb} ${copy.pluralNoun}`;
  }
  const noun =
    copy.allowTargetHint && targetHint ? targetHint : copy.singularFallback;
  return `${verb} ${noun}`;
}

/** Normalize raw backend sessionScope strings into Project vs Isolated badge metadata. */
export function formatSessionScope(
  scope: string,
  nodeId: string,
): SessionScopeMeta {
  const normalized = scope.trim().toLowerCase();
  if (normalized === "project" || normalized === "shared") {
    return { label: "Project", isIsolated: false };
  }
  if (
    normalized === "isolated" ||
    normalized === nodeId.toLowerCase() ||
    normalized.startsWith("node:") ||
    normalized.startsWith("isolated:")
  ) {
    return { label: "Isolated", isIsolated: true };
  }
  return { label: scope || "Project", isIsolated: false };
}

/** Return display label and styling classes for a prompt turn status badge. */
export function getPromptStatusMeta(status: PromptStatus): PromptStatusMeta {
  switch (status) {
    case "running":
      return {
        label: "Running",
        className:
          "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
      };
    case "completed":
      return {
        label: "Completed",
        className:
          "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      };
    case "cancelled":
      return {
        label: "Cancelled",
        className:
          "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      };
    case "error":
      return {
        label: "Error",
        className: "border-destructive/30 bg-destructive/10 text-destructive",
      };
  }
}

/** Collect rootId and all committed descendant node IDs in a subtree. */
export function collectSubtreeNodeIds(
  nodes: GraphNode[],
  edges: GraphEdge[],
  rootId: string,
): Set<string> {
  if (rootId === "system") return new Set();
  const subtree = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of nodes) {
      if (
        node.id !== "system" &&
        node.parentId &&
        subtree.has(node.parentId) &&
        !subtree.has(node.id)
      ) {
        subtree.add(node.id);
        changed = true;
      }
    }
    for (const edge of edges) {
      if (
        edge.kind === "hierarchy" &&
        edge.target !== "system" &&
        subtree.has(edge.source) &&
        !subtree.has(edge.target)
      ) {
        subtree.add(edge.target);
        changed = true;
      }
    }
  }
  return subtree;
}

/** Count pending/accepted/rejected staged diffs that reference a subtree being deleted. */
export function countDependentStagedChanges(
  subtreeNodeIds: Set<string>,
  edges: GraphEdge[],
  stagedChanges: StagedChange[],
): number {
  if (stagedChanges.length === 0 || subtreeNodeIds.size === 0) return 0;

  const removedNodeIds = new Set<string>(subtreeNodeIds);
  let changed = true;
  while (changed) {
    changed = false;
    for (const change of stagedChanges) {
      if (change.op !== "create_node") continue;
      const parentId = readParentIdField(change.payload, false).value;
      const createdId =
        typeof change.payload.id === "string" && change.payload.id.length > 0
          ? change.payload.id
          : change.targetId;
      if (
        removedNodeIds.has(change.targetId) ||
        removedNodeIds.has(createdId) ||
        (parentId !== null && removedNodeIds.has(parentId))
      ) {
        if (change.targetId && !removedNodeIds.has(change.targetId)) {
          removedNodeIds.add(change.targetId);
          changed = true;
        }
        if (createdId && !removedNodeIds.has(createdId)) {
          removedNodeIds.add(createdId);
          changed = true;
        }
      }
    }
  }

  const removedEdgeIds = new Set<string>();
  for (const edge of edges) {
    if (removedNodeIds.has(edge.source) || removedNodeIds.has(edge.target)) {
      removedEdgeIds.add(edge.id);
    }
  }
  for (const change of stagedChanges) {
    if (change.op !== "create_edge") continue;
    const source = change.payload.source;
    const target = change.payload.target;
    if (
      (typeof source === "string" && removedNodeIds.has(source)) ||
      (typeof target === "string" && removedNodeIds.has(target))
    ) {
      removedEdgeIds.add(change.targetId);
      if (typeof change.payload.id === "string" && change.payload.id.length > 0) {
        removedEdgeIds.add(change.payload.id);
      }
    }
  }

  let count = 0;
  for (const change of stagedChanges) {
    if (change.op === "create_node") {
      const parentId = readParentIdField(change.payload, false).value;
      const createdId = change.payload.id;
      if (
        removedNodeIds.has(change.targetId) ||
        (typeof createdId === "string" && removedNodeIds.has(createdId)) ||
        (parentId !== null && removedNodeIds.has(parentId))
      ) {
        count += 1;
      }
    } else if (change.op === "update_node") {
      const parentId = readParentIdField(change.payload, false).value;
      if (
        removedNodeIds.has(change.targetId) ||
        (parentId !== null && removedNodeIds.has(parentId))
      ) {
        count += 1;
      }
    } else if (change.op === "delete_node") {
      if (removedNodeIds.has(change.targetId)) {
        count += 1;
      }
    } else if (change.op === "create_edge") {
      const source = change.payload.source;
      const target = change.payload.target;
      if (
        removedEdgeIds.has(change.targetId) ||
        (typeof source === "string" && removedNodeIds.has(source)) ||
        (typeof target === "string" && removedNodeIds.has(target))
      ) {
        count += 1;
      }
    } else if (change.op === "delete_edge") {
      const beforeSource = change.before?.source;
      const beforeTarget = change.before?.target;
      if (
        removedEdgeIds.has(change.targetId) ||
        (typeof beforeSource === "string" && removedNodeIds.has(beforeSource)) ||
        (typeof beforeTarget === "string" && removedNodeIds.has(beforeTarget))
      ) {
        count += 1;
      }
    }
  }
  return count;
}
