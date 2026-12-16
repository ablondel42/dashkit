import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import {
  applyEdgeChanges,
  applyNodeChanges,
  getViewportForBounds,
  useNodesInitialized,
  useReactFlow,
  useStoreApi,
} from "@xyflow/react";
import type {
  OnEdgesChange,
  OnMoveStart,
  OnNodesChange,
  Viewport,
} from "@xyflow/react";
import {
  ANCESTOR_NODE_HEIGHT,
  ANCESTOR_NODE_WIDTH,
  CANVAS_AUTO_FIT_MAX_ZOOM,
  CANVAS_FIT_VIEW_OPTIONS,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/canvas";
import {
  createHierarchyEntranceTracker,
  formatViewportBoundsKey,
  mergeHierarchyEntranceTracker,
  preserveInitializedNodeMeasurements,
} from "@/lib/canvas/entrance";
import {
  applyFullGraphEdgeDelays,
  assignEntranceDelays,
  buildHierarchyRadialCanvas,
  buildHierarchyFocusedTreeCanvas,
  buildHierarchyTreeCanvas,
  buildConnectionsFocusCanvas,
  buildConnectionsFocusTreeCanvas,
  buildConnectionsRadialOverviewCanvas,
  buildConnectionsOverviewCanvas,
} from "@/lib/canvas/builders";
import { computeElkLayout } from "@/lib/canvas/elk";
import { computeCanvasViewportBounds } from "@/lib/canvas/geometry";
import {
  buildProjectedGraph,
  stabilizeProjectedNodeOrder,
} from "@/lib/projected-graph";
import type {
  HierarchyEntranceCommit,
  HierarchyEntranceTracker,
  CanvasLayoutRunResult,
  CanvasLayoutState,
  CanvasNode,
  CanvasEdge,
} from "@/types/canvas";
import type { CanvasView, LayoutDirection, LayoutMode } from "@/types/canvas";
import type { PendingChange } from "@/types/changes";
import type { GraphEdge, GraphNode } from "@/types/project";

interface UseCanvasLayoutOptions {
  activeProjectId: string | null;
  projectNodes: GraphNode[] | undefined;
  projectEdges: GraphEdge[] | undefined;
  effectiveStaged: PendingChange[] | undefined;
  isGeneratingRef: RefObject<boolean>;
  pendingFinalGenerationWaveRef: RefObject<boolean>;
  canvasView: CanvasView;
  hierarchyFocusNodeId: string | null;
  hierarchyExpandedAll: boolean;
  connectionsFocusNodeId: string | null;
  layoutMode: LayoutMode;
  layoutDirection: LayoutDirection;
  canvasScopeKey: string;
  canvasContainerRef: RefObject<HTMLDivElement | null>;
  activeTransitionScopeKeyRef?: RefObject<string | null>;
  setHierarchyFocusNodeId: (nodeId: string | null) => void;
  setConnectionsFocusNodeId: (nodeId: string | null) => void;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function interpolateViewport(
  vp0: Viewport,
  vp1: Viewport,
  width: number,
  height: number,
  p: number,
): Viewport {
  if (p <= 0) return vp0;
  if (p >= 1) return vp1;
  const wcx0 = (width / 2 - vp0.x) / vp0.zoom;
  const wcy0 = (height / 2 - vp0.y) / vp0.zoom;
  const wcx1 = (width / 2 - vp1.x) / vp1.zoom;
  const wcy1 = (height / 2 - vp1.y) / vp1.zoom;
  const wcx = wcx0 + (wcx1 - wcx0) * p;
  const wcy = wcy0 + (wcy1 - wcy0) * p;
  const zoom = vp0.zoom * Math.pow(vp1.zoom / vp0.zoom, p);
  return {
    x: width / 2 - wcx * zoom,
    y: height / 2 - wcy * zoom,
    zoom,
  };
}

export function useCanvasLayout({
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
  layoutMode,
  layoutDirection,
  canvasScopeKey,
  canvasContainerRef,
  activeTransitionScopeKeyRef,
  setHierarchyFocusNodeId,
  setConnectionsFocusNodeId,
}: UseCanvasLayoutOptions): {
  layoutState: CanvasLayoutState;
  isHierarchyEntranceReady: boolean;
  handleNodesChange: OnNodesChange<CanvasNode>;
  handleEdgesChange: OnEdgesChange<CanvasEdge>;
  handleFitView: () => void;
  handleViewportMoveStart: OnMoveStart;
  markHierarchyScopeReady: (
    scopeKey: string,
    nodes: CanvasNode[],
    fittedCanvasSize?: { width: number; height: number },
  ) => void;
} {
  const { setViewport } = useReactFlow();
  const nodesInitialized = useNodesInitialized();
  const storeApi = useStoreApi();

  const [layoutState, setLayoutState] = useState<CanvasLayoutState>({
    projectId: null,
    scopeKey: null,
    breadcrumbs: [],
    activeRingCount: 0,
    totalProjectedNodeCount: 0,
    nodes: [],
    edges: [],
  });
  const [readyScopeKey, setReadyScopeKey] = useState<string | null>(null);
  const [dimsVersion, setDimsVersion] = useState(0);

  const layoutGenRef = useRef(0);
  const measuredDimsRef = useRef<
    Map<string, { width: number; height: number }>
  >(new Map());
  const rootCardIdsRef = useRef<Set<string>>(new Set());
  const ancestorCardIdsRef = useRef<Set<string>>(new Set());
  const boundaryIdsRef = useRef<Set<string>>(new Set());
  const dimsRafRef = useRef<number | null>(null);
  const lastFitSignatureRef = useRef<string | null>(null);
  const lastFitScopeRef = useRef<string | null>(null);
  const lastLayoutScopeKeyRef = useRef<string | null>(null);
  const lastHierarchyBoundsKeyRef = useRef<string | null>(null);
  const hierarchyEntranceTrackerRef = useRef<HierarchyEntranceTracker | null>(null);
  const pendingHierarchyEntranceCommitRef = useRef<HierarchyEntranceCommit | null>(null);
  const nodeOrderRef = useRef<Map<string, number>>(new Map());
  const lastFittedCanvasSizeRef = useRef<{
    width: number;
    height: number;
  } | null>(null);
  const prevCanvasRectRef = useRef<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const resizeGlideRef = useRef<{
    rafId: number;
    startTime: number;
    durationMs: number;
    startVp: Viewport;
    nodes: CanvasNode[];
  } | null>(null);
  const liveResizeStateRef = useRef<{
    isReady: boolean;
    activeProjectId: string | null;
    layoutProjectId: string | null;
    nodes: CanvasNode[];
    canvasScopeKey: string;
  }>({
    isReady: false,
    activeProjectId: null,
    layoutProjectId: null,
    nodes: [],
    canvasScopeKey: "",
  });

  const readCanvasSize = useCallback(() => {
    const el = canvasContainerRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return { width: rect.width, height: rect.height };
      }
    }
    const { width, height } = storeApi.getState();
    return { width, height };
  }, [canvasContainerRef, storeApi]);

  const computeFitViewport = useCallback(
    (nodes: CanvasNode[], width: number, height: number): Viewport => {
      const { minZoom, maxZoom } = storeApi.getState();
      const bounds = computeCanvasViewportBounds(nodes);
      return getViewportForBounds(
        bounds,
        width,
        height,
        minZoom,
        Math.min(maxZoom, CANVAS_AUTO_FIT_MAX_ZOOM),
        CANVAS_FIT_VIEW_OPTIONS.padding ?? 0.1,
      );
    },
    [storeApi],
  );

  const cancelResizeGlide = useCallback(() => {
    if (resizeGlideRef.current) {
      cancelAnimationFrame(resizeGlideRef.current.rafId);
      resizeGlideRef.current = null;
    }
  }, []);

  const startViewportGlide = useCallback(
    (nodes: CanvasNode[], startVp: Viewport, durationMs: number) => {
      cancelResizeGlide();
      const startTime = performance.now();

      const step = (now: number) => {
        const glide = resizeGlideRef.current;
        if (!glide) return;
        const { width, height } = readCanvasSize();
        if (width <= 0 || height <= 0) {
          resizeGlideRef.current = null;
          return;
        }
        const t = Math.min(1, (now - glide.startTime) / glide.durationMs);
        const targetVp = computeFitViewport(glide.nodes, width, height);
        const nextVp = interpolateViewport(
          glide.startVp,
          targetVp,
          width,
          height,
          easeOutCubic(t),
        );
        void setViewport(nextVp, { duration: 0 });
        lastFittedCanvasSizeRef.current = { width, height };
        if (t >= 1) {
          resizeGlideRef.current = null;
          return;
        }
        glide.rafId = requestAnimationFrame(step);
      };

      const glideState = {
        rafId: 0,
        startTime,
        durationMs: Math.max(1, durationMs),
        startVp,
        nodes,
      };
      resizeGlideRef.current = glideState;
      glideState.rafId = requestAnimationFrame(step);
    },
    [cancelResizeGlide, computeFitViewport, readCanvasSize, setViewport],
  );

  const handleViewportMoveStart: OnMoveStart = useCallback(
    (event) => {
      if (event !== null) {
        cancelResizeGlide();
      }
    },
    [cancelResizeGlide],
  );

  const fitCanvasViewport = useCallback(
    (
      nodes: CanvasNode[],
      duration: number,
      skipIfUnchanged: boolean,
    ) => {
      const { width, height } = readCanvasSize();
      if (width <= 0 || height <= 0) return;
      cancelResizeGlide();
      lastFittedCanvasSizeRef.current = { width, height };
      const { transform } = storeApi.getState();
      const viewport = computeFitViewport(nodes, width, height);
      if (
        skipIfUnchanged &&
        Math.abs(transform[0] - viewport.x) < 2 &&
        Math.abs(transform[1] - viewport.y) < 2 &&
        Math.abs(transform[2] - viewport.zoom) < 0.008
      ) {
        return;
      }
      const reducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (duration <= 0 || reducedMotion) {
        void setViewport(viewport, { duration: 0 });
        return;
      }
      startViewportGlide(
        nodes,
        { x: transform[0], y: transform[1], zoom: transform[2] },
        duration,
      );
    },
    [
      cancelResizeGlide,
      computeFitViewport,
      readCanvasSize,
      setViewport,
      startViewportGlide,
      storeApi,
    ],
  );

  useEffect(() => {
    measuredDimsRef.current.clear();
    nodeOrderRef.current.clear();
    lastFittedCanvasSizeRef.current = null;
    cancelResizeGlide();
  }, [activeProjectId, cancelResizeGlide]);

  useEffect(() => {
    return () => {
      if (dimsRafRef.current !== null) {
        cancelAnimationFrame(dimsRafRef.current);
        dimsRafRef.current = null;
      }
      cancelResizeGlide();
    };
  }, [cancelResizeGlide]);

  const commitLayoutResult = useCallback(
    (
      gen: number,
      projectId: string,
      isLiveGeneration: boolean,
      result: CanvasLayoutRunResult,
    ) => {
      if (gen !== layoutGenRef.current) return;
      const {
        nodes: positioned,
        edges: layoutedEdges,
        fitSignature,
        viewScopeKey,
        breadcrumbs,
        activeRingCount,
        totalProjectedNodeCount,
        skipLayerDelays,
        hierarchyEntranceCommit,
      } = result;

      if (hierarchyEntranceCommit && positioned.length > 0) {
        pendingHierarchyEntranceCommitRef.current = hierarchyEntranceCommit;
        if (
          hierarchyEntranceTrackerRef.current?.scopeKey ===
          hierarchyEntranceCommit.scopeKey
        ) {
          hierarchyEntranceTrackerRef.current = mergeHierarchyEntranceTracker(
            hierarchyEntranceTrackerRef.current,
            hierarchyEntranceCommit,
            performance.now(),
          );
        } else {
          hierarchyEntranceTrackerRef.current = null;
        }
      } else {
        pendingHierarchyEntranceCommitRef.current = null;
        hierarchyEntranceTrackerRef.current = null;
        lastHierarchyBoundsKeyRef.current = null;
        setReadyScopeKey(null);
      }

      const shouldFitView = lastFitSignatureRef.current !== fitSignature;
      const staggeredNodes = skipLayerDelays
        ? positioned
        : assignEntranceDelays(positioned, layoutDirection, isLiveGeneration);

      const isSameLayoutScope = lastLayoutScopeKeyRef.current === viewScopeKey;
      lastLayoutScopeKeyRef.current = viewScopeKey;
      const hydratedNodes = preserveInitializedNodeMeasurements(
        staggeredNodes,
        storeApi.getState().nodeLookup,
        isSameLayoutScope,
      );

      const finalEdges = skipLayerDelays
        ? layoutedEdges
        : applyFullGraphEdgeDelays(
            hydratedNodes,
            layoutedEdges,
            isLiveGeneration,
          );

      setLayoutState({
        projectId,
        scopeKey: viewScopeKey,
        breadcrumbs,
        activeRingCount,
        totalProjectedNodeCount,
        nodes: hydratedNodes,
        edges: finalEdges,
      });

      if (shouldFitView) {
        const isFreshScope = lastFitScopeRef.current !== viewScopeKey;
        lastFitSignatureRef.current = fitSignature;
        lastFitScopeRef.current = viewScopeKey;
        if (
          !isFreshScope &&
          activeTransitionScopeKeyRef?.current !== viewScopeKey
        ) {
          const boundsKey = formatViewportBoundsKey(
            computeCanvasViewportBounds(hydratedNodes),
          );
          if (boundsKey !== lastHierarchyBoundsKeyRef.current) {
            lastHierarchyBoundsKeyRef.current = boundsKey;
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                if (gen === layoutGenRef.current) {
                  fitCanvasViewport(hydratedNodes, 450, true);
                }
              });
            });
          }
        }
      }
    },
    [
      activeTransitionScopeKeyRef,
      fitCanvasViewport,
      layoutDirection,
      storeApi,
    ],
  );

  useLayoutEffect(() => {
    const isSyncFocusedArchTree =
      layoutMode === "tree" &&
      canvasView === "hierarchy" &&
      !hierarchyExpandedAll;
    if (layoutMode !== "radial" && !isSyncFocusedArchTree) return;
    const gen = ++layoutGenRef.current;

    if (
      !activeProjectId ||
      !projectNodes ||
      !projectEdges ||
      !effectiveStaged
    ) {
      lastFitSignatureRef.current = null;
      lastFitScopeRef.current = null;
      lastLayoutScopeKeyRef.current = null;
      lastHierarchyBoundsKeyRef.current = null;
      hierarchyEntranceTrackerRef.current = null;
      pendingHierarchyEntranceCommitRef.current = null;
      nodeOrderRef.current.clear();
      return;
    }

    const isLiveGeneration =
      isGeneratingRef.current || pendingFinalGenerationWaveRef.current;
    pendingFinalGenerationWaveRef.current = false;

    const projected = stabilizeProjectedNodeOrder(
      buildProjectedGraph(projectNodes, projectEdges, effectiveStaged),
      nodeOrderRef.current,
    );

    boundaryIdsRef.current = new Set();
    if (canvasView === "connections") {
      if (connectionsFocusNodeId !== null) {
        const flowBuilt = buildConnectionsFocusCanvas({
          preview: projected,
          activeProjectId,
          connectionsFocusNodeId,
          layoutDirection,
          dimsVersion,
          measuredDims: measuredDimsRef.current,
          hierarchyEntranceTracker: hierarchyEntranceTrackerRef.current,
          isLiveGeneration,
        });

        if (flowBuilt.fallbackTriggered || !flowBuilt.result) {
          queueMicrotask(() => {
            if (gen === layoutGenRef.current) {
              setConnectionsFocusNodeId(null);
            }
          });
          return;
        }

        rootCardIdsRef.current = flowBuilt.nextRootCardIds;
        ancestorCardIdsRef.current = new Set();
        commitLayoutResult(
          gen,
          activeProjectId,
          isLiveGeneration,
          flowBuilt.result,
        );
        return;
      }

      const flowOverview = buildConnectionsRadialOverviewCanvas({
        preview: projected,
        activeProjectId,
        layoutDirection,
        dimsVersion,
        measuredDims: measuredDimsRef.current,
        hierarchyEntranceTracker: hierarchyEntranceTrackerRef.current,
        isLiveGeneration,
      });
      rootCardIdsRef.current = flowOverview.nextRootCardIds;
      ancestorCardIdsRef.current = new Set();
      commitLayoutResult(
        gen,
        activeProjectId,
        isLiveGeneration,
        flowOverview.result,
      );
      return;
    }

    const archBuilt = isSyncFocusedArchTree
      ? buildHierarchyFocusedTreeCanvas({
          preview: projected,
          activeProjectId,
          hierarchyFocusNodeId,
          layoutDirection,
          dimsVersion,
          measuredDims: measuredDimsRef.current,
          hierarchyEntranceTracker: hierarchyEntranceTrackerRef.current,
          isLiveGeneration,
        })
      : buildHierarchyRadialCanvas({
          preview: projected,
          activeProjectId,
          hierarchyFocusNodeId,
          hierarchyExpandedAll,
          layoutDirection,
          dimsVersion,
          measuredDims: measuredDimsRef.current,
          hierarchyEntranceTracker: hierarchyEntranceTrackerRef.current,
          isLiveGeneration,
        });
    rootCardIdsRef.current = archBuilt.nextRootCardIds;
    ancestorCardIdsRef.current = archBuilt.nextAncestorCardIds;

    if (archBuilt.fallbackNextFocusId !== undefined) {
      const nextFocusId = archBuilt.fallbackNextFocusId;
      queueMicrotask(() => {
        if (gen === layoutGenRef.current) {
          setHierarchyFocusNodeId(nextFocusId);
        }
      });
    }

    commitLayoutResult(gen, activeProjectId, isLiveGeneration, archBuilt.result);
  }, [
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
    layoutMode,
    layoutDirection,
    dimsVersion,
    commitLayoutResult,
    setHierarchyFocusNodeId,
    setConnectionsFocusNodeId,
  ]);

  useEffect(() => {
    const isSyncFocusedArchTree =
      layoutMode === "tree" &&
      canvasView === "hierarchy" &&
      !hierarchyExpandedAll;
    if (layoutMode !== "tree" || isSyncFocusedArchTree) return;
    const gen = ++layoutGenRef.current;

    if (
      !activeProjectId ||
      !projectNodes ||
      !projectEdges ||
      !effectiveStaged
    ) {
      lastFitSignatureRef.current = null;
      lastFitScopeRef.current = null;
      lastLayoutScopeKeyRef.current = null;
      lastHierarchyBoundsKeyRef.current = null;
      hierarchyEntranceTrackerRef.current = null;
      pendingHierarchyEntranceCommitRef.current = null;
      nodeOrderRef.current.clear();
      return;
    }

    const isLiveGeneration =
      isGeneratingRef.current || pendingFinalGenerationWaveRef.current;
    pendingFinalGenerationWaveRef.current = false;

    const projected = stabilizeProjectedNodeOrder(
      buildProjectedGraph(projectNodes, projectEdges, effectiveStaged),
      nodeOrderRef.current,
    );

    lastHierarchyBoundsKeyRef.current = null;
    boundaryIdsRef.current = new Set();

    if (canvasView === "hierarchy") {
      const archTree = buildHierarchyTreeCanvas({
        preview: projected,
        activeProjectId,
        hierarchyFocusNodeId,
        hierarchyExpandedAll,
        layoutDirection,
        dimsVersion,
        measuredDims: measuredDimsRef.current,
      });
      rootCardIdsRef.current = archTree.nextRootCardIds;
      ancestorCardIdsRef.current = archTree.nextAncestorCardIds;

      if (archTree.fallbackNextFocusId !== undefined) {
        const nextFocusId = archTree.fallbackNextFocusId;
        queueMicrotask(() => {
          if (gen === layoutGenRef.current) {
            setHierarchyFocusNodeId(nextFocusId);
          }
        });
      }

      if (archTree.initialNodes.length === 0) {
        commitLayoutResult(gen, activeProjectId, isLiveGeneration, {
          nodes: [],
          edges: [],
          fitSignature: archTree.fitSignature,
          viewScopeKey: archTree.viewScopeKey,
          breadcrumbs: archTree.breadcrumbs,
          activeRingCount: archTree.activeRingCount,
          totalProjectedNodeCount: archTree.totalProjectedNodeCount,
          hierarchyEntranceCommit: null,
        });
        return;
      }

      void computeElkLayout(archTree.initialNodes, archTree.nextEdges, {
        direction: layoutDirection,
        preserveNodeOrder: true,
      }).then((laid) => {
        commitLayoutResult(gen, activeProjectId, isLiveGeneration, {
          nodes: laid.nodes,
          edges: laid.edges,
          fitSignature: archTree.fitSignature,
          viewScopeKey: archTree.viewScopeKey,
          breadcrumbs: archTree.breadcrumbs,
          activeRingCount: archTree.activeRingCount,
          totalProjectedNodeCount: archTree.totalProjectedNodeCount,
          hierarchyEntranceCommit: null,
        });
      });
      return;
    }

    if (connectionsFocusNodeId !== null) {
      const flowFocusTree = buildConnectionsFocusTreeCanvas({
        preview: projected,
        activeProjectId,
        connectionsFocusNodeId,
        layoutDirection,
        dimsVersion,
        measuredDims: measuredDimsRef.current,
      });

      if (flowFocusTree.fallbackTriggered) {
        queueMicrotask(() => {
          if (gen === layoutGenRef.current) {
            setConnectionsFocusNodeId(null);
          }
        });
        return;
      }

      rootCardIdsRef.current = flowFocusTree.nextRootCardIds;
      ancestorCardIdsRef.current = new Set();
      void computeElkLayout(
        flowFocusTree.initialNodes,
        flowFocusTree.nextEdges,
        {
          direction: layoutDirection,
        },
      ).then((laid) => {
        commitLayoutResult(gen, activeProjectId, isLiveGeneration, {
          nodes: laid.nodes,
          edges: laid.edges,
          fitSignature: flowFocusTree.fitSignature,
          viewScopeKey: flowFocusTree.viewScopeKey,
          breadcrumbs: [],
          activeRingCount: Math.max(0, laid.nodes.length - 1),
          totalProjectedNodeCount: flowFocusTree.totalProjectedNodeCount,
          hierarchyEntranceCommit: null,
        });
      });
      return;
    }

    const fullBuilt = buildConnectionsOverviewCanvas({
      preview: projected,
      activeProjectId,
      layoutDirection,
      dimsVersion,
      measuredDims: measuredDimsRef.current,
    });
    rootCardIdsRef.current = fullBuilt.nextRootCardIds;
    ancestorCardIdsRef.current = new Set();

    if (fullBuilt.initialNodes.length === 0) {
      commitLayoutResult(gen, activeProjectId, isLiveGeneration, {
        nodes: [],
        edges: [],
        fitSignature: fullBuilt.fitSignature,
        viewScopeKey: fullBuilt.viewScopeKey,
        breadcrumbs: [],
        activeRingCount: 0,
        totalProjectedNodeCount: fullBuilt.totalProjectedNodeCount,
        hierarchyEntranceCommit: null,
      });
      return;
    }

    void computeElkLayout(fullBuilt.initialNodes, fullBuilt.nextEdges, {
      direction: layoutDirection,
    }).then((laid) => {
      commitLayoutResult(gen, activeProjectId, isLiveGeneration, {
        nodes: laid.nodes,
        edges: laid.edges,
        fitSignature: fullBuilt.fitSignature,
        viewScopeKey: fullBuilt.viewScopeKey,
        breadcrumbs: [],
        activeRingCount: 0,
        totalProjectedNodeCount: fullBuilt.totalProjectedNodeCount,
        hierarchyEntranceCommit: null,
      });
    });
  }, [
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
    layoutMode,
    layoutDirection,
    dimsVersion,
    commitLayoutResult,
    setHierarchyFocusNodeId,
    setConnectionsFocusNodeId,
  ]);

  const expectedViewPrefix = activeProjectId
    ? `${activeProjectId}:${canvasView}:`
    : "";

  useEffect(() => {
    if (
      !activeProjectId ||
      !canvasScopeKey ||
      !nodesInitialized ||
      layoutState.projectId !== activeProjectId ||
      layoutState.scopeKey !== canvasScopeKey ||
      !layoutState.scopeKey.startsWith(expectedViewPrefix) ||
      layoutState.nodes.length === 0 ||
      readyScopeKey === canvasScopeKey ||
      activeTransitionScopeKeyRef?.current === canvasScopeKey
    ) {
      return;
    }

    const rafId = requestAnimationFrame(() => {
      if (activeTransitionScopeKeyRef?.current === canvasScopeKey) {
        return;
      }
      const rfState = storeApi.getState();
      if (!rfState.nodesInitialized) return;
      const allMeasured = layoutState.nodes.every((node) => {
        const internal = rfState.nodeLookup.get(node.id);
        return (
          internal !== undefined &&
          internal.internals.handleBounds !== undefined &&
          (internal.measured?.width ?? 0) > 0 &&
          (internal.measured?.height ?? 0) > 0
        );
      });
      if (!allMeasured) return;

      const commit = pendingHierarchyEntranceCommitRef.current;
      if (commit && commit.scopeKey === canvasScopeKey) {
        hierarchyEntranceTrackerRef.current = createHierarchyEntranceTracker(
          commit,
          performance.now(),
        );
      }

      lastHierarchyBoundsKeyRef.current = formatViewportBoundsKey(
        computeCanvasViewportBounds(layoutState.nodes),
      );
      fitCanvasViewport(layoutState.nodes, 0, false);
      setReadyScopeKey(canvasScopeKey);
    });

    return () => cancelAnimationFrame(rafId);
  }, [
    activeProjectId,
    expectedViewPrefix,
    canvasScopeKey,
    nodesInitialized,
    layoutState.projectId,
    layoutState.scopeKey,
    layoutState.nodes,
    readyScopeKey,
    activeTransitionScopeKeyRef,
    storeApi,
    fitCanvasViewport,
  ]);

  const isHierarchyEntranceReady =
    expectedViewPrefix !== "" &&
    layoutState.projectId === activeProjectId &&
    layoutState.scopeKey !== null &&
    layoutState.scopeKey.startsWith(expectedViewPrefix) &&
    readyScopeKey === layoutState.scopeKey;

  useLayoutEffect(() => {
    liveResizeStateRef.current = {
      isReady: isHierarchyEntranceReady,
      activeProjectId,
      layoutProjectId: layoutState.projectId,
      nodes: layoutState.nodes,
      canvasScopeKey,
    };
  }, [
    activeProjectId,
    canvasScopeKey,
    isHierarchyEntranceReady,
    layoutState.nodes,
    layoutState.projectId,
  ]);

  useLayoutEffect(() => {
    const el = canvasContainerRef.current;
    if (!el) return;

    const initialRect = el.getBoundingClientRect();
    if (initialRect.width > 0 && initialRect.height > 0) {
      prevCanvasRectRef.current = {
        left: initialRect.left,
        top: initialRect.top,
        width: initialRect.width,
        height: initialRect.height,
      };
    }

    const observer = new ResizeObserver(() => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const prev = prevCanvasRectRef.current;
      prevCanvasRectRef.current = {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      };

      const live = liveResizeStateRef.current;
      if (
        !prev ||
        !live.isReady ||
        !live.activeProjectId ||
        live.layoutProjectId !== live.activeProjectId ||
        live.nodes.length === 0 ||
        activeTransitionScopeKeyRef?.current === live.canvasScopeKey
      ) {
        return;
      }

      const deltaLeft = rect.left - prev.left;
      const deltaTop = rect.top - prev.top;
      if (
        Math.abs(rect.width - prev.width) < 0.5 &&
        Math.abs(rect.height - prev.height) < 0.5 &&
        Math.abs(deltaLeft) < 0.5 &&
        Math.abs(deltaTop) < 0.5
      ) {
        return;
      }

      const targetVp = computeFitViewport(live.nodes, rect.width, rect.height);
      lastFittedCanvasSizeRef.current = {
        width: rect.width,
        height: rect.height,
      };

      const activeGlide = resizeGlideRef.current;
      if (activeGlide) {
        activeGlide.startVp = {
          x: activeGlide.startVp.x - deltaLeft,
          y: activeGlide.startVp.y - deltaTop,
          zoom: activeGlide.startVp.zoom,
        };
        activeGlide.nodes = live.nodes;
        const t = Math.min(
          1,
          (performance.now() - activeGlide.startTime) / activeGlide.durationMs,
        );
        const frameVp = interpolateViewport(
          activeGlide.startVp,
          targetVp,
          rect.width,
          rect.height,
          easeOutCubic(t),
        );
        void setViewport(frameVp, { duration: 0 });
        return;
      }

      const [vx, vy, vz] = storeApi.getState().transform;
      const prevFit = computeFitViewport(live.nodes, prev.width, prev.height);
      const wasAlreadyFitted =
        Math.abs(vx - prevFit.x) < 4 &&
        Math.abs(vy - prevFit.y) < 4 &&
        Math.abs(vz - prevFit.zoom) < 0.015;
      const reducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      if (wasAlreadyFitted || reducedMotion) {
        void setViewport(targetVp, { duration: 0 });
        return;
      }

      const anchoredStart: Viewport = {
        x: vx - deltaLeft,
        y: vy - deltaTop,
        zoom: vz,
      };
      void setViewport(anchoredStart, { duration: 0 });
      startViewportGlide(live.nodes, anchoredStart, 240);
    });

    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [
    activeTransitionScopeKeyRef,
    canvasContainerRef,
    computeFitViewport,
    setViewport,
    startViewportGlide,
    storeApi,
  ]);

  const handleNodesChange: OnNodesChange<CanvasNode> = useCallback(
    (changes) => {
      let dimsSignificantlyChanged = false;

      for (const change of changes) {
        if (
          change.type === "dimensions" &&
          change.dimensions &&
          change.dimensions.width > 0 &&
          change.dimensions.height > 0 &&
          !boundaryIdsRef.current.has(change.id)
        ) {
          const isRootCard = rootCardIdsRef.current.has(change.id);
          const isAncestorCard = ancestorCardIdsRef.current.has(change.id);
          const cacheKey = `${change.id}:${
            isRootCard ? "root" : isAncestorCard ? "ancestor" : "card"
          }`;
          const prevDims = measuredDimsRef.current.get(cacheKey);
          const nextWidth = change.dimensions.width;
          const nextHeight = change.dimensions.height;
          if (!prevDims) {
            measuredDimsRef.current.set(cacheKey, {
              width: nextWidth,
              height: nextHeight,
            });
          }
          const baselineWidth =
            prevDims?.width ??
            (isRootCard
              ? ROOT_NODE_WIDTH
              : isAncestorCard
                ? ANCESTOR_NODE_WIDTH
                : DEFAULT_NODE_WIDTH);
          const baselineHeight =
            prevDims?.height ??
            (isRootCard
              ? ROOT_NODE_HEIGHT
              : isAncestorCard
                ? ANCESTOR_NODE_HEIGHT
                : DEFAULT_NODE_HEIGHT);
          if (
            Math.abs(baselineWidth - nextWidth) > 12 ||
            Math.abs(baselineHeight - nextHeight) > 12
          ) {
            measuredDimsRef.current.set(cacheKey, {
              width: nextWidth,
              height: nextHeight,
            });
            dimsSignificantlyChanged = true;
          }
        }
      }

      if (dimsSignificantlyChanged && dimsRafRef.current === null) {
        dimsRafRef.current = requestAnimationFrame(() => {
          dimsRafRef.current = null;
          setDimsVersion((version) => version + 1);
        });
      }

      setLayoutState((prev) => ({
        ...prev,
        nodes: applyNodeChanges(changes, prev.nodes),
      }));
    },
    [],
  );

  const handleEdgesChange: OnEdgesChange<CanvasEdge> = useCallback(
    (changes) => {
      setLayoutState((prev) => ({
        ...prev,
        edges: applyEdgeChanges(changes, prev.edges),
      }));
    },
    [],
  );

  const handleFitView = useCallback(() => {
    fitCanvasViewport(layoutState.nodes, 250, false);
  }, [fitCanvasViewport, layoutState.nodes]);

  const markHierarchyScopeReady = useCallback(
    (
      scopeKey: string,
      nodes: CanvasNode[],
      fittedCanvasSize?: { width: number; height: number },
    ) => {
      const commit = pendingHierarchyEntranceCommitRef.current;
      if (commit && commit.scopeKey === scopeKey) {
        hierarchyEntranceTrackerRef.current = createHierarchyEntranceTracker(
          commit,
          performance.now(),
        );
      }
      lastHierarchyBoundsKeyRef.current = formatViewportBoundsKey(
        computeCanvasViewportBounds(nodes),
      );
      const { width, height } = readCanvasSize();
      if (
        fittedCanvasSize &&
        width > 0 &&
        height > 0 &&
        (Math.abs(fittedCanvasSize.width - width) >= 2 ||
          Math.abs(fittedCanvasSize.height - height) >= 2)
      ) {
        fitCanvasViewport(nodes, 240, true);
      } else if (width > 0 && height > 0) {
        lastFittedCanvasSizeRef.current = { width, height };
      }
      setReadyScopeKey(scopeKey);
    },
    [fitCanvasViewport, readCanvasSize],
  );

  return {
    layoutState,
    isHierarchyEntranceReady,
    handleNodesChange,
    handleEdgesChange,
    handleFitView,
    handleViewportMoveStart,
    markHierarchyScopeReady,
  };
}
