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
import type { OnEdgesChange, OnNodesChange } from "@xyflow/react";
import {
  ANCESTOR_NODE_HEIGHT,
  ANCESTOR_NODE_WIDTH,
  ARCH_AUTO_FIT_MAX_ZOOM,
  CANVAS_FIT_VIEW_OPTIONS,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import {
  createArchEntranceTracker,
  formatViewportBoundsKey,
  mergeArchEntranceTracker,
  preserveInitializedNodeMeasurements,
} from "@/lib/canvas/entrance";
import {
  applyFullGraphEdgeDelays,
  assignEntranceDelays,
  buildArchitectureFlowGraph,
  buildArchitectureFocusedTreeGraph,
  buildArchitectureTreeGraph,
  buildFlowFocusGraph,
  buildFlowFocusTreeGraph,
  buildFlowRadialOverviewGraph,
  buildFullFlowGraph,
} from "@/lib/canvas/graph-builders";
import { computeElkLayout } from "@/lib/layout/elk";
import { computeArchitectureViewportBounds } from "@/lib/layout/geometry";
import {
  buildPreviewGraph,
  stabilizePreviewNodeOrder,
} from "@/lib/layout/preview";
import type {
  ArchEntranceCommit,
  ArchEntranceTracker,
  CanvasLayoutRunResult,
  CanvasLayoutState,
  CockpitCanvasNode,
  CockpitFlowEdge,
} from "@/types/canvas";
import type {
  DiagramViewId,
  GraphEdge,
  GraphNode,
  LayoutDirection,
  LayoutMode,
  StagedChange,
} from "@/types/cockpit";

interface UseCanvasLayoutOptions {
  activeProjectId: string | null;
  projectNodes: GraphNode[] | undefined;
  projectEdges: GraphEdge[] | undefined;
  effectiveStaged: StagedChange[] | undefined;
  isGeneratingRef: RefObject<boolean>;
  pendingFinalGenerationWaveRef: RefObject<boolean>;
  diagramView: DiagramViewId;
  architectureFocusNodeId: string | null;
  architectureExpandedAll: boolean;
  flowFocusNodeId: string | null;
  layoutMode: LayoutMode;
  layoutDirection: LayoutDirection;
  canvasScopeKey: string;
  activeTransitionScopeKeyRef?: RefObject<string | null>;
  setArchitectureFocusNodeId: (nodeId: string | null) => void;
  setFlowFocusNodeId: (nodeId: string | null) => void;
}

export function useCanvasLayout({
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
  layoutMode,
  layoutDirection,
  canvasScopeKey,
  activeTransitionScopeKeyRef,
  setArchitectureFocusNodeId,
  setFlowFocusNodeId,
}: UseCanvasLayoutOptions): {
  layoutState: CanvasLayoutState;
  isArchEntranceReady: boolean;
  handleNodesChange: OnNodesChange<CockpitCanvasNode>;
  handleEdgesChange: OnEdgesChange<CockpitFlowEdge>;
  handleFitView: () => void;
  markArchScopeReady: (scopeKey: string, nodes: CockpitCanvasNode[]) => void;
} {
  const { setViewport } = useReactFlow();
  const nodesInitialized = useNodesInitialized();
  const storeApi = useStoreApi();

  const [layoutState, setLayoutState] = useState<CanvasLayoutState>({
    projectId: null,
    scopeKey: null,
    breadcrumbs: [],
    activeRingCount: 0,
    totalPreviewNodeCount: 0,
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
  const lastArchBoundsKeyRef = useRef<string | null>(null);
  const archEntranceTrackerRef = useRef<ArchEntranceTracker | null>(null);
  const pendingArchEntranceCommitRef = useRef<ArchEntranceCommit | null>(null);
  const nodeOrderRef = useRef<Map<string, number>>(new Map());

  const fitCanvasViewport = useCallback(
    (
      nodes: CockpitCanvasNode[],
      duration: number,
      skipIfUnchanged: boolean,
    ) => {
      const { width, height, minZoom, maxZoom, transform } =
        storeApi.getState();
      if (width <= 0 || height <= 0) return;
      const bounds = computeArchitectureViewportBounds(nodes);
      const viewport = getViewportForBounds(
        bounds,
        width,
        height,
        minZoom,
        Math.min(maxZoom, ARCH_AUTO_FIT_MAX_ZOOM),
        CANVAS_FIT_VIEW_OPTIONS.padding ?? 0.1,
      );
      if (
        skipIfUnchanged &&
        Math.abs(transform[0] - viewport.x) < 2 &&
        Math.abs(transform[1] - viewport.y) < 2 &&
        Math.abs(transform[2] - viewport.zoom) < 0.008
      ) {
        return;
      }
      void setViewport(viewport, { duration });
    },
    [setViewport, storeApi],
  );

  useEffect(() => {
    measuredDimsRef.current.clear();
    nodeOrderRef.current.clear();
  }, [activeProjectId]);

  useEffect(() => {
    return () => {
      if (dimsRafRef.current !== null) {
        cancelAnimationFrame(dimsRafRef.current);
        dimsRafRef.current = null;
      }
    };
  }, []);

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
        totalPreviewNodeCount,
        skipLayerDelays,
        archEntranceCommit,
      } = result;

      if (archEntranceCommit && positioned.length > 0) {
        pendingArchEntranceCommitRef.current = archEntranceCommit;
        if (
          archEntranceTrackerRef.current?.scopeKey ===
          archEntranceCommit.scopeKey
        ) {
          archEntranceTrackerRef.current = mergeArchEntranceTracker(
            archEntranceTrackerRef.current,
            archEntranceCommit,
            performance.now(),
          );
        } else {
          archEntranceTrackerRef.current = null;
        }
      } else {
        pendingArchEntranceCommitRef.current = null;
        archEntranceTrackerRef.current = null;
        lastArchBoundsKeyRef.current = null;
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
        totalPreviewNodeCount,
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
            computeArchitectureViewportBounds(hydratedNodes),
          );
          if (boundsKey !== lastArchBoundsKeyRef.current) {
            lastArchBoundsKeyRef.current = boundsKey;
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
      diagramView === "architecture" &&
      !architectureExpandedAll;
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
      lastArchBoundsKeyRef.current = null;
      archEntranceTrackerRef.current = null;
      pendingArchEntranceCommitRef.current = null;
      nodeOrderRef.current.clear();
      return;
    }

    const isLiveGeneration =
      isGeneratingRef.current || pendingFinalGenerationWaveRef.current;
    pendingFinalGenerationWaveRef.current = false;

    const preview = stabilizePreviewNodeOrder(
      buildPreviewGraph(projectNodes, projectEdges, effectiveStaged),
      nodeOrderRef.current,
    );

    boundaryIdsRef.current = new Set();
    if (diagramView === "graph") {
      if (flowFocusNodeId !== null) {
        const flowBuilt = buildFlowFocusGraph({
          preview,
          activeProjectId,
          flowFocusNodeId,
          layoutDirection,
          dimsVersion,
          measuredDims: measuredDimsRef.current,
          archEntranceTracker: archEntranceTrackerRef.current,
          isLiveGeneration,
        });

        if (flowBuilt.fallbackTriggered || !flowBuilt.result) {
          queueMicrotask(() => {
            if (gen === layoutGenRef.current) {
              setFlowFocusNodeId(null);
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

      const flowOverview = buildFlowRadialOverviewGraph({
        preview,
        activeProjectId,
        layoutDirection,
        dimsVersion,
        measuredDims: measuredDimsRef.current,
        archEntranceTracker: archEntranceTrackerRef.current,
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
      ? buildArchitectureFocusedTreeGraph({
          preview,
          activeProjectId,
          architectureFocusNodeId,
          layoutDirection,
          dimsVersion,
          measuredDims: measuredDimsRef.current,
          archEntranceTracker: archEntranceTrackerRef.current,
          isLiveGeneration,
        })
      : buildArchitectureFlowGraph({
          preview,
          activeProjectId,
          architectureFocusNodeId,
          architectureExpandedAll,
          layoutDirection,
          dimsVersion,
          measuredDims: measuredDimsRef.current,
          archEntranceTracker: archEntranceTrackerRef.current,
          isLiveGeneration,
        });
    rootCardIdsRef.current = archBuilt.nextRootCardIds;
    ancestorCardIdsRef.current = archBuilt.nextAncestorCardIds;

    if (archBuilt.fallbackNextFocusId !== undefined) {
      const nextFocusId = archBuilt.fallbackNextFocusId;
      queueMicrotask(() => {
        if (gen === layoutGenRef.current) {
          setArchitectureFocusNodeId(nextFocusId);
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
    diagramView,
    architectureFocusNodeId,
    architectureExpandedAll,
    flowFocusNodeId,
    layoutMode,
    layoutDirection,
    dimsVersion,
    commitLayoutResult,
    setArchitectureFocusNodeId,
    setFlowFocusNodeId,
  ]);

  useEffect(() => {
    const isSyncFocusedArchTree =
      layoutMode === "tree" &&
      diagramView === "architecture" &&
      !architectureExpandedAll;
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
      lastArchBoundsKeyRef.current = null;
      archEntranceTrackerRef.current = null;
      pendingArchEntranceCommitRef.current = null;
      nodeOrderRef.current.clear();
      return;
    }

    const isLiveGeneration =
      isGeneratingRef.current || pendingFinalGenerationWaveRef.current;
    pendingFinalGenerationWaveRef.current = false;

    const preview = stabilizePreviewNodeOrder(
      buildPreviewGraph(projectNodes, projectEdges, effectiveStaged),
      nodeOrderRef.current,
    );

    lastArchBoundsKeyRef.current = null;
    boundaryIdsRef.current = new Set();

    if (diagramView === "architecture") {
      const archTree = buildArchitectureTreeGraph({
        preview,
        activeProjectId,
        architectureFocusNodeId,
        architectureExpandedAll,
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
            setArchitectureFocusNodeId(nextFocusId);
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
          totalPreviewNodeCount: archTree.totalPreviewNodeCount,
          archEntranceCommit: null,
        });
        return;
      }

      void computeElkLayout(archTree.initialNodes, archTree.nextEdges, {
        direction: layoutDirection,
      }).then((laid) => {
        commitLayoutResult(gen, activeProjectId, isLiveGeneration, {
          nodes: laid.nodes,
          edges: laid.edges,
          fitSignature: archTree.fitSignature,
          viewScopeKey: archTree.viewScopeKey,
          breadcrumbs: archTree.breadcrumbs,
          activeRingCount: archTree.activeRingCount,
          totalPreviewNodeCount: archTree.totalPreviewNodeCount,
          archEntranceCommit: null,
        });
      });
      return;
    }

    if (flowFocusNodeId !== null) {
      const flowFocusTree = buildFlowFocusTreeGraph({
        preview,
        activeProjectId,
        flowFocusNodeId,
        layoutDirection,
        dimsVersion,
        measuredDims: measuredDimsRef.current,
      });

      if (flowFocusTree.fallbackTriggered) {
        queueMicrotask(() => {
          if (gen === layoutGenRef.current) {
            setFlowFocusNodeId(null);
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
          totalPreviewNodeCount: flowFocusTree.totalPreviewNodeCount,
          archEntranceCommit: null,
        });
      });
      return;
    }

    const fullBuilt = buildFullFlowGraph({
      preview,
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
        totalPreviewNodeCount: fullBuilt.totalPreviewNodeCount,
        archEntranceCommit: null,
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
        totalPreviewNodeCount: fullBuilt.totalPreviewNodeCount,
        archEntranceCommit: null,
      });
    });
  }, [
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
    layoutMode,
    layoutDirection,
    dimsVersion,
    commitLayoutResult,
    setArchitectureFocusNodeId,
    setFlowFocusNodeId,
  ]);

  const expectedViewPrefix = activeProjectId
    ? `${activeProjectId}:${diagramView}:`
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

      const commit = pendingArchEntranceCommitRef.current;
      if (commit && commit.scopeKey === canvasScopeKey) {
        archEntranceTrackerRef.current = createArchEntranceTracker(
          commit,
          performance.now(),
        );
      }

      lastArchBoundsKeyRef.current = formatViewportBoundsKey(
        computeArchitectureViewportBounds(layoutState.nodes),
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

  const isArchEntranceReady =
    expectedViewPrefix !== "" &&
    layoutState.projectId === activeProjectId &&
    layoutState.scopeKey !== null &&
    layoutState.scopeKey.startsWith(expectedViewPrefix) &&
    readyScopeKey === layoutState.scopeKey;

  const handleNodesChange: OnNodesChange<CockpitCanvasNode> = useCallback(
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

  const handleEdgesChange: OnEdgesChange<CockpitFlowEdge> = useCallback(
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

  const markArchScopeReady = useCallback(
    (scopeKey: string, nodes: CockpitCanvasNode[]) => {
      const commit = pendingArchEntranceCommitRef.current;
      if (commit && commit.scopeKey === scopeKey) {
        archEntranceTrackerRef.current = createArchEntranceTracker(
          commit,
          performance.now(),
        );
      }
      lastArchBoundsKeyRef.current = formatViewportBoundsKey(
        computeArchitectureViewportBounds(nodes),
      );
      setReadyScopeKey(scopeKey);
    },
    [],
  );

  return {
    layoutState,
    isArchEntranceReady,
    handleNodesChange,
    handleEdgesChange,
    handleFitView,
    markArchScopeReady,
  };
}
