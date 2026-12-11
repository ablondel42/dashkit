/** Collapsible pill displaying an individual agent MCP tool invocation and details. */

import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldAlert,
  Wrench,
  XCircle,
} from "lucide-react";
import { getToolStatusClass } from "@/lib/inspector";
import { cn } from "@/lib/utils";
import type { ToolCallRecord } from "@/types/cockpit";

interface ToolCallPillProps {
  toolCall: ToolCallRecord;
}

/** Render a clickable tool-call pill that expands input JSON and output text when present. */
export function ToolCallPill({ toolCall }: ToolCallPillProps) {
  const [expanded, setExpanded] = useState(false);
  const hasDetails =
    (toolCall.input !== null && Object.keys(toolCall.input).length > 0) ||
    (toolCall.output !== null && toolCall.output.trim().length > 0);

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => {
          if (hasDetails) setExpanded((prev) => !prev);
        }}
        className={cn(
          "inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors",
          getToolStatusClass(toolCall.status),
          hasDetails ? "cursor-pointer hover:opacity-85" : "cursor-default",
        )}
        title={hasDetails ? "Toggle tool call details" : toolCall.name}
      >
        {toolCall.status === "running" && (
          <Loader2 className="size-3 shrink-0 animate-spin" />
        )}
        {toolCall.status === "completed" && (
          <CheckCircle2 className="size-3 shrink-0" />
        )}
        {toolCall.status === "denied" && (
          <ShieldAlert className="size-3 shrink-0" />
        )}
        {toolCall.status === "error" && <XCircle className="size-3 shrink-0" />}
        <Wrench className="size-2.5 shrink-0 opacity-70" />
        <span className="truncate font-mono">{toolCall.name}</span>
        {hasDetails &&
          (expanded ? (
            <ChevronDown className="size-3 shrink-0 opacity-70" />
          ) : (
            <ChevronRight className="size-3 shrink-0 opacity-70" />
          ))}
      </button>

      {expanded && hasDetails && (
        <div className="space-y-1.5 rounded-md border border-border bg-muted/40 p-2 text-[11px]">
          {toolCall.input && Object.keys(toolCall.input).length > 0 && (
            <div>
              <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Input
              </div>
              <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] text-foreground/90">
                {JSON.stringify(toolCall.input, null, 2)}
              </pre>
            </div>
          )}
          {toolCall.output && toolCall.output.trim().length > 0 && (
            <div>
              <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Output
              </div>
              <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] text-foreground/90">
                {toolCall.output}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
