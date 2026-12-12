/** Hook managing canvas radial/ELK layout calculation, measurement readiness, and adaptive auto-fit. */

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
  EdgeFilterMode,
  GraphEdge,
  GraphNode,
  LayoutDirection,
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
  layoutDirection: LayoutDirection;
  edgeFilter: EdgeFilterMode;
  canvasScopeKey: string;
  activeTransitionScopeKeyRef?: RefObject<string | null>;
  setArchitectureFocusNodeId: (nodeId: string | null) => void;
}

/** Coordinate canvas node/edge layout, measured-dimension re-layout, and viewport fitting. */
export function useCanvasLayout({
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
}: UseCanvasLayoutOptions): {
  layoutState: CanvasLayoutState;
  isArchEntranceReady: boolean;
  handleNodesChange: OnNodesChange<CockpitCanvasNode>;
  handleEdgesChange: OnEdgesChange<CockpitFlowEdge>;
  handleFitView: () => void;
  markArchScopeReady: (scopeKey: string, nodes: CockpitCanvasNode[]) => void;
} {
  const { fitView, setViewport } = useReactFlow();
  const nodesInitialized = useNodesInitialized();
  const storeApi = useStoreApi();

  const [layoutState, setLayoutState] = useState<CanvasLayoutState>({
    projectId: null,
    scopeKey: null,
    breadcrumbs: [],
    activeRingCount: 0,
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
  const boundaryIdsRef = useRef<Set<string>>(new Set());
  const satelliteIdsRef = useRef<Set<string>>(new Set());
  const dimsRafRef = useRef<number | null>(null);
  const lastFitSignatureRef = useRef<string | null>(null);
  const lastFitScopeRef = useRef<string | null>(null);
  const lastLayoutScopeKeyRef = useRef<string | null>(null);
  const lastArchBoundsKeyRef = useRef<string | null>(null);
  const archEntranceTrackerRef = useRef<ArchEntranceTracker | null>(null);
  const pendingArchEntranceCommitRef = useRef<ArchEntranceCommit | null>(null);
  const nodeOrderRef = useRef<Map<string, number>>(new Map());

  const fitArchitectureViewport = useCallback(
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
        nodes: hydratedNodes,
        edges: finalEdges,
      });

      if (shouldFitView) {
        const isFreshScope = lastFitScopeRef.current !== viewScopeKey;
        lastFitSignatureRef.current = fitSignature;
        lastFitScopeRef.current = viewScopeKey;
        if (diagramView === "architecture") {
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
                    fitArchitectureViewport(hydratedNodes, 450, true);
                  }
                });
              });
            }
          }
        } else {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (gen === layoutGenRef.current) {
                void fitView({
                  ...CANVAS_FIT_VIEW_OPTIONS,
                  duration: isFreshScope ? 0 : 250,
                });
              }
            });
          });
        }
      }
    },
    [
      activeTransitionScopeKeyRef,
      diagramView,
      fitArchitectureViewport,
      fitView,
      layoutDirection,
      storeApi,
    ],
  );

  useLayoutEffect(() => {
    if (diagramView !== "architecture") return;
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
    const archBuilt = buildArchitectureFlowGraph({
      preview,
      activeProjectId,
      architectureFocusNodeId,
      layoutDirection,
      dimsVersion,
      measuredDims: measuredDimsRef.current,
      archEntranceTracker: archEntranceTrackerRef.current,
      isLiveGeneration,
    });
    rootCardIdsRef.current = archBuilt.nextRootCardIds;
    satelliteIdsRef.current = archBuilt.nextSatelliteIds;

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
    layoutDirection,
    dimsVersion,
    commitLayoutResult,
    setArchitectureFocusNodeId,
  ]);

  useEffect(() => {
    if (diagramView === "architecture") return;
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
    satelliteIdsRef.current = new Set();

    const fullBuilt = buildFullFlowGraph({
      preview,
      activeProjectId,
      layoutDirection,
      edgeFilter,
      dimsVersion,
      measuredDims: measuredDimsRef.current,
    });
    rootCardIdsRef.current = fullBuilt.nextRootCardIds;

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
    layoutDirection,
    edgeFilter,
    dimsVersion,
    commitLayoutResult,
  ]);

  useEffect(() => {
    if (
      diagramView !== "architecture" ||
      !activeProjectId ||
      !canvasScopeKey ||
      !nodesInitialized ||
      layoutState.projectId !== activeProjectId ||
      layoutState.scopeKey !== canvasScopeKey ||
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
      fitArchitectureViewport(layoutState.nodes, 0, false);
      setReadyScopeKey(canvasScopeKey);
    });

    return () => cancelAnimationFrame(rafId);
  }, [
    diagramView,
    activeProjectId,
    canvasScopeKey,
    nodesInitialized,
    layoutState.projectId,
    layoutState.scopeKey,
    layoutState.nodes,
    readyScopeKey,
    activeTransitionScopeKeyRef,
    storeApi,
    fitArchitectureViewport,
  ]);

  const isArchEntranceReady =
    diagramView !== "architecture" ||
    (canvasScopeKey !== "" &&
      readyScopeKey === layoutState.scopeKey &&
      layoutState.scopeKey === canvasScopeKey);

  const handleNodesChange: OnNodesChange<CockpitCanvasNode> = useCallback(
    (changes) => {
      let dimsSignificantlyChanged = false;

      for (const change of changes) {
        if (
          change.type === "dimensions" &&
          change.dimensions &&
          change.dimensions.width > 0 &&
          change.dimensions.height > 0 &&
          !boundaryIdsRef.current.has(change.id) &&
          !satelliteIdsRef.current.has(change.id)
        ) {
          const isRootCard = rootCardIdsRef.current.has(change.id);
          const cacheKey = `${change.id}:${isRootCard ? "root" : "card"}`;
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
            (isRootCard ? ROOT_NODE_WIDTH : DEFAULT_NODE_WIDTH);
          const baselineHeight =
            prevDims?.height ??
            (isRootCard ? ROOT_NODE_HEIGHT : DEFAULT_NODE_HEIGHT);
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
    if (diagramView === "architecture") {
      fitArchitectureViewport(layoutState.nodes, 250, false);
    } else {
      void fitView({ ...CANVAS_FIT_VIEW_OPTIONS, duration: 250 });
    }
  }, [diagramView, fitArchitectureViewport, fitView, layoutState.nodes]);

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
