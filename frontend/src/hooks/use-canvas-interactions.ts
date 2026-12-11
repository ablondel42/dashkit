/** Hook managing canvas selection, hover highlight, subtree drill-down, and Escape back-navigation. */

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  NodeMouseHandler,
  OnSelectionChangeParams,
} from "@xyflow/react";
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
  setSidePanelOpen: (open: boolean) => void;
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
  setSidePanelOpen,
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
  const pendingSidePanelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const clearPendingSidePanelOpen = useCallback(() => {
    if (pendingSidePanelTimerRef.current !== null) {
      clearTimeout(pendingSidePanelTimerRef.current);
      pendingSidePanelTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPendingSidePanelOpen();
    };
  }, [clearPendingSidePanelOpen]);

  const scheduleSidePanelOpen = useCallback(
    (node: CockpitCanvasNode) => {
      clearPendingSidePanelOpen();
      const { sidePanelOpen: isPanelOpen, diagramView: currentDiagramView } =
        useCockpitStore.getState();
      if (isPanelOpen || !hasNodeDoubleClickAction(node, currentDiagramView)) {
        setSidePanelOpen(true);
        return;
      }
      pendingSidePanelTimerRef.current = setTimeout(() => {
        pendingSidePanelTimerRef.current = null;
        setSidePanelOpen(true);
      }, 200);
    },
    [clearPendingSidePanelOpen, setSidePanelOpen],
  );

  const handleNodeClick: NodeMouseHandler<CockpitCanvasNode> = useCallback(
    (_event, node) => {
      if (node.type === "miniSatellite") return;
      setSelectedNodeId(node.id, { focusCanvas: node.type !== "systemBoundary" });
      setActiveTab("inspector");
      scheduleSidePanelOpen(node);
    },
    [scheduleSidePanelOpen, setActiveTab, setSelectedNodeId],
  );

  const handleSelectionChange = useCallback(
    ({ nodes }: OnSelectionChangeParams) => {
      if (nodes.length === 1) {
        const picked = nodes[0] as CockpitCanvasNode | undefined;
        if (!picked || picked.type === "miniSatellite") return;
        if (picked.id !== useCockpitStore.getState().selectedNodeId) {
          setSelectedNodeId(picked.id, {
            focusCanvas: picked.type !== "systemBoundary",
          });
          setActiveTab("inspector");
          scheduleSidePanelOpen(picked);
        }
      }
    },
    [scheduleSidePanelOpen, setActiveTab, setSelectedNodeId],
  );

  const handleNodeDoubleClick: NodeMouseHandler<CockpitCanvasNode> =
    useCallback(
      (event, node) => {
        if (node.type !== "cockpit") return;
        if (event.target instanceof Element && event.target.closest("button")) {
          return;
        }
        clearPendingSidePanelOpen();

        if (node.data.node.kind === "system") {
          return;
        }

        if (diagramView === "architecture") {
          if (node.data.isFocusedSubtreeRoot) {
            const targetParentId = node.data.parentFocusId ?? "system";
            setHoveredNode(null);
            setArchitectureFocusNodeId(
              targetParentId === "system" ? null : targetParentId,
            );
            setSelectedNodeId(targetParentId);
            return;
          }
          if ((node.data.internalChildCount ?? 0) > 0) {
            setHoveredNode(null);
            setArchitectureFocusNodeId(node.id);
            setSelectedNodeId(node.id);
          }
          return;
        }

        if (node.data.node.collapsed && node.data.ghostState !== "proposed") {
          void toggleCollapseNode(node.id);
        }
      },
      [
        clearPendingSidePanelOpen,
        diagramView,
        setArchitectureFocusNodeId,
        setSelectedNodeId,
        toggleCollapseNode,
      ],
    );

  const handlePaneClick = useCallback(() => {
    clearPendingSidePanelOpen();
    setSelectedNodeId(null);
    setHoveredNode(null);
  }, [clearPendingSidePanelOpen, setSelectedNodeId]);

  const handleNodeMouseEnter: NodeMouseHandler<CockpitCanvasNode> = useCallback(
    (_event, node) => {
      if (node.type === "systemBoundary" || node.type === "miniSatellite") {
        return;
      }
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
    (targetId: string) => {
      const isRoot = targetId === "system";
      setArchitectureFocusNodeId(isRoot ? null : targetId);
      setSelectedNodeId(targetId);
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
      handleNavigateBreadcrumb(parentBreadcrumb.id);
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
