/** Left-panel inspector container projecting selected node spec and connections. */

import { useMemo } from "react";
import { Layers, MousePointerClick } from "lucide-react";
import { GetStartedPromptButton } from "@/components/cockpit/canvas/canvas-empty-state";
import { NodeInspectorEditor } from "@/components/cockpit/inspector/node-inspector-editor";
import { useSelectedNode } from "@/hooks/use-selected-node";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { GraphEdge, GraphNode } from "@/types/cockpit";

/**
 * Node inspector panel for inspecting architecture specifications
 * and connections for the selected canvas node.
 */
export function NodeInspector() {
  const activeProjectId = useCockpitStore(
    (state) => state.activeProject?.id ?? null,
  );
  const requestFocusPrompt = useCockpitStore(
    (state) => state.requestFocusPrompt,
  );
  const { preview, selectedNode } = useSelectedNode();

  const previewNodes = useMemo(() => preview?.nodes ?? [], [preview]);

  const activePreviewEdges = useMemo(
    () =>
      (preview?.edges ?? []).filter((edge) => edge.ghostState !== "deleted"),
    [preview],
  );

  const nodesById = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const candidate of previewNodes) {
      map.set(candidate.id, candidate);
    }
    return map;
  }, [previewNodes]);

  const { outgoingEdges, incomingEdges } = useMemo(() => {
    if (!selectedNode) {
      return {
        outgoingEdges: [] as GraphEdge[],
        incomingEdges: [] as GraphEdge[],
      };
    }
    const sortByKindThenLabel = (left: GraphEdge, right: GraphEdge): number => {
      if (left.kind !== right.kind) {
        return left.kind === "relation" ? -1 : 1;
      }
      return left.label.localeCompare(right.label);
    };
    const outgoing = activePreviewEdges
      .filter((edge) => edge.source === selectedNode.id)
      .sort(sortByKindThenLabel);
    const incoming = activePreviewEdges
      .filter((edge) => edge.target === selectedNode.id)
      .sort(sortByKindThenLabel);
    return { outgoingEdges: outgoing, incomingEdges: incoming };
  }, [activePreviewEdges, selectedNode]);

  if (!selectedNode) {
    if (activeProjectId !== null && previewNodes.length === 0) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-full border border-border bg-muted/50 text-muted-foreground">
            <Layers className="size-5" />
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
          <MousePointerClick className="size-5" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">
            No node selected
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Select a node on the canvas to inspect its specifications and
            connections.
          </p>
        </div>
      </div>
    );
  }

  return (
    <NodeInspectorEditor
      key={selectedNode.id}
      node={selectedNode}
      outgoingEdges={outgoingEdges}
      incomingEdges={incomingEdges}
      nodesById={nodesById}
    />
  );
}
