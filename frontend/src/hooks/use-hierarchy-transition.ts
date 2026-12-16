import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { getViewportForBounds, useStoreApi } from "@xyflow/react";
import {
  CANVAS_AUTO_FIT_MAX_ZOOM,
  CANVAS_FIT_VIEW_OPTIONS,
} from "@/constants/canvas";
import {
  buildHierarchyTransitionPlan,
  snapshotTransitionFrame,
} from "@/lib/canvas/hierarchy-transition";
import type {
  HierarchyTransitionFrame,
  HierarchyTransitionPlan,
} from "@/lib/canvas/hierarchy-transition";
import { computeCanvasViewportBounds } from "@/lib/canvas/geometry";
import type { CanvasNode, CanvasEdge } from "@/types/canvas";
import type { CanvasView } from "@/types/canvas";
import type { HierarchyBreadcrumb } from "@/types/canvas";

interface UseArchTransitionOptions {
  activeProjectId: string | null;
  canvasView: CanvasView;
  scopeKey: string | null;
  breadcrumbs: HierarchyBreadcrumb[];
  displayNodes: CanvasNode[];
  displayEdges: CanvasEdge[];
  isLiveGeneration: boolean;
  activeTransitionScopeKeyRef: RefObject<string | null>;
  onCommitSettledScope: (
    scopeKey: string,
    nodes: CanvasNode[],
    fittedCanvasSize?: { width: number; height: number },
  ) => void;
}

interface ScopeSnapshot {
  projectId: string;
  canvasView: CanvasView;
  scopeKey: string;
  breadcrumbs: HierarchyBreadcrumb[];
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

interface SettledScope {
  scopeKey: string;
  nodeIds: ReadonlySet<string>;
  edgeIds: ReadonlySet<string>;
}

export function useHierarchyTransition({
  activeProjectId,
  canvasView,
  scopeKey,
  breadcrumbs,
  displayNodes,
  displayEdges,
  isLiveGeneration,
  activeTransitionScopeKeyRef,
  onCommitSettledScope,
}: UseArchTransitionOptions): {
  activePlan: HierarchyTransitionPlan | null;
  settledScope: SettledScope | null;
  latestFrameRef: RefObject<{
    plan: HierarchyTransitionPlan;
    frame: HierarchyTransitionFrame;
  } | null>;
  handleTransitionComplete: (completedPlan: HierarchyTransitionPlan) => void;
} {
  const storeApi = useStoreApi();
  const [activePlan, setActivePlan] = useState<HierarchyTransitionPlan | null>(null);
  const [settledScope, setSettledScope] = useState<SettledScope | null>(null);

  const planIdRef = useRef(0);
  const activePlanRef = useRef<HierarchyTransitionPlan | null>(null);
  const prevSnapshotRef = useRef<ScopeSnapshot | null>(null);
  const latestFrameRef = useRef<{
    plan: HierarchyTransitionPlan;
    frame: HierarchyTransitionFrame;
  } | null>(null);

  useLayoutEffect(() => {
    if (!activeProjectId || !scopeKey || displayNodes.length === 0) {
      activeTransitionScopeKeyRef.current = null;
      activePlanRef.current = null;
      latestFrameRef.current = null;
      prevSnapshotRef.current = null;
      return;
    }

    const expectedPrefix = `${activeProjectId}:${canvasView}:`;
    if (!scopeKey.startsWith(expectedPrefix)) {
      return;
    }

    const prev = prevSnapshotRef.current;
    if (
      prev &&
      prev.projectId === activeProjectId &&
      prev.canvasView === canvasView &&
      prev.scopeKey !== scopeKey &&
      prev.nodes.length > 0
    ) {
      const reducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const { width, height, minZoom, maxZoom, transform } =
        storeApi.getState();

      if (!reducedMotion && !isLiveGeneration && width > 0 && height > 0) {
        const toViewport = getViewportForBounds(
          computeCanvasViewportBounds(displayNodes),
          width,
          height,
          minZoom,
          Math.min(maxZoom, CANVAS_AUTO_FIT_MAX_ZOOM),
          CANVAS_FIT_VIEW_OPTIONS.padding ?? 0.1,
        );

        const inFlight = latestFrameRef.current;
        const fromData = inFlight
          ? snapshotTransitionFrame(inFlight.plan, inFlight.frame)
          : {
              nodes: prev.nodes,
              edges: prev.edges,
              viewport: {
                x: transform[0],
                y: transform[1],
                zoom: transform[2],
              },
            };

        const nextPlan = buildHierarchyTransitionPlan({
          id: ++planIdRef.current,
          fromScopeKey: inFlight ? inFlight.plan.fromScopeKey : prev.scopeKey,
          toScopeKey: scopeKey,
          fromBreadcrumbs: prev.breadcrumbs,
          toBreadcrumbs: breadcrumbs,
          fromNodes: fromData.nodes,
          fromEdges: fromData.edges,
          toNodes: displayNodes,
          toEdges: displayEdges,
          fromViewport: fromData.viewport,
          toViewport,
          canvasWidth: width,
          canvasHeight: height,
        });

        activeTransitionScopeKeyRef.current = scopeKey;
        activePlanRef.current = nextPlan;
        prevSnapshotRef.current = {
          projectId: activeProjectId,
          canvasView,
          scopeKey,
          breadcrumbs,
          nodes: displayNodes,
          edges: displayEdges,
        };
        queueMicrotask(() => {
          if (activePlanRef.current?.id === nextPlan.id) {
            setActivePlan(nextPlan);
          }
        });
        return;
      }
    }

    if (activePlanRef.current === null) {
      prevSnapshotRef.current = {
        projectId: activeProjectId,
        canvasView,
        scopeKey,
        breadcrumbs,
        nodes: displayNodes,
        edges: displayEdges,
      };
    }
  }, [
    activeProjectId,
    activeTransitionScopeKeyRef,
    breadcrumbs,
    canvasView,
    displayEdges,
    displayNodes,
    isLiveGeneration,
    scopeKey,
    storeApi,
  ]);

  const handleTransitionComplete = useCallback(
    (completedPlan: HierarchyTransitionPlan) => {
      if (activePlanRef.current?.id !== completedPlan.id) {
        return;
      }
      activeTransitionScopeKeyRef.current = null;
      activePlanRef.current = null;
      latestFrameRef.current = null;
      setSettledScope({
        scopeKey: completedPlan.toScopeKey,
        nodeIds: completedPlan.settledNodeIds,
        edgeIds: completedPlan.settledEdgeIds,
      });
      setActivePlan(null);
      onCommitSettledScope(completedPlan.toScopeKey, completedPlan.toNodes, {
        width: completedPlan.canvasWidth,
        height: completedPlan.canvasHeight,
      });
    },
    [activeTransitionScopeKeyRef, onCommitSettledScope],
  );

  const expectedViewPrefix = activeProjectId
    ? `${activeProjectId}:${canvasView}:`
    : "";

  const effectivePlan =
    activePlan &&
    activeProjectId &&
    scopeKey &&
    displayNodes.length > 0 &&
    activePlan.toScopeKey === scopeKey &&
    activePlan.toScopeKey.startsWith(expectedViewPrefix)
      ? activePlan
      : null;

  const effectiveSettledScope =
    settledScope &&
    settledScope.scopeKey === scopeKey &&
    settledScope.scopeKey.startsWith(expectedViewPrefix)
      ? settledScope
      : null;

  return {
    activePlan: effectivePlan,
    settledScope: effectiveSettledScope,
    latestFrameRef,
    handleTransitionComplete,
  };
}
