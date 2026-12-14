import { useMemo, useRef } from "react";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArchTransitionLayer } from "@/components/cockpit/canvas/arch-transition-layer";
import { CanvasControls } from "@/components/cockpit/canvas/canvas-controls";
import {
  CanvasEmptyState,
  EmptyFlowGraphOverlay,
  EmptyProjectCanvasOverlay,
} from "@/components/cockpit/canvas/canvas-empty-state";
import { RoutedEdge } from "@/components/edges/routed-edge";
import { CockpitNode } from "@/components/nodes/cockpit-node";
import { useTheme } from "@/components/theme/theme-provider";
import { CANVAS_FIT_VIEW_OPTIONS } from "@/constants/layout";
import { useArchTransition } from "@/hooks/use-arch-transition";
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
import { useCockpitStore } from "@/store/useCockpitStore";
import type { CanvasFocusState } from "@/types/canvas";

const nodeTypes = {
  cockpit: CockpitNode,
};

const edgeTypes = {
  routed: RoutedEdge,
};

function CockpitCanvasInner() {
  const { theme } = useTheme();

  const activeProjectId = useCockpitStore(
    (state) => state.activeProject?.id ?? null,
  );
  const projectNodes = useCockpitStore((state) => state.activeProject?.nodes);
  const projectEdges = useCockpitStore((state) => state.activeProject?.edges);
  const projectStaged = useCockpitStore(
    (state) => state.activeProject?.stagedChanges,
  );
  const loading = useCockpitStore((state) => state.loading);
  const selectedNodeId = useCockpitStore((state) => state.selectedNodeId);
  const canvasFocusNodeId = useCockpitStore((state) => state.canvasFocusNodeId);
  const diagramView = useCockpitStore((state) => state.diagramView);
  const architectureFocusNodeId = useCockpitStore(
    (state) => state.architectureFocusNodeId,
  );
  const architectureExpandedAll = useCockpitStore(
    (state) => state.architectureExpandedAll,
  );
  const flowFocusNodeId = useCockpitStore((state) => state.flowFocusNodeId);
  const componentsLayoutMode = useCockpitStore(
    (state) => state.componentsLayoutMode,
  );
  const componentsLayoutDirection = useCockpitStore(
    (state) => state.componentsLayoutDirection,
  );
  const flowLayoutMode = useCockpitStore((state) => state.flowLayoutMode);
  const flowLayoutDirection = useCockpitStore(
    (state) => state.flowLayoutDirection,
  );
  const activeLayoutMode =
    diagramView === "architecture" ? componentsLayoutMode : flowLayoutMode;
  const activeLayoutDirection =
    diagramView === "architecture"
      ? componentsLayoutDirection
      : flowLayoutDirection;
  const showFlowArrowheads = useCockpitStore(
    (state) => state.showFlowArrowheads,
  );
  const showFlowEdgeLabels = useCockpitStore(
    (state) => state.showFlowEdgeLabels,
  );
  const runningNodeIds = useCockpitStore((state) => state.runningNodeIds);

  const createProject = useCockpitStore((state) => state.createProject);
  const requestFocusPrompt = useCockpitStore(
    (state) => state.requestFocusPrompt,
  );
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const setArchitectureFocusNodeId = useCockpitStore(
    (state) => state.setArchitectureFocusNodeId,
  );
  const setArchitectureExpandedAll = useCockpitStore(
    (state) => state.setArchitectureExpandedAll,
  );
  const setFlowFocusNodeId = useCockpitStore(
    (state) => state.setFlowFocusNodeId,
  );
  const setDiagramView = useCockpitStore((state) => state.setDiagramView);
  const setActiveTab = useCockpitStore((state) => state.setActiveTab);
  const requestExpandNodePanels = useCockpitStore(
    (state) => state.requestExpandNodePanels,
  );

  const activeTransitionScopeKeyRef = useRef<string | null>(null);
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);

  const modeSegment = `${activeLayoutMode}:${
    activeLayoutMode === "tree" ? activeLayoutDirection : "radial"
  }`;
  const canvasScopeKey = activeProjectId
    ? `${activeProjectId}:${diagramView}:${modeSegment}:${
        diagramView === "architecture"
          ? architectureExpandedAll
            ? "__expanded__"
            : (architectureFocusNodeId ?? "__root__")
          : flowFocusNodeId
            ? `focus:${flowFocusNodeId}`
            : "all"
      }`
    : "";

  const { effectiveStaged, isGeneratingRef, pendingFinalGenerationWaveRef } =
    useGenerationSnapshot({
      activeProjectId,
      diagramView,
      architectureFocusNodeId:
        diagramView === "architecture"
          ? architectureFocusNodeId
          : flowFocusNodeId,
      projectStaged,
      runningNodeIds,
    });

  const {
    layoutState,
    isArchEntranceReady,
    handleNodesChange,
    handleEdgesChange,
    handleFitView,
    handleViewportMoveStart,
    markArchScopeReady,
  } = useCanvasLayout({
    activeProjectId,
    projectNodes,
    projectEdges,
    effectiveStaged,
    isGeneratingRef,
    pendingFinalGenerationWaveRef,
    diagramView,
    architectureFocusNodeId,
    architectureExpandedAll,
    flowFocusNodeId,
    layoutMode: activeLayoutMode,
    layoutDirection: activeLayoutDirection,
    canvasScopeKey,
    canvasContainerRef,
    activeTransitionScopeKeyRef,
    setArchitectureFocusNodeId,
    setFlowFocusNodeId,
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
    diagramView,
    activeProjectId,
    layoutProjectId: layoutState.projectId,
    breadcrumbs: layoutState.breadcrumbs,
    setSelectedNodeId,
    setArchitectureFocusNodeId,
    architectureExpandedAll,
    setArchitectureExpandedAll,
    flowFocusNodeId,
    setFlowFocusNodeId,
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
      isArchEntranceReady,
    });
  }, [
    layoutState,
    activeProjectId,
    selectedNodeId,
    runningNodeIds,
    focusState,
    isArchEntranceReady,
  ]);

  const preDecoratedEdges = useMemo(() => {
    if (layoutState.projectId !== activeProjectId) {
      return [];
    }
    return decorateDisplayEdges(layoutState.edges, {
      focusState,
      isArchEntranceReady,
      showFlowArrowheads,
      showFlowEdgeLabels,
    });
  }, [
    layoutState,
    activeProjectId,
    focusState,
    isArchEntranceReady,
    showFlowArrowheads,
    showFlowEdgeLabels,
  ]);

  const isLiveGeneration = useMemo(
    () => Object.values(runningNodeIds).some(Boolean),
    [runningNodeIds],
  );

  const {
    activePlan,
    settledScope,
    latestFrameRef,
    handleTransitionComplete,
  } = useArchTransition({
    activeProjectId,
    diagramView,
    scopeKey: layoutState.scopeKey,
    breadcrumbs: layoutState.breadcrumbs,
    displayNodes: preDecoratedNodes,
    displayEdges: preDecoratedEdges,
    isLiveGeneration,
    activeTransitionScopeKeyRef,
    onCommitSettledScope: markArchScopeReady,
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
      isArchEntranceReady,
      settledNodeIds,
    });
  }, [
    layoutState,
    activeProjectId,
    selectedNodeId,
    runningNodeIds,
    focusState,
    isArchEntranceReady,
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
      isArchEntranceReady,
      settledEdgeIds,
      showFlowArrowheads,
      showFlowEdgeLabels,
    });
  }, [
    layoutState,
    activeProjectId,
    focusState,
    isArchEntranceReady,
    settledScope,
    showFlowArrowheads,
    showFlowEdgeLabels,
  ]);

  const isProjectEmpty =
    activeProjectId !== null &&
    layoutState.projectId === activeProjectId &&
    layoutState.totalPreviewNodeCount === 0;

  const isFlowGraphEmpty =
    activeProjectId !== null &&
    diagramView === "graph" &&
    layoutState.projectId === activeProjectId &&
    layoutState.totalPreviewNodeCount > 0 &&
    displayNodes.length === 0;

  const handleSwitchToComponents = () => {
    setActiveTab("inspector");
    setDiagramView("architecture");
  };

  return (
    <div
      ref={canvasContainerRef}
      className={cn(
        "relative h-full w-full bg-background",
        activePlan !== null && "dashkit-arch-transitioning",
      )}
    >
      {activeProjectId === null ? (
        <CanvasEmptyState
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
            <EmptyProjectCanvasOverlay onGetStarted={requestFocusPrompt} />
          )}
          {isFlowGraphEmpty && (
            <EmptyFlowGraphOverlay
              onSwitchToComponents={handleSwitchToComponents}
            />
          )}
          {activePlan && (
            <ArchTransitionLayer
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

export function CockpitCanvas() {
  return (
    <ReactFlowProvider>
      <CockpitCanvasInner />
    </ReactFlowProvider>
  );
}
