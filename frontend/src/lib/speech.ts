/** Pure Web Speech API helpers: recognition constructor lookup, speech text cleanup, voice pick. */

/** Minimal typing for one recognition alternative (not shipped in TS lib.dom). */
export interface SpeechAlternativeLike {
  transcript: string;
}

/** Minimal typing for one recognition result row. */
export interface SpeechResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechAlternativeLike;
}

/** Minimal typing for the recognition result event. */
export interface SpeechResultEventLike {
  readonly resultIndex: number;
  readonly results: ArrayLike<SpeechResultLike>;
}

/** Minimal typing for the recognition error event. */
export interface SpeechErrorEventLike {
  readonly error: string;
}

/** Minimal typing for a browser SpeechRecognition instance. */
export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: SpeechErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const PREFERRED_VOICE_NAMES = [
  "Ava (Premium)",
  "Ava (Enhanced)",
  "Noelle (Enhanced)",
  "Joelle (Enhanced)",
  "Allison (Enhanced)",
  "Zoe (Premium)",
  "Ava",
  "Samantha",
];
const RE_CODE_BLOCK = /```[\s\S]*?```/g;
const RE_TABLE_LINE = /^\s*\|.*\|\s*$/gm;
const RE_MD_LINK = /\[([^\]]+)\]\([^)]+\)/g;
const RE_BARE_URL = /(?:https?|file):\/\/\S+/g;
const RE_MD_DECOR = /^\s{0,3}(?:#{1,6}\s+|>\s+|[-*]\s+|\d+\.\s+)|[*`~]+|__/gm;

/** Return the browser SpeechRecognition constructor, or null when unsupported. */
export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

/** Join every final transcript from a recognition result event into one string. */
export function collectFinalTranscript(event: SpeechResultEventLike): string {
  const parts: string[] = [];
  for (let i = event.resultIndex; i < event.results.length; i += 1) {
    const row = event.results[i];
    if (row.isFinal && row.length > 0) parts.push(row[0].transcript);
  }
  return parts.join(" ").trim();
}

/** Collect both committed final text and live interim+final text from a recognition event. */
export function collectSpeechSnapshot(event: SpeechResultEventLike): {
  finalText: string;
  liveText: string;
} {
  const finals: string[] = [];
  const all: string[] = [];
  for (let i = 0; i < event.results.length; i += 1) {
    const row = event.results[i];
    if (row.length === 0) continue;
    all.push(row[0].transcript);
    if (row.isFinal) finals.push(row[0].transcript);
  }
  return {
    finalText: finals.join(" ").trim(),
    liveText: all.join(" ").trim(),
  };
}

/** Strip code, tables, links, URLs, and markdown noise, trimming at a sentence boundary. */
export function cleanForSpeech(text: string, maxChars = 480): string {
  const cleaned = text
    .replace(RE_CODE_BLOCK, " ")
    .replace(RE_TABLE_LINE, " ")
    .replace(RE_MD_LINK, "$1")
    .replace(RE_BARE_URL, " ")
    .replace(RE_MD_DECOR, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  const snippet = cleaned.slice(0, maxChars);
  const lastSentence = Math.max(
    snippet.lastIndexOf(". "),
    snippet.lastIndexOf("! "),
    snippet.lastIndexOf("? "),
  );
  if (lastSentence >= maxChars / 3) return snippet.slice(0, lastSentence + 1);
  const lastSpace = snippet.lastIndexOf(" ");
  return `${lastSpace > 0 ? snippet.slice(0, lastSpace) : snippet}…`;
}

/** Pick Lulu's voice strictly from English (en / en_*) voice models. */
export function pickLuluVoice(
  voices: SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  const englishVoices = voices.filter((voice) =>
    voice.lang.toLowerCase().startsWith("en"),
  );
  for (const name of PREFERRED_VOICE_NAMES) {
    const match = englishVoices.find((voice) => voice.name.startsWith(name));
    if (match) return match;
  }
  return englishVoices[0] ?? null;
}
