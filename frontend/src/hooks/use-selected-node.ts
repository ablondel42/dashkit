/** Shared hook projecting the currently selected canvas node, preview metadata, and prompt history. */

import { useMemo } from "react";
import { buildPreviewGraph } from "@/lib/layout/preview";
import { useCockpitStore } from "@/store/useCockpitStore";
import type {
  GraphEdge,
  GraphNode,
  PromptEntry,
  SessionContextUsage,
  StagedChange,
} from "@/types/cockpit";
import type { PreviewGraph, PreviewNode } from "@/types/layout";

const EMPTY_PROMPT_HISTORY: PromptEntry[] = [];

interface SelectedNodeState {
  projectNodes: GraphNode[] | undefined;
  projectEdges: GraphEdge[] | undefined;
  stagedChanges: StagedChange[] | undefined;
  preview: PreviewGraph | null;
  selectedPreviewNode: PreviewNode | null;
  selectedNode: GraphNode | null;
  isProposed: boolean;
  isRunning: boolean;
}

/** Derive the selected node (committed or staged-proposed) without subscribing to promptHistory streaming. */
export function useSelectedNode(): SelectedNodeState {
  const projectNodes = useCockpitStore((state) => state.activeProject?.nodes);
  const projectEdges = useCockpitStore((state) => state.activeProject?.edges);
  const stagedChanges = useCockpitStore(
    (state) => state.activeProject?.stagedChanges,
  );
  const selectedNodeId = useCockpitStore((state) => state.selectedNodeId);
  const isRunning = useCockpitStore((state) =>
    state.selectedNodeId
      ? Boolean(state.runningNodeIds[state.selectedNodeId])
      : false,
  );

  const preview = useMemo(
    () =>
      projectNodes && projectEdges && stagedChanges
        ? buildPreviewGraph(projectNodes, projectEdges, stagedChanges)
        : null,
    [projectNodes, projectEdges, stagedChanges],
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

  return {
    projectNodes,
    projectEdges,
    stagedChanges,
    preview,
    selectedPreviewNode,
    selectedNode,
    isProposed,
    isRunning,
  };
}

/** Subscribe strictly to prompt history entries belonging to one selected node ID. */
export function useSelectedNodeHistory(nodeId: string | null): PromptEntry[] {
  const promptHistory = useCockpitStore(
    (state) => state.activeProject?.promptHistory,
  );

  return useMemo(() => {
    if (!promptHistory || !nodeId) return EMPTY_PROMPT_HISTORY;
    return promptHistory.filter((entry) => entry.nodeId === nodeId);
  }, [promptHistory, nodeId]);
}

/** Resolve latest live context usage for an ACP scope respecting clear/revert cutoffs. */
export function selectScopeContextUsage(
  history: PromptEntry[] | undefined,
  scope: string | null,
  clearedMarkers: Record<string, string>,
): SessionContextUsage | null {
  if (!scope || !history || history.length === 0) return null;
  const scopeCutoff = clearedMarkers[scope];
  const globalCutoff = clearedMarkers["*"];

  for (let i = history.length - 1; i >= 0; i -= 1) {
    const entry = history[i];
    if (
      (scopeCutoff && entry.id === scopeCutoff) ||
      (globalCutoff && entry.id === globalCutoff)
    ) {
      return null;
    }
    if (
      entry.sessionScope === scope &&
      entry.contextUsage &&
      entry.contextUsage.size > 0
    ) {
      return entry.contextUsage;
    }
  }
  return null;
}

/** Subscribe strictly to the active ACP session's latest context usage for one scope. */
export function useScopeContextUsage(
  scope: string | null,
): SessionContextUsage | null {
  return useCockpitStore((state) =>
    selectScopeContextUsage(
      state.activeProject?.promptHistory,
      scope,
      state.clearedContextMarkers,
    ),
  );
}
