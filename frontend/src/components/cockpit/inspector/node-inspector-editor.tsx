/** Read-only node inspector body displaying specifications and connections. */

import { HoverScrollArea } from "@/components/cockpit/hover-scroll-area";
import { ConnectionListGroup } from "@/components/cockpit/inspector/connection-list-group";
import { NodeSpecSection } from "@/components/cockpit/inspector/node-spec-section";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { GraphEdge, GraphNode } from "@/types/cockpit";

interface NodeInspectorEditorProps {
  node: GraphNode;
  outgoingEdges: GraphEdge[];
  incomingEdges: GraphEdge[];
  nodesById: Map<string, GraphNode>;
}

/** Render read-only node specifications and directional connections for one node. */
export function NodeInspectorEditor({
  node,
  outgoingEdges,
  incomingEdges,
  nodesById,
}: NodeInspectorEditorProps) {
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <HoverScrollArea className="min-h-0 flex-1 overflow-hidden">
        <div className="min-w-0 space-y-5 p-4">
          <NodeSpecSection
            name={node.name}
            description={node.description}
            tags={node.tags}
          />

          <Separator />

          {/* Connections Section (Edge Labels) */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Connections
              </h3>
              <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                {outgoingEdges.length + incomingEdges.length}
              </Badge>
            </div>

            {outgoingEdges.length === 0 && incomingEdges.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-center text-xs text-muted-foreground">
                No connections for this node yet.
              </div>
            ) : (
              <div className="space-y-3">
                <ConnectionListGroup
                  direction="outgoing"
                  edges={outgoingEdges}
                  nodesById={nodesById}
                  onSelectNode={setSelectedNodeId}
                />
                <ConnectionListGroup
                  direction="incoming"
                  edges={incomingEdges}
                  nodesById={nodesById}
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
