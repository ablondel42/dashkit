import { useCallback, useEffect, useRef, useState } from "react";
import type { NodeMouseHandler, OnSelectionChangeParams } from "@xyflow/react";
import { hasNodeDoubleClickAction } from "@/lib/canvas/graph-builders";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { CockpitCanvasNode } from "@/types/canvas";
import type { CockpitTab, DiagramViewId } from "@/types/cockpit";
import type { ArchitectureBreadcrumb } from "@/types/layout";

interface UseCanvasInteractionsOptions {
  canvasScopeKey: string;
  diagramView: DiagramViewId;
  activeProjectId: string | null;
  layoutProjectId: string | null;
  breadcrumbs: ArchitectureBreadcrumb[];
  setSelectedNodeId: (
    nodeId: string | null,
    options?: { focusCanvas?: boolean },
  ) => void;
  setArchitectureFocusNodeId: (nodeId: string | null) => void;
  architectureExpandedAll: boolean;
  setArchitectureExpandedAll: (expanded: boolean) => void;
  flowFocusNodeId: string | null;
  setFlowFocusNodeId: (nodeId: string | null) => void;
  setActiveTab: (tab: CockpitTab) => void;
  requestExpandNodePanels: () => void;
}

export function useCanvasInteractions({
  canvasScopeKey,
  diagramView,
  activeProjectId,
  layoutProjectId,
  breadcrumbs,
  setSelectedNodeId,
  setArchitectureFocusNodeId,
  architectureExpandedAll,
  setArchitectureExpandedAll,
  flowFocusNodeId,
  setFlowFocusNodeId,
  setActiveTab,
  requestExpandNodePanels,
}: UseCanvasInteractionsOptions): {
  hoveredNodeId: string | null;
  handleNodeClick: NodeMouseHandler<CockpitCanvasNode>;
  handleSelectionChange: (params: OnSelectionChangeParams) => void;
  handleNodeDoubleClick: NodeMouseHandler<CockpitCanvasNode>;
  handlePaneClick: () => void;
  handleNodeMouseEnter: NodeMouseHandler<CockpitCanvasNode>;
  handleNodeMouseLeave: NodeMouseHandler<CockpitCanvasNode>;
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
    (node: CockpitCanvasNode) => {
      clearPendingPanelsExpand();
      const {
        leftPanelOpen,
        rightPanelOpen,
        diagramView: currentDiagramView,
      } = useCockpitStore.getState();
      if (leftPanelOpen && rightPanelOpen) {
        return;
      }
      if (
        currentDiagramView === "architecture" ||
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

  const handleNodeClick: NodeMouseHandler<CockpitCanvasNode> = useCallback(
    (event, node) => {
      if (event.target instanceof Element && event.target.closest("button")) {
        return;
      }
      clearPendingPanelsExpand();

      const { activeTab, selectedNodeId: currentSelectedId } =
        useCockpitStore.getState();
      if (activeTab === "review") {
        setActiveTab(diagramView === "graph" ? "connections" : "inspector");
      }

      if (diagramView === "architecture") {
        if (node.data.isAncestor) {
          const targetFocusId = node.data.node.parentId
            ? node.data.node.id
            : null;
          setHoveredNode(null);
          setArchitectureFocusNodeId(targetFocusId);
          setSelectedNodeId(targetFocusId, {
            focusCanvas: targetFocusId !== null,
          });
        } else if (!node.data.node.parentId) {
          setSelectedNodeId(null);
        } else if (node.data.isFocusedSubtreeRoot) {
          if (currentSelectedId === node.id) {
            const targetParentId = node.data.parentFocusId ?? null;
            setHoveredNode(null);
            setArchitectureFocusNodeId(targetParentId);
            setSelectedNodeId(targetParentId, {
              focusCanvas: targetParentId !== null,
            });
          } else {
            setSelectedNodeId(node.id, { focusCanvas: true });
          }
        } else if ((node.data.internalChildCount ?? 0) > 0) {
          setHoveredNode(null);
          setArchitectureFocusNodeId(node.id);
          setSelectedNodeId(node.id, { focusCanvas: true });
        } else {
          setSelectedNodeId(node.id, { focusCanvas: true });
        }
        scheduleNodePanelsOpen(node);
        return;
      }

      if (diagramView === "graph") {
        if (flowFocusNodeId === node.id) {
          setHoveredNode(null);
          setFlowFocusNodeId(null);
          setSelectedNodeId(null);
        } else {
          setHoveredNode(null);
          setFlowFocusNodeId(node.id);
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
      diagramView,
      flowFocusNodeId,
      scheduleNodePanelsOpen,
      setActiveTab,
      setArchitectureFocusNodeId,
      setFlowFocusNodeId,
      setSelectedNodeId,
    ],
  );

  const handleSelectionChange = useCallback(
    ({ nodes }: OnSelectionChangeParams) => {
      if (nodes.length === 1) {
        const picked = nodes[0] as CockpitCanvasNode | undefined;
        if (!picked) return;
        const {
          diagramView: currentDiagramView,
          flowFocusNodeId: currentFlowFocusNodeId,
          selectedNodeId: currentSelectedNodeId,
          activeTab: currentActiveTab,
        } = useCockpitStore.getState();

        if (currentDiagramView === "architecture") {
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
        if (currentDiagramView === "graph") {
          if (
            currentFlowFocusNodeId !== null ||
            picked.data.diagramView !== "graph"
          ) {
            return;
          }
        }
        if (picked.id !== currentSelectedNodeId) {
          setSelectedNodeId(picked.id, {
            focusCanvas: true,
          });
          if (currentActiveTab === "review") {
            setActiveTab(
              currentDiagramView === "graph" ? "connections" : "inspector",
            );
          }
          scheduleNodePanelsOpen(picked);
        }
      }
    },
    [scheduleNodePanelsOpen, setActiveTab, setSelectedNodeId],
  );

  const handleNodeDoubleClick: NodeMouseHandler<CockpitCanvasNode> =
    useCallback(() => {}, []);

  const handlePaneClick = useCallback(() => {
    clearPendingPanelsExpand();
    if (diagramView === "graph" && flowFocusNodeId !== null) {
      setFlowFocusNodeId(null);
    }
    setSelectedNodeId(null);
    setHoveredNode(null);
  }, [
    clearPendingPanelsExpand,
    diagramView,
    flowFocusNodeId,
    setFlowFocusNodeId,
    setSelectedNodeId,
  ]);

  const handleNodeMouseEnter: NodeMouseHandler<CockpitCanvasNode> = useCallback(
    (_event, node) => {
      setHoveredNode({ scopeKey: canvasScopeKey, id: node.id });
    },
    [canvasScopeKey],
  );

  const handleNodeMouseLeave: NodeMouseHandler<CockpitCanvasNode> =
    useCallback(() => {
      setHoveredNode(null);
    }, []);

  const showSubtreeBreadcrumbs =
    diagramView === "architecture" &&
    layoutProjectId === activeProjectId &&
    breadcrumbs.length > 1;

  const handleNavigateBreadcrumb = useCallback(
    (targetId: string, isTopRoot: boolean) => {
      setArchitectureFocusNodeId(isTopRoot ? null : targetId);
      setSelectedNodeId(isTopRoot ? null : targetId, {
        focusCanvas: !isTopRoot,
      });
    },
    [setArchitectureFocusNodeId, setSelectedNodeId],
  );

  useEffect(() => {
    const canEscapeSubtree =
      showSubtreeBreadcrumbs && breadcrumbs.length > 1;
    const canEscapeExpanded =
      diagramView === "architecture" && architectureExpandedAll;
    const canEscapeFlowFocus =
      diagramView === "graph" && flowFocusNodeId !== null;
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
        setFlowFocusNodeId(null);
        setSelectedNodeId(null);
        return;
      }
      if (canEscapeExpanded) {
        setArchitectureExpandedAll(false);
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
    architectureExpandedAll,
    breadcrumbs,
    diagramView,
    flowFocusNodeId,
    handleNavigateBreadcrumb,
    setArchitectureExpandedAll,
    setFlowFocusNodeId,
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
