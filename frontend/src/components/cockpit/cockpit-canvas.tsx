/** Interactive React Flow canvas coordinating layout, focus, and navigation hooks. */

import { useMemo } from "react";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { CanvasControls } from "@/components/cockpit/canvas/canvas-controls";
import { CanvasEmptyState } from "@/components/cockpit/canvas/canvas-empty-state";
import { DiagramViewSelector } from "@/components/cockpit/diagram-view-selector";
import { ProjectSelector } from "@/components/cockpit/project-selector";
import { RoutedEdge } from "@/components/edges/routed-edge";
import { CockpitNode } from "@/components/nodes/cockpit-node";
import { MiniSatelliteNode } from "@/components/nodes/mini-satellite-node";
import { SystemBoundaryNode } from "@/components/nodes/system-boundary-node";
import { useTheme } from "@/components/theme/theme-provider";
import { CANVAS_FIT_VIEW_OPTIONS } from "@/constants/layout";
import { useCanvasInteractions } from "@/hooks/use-canvas-interactions";
import { useCanvasLayout } from "@/hooks/use-canvas-layout";
import { useGenerationSnapshot } from "@/hooks/use-generation-snapshot";
import {
  collectNodeFocusNeighborhood,
  createEmptyFocusNeighborhood,
  decorateDisplayEdges,
  decorateDisplayNodes,
} from "@/lib/canvas/focus";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { CanvasFocusState } from "@/types/canvas";

const nodeTypes = {
  cockpit: CockpitNode,
  systemBoundary: SystemBoundaryNode,
  miniSatellite: MiniSatelliteNode,
};

const edgeTypes = {
  routed: RoutedEdge,
};

function CockpitCanvasInner() {
  const { theme } = useTheme();

  const activeProject = useCockpitStore((state) => state.activeProject);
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
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const setArchitectureFocusNodeId = useCockpitStore(
    (state) => state.setArchitectureFocusNodeId,
  );
  const setActiveTab = useCockpitStore((state) => state.setActiveTab);
  const setSidePanelOpen = useCockpitStore((state) => state.setSidePanelOpen);
  const toggleCollapseNode = useCockpitStore(
    (state) => state.toggleCollapseNode,
  );

  const activeProjectId = activeProject?.id ?? null;
  const projectNodes = activeProject?.nodes;
  const projectEdges = activeProject?.edges;
  const projectStaged = activeProject?.stagedChanges;

  const canvasScopeKey = activeProjectId
    ? `${activeProjectId}:${diagramView}:${
        diagramView === "architecture"
          ? (architectureFocusNodeId ?? "system")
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
    setSidePanelOpen,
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

  const displayNodes = useMemo(() => {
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

  const displayEdges = useMemo(() => {
    if (layoutState.projectId !== activeProjectId) {
      return [];
    }
    return decorateDisplayEdges(layoutState.edges, {
      focusState,
      isArchEntranceReady,
    });
  }, [layoutState, activeProjectId, focusState, isArchEntranceReady]);

  return (
    <div className="relative h-full w-full bg-background">
      <div
        data-slot="canvas-top-bar"
        className="pointer-events-none absolute inset-x-[15px] top-[15px] z-20 flex items-center justify-between gap-3"
      >
        <div className="pointer-events-auto shrink-0">
          <ProjectSelector />
        </div>

        {activeProject && (
          <div className="pointer-events-auto shrink-0">
            <DiagramViewSelector />
          </div>
        )}
      </div>

      {!activeProject ? (
        <CanvasEmptyState
          loading={loading}
          onCreateProject={() => void createProject({ name: "Untitled System" })}
        />
      ) : (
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
          {/* <MiniMap
            pannable
            zoomable
            className="!h-[96px] !w-[144px] !rounded-lg !border !border-border !bg-card/95 !shadow-sm"
            maskColor="color-mix(in oklch, var(--background) 70%, transparent)"
            nodeColor={(node) => {
              const flowNode = node as CockpitFlowNode;
              if (flowNode.data?.ghostState === "proposed") return "#10b981";
              if (flowNode.data?.ghostState === "modified") return "#f59e0b";
              if (flowNode.data?.ghostState === "deleted") {
                return "var(--destructive)";
              }
              return flowNode.data?.node.kind === "system"
                ? "var(--primary)"
                : "var(--muted-foreground)";
            }}
          /> */}
        </ReactFlow>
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
