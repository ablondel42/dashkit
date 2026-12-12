/** Flat borderless connection row, inline Flow connector, and Hierarchy lineage components. */

import { useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ChevronRight,
  RotateCw,
} from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  buildPrimaryIncomingChain,
  getOutgoingChildEntries,
  resolveConnectionArrow,
} from "@/lib/connection-chains";
import type {
  ConnectionArrow,
  ConnectionBulkExpandCommand,
  ConnectionDirection,
  ConnectionEdgeKind,
  ConnectionGraphIndex,
  OutgoingChildEntry,
} from "@/lib/connection-chains";
import { cn } from "@/lib/utils";
import type { GraphEdge } from "@/types/cockpit";

interface ConnectionChainRowProps {
  direction: ConnectionDirection;
  kind: ConnectionEdgeKind;
  selectedNodeId: string;
  edge: GraphEdge;
  index: ConnectionGraphIndex;
  bulkExpandCommand?: ConnectionBulkExpandCommand | null;
  reserveChevronSlot?: boolean;
  onSelectNode: (nodeId: string) => void;
}

/** Render a directional arrow icon (left, right, or bidirectional). */
function ConnectionArrowIcon({
  arrow,
  className,
}: {
  arrow: ConnectionArrow;
  className?: string;
}) {
  if (arrow === "both") {
    return <ArrowLeftRight className={className} aria-hidden="true" />;
  }
  if (arrow === "left") {
    return <ArrowLeft className={className} aria-hidden="true" />;
  }
  return <ArrowRight className={className} aria-hidden="true" />;
}

/** Render a clickable node link that jumps selection to the target node. */
function NodeJumpButton({
  nodeId,
  name,
  onSelectNode,
}: {
  nodeId: string;
  name: string;
  onSelectNode: (nodeId: string) => void;
}) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    onSelectNode(nodeId);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      title={`Jump to ${name}`}
      className="cursor-pointer text-left text-xs font-medium text-foreground transition-colors hover:text-primary hover:underline wrap-break-word"
    >
      {name}
    </button>
  );
}

/** Render an inline Flow edge badge between directional arrows. */
function FlowLabelPill({ label }: { label: string }) {
  const trimmed = label.trim();
  return (
    <span
      className={cn(
        "rounded bg-muted/60 px-1.5 py-0.5 text-[11px] leading-tight wrap-break-word",
        trimmed.length > 0
          ? "text-foreground/85"
          : "italic text-muted-foreground",
      )}
    >
      {trimmed.length > 0 ? trimmed : "unlabeled flow"}
    </span>
  );
}

/** Render an inline wrapping Node_1 [arrow] edge label [arrow] Node_2 Flow connector. */
function FlowEdgeInline({
  leftNode,
  rightNode,
  label,
  arrow,
}: {
  leftNode: ReactNode;
  rightNode: ReactNode;
  label: string;
  arrow: ConnectionArrow;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs leading-snug">
      {leftNode}
      <ConnectionArrowIcon
        arrow={arrow}
        className="size-3 shrink-0 text-muted-foreground/80"
      />
      <FlowLabelPill label={label} />
      <ConnectionArrowIcon
        arrow={arrow}
        className="size-3 shrink-0 text-muted-foreground/80"
      />
      {rightNode}
    </div>
  );
}

/** Render an inline Parent → (optional label →) Child Hierarchy connector. */
function HierarchyEdgeInline({
  parentId,
  parentName,
  childId,
  childName,
  label,
  arrow,
  onSelectNode,
}: {
  parentId: string;
  parentName: string;
  childId: string;
  childName: string;
  label: string;
  arrow: ConnectionArrow;
  onSelectNode: (nodeId: string) => void;
}) {
  const customLabel = label.trim();
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs leading-snug">
      <NodeJumpButton
        nodeId={parentId}
        name={parentName}
        onSelectNode={onSelectNode}
      />
      <ConnectionArrowIcon
        arrow={arrow}
        className="size-3 shrink-0 text-muted-foreground/80"
      />
      {customLabel.length > 0 && (
        <>
          <span className="rounded bg-muted/60 px-1.5 py-0.5 text-[11px] leading-tight text-foreground/85 wrap-break-word">
            {customLabel}
          </span>
          <ConnectionArrowIcon
            arrow={arrow}
            className="size-3 shrink-0 text-muted-foreground/80"
          />
        </>
      )}
      <NodeJumpButton
        nodeId={childId}
        name={childName}
        onSelectNode={onSelectNode}
      />
    </div>
  );
}

/** Render a compact chevron trigger to expand or collapse deeper hierarchy hops. */
function ChainExpandButton({
  label,
  onClick,
}: {
  label: string;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <CollapsibleTrigger
      aria-label={label}
      title={label}
      onClick={onClick}
      className="group/row-trigger flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      <ChevronRight className="size-3.5 transition-transform duration-150 group-aria-expanded/row-trigger:rotate-90" />
    </CollapsibleTrigger>
  );
}

/** Render the full Incoming Hierarchy ancestor breadcrumb inline without collapsing. */
function IncomingHierarchyBreadcrumbRow({
  selectedNodeId,
  directEdge,
  index,
  onSelectNode,
}: {
  selectedNodeId: string;
  directEdge: GraphEdge;
  index: ConnectionGraphIndex;
  onSelectNode: (nodeId: string) => void;
}) {
  const chain = buildPrimaryIncomingChain(
    index,
    "hierarchy",
    selectedNodeId,
    directEdge,
  );

  return (
    <div className="rounded-md px-1.5 py-1 transition-colors hover:bg-muted/40">
      <div className="flex flex-wrap items-center gap-1 text-xs leading-snug">
        {chain.steps.map((step, stepIndex) => {
          const customLabel = step.incomingEdge?.label.trim() ?? "";
          return (
            <span
              key={`${step.nodeId}-${stepIndex}`}
              className="inline-flex flex-wrap items-center gap-1"
            >
              {stepIndex > 0 && (
                <>
                  <ConnectionArrowIcon
                    arrow={step.arrow ?? "right"}
                    className="size-3 shrink-0 text-muted-foreground/80"
                  />
                  {customLabel.length > 0 && (
                    <>
                      <span className="rounded bg-muted/60 px-1.5 py-0.5 text-[11px] leading-tight text-foreground/85 wrap-break-word">
                        {customLabel}
                      </span>
                      <ConnectionArrowIcon
                        arrow={step.arrow ?? "right"}
                        className="size-3 shrink-0 text-muted-foreground/80"
                      />
                    </>
                  )}
                </>
              )}
              <NodeJumpButton
                nodeId={step.nodeId}
                name={step.nodeName}
                onSelectNode={onSelectNode}
              />
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** Render a single lazy-expandable Outgoing hierarchy child hop and its subtree. */
function OutgoingHierarchyBranchItem({
  entry,
  parentNodeId,
  visited,
  index,
  bulkExpandCommand,
  reserveChevronSlot = false,
  onSelectNode,
}: {
  entry: OutgoingChildEntry;
  parentNodeId: string;
  visited: ReadonlySet<string>;
  index: ConnectionGraphIndex;
  bulkExpandCommand?: ConnectionBulkExpandCommand | null;
  reserveChevronSlot?: boolean;
  onSelectNode: (nodeId: string) => void;
}) {
  const [localToggle, setLocalToggle] = useState<{
    seq: number;
    open: boolean;
  }>({ seq: 0, open: false });
  const commandSeq = bulkExpandCommand?.seq ?? 0;
  const open =
    localToggle.seq === commandSeq
      ? localToggle.open
      : (bulkExpandCommand?.open ?? false);
  const handleOpenChange = (nextOpen: boolean): void => {
    setLocalToggle({ seq: commandSeq, open: nextOpen });
  };
  const handleTriggerClick = (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
  };
  const handleToggleRow = (): void => {
    handleOpenChange(!open);
  };

  if (entry.isCycle) {
    const trimmedLabel = entry.edge.label.trim();
    return (
      <div className="flex flex-wrap items-center gap-1 py-0.5 text-xs leading-snug text-muted-foreground">
        <RotateCw
          className="size-3 shrink-0 text-muted-foreground/80"
          aria-hidden="true"
        />
        {trimmedLabel.length > 0 && <FlowLabelPill label={entry.edge.label} />}
        <NodeJumpButton
          nodeId={entry.targetId}
          name={entry.targetName}
          onSelectNode={onSelectNode}
        />
      </div>
    );
  }

  const nextVisited = new Set(visited);
  nextVisited.add(entry.targetId);

  const parentName = index.nodesById.get(parentNodeId)?.name ?? parentNodeId;

  return (
    <Collapsible
      open={open}
      onOpenChange={handleOpenChange}
      className="space-y-0.5"
    >
      <div
        onClick={entry.hasFurtherHops ? handleToggleRow : undefined}
        className={cn(
          "flex items-start gap-1 rounded-md px-1 py-1 transition-colors hover:bg-muted/40",
          entry.hasFurtherHops && "cursor-pointer",
        )}
      >
        {entry.hasFurtherHops ? (
          <ChainExpandButton
            label={`Expand ${entry.targetName} connections`}
            onClick={handleTriggerClick}
          />
        ) : reserveChevronSlot ? (
          <span className="size-5 shrink-0" aria-hidden="true" />
        ) : null}
        <div className="min-w-0 flex-1 py-0.5">
          <HierarchyEdgeInline
            parentId={parentNodeId}
            parentName={parentName}
            childId={entry.targetId}
            childName={entry.targetName}
            label={entry.edge.label}
            arrow={entry.arrow}
            onSelectNode={onSelectNode}
          />
        </div>
      </div>

      {open && entry.hasFurtherHops && (
        <CollapsibleContent className="pt-0.5 pl-2.5">
          <OutgoingHierarchyTreeBranch
            nodeId={entry.targetId}
            visited={nextVisited}
            immediateParentId={parentNodeId}
            index={index}
            bulkExpandCommand={bulkExpandCommand}
            onSelectNode={onSelectNode}
          />
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

/** Render a nested collapsible Outgoing hierarchy subtree along a vertical left rail. */
function OutgoingHierarchyTreeBranch({
  nodeId,
  visited,
  immediateParentId,
  index,
  bulkExpandCommand,
  onSelectNode,
}: {
  nodeId: string;
  visited: ReadonlySet<string>;
  immediateParentId: string | null;
  index: ConnectionGraphIndex;
  bulkExpandCommand?: ConnectionBulkExpandCommand | null;
  onSelectNode: (nodeId: string) => void;
}) {
  const entries = getOutgoingChildEntries(
    index,
    "hierarchy",
    nodeId,
    visited,
    immediateParentId,
  );

  if (entries.length === 0) return null;

  const reserveChevronSlot = entries.some(
    (item) => !item.isCycle && item.hasFurtherHops,
  );

  return (
    <div className="space-y-0.5 border-l border-border/70 pl-2">
      {entries.map((entry) => (
        <OutgoingHierarchyBranchItem
          key={entry.edge.id}
          entry={entry}
          parentNodeId={nodeId}
          visited={visited}
          index={index}
          bulkExpandCommand={bulkExpandCommand}
          reserveChevronSlot={reserveChevronSlot}
          onSelectNode={onSelectNode}
        />
      ))}
    </div>
  );
}

/** Render a flat borderless connection row with direct 1-hop Flow and full Hierarchy lineage. */
export function ConnectionChainRow({
  direction,
  kind,
  selectedNodeId,
  edge,
  index,
  bulkExpandCommand,
  reserveChevronSlot = false,
  onSelectNode,
}: ConnectionChainRowProps) {
  const [localToggle, setLocalToggle] = useState<{
    seq: number;
    open: boolean;
  }>({ seq: 0, open: false });
  const commandSeq = bulkExpandCommand?.seq ?? 0;
  const open =
    localToggle.seq === commandSeq
      ? localToggle.open
      : (bulkExpandCommand?.open ?? false);
  const handleOpenChange = (nextOpen: boolean): void => {
    setLocalToggle({ seq: commandSeq, open: nextOpen });
  };
  const handleTriggerClick = (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
  };
  const handleToggleRow = (): void => {
    handleOpenChange(!open);
  };

  if (direction === "incoming" && kind === "hierarchy") {
    return (
      <IncomingHierarchyBreadcrumbRow
        selectedNodeId={selectedNodeId}
        directEdge={edge}
        index={index}
        onSelectNode={onSelectNode}
      />
    );
  }

  const selectedNodeName =
    index.nodesById.get(selectedNodeId)?.name ?? selectedNodeId;
  const neighborId = direction === "outgoing" ? edge.target : edge.source;
  const neighborName = index.nodesById.get(neighborId)?.name ?? neighborId;
  const arrow = resolveConnectionArrow(
    index,
    kind,
    edge.source,
    edge.target,
    direction,
  );

  if (kind === "relation") {
    return (
      <div className="rounded-md px-1.5 py-1 transition-colors hover:bg-muted/40">
        <FlowEdgeInline
          leftNode={
            <NodeJumpButton
              nodeId={selectedNodeId}
              name={selectedNodeName}
              onSelectNode={onSelectNode}
            />
          }
          rightNode={
            <NodeJumpButton
              nodeId={neighborId}
              name={neighborName}
              onSelectNode={onSelectNode}
            />
          }
          label={edge.label}
          arrow={arrow}
        />
      </div>
    );
  }

  const hasDeeperHops = (
    index.outgoingByKind.hierarchy.get(neighborId) ?? []
  ).some((nextEdge) => nextEdge.target !== selectedNodeId);

  return (
    <Collapsible
      open={open}
      onOpenChange={handleOpenChange}
      className="space-y-0.5"
    >
      <div
        onClick={hasDeeperHops ? handleToggleRow : undefined}
        className={cn(
          "flex items-start gap-1 rounded-md px-1 py-1 transition-colors hover:bg-muted/40",
          hasDeeperHops && "cursor-pointer",
        )}
      >
        {hasDeeperHops ? (
          <ChainExpandButton
            label={`Expand ${neighborName} chain`}
            onClick={handleTriggerClick}
          />
        ) : reserveChevronSlot ? (
          <span className="size-5 shrink-0" aria-hidden="true" />
        ) : null}
        <div className="min-w-0 flex-1 py-0.5">
          <HierarchyEdgeInline
            parentId={selectedNodeId}
            parentName={selectedNodeName}
            childId={neighborId}
            childName={neighborName}
            label={edge.label}
            arrow={arrow}
            onSelectNode={onSelectNode}
          />
        </div>
      </div>

      {open && hasDeeperHops && (
        <CollapsibleContent className="mt-0.5 pl-2.5">
          <OutgoingHierarchyTreeBranch
            nodeId={neighborId}
            visited={new Set([selectedNodeId, neighborId])}
            immediateParentId={selectedNodeId}
            index={index}
            bulkExpandCommand={bulkExpandCommand}
            onSelectNode={onSelectNode}
          />
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}
