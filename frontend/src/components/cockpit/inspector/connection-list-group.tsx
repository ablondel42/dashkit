/** Directional connection group partitioned into collapsible Hierarchy and Flow subgroups. */

import { ChevronRight } from "lucide-react";
import { ConnectionChainRow } from "@/components/cockpit/inspector/connection-chain-row";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type {
  ConnectionBulkExpandCommand,
  ConnectionDirection,
  ConnectionEdgeKind,
  ConnectionGraphIndex,
} from "@/lib/connection-chains";
import type { GraphEdge } from "@/types/cockpit";

interface ConnectionListGroupProps {
  direction: ConnectionDirection;
  selectedNodeId: string;
  hierarchyEdges: GraphEdge[];
  flowEdges: GraphEdge[];
  index: ConnectionGraphIndex;
  hierarchyOpen: boolean;
  flowOpen: boolean;
  onHierarchyOpenChange: (open: boolean) => void;
  onFlowOpenChange: (open: boolean) => void;
  bulkExpandCommand: ConnectionBulkExpandCommand | null;
  onSelectNode: (nodeId: string) => void;
}

/** Render one collapsible Hierarchy or Flow subgroup when it contains edges. */
function ConnectionSubgroup({
  title,
  direction,
  kind,
  selectedNodeId,
  edges,
  index,
  open,
  onOpenChange,
  bulkExpandCommand,
  onSelectNode,
}: {
  title: string;
  direction: ConnectionDirection;
  kind: ConnectionEdgeKind;
  selectedNodeId: string;
  edges: GraphEdge[];
  index: ConnectionGraphIndex;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bulkExpandCommand: ConnectionBulkExpandCommand | null;
  onSelectNode: (nodeId: string) => void;
}) {
  if (edges.length === 0) return null;

  const reserveChevronSlot =
    direction === "outgoing" &&
    kind === "hierarchy" &&
    edges.some((edge) =>
      (index.outgoingByKind.hierarchy.get(edge.target) ?? []).some(
        (nextEdge) => nextEdge.target !== selectedNodeId,
      ),
    );

  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="space-y-1">
      <CollapsibleTrigger className="group/subgroup-trigger flex w-full cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground">
        <ChevronRight className="size-3 shrink-0 transition-transform duration-150 group-aria-expanded/subgroup-trigger:rotate-90" />
        <span>{title}</span>
        <span className="tabular-nums text-muted-foreground/75">
          ({edges.length})
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-0.5 pl-1">
        {edges.map((edge) => (
          <ConnectionChainRow
            key={edge.id}
            direction={direction}
            kind={kind}
            selectedNodeId={selectedNodeId}
            edge={edge}
            index={index}
            bulkExpandCommand={bulkExpandCommand}
            reserveChevronSlot={reserveChevronSlot}
            onSelectNode={onSelectNode}
          />
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Render a directional group of Hierarchy and Flow subgroups for the selected node. */
export function ConnectionListGroup({
  direction,
  selectedNodeId,
  hierarchyEdges,
  flowEdges,
  index,
  hierarchyOpen,
  flowOpen,
  onHierarchyOpenChange,
  onFlowOpenChange,
  bulkExpandCommand,
  onSelectNode,
}: ConnectionListGroupProps) {
  const totalCount = hierarchyEdges.length + flowEdges.length;
  if (totalCount === 0) return null;

  return (
    <div className="space-y-2">
      <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        {direction === "outgoing"
          ? `Outgoing (${totalCount})`
          : `Incoming (${totalCount})`}
      </div>
      <div className="space-y-2">
        <ConnectionSubgroup
          title="Hierarchy"
          direction={direction}
          kind="hierarchy"
          selectedNodeId={selectedNodeId}
          edges={hierarchyEdges}
          index={index}
          open={hierarchyOpen}
          onOpenChange={onHierarchyOpenChange}
          bulkExpandCommand={bulkExpandCommand}
          onSelectNode={onSelectNode}
        />
        <ConnectionSubgroup
          title="Flow"
          direction={direction}
          kind="relation"
          selectedNodeId={selectedNodeId}
          edges={flowEdges}
          index={index}
          open={flowOpen}
          onOpenChange={onFlowOpenChange}
          bulkExpandCommand={bulkExpandCommand}
          onSelectNode={onSelectNode}
        />
      </div>
    </div>
  );
}
