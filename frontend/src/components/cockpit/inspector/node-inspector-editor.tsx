/** Read-only node inspector body displaying specifications and the component explorer. */

import { HoverScrollArea } from "@/components/cockpit/hover-scroll-area";
import { NodeExplorer } from "@/components/cockpit/inspector/node-explorer";
import { NodeSpecSection } from "@/components/cockpit/inspector/node-spec-section";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { GraphNode } from "@/types/cockpit";
import type { PreviewNode } from "@/types/layout";

interface NodeInspectorEditorProps {
  projectKey: string;
  node: GraphNode;
  nodes: PreviewNode[];
}

/** Render read-only node specifications and the collapsible component explorer. */
export function NodeInspectorEditor({
  projectKey,
  node,
  nodes,
}: NodeInspectorEditorProps) {
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const setArchitectureFocusNodeId = useCockpitStore(
    (state) => state.setArchitectureFocusNodeId,
  );

  const handleSelectNode = (
    targetNode: PreviewNode,
    hasChildren: boolean,
    isExpanding: boolean,
  ): void => {
    if (!targetNode.parentId) {
      setArchitectureFocusNodeId(null);
      setSelectedNodeId(null);
      return;
    }
    const targetFocusId = hasChildren
      ? isExpanding
        ? targetNode.id
        : targetNode.parentId
      : targetNode.parentId;
    setArchitectureFocusNodeId(targetFocusId);
    setSelectedNodeId(targetNode.id, { focusCanvas: true });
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
              onSelectNode={handleSelectNode}
            />
          </div>
        </div>
      </HoverScrollArea>
    </div>
  );
}
