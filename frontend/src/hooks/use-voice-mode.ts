/** Always-listening Lulu wake-word ("Okay Lulu") and follow-up voice loop. */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  cleanForSpeech,
  collectSpeechSnapshot,
  getSpeechRecognitionCtor,
  pickLuluVoice,
} from "@/lib/speech";
import type { SpeechRecognitionLike } from "@/lib/speech";
import {
  DEFAULT_VOICE_NICKNAME,
  extractWakeCommand,
} from "@/lib/voice-commands";

export type VoiceStatus =
  | "off"
  | "standby"
  | "listening"
  | "waiting"
  | "speaking";

export type VoiceCommandOutcome = "handled" | "sent_to_agent" | "failed";

const LULU_RATE = 0.7;
const ALWAYS_ON_KEY = "dashkit:lulu-always-on";
const NICKNAME_KEY = "dashkit:voice-nickname";
const RESTART_DELAY_MS = 450;
const WAKE_RESUME_DELAY_MS = 80;
const ECHO_SETTLE_MS = 250;
const FOLLOW_UP_WINDOW_MS = 20_000;

function readAlwaysOnPreference(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(ALWAYS_ON_KEY) !== "false";
}

function readNicknamePreference(): string {
  if (typeof window === "undefined") return DEFAULT_VOICE_NICKNAME;
  return (
    window.localStorage.getItem(NICKNAME_KEY)?.trim() || DEFAULT_VOICE_NICKNAME
  );
}

/** Run always-on wake-word recognition, echo-safe TTS, and follow-up capture. */
export function useVoiceMode(
  onCommand: (command: string) => VoiceCommandOutcome,
  onLiveText?: (text: string) => void,
  onWakeReady?: () => void,
) {
  const isSupported =
    typeof window !== "undefined" &&
    getSpeechRecognitionCtor() !== null &&
    "speechSynthesis" in window;

  const nickname = readNicknamePreference();
  const [status, setStatus] = useState<VoiceStatus>("off");
  const enabledRef = useRef(isSupported && readAlwaysOnPreference());
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const wokeRef = useRef(false);
  const commandRef = useRef("");
  const followUpUntilRef = useRef(0);
  const speakingRef = useRef(false);
  const waitingRef = useRef(false);
  const fatalErrorRef = useRef<string | null>(null);
  const onCommandRef = useRef(onCommand);
  const onLiveTextRef = useRef(onLiveText);
  const onWakeReadyRef = useRef(onWakeReady);
  const listenRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    onCommandRef.current = onCommand;
  }, [onCommand]);

  useEffect(() => {
    onLiveTextRef.current = onLiveText;
  }, [onLiveText]);

  useEffect(() => {
    onWakeReadyRef.current = onWakeReady;
  }, [onWakeReady]);

  const clearRestartTimer = useCallback((): void => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const scheduleListen = useCallback(
    (delayMs: number): void => {
      clearRestartTimer();
      if (!enabledRef.current || speakingRef.current || waitingRef.current) {
        return;
      }
      restartTimerRef.current = window.setTimeout(() => {
        restartTimerRef.current = null;
        listenRef.current();
      }, delayMs);
    },
    [clearRestartTimer],
  );

  const stop = useCallback((): void => {
    enabledRef.current = false;
    speakingRef.current = false;
    waitingRef.current = false;
    followUpUntilRef.current = 0;
    clearRestartTimer();
    recognitionRef.current?.abort();
    recognitionRef.current = null;
    if (typeof window !== "undefined") window.speechSynthesis.cancel();
    setStatus("off");
  }, [clearRestartTimer]);

  const speak = useCallback(
    (text: string, options?: { expectFollowUp?: boolean }): void => {
      if (!enabledRef.current) return;
      const spoken = cleanForSpeech(text);
      const nextFollowUp = options?.expectFollowUp
        ? Date.now() + FOLLOW_UP_WINDOW_MS
        : 0;
      if (!spoken) {
        followUpUntilRef.current = nextFollowUp;
        waitingRef.current = false;
        scheduleListen(ECHO_SETTLE_MS);
        return;
      }

      speakingRef.current = true;
      waitingRef.current = false;
      clearRestartTimer();
      recognitionRef.current?.abort();
      recognitionRef.current = null;

      const synth = window.speechSynthesis;
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(spoken);
      const voice = pickLuluVoice(synth.getVoices());
      if (voice) utterance.voice = voice;
      utterance.rate = LULU_RATE;
      utterance.onstart = () => setStatus("speaking");
      const finishSpeaking = (): void => {
        speakingRef.current = false;
        followUpUntilRef.current = nextFollowUp;
        if (enabledRef.current) scheduleListen(ECHO_SETTLE_MS);
      };
      utterance.onend = finishSpeaking;
      utterance.onerror = (event) => {
        if (event.error !== "interrupted" && event.error !== "canceled") {
          console.warn("[voice] speech synthesis error", {
            error: event.error,
          });
        }
        finishSpeaking();
      };
      synth.speak(utterance);
    },
    [clearRestartTimer, scheduleListen],
  );

  const handleRecognitionEnd = useCallback((): void => {
    recognitionRef.current = null;
    const inFollowUp = Date.now() < followUpUntilRef.current;
    const hadWake = wokeRef.current;
    const cmd = commandRef.current.trim();
    wokeRef.current = false;
    commandRef.current = "";

    if (!enabledRef.current || speakingRef.current || waitingRef.current) {
      return;
    }
    if (fatalErrorRef.current) {
      console.warn("[voice] stopping after recognition error", {
        error: fatalErrorRef.current,
      });
      stop();
      return;
    }

    if ((hadWake || inFollowUp) && cmd) {
      followUpUntilRef.current = 0;
      const outcome = onCommandRef.current(cmd);
      if (outcome === "sent_to_agent") {
        waitingRef.current = true;
        setStatus("waiting");
        return;
      }
      if (!speakingRef.current && enabledRef.current) {
        scheduleListen(RESTART_DELAY_MS);
      }
      return;
    }

    if (hadWake && !cmd) {
      followUpUntilRef.current = Date.now() + FOLLOW_UP_WINDOW_MS;
      setStatus("listening");
      onWakeReadyRef.current?.();
      scheduleListen(WAKE_RESUME_DELAY_MS);
      return;
    }

    scheduleListen(RESTART_DELAY_MS);
  }, [scheduleListen, stop]);

  const startListening = useCallback((): void => {
    const Ctor = getSpeechRecognitionCtor();
    if (
      !Ctor ||
      !enabledRef.current ||
      recognitionRef.current ||
      speakingRef.current ||
      waitingRef.current
    ) {
      return;
    }
    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = "en-US";
    wokeRef.current = false;
    commandRef.current = "";
    fatalErrorRef.current = null;

    recognition.onresult = (event) => {
      const { finalText, liveText } = collectSpeechSnapshot(event);
      if (Date.now() < followUpUntilRef.current) {
        commandRef.current = finalText || liveText;
        setStatus("listening");
        onLiveTextRef.current?.(liveText);
        return;
      }
      const liveWake = extractWakeCommand(liveText, nickname);
      if (!liveWake.matched) return;
      wokeRef.current = true;
      setStatus("listening");
      onLiveTextRef.current?.(liveWake.command);
      const committedWake = extractWakeCommand(
        finalText || liveText,
        nickname,
      );
      commandRef.current = committedWake.command;
    };

    recognition.onerror = (event) => {
      if (
        event.error === "not-allowed" ||
        event.error === "service-not-allowed"
      ) {
        fatalErrorRef.current = event.error;
      }
    };
    recognition.onend = handleRecognitionEnd;
    recognitionRef.current = recognition;
    setStatus(
      Date.now() < followUpUntilRef.current ? "listening" : "standby",
    );
    try {
      recognition.start();
    } catch (error) {
      console.warn("[voice] recognition failed to start", { error });
      scheduleListen(RESTART_DELAY_MS);
    }
  }, [handleRecognitionEnd, nickname, scheduleListen]);

  useEffect(() => {
    listenRef.current = startListening;
  }, [startListening]);

  useEffect(() => {
    if (enabledRef.current) startListening();
    return () => {
      enabledRef.current = false;
      clearRestartTimer();
      recognitionRef.current?.abort();
      if (typeof window !== "undefined") window.speechSynthesis.cancel();
    };
  }, [clearRestartTimer, startListening]);

  const toggle = useCallback((): void => {
    if (status === "speaking") {
      window.speechSynthesis.cancel();
      return;
    }
    if (enabledRef.current) {
      window.localStorage.setItem(ALWAYS_ON_KEY, "false");
      stop();
      return;
    }
    window.localStorage.setItem(ALWAYS_ON_KEY, "true");
    enabledRef.current = true;
    startListening();
  }, [startListening, status, stop]);

  return { status, isSupported, nickname, toggle, speak };
}
