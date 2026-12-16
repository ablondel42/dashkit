import { useCallback, useEffect, useRef, useState } from "react";
import type { NodeMouseHandler, OnSelectionChangeParams } from "@xyflow/react";
import { hasNodeDoubleClickAction } from "@/lib/canvas/builders";
import { useWorkspaceStore } from "@/store/use-workspace-store";
import type { CanvasNode } from "@/types/canvas";
import type { CanvasView } from "@/types/canvas";
import type { SidebarTab } from "@/types/store";
import type { HierarchyBreadcrumb } from "@/types/canvas";

interface UseCanvasInteractionsOptions {
  canvasScopeKey: string;
  canvasView: CanvasView;
  activeProjectId: string | null;
  layoutProjectId: string | null;
  breadcrumbs: HierarchyBreadcrumb[];
  setSelectedNodeId: (
    nodeId: string | null,
    options?: { focusCanvas?: boolean },
  ) => void;
  setHierarchyFocusNodeId: (nodeId: string | null) => void;
  hierarchyExpandedAll: boolean;
  setHierarchyExpandedAll: (expanded: boolean) => void;
  connectionsFocusNodeId: string | null;
  setConnectionsFocusNodeId: (nodeId: string | null) => void;
  setActiveTab: (tab: SidebarTab) => void;
  requestExpandNodePanels: () => void;
}

export function useCanvasInteractions({
  canvasScopeKey,
  canvasView,
  activeProjectId,
  layoutProjectId,
  breadcrumbs,
  setSelectedNodeId,
  setHierarchyFocusNodeId,
  hierarchyExpandedAll,
  setHierarchyExpandedAll,
  connectionsFocusNodeId,
  setConnectionsFocusNodeId,
  setActiveTab,
  requestExpandNodePanels,
}: UseCanvasInteractionsOptions): {
  hoveredNodeId: string | null;
  handleNodeClick: NodeMouseHandler<CanvasNode>;
  handleSelectionChange: (params: OnSelectionChangeParams) => void;
  handleNodeDoubleClick: NodeMouseHandler<CanvasNode>;
  handlePaneClick: () => void;
  handleNodeMouseEnter: NodeMouseHandler<CanvasNode>;
  handleNodeMouseLeave: NodeMouseHandler<CanvasNode>;
} {
  const [hoveredNode, setHoveredNode] = useState<{
    scopeKey: string;
    id: string;
  } | null>(null);
  const pendingPanelsExpandTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);

  const clearPendingPanelsExpand = useCallback(() => {
    if (pendingPanelsExpandTimerRef.current !== null) {
      clearTimeout(pendingPanelsExpandTimerRef.current);
      pendingPanelsExpandTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPendingPanelsExpand();
    };
  }, [clearPendingPanelsExpand]);

  const scheduleNodePanelsOpen = useCallback(
    (node: CanvasNode) => {
      clearPendingPanelsExpand();
      const {
        leftPanelOpen,
        rightPanelOpen,
        canvasView: currentDiagramView,
      } = useWorkspaceStore.getState();
      if (leftPanelOpen && rightPanelOpen) {
        return;
      }
      if (
        currentDiagramView === "hierarchy" ||
        !hasNodeDoubleClickAction(node, currentDiagramView)
      ) {
        requestExpandNodePanels();
        return;
      }
      pendingPanelsExpandTimerRef.current = setTimeout(() => {
        pendingPanelsExpandTimerRef.current = null;
        requestExpandNodePanels();
      }, 200);
    },
    [clearPendingPanelsExpand, requestExpandNodePanels],
  );

  const handleNodeClick: NodeMouseHandler<CanvasNode> = useCallback(
    (event, node) => {
      if (event.target instanceof Element && event.target.closest("button")) {
        return;
      }
      clearPendingPanelsExpand();

      const { activeTab, selectedNodeId: currentSelectedId } =
        useWorkspaceStore.getState();
      if (activeTab === "changes") {
        setActiveTab(canvasView === "connections" ? "connections" : "hierarchy");
      }

      if (canvasView === "hierarchy") {
        if (node.data.isAncestor) {
          const targetFocusId = node.data.node.parentId
            ? node.data.node.id
            : null;
          setHoveredNode(null);
          setHierarchyFocusNodeId(targetFocusId);
          setSelectedNodeId(targetFocusId, {
            focusCanvas: targetFocusId !== null,
          });
        } else if (!node.data.node.parentId) {
          setSelectedNodeId(null);
        } else if (node.data.isFocusedSubtreeRoot) {
          if (currentSelectedId === node.id) {
            const targetParentId = node.data.parentFocusId ?? null;
            setHoveredNode(null);
            setHierarchyFocusNodeId(targetParentId);
            setSelectedNodeId(targetParentId, {
              focusCanvas: targetParentId !== null,
            });
          } else {
            setSelectedNodeId(node.id, { focusCanvas: true });
          }
        } else if ((node.data.internalChildCount ?? 0) > 0) {
          setHoveredNode(null);
          setHierarchyFocusNodeId(node.id);
          setSelectedNodeId(node.id, { focusCanvas: true });
        } else {
          setSelectedNodeId(node.id, { focusCanvas: true });
        }
        scheduleNodePanelsOpen(node);
        return;
      }

      if (canvasView === "connections") {
        if (connectionsFocusNodeId === node.id) {
          setHoveredNode(null);
          setConnectionsFocusNodeId(null);
          setSelectedNodeId(null);
        } else {
          setHoveredNode(null);
          setConnectionsFocusNodeId(node.id);
          setSelectedNodeId(node.id, { focusCanvas: true });
        }
        scheduleNodePanelsOpen(node);
        return;
      }

      setSelectedNodeId(node.id, { focusCanvas: true });
      scheduleNodePanelsOpen(node);
    },
    [
      clearPendingPanelsExpand,
      canvasView,
      connectionsFocusNodeId,
      scheduleNodePanelsOpen,
      setActiveTab,
      setHierarchyFocusNodeId,
      setConnectionsFocusNodeId,
      setSelectedNodeId,
    ],
  );

  const handleSelectionChange = useCallback(
    ({ nodes }: OnSelectionChangeParams) => {
      if (nodes.length === 1) {
        const picked = nodes[0] as CanvasNode | undefined;
        if (!picked) return;
        const {
          canvasView: currentDiagramView,
          connectionsFocusNodeId: currentFlowFocusNodeId,
          selectedNodeId: currentSelectedNodeId,
          activeTab: currentActiveTab,
        } = useWorkspaceStore.getState();

        if (currentDiagramView === "hierarchy") {
          if (!picked.data.node.parentId && !picked.data.isAncestor) {
            if (currentSelectedNodeId !== null) {
              setSelectedNodeId(null);
            }
            return;
          }
          if (picked.data.isAncestor || picked.data.isFocusedSubtreeRoot) {
            return;
          }
        }
        if (currentDiagramView === "connections") {
          if (
            currentFlowFocusNodeId !== null ||
            picked.data.canvasView !== "connections"
          ) {
            return;
          }
        }
        if (picked.id !== currentSelectedNodeId) {
          setSelectedNodeId(picked.id, {
            focusCanvas: true,
          });
          if (currentActiveTab === "changes") {
            setActiveTab(
              currentDiagramView === "connections" ? "connections" : "hierarchy",
            );
          }
          scheduleNodePanelsOpen(picked);
        }
      }
    },
    [scheduleNodePanelsOpen, setActiveTab, setSelectedNodeId],
  );

  const handleNodeDoubleClick: NodeMouseHandler<CanvasNode> =
    useCallback(() => {}, []);

  const handlePaneClick = useCallback(() => {
    clearPendingPanelsExpand();
    if (canvasView === "connections" && connectionsFocusNodeId !== null) {
      setConnectionsFocusNodeId(null);
    }
    setSelectedNodeId(null);
    setHoveredNode(null);
  }, [
    clearPendingPanelsExpand,
    canvasView,
    connectionsFocusNodeId,
    setConnectionsFocusNodeId,
    setSelectedNodeId,
  ]);

  const handleNodeMouseEnter: NodeMouseHandler<CanvasNode> = useCallback(
    (_event, node) => {
      setHoveredNode({ scopeKey: canvasScopeKey, id: node.id });
    },
    [canvasScopeKey],
  );

  const handleNodeMouseLeave: NodeMouseHandler<CanvasNode> =
    useCallback(() => {
      setHoveredNode(null);
    }, []);

  const showSubtreeBreadcrumbs =
    canvasView === "hierarchy" &&
    layoutProjectId === activeProjectId &&
    breadcrumbs.length > 1;

  const handleNavigateBreadcrumb = useCallback(
    (targetId: string, isTopRoot: boolean) => {
      setHierarchyFocusNodeId(isTopRoot ? null : targetId);
      setSelectedNodeId(isTopRoot ? null : targetId, {
        focusCanvas: !isTopRoot,
      });
    },
    [setHierarchyFocusNodeId, setSelectedNodeId],
  );

  useEffect(() => {
    const canEscapeSubtree =
      showSubtreeBreadcrumbs && breadcrumbs.length > 1;
    const canEscapeExpanded =
      canvasView === "hierarchy" && hierarchyExpandedAll;
    const canEscapeFlowFocus =
      canvasView === "connections" && connectionsFocusNodeId !== null;
    if (!canEscapeSubtree && !canEscapeExpanded && !canEscapeFlowFocus) return;

    const parentBreadcrumb = canEscapeSubtree
      ? breadcrumbs[breadcrumbs.length - 2]
      : null;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"], [role="menu"]')) {
        return;
      }
      if (canEscapeFlowFocus) {
        setConnectionsFocusNodeId(null);
        setSelectedNodeId(null);
        return;
      }
      if (canEscapeExpanded) {
        setHierarchyExpandedAll(false);
        return;
      }
      if (parentBreadcrumb) {
        handleNavigateBreadcrumb(parentBreadcrumb.id, breadcrumbs.length === 2);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    hierarchyExpandedAll,
    breadcrumbs,
    canvasView,
    connectionsFocusNodeId,
    handleNavigateBreadcrumb,
    setHierarchyExpandedAll,
    setConnectionsFocusNodeId,
    setSelectedNodeId,
    showSubtreeBreadcrumbs,
  ]);

  const hoveredNodeId =
    hoveredNode?.scopeKey === canvasScopeKey ? hoveredNode.id : null;

  return {
    hoveredNodeId,
    handleNodeClick,
    handleSelectionChange,
    handleNodeDoubleClick,
    handlePaneClick,
    handleNodeMouseEnter,
    handleNodeMouseLeave,
  };
}
