/** Read-only node inspector body displaying specifications and connections. */

import { useState } from "react";
import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { HoverScrollArea } from "@/components/cockpit/hover-scroll-area";
import { ConnectionListGroup } from "@/components/cockpit/inspector/connection-list-group";
import { NodeSpecSection } from "@/components/cockpit/inspector/node-spec-section";
import { Badge } from "@/components/ui/badge";
import type {
  ConnectionBulkExpandCommand,
  ConnectionGraphIndex,
} from "@/lib/connection-chains";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { GraphNode } from "@/types/cockpit";

interface NodeInspectorEditorProps {
  node: GraphNode;
  connectionIndex: ConnectionGraphIndex;
}

interface SubgroupOpenState {
  outgoingHierarchy: boolean;
  outgoingFlow: boolean;
  incomingHierarchy: boolean;
  incomingFlow: boolean;
}

/** Render read-only node specifications and grouped directional connections for one node. */
export function NodeInspectorEditor({
  node,
  connectionIndex,
}: NodeInspectorEditorProps) {
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const [openSubgroups, setOpenSubgroups] = useState<SubgroupOpenState>({
    outgoingHierarchy: true,
    outgoingFlow: true,
    incomingHierarchy: true,
    incomingFlow: true,
  });
  const [rowsExpanded, setRowsExpanded] = useState(false);
  const [bulkExpandCommand, setBulkExpandCommand] =
    useState<ConnectionBulkExpandCommand | null>(null);

  const outgoingHierarchy =
    connectionIndex.outgoingByKind.hierarchy.get(node.id) ?? [];
  const outgoingFlow =
    connectionIndex.outgoingByKind.relation.get(node.id) ?? [];
  const incomingHierarchy =
    connectionIndex.incomingByKind.hierarchy.get(node.id) ?? [];
  const incomingFlow =
    connectionIndex.incomingByKind.relation.get(node.id) ?? [];

  const totalConnections =
    outgoingHierarchy.length +
    outgoingFlow.length +
    incomingHierarchy.length +
    incomingFlow.length;

  const hasExpandableRows = outgoingHierarchy.some((edge) =>
    (connectionIndex.outgoingByKind.hierarchy.get(edge.target) ?? []).some(
      (nextEdge) => nextEdge.target !== node.id,
    ),
  );
  const isExpanded = hasExpandableRows && rowsExpanded;

  const handleToggleAll = (): void => {
    if (!hasExpandableRows) return;
    const nextOpen = !rowsExpanded;
    setRowsExpanded(nextOpen);
    if (nextOpen) {
      setOpenSubgroups((prev) => ({
        ...prev,
        outgoingHierarchy: true,
      }));
    }
    setBulkExpandCommand((prev) => ({
      open: nextOpen,
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <HoverScrollArea className="min-h-0 flex-1 overflow-hidden">
        <div className="min-w-0 divide-y divide-border">
          <div className="p-4">
            <NodeSpecSection
              name={node.name}
              description={node.description}
              tags={node.tags}
            />
          </div>

          {/* Connections Section (Hierarchy & Flow Subgroups) */}
          <section className="space-y-3 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Connections
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleAll}
                  disabled={!hasExpandableRows}
                  title={
                    !hasExpandableRows
                      ? "No nested chains to expand"
                      : isExpanded
                        ? "Collapse all"
                        : "Expand all"
                  }
                  aria-label={
                    !hasExpandableRows
                      ? "No nested connection chains to expand"
                      : isExpanded
                        ? "Collapse all connection chains"
                        : "Expand all connection chains"
                  }
                  className={cn(
                    "flex size-5 items-center justify-center rounded text-muted-foreground transition-colors",
                    hasExpandableRows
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
                  {totalConnections}
                </Badge>
              </div>
            </div>

            {totalConnections === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-center text-xs text-muted-foreground">
                No connections for this node yet.
              </div>
            ) : (
              <div className="space-y-4">
                <ConnectionListGroup
                  direction="outgoing"
                  selectedNodeId={node.id}
                  hierarchyEdges={outgoingHierarchy}
                  flowEdges={outgoingFlow}
                  index={connectionIndex}
                  hierarchyOpen={openSubgroups.outgoingHierarchy}
                  flowOpen={openSubgroups.outgoingFlow}
                  onHierarchyOpenChange={(open) =>
                    setOpenSubgroups((prev) => ({
                      ...prev,
                      outgoingHierarchy: open,
                    }))
                  }
                  onFlowOpenChange={(open) =>
                    setOpenSubgroups((prev) => ({
                      ...prev,
                      outgoingFlow: open,
                    }))
                  }
                  bulkExpandCommand={bulkExpandCommand}
                  onSelectNode={setSelectedNodeId}
                />
                <ConnectionListGroup
                  direction="incoming"
                  selectedNodeId={node.id}
                  hierarchyEdges={incomingHierarchy}
                  flowEdges={incomingFlow}
                  index={connectionIndex}
                  hierarchyOpen={openSubgroups.incomingHierarchy}
                  flowOpen={openSubgroups.incomingFlow}
                  onHierarchyOpenChange={(open) =>
                    setOpenSubgroups((prev) => ({
                      ...prev,
                      incomingHierarchy: open,
                    }))
                  }
                  onFlowOpenChange={(open) =>
                    setOpenSubgroups((prev) => ({
                      ...prev,
                      incomingFlow: open,
                    }))
                  }
                  bulkExpandCommand={bulkExpandCommand}
                  onSelectNode={setSelectedNodeId}
                />
              </div>
            )}
          </section>
        </div>
      </HoverScrollArea>
    </div>
  );
}
