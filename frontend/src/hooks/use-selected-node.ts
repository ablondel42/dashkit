/** Shared hook projecting the currently selected canvas node, preview metadata, and prompt history. */

import { useMemo } from "react";
import { buildPreviewGraph } from "@/lib/layout/preview";
import { useCockpitStore } from "@/store/useCockpitStore";
import type {
  GraphNode,
  Project,
  PromptEntry,
} from "@/types/cockpit";
import type { PreviewGraph, PreviewNode } from "@/types/layout";

interface SelectedNodeState {
  activeProject: Project | null;
  preview: PreviewGraph | null;
  selectedPreviewNode: PreviewNode | null;
  selectedNode: GraphNode | null;
  isProposed: boolean;
  nodeHistory: PromptEntry[];
  isRunning: boolean;
}

/** Derive the selected node (committed or staged-proposed) and its prompt execution state. */
export function useSelectedNode(): SelectedNodeState {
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

  const nodeHistory = useMemo(() => {
    if (!activeProject || !selectedNode) return [];
    return activeProject.promptHistory.filter(
      (entry) => entry.nodeId === selectedNode.id,
    );
  }, [activeProject, selectedNode]);

  const isRunning = selectedNode
    ? Boolean(runningNodeIds[selectedNode.id]) ||
      nodeHistory.some((entry) => entry.status === "running")
    : false;

  return {
    activeProject,
    preview,
    selectedPreviewNode,
    selectedNode,
    isProposed,
    nodeHistory,
    isRunning,
  };
}
