/** Interactive React Flow canvas coordinating layout, focus, and navigation hooks. */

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
  EmptyProjectCanvasOverlay,
} from "@/components/cockpit/canvas/canvas-empty-state";
import { DiagramViewSelector } from "@/components/cockpit/diagram-view-selector";
import { ProjectSelector } from "@/components/cockpit/project-selector";
import { RoutedEdge } from "@/components/edges/routed-edge";
import { CockpitNode } from "@/components/nodes/cockpit-node";
import { MiniSatelliteNode } from "@/components/nodes/mini-satellite-node";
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
  miniSatellite: MiniSatelliteNode,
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
  const layoutDirection = useCockpitStore((state) => state.layoutDirection);
  const edgeFilter = useCockpitStore((state) => state.edgeFilter);
  const runningNodeIds = useCockpitStore((state) => state.runningNodeIds);

  const createProject = useCockpitStore((state) => state.createProject);
  const requestFocusPrompt = useCockpitStore(
    (state) => state.requestFocusPrompt,
  );
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const setArchitectureFocusNodeId = useCockpitStore(
    (state) => state.setArchitectureFocusNodeId,
  );
  const setActiveTab = useCockpitStore((state) => state.setActiveTab);
  const requestExpandNodePanels = useCockpitStore(
    (state) => state.requestExpandNodePanels,
  );
  const toggleCollapseNode = useCockpitStore(
    (state) => state.toggleCollapseNode,
  );

  const activeTransitionScopeKeyRef = useRef<string | null>(null);

  const canvasScopeKey = activeProjectId
    ? `${activeProjectId}:${diagramView}:${
        diagramView === "architecture"
          ? (architectureFocusNodeId ?? "__root__")
          : "all"
      }`
    : "";

  const { effectiveStaged, isGeneratingRef, pendingFinalGenerationWaveRef } =
    useGenerationSnapshot({
      activeProjectId,
      diagramView,
      architectureFocusNodeId,
      projectStaged,
      runningNodeIds,
    });

  const {
    layoutState,
    isArchEntranceReady,
    handleNodesChange,
    handleEdgesChange,
    handleFitView,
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
    layoutDirection,
    edgeFilter,
    canvasScopeKey,
    activeTransitionScopeKeyRef,
    setArchitectureFocusNodeId,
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
    setActiveTab,
    requestExpandNodePanels,
    toggleCollapseNode,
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
      selection: collectNodeFocusNeighborhood(
        selectedFocusNodeId,
        layoutState,
        diagramView,
      ),
      hover: collectNodeFocusNeighborhood(
        hoveredNodeId,
        layoutState,
        diagramView,
      ),
    };
  }, [
    layoutState,
    activeProjectId,
    diagramView,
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
    });
  }, [layoutState, activeProjectId, focusState, isArchEntranceReady]);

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
    });
  }, [
    layoutState,
    activeProjectId,
    focusState,
    isArchEntranceReady,
    settledScope,
  ]);

  const isProjectEmpty =
    activeProjectId !== null &&
    layoutState.projectId === activeProjectId &&
    displayNodes.length === 0;

  return (
    <div
      className={cn(
        "relative h-full w-full bg-background",
        activePlan !== null && "dashkit-arch-transitioning",
      )}
    >
      <div
        data-slot="canvas-top-bar"
        className="pointer-events-none absolute inset-x-3.75 top-3.75 z-20 flex items-center justify-between gap-3"
      >
        <div className="pointer-events-auto shrink-0">
          <ProjectSelector />
        </div>

        {activeProjectId !== null && (
          <div className="pointer-events-auto shrink-0">
            <DiagramViewSelector />
          </div>
        )}
      </div>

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
            minZoom={0.25}
            zoomOnDoubleClick={false}
            nodesDraggable={false}
            nodesConnectable={false}
            edgesFocusable={false}
            edgesReconnectable={false}
            deleteKeyCode={null}
            fitView={diagramView !== "architecture"}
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

/** Provide React Flow context and render the interactive Dashkit canvas. */
export function CockpitCanvas() {
  return (
    <ReactFlowProvider>
      <CockpitCanvasInner />
    </ReactFlowProvider>
  );
}
