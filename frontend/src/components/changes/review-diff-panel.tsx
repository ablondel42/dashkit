import { useCallback, useMemo, useState } from "react";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  GitBranch,
  Loader2,
  Plus,
  Undo2,
} from "lucide-react";
import { HoverScrollArea } from "@/components/layout/hover-scroll-area";
import { StagedChangeRow } from "@/components/changes/staged-change-row";
import { resolveExplorerFocusPlan } from "@/lib/canvas/focus";
import { buildPreviewGraph } from "@/lib/layout/preview";
import { readTrimmedString } from "@/lib/payload";
import {
  buildStagedChangeTree,
  computeDependencyWarnings,
} from "@/lib/review-diff";
import { isNodeStagedChange } from "@/lib/staging";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { PreviewNode } from "@/types/layout";
import type { StagedTreeBulkCommand } from "@/types/review";

export function ReviewDiffPanel() {
  const projectNodes = useCockpitStore((state) => state.activeProject?.nodes);
  const projectEdges = useCockpitStore((state) => state.activeProject?.edges);
  const projectStaged = useCockpitStore(
    (state) => state.activeProject?.stagedChanges,
  );
  const selectedNodeId = useCockpitStore((state) => state.selectedNodeId);
  const architectureFocusNodeId = useCockpitStore(
    (state) => state.architectureFocusNodeId,
  );
  const acceptStagedChanges = useCockpitStore(
    (state) => state.acceptStagedChanges,
  );
  const setStagedChangesStatus = useCockpitStore(
    (state) => state.setStagedChangesStatus,
  );
  const applyStaged = useCockpitStore((state) => state.applyStaged);
  const discardStaged = useCockpitStore((state) => state.discardStaged);
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const setArchitectureFocusNodeId = useCockpitStore(
    (state) => state.setArchitectureFocusNodeId,
  );
  const setDiagramView = useCockpitStore((state) => state.setDiagramView);

  const [updatingIds, setUpdatingIds] = useState<Record<string, boolean>>({});
  const [isApplying, setIsApplying] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [nestedExpanded, setNestedExpanded] = useState(false);
  const [rootsExpanded, setRootsExpanded] = useState(false);
  const [bulkCommand, setBulkCommand] = useState<StagedTreeBulkCommand | null>(
    null,
  );

  const stagedChanges = useMemo(() => projectStaged ?? [], [projectStaged]);

  const nodeChanges = useMemo(
    () => stagedChanges.filter(isNodeStagedChange),
    [stagedChanges],
  );

  const hasApplicableEdges = useMemo(
    () =>
      stagedChanges.some(
        (change) => !isNodeStagedChange(change) && change.status !== "rejected",
      ),
    [stagedChanges],
  );

  const hasApplicableNodes = useMemo(
    () => nodeChanges.some((change) => change.status !== "rejected"),
    [nodeChanges],
  );

  const canApplyAll =
    hasApplicableNodes || (nodeChanges.length === 0 && hasApplicableEdges);

  const nodeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of projectNodes ?? []) {
      map.set(node.id, node.name);
    }
    for (const change of stagedChanges) {
      if (change.op === "create_node") {
        const stagedName = readTrimmedString(change.payload.name);
        if (stagedName) map.set(change.targetId, stagedName);
      } else if (
        (change.op === "update_node" || change.op === "delete_node") &&
        !map.has(change.targetId)
      ) {
        const beforeName = readTrimmedString(change.before?.name);
        if (beforeName) map.set(change.targetId, beforeName);
      }
    }
    return map;
  }, [projectNodes, stagedChanges]);

  const { previewNodeById, previewParentHasChildren } = useMemo(() => {
    const nodeMap = new Map<string, PreviewNode>();
    const parentSet = new Set<string>();
    if (!projectNodes || !projectEdges) {
      return {
        previewNodeById: nodeMap,
        previewParentHasChildren: parentSet,
      };
    }
    const preview = buildPreviewGraph(
      projectNodes,
      projectEdges,
      stagedChanges,
    );
    for (const node of preview.nodes) {
      if (node.ghostState === "deleted") continue;
      nodeMap.set(node.id, node);
      if (node.parentId) {
        parentSet.add(node.parentId);
      }
    }
    return {
      previewNodeById: nodeMap,
      previewParentHasChildren: parentSet,
    };
  }, [projectNodes, projectEdges, stagedChanges]);

  const tree = useMemo(
    () => buildStagedChangeTree(projectNodes ?? [], nodeChanges, nodeNameById),
    [projectNodes, nodeChanges, nodeNameById],
  );

  const dependencyWarnings = useMemo(
    () =>
      computeDependencyWarnings(
        projectNodes ?? [],
        stagedChanges,
        nodeNameById,
      ),
    [projectNodes, stagedChanges, nodeNameById],
  );

  const hasExpandableBranches = tree.hasNestedBranches || tree.hasRootBranches;
  const isAllExpanded = tree.hasNestedBranches
    ? nestedExpanded
    : tree.hasRootBranches
      ? rootsExpanded
      : false;

  const handleToggleAllTree = (): void => {
    if (!hasExpandableBranches) return;
    if (tree.hasNestedBranches) {
      const nextOpen = !nestedExpanded;
      setNestedExpanded(nextOpen);
      setBulkCommand((prev) => ({
        open: nextOpen,
        seq: (prev?.seq ?? 0) + 1,
        includeRoots: !tree.autoExpandSingleRoot,
      }));
      return;
    }
    const nextOpen = !rootsExpanded;
    setRootsExpanded(nextOpen);
    setBulkCommand((prev) => ({
      open: nextOpen,
      seq: (prev?.seq ?? 0) + 1,
      includeRoots: true,
    }));
  };

  const handleToggleRejectGroup = useCallback(
    (changeIds: string[], status: "rejected" | "pending"): void => {
      if (changeIds.length === 0) return;
      setUpdatingIds((prev) => {
        const next = { ...prev };
        for (const id of changeIds) next[id] = true;
        return next;
      });
      void setStagedChangesStatus(changeIds, status).finally(() => {
        setUpdatingIds((prev) => {
          const next = { ...prev };
          for (const id of changeIds) delete next[id];
          return next;
        });
      });
    },
    [setStagedChangesStatus],
  );

  const handleAcceptGroup = useCallback(
    (changeIds: string[]): void => {
      if (isApplying || isDiscarding || changeIds.length === 0) return;
      setUpdatingIds((prev) => {
        const next = { ...prev };
        for (const id of changeIds) next[id] = true;
        return next;
      });
      void acceptStagedChanges(changeIds).finally(() => {
        setUpdatingIds((prev) => {
          const next = { ...prev };
          for (const id of changeIds) delete next[id];
          return next;
        });
      });
    },
    [acceptStagedChanges, isApplying, isDiscarding],
  );

  const handleApply = (): void => {
    if (isApplying || isDiscarding) return;
    setIsApplying(true);
    void applyStaged().finally(() => {
      setIsApplying(false);
    });
  };

  const handleDiscard = (): void => {
    if (isApplying || isDiscarding || stagedChanges.length === 0) return;
    setIsDiscarding(true);
    void discardStaged().finally(() => {
      setIsDiscarding(false);
    });
  };

  const handleSelectTreeNode = useCallback(
    (nodeId: string, hasTreeChildren: boolean, isExpanding: boolean): void => {
      const target = previewNodeById.get(nodeId);
      if (!target) return;
      const hasPreviewChildren =
        hasTreeChildren || previewParentHasChildren.has(nodeId);
      const effectiveExpanding = hasTreeChildren
        ? isExpanding
        : hasPreviewChildren
          ? architectureFocusNodeId !== target.id
          : true;
      const plan = resolveExplorerFocusPlan(
        target,
        hasPreviewChildren,
        effectiveExpanding,
      );
      if (useCockpitStore.getState().diagramView !== "architecture") {
        setDiagramView("architecture");
      }
      setArchitectureFocusNodeId(plan.architectureFocusNodeId);
      setSelectedNodeId(plan.selectedNodeId, {
        focusCanvas: plan.focusCanvas,
      });
    },
    [
      architectureFocusNodeId,
      previewNodeById,
      previewParentHasChildren,
      setArchitectureFocusNodeId,
      setDiagramView,
      setSelectedNodeId,
    ],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex min-h-12.25 shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2">
        <h2 className="text-sm font-semibold text-foreground">Changes</h2>

        {stagedChanges.length > 0 && (
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              disabled={!canApplyAll || isApplying || isDiscarding}
              onClick={handleApply}
              title="Accept all"
              aria-label="Accept all changes"
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isApplying ? (
                <Loader2
                  className="size-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Plus
                  className="size-4"
                  aria-hidden="true"
                />
              )}
            </button>

            <button
              type="button"
              disabled={isApplying || isDiscarding}
              onClick={handleDiscard}
              title="Discard all"
              aria-label="Discard all changes"
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isDiscarding ? (
                <Loader2
                  className="size-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Undo2
                  className="size-4"
                  aria-hidden="true"
                />
              )}
            </button>

            {hasExpandableBranches && (
              <button
                type="button"
                onClick={handleToggleAllTree}
                title={isAllExpanded ? "Collapse all" : "Expand all"}
                aria-label={
                  isAllExpanded
                    ? "Collapse all staged subtrees"
                    : "Expand all staged subtrees"
                }
                className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {isAllExpanded ? (
                  <ChevronsDownUp
                    className="size-4"
                    aria-hidden="true"
                  />
                ) : (
                  <ChevronsUpDown
                    className="size-4"
                    aria-hidden="true"
                  />
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {nodeChanges.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground">
            <GitBranch className="size-5" />
          </div>
          {stagedChanges.length === 0 ? (
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                No pending changes
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Components will stream here for review
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                No node changes
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Only connection updates are staged. Apply or discard them above.
              </p>
            </div>
          )}
        </div>
      ) : (
        <HoverScrollArea className="min-h-0 flex-1 overflow-hidden">
          <div className="space-y-0.5 p-3">
            {tree.roots.map((root) => (
              <StagedChangeRow
                key={root.nodeId}
                item={root}
                depth={0}
                autoExpandSingleRoot={tree.autoExpandSingleRoot}
                nodeNameById={nodeNameById}
                selectedNodeId={selectedNodeId}
                dependencyWarnings={dependencyWarnings}
                updatingIds={updatingIds}
                bulkCommand={bulkCommand}
                onSelectTreeNode={handleSelectTreeNode}
                onAcceptGroup={handleAcceptGroup}
                onToggleRejectGroup={handleToggleRejectGroup}
              />
            ))}
          </div>
        </HoverScrollArea>
      )}
    </div>
  );
}
