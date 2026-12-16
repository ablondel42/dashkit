import { useMemo, useState } from "react";
import { GraphPath } from "lucide-react";
import { HoverScrollArea } from "@/components/layout/hover-scroll-area";
import { ConnectionRow } from "@/components/connections/connection-row";
import { ConnectionGroup } from "@/components/connections/connection-group";
import { Badge } from "@/components/ui/badge";
import { useSelectedNode } from "@/hooks/use-selected-node";
import { buildConnectionIndex } from "@/lib/connections";
import type { ConnectionIndex } from "@/lib/connections";
import { useWorkspaceStore } from "@/store/use-workspace-store";
import type { GraphNode } from "@/types/project";

interface ConnectionsPanelBodyProps {
  node: GraphNode;
  connectionIndex: ConnectionIndex;
  onSelectNode: (nodeId: string) => void;
}

function ConnectionsPanelBody({
  node,
  connectionIndex,
  onSelectNode,
}: ConnectionsPanelBodyProps) {
  const [outgoingOpen, setOutgoingOpen] = useState(true);
  const [incomingOpen, setIncomingOpen] = useState(true);

  const outgoingFlow = connectionIndex.outgoing.get(node.id) ?? [];
  const incomingFlow = connectionIndex.incoming.get(node.id) ?? [];
  const totalConnections = outgoingFlow.length + incomingFlow.length;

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
            <Badge
              variant="secondary"
              className="h-5 shrink-0 px-1.5 text-[10px]"
            >
              {totalConnections}
            </Badge>
          </div>

          {totalConnections === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-center text-xs text-muted-foreground">
              No data flow connections for this component.
            </div>
          ) : (
            <div className="space-y-4">
              <ConnectionGroup
                direction="outgoing"
                selectedNodeId={node.id}
                edges={outgoingFlow}
                index={connectionIndex}
                open={outgoingOpen}
                onOpenChange={setOutgoingOpen}
                onSelectNode={onSelectNode}
              />
              <ConnectionGroup
                direction="incoming"
                selectedNodeId={node.id}
                edges={incomingFlow}
                index={connectionIndex}
                open={incomingOpen}
                onOpenChange={setIncomingOpen}
                onSelectNode={onSelectNode}
              />
            </div>
          )}
        </section>
      </HoverScrollArea>
    </div>
  );
}

function AllConnectionsPanelBody({
  connectionIndex,
  onSelectNode,
}: {
  connectionIndex: ConnectionIndex;
  onSelectNode: (nodeId: string) => void;
}) {
  const edges = connectionIndex.allEdges;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <HoverScrollArea className="min-h-0 flex-1 overflow-hidden">
        <section className="space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="min-w-0 truncate text-xs font-semibold text-foreground">
              All connections
            </h3>
            <Badge
              variant="secondary"
              className="h-5 shrink-0 px-1.5 text-[10px]"
            >
              {edges.length}
            </Badge>
          </div>

          {edges.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-center text-xs text-muted-foreground">
              No data flow connections yet.
            </div>
          ) : (
            <div className="space-y-0.5">
              {edges.map((edge) => (
                <ConnectionRow
                  key={edge.id}
                  direction="outgoing"
                  selectedNodeId={edge.source}
                  edge={edge}
                  index={connectionIndex}
                  onSelectNode={onSelectNode}
                />
              ))}
            </div>
          )}
        </section>
      </HoverScrollArea>
    </div>
  );
}

export function ConnectionsPanel() {
  const activeProjectId = useWorkspaceStore(
    (state) => state.activeProject?.id ?? null,
  );
  const connectionsFocusNodeId = useWorkspaceStore((state) => state.connectionsFocusNodeId);
  const setSelectedNodeId = useWorkspaceStore((state) => state.setSelectedNodeId);
  const setConnectionsFocusNodeId = useWorkspaceStore(
    (state) => state.setConnectionsFocusNodeId,
  );
  const { projected } = useSelectedNode();

  const previewNodes = useMemo(() => projected?.nodes ?? [], [projected]);
  const previewEdges = useMemo(() => projected?.edges ?? [], [projected]);

  const connectionIndex = useMemo(
    () => buildConnectionIndex(previewNodes, previewEdges),
    [previewNodes, previewEdges],
  );

  const flowFocusNode = useMemo(
    () =>
      connectionsFocusNodeId
        ? (previewNodes.find((item) => item.id === connectionsFocusNodeId) ?? null)
        : null,
    [connectionsFocusNodeId, previewNodes],
  );

  const handleSelectNode = (nodeId: string): void => {
    setSelectedNodeId(nodeId, { focusCanvas: true });
    const hasFlowEdges =
      (connectionIndex.outgoing.get(nodeId)?.length ?? 0) > 0 ||
      (connectionIndex.incoming.get(nodeId)?.length ?? 0) > 0;
    if (hasFlowEdges) {
      setConnectionsFocusNodeId(nodeId);
    }
  };

  if (activeProjectId !== null && previewNodes.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="flex size-10 items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground">
          <GraphPath className="size-5" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">
            No components yet
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Prompt the agent to generate your architecture.
          </p>
        </div>
      </div>
    );
  }

  if (flowFocusNode) {
    return (
      <ConnectionsPanelBody
        key={flowFocusNode.id}
        node={flowFocusNode}
        connectionIndex={connectionIndex}
        onSelectNode={handleSelectNode}
      />
    );
  }

  return (
    <AllConnectionsPanelBody
      connectionIndex={connectionIndex}
      onSelectNode={handleSelectNode}
    />
  );
}
