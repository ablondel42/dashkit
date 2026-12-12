/** Hook managing canvas selection, hover highlight, subtree drill-down, and Escape back-navigation. */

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
  setActiveTab: (tab: CockpitTab) => void;
  requestExpandNodePanels: () => void;
  toggleCollapseNode: (nodeId: string) => Promise<void>;
}

/** Provide React Flow mouse, selection, hover, and Escape navigation handlers. */
export function useCanvasInteractions({
  canvasScopeKey,
  diagramView,
  activeProjectId,
  layoutProjectId,
  breadcrumbs,
  setSelectedNodeId,
  setArchitectureFocusNodeId,
  setActiveTab,
  requestExpandNodePanels,
  toggleCollapseNode,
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
        setActiveTab("inspector");
      }

      if (diagramView === "architecture") {
        if (node.type === "miniSatellite") {
          setHoveredNode(null);
          if (node.data.nodeId && node.data.hasChildren) {
            setArchitectureFocusNodeId(node.data.nodeId);
            setSelectedNodeId(node.data.nodeId, { focusCanvas: true });
          } else if (
            !node.data.nodeId &&
            node.data.parentId === (breadcrumbs[0]?.id ?? null)
          ) {
            setArchitectureFocusNodeId(null);
            setSelectedNodeId(null);
          } else {
            const targetSelectId = node.data.nodeId ?? node.data.parentId;
            setArchitectureFocusNodeId(node.data.parentId);
            setSelectedNodeId(targetSelectId, { focusCanvas: true });
          }
          scheduleNodePanelsOpen(node);
          return;
        }

        if (node.type === "cockpit") {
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
      }

      const targetNodeId =
        node.type === "miniSatellite"
          ? (node.data.nodeId ?? node.data.parentId)
          : node.id;
      setSelectedNodeId(targetNodeId, { focusCanvas: true });
      scheduleNodePanelsOpen(node);
    },
    [
      breadcrumbs,
      clearPendingPanelsExpand,
      diagramView,
      scheduleNodePanelsOpen,
      setActiveTab,
      setArchitectureFocusNodeId,
      setSelectedNodeId,
    ],
  );

  const handleSelectionChange = useCallback(
    ({ nodes }: OnSelectionChangeParams) => {
      if (nodes.length === 1) {
        const picked = nodes[0] as CockpitCanvasNode | undefined;
        if (!picked || picked.type === "miniSatellite") return;
        if (diagramView === "architecture") {
          if (!picked.data.node.parentId && !picked.data.isAncestor) {
            if (useCockpitStore.getState().selectedNodeId !== null) {
              setSelectedNodeId(null);
            }
            return;
          }
          if (picked.data.isAncestor || picked.data.isFocusedSubtreeRoot) {
            return;
          }
        }
        if (picked.id !== useCockpitStore.getState().selectedNodeId) {
          const { activeTab } = useCockpitStore.getState();
          setSelectedNodeId(picked.id, {
            focusCanvas: true,
          });
          if (activeTab === "review") {
            setActiveTab("inspector");
          }
          scheduleNodePanelsOpen(picked);
        }
      }
    },
    [diagramView, scheduleNodePanelsOpen, setActiveTab, setSelectedNodeId],
  );

  const handleNodeDoubleClick: NodeMouseHandler<CockpitCanvasNode> =
    useCallback(
      (event, node) => {
        if (diagramView === "architecture") {
          return;
        }
        if (node.type !== "cockpit") return;
        if (event.target instanceof Element && event.target.closest("button")) {
          return;
        }
        clearPendingPanelsExpand();

        if (!node.data.node.parentId) {
          return;
        }

        if (node.data.node.collapsed && node.data.ghostState !== "proposed") {
          void toggleCollapseNode(node.id);
        }
      },
      [clearPendingPanelsExpand, diagramView, toggleCollapseNode],
    );

  const handlePaneClick = useCallback(() => {
    clearPendingPanelsExpand();
    setSelectedNodeId(null);
    setHoveredNode(null);
  }, [clearPendingPanelsExpand, setSelectedNodeId]);

  const handleNodeMouseEnter: NodeMouseHandler<CockpitCanvasNode> = useCallback(
    (_event, node) => {
      const hoverId =
        node.type === "miniSatellite"
          ? (node.data.nodeId ?? node.id)
          : node.id;
      setHoveredNode({ scopeKey: canvasScopeKey, id: hoverId });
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
    if (!showSubtreeBreadcrumbs) return;

    const parentBreadcrumb = breadcrumbs[breadcrumbs.length - 2];
    if (!parentBreadcrumb) return;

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
      handleNavigateBreadcrumb(parentBreadcrumb.id, breadcrumbs.length === 2);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [showSubtreeBreadcrumbs, breadcrumbs, handleNavigateBreadcrumb]);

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
