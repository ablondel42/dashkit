/** Right-panel inspector container projecting selected node state and connections. */

import { useMemo } from "react";
import { MousePointerClick } from "lucide-react";
import { NodeInspectorEditor } from "@/components/cockpit/inspector/node-inspector-editor";
import {
  collectSubtreeNodeIds,
  countDependentStagedChanges,
} from "@/lib/inspector";
import { buildPreviewGraph } from "@/lib/layout/preview";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { GraphEdge, GraphNode } from "@/types/cockpit";

/**
 * Node inspector panel for editing architecture metadata, running agent prompts,
 * and streaming live activity for the selected canvas node.
 */
export function NodeInspector() {
  const activeProject = useCockpitStore((state) => state.activeProject);
  const selectedNodeId = useCockpitStore((state) => state.selectedNodeId);
  const runningNodeIds = useCockpitStore((state) => state.runningNodeIds);

  const preview = useMemo(
    () =>
      activeProject
        ? buildPreviewGraph(
            activeProject.nodes,
            activeProject.edges,
            activeProject.stagedChanges,
          )
        : null,
    [activeProject],
  );

  const selectedPreviewNode = useMemo(() => {
    if (!preview || !selectedNodeId) return null;
    return preview.nodes.find((node) => node.id === selectedNodeId) ?? null;
  }, [preview, selectedNodeId]);

  const selectedNode: GraphNode | null = useMemo(() => {
    if (!selectedPreviewNode) return null;
    return {
      id: selectedPreviewNode.id,
      kind: selectedPreviewNode.kind,
      containerType: selectedPreviewNode.containerType,
      name: selectedPreviewNode.name,
      description: selectedPreviewNode.description,
      tags: selectedPreviewNode.tags,
      prompt: selectedPreviewNode.prompt,
      parentId: selectedPreviewNode.parentId,
      isolatedSession: selectedPreviewNode.isolatedSession,
      collapsed: selectedPreviewNode.collapsed,
      createdBy: selectedPreviewNode.createdBy,
    };
  }, [selectedPreviewNode]);

  const isProposed = selectedPreviewNode?.ghostState === "proposed";

  const stagedCreateChange = useMemo(() => {
    if (!activeProject || !selectedPreviewNode || !isProposed) return null;
    return (
      activeProject.stagedChanges.find(
        (change) =>
          change.status !== "rejected" &&
          change.op === "create_node" &&
          (change.targetId === selectedPreviewNode.id ||
            change.payload.id === selectedPreviewNode.id),
      ) ?? null
    );
  }, [activeProject, selectedPreviewNode, isProposed]);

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

  const nodeHistory = useMemo(() => {
    if (!activeProject || !selectedNode || isProposed) return [];
    return activeProject.promptHistory.filter(
      (entry) => entry.nodeId === selectedNode.id,
    );
  }, [activeProject, selectedNode, isProposed]);

  const subtreeNodeIds = useMemo(() => {
    if (!activeProject || !selectedNode || isProposed) return new Set<string>();
    return collectSubtreeNodeIds(
      activeProject.nodes,
      activeProject.edges,
      selectedNode.id,
    );
  }, [activeProject, selectedNode, isProposed]);

  const descendantCount = Math.max(0, subtreeNodeIds.size - 1);

  const dependentStagedCount = useMemo(() => {
    if (!activeProject || !selectedNode || isProposed) return 0;
    return countDependentStagedChanges(
      subtreeNodeIds,
      activeProject.edges,
      activeProject.stagedChanges,
    );
  }, [activeProject, selectedNode, subtreeNodeIds, isProposed]);

  if (!selectedNode) {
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
            Select a node on the canvas to inspect, edit, or prompt it.
          </p>
        </div>
      </div>
    );
  }

  const isRunning =
    !isProposed &&
    (Boolean(runningNodeIds[selectedNode.id]) ||
      nodeHistory.some((entry) => entry.status === "running"));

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
      history={nodeHistory}
      isRunning={isRunning}
    />
  );
}
