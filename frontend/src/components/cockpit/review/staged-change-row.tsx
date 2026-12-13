import { memo, useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronRight,
  Loader2,
  Plus,
  Undo2,
} from "lucide-react";
import { computeUpdateDiffs, getOpGlyphMeta } from "@/lib/review-diff";
import { cn } from "@/lib/utils";
import type {
  StagedChangeTreeNode,
  StagedTreeBulkCommand,
} from "@/types/review";

interface StagedChangeRowProps {
  item: StagedChangeTreeNode;
  depth: number;
  autoExpandSingleRoot: boolean;
  nodeNameById: Map<string, string>;
  selectedNodeId: string | null;
  dependencyWarnings: Map<string, string>;
  updatingIds: Record<string, boolean>;
  bulkCommand: StagedTreeBulkCommand | null;
  onSelectTreeNode: (
    nodeId: string,
    hasChildren: boolean,
    isExpanding: boolean,
  ) => void;
  onAcceptGroup: (changeIds: string[]) => void;
  onToggleRejectGroup: (
    changeIds: string[],
    nextStatus: "rejected" | "pending",
  ) => void;
}

function StagedChangeRowInner({
  item,
  depth,
  autoExpandSingleRoot,
  nodeNameById,
  selectedNodeId,
  dependencyWarnings,
  updatingIds,
  bulkCommand,
  onSelectTreeNode,
  onAcceptGroup,
  onToggleRejectGroup,
}: StagedChangeRowProps) {
  const hasChildren = item.children.length > 0;
  const defaultOpen = hasChildren && depth === 0 && autoExpandSingleRoot;
  const [localToggle, setLocalToggle] = useState<{
    seq: number;
    open: boolean;
  }>({ seq: 0, open: defaultOpen });

  const primaryChange = item.primaryChange;
  const opMeta = primaryChange ? getOpGlyphMeta(primaryChange.op) : null;
  const isRejected = item.isAllRejected;
  const isSelected = selectedNodeId === item.nodeId;

  const updateDiffs = useMemo(
    () =>
      primaryChange?.op === "update_node"
        ? computeUpdateDiffs(primaryChange, nodeNameById)
        : [],
    [primaryChange, nodeNameById],
  );

  const warning = useMemo(() => {
    for (const change of item.selfChanges) {
      const found = dependencyWarnings.get(change.id);
      if (found) return found;
    }
    return null;
  }, [dependencyWarnings, item.selfChanges]);

  const hasLeafDetails =
    !hasChildren &&
    ((primaryChange?.op === "update_node" && updateDiffs.length > 0) ||
      Boolean(warning));
  const isExpandable = hasChildren || hasLeafDetails;

  const commandSeq = bulkCommand?.seq ?? 0;
  let open = defaultOpen;
  if (localToggle.seq === commandSeq) {
    open = localToggle.open;
  } else if (bulkCommand && hasChildren) {
    open =
      depth === 0
        ? bulkCommand.includeRoots
          ? bulkCommand.open
          : true
        : bulkCommand.open;
  }

  const acceptIds = useMemo(() => {
    if (isRejected) return item.allChangeIds;
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const change of item.selfChanges) {
      if (!seen.has(change.id)) {
        seen.add(change.id);
        ids.push(change.id);
      }
    }
    for (const id of item.pendingChangeIds) {
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    return ids;
  }, [isRejected, item.allChangeIds, item.pendingChangeIds, item.selfChanges]);

  const rejectIds = isRejected
    ? item.rejectedChangeIds
    : item.pendingChangeIds;

  const isUpdating = item.allChangeIds.some((id) => Boolean(updatingIds[id]));

  const handleRowClick = (): void => {
    if (isExpandable) {
      const nextOpen = !open;
      setLocalToggle({ seq: commandSeq, open: nextOpen });
      onSelectTreeNode(
        item.nodeId,
        hasChildren,
        hasChildren ? nextOpen : true,
      );
      return;
    }
    onSelectTreeNode(item.nodeId, false, true);
  };

  const handleAcceptClick = (): void => {
    if (acceptIds.length === 0) return;
    onAcceptGroup(acceptIds);
  };

  const handleToggleRejectClick = (): void => {
    if (rejectIds.length === 0) return;
    onToggleRejectGroup(rejectIds, isRejected ? "pending" : "rejected");
  };

  const acceptTitle =
    acceptIds.length > 1 ? `Accept subtree (${acceptIds.length})` : "Accept";
  const rejectTitle =
    rejectIds.length > 1 ? `Reject subtree (${rejectIds.length})` : "Reject";
  const restoreTitle =
    rejectIds.length > 1
      ? `Restore subtree (${rejectIds.length})`
      : "Restore";

  return (
    <div className="space-y-0.5">
      <div
        className={cn(
          "group/change-row flex h-7 items-center gap-1 rounded-md px-1 transition-colors",
          isSelected && !isRejected ? "bg-accent/70" : "hover:bg-muted/40",
        )}
      >
        <button
          type="button"
          onClick={handleRowClick}
          aria-expanded={isExpandable ? open : undefined}
          title={item.name}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
        >
          {isExpandable ? (
            <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
              <ChevronRight
                className={cn(
                  "size-3.5 transition-transform duration-150",
                  open && "rotate-90",
                )}
                aria-hidden="true"
              />
            </span>
          ) : (
            <span className="size-4 shrink-0" aria-hidden="true" />
          )}

          <span
            className={cn(
              "min-w-0 flex-1 truncate text-xs leading-snug",
              isRejected
                ? "text-muted-foreground/60 line-through"
                : isSelected
                  ? "font-semibold text-foreground"
                  : "font-medium text-foreground/90",
              !isRejected &&
                primaryChange?.op === "delete_node" &&
                "line-through",
            )}
          >
            {item.name}
          </span>

          {warning && !isRejected && (
            <AlertTriangle
              className="size-3 shrink-0 text-amber-600 dark:text-amber-400"
              aria-label={warning}
            />
          )}
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          {isUpdating ? (
            <span className="flex size-5 items-center justify-center text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            </span>
          ) : (
            <div
              className={cn(
                "items-center gap-0.5",
                isRejected
                  ? "flex"
                  : "hidden group-focus-within/change-row:flex group-hover/change-row:flex",
              )}
            >
              {acceptIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleAcceptClick}
                  aria-label={`${acceptTitle} ${item.name}`}
                  title={acceptTitle}
                  className={cn(
                    "size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                    isRejected
                      ? "hidden group-focus-within/change-row:flex group-hover/change-row:flex"
                      : "flex",
                  )}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                </button>
              )}

              {rejectIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleRejectClick}
                  aria-label={`${isRejected ? restoreTitle : rejectTitle} ${item.name}`}
                  title={isRejected ? restoreTitle : rejectTitle}
                  className="flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Undo2 className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {opMeta && (
            <span
              aria-label={opMeta.label}
              title={opMeta.label}
              className={cn(
                "w-4 shrink-0 text-center text-[11px] font-semibold leading-none select-none",
                isRejected ? "text-muted-foreground/45" : opMeta.className,
              )}
            >
              {opMeta.symbol}
            </span>
          )}
        </div>
      </div>

      {isExpandable && open && (
        <div className="pl-2.5">
          <div className="space-y-0.5 border-l border-border/70 pl-2">
            {primaryChange?.op === "update_node" &&
              updateDiffs.length > 0 && (
                <div className="space-y-1.5 py-1 pr-2 pl-1 text-xs leading-relaxed">
                  {updateDiffs.map((diff) => (
                    <div key={diff.key} className="space-y-0.5">
                      <div className="font-medium text-foreground">
                        {diff.label}
                      </div>
                      <div className="text-destructive/80 line-through wrap-break-word">
                        {diff.beforeText}
                      </div>
                      <div className="text-emerald-600 dark:text-emerald-400 wrap-break-word">
                        {diff.afterText}
                      </div>
                    </div>
                  ))}
                </div>
              )}

            {warning && (
              <div className="flex items-start gap-1.5 py-1 pr-2 pl-1 text-[11px] text-amber-700 dark:text-amber-300">
                <AlertTriangle
                  className="mt-0.5 size-3 shrink-0"
                  aria-hidden="true"
                />
                <span className="leading-snug">{warning}</span>
              </div>
            )}

            {item.children.map((child) => (
              <StagedChangeRow
                key={child.nodeId}
                item={child}
                depth={depth + 1}
                autoExpandSingleRoot={autoExpandSingleRoot}
                nodeNameById={nodeNameById}
                selectedNodeId={selectedNodeId}
                dependencyWarnings={dependencyWarnings}
                updatingIds={updatingIds}
                bulkCommand={bulkCommand}
                onSelectTreeNode={onSelectTreeNode}
                onAcceptGroup={onAcceptGroup}
                onToggleRejectGroup={onToggleRejectGroup}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export const StagedChangeRow = memo(StagedChangeRowInner);
StagedChangeRow.displayName = "StagedChangeRow";
