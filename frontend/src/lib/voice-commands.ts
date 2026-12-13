/** Pure wake-word, component-matching, and canvas-navigation parsers for Lulu voice mode. */

import type { DiagramViewId } from "@/types/cockpit";
import type { PreviewEdge, PreviewNode } from "@/types/layout";

export type VoiceAction =
  | { kind: "reset_root" }
  | { kind: "go_back" }
  | { kind: "set_view"; view: DiagramViewId }
  | { kind: "zoom_matches"; query: string; matches: PreviewNode[] }
  | { kind: "agent_prompt"; prompt: string };

export const DEFAULT_VOICE_NICKNAME = "lulu";

const RE_RESET_ROOT =
  /^(?:zoom\s+out|reset(?:\s+view)?|overview|root|top\s+level)$/i;
const RE_GO_BACK =
  /^(?:go\s+back|back|up(?:\s+one\s+level)?|collapse|parent)$/i;
const RE_SET_VIEW =
  /^(?:switch\s+to|show|open)\s+(graph|components|architecture)(?:\s+view)?$/i;
const RE_LIST_CMD = /^(?:please\s+)?(?:list|which)\s+(.+)$/i;
const RE_ZOOM_CMD =
  /^(?:please\s+)?(?:zoom(?:\s+in)?|focus|open|show(?:\s+me)?|select|go\s+to|drill(?:\s+down)?|inspect|find|what(?:'s|\s+is|\s+are)?(?:\s+(?:in|inside|exists\s+in))?|tell\s+me\s+about|describe|explain|where\s+is)(?:\s+(?:on|to|into|in|about))?\s+(.+)$/i;
const RE_CANCEL = /^(?:cancel|never\s*mind|stop|none)$/i;

const STOP_WORDS = new Set([
  "the",
  "a",
  "an",
  "on",
  "to",
  "in",
  "into",
  "for",
  "of",
  "component",
  "components",
  "node",
  "nodes",
  "number",
  "option",
]);

const ORDINAL_INDEX: Record<string, number> = {
  "1": 0,
  one: 0,
  first: 0,
  "2": 1,
  two: 1,
  second: 1,
  "3": 2,
  three: 2,
  third: 2,
  "4": 3,
  four: 3,
  fourth: 3,
  "5": 4,
  five: 4,
  fifth: 4,
  "6": 5,
  six: 5,
  sixth: 5,
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Build a wake-word regex requiring "ok/okay/hey <nickname>" followed by optional prompt. */
export function buildWakeWordPattern(nickname: string): RegExp {
  const clean = nickname.trim() || DEFAULT_VOICE_NICKNAME;
  const nickPattern =
    clean.toLowerCase() === "lulu"
      ? "(?:lulu|lou[\\s-]*lou|loulou|lu[\\s-]*lu)"
      : escapeRegex(clean);
  return new RegExp(
    `\\b(?:o\\.?k\\.?|okay|hey|hi)[\\s,.:;-]*${nickPattern}\\b[\\s,.:;!?-]*(.*)$`,
    "i",
  );
}

/** Extract a wake-word command ("Ok <nickname> ...") from raw speech text. */
export function extractWakeCommand(
  transcript: string,
  nickname = DEFAULT_VOICE_NICKNAME,
): {
  matched: boolean;
  command: string;
} {
  const match = buildWakeWordPattern(nickname).exec(transcript.trim());
  if (!match) return { matched: false, command: "" };
  return { matched: true, command: (match[1] ?? "").trim() };
}

/** Normalize text into lowercase singularized search tokens without filler words. */
export function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !STOP_WORDS.has(tok))
    .map((tok) => (tok.length > 3 && tok.endsWith("s") ? tok.slice(0, -1) : tok));
}

function normalizePhrase(text: string): string {
  return normalizeTokens(text).join(" ");
}

/** Find matching components; returns single unambiguous winner directly unless listing children. */
export function findMatchingComponents(
  query: string,
  nodes: PreviewNode[],
  forceListChildren = false,
): PreviewNode[] {
  const queryPhrase = normalizePhrase(query);
  const queryTokens = normalizeTokens(query);
  if (queryTokens.length === 0) return [];

  const exact = nodes.filter(
    (node) => normalizePhrase(node.name) === queryPhrase,
  );
  if (exact.length === 1 && !forceListChildren) return exact;

  const scored = nodes
    .map((node) => {
      const primaryTokens = new Set([
        ...normalizeTokens(node.name),
        ...node.tags.flatMap((tag) => normalizeTokens(tag)),
      ]);
      const descTokens = new Set(normalizeTokens(node.description));
      const primaryHits = queryTokens.filter((tok) =>
        primaryTokens.has(tok),
      ).length;
      const totalHits = queryTokens.filter(
        (tok) => primaryTokens.has(tok) || descTokens.has(tok),
      ).length;
      return { node, primaryHits, totalHits };
    })
    .filter((entry) => entry.totalHits > 0);

  if (scored.length === 0) return [];

  const fullPrimary = scored.filter(
    (entry) => entry.primaryHits === queryTokens.length,
  );
  if (fullPrimary.length === 1 && !forceListChildren) {
    return [fullPrimary[0].node];
  }

  const fullTotal = scored.filter(
    (entry) => entry.totalHits === queryTokens.length,
  );
  const pool =
    fullPrimary.length > 0
      ? fullPrimary
      : fullTotal.length > 0
        ? fullTotal
        : scored;
  const base = pool
    .sort(
      (a, b) =>
        b.primaryHits - a.primaryHits ||
        b.totalHits - a.totalHits ||
        a.node.name.length - b.node.name.length,
    )
    .map((entry) => entry.node);

  const expanded: PreviewNode[] = [];
  const seen = new Set<string>();
  const push = (node: PreviewNode): void => {
    if (seen.has(node.id) || expanded.length >= 6) return;
    seen.add(node.id);
    expanded.push(node);
  };

  for (const node of base) {
    push(node);
    const children = nodes.filter((child) => child.parentId === node.id);
    for (const child of children) push(child);
  }
  return expanded;
}

/** Resolve a spoken follow-up reply against numbered disambiguation choices. */
export function resolveDisambiguationChoice(
  reply: string,
  choices: PreviewNode[],
): PreviewNode | "cancel" | null {
  const trimmed = reply.trim();
  if (!trimmed) return null;
  if (RE_CANCEL.test(trimmed)) return "cancel";

  const lower = trimmed.toLowerCase();
  if (/\b(?:group|parent)\b/.test(lower) && choices.length > 0) {
    return choices[0];
  }
  for (const [word, idx] of Object.entries(ORDINAL_INDEX)) {
    if (
      idx < choices.length &&
      new RegExp(`\\b${word}\\b`, "i").test(trimmed)
    ) {
      return choices[idx];
    }
  }

  const replyTokens = normalizeTokens(trimmed);
  if (replyTokens.length === 0) return null;
  const ranked = choices
    .map((node) => {
      const nodeTokens = new Set(normalizeTokens(node.name));
      const hits = replyTokens.filter((tok) => nodeTokens.has(tok)).length;
      return { node, hits };
    })
    .filter((entry) => entry.hits > 0)
    .sort((a, b) => b.hits - a.hits);

  return ranked[0]?.node ?? null;
}

/** Describe a component's purpose and its subcomponents or flow connections for speech. */
export function describeComponent(
  target: PreviewNode,
  nodes: PreviewNode[],
  edges: PreviewEdge[],
): string {
  const firstSentence = target.description
    .split(/(?<=[.!?])\s+/)[0]
    ?.replace(/\.$/, "")
    .trim();
  const children = nodes.filter((node) => node.parentId === target.id);
  if (children.length > 0) {
    const childNames = children
      .slice(0, 6)
      .map((child) => child.name)
      .join(", ");
    const prefix = firstSentence ? `${target.name}. ${firstSentence}.` : `${target.name}.`;
    return `${prefix} Inside it are ${children.length} components: ${childNames}.`;
  }

  const nodeNames = new Map(nodes.map((node) => [node.id, node.name]));
  const peers: string[] = [];
  for (const edge of edges) {
    if (edge.kind !== "relation") continue;
    const peerId =
      edge.source === target.id
        ? edge.target
        : edge.target === target.id
          ? edge.source
          : null;
    if (!peerId) continue;
    const peerName = nodeNames.get(peerId);
    if (peerName && !peers.includes(peerName)) peers.push(peerName);
    if (peers.length >= 4) break;
  }
  const base = firstSentence ? `${target.name}. ${firstSentence}.` : `${target.name}.`;
  return peers.length > 0 ? `${base} Connected to ${peers.join(", ")}.` : base;
}

/** Classify a wake-word or direct command into a local canvas action or ACP agent prompt. */
export function interpretVoiceCommand(
  command: string,
  nodes: PreviewNode[],
): VoiceAction {
  const trimmed = command.trim();
  if (RE_RESET_ROOT.test(trimmed)) return { kind: "reset_root" };
  if (RE_GO_BACK.test(trimmed)) return { kind: "go_back" };

  const viewMatch = RE_SET_VIEW.exec(trimmed);
  if (viewMatch) {
    const view: DiagramViewId =
      viewMatch[1].toLowerCase() === "graph" ? "graph" : "architecture";
    return { kind: "set_view", view };
  }

  const listMatch = RE_LIST_CMD.exec(trimmed);
  if (listMatch) {
    const query = listMatch[1].trim();
    return {
      kind: "zoom_matches",
      query,
      matches: findMatchingComponents(query, nodes, true),
    };
  }

  const zoomMatch = RE_ZOOM_CMD.exec(trimmed);
  if (zoomMatch) {
    const query = zoomMatch[1].trim();
    return {
      kind: "zoom_matches",
      query,
      matches: findMatchingComponents(query, nodes),
    };
  }

  return { kind: "agent_prompt", prompt: trimmed };
}
