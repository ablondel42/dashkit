/** Pre-canvas staging review panel with Ghost Preview, diffs, and apply/discard controls. */

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCheck,
  Eye,
  EyeOff,
  GitCompareArrows,
  Loader2,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type {
  ApplyStagedMode,
  GraphNode,
  StagedChange,
  StagedOp,
  StagedStatus,
} from "@/types/cockpit";

interface FieldDiffEntry {
  key: string;
  label: string;
  beforeText: string;
  afterText: string;
}

interface ApplyFeedback {
  appliedCount: number;
  skippedCount: number;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function readRecordField(
  record: Record<string, unknown> | null,
  camelKey: string,
  snakeKey?: string,
): { present: boolean; value: unknown } {
  if (!record) return { present: false, value: undefined };
  if (camelKey in record) {
    return { present: true, value: record[camelKey] };
  }
  if (snakeKey && snakeKey in record) {
    return { present: true, value: record[snakeKey] };
  }
  return { present: false, value: undefined };
}

function formatNodeReference(
  nodeId: unknown,
  nodeNameById: Map<string, string>,
): string {
  const id = readString(nodeId);
  if (!id) return "(none)";
  const name = nodeNameById.get(id);
  return name && name !== id ? `${name} (${id})` : id;
}

function formatDiffValue(
  key: string,
  value: unknown,
  nodeNameById: Map<string, string>,
): string {
  if (key === "tags") {
    const tags = readStringArray(value);
    return tags.length > 0 ? tags.join(", ") : "(none)";
  }
  if (key === "parentId") {
    return formatNodeReference(value, nodeNameById);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "string") {
    return value.trim().length > 0 ? value : "(empty)";
  }
  if (value === null || value === undefined) {
    return "(none)";
  }
  return String(value);
}

function computeUpdateDiffs(
  change: StagedChange,
  nodeNameById: Map<string, string>,
): FieldDiffEntry[] {
  const specs: Array<{ key: string; snakeKey?: string; label: string }> = [
    { key: "name", label: "Name" },
    { key: "description", label: "Description" },
    { key: "tags", label: "Tags" },
    { key: "parentId", snakeKey: "parent_id", label: "Parent" },
    { key: "prompt", label: "Prompt" },
    { key: "kind", label: "Kind" },
    {
      key: "isolatedSession",
      snakeKey: "isolated_session",
      label: "Isolated Session",
    },
  ];

  const entries: FieldDiffEntry[] = [];
  for (const spec of specs) {
    const afterField = readRecordField(change.payload, spec.key, spec.snakeKey);
    if (!afterField.present) continue;
    const beforeField = readRecordField(change.before, spec.key, spec.snakeKey);
    const beforeText = formatDiffValue(
      spec.key,
      beforeField.value,
      nodeNameById,
    );
    const afterText = formatDiffValue(spec.key, afterField.value, nodeNameById);
    if (beforeField.present && beforeText === afterText) continue;
    entries.push({
      key: spec.key,
      label: spec.label,
      beforeText,
      afterText,
    });
  }
  return entries;
}

function getOpBadgeMeta(op: StagedOp): { label: string; className: string } {
  switch (op) {
    case "create_node":
      return {
        label: "+ Node",
        className:
          "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      };
    case "update_node":
      return {
        label: "~ Node",
        className:
          "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      };
    case "delete_node":
      return {
        label: "- Node",
        className: "border-destructive/30 bg-destructive/10 text-destructive",
      };
    case "create_edge":
      return {
        label: "+ Edge",
        className:
          "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
      };
    case "delete_edge":
      return {
        label: "- Edge",
        className: "border-destructive/30 bg-destructive/10 text-destructive",
      };
  }
}

function computeDependencyWarnings(
  committedNodes: GraphNode[],
  stagedChanges: StagedChange[],
  nodeNameById: Map<string, string>,
): Map<string, string> {
  const warnings = new Map<string, string>();
  const committedIds = new Set(committedNodes.map((node) => node.id));
  const rejectedCreateIds = new Set<string>();
  const activeCreateIds = new Set<string>();
  const activeDeleteIds = new Set<string>();

  for (const change of stagedChanges) {
    if (change.op === "create_node") {
      if (change.status === "rejected") {
        rejectedCreateIds.add(change.targetId);
      } else {
        activeCreateIds.add(change.targetId);
      }
    } else if (
      change.op === "delete_node" &&
      change.status !== "rejected" &&
      change.targetId !== "system"
    ) {
      activeDeleteIds.add(change.targetId);
    }
  }

  if (activeDeleteIds.size > 0) {
    let deleteChanged = true;
    while (deleteChanged) {
      deleteChanged = false;
      for (const node of committedNodes) {
        if (
          node.id !== "system" &&
          node.parentId &&
          activeDeleteIds.has(node.parentId) &&
          !activeDeleteIds.has(node.id)
        ) {
          activeDeleteIds.add(node.id);
          deleteChanged = true;
        }
      }
      for (const change of stagedChanges) {
        if (change.status === "rejected" || change.op !== "create_node") continue;
        const parentField = readRecordField(change.payload, "parentId", "parent_id");
        const parentId = readString(parentField.value);
        if (
          change.targetId !== "system" &&
          parentId &&
          activeDeleteIds.has(parentId) &&
          !activeDeleteIds.has(change.targetId)
        ) {
          activeDeleteIds.add(change.targetId);
          deleteChanged = true;
        }
      }
    }
  }

  const formatLabel = (id: string): string => {
    const name = nodeNameById.get(id);
    return name && name !== id ? `"${name}" (${id})` : `"${id}"`;
  };

  const describeMissingEndpoint = (id: string | null): string | null => {
    if (!id) return "missing endpoint";
    if (
      rejectedCreateIds.has(id) &&
      !committedIds.has(id) &&
      !activeCreateIds.has(id)
    ) {
      return `${formatLabel(id)} creation is rejected`;
    }
    if (activeDeleteIds.has(id)) {
      return `${formatLabel(id)} is staged for deletion`;
    }
    if (!committedIds.has(id) && !activeCreateIds.has(id)) {
      return `${formatLabel(id)} does not exist`;
    }
    return null;
  };

  for (const change of stagedChanges) {
    if (change.status === "rejected") continue;

    if (change.op === "create_node") {
      const parentField = readRecordField(
        change.payload,
        "parentId",
        "parent_id",
      );
      const parentId = readString(parentField.value);
      if (parentField.present && parentId) {
        const parentIssue = describeMissingEndpoint(parentId);
        if (parentIssue) {
          warnings.set(
            change.id,
            `Will be skipped on apply: parent ${parentIssue}.`,
          );
        }
      }
    } else if (change.op === "create_edge") {
      const source = readString(change.payload.source);
      const target = readString(change.payload.target);
      const reasons: string[] = [];
      const sourceIssue = describeMissingEndpoint(source);
      if (sourceIssue) reasons.push(sourceIssue);
      const targetIssue = describeMissingEndpoint(target);
      if (targetIssue && targetIssue !== sourceIssue) {
        reasons.push(targetIssue);
      }
      if (reasons.length > 0) {
        warnings.set(
          change.id,
          `Will be skipped on apply: ${reasons.join("; ")}.`,
        );
      }
    } else if (change.op === "update_node") {
      const targetIssue = describeMissingEndpoint(change.targetId);
      if (targetIssue) {
        warnings.set(change.id, `Will be skipped on apply: ${targetIssue}.`);
        continue;
      }
      const parentField = readRecordField(
        change.payload,
        "parentId",
        "parent_id",
      );
      const parentId = readString(parentField.value);
      if (parentField.present && parentId) {
        const parentIssue = describeMissingEndpoint(parentId);
        if (parentIssue) {
          warnings.set(
            change.id,
            `Will be skipped on apply: parent ${parentIssue}.`,
          );
        }
      }
    } else if (change.op === "delete_node" && change.targetId === "system") {
      warnings.set(
        change.id,
        'Will be skipped on apply: root "system" node cannot be deleted.',
      );
    }
  }

  return warnings;
}

interface StagedChangeCardProps {
  change: StagedChange;
  nodeNameById: Map<string, string>;
  warning: string | null;
  isUpdating: boolean;
  onSelectSourceNode: (nodeId: string) => void;
  onSetStatus: (changeId: string, status: StagedStatus) => void;
}

function StagedChangeCard({
  change,
  nodeNameById,
  warning,
  isUpdating,
  onSelectSourceNode,
  onSetStatus,
}: StagedChangeCardProps) {
  const opMeta = getOpBadgeMeta(change.op);
  const isAccepted = change.status === "accepted";
  const isRejected = change.status === "rejected";

  const isEdgeOp =
    change.op === "create_edge" || change.op === "delete_edge";
  const edgeRecord =
    change.op === "create_edge" ? change.payload : change.before;
  const edgeSource = readString(edgeRecord?.source);
  const edgeTarget = readString(edgeRecord?.target);
  const edgeLabel = readString(edgeRecord?.label);
  const edgeKind =
    edgeRecord?.kind === "hierarchy" ? "hierarchy" : "relation";

  const nodeTitle =
    readString(change.payload.name) ??
    readString(change.before?.name) ??
    nodeNameById.get(change.targetId) ??
    change.targetId;

  const sourceNodeLabel = change.sourceNodeId
    ? (nodeNameById.get(change.sourceNodeId) ?? change.sourceNodeId)
    : null;

  const updateDiffs = useMemo(
    () =>
      change.op === "update_node"
        ? computeUpdateDiffs(change, nodeNameById)
        : [],
    [change, nodeNameById],
  );

  const createdDescription =
    change.op === "create_node" ? readString(change.payload.description) : null;
  const createdParent =
    change.op === "create_node"
      ? readString(
          readRecordField(change.payload, "parentId", "parent_id").value,
        )
      : null;
  const createdTags =
    change.op === "create_node" ? readStringArray(change.payload.tags) : [];
  const deletedDescription =
    change.op === "delete_node" ? readString(change.before?.description) : null;

  return (
    <div
      className={cn(
        "space-y-2.5 rounded-lg border p-3 transition-colors",
        isRejected
          ? "border-dashed border-border bg-muted/25 opacity-65"
          : isAccepted
            ? "border-emerald-500/40 bg-emerald-500/[0.04]"
            : "border-border bg-background/70",
      )}
    >
      {/* Top Badges & Target */}
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant="outline"
              className={cn("h-5 px-1.5 font-mono text-[10px]", opMeta.className)}
            >
              {opMeta.label}
            </Badge>

            {isEdgeOp && (
              <Badge
                variant="secondary"
                className="h-5 px-1.5 text-[10px] capitalize"
              >
                {edgeKind}
              </Badge>
            )}

            {isAccepted && (
              <Badge
                variant="outline"
                className="h-5 border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
              >
                Accepted
              </Badge>
            )}
            {isRejected && (
              <Badge
                variant="outline"
                className="h-5 border-destructive/30 bg-destructive/10 px-1.5 text-[10px] text-destructive"
              >
                Rejected
              </Badge>
            )}
          </div>

          {change.sourceNodeId && sourceNodeLabel && (
            <button
              type="button"
              onClick={() => onSelectSourceNode(change.sourceNodeId!)}
              className="max-w-[140px] truncate rounded px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              title={`Proposed from node ${sourceNodeLabel} (${change.sourceNodeId})`}
            >
              from <span className="font-medium">{sourceNodeLabel}</span>
            </button>
          )}
        </div>

        {isEdgeOp && edgeSource && edgeTarget ? (
          <div className="space-y-0.5 pt-0.5">
            <div className="flex flex-wrap items-center gap-1 text-xs font-medium text-foreground">
              <span className="truncate">
                {nodeNameById.get(edgeSource) ?? edgeSource}
              </span>
              <ArrowRight className="size-3 shrink-0 text-muted-foreground" />
              <span className="truncate">
                {nodeNameById.get(edgeTarget) ?? edgeTarget}
              </span>
              {edgeLabel && (
                <Badge
                  variant="outline"
                  className="ml-1 h-4 px-1.5 text-[10px] font-normal text-muted-foreground"
                >
                  {edgeLabel}
                </Badge>
              )}
            </div>
            <div className="truncate font-mono text-[10px] text-muted-foreground">
              {change.targetId}
            </div>
          </div>
        ) : (
          <div className="flex items-baseline justify-between gap-2 pt-0.5">
            <span
              className={cn(
                "truncate text-xs font-semibold text-foreground",
                isRejected && "line-through",
              )}
            >
              {nodeTitle}
            </span>
            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
              {change.targetId}
            </span>
          </div>
        )}
      </div>

      {/* Agent Rationale / Summary */}
      {change.summary.trim().length > 0 && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {change.summary}
        </p>
      )}

      {/* Operation-specific Details */}
      {change.op === "create_node" &&
        (createdDescription || createdParent || createdTags.length > 0) && (
          <div className="space-y-1.5 rounded-md border border-border/70 bg-muted/30 p-2 text-[11px]">
            {createdParent && (
              <div className="text-muted-foreground">
                Parent:{" "}
                <span className="font-medium text-foreground">
                  {nodeNameById.get(createdParent) ?? createdParent}
                </span>
              </div>
            )}
            {createdDescription && (
              <p className="line-clamp-3 leading-snug text-foreground/90">
                {createdDescription}
              </p>
            )}
            {createdTags.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {createdTags.slice(0, 5).map((tag) => (
                  <Badge
                    key={tag}
                    variant="secondary"
                    className="h-4 px-1.5 text-[10px]"
                  >
                    {tag}
                  </Badge>
                ))}
                {createdTags.length > 5 && (
                  <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                    +{createdTags.length - 5}
                  </Badge>
                )}
              </div>
            )}
          </div>
        )}

      {change.op === "delete_node" && deletedDescription && (
        <div className="rounded-md border border-destructive/20 bg-destructive/[0.04] p-2 text-[11px] text-muted-foreground">
          <p className="line-clamp-2">{deletedDescription}</p>
        </div>
      )}

      {change.op === "update_node" && updateDiffs.length > 0 && (
        <div className="space-y-1.5 rounded-md border border-border/80 bg-muted/30 p-2">
          {updateDiffs.map((diff) => (
            <div key={diff.key} className="space-y-1 text-[11px]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {diff.label}
              </div>
              <div className="grid gap-1">
                <div className="rounded bg-destructive/10 px-1.5 py-0.5 text-destructive line-through break-words">
                  {diff.beforeText}
                </div>
                <div className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300 break-words">
                  {diff.afterText}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Dependency / Skip Warning */}
      {warning && (
        <div className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span className="leading-snug">{warning}</span>
        </div>
      )}

      {/* Accept / Reject Controls */}
      <div className="flex items-center justify-end gap-1.5 pt-0.5">
        <Button
          type="button"
          size="xs"
          variant={isAccepted ? "default" : "outline"}
          disabled={isUpdating}
          onClick={() =>
            onSetStatus(change.id, isAccepted ? "pending" : "accepted")
          }
          className={cn(
            isAccepted &&
              "bg-emerald-600 text-white hover:bg-emerald-600/90 dark:bg-emerald-600 dark:hover:bg-emerald-600/90",
          )}
        >
          <Check className="size-3" />
          {isAccepted ? "Accepted" : "Accept"}
        </Button>

        <Button
          type="button"
          size="xs"
          variant={isRejected ? "destructive" : "outline"}
          disabled={isUpdating}
          onClick={() =>
            onSetStatus(change.id, isRejected ? "pending" : "rejected")
          }
        >
          <X className="size-3" />
          {isRejected ? "Rejected" : "Reject"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Review diff panel for toggling Ghost Preview, inspecting staged MCP graph proposals,
 * accepting/rejecting individual items, and applying or discarding changes.
 */
export function ReviewDiffPanel() {
  const activeProject = useCockpitStore((state) => state.activeProject);
  const storeError = useCockpitStore((state) => state.error);
  const ghostPreview = useCockpitStore((state) => state.ghostPreview);
  const setGhostPreview = useCockpitStore((state) => state.setGhostPreview);
  const setStagedStatus = useCockpitStore((state) => state.setStagedStatus);
  const applyStaged = useCockpitStore((state) => state.applyStaged);
  const discardStaged = useCockpitStore((state) => state.discardStaged);
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const setActiveTab = useCockpitStore((state) => state.setActiveTab);

  const [updatingIds, setUpdatingIds] = useState<Record<string, boolean>>({});
  const [isApplying, setIsApplying] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [applyFeedback, setApplyFeedback] = useState<ApplyFeedback | null>(
    null,
  );

  const stagedChanges = useMemo(
    () => activeProject?.stagedChanges ?? [],
    [activeProject?.stagedChanges],
  );

  const counts = useMemo(() => {
    let pending = 0;
    let accepted = 0;
    let rejected = 0;
    for (const change of stagedChanges) {
      if (change.status === "pending") pending += 1;
      else if (change.status === "accepted") accepted += 1;
      else rejected += 1;
    }
    return { pending, accepted, rejected, applicable: pending + accepted };
  }, [stagedChanges]);

  const nodeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of activeProject?.nodes ?? []) {
      map.set(node.id, node.name);
    }
    for (const change of stagedChanges) {
      if (change.op === "create_node") {
        const stagedName = readString(change.payload.name);
        if (stagedName) map.set(change.targetId, stagedName);
      } else if (
        (change.op === "update_node" || change.op === "delete_node") &&
        !map.has(change.targetId)
      ) {
        const beforeName = readString(change.before?.name);
        if (beforeName) map.set(change.targetId, beforeName);
      }
    }
    return map;
  }, [activeProject?.nodes, stagedChanges]);

  const dependencyWarnings = useMemo(
    () =>
      computeDependencyWarnings(
        activeProject?.nodes ?? [],
        stagedChanges,
        nodeNameById,
      ),
    [activeProject?.nodes, stagedChanges, nodeNameById],
  );

  const handleSetStatus = async (
    changeId: string,
    status: StagedStatus,
  ): Promise<void> => {
    setApplyFeedback(null);
    setUpdatingIds((prev) => ({ ...prev, [changeId]: true }));
    try {
      await setStagedStatus(changeId, status);
    } finally {
      setUpdatingIds((prev) => {
        const next = { ...prev };
        delete next[changeId];
        return next;
      });
    }
  };

  const handleApply = async (mode: ApplyStagedMode): Promise<void> => {
    if (isApplying || isDiscarding) return;
    setIsApplying(true);
    setApplyFeedback(null);
    try {
      const result = await applyStaged(mode);
      if (result) {
        setApplyFeedback({
          appliedCount: result.appliedIds.length,
          skippedCount: result.skippedIds.length,
        });
      }
    } finally {
      setIsApplying(false);
    }
  };

  const handleDiscard = async (): Promise<void> => {
    if (isApplying || isDiscarding || stagedChanges.length === 0) return;
    setIsDiscarding(true);
    setApplyFeedback(null);
    try {
      await discardStaged();
    } finally {
      setIsDiscarding(false);
    }
  };

  const handleSelectSourceNode = (nodeId: string): void => {
    setSelectedNodeId(nodeId);
    setActiveTab("inspector");
  };

  const primaryApplyLabel =
    counts.accepted > 0 && counts.pending === 0
      ? `Apply Accepted (${counts.accepted})`
      : `Apply Changes (${counts.applicable})`;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Header Controls */}
      <div className="shrink-0 space-y-3 border-b border-border px-4 py-3">
        {/* Ghost Preview Switch */}
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            {ghostPreview ? (
              <Eye className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <EyeOff className="size-4 shrink-0 text-muted-foreground" />
            )}
            <div className="min-w-0">
              <label
                htmlFor="ghost-preview-switch"
                className="block cursor-pointer text-xs font-medium text-foreground"
              >
                Ghost Preview
              </label>
              <p className="truncate text-[11px] text-muted-foreground">
                Preview dashed nodes &amp; edges on canvas
              </p>
            </div>
          </div>
          <Switch
            id="ghost-preview-switch"
            checked={ghostPreview}
            onCheckedChange={(checked) => setGhostPreview(checked)}
            aria-label="Toggle Ghost Preview on canvas"
          />
        </div>

        {/* Summary Counts */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <Badge
            variant="outline"
            className={cn(
              "h-5 px-2 text-[10px]",
              counts.pending > 0
                ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                : "text-muted-foreground",
            )}
          >
            {counts.pending} pending
          </Badge>
          <Badge
            variant="outline"
            className={cn(
              "h-5 px-2 text-[10px]",
              counts.accepted > 0
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "text-muted-foreground",
            )}
          >
            {counts.accepted} accepted
          </Badge>
          <Badge
            variant="outline"
            className={cn(
              "h-5 px-2 text-[10px]",
              counts.rejected > 0
                ? "border-destructive/30 bg-destructive/10 text-destructive"
                : "text-muted-foreground",
            )}
          >
            {counts.rejected} rejected
          </Badge>
        </div>

        {/* Bulk Apply / Discard Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            className="flex-1"
            disabled={counts.applicable === 0 || isApplying || isDiscarding}
            onClick={() => void handleApply("all_non_rejected")}
          >
            {isApplying ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <CheckCheck className="size-3.5" />
            )}
            {primaryApplyLabel}
          </Button>

          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={stagedChanges.length === 0 || isApplying || isDiscarding}
            onClick={() => void handleDiscard()}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            {isDiscarding ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Trash2 className="size-3.5" />
            )}
            Discard All
          </Button>
        </div>

        {counts.accepted > 0 && counts.pending > 0 && (
          <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
            <span>Only commit explicitly accepted items?</span>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={isApplying || isDiscarding}
              onClick={() => void handleApply("accepted_only")}
            >
              Apply Accepted Only ({counts.accepted})
            </Button>
          </div>
        )}

        {applyFeedback && (
          <div
            className={cn(
              "flex items-start justify-between gap-2 rounded-md border px-2.5 py-2 text-[11px]",
              applyFeedback.skippedCount > 0
                ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
            )}
          >
            <span>
              Applied {applyFeedback.appliedCount} change
              {applyFeedback.appliedCount === 1 ? "" : "s"}
              {applyFeedback.skippedCount > 0
                ? `; skipped ${applyFeedback.skippedCount} due to missing or rejected dependencies.`
                : "."}
            </span>
            <button
              type="button"
              onClick={() => setApplyFeedback(null)}
              className="rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
              aria-label="Dismiss apply summary"
            >
              <X className="size-3" />
            </button>
          </div>
        )}

        {storeError && (
          <div className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span className="break-words">{storeError}</span>
          </div>
        )}
      </div>

      {/* Diff List or Empty State */}
      {stagedChanges.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-full border border-border bg-muted/50 text-muted-foreground">
            <GitCompareArrows className="size-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">
              No staged changes
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Agent MCP graph proposals will stream here for review and Ghost
              Preview before modifying your committed architecture.
            </p>
          </div>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1 overflow-hidden">
          <div className="space-y-2.5 p-4">
            {dependencyWarnings.size > 0 && (
              <>
                <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    {dependencyWarnings.size} staged item
                    {dependencyWarnings.size === 1 ? "" : "s"} will be skipped
                    on apply due to rejected or deleted dependencies.
                  </span>
                </div>
                <Separator />
              </>
            )}

            {stagedChanges.map((change) => (
              <StagedChangeCard
                key={change.id}
                change={change}
                nodeNameById={nodeNameById}
                warning={dependencyWarnings.get(change.id) ?? null}
                isUpdating={Boolean(updatingIds[change.id])}
                onSelectSourceNode={handleSelectSourceNode}
                onSetStatus={(changeId, status) =>
                  void handleSetStatus(changeId, status)
                }
              />
            ))}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
