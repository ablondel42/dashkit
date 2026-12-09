/** Right-panel inspector for editing node specs, prompting agents, and viewing live turns. */

import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Ban,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Layers,
  Link2,
  Loader2,
  Maximize2,
  MousePointerClick,
  Plus,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  User,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import { MarkdownContent } from "@/components/cockpit/markdown-content";
import { ResponseInspectorDialog } from "@/components/cockpit/response-inspector-dialog";
import { Badge } from "@/components/ui/badge";
import { BoxIcon } from "@/components/ui/box";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn, copyTextToClipboard } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type {
  GraphEdge,
  GraphNode,
  PromptEntry,
  PromptStatus,
  StagedChange,
  ToolCallRecord,
  ToolCallStatus,
} from "@/types/cockpit";

interface NodeDraftOverrides {
  name?: string;
  description?: string;
  tags?: string[];
  prompt?: string;
}

function withoutPromptDraft(draft: NodeDraftOverrides): NodeDraftOverrides {
  const next: NodeDraftOverrides = {};
  if (draft.name !== undefined) next.name = draft.name;
  if (draft.description !== undefined) next.description = draft.description;
  if (draft.tags !== undefined) next.tags = draft.tags;
  return next;
}

function tagsEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function mergeTags(existing: string[], rawInput: string): string[] {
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

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function formatSessionScope(scope: string, nodeId: string): {
  label: string;
  isIsolated: boolean;
} {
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

function getPromptStatusMeta(status: PromptStatus): {
  label: string;
  className: string;
} {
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

function getToolStatusClass(status: ToolCallStatus): string {
  switch (status) {
    case "running":
      return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";
    case "completed":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
    case "denied":
      return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
    case "error":
      return "border-destructive/30 bg-destructive/10 text-destructive";
  }
}

function ToolCallPill({ toolCall }: { toolCall: ToolCallRecord }) {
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

function PromptTurnCard({
  entry,
  nodeName,
}: {
  entry: PromptEntry;
  nodeName: string;
}) {
  const [thoughtsOpen, setThoughtsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [copiedResponse, setCopiedResponse] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyResponse = async () => {
    const ok = await copyTextToClipboard(entry.response);
    if (!ok) return;
    setCopiedResponse(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedResponse(false);
      copyTimerRef.current = null;
    }, 1500);
  };

  const scopeInfo = formatSessionScope(entry.sessionScope, entry.nodeId);
  const statusMeta = getPromptStatusMeta(entry.status);
  const timestamp = formatTimestamp(entry.createdAt);
  const hasThoughts = entry.thoughts.trim().length > 0;
  const runningTools = entry.toolCalls.filter(
    (tc) => tc.status === "running",
  ).length;
  const flaggedTools = entry.toolCalls.filter(
    (tc) => tc.status === "error" || tc.status === "denied",
  ).length;

  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-border bg-background/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant="outline"
            className={cn("h-5 gap-1 px-1.5 text-[10px]", statusMeta.className)}
          >
            {entry.status === "running" && (
              <Loader2 className="size-2.5 animate-spin" />
            )}
            {entry.status === "completed" && <Check className="size-2.5" />}
            {entry.status === "cancelled" && <Ban className="size-2.5" />}
            {entry.status === "error" && <AlertCircle className="size-2.5" />}
            {statusMeta.label}
          </Badge>

          <Badge
            variant="secondary"
            className={cn(
              "h-5 px-1.5 text-[10px]",
              scopeInfo.isIsolated
                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                : "bg-secondary text-secondary-foreground",
            )}
          >
            {scopeInfo.label}
          </Badge>
        </div>

        {timestamp && (
          <span className="font-mono text-[10px] text-muted-foreground">
            {timestamp}
          </span>
        )}
      </div>

      {entry.prompt.trim().length > 0 && (
        <div className="rounded-md bg-muted/60 px-2.5 py-2 text-xs leading-relaxed text-foreground">
          <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Prompt
          </div>
          <p className="whitespace-pre-wrap break-words">{entry.prompt}</p>
        </div>
      )}

      {hasThoughts && (
        <div className="rounded-md border border-border/80 bg-muted/30">
          <button
            type="button"
            aria-expanded={thoughtsOpen}
            onClick={() => setThoughtsOpen((prev) => !prev)}
            className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {thoughtsOpen ? (
              <ChevronDown className="size-3.5 shrink-0" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0" />
            )}
            <Brain className="size-3 shrink-0" />
            <span>Thoughts</span>
          </button>
          {thoughtsOpen && (
            <div className="border-t border-border/70 px-2.5 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-muted-foreground">
              {entry.thoughts}
            </div>
          )}
        </div>
      )}

      {entry.toolCalls.length > 0 && (
        <div className="rounded-md border border-border/80 bg-muted/30">
          <button
            type="button"
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span className="flex items-center gap-1.5">
              {toolsOpen ? (
                <ChevronDown className="size-3.5 shrink-0" />
              ) : (
                <ChevronRight className="size-3.5 shrink-0" />
              )}
              <Wrench className="size-3 shrink-0" />
              <span>Tool Calls ({entry.toolCalls.length})</span>
            </span>
            {(runningTools > 0 || flaggedTools > 0) && (
              <span className="flex items-center gap-1.5 text-[10px]">
                {runningTools > 0 && (
                  <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
                    <Loader2 className="size-2.5 animate-spin" />
                    {runningTools}
                  </span>
                )}
                {flaggedTools > 0 && (
                  <span className="text-amber-600 dark:text-amber-400">
                    {flaggedTools} flagged
                  </span>
                )}
              </span>
            )}
          </button>
          {toolsOpen && (
            <div className="flex flex-wrap gap-1.5 border-t border-border/70 px-2.5 py-2">
              {entry.toolCalls.map((toolCall) => (
                <ToolCallPill key={toolCall.id} toolCall={toolCall} />
              ))}
            </div>
          )}
        </div>
      )}

      {entry.response.length > 0 ? (
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-1">
            <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Response
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleCopyResponse()}
                aria-label="Copy response markdown"
                title="Copy Markdown"
                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {copiedResponse ? (
                  <>
                    <Check className="size-2.5 text-emerald-500" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-2.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setInspectorOpen(true)}
                aria-label="Inspect agent response"
                title="Open Markdown inspector"
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-border/80 bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <Maximize2 className="size-2.5" />
                <span>Inspect</span>
              </button>
            </div>
          </div>

          <MarkdownContent content={entry.response} variant="compact" />

          <ResponseInspectorDialog
            open={inspectorOpen}
            onOpenChange={setInspectorOpen}
            entry={entry}
            nodeName={nodeName}
            statusLabel={statusMeta.label}
            statusClassName={statusMeta.className}
            scopeLabel={scopeInfo.label}
            isIsolatedScope={scopeInfo.isIsolated}
            timestamp={timestamp}
          />
        </div>
      ) : entry.status === "running" ? (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" />
          <span>Waiting for agent output…</span>
        </div>
      ) : null}

      {entry.error && (
        <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span className="whitespace-pre-wrap break-words">{entry.error}</span>
        </div>
      )}
    </div>
  );
}

function ConnectionListGroup({
  direction,
  edges,
  nodesById,
  reverseRelationEdgeIds,
  deletingEdgeId,
  flippingEdgeId,
  onSelectNode,
  onFlipEdge,
  onDeleteEdge,
}: {
  direction: "outgoing" | "incoming";
  edges: GraphEdge[];
  nodesById: Map<string, GraphNode>;
  reverseRelationEdgeIds: Set<string>;
  deletingEdgeId: string | null;
  flippingEdgeId: string | null;
  onSelectNode: (nodeId: string) => void;
  onFlipEdge: (edgeId: string) => Promise<void>;
  onDeleteEdge: (edgeId: string) => Promise<void>;
}) {
  if (edges.length === 0) return null;

  const isBusy = deletingEdgeId !== null || flippingEdgeId !== null;

  return (
    <div className="space-y-1.5">
      <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        {direction === "outgoing"
          ? `Outgoing (${edges.length})`
          : `Incoming (${edges.length})`}
      </div>
      <div className="space-y-1.5">
        {edges.map((edge) => {
          const neighborId =
            direction === "outgoing" ? edge.target : edge.source;
          const neighbor = nodesById.get(neighborId);
          const neighborName = neighbor?.name ?? neighborId;
          const trimmedLabel = edge.label.trim();
          const labelText =
            trimmedLabel.length > 0
              ? trimmedLabel
              : edge.kind === "hierarchy"
                ? "Hierarchy link"
                : "Unlabeled flow";
          const isHierarchy = edge.kind === "hierarchy";
          const hasReverseRelation = reverseRelationEdgeIds.has(edge.id);
          const isFlippingEdge = flippingEdgeId === edge.id;
          const isDeletingEdge = deletingEdgeId === edge.id;

          return (
            <div
              key={edge.id}
              className="dashkit-connection-row flex items-start justify-between gap-2 rounded-md border border-border/80 bg-muted/30 px-2.5 py-2"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant={isHierarchy ? "secondary" : "outline"}
                    className={cn(
                      "h-4 px-1.5 text-[10px]",
                      !isHierarchy &&
                        "border-primary/40 bg-primary/10 text-primary",
                    )}
                  >
                    {isHierarchy ? "Tree" : "Flow"}
                  </Badge>
                  <button
                    type="button"
                    onClick={() => onSelectNode(neighborId)}
                    className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 text-left text-xs font-medium text-foreground transition-colors hover:text-primary hover:underline"
                    title={`Jump to ${neighborName}`}
                  >
                    {direction === "outgoing" ? (
                      <ArrowRight className="size-3 shrink-0 text-muted-foreground" />
                    ) : (
                      <ArrowLeft className="size-3 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate">{neighborName}</span>
                  </button>
                </div>
                <p
                  className={cn(
                    "text-[11px] leading-snug break-words",
                    trimmedLabel.length > 0
                      ? "text-foreground/85"
                      : "italic text-muted-foreground",
                  )}
                >
                  {labelText}
                </p>
              </div>

              <div className="mt-0.5 flex shrink-0 items-center gap-0.5">
                {!isHierarchy && (
                  <button
                    type="button"
                    disabled={isBusy || hasReverseRelation}
                    onClick={() => void onFlipEdge(edge.id)}
                    aria-label={
                      hasReverseRelation
                        ? `Two-way connection already exists (${neighborName})`
                        : `Flip direction for ${labelText} (${neighborName})`
                    }
                    title={
                      hasReverseRelation
                        ? "Two-way connection already exists"
                        : "Flip direction"
                    }
                    className="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {isFlippingEdge ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <ArrowLeftRight className="size-3" />
                    )}
                  </button>
                )}

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void onDeleteEdge(edge.id)}
                  aria-label={`Remove connection ${labelText} (${neighborName})`}
                  title="Remove connection"
                  className="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isDeletingEdge ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <X className="size-3" />
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function collectSubtreeNodeIds(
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

function readStagedParentId(payload: Record<string, unknown>): string | null {
  const raw = "parentId" in payload ? payload.parentId : payload.parent_id;
  return typeof raw === "string" && raw.length > 0 ? raw : null;
}

function countDependentStagedChanges(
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
      const parentId = readStagedParentId(change.payload);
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
      const parentId = readStagedParentId(change.payload);
      const createdId = change.payload.id;
      if (
        removedNodeIds.has(change.targetId) ||
        (typeof createdId === "string" && removedNodeIds.has(createdId)) ||
        (parentId !== null && removedNodeIds.has(parentId))
      ) {
        count += 1;
      }
    } else if (change.op === "update_node") {
      const parentId = readStagedParentId(change.payload);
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

interface NodeInspectorEditorProps {
  node: GraphNode;
  parentName: string | null;
  descendantCount: number;
  dependentStagedCount: number;
  outgoingEdges: GraphEdge[];
  incomingEdges: GraphEdge[];
  reverseRelationEdgeIds: Set<string>;
  nodesById: Map<string, GraphNode>;
  history: PromptEntry[];
  isRunning: boolean;
}

function NodeInspectorEditor({
  node,
  parentName,
  descendantCount,
  dependentStagedCount,
  outgoingEdges,
  incomingEdges,
  reverseRelationEdgeIds,
  nodesById,
  history,
  isRunning,
}: NodeInspectorEditorProps) {
  const wsStatus = useCockpitStore((state) => state.wsStatus);
  const storeError = useCockpitStore((state) => state.error);
  const updateNode = useCockpitStore((state) => state.updateNode);
  const addChildNode = useCockpitStore((state) => state.addChildNode);
  const deleteNode = useCockpitStore((state) => state.deleteNode);
  const flipEdge = useCockpitStore((state) => state.flipEdge);
  const deleteEdge = useCockpitStore((state) => state.deleteEdge);
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const sendPrompt = useCockpitStore((state) => state.sendPrompt);
  const cancelPrompt = useCockpitStore((state) => state.cancelPrompt);

  const [draft, setDraft] = useState<NodeDraftOverrides>({});
  const [tagInput, setTagInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const [isAddingChild, setIsAddingChild] = useState(false);
  const [childName, setChildName] = useState("");
  const [isCreatingChild, setIsCreatingChild] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingEdgeId, setDeletingEdgeId] = useState<string | null>(null);
  const [flippingEdgeId, setFlippingEdgeId] = useState<string | null>(null);
  const [isUpdatingSession, setIsUpdatingSession] = useState(false);

  const latestTurnRef = useRef<HTMLDivElement | null>(null);
  const previousHistoryCountRef = useRef(history.length);

  useEffect(() => {
    if (!justSaved) return;
    const timer = window.setTimeout(() => setJustSaved(false), 2000);
    return () => window.clearTimeout(timer);
  }, [justSaved]);

  useEffect(() => {
    if (history.length > previousHistoryCountRef.current) {
      latestTurnRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }
    previousHistoryCountRef.current = history.length;
  }, [history.length]);

  const isRootNode = node.id === "system";
  const nameValue = draft.name ?? node.name;
  const descriptionValue = draft.description ?? node.description;
  const tagsValue = draft.tags ?? node.tags;
  const promptText = draft.prompt ?? node.prompt;

  const effectiveTags = useMemo(
    () => mergeTags(tagsValue, tagInput),
    [tagsValue, tagInput],
  );

  const trimmedName = nameValue.trim();
  const isDirty =
    trimmedName !== node.name ||
    descriptionValue !== node.description ||
    promptText !== node.prompt ||
    !tagsEqual(effectiveTags, node.tags);

  const canSave = isDirty && trimmedName.length > 0 && !isSaving;

  const commitTagInput = (): void => {
    const merged = mergeTags(tagsValue, tagInput);
    if (!tagsEqual(merged, tagsValue)) {
      setDraft((prev) => ({ ...prev, tags: merged }));
    }
    setTagInput("");
  };

  const handleRemoveTag = (tagToRemove: string): void => {
    setDraft((prev) => ({
      ...prev,
      tags: (prev.tags ?? node.tags).filter((tag) => tag !== tagToRemove),
    }));
  };

  const handleTagKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commitTagInput();
    } else if (
      event.key === "Backspace" &&
      tagInput.length === 0 &&
      tagsValue.length > 0
    ) {
      setDraft((prev) => ({
        ...prev,
        tags: (prev.tags ?? node.tags).slice(0, -1),
      }));
    }
  };

  const handleSave = async (): Promise<void> => {
    if (!canSave) return;
    setIsSaving(true);
    setJustSaved(false);
    const nextTags = effectiveTags;
    try {
      await updateNode(node.id, {
        name: trimmedName,
        description: descriptionValue,
        tags: nextTags,
        prompt: promptText,
      });
      if (useCockpitStore.getState().error === null) {
        setTagInput("");
        setDraft({});
        setJustSaved(true);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleRevert = (): void => {
    setTagInput("");
    setDraft({});
  };

  const handleFormKeyDown = (
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ): void => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void handleSave();
    }
  };

  const handleCreateChild = async (): Promise<void> => {
    if (isCreatingChild) return;
    setIsCreatingChild(true);
    try {
      const cleaned = childName.trim();
      await addChildNode(
        node.id,
        cleaned.length > 0 ? { name: cleaned } : undefined,
      );
      if (useCockpitStore.getState().error === null) {
        setChildName("");
        setIsAddingChild(false);
      }
    } finally {
      setIsCreatingChild(false);
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (isRootNode || isDeleting || isRunning) return;
    setIsDeleting(true);
    try {
      await deleteNode(node.id);
      if (useCockpitStore.getState().error === null) {
        setConfirmDeleteOpen(false);
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const handleIsolatedSessionChange = async (
    checked: boolean,
  ): Promise<void> => {
    if (isUpdatingSession) return;
    setIsUpdatingSession(true);
    try {
      await updateNode(node.id, { isolatedSession: checked });
    } finally {
      setIsUpdatingSession(false);
    }
  };

  const canSendPrompt =
    wsStatus === "connected" && promptText.trim().length > 0 && !isRunning;

  const handleSendPrompt = (): void => {
    if (!canSendPrompt) return;
    const sent = sendPrompt(node.id, promptText.trim(), node.isolatedSession);
    if (sent) {
      setDraft((prev) => withoutPromptDraft(prev));
    }
  };

  const handleFlipEdge = async (edgeId: string): Promise<void> => {
    if (deletingEdgeId !== null || flippingEdgeId !== null) return;
    setFlippingEdgeId(edgeId);
    try {
      await flipEdge(edgeId);
    } finally {
      setFlippingEdgeId(null);
    }
  };

  const handleDeleteEdge = async (edgeId: string): Promise<void> => {
    if (deletingEdgeId !== null || flippingEdgeId !== null) return;
    setDeletingEdgeId(edgeId);
    try {
      await deleteEdge(edgeId);
    } finally {
      setDeletingEdgeId(null);
    }
  };

  const handlePromptKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
  ): void => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      handleSendPrompt();
    }
  };

  const orderedHistory = useMemo(() => [...history].reverse(), [history]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Node Header & Quick Actions */}
      <div className="shrink-0 space-y-2.5 border-b border-border px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant={node.kind === "system" ? "default" : "secondary"}
                className="gap-1"
              >
                {node.kind === "system" ? (
                  <Layers className="size-3" />
                ) : (
                  <BoxIcon
                    size={12}
                    className="inline-flex items-center justify-center"
                    aria-hidden="true"
                  />
                )}
                {node.kind === "system" ? "System" : "Component"}
              </Badge>

              <Badge variant="outline" className="gap-1 text-muted-foreground">
                {node.createdBy === "agent" ? (
                  <Bot className="size-3" />
                ) : (
                  <User className="size-3" />
                )}
                {node.createdBy === "agent" ? "Agent" : "User"}
              </Badge>

              {isRunning && (
                <Badge
                  variant="outline"
                  className="gap-1 border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                >
                  <Loader2 className="size-3 animate-spin" />
                  Running
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
              <span className="truncate font-mono">{node.id}</span>
              {parentName && (
                <span className="truncate">
                  in <span className="font-medium text-foreground/80">{parentName}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="flex-1"
            onClick={() => setIsAddingChild((prev) => !prev)}
            disabled={isCreatingChild}
          >
            <Plus className="size-3.5" />
            Add Child Node
          </Button>

          <span
            title={
              isRootNode
                ? 'The root "system" node cannot be deleted'
                : isRunning
                  ? "Cannot delete a node while an agent prompt is running"
                  : "Delete this node (requires confirmation)"
            }
          >
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={isRootNode || isDeleting || isRunning}
              onClick={() => setConfirmDeleteOpen(true)}
              aria-label={
                isRootNode
                  ? "Root system node cannot be deleted"
                  : isRunning
                    ? "Cannot delete while prompt is running"
                    : "Delete node"
              }
            >
              {isDeleting ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
              Delete
            </Button>
          </span>
        </div>

        <Dialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
          <DialogContent className="sm:max-w-md" showCloseButton={!isDeleting}>
            <DialogHeader>
              <DialogTitle>Delete &ldquo;{node.name}&rdquo;?</DialogTitle>
              <DialogDescription>
                This permanently deletes committed node{" "}
                <span className="font-mono text-foreground">{node.id}</span> and
                all directly attached connections.
              </DialogDescription>
            </DialogHeader>
            {(descendantCount > 0 || dependentStagedCount > 0) && (
              <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
                {descendantCount > 0 && (
                  <p className="text-destructive">
                    •{" "}
                    <span className="font-semibold">
                      {descendantCount}
                    </span>{" "}
                    child/descendant node
                    {descendantCount === 1 ? "" : "s"} in this subtree will also
                    be permanently deleted.
                  </p>
                )}
                {dependentStagedCount > 0 && (
                  <p className="text-amber-700 dark:text-amber-300">
                    •{" "}
                    <span className="font-semibold">
                      {dependentStagedCount}
                    </span>{" "}
                    pending staged diff
                    {dependentStagedCount === 1 ? "" : "s"} referencing this
                    subtree will be discarded.
                  </p>
                )}
              </div>
            )}
            <DialogFooter>
              <DialogClose
                render={
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isDeleting}
                  />
                }
              >
                Cancel
              </DialogClose>
              <Button
                type="button"
                variant="destructive"
                disabled={isDeleting || isRunning}
                onClick={() => void handleDelete()}
              >
                {isDeleting ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Trash2 className="size-3.5" />
                )}
                Delete Node
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {isAddingChild && (
          <div className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 p-2">
            <Input
              value={childName}
              onChange={(event) => setChildName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleCreateChild();
                } else if (event.key === "Escape") {
                  setIsAddingChild(false);
                  setChildName("");
                }
              }}
              placeholder="New component name…"
              className="h-7 bg-background text-xs"
              autoFocus
              disabled={isCreatingChild}
            />
            <Button
              type="button"
              size="sm"
              onClick={() => void handleCreateChild()}
              disabled={isCreatingChild}
            >
              {isCreatingChild ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                "Add"
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                setIsAddingChild(false);
                setChildName("");
              }}
              aria-label="Cancel adding child node"
            >
              <X className="size-3.5" />
            </Button>
          </div>
        )}
      </div>

      {/* Scrollable Inspector Body */}
      <ScrollArea className="min-h-0 flex-1 overflow-hidden">
        <div className="min-w-0 space-y-5 p-4">
          {/* Editable Spec Form */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Architecture Spec
              </h3>
              {isDirty ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  <span className="size-1.5 rounded-full bg-amber-500" />
                  Unsaved
                </span>
              ) : justSaved ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  <Check className="size-3" />
                  Saved
                </span>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`node-name-${node.id}`}
                className="text-xs font-medium text-foreground"
              >
                Name
              </label>
              <Input
                id={`node-name-${node.id}`}
                value={nameValue}
                onChange={(event) =>
                  setDraft((prev) => ({ ...prev, name: event.target.value }))
                }
                onKeyDown={handleFormKeyDown}
                placeholder="Component or system name"
                aria-invalid={trimmedName.length === 0}
              />
              {trimmedName.length === 0 && (
                <p className="text-[11px] text-destructive">
                  Node name cannot be empty.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`node-description-${node.id}`}
                className="text-xs font-medium text-foreground"
              >
                Description / Architecture Spec
              </label>
              <Textarea
                id={`node-description-${node.id}`}
                value={descriptionValue}
                onChange={(event) =>
                  setDraft((prev) => ({
                    ...prev,
                    description: event.target.value,
                  }))
                }
                onKeyDown={handleFormKeyDown}
                placeholder="Describe responsibilities, interfaces, data flow, and constraints…"
                className="min-h-20 resize-y text-xs leading-relaxed"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`node-tags-${node.id}`}
                className="text-xs font-medium text-foreground"
              >
                Tags
              </label>
              {tagsValue.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {tagsValue.map((tag) => (
                    <Badge
                      key={tag}
                      variant="secondary"
                      className="gap-1 pr-1 text-[11px]"
                    >
                      <span>{tag}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveTag(tag)}
                        className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                        aria-label={`Remove tag ${tag}`}
                      >
                        <X className="size-2.5" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-1.5">
                <Input
                  id={`node-tags-${node.id}`}
                  value={tagInput}
                  onChange={(event) => setTagInput(event.target.value)}
                  onKeyDown={handleTagKeyDown}
                  placeholder="Add tags (comma or Enter)…"
                  className="text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={commitTagInput}
                  disabled={tagInput.trim().length === 0}
                >
                  Add
                </Button>
              </div>
            </div>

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
                    onClick={handleRevert}
                    disabled={isSaving}
                  >
                    <RotateCcw className="size-3.5" />
                    Revert
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleSave()}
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
          </section>

          <Separator />

          {/* Connections Section (Edge Labels) */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Link2 className="size-3.5" />
                Connections
              </h3>
              <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                {outgoingEdges.length + incomingEdges.length}
              </Badge>
            </div>

            {outgoingEdges.length === 0 && incomingEdges.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-center text-xs text-muted-foreground">
                No connections for this node yet.
              </div>
            ) : (
              <div className="space-y-3">
                <ConnectionListGroup
                  direction="outgoing"
                  edges={outgoingEdges}
                  nodesById={nodesById}
                  reverseRelationEdgeIds={reverseRelationEdgeIds}
                  deletingEdgeId={deletingEdgeId}
                  flippingEdgeId={flippingEdgeId}
                  onSelectNode={setSelectedNodeId}
                  onFlipEdge={handleFlipEdge}
                  onDeleteEdge={handleDeleteEdge}
                />
                <ConnectionListGroup
                  direction="incoming"
                  edges={incomingEdges}
                  nodesById={nodesById}
                  reverseRelationEdgeIds={reverseRelationEdgeIds}
                  deletingEdgeId={deletingEdgeId}
                  flippingEdgeId={flippingEdgeId}
                  onSelectNode={setSelectedNodeId}
                  onFlipEdge={handleFlipEdge}
                  onDeleteEdge={handleDeleteEdge}
                />
              </div>
            )}
          </section>

          <Separator />

          {/* Agent Prompting Section */}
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
                  htmlFor={`isolated-session-${node.id}`}
                  className="cursor-pointer text-xs font-medium text-foreground"
                >
                  Isolated Session
                </label>
                <p className="text-[11px] leading-snug text-muted-foreground">
                  {node.isolatedSession
                    ? "Dedicated agent memory scoped only to this node."
                    : "Shares project-wide agent memory across all nodes."}
                </p>
              </div>
              <Switch
                id={`isolated-session-${node.id}`}
                checked={node.isolatedSession}
                disabled={isUpdatingSession}
                onCheckedChange={(checked) =>
                  void handleIsolatedSessionChange(checked)
                }
                aria-label="Toggle isolated agent session"
              />
            </div>

            <div className="space-y-2">
              <Textarea
                value={promptText}
                onChange={(event) =>
                  setDraft((prev) => ({ ...prev, prompt: event.target.value }))
                }
                onKeyDown={handlePromptKeyDown}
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
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, prompt: "" }))
                      }
                    >
                      Clear
                    </Button>
                  )}
                  {isRunning && (
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={() =>
                        cancelPrompt(node.id, node.isolatedSession)
                      }
                    >
                      <Square className="size-3" />
                      Cancel
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleSendPrompt}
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

          {/* Live Activity & Prompt History */}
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
                    <PromptTurnCard entry={entry} nodeName={node.name} />
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </ScrollArea>
    </div>
  );
}

/**
 * Node inspector panel for editing architecture metadata, running agent prompts,
 * and streaming live activity for the selected canvas node.
 */
export function NodeInspector() {
  const activeProject = useCockpitStore((state) => state.activeProject);
  const selectedNodeId = useCockpitStore((state) => state.selectedNodeId);
  const runningNodeIds = useCockpitStore((state) => state.runningNodeIds);

  const selectedNode = useMemo(() => {
    if (!activeProject || !selectedNodeId) return null;
    return (
      activeProject.nodes.find((node) => node.id === selectedNodeId) ?? null
    );
  }, [activeProject, selectedNodeId]);

  const parentName = useMemo(() => {
    if (!activeProject || !selectedNode?.parentId) return null;
    const parent = activeProject.nodes.find(
      (candidate) => candidate.id === selectedNode.parentId,
    );
    return parent?.name ?? selectedNode.parentId;
  }, [activeProject, selectedNode]);

  const nodesById = useMemo(() => {
    const map = new Map<string, GraphNode>();
    if (!activeProject) return map;
    for (const candidate of activeProject.nodes) {
      map.set(candidate.id, candidate);
    }
    return map;
  }, [activeProject]);

  const { outgoingEdges, incomingEdges } = useMemo(() => {
    if (!activeProject || !selectedNode) {
      return { outgoingEdges: [] as GraphEdge[], incomingEdges: [] as GraphEdge[] };
    }
    const sortByKindThenLabel = (left: GraphEdge, right: GraphEdge): number => {
      if (left.kind !== right.kind) {
        return left.kind === "relation" ? -1 : 1;
      }
      return left.label.localeCompare(right.label);
    };
    const outgoing = activeProject.edges
      .filter((edge) => edge.source === selectedNode.id)
      .sort(sortByKindThenLabel);
    const incoming = activeProject.edges
      .filter((edge) => edge.target === selectedNode.id)
      .sort(sortByKindThenLabel);
    return { outgoingEdges: outgoing, incomingEdges: incoming };
  }, [activeProject, selectedNode]);

  const reverseRelationEdgeIds = useMemo(() => {
    const ids = new Set<string>();
    if (!activeProject) return ids;
    const relationPairs = new Set<string>();
    for (const edge of activeProject.edges) {
      if (edge.kind === "relation") {
        relationPairs.add(`${edge.source}->${edge.target}`);
      }
    }
    for (const edge of activeProject.edges) {
      if (
        edge.kind === "relation" &&
        relationPairs.has(`${edge.target}->${edge.source}`)
      ) {
        ids.add(edge.id);
      }
    }
    return ids;
  }, [activeProject]);

  const nodeHistory = useMemo(() => {
    if (!activeProject || !selectedNode) return [];
    return activeProject.promptHistory.filter(
      (entry) => entry.nodeId === selectedNode.id,
    );
  }, [activeProject, selectedNode]);

  const subtreeNodeIds = useMemo(() => {
    if (!activeProject || !selectedNode) return new Set<string>();
    return collectSubtreeNodeIds(
      activeProject.nodes,
      activeProject.edges,
      selectedNode.id,
    );
  }, [activeProject, selectedNode]);

  const descendantCount = Math.max(0, subtreeNodeIds.size - 1);

  const dependentStagedCount = useMemo(() => {
    if (!activeProject || !selectedNode) return 0;
    return countDependentStagedChanges(
      subtreeNodeIds,
      activeProject.edges,
      activeProject.stagedChanges,
    );
  }, [activeProject, selectedNode, subtreeNodeIds]);

  if (!selectedNode) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="flex size-10 items-center justify-center rounded-full border border-border bg-muted/50 text-muted-foreground">
          <MousePointerClick className="size-5" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">
            No node selected
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Select a node on the canvas to inspect, edit, or prompt it.
          </p>
        </div>
      </div>
    );
  }

  const isRunning =
    Boolean(runningNodeIds[selectedNode.id]) ||
    nodeHistory.some((entry) => entry.status === "running");

  return (
    <NodeInspectorEditor
      key={selectedNode.id}
      node={selectedNode}
      parentName={parentName}
      descendantCount={descendantCount}
      dependentStagedCount={dependentStagedCount}
      outgoingEdges={outgoingEdges}
      incomingEdges={incomingEdges}
      reverseRelationEdgeIds={reverseRelationEdgeIds}
      nodesById={nodesById}
      history={nodeHistory}
      isRunning={isRunning}
    />
  );
}
