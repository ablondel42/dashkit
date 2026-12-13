import { HoverScrollArea } from "@/components/cockpit/hover-scroll-area";
import { NodeExplorer } from "@/components/cockpit/inspector/node-explorer";
import { NodeSpecSection } from "@/components/cockpit/inspector/node-spec-section";
import { resolveExplorerFocusPlan } from "@/lib/canvas/focus";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { GraphNode } from "@/types/cockpit";
import type { PreviewNode } from "@/types/layout";

interface NodeInspectorEditorProps {
  projectKey: string;
  node: GraphNode;
  nodes: PreviewNode[];
}

export function NodeInspectorEditor({
  projectKey,
  node,
  nodes,
}: NodeInspectorEditorProps) {
  const diagramView = useCockpitStore((state) => state.diagramView);
  const architectureFocusNodeId = useCockpitStore(
    (state) => state.architectureFocusNodeId,
  );
  const architectureExpandedAll = useCockpitStore(
    (state) => state.architectureExpandedAll,
  );
  const setDiagramView = useCockpitStore((state) => state.setDiagramView);
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const setArchitectureFocusNodeId = useCockpitStore(
    (state) => state.setArchitectureFocusNodeId,
  );
  const setArchitectureExpandedAll = useCockpitStore(
    (state) => state.setArchitectureExpandedAll,
  );

  const handleSelectNode = (
    targetNode: PreviewNode,
    hasChildren: boolean,
    isExpanding: boolean,
  ): void => {
    if (diagramView !== "architecture") {
      setDiagramView("architecture");
    }

    const plan = resolveExplorerFocusPlan(targetNode, hasChildren, isExpanding);
    setArchitectureFocusNodeId(plan.architectureFocusNodeId);
    setSelectedNodeId(plan.selectedNodeId, {
      focusCanvas: plan.focusCanvas,
    });
  };

  const handleToggleAll = (expanded: boolean): void => {
    setArchitectureExpandedAll(expanded);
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

          <div className="p-4">
            <NodeExplorer
              key={projectKey}
              nodes={nodes}
              selectedNodeId={node.id}
              focusedNodeId={architectureFocusNodeId}
              expandedAll={architectureExpandedAll}
              onSelectNode={handleSelectNode}
              onToggleAll={handleToggleAll}
            />
          </div>
        </div>
      </HoverScrollArea>
    </div>
  );
}
