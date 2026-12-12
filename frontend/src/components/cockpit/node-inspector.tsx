/** Left-panel inspector container projecting selected node spec and connections. */

import { useMemo } from "react";
import { Layers, MousePointerClick } from "lucide-react";
import { AddRootComponentAction } from "@/components/cockpit/canvas/canvas-empty-state";
import { NodeInspectorEditor } from "@/components/cockpit/inspector/node-inspector-editor";
import { useSelectedNode } from "@/hooks/use-selected-node";
import {
  collectSubtreeNodeIds,
  countDependentStagedChanges,
} from "@/lib/inspector";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { GraphEdge, GraphNode } from "@/types/cockpit";

/**
 * Node inspector panel for editing architecture metadata, managing staged state,
 * and inspecting connections for the selected canvas node.
 */
export function NodeInspector() {
  const activeProjectId = useCockpitStore(
    (state) => state.activeProject?.id ?? null,
  );
  const addChildNode = useCockpitStore((state) => state.addChildNode);
  const {
    projectNodes,
    projectEdges,
    stagedChanges,
    preview,
    selectedPreviewNode,
    selectedNode,
    isProposed,
    isRunning,
  } = useSelectedNode();

  const stagedCreateChange = useMemo(() => {
    if (!stagedChanges || !selectedPreviewNode || !isProposed) return null;
    return (
      stagedChanges.find(
        (change) =>
          change.status !== "rejected" &&
          change.op === "create_node" &&
          (change.targetId === selectedPreviewNode.id ||
            change.payload.id === selectedPreviewNode.id),
      ) ?? null
    );
  }, [stagedChanges, selectedPreviewNode, isProposed]);

  const previewNodes = useMemo(() => preview?.nodes ?? [], [preview]);

  const activePreviewEdges = useMemo(
    () =>
      (preview?.edges ?? []).filter((edge) => edge.ghostState !== "deleted"),
    [preview],
  );

  const parentName = useMemo(() => {
    if (!selectedNode?.parentId) return null;
    const parent = previewNodes.find(
      (candidate) => candidate.id === selectedNode.parentId,
    );
    return parent?.name ?? selectedNode.parentId;
  }, [previewNodes, selectedNode]);

  const nodesById = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const candidate of previewNodes) {
      map.set(candidate.id, candidate);
    }
    return map;
  }, [previewNodes]);

  const proposedEdgeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const edge of activePreviewEdges) {
      if (edge.ghostState === "proposed") {
        ids.add(edge.id);
      }
    }
    return ids;
  }, [activePreviewEdges]);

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

  const reverseRelationEdgeIds = useMemo(() => {
    const ids = new Set<string>();
    const relationPairs = new Set<string>();
    for (const edge of activePreviewEdges) {
      if (edge.kind === "relation") {
        relationPairs.add(`${edge.source}->${edge.target}`);
      }
    }
    for (const edge of activePreviewEdges) {
      if (
        edge.kind === "relation" &&
        relationPairs.has(`${edge.target}->${edge.source}`)
      ) {
        ids.add(edge.id);
      }
    }
    return ids;
  }, [activePreviewEdges]);

  const subtreeNodeIds = useMemo(() => {
    if (!projectNodes || !projectEdges || !selectedNode || isProposed) {
      return new Set<string>();
    }
    return collectSubtreeNodeIds(projectNodes, projectEdges, selectedNode.id);
  }, [projectNodes, projectEdges, selectedNode, isProposed]);

  const descendantCount = Math.max(0, subtreeNodeIds.size - 1);

  const dependentStagedCount = useMemo(() => {
    if (!projectEdges || !stagedChanges || !selectedNode || isProposed) {
      return 0;
    }
    return countDependentStagedChanges(
      subtreeNodeIds,
      projectEdges,
      stagedChanges,
    );
  }, [projectEdges, stagedChanges, selectedNode, subtreeNodeIds, isProposed]);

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
              Prompt the agent to generate your architecture, or add a root
              component manually.
            </p>
          </div>
          <AddRootComponentAction
            onCreateRoot={(name) => addChildNode(null, { name })}
            inputClassName="flex w-full max-w-64 items-center gap-1.5"
          />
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
            Select a node on the canvas to inspect or edit its spec and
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
      isProposed={isProposed}
      stagedCreateChange={stagedCreateChange}
      parentName={parentName}
      descendantCount={descendantCount}
      dependentStagedCount={dependentStagedCount}
      outgoingEdges={outgoingEdges}
      incomingEdges={incomingEdges}
      reverseRelationEdgeIds={reverseRelationEdgeIds}
      proposedEdgeIds={proposedEdgeIds}
      nodesById={nodesById}
      isRunning={isRunning}
    />
  );
}
