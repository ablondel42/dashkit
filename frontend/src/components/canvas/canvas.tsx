import { useMemo, useRef } from "react";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { CanvasTransition } from "@/components/canvas/canvas-transition";
import { CanvasControls } from "@/components/canvas/canvas-controls";
import {
  CanvasEmpty,
  EmptyConnectionsOverlay,
  EmptyProjectCanvasOverlay,
} from "@/components/canvas/canvas-empty";
import { CanvasEdge } from "@/components/canvas/canvas-edge";
import { CanvasNode } from "@/components/canvas/canvas-node";
import { useTheme } from "@/components/theme/theme-provider";
import { CANVAS_FIT_VIEW_OPTIONS } from "@/constants/canvas";
import { useHierarchyTransition } from "@/hooks/use-hierarchy-transition";
import { useCanvasInteractions } from "@/hooks/use-canvas-interactions";
import { useCanvasLayout } from "@/hooks/use-canvas-layout";
import { useGenerationSnapshot } from "@/hooks/use-generation-snapshot";
import {
  collectNodeFocusNeighborhood,
  createEmptyFocusNeighborhood,
  decorateDisplayEdges,
  decorateDisplayNodes,
} from "@/lib/canvas/focus";
import { cn } from "@/lib/utils";
import { useWorkspaceStore } from "@/store/use-workspace-store";
import type { CanvasFocusState } from "@/types/canvas";

const nodeTypes = {
  canvas: CanvasNode,
};

const edgeTypes = {
  canvas: CanvasEdge,
};

function CanvasFlow() {
  const { theme } = useTheme();

  const activeProjectId = useWorkspaceStore(
    (state) => state.activeProject?.id ?? null,
  );
  const projectNodes = useWorkspaceStore((state) => state.activeProject?.nodes);
  const projectEdges = useWorkspaceStore((state) => state.activeProject?.edges);
  const projectStaged = useWorkspaceStore(
    (state) => state.activeProject?.pendingChanges,
  );
  const loading = useWorkspaceStore((state) => state.loading);
  const selectedNodeId = useWorkspaceStore((state) => state.selectedNodeId);
  const canvasFocusNodeId = useWorkspaceStore((state) => state.canvasFocusNodeId);
  const canvasView = useWorkspaceStore((state) => state.canvasView);
  const hierarchyFocusNodeId = useWorkspaceStore(
    (state) => state.hierarchyFocusNodeId,
  );
  const hierarchyExpandedAll = useWorkspaceStore(
    (state) => state.hierarchyExpandedAll,
  );
  const connectionsFocusNodeId = useWorkspaceStore((state) => state.connectionsFocusNodeId);
  const hierarchyLayoutMode = useWorkspaceStore(
    (state) => state.hierarchyLayoutMode,
  );
  const hierarchyLayoutDirection = useWorkspaceStore(
    (state) => state.hierarchyLayoutDirection,
  );
  const connectionsLayoutMode = useWorkspaceStore((state) => state.connectionsLayoutMode);
  const connectionsLayoutDirection = useWorkspaceStore(
    (state) => state.connectionsLayoutDirection,
  );
  const activeLayoutMode =
    canvasView === "hierarchy" ? hierarchyLayoutMode : connectionsLayoutMode;
  const activeLayoutDirection =
    canvasView === "hierarchy"
      ? hierarchyLayoutDirection
      : connectionsLayoutDirection;
  const showConnectionArrowheads = useWorkspaceStore(
    (state) => state.showConnectionArrowheads,
  );
  const showConnectionLabels = useWorkspaceStore(
    (state) => state.showConnectionLabels,
  );
  const runningNodeIds = useWorkspaceStore((state) => state.runningNodeIds);

  const createProject = useWorkspaceStore((state) => state.createProject);
  const requestFocusChat = useWorkspaceStore(
    (state) => state.requestFocusChat,
  );
  const setSelectedNodeId = useWorkspaceStore((state) => state.setSelectedNodeId);
  const setHierarchyFocusNodeId = useWorkspaceStore(
    (state) => state.setHierarchyFocusNodeId,
  );
  const setHierarchyExpandedAll = useWorkspaceStore(
    (state) => state.setHierarchyExpandedAll,
  );
  const setConnectionsFocusNodeId = useWorkspaceStore(
    (state) => state.setConnectionsFocusNodeId,
  );
  const setCanvasView = useWorkspaceStore((state) => state.setCanvasView);
  const setActiveTab = useWorkspaceStore((state) => state.setActiveTab);
  const requestExpandNodePanels = useWorkspaceStore(
    (state) => state.requestExpandNodePanels,
  );

  const activeTransitionScopeKeyRef = useRef<string | null>(null);
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);

  const modeSegment = `${activeLayoutMode}:${
    activeLayoutMode === "tree" ? activeLayoutDirection : "radial"
  }`;
  const canvasScopeKey = activeProjectId
    ? `${activeProjectId}:${canvasView}:${modeSegment}:${
        canvasView === "hierarchy"
          ? hierarchyExpandedAll
            ? "__expanded__"
            : (hierarchyFocusNodeId ?? "__root__")
          : connectionsFocusNodeId
            ? `focus:${connectionsFocusNodeId}`
            : "all"
      }`
    : "";

  const { effectiveStaged, isGeneratingRef, pendingFinalGenerationWaveRef } =
    useGenerationSnapshot({
      activeProjectId,
      canvasView,
      hierarchyFocusNodeId:
        canvasView === "hierarchy"
          ? hierarchyFocusNodeId
          : connectionsFocusNodeId,
      projectStaged,
      runningNodeIds,
    });

  const {
    layoutState,
    isHierarchyEntranceReady,
    handleNodesChange,
    handleEdgesChange,
    handleFitView,
    handleViewportMoveStart,
    markHierarchyScopeReady,
  } = useCanvasLayout({
    activeProjectId,
    projectNodes,
    projectEdges,
    effectiveStaged,
    isGeneratingRef,
    pendingFinalGenerationWaveRef,
    canvasView,
    hierarchyFocusNodeId,
    hierarchyExpandedAll,
    connectionsFocusNodeId,
    layoutMode: activeLayoutMode,
    layoutDirection: activeLayoutDirection,
    canvasScopeKey,
    canvasContainerRef,
    activeTransitionScopeKeyRef,
    setHierarchyFocusNodeId,
    setConnectionsFocusNodeId,
  });

  const {
    hoveredNodeId,
    handleNodeClick,
    handleSelectionChange,
    handleNodeDoubleClick,
    handlePaneClick,
    handleNodeMouseEnter,
    handleNodeMouseLeave,
  } = useCanvasInteractions({
    canvasScopeKey,
    canvasView,
    activeProjectId,
    layoutProjectId: layoutState.projectId,
    breadcrumbs: layoutState.breadcrumbs,
    setSelectedNodeId,
    setHierarchyFocusNodeId,
    hierarchyExpandedAll,
    setHierarchyExpandedAll,
    connectionsFocusNodeId,
    setConnectionsFocusNodeId,
    setActiveTab,
    requestExpandNodePanels,
  });

  const focusState = useMemo((): CanvasFocusState => {
    if (layoutState.projectId !== activeProjectId) {
      return {
        selection: createEmptyFocusNeighborhood(),
        hover: createEmptyFocusNeighborhood(),
      };
    }

    const selectedFocusNodeId =
      canvasFocusNodeId !== null &&
      canvasFocusNodeId === selectedNodeId &&
      layoutState.nodes.length > 1
        ? canvasFocusNodeId
        : null;

    return {
      selection: collectNodeFocusNeighborhood(selectedFocusNodeId, layoutState),
      hover: collectNodeFocusNeighborhood(hoveredNodeId, layoutState),
    };
  }, [
    layoutState,
    activeProjectId,
    hoveredNodeId,
    selectedNodeId,
    canvasFocusNodeId,
  ]);

  const preDecoratedNodes = useMemo(() => {
    if (layoutState.projectId !== activeProjectId) {
      return [];
    }
    return decorateDisplayNodes(layoutState.nodes, {
      selectedNodeId,
      runningNodeIds,
      focusState,
      isHierarchyEntranceReady,
    });
  }, [
    layoutState,
    activeProjectId,
    selectedNodeId,
    runningNodeIds,
    focusState,
    isHierarchyEntranceReady,
  ]);

  const preDecoratedEdges = useMemo(() => {
    if (layoutState.projectId !== activeProjectId) {
      return [];
    }
    return decorateDisplayEdges(layoutState.edges, {
      focusState,
      isHierarchyEntranceReady,
      showConnectionArrowheads,
      showConnectionLabels,
    });
  }, [
    layoutState,
    activeProjectId,
    focusState,
    isHierarchyEntranceReady,
    showConnectionArrowheads,
    showConnectionLabels,
  ]);

  const isLiveGeneration = useMemo(
    () => Object.values(runningNodeIds).some(Boolean),
    [runningNodeIds],
  );

  const { activePlan, settledScope, latestFrameRef, handleTransitionComplete } =
    useHierarchyTransition({
      activeProjectId,
      canvasView,
      scopeKey: layoutState.scopeKey,
      breadcrumbs: layoutState.breadcrumbs,
      displayNodes: preDecoratedNodes,
      displayEdges: preDecoratedEdges,
      isLiveGeneration,
      activeTransitionScopeKeyRef,
      onCommitSettledScope: markHierarchyScopeReady,
    });

  const displayNodes = useMemo(() => {
    if (layoutState.projectId !== activeProjectId) {
      return [];
    }
    const settledNodeIds =
      settledScope && settledScope.scopeKey === layoutState.scopeKey
        ? settledScope.nodeIds
        : undefined;
    return decorateDisplayNodes(layoutState.nodes, {
      selectedNodeId,
      runningNodeIds,
      focusState,
      isHierarchyEntranceReady,
      settledNodeIds,
    });
  }, [
    layoutState,
    activeProjectId,
    selectedNodeId,
    runningNodeIds,
    focusState,
    isHierarchyEntranceReady,
    settledScope,
  ]);

  const displayEdges = useMemo(() => {
    if (layoutState.projectId !== activeProjectId) {
      return [];
    }
    const settledEdgeIds =
      settledScope && settledScope.scopeKey === layoutState.scopeKey
        ? settledScope.edgeIds
        : undefined;
    return decorateDisplayEdges(layoutState.edges, {
      focusState,
      isHierarchyEntranceReady,
      settledEdgeIds,
      showConnectionArrowheads,
      showConnectionLabels,
    });
  }, [
    layoutState,
    activeProjectId,
    focusState,
    isHierarchyEntranceReady,
    settledScope,
    showConnectionArrowheads,
    showConnectionLabels,
  ]);

  const isProjectEmpty =
    activeProjectId !== null &&
    layoutState.projectId === activeProjectId &&
    layoutState.totalProjectedNodeCount === 0;

  const isFlowGraphEmpty =
    activeProjectId !== null &&
    canvasView === "connections" &&
    layoutState.projectId === activeProjectId &&
    layoutState.totalProjectedNodeCount > 0 &&
    displayNodes.length === 0;

  const handleSwitchToComponents = () => {
    setActiveTab("hierarchy");
    setCanvasView("hierarchy");
  };

  return (
    <div
      ref={canvasContainerRef}
      className={cn(
        "relative h-full w-full bg-background",
        activePlan !== null && "dashkit-hierarchy-transitioning",
      )}
    >
      {activeProjectId === null ? (
        <CanvasEmpty
          loading={loading}
          onCreateProject={() =>
            void createProject({ name: "Untitled Project" })
          }
        />
      ) : (
        <>
          <ReactFlow
            nodes={displayNodes}
            edges={displayEdges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            zIndexMode="manual"
            colorMode={theme}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onNodeClick={handleNodeClick}
            onNodeDoubleClick={handleNodeDoubleClick}
            onNodeMouseEnter={handleNodeMouseEnter}
            onNodeMouseLeave={handleNodeMouseLeave}
            onSelectionChange={handleSelectionChange}
            onPaneClick={handlePaneClick}
            onMoveStart={handleViewportMoveStart}
            minZoom={0.08}
            zoomOnDoubleClick={false}
            nodesDraggable={false}
            nodesConnectable={false}
            edgesFocusable={false}
            edgesReconnectable={false}
            deleteKeyCode={null}
            fitView={false}
            fitViewOptions={CANVAS_FIT_VIEW_OPTIONS}
            proOptions={{ hideAttribution: true }}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={20}
              size={1}
              color="var(--border)"
            />
            <CanvasControls onFitView={handleFitView} />
          </ReactFlow>
          {isProjectEmpty && (
            <EmptyProjectCanvasOverlay onGetStarted={requestFocusChat} />
          )}
          {isFlowGraphEmpty && (
            <EmptyConnectionsOverlay
              onSwitchToComponents={handleSwitchToComponents}
            />
          )}
          {activePlan && (
            <CanvasTransition
              key={activePlan.id}
              plan={activePlan}
              latestFrameRef={latestFrameRef}
              onComplete={handleTransitionComplete}
            />
          )}
        </>
      )}
    </div>
  );
}

export function Canvas() {
  return (
    <ReactFlowProvider>
      <CanvasFlow />
    </ReactFlowProvider>
  );
}
