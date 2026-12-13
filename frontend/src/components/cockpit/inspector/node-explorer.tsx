import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import type { PreviewNode } from "@/types/layout";

interface NodeExplorerProps {
  nodes: PreviewNode[];
  selectedNodeId: string;
  focusedNodeId: string | null;
  expandedAll: boolean;
  onSelectNode: (
    node: PreviewNode,
    hasChildren: boolean,
    isExpanding: boolean,
  ) => void;
  onToggleAll?: (expanded: boolean) => void;
}

interface NodeExplorerTree {
  roots: PreviewNode[];
  childrenByParent: Map<string, PreviewNode[]>;
  parentById: Map<string, string>;
  branchIds: Set<string>;
  activeCount: number;
  hasRootBranches: boolean;
  hasNestedBranches: boolean;
}

function compareNodesByName(left: PreviewNode, right: PreviewNode): number {
  const nameDiff = left.name.localeCompare(right.name);
  if (nameDiff !== 0) return nameDiff;
  return left.id.localeCompare(right.id);
}

function buildNodeExplorerTree(nodes: PreviewNode[]): NodeExplorerTree {
  const activeNodes = nodes.filter((node) => node.ghostState !== "deleted");
  const activeById = new Map<string, PreviewNode>();
  for (const node of activeNodes) {
    activeById.set(node.id, node);
  }

  const childrenByParent = new Map<string, PreviewNode[]>();
  const parentById = new Map<string, string>();
  const roots: PreviewNode[] = [];

  for (const node of activeNodes) {
    const parentId = node.parentId?.trim() || null;
    if (parentId && parentId !== node.id && activeById.has(parentId)) {
      parentById.set(node.id, parentId);
      const bucket = childrenByParent.get(parentId);
      if (bucket) {
        bucket.push(node);
      } else {
        childrenByParent.set(parentId, [node]);
      }
    } else {
      roots.push(node);
    }
  }

  const branchIds = new Set<string>();
  for (const [parentId, bucket] of childrenByParent) {
    bucket.sort(compareNodesByName);
    if (bucket.length > 0) {
      branchIds.add(parentId);
    }
  }

  roots.sort((left, right) => {
    const leftIsTrueRoot = left.parentId === null ? 0 : 1;
    const rightIsTrueRoot = right.parentId === null ? 0 : 1;
    if (leftIsTrueRoot !== rightIsTrueRoot) {
      return leftIsTrueRoot - rightIsTrueRoot;
    }
    return compareNodesByName(left, right);
  });

  const hasRootBranches = roots.some(
    (root) => (childrenByParent.get(root.id)?.length ?? 0) > 0,
  );

  let hasNestedBranches = false;
  const visited = new Set<string>();
  const stack: Array<{ node: PreviewNode; depth: number }> = roots.map(
    (node) => ({ node, depth: 0 }),
  );
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (visited.has(current.node.id)) continue;
    visited.add(current.node.id);
    const children = childrenByParent.get(current.node.id) ?? [];
    if (current.depth >= 1 && children.length > 0) {
      hasNestedBranches = true;
    }
    for (const child of children) {
      if (!visited.has(child.id)) {
        stack.push({ node: child, depth: current.depth + 1 });
      }
    }
  }

  return {
    roots,
    childrenByParent,
    parentById,
    branchIds,
    activeCount: activeNodes.length,
    hasRootBranches,
    hasNestedBranches,
  };
}

function computeSyncedExpandedIds(
  tree: NodeExplorerTree,
  focusedNodeId: string | null,
  selectedNodeId: string,
  expandedAll: boolean,
): Set<string> {
  if (expandedAll) {
    return new Set(tree.branchIds);
  }

  const expanded = new Set<string>();
  for (const root of tree.roots) {
    if (tree.branchIds.has(root.id)) {
      expanded.add(root.id);
    }
  }

  const addPath = (startId: string | null, includeStart: boolean): void => {
    if (!startId) return;
    const visited = new Set<string>();
    let currentId: string | undefined = includeStart
      ? startId
      : tree.parentById.get(startId);
    while (currentId && !visited.has(currentId)) {
      visited.add(currentId);
      if (tree.branchIds.has(currentId)) {
        expanded.add(currentId);
      }
      currentId = tree.parentById.get(currentId);
    }
  };

  addPath(focusedNodeId, true);
  addPath(selectedNodeId, false);
  return expanded;
}

interface NodeExplorerItemProps {
  node: PreviewNode;
  depth: number;
  visited: ReadonlySet<string>;
  childrenByParent: Map<string, PreviewNode[]>;
  selectedNodeId: string;
  expandedIds: ReadonlySet<string>;
  onToggleNode: (nodeId: string, nextOpen: boolean) => void;
  onSelectNode: (
    node: PreviewNode,
    hasChildren: boolean,
    isExpanding: boolean,
  ) => void;
}

function NodeExplorerItem({
  node,
  depth,
  visited,
  childrenByParent,
  selectedNodeId,
  expandedIds,
  onToggleNode,
  onSelectNode,
}: NodeExplorerItemProps) {
  const leafRef = useRef<HTMLButtonElement | null>(null);
  const branchRef = useRef<HTMLButtonElement | null>(null);

  const children = (childrenByParent.get(node.id) ?? []).filter(
    (child) => !visited.has(child.id),
  );
  const hasChildren = children.length > 0;
  const isSelected = node.id === selectedNodeId;
  const open = expandedIds.has(node.id);

  useEffect(() => {
    if (!isSelected) return;
    const targetEl = hasChildren ? branchRef.current : leafRef.current;
    targetEl?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [hasChildren, isSelected]);

  const handleOpenChange = (nextOpen: boolean): void => {
    onToggleNode(node.id, nextOpen);
  };

  const handleSelect = (): void => {
    onSelectNode(node, hasChildren, hasChildren ? !open : true);
  };

  const nextVisited = new Set(visited);
  nextVisited.add(node.id);

  if (!hasChildren) {
    return (
      <button
        ref={leafRef}
        type="button"
        onClick={handleSelect}
        title={`Select ${node.name}`}
        className={cn(
          "flex w-full cursor-pointer items-start gap-1 rounded-md px-1 py-1 text-left transition-colors",
          isSelected ? "bg-accent/70" : "hover:bg-muted/40",
        )}
      >
        <span className="size-5 shrink-0" aria-hidden="true" />
        <span
          className={cn(
            "flex min-w-0 flex-1 items-baseline gap-1.5 py-0.5 text-xs leading-snug transition-colors wrap-break-word",
            isSelected
              ? "font-semibold text-foreground"
              : "font-medium text-foreground/90 hover:text-primary",
          )}
        >
          <span className="min-w-0 wrap-break-word">{node.name}</span>
        </span>
      </button>
    );
  }

  return (
    <Collapsible
      open={open}
      onOpenChange={handleOpenChange}
      className="space-y-0.5"
    >
      <CollapsibleTrigger
        ref={branchRef}
        onClick={handleSelect}
        aria-label={`Select and toggle ${node.name} children`}
        title={open ? `Collapse ${node.name}` : `Expand ${node.name}`}
        className={cn(
          "group/row-trigger flex w-full cursor-pointer items-start gap-1 rounded-md px-1 py-1 text-left transition-colors",
          isSelected ? "bg-accent/70" : "hover:bg-muted/40",
        )}
      >
        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center text-muted-foreground">
          <ChevronRight
            className="size-3.5 transition-transform duration-150 group-aria-expanded/row-trigger:rotate-90"
            aria-hidden="true"
          />
        </span>
        <span
          className={cn(
            "flex min-w-0 flex-1 items-baseline gap-1.5 py-0.5 text-xs leading-snug transition-colors wrap-break-word",
            isSelected
              ? "font-semibold text-foreground"
              : "font-medium text-foreground/90 group-hover/row-trigger:text-primary",
          )}
        >
          <span className="min-w-0 wrap-break-word">{node.name}</span>
          <span className="shrink-0 text-[10px] font-normal tabular-nums text-muted-foreground/75">
            ({children.length})
          </span>
        </span>
      </CollapsibleTrigger>
      {open && (
        <CollapsibleContent className="pl-2.5">
          <div className="space-y-0.5 border-l border-border/70 pl-2">
            {children.map((child) => (
              <NodeExplorerItem
                key={child.id}
                node={child}
                depth={depth + 1}
                visited={nextVisited}
                childrenByParent={childrenByParent}
                selectedNodeId={selectedNodeId}
                expandedIds={expandedIds}
                onToggleNode={onToggleNode}
                onSelectNode={onSelectNode}
              />
            ))}
          </div>
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

export function NodeExplorer({
  nodes,
  selectedNodeId,
  focusedNodeId,
  expandedAll,
  onSelectNode,
  onToggleAll,
}: NodeExplorerProps) {
  const tree = useMemo(() => buildNodeExplorerTree(nodes), [nodes]);
  const syncKey = `${expandedAll ? "all" : "focus"}:${focusedNodeId ?? ""}:${selectedNodeId}`;
  const [manualOverride, setManualOverride] = useState<{
    syncKey: string;
    expandedIds: Set<string>;
  } | null>(null);

  const syncedExpandedIds = useMemo(
    () =>
      computeSyncedExpandedIds(
        tree,
        focusedNodeId,
        selectedNodeId,
        expandedAll,
      ),
    [tree, focusedNodeId, selectedNodeId, expandedAll],
  );

  const expandedIds =
    manualOverride?.syncKey === syncKey
      ? manualOverride.expandedIds
      : syncedExpandedIds;

  const hasExpandableBranches = tree.hasNestedBranches || tree.hasRootBranches;
  const isExpanded = tree.hasNestedBranches
    ? expandedAll
    : tree.hasRootBranches
      ? tree.roots.some((root) => expandedIds.has(root.id))
      : false;

  const handleToggleNode = (nodeId: string, nextOpen: boolean): void => {
    const next = new Set(expandedIds);
    if (nextOpen) {
      next.add(nodeId);
    } else {
      next.delete(nodeId);
    }
    setManualOverride({ syncKey, expandedIds: next });
  };

  const handleToggleAll = (): void => {
    if (!hasExpandableBranches) return;
    if (tree.hasNestedBranches) {
      setManualOverride(null);
      onToggleAll?.(!expandedAll);
      return;
    }
    const next = new Set(expandedIds);
    const nextRootOpen = !tree.roots.some((root) => expandedIds.has(root.id));
    for (const root of tree.roots) {
      if (!tree.branchIds.has(root.id)) continue;
      if (nextRootOpen) {
        next.add(root.id);
      } else {
        next.delete(root.id);
      }
    }
    setManualOverride({ syncKey, expandedIds: next });
    onToggleAll?.(false);
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Explorer
        </h3>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleToggleAll}
            disabled={!hasExpandableBranches}
            title={
              !hasExpandableBranches
                ? "No nested components to expand"
                : isExpanded
                  ? "Collapse all"
                  : "Expand all"
            }
            aria-label={
              !hasExpandableBranches
                ? "No nested components to expand"
                : isExpanded
                  ? "Collapse all components"
                  : "Expand all components"
            }
            className={cn(
              "flex size-5 items-center justify-center rounded text-muted-foreground transition-colors",
              hasExpandableBranches
                ? "cursor-pointer hover:bg-muted hover:text-foreground"
                : "cursor-not-allowed opacity-40",
            )}
          >
            {isExpanded ? (
              <ChevronsDownUp className="size-3.5" aria-hidden="true" />
            ) : (
              <ChevronsUpDown className="size-3.5" aria-hidden="true" />
            )}
          </button>
          <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
            {tree.activeCount}
          </Badge>
        </div>
      </div>

      {tree.roots.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-center text-xs text-muted-foreground">
          No components in this project yet.
        </div>
      ) : (
        <div className="space-y-0.5">
          {tree.roots.map((root) => (
            <NodeExplorerItem
              key={root.id}
              node={root}
              depth={0}
              visited={new Set()}
              childrenByParent={tree.childrenByParent}
              selectedNodeId={selectedNodeId}
              expandedIds={expandedIds}
              onToggleNode={handleToggleNode}
              onSelectNode={onSelectNode}
            />
          ))}
        </div>
      )}
    </section>
  );
}
