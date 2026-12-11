/** Agent prompt composer, isolated session toggle, and live turn history list. */

import { useEffect, useMemo, useRef } from "react";
import type { KeyboardEvent } from "react";
import {
  AlertCircle,
  Loader2,
  Send,
  Sparkles,
  Square,
  Terminal,
} from "lucide-react";
import { PromptTurnCard } from "@/components/cockpit/inspector/prompt-turn-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { PromptEntry, WsConnectionStatus } from "@/types/cockpit";

interface NodePromptSectionProps {
  nodeId: string;
  nodeName: string;
  isolatedSession: boolean;
  promptText: string;
  wsStatus: WsConnectionStatus;
  storeError: string | null;
  isRunning: boolean;
  isUpdatingSession: boolean;
  canSendPrompt: boolean;
  history: PromptEntry[];
  onIsolatedSessionChange: (checked: boolean) => Promise<void>;
  onPromptChange: (value: string) => void;
  onPromptKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onClearPrompt: () => void;
  onSendPrompt: () => void;
  onCancelPrompt: () => void;
}

/** Render agent prompting controls and reverse-chronological execution history for a node. */
export function NodePromptSection({
  nodeId,
  nodeName,
  isolatedSession,
  promptText,
  wsStatus,
  storeError,
  isRunning,
  isUpdatingSession,
  canSendPrompt,
  history,
  onIsolatedSessionChange,
  onPromptChange,
  onPromptKeyDown,
  onClearPrompt,
  onSendPrompt,
  onCancelPrompt,
}: NodePromptSectionProps) {
  const latestTurnRef = useRef<HTMLDivElement | null>(null);
  const previousHistoryCountRef = useRef(history.length);

  useEffect(() => {
    if (history.length > previousHistoryCountRef.current) {
      latestTurnRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }
    previousHistoryCountRef.current = history.length;
  }, [history.length]);

  const orderedHistory = useMemo(() => [...history].reverse(), [history]);

  return (
    <>
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Sparkles className="size-3.5" />
            Agent Prompt
          </h3>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 text-[11px]",
              wsStatus === "connected"
                ? "text-emerald-600 dark:text-emerald-400"
                : wsStatus === "connecting"
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-destructive",
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                wsStatus === "connected"
                  ? "bg-emerald-500"
                  : wsStatus === "connecting"
                    ? "animate-pulse bg-amber-500"
                    : "bg-destructive",
              )}
            />
            {wsStatus === "connected"
              ? "Connected"
              : wsStatus === "connecting"
                ? "Connecting…"
                : "Disconnected"}
          </span>
        </div>

        <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-muted/30 p-2.5">
          <div className="space-y-0.5">
            <label
              htmlFor={`isolated-session-${nodeId}`}
              className="cursor-pointer text-xs font-medium text-foreground"
            >
              Isolated Session
            </label>
            <p className="text-[11px] leading-snug text-muted-foreground">
              {isolatedSession
                ? "Dedicated agent memory scoped only to this node."
                : "Shares project-wide agent memory across all nodes."}
            </p>
          </div>
          <Switch
            id={`isolated-session-${nodeId}`}
            checked={isolatedSession}
            disabled={isUpdatingSession}
            onCheckedChange={(checked) =>
              void onIsolatedSessionChange(checked)
            }
            aria-label="Toggle isolated agent session"
          />
        </div>

        <div className="space-y-2">
          <Textarea
            value={promptText}
            onChange={(event) => onPromptChange(event.target.value)}
            onKeyDown={onPromptKeyDown}
            placeholder="Ask the agent to analyze code or propose staged graph updates for this node…"
            className="min-h-20 resize-y text-xs leading-relaxed"
            disabled={isRunning}
          />

          {wsStatus !== "connected" && (
            <div className="flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
              <AlertCircle className="size-3.5 shrink-0" />
              <span>
                {wsStatus === "connecting"
                  ? "Connecting to project WebSocket… Prompting unlocks once connected."
                  : "WebSocket disconnected. Reconnect to send agent prompts."}
              </span>
            </div>
          )}

          {storeError && (
            <div className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span className="break-words">{storeError}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              ⌘/Ctrl+Enter to send
            </span>
            <div className="flex items-center gap-1.5">
              {promptText.length > 0 && !isRunning && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onClearPrompt}
                >
                  Clear
                </Button>
              )}
              {isRunning && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={onCancelPrompt}
                >
                  <Square className="size-3" />
                  Cancel
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                onClick={onSendPrompt}
                disabled={!canSendPrompt}
              >
                {isRunning ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Send className="size-3.5" />
                )}
                Send Prompt
              </Button>
            </div>
          </div>
        </div>
      </section>

      <Separator />

      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Terminal className="size-3.5" />
            Live Activity &amp; History
          </h3>
          <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
            {orderedHistory.length}
          </Badge>
        </div>

        {orderedHistory.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-5 text-center text-xs text-muted-foreground">
            No agent prompts sent for this node yet.
          </div>
        ) : (
          <div className="space-y-2.5">
            {orderedHistory.map((entry, index) => (
              <div
                key={entry.id}
                ref={index === 0 ? latestTurnRef : undefined}
              >
                <PromptTurnCard entry={entry} nodeName={nodeName} />
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
