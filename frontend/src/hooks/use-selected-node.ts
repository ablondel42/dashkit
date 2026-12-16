import { useMemo } from "react";
import { buildProjectedGraph } from "@/lib/projected-graph";
import { useWorkspaceStore } from "@/store/use-workspace-store";
import type { PendingChange } from "@/types/changes";
import type { ChatMessage, ContextUsage } from "@/types/chat";
import type {
  GraphEdge,
  GraphNode,
  ProjectedGraph,
  ProjectedNode,
} from "@/types/project";

interface SelectedNodeState {
  projectNodes: GraphNode[] | undefined;
  projectEdges: GraphEdge[] | undefined;
  pendingChanges: PendingChange[] | undefined;
  projected: ProjectedGraph | null;
  selectedProjectedNode: ProjectedNode | null;
  selectedNode: GraphNode | null;
  isAdded: boolean;
  isRunning: boolean;
}

export function useSelectedNode(): SelectedNodeState {
  const projectNodes = useWorkspaceStore((state) => state.activeProject?.nodes);
  const projectEdges = useWorkspaceStore((state) => state.activeProject?.edges);
  const pendingChanges = useWorkspaceStore(
    (state) => state.activeProject?.pendingChanges,
  );
  const selectedNodeId = useWorkspaceStore((state) => state.selectedNodeId);
  const isRunning = useWorkspaceStore((state) =>
    state.selectedNodeId
      ? Boolean(state.runningNodeIds[state.selectedNodeId])
      : false,
  );

  const projected = useMemo(
    () =>
      projectNodes && projectEdges && pendingChanges
        ? buildProjectedGraph(projectNodes, projectEdges, pendingChanges)
        : null,
    [projectNodes, projectEdges, pendingChanges],
  );

  const selectedProjectedNode = useMemo(() => {
    if (!projected || !selectedNodeId) return null;
    return projected.nodes.find((node) => node.id === selectedNodeId) ?? null;
  }, [projected, selectedNodeId]);

  const selectedNode: GraphNode | null = useMemo(() => {
    if (!selectedProjectedNode) return null;
    return {
      id: selectedProjectedNode.id,
      kind: selectedProjectedNode.kind,
      containerType: selectedProjectedNode.containerType,
      name: selectedProjectedNode.name,
      description: selectedProjectedNode.description,
      tags: selectedProjectedNode.tags,
      prompt: selectedProjectedNode.prompt,
      parentId: selectedProjectedNode.parentId,
      isolatedSession: selectedProjectedNode.isolatedSession,
      collapsed: selectedProjectedNode.collapsed,
      createdBy: selectedProjectedNode.createdBy,
    };
  }, [selectedProjectedNode]);

  const isAdded = selectedProjectedNode?.changeState === "added";

  return {
    projectNodes,
    projectEdges,
    pendingChanges,
    projected,
    selectedProjectedNode,
    selectedNode,
    isAdded,
    isRunning,
  };
}

export function selectScopeContextUsage(
  messages: ChatMessage[] | undefined,
  scope: string | null,
  clearedMarkers: Record<string, string>,
): ContextUsage | null {
  if (!scope || !messages || messages.length === 0) return null;
  const scopeCutoff = clearedMarkers[scope];
  const globalCutoff = clearedMarkers["*"];

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (
      (scopeCutoff && message.id === scopeCutoff) ||
      (globalCutoff && message.id === globalCutoff)
    ) {
      return null;
    }
    if (
      message.sessionScope === scope &&
      message.contextUsage &&
      message.contextUsage.size > 0
    ) {
      return message.contextUsage;
    }
  }
  return null;
}

export function useScopeContextUsage(
  scope: string | null,
): ContextUsage | null {
  return useWorkspaceStore((state) =>
    selectScopeContextUsage(
      state.activeProject?.messages,
      scope,
      state.clearedContextMarkers,
    ),
  );
}
