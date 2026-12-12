/** Left-panel Connections view projecting outgoing and incoming edges for the selected node. */

import { useMemo, useState } from "react";
import { ChevronsDownUp, ChevronsUpDown, Waypoints } from "lucide-react";
import { GetStartedPromptButton } from "@/components/cockpit/canvas/canvas-empty-state";
import { HoverScrollArea } from "@/components/cockpit/hover-scroll-area";
import { ConnectionListGroup } from "@/components/cockpit/inspector/connection-list-group";
import { Badge } from "@/components/ui/badge";
import { useSelectedNode } from "@/hooks/use-selected-node";
import { buildConnectionGraphIndex } from "@/lib/connection-chains";
import type {
  ConnectionBulkExpandCommand,
  ConnectionGraphIndex,
} from "@/lib/connection-chains";
import { cn } from "@/lib/utils";
import { findRootNode } from "@/store/helpers";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { GraphNode } from "@/types/cockpit";

interface ConnectionsPanelBodyProps {
  node: GraphNode;
  connectionIndex: ConnectionGraphIndex;
}

interface SubgroupOpenState {
  outgoingHierarchy: boolean;
  outgoingFlow: boolean;
  incomingHierarchy: boolean;
  incomingFlow: boolean;
}

/** Render grouped directional connections for a single inspected node. */
function ConnectionsPanelBody({
  node,
  connectionIndex,
}: ConnectionsPanelBodyProps) {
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

  const handleOutgoingHierarchyOpenChange = (open: boolean): void => {
    setOpenSubgroups((prev) => ({ ...prev, outgoingHierarchy: open }));
  };

  const handleOutgoingFlowOpenChange = (open: boolean): void => {
    setOpenSubgroups((prev) => ({ ...prev, outgoingFlow: open }));
  };

  const handleIncomingHierarchyOpenChange = (open: boolean): void => {
    setOpenSubgroups((prev) => ({ ...prev, incomingHierarchy: open }));
  };

  const handleIncomingFlowOpenChange = (open: boolean): void => {
    setOpenSubgroups((prev) => ({ ...prev, incomingFlow: open }));
  };

  const handleSelectNode = (nodeId: string): void => {
    setSelectedNodeId(nodeId, { focusCanvas: true });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <HoverScrollArea className="min-h-0 flex-1 overflow-hidden">
        <section className="space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3
              className="min-w-0 truncate text-xs font-semibold text-foreground"
              title={node.name}
            >
              {node.name}
            </h3>
            <div className="flex shrink-0 items-center gap-1.5">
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
                onHierarchyOpenChange={handleOutgoingHierarchyOpenChange}
                onFlowOpenChange={handleOutgoingFlowOpenChange}
                bulkExpandCommand={bulkExpandCommand}
                onSelectNode={handleSelectNode}
              />
              <ConnectionListGroup
                direction="incoming"
                selectedNodeId={node.id}
                hierarchyEdges={incomingHierarchy}
                flowEdges={incomingFlow}
                index={connectionIndex}
                hierarchyOpen={openSubgroups.incomingHierarchy}
                flowOpen={openSubgroups.incomingFlow}
                onHierarchyOpenChange={handleIncomingHierarchyOpenChange}
                onFlowOpenChange={handleIncomingFlowOpenChange}
                bulkExpandCommand={bulkExpandCommand}
                onSelectNode={handleSelectNode}
              />
            </div>
          )}
        </section>
      </HoverScrollArea>
    </div>
  );
}

/** Dedicated left-sidebar panel for inspecting outgoing and incoming node connections. */
export function ConnectionsPanel() {
  const activeProjectId = useCockpitStore(
    (state) => state.activeProject?.id ?? null,
  );
  const requestFocusPrompt = useCockpitStore(
    (state) => state.requestFocusPrompt,
  );
  const { preview, selectedNode } = useSelectedNode();

  const previewNodes = useMemo(() => preview?.nodes ?? [], [preview]);
  const previewEdges = useMemo(() => preview?.edges ?? [], [preview]);

  const connectionIndex = useMemo(
    () => buildConnectionGraphIndex(previewNodes, previewEdges),
    [previewNodes, previewEdges],
  );

  const fallbackRootNode = useMemo(
    () => findRootNode(previewNodes) ?? previewNodes[0] ?? null,
    [previewNodes],
  );
  const inspectedNode = selectedNode ?? fallbackRootNode;

  if (!inspectedNode) {
    if (activeProjectId !== null && previewNodes.length === 0) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-full border border-border bg-muted/50 text-muted-foreground">
            <Waypoints className="size-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">
              No components yet
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Prompt the agent to generate your architecture.
            </p>
          </div>
          <GetStartedPromptButton onGetStarted={requestFocusPrompt} />
        </div>
      );
    }
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="flex size-10 items-center justify-center rounded-full border border-border bg-muted/50 text-muted-foreground">
          <Waypoints className="size-5" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">
            No node selected
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Select a node on the canvas to inspect its connections.
          </p>
        </div>
      </div>
    );
  }

  return (
    <ConnectionsPanelBody
      key={inspectedNode.id}
      node={inspectedNode}
      connectionIndex={connectionIndex}
    />
  );
}
