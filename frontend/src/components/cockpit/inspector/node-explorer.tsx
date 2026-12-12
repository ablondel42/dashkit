/** Collapsible hierarchical node explorer for the left Nodes inspector panel. */

import { useMemo, useState } from "react";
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
  onSelectNode: (
    node: PreviewNode,
    hasChildren: boolean,
    isExpanding: boolean,
  ) => void;
}

interface NodeExplorerBulkCommand {
  open: boolean;
  seq: number;
  includeRoots: boolean;
}

interface NodeExplorerTree {
  roots: PreviewNode[];
  childrenByParent: Map<string, PreviewNode[]>;
  activeCount: number;
  hasRootBranches: boolean;
  hasNestedBranches: boolean;
}

/** Compare two preview nodes alphabetically by display name, then ID. */
function compareNodesByName(left: PreviewNode, right: PreviewNode): number {
  const nameDiff = left.name.localeCompare(right.name);
  if (nameDiff !== 0) return nameDiff;
  return left.id.localeCompare(right.id);
}

/** Build a sorted, cycle-safe hierarchy tree from active (non-deleted) preview nodes. */
function buildNodeExplorerTree(nodes: PreviewNode[]): NodeExplorerTree {
  const activeNodes = nodes.filter((node) => node.ghostState !== "deleted");
  const activeById = new Map<string, PreviewNode>();
  for (const node of activeNodes) {
    activeById.set(node.id, node);
  }

  const childrenByParent = new Map<string, PreviewNode[]>();
  const roots: PreviewNode[] = [];

  for (const node of activeNodes) {
    const parentId = node.parentId?.trim() || null;
    if (parentId && parentId !== node.id && activeById.has(parentId)) {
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

  for (const bucket of childrenByParent.values()) {
    bucket.sort(compareNodesByName);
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
    activeCount: activeNodes.length,
    hasRootBranches,
    hasNestedBranches,
  };
}

interface NodeExplorerItemProps {
  node: PreviewNode;
  depth: number;
  visited: ReadonlySet<string>;
  childrenByParent: Map<string, PreviewNode[]>;
  selectedNodeId: string;
  bulkCommand: NodeExplorerBulkCommand | null;
  onSelectNode: (
    node: PreviewNode,
    hasChildren: boolean,
    isExpanding: boolean,
  ) => void;
}

/** Render one node row and its lazily expanded descendant branch. */
function NodeExplorerItem({
  node,
  depth,
  visited,
  childrenByParent,
  selectedNodeId,
  bulkCommand,
  onSelectNode,
}: NodeExplorerItemProps) {
  const [localToggle, setLocalToggle] = useState<{
    seq: number;
    open: boolean;
  }>({ seq: 0, open: depth === 0 });

  const children = (childrenByParent.get(node.id) ?? []).filter(
    (child) => !visited.has(child.id),
  );
  const hasChildren = children.length > 0;
  const isSelected = node.id === selectedNodeId;

  const commandSeq = bulkCommand?.seq ?? 0;
  let open = depth === 0;
  if (localToggle.seq === commandSeq) {
    open = localToggle.open;
  } else if (bulkCommand) {
    open = depth === 0 ? (bulkCommand.includeRoots ? bulkCommand.open : true) : bulkCommand.open;
  }

  const handleOpenChange = (nextOpen: boolean): void => {
    setLocalToggle({ seq: commandSeq, open: nextOpen });
  };

  const handleSelect = (): void => {
    onSelectNode(node, hasChildren, hasChildren ? !open : true);
  };

  const nextVisited = new Set(visited);
  nextVisited.add(node.id);

  if (!hasChildren) {
    return (
      <button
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
    <Collapsible open={open} onOpenChange={handleOpenChange} className="space-y-0.5">
      <CollapsibleTrigger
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
                bulkCommand={bulkCommand}
                onSelectNode={onSelectNode}
              />
            ))}
          </div>
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

/** Render the collapsible component hierarchy tree inside the Nodes panel. */
export function NodeExplorer({
  nodes,
  selectedNodeId,
  onSelectNode,
}: NodeExplorerProps) {
  const tree = useMemo(() => buildNodeExplorerTree(nodes), [nodes]);
  const [nestedExpanded, setNestedExpanded] = useState(false);
  const [rootsExpanded, setRootsExpanded] = useState(true);
  const [bulkCommand, setBulkCommand] =
    useState<NodeExplorerBulkCommand | null>(null);

  const hasExpandableBranches = tree.hasNestedBranches || tree.hasRootBranches;
  const isExpanded = tree.hasNestedBranches
    ? nestedExpanded
    : tree.hasRootBranches
      ? rootsExpanded
      : false;

  const handleToggleAll = (): void => {
    if (!hasExpandableBranches) return;
    if (tree.hasNestedBranches) {
      const nextOpen = !nestedExpanded;
      setNestedExpanded(nextOpen);
      setBulkCommand((prev) => ({
        open: nextOpen,
        seq: (prev?.seq ?? 0) + 1,
        includeRoots: false,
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
              bulkCommand={bulkCommand}
              onSelectNode={onSelectNode}
            />
          ))}
        </div>
      )}
    </section>
  );
}
