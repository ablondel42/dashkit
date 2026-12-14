import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { getViewportForBounds, useStoreApi } from "@xyflow/react";
import {
  ARCH_AUTO_FIT_MAX_ZOOM,
  CANVAS_FIT_VIEW_OPTIONS,
} from "@/constants/layout";
import {
  buildArchTransitionPlan,
  snapshotTransitionFrame,
} from "@/lib/canvas/arch-transition";
import type {
  ArchTransitionFrame,
  ArchTransitionPlan,
} from "@/lib/canvas/arch-transition";
import { computeArchitectureViewportBounds } from "@/lib/layout/geometry";
import type { CockpitCanvasNode, CockpitFlowEdge } from "@/types/canvas";
import type { DiagramViewId } from "@/types/cockpit";
import type { ArchitectureBreadcrumb } from "@/types/layout";

interface UseArchTransitionOptions {
  activeProjectId: string | null;
  diagramView: DiagramViewId;
  scopeKey: string | null;
  breadcrumbs: ArchitectureBreadcrumb[];
  displayNodes: CockpitCanvasNode[];
  displayEdges: CockpitFlowEdge[];
  isLiveGeneration: boolean;
  activeTransitionScopeKeyRef: RefObject<string | null>;
  onCommitSettledScope: (
    scopeKey: string,
    nodes: CockpitCanvasNode[],
    fittedCanvasSize?: { width: number; height: number },
  ) => void;
}

interface ScopeSnapshot {
  projectId: string;
  diagramView: DiagramViewId;
  scopeKey: string;
  breadcrumbs: ArchitectureBreadcrumb[];
  nodes: CockpitCanvasNode[];
  edges: CockpitFlowEdge[];
}

interface SettledScope {
  scopeKey: string;
  nodeIds: ReadonlySet<string>;
  edgeIds: ReadonlySet<string>;
}

export function useArchTransition({
  activeProjectId,
  diagramView,
  scopeKey,
  breadcrumbs,
  displayNodes,
  displayEdges,
  isLiveGeneration,
  activeTransitionScopeKeyRef,
  onCommitSettledScope,
}: UseArchTransitionOptions): {
  activePlan: ArchTransitionPlan | null;
  settledScope: SettledScope | null;
  latestFrameRef: RefObject<{
    plan: ArchTransitionPlan;
    frame: ArchTransitionFrame;
  } | null>;
  handleTransitionComplete: (completedPlan: ArchTransitionPlan) => void;
} {
  const storeApi = useStoreApi();
  const [activePlan, setActivePlan] = useState<ArchTransitionPlan | null>(null);
  const [settledScope, setSettledScope] = useState<SettledScope | null>(null);

  const planIdRef = useRef(0);
  const activePlanRef = useRef<ArchTransitionPlan | null>(null);
  const prevSnapshotRef = useRef<ScopeSnapshot | null>(null);
  const latestFrameRef = useRef<{
    plan: ArchTransitionPlan;
    frame: ArchTransitionFrame;
  } | null>(null);

  useLayoutEffect(() => {
    if (!activeProjectId || !scopeKey || displayNodes.length === 0) {
      activeTransitionScopeKeyRef.current = null;
      activePlanRef.current = null;
      latestFrameRef.current = null;
      prevSnapshotRef.current = null;
      return;
    }

    const expectedPrefix = `${activeProjectId}:${diagramView}:`;
    if (!scopeKey.startsWith(expectedPrefix)) {
      return;
    }

    const prev = prevSnapshotRef.current;
    if (
      prev &&
      prev.projectId === activeProjectId &&
      prev.diagramView === diagramView &&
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
          computeArchitectureViewportBounds(displayNodes),
          width,
          height,
          minZoom,
          Math.min(maxZoom, ARCH_AUTO_FIT_MAX_ZOOM),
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

        const nextPlan = buildArchTransitionPlan({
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
          diagramView,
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
        diagramView,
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
    diagramView,
    displayEdges,
    displayNodes,
    isLiveGeneration,
    scopeKey,
    storeApi,
  ]);

  const handleTransitionComplete = useCallback(
    (completedPlan: ArchTransitionPlan) => {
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
    ? `${activeProjectId}:${diagramView}:`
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
