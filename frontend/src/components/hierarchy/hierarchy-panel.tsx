import { Component, MousePointerClick } from "lucide-react";
import { NodeDetails } from "@/components/hierarchy/node-details";
import { NodeTree } from "@/components/hierarchy/node-tree";
import { HoverScrollArea } from "@/components/layout/hover-scroll-area";
import { useSelectedNode } from "@/hooks/use-selected-node";
import { resolveNodeTreeFocusPlan } from "@/lib/canvas/focus";
import { findRootNode } from "@/store/helpers";
import { useWorkspaceStore } from "@/store/use-workspace-store";
import type { ProjectedNode } from "@/types/project";

export function HierarchyPanel() {
  const activeProjectId = useWorkspaceStore(
    (state) => state.activeProject?.id ?? null,
  );
  const canvasView = useWorkspaceStore((state) => state.canvasView);
  const hierarchyFocusNodeId = useWorkspaceStore(
    (state) => state.hierarchyFocusNodeId,
  );
  const hierarchyExpandedAll = useWorkspaceStore(
    (state) => state.hierarchyExpandedAll,
  );
  const setCanvasView = useWorkspaceStore((state) => state.setCanvasView);
  const setSelectedNodeId = useWorkspaceStore((state) => state.setSelectedNodeId);
  const setHierarchyFocusNodeId = useWorkspaceStore(
    (state) => state.setHierarchyFocusNodeId,
  );
  const setHierarchyExpandedAll = useWorkspaceStore(
    (state) => state.setHierarchyExpandedAll,
  );

  const { projected, selectedNode } = useSelectedNode();
  const projectedNodes = projected?.nodes ?? [];
  const inspectedNode =
    selectedNode ?? findRootNode(projectedNodes) ?? projectedNodes[0] ?? null;

  if (!inspectedNode) {
    if (activeProjectId !== null && projectedNodes.length === 0) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground">
            <Component className="size-5" />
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
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="flex size-10 items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground">
          <MousePointerClick className="size-5" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">
            No node selected
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Select a node on the canvas to inspect its specifications.
          </p>
        </div>
      </div>
    );
  }

  const handleSelectNode = (
    targetNode: ProjectedNode,
    hasChildren: boolean,
    isExpanding: boolean,
  ): void => {
    if (canvasView !== "hierarchy") {
      setCanvasView("hierarchy");
    }

    const plan = resolveNodeTreeFocusPlan(targetNode, hasChildren, isExpanding);
    setHierarchyFocusNodeId(plan.hierarchyFocusNodeId);
    setSelectedNodeId(plan.selectedNodeId, {
      focusCanvas: plan.focusCanvas,
    });
  };

  const handleToggleAll = (expanded: boolean): void => {
    setHierarchyExpandedAll(expanded);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <HoverScrollArea className="min-h-0 flex-1 overflow-hidden">
        <div className="min-w-0 divide-y divide-border">
          <div className="p-4">
            <NodeDetails
              name={inspectedNode.name}
              description={inspectedNode.description}
              tags={inspectedNode.tags}
            />
          </div>

          <div className="p-4">
            <NodeTree
              key={activeProjectId ?? "none"}
              nodes={projectedNodes}
              selectedNodeId={inspectedNode.id}
              focusedNodeId={hierarchyFocusNodeId}
              expandedAll={hierarchyExpandedAll}
              onSelectNode={handleSelectNode}
              onToggleAll={handleToggleAll}
            />
          </div>
        </div>
      </HoverScrollArea>
    </div>
  );
}
