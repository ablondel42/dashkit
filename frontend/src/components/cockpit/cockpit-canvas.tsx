/** Interactive React Flow canvas driven by ELK layered layout and live cockpit state. */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  useNodesInitialized,
  useReactFlow,
  useStoreApi,
} from "@xyflow/react";
import type {
  Edge,
  Node,
  NodeMouseHandler,
  OnEdgesChange,
  OnNodesChange,
  OnSelectionChangeParams,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowLeft, ChevronRight, Layers, Loader2, Plus } from "lucide-react";
import { RoutedEdge } from "@/components/edges/routed-edge";
import { CockpitNode } from "@/components/nodes/cockpit-node";
import { MiniSatelliteNode } from "@/components/nodes/mini-satellite-node";
import { SystemBoundaryNode } from "@/components/nodes/system-boundary-node";
import { useTheme } from "@/components/theme/theme-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { resolveContainerType } from "@/lib/containerMeta";
import { projectArchitectureGraph } from "@/lib/diagrams";
import type { ArchitectureBreadcrumb } from "@/lib/diagrams";
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  MAX_VISIBLE_SATELLITES,
  MINI_SATELLITE_SIZE,
  buildPreviewGraph,
  computeElkLayout,
  computeRadialLayout,
  filterCollapsedSubtrees,
} from "@/lib/layout";
import type {
  PreviewEdge,
  PreviewNode,
  SatelliteEntranceSchedule,
} from "@/lib/layout";
import { useCockpitStore } from "@/store/useCockpitStore";
import type {
  CockpitEdgeData,
  CockpitNodeData,
  DiagramViewId,
  LayoutDirection,
  MiniSatelliteNodeData,
  SystemBoundaryNodeData,
} from "@/types/cockpit";

type CockpitFlowNode = Node<CockpitNodeData, "cockpit">;
type SystemBoundaryFlowNode = Node<SystemBoundaryNodeData, "systemBoundary">;
type MiniSatelliteFlowNode = Node<MiniSatelliteNodeData, "miniSatellite">;
type CockpitCanvasNode =
  | CockpitFlowNode
  | SystemBoundaryFlowNode
  | MiniSatelliteFlowNode;
type CockpitFlowEdge = Edge<CockpitEdgeData, "routed">;

interface FocusNeighborhood {
  targetId: string | null;
  highlightedNodeIds: Set<string>;
  highlightedEdgeIds: Set<string>;
  subtleHighlightedNodeIds: Set<string>;
  subtleHighlightedEdgeIds: Set<string>;
}

function createEmptyFocusNeighborhood(): FocusNeighborhood {
  return {
    targetId: null,
    highlightedNodeIds: new Set<string>(),
    highlightedEdgeIds: new Set<string>(),
    subtleHighlightedNodeIds: new Set<string>(),
    subtleHighlightedEdgeIds: new Set<string>(),
  };
}

function collectNodeFocusNeighborhood(
  focusNodeId: string | null,
  layoutState: CanvasLayoutState,
  diagramView: DiagramViewId,
): FocusNeighborhood {
  if (!focusNodeId) {
    return createEmptyFocusNeighborhood();
  }

  const focusTargetNode = layoutState.nodes.find(
    (node) => node.id === focusNodeId,
  );
  if (!focusTargetNode || focusTargetNode.type !== "cockpit") {
    return createEmptyFocusNeighborhood();
  }

  const highlightedNodeIds = new Set<string>([focusTargetNode.id]);
  const highlightedEdgeIds = new Set<string>();
  const subtleHighlightedNodeIds = new Set<string>();
  const subtleHighlightedEdgeIds = new Set<string>();

  for (const edge of layoutState.edges) {
    if (
      edge.source === focusTargetNode.id ||
      edge.target === focusTargetNode.id
    ) {
      highlightedEdgeIds.add(edge.id);
      highlightedNodeIds.add(edge.source);
      highlightedNodeIds.add(edge.target);
    }
  }

  const isCenteredArchRoot =
    diagramView === "architecture" &&
    (focusTargetNode.data.node.kind === "system" ||
      Boolean(focusTargetNode.data.isFocusedSubtreeRoot));

  if (isCenteredArchRoot) {
    for (const edge of layoutState.edges) {
      if (
        edge.data?.isSatellite &&
        highlightedNodeIds.has(edge.source)
      ) {
        subtleHighlightedEdgeIds.add(edge.id);
        subtleHighlightedNodeIds.add(edge.target);
      }
    }
  }

  return {
    targetId: focusTargetNode.id,
    highlightedNodeIds,
    highlightedEdgeIds,
    subtleHighlightedNodeIds,
    subtleHighlightedEdgeIds,
  };
}

interface CanvasLayoutState {
  projectId: string | null;
  scopeKey: string | null;
  breadcrumbs: ArchitectureBreadcrumb[];
  activeRingCount: number;
  nodes: CockpitCanvasNode[];
  edges: CockpitFlowEdge[];
}

interface ArchEntranceTracker {
  scopeKey: string;
  parentVisibleAtById: Map<string, number>;
  satelliteEntriesById: Map<
    string,
    {
      schedule: SatelliteEntranceSchedule;
      completedAtMs: number;
    }
  >;
}

interface ArchEntranceCommit {
  scopeKey: string;
  parentVisibleDurationById: Map<string, number>;
  satelliteSchedulesById: Map<string, SatelliteEntranceSchedule>;
}

const nodeTypes = {
  cockpit: CockpitNode,
  systemBoundary: SystemBoundaryNode,
  miniSatellite: MiniSatelliteNode,
};

const edgeTypes = {
  routed: RoutedEdge,
};

function computeParentChildPresence(
  nodes: PreviewNode[],
  edges: PreviewEdge[],
): Set<string> {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const parentsWithChildren = new Set<string>();

  for (const node of nodes) {
    if (
      node.parentId &&
      node.parentId !== node.id &&
      nodeIds.has(node.parentId)
    ) {
      parentsWithChildren.add(node.parentId);
    }
  }

  for (const edge of edges) {
    if (
      edge.kind === "hierarchy" &&
      edge.source !== edge.target &&
      nodeIds.has(edge.source) &&
      nodeIds.has(edge.target)
    ) {
      parentsWithChildren.add(edge.source);
    }
  }

  return parentsWithChildren;
}

function buildFlowEdge(
  edge: PreviewEdge,
  options?: {
    bidirectional?: boolean;
    rolledUpCount?: number;
    entranceKey?: string;
    isSatellite?: boolean;
  },
): CockpitFlowEdge {
  const isHierarchy = edge.kind === "hierarchy";
  const isSatellite = Boolean(options?.isSatellite);
  const isProposed = edge.ghostState === "proposed";
  const isDeleted = edge.ghostState === "deleted";

  let stroke = isHierarchy ? "var(--muted-foreground)" : "var(--primary)";
  let strokeDasharray: string | undefined = isHierarchy ? undefined : "6 6";
  let opacity = isHierarchy ? (isSatellite ? 0.45 : 0.34) : 0.78;

  if (isProposed) {
    stroke = "#10b981";
    strokeDasharray = "6 6";
    opacity = 0.95;
  } else if (isDeleted) {
    stroke = "var(--destructive)";
    strokeDasharray = "4 4";
    opacity = 0.55;
  }

  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: "routed",
    zIndex: 0,
    animated: false,
    selectable: false,
    focusable: false,
    deletable: false,
    interactionWidth: 0,
    style: {
      stroke,
      strokeWidth: isSatellite ? 1.15 : isHierarchy ? 1.25 : 1.6,
      strokeDasharray,
      opacity,
    },
    data: {
      edge,
      ghostState: edge.ghostState,
      route: null,
      ...(isSatellite ? { isSatellite: true } : {}),
      bidirectional: options?.bidirectional ?? false,
      rolledUpCount: options?.rolledUpCount ?? 1,
      highlighted: false,
      dimmed: false,
      ...(options?.entranceKey ? { entranceKey: options.entranceKey } : {}),
    },
  };
}

function assignEntranceDelays(
  nodes: CockpitCanvasNode[],
  direction: LayoutDirection,
): CockpitCanvasNode[] {
  const boundaryPosById = new Map<string, { x: number; y: number }>();
  for (const node of nodes) {
    if (node.type === "systemBoundary") {
      boundaryPosById.set(node.id, node.position);
    }
  }

  const cardNodes = nodes.filter(
    (node): node is CockpitFlowNode => node.type === "cockpit",
  );
  const absPosition = (node: CockpitFlowNode): { x: number; y: number } => {
    const parentOffset = node.parentId
      ? boundaryPosById.get(node.parentId)
      : undefined;
    return {
      x: node.position.x + (parentOffset?.x ?? 0),
      y: node.position.y + (parentOffset?.y ?? 0),
    };
  };

  const bucketSize = direction === "DOWN" ? 80 : 120;
  const primaryCoord = (node: CockpitFlowNode): number => {
    const abs = absPosition(node);
    return direction === "DOWN" ? abs.y : abs.x;
  };
  const secondaryCoord = (node: CockpitFlowNode): number => {
    const abs = absPosition(node);
    return direction === "DOWN" ? abs.x : abs.y;
  };

  const layers = new Map<number, CockpitFlowNode[]>();
  for (const node of cardNodes) {
    const bucket = Math.round(primaryCoord(node) / bucketSize);
    const group = layers.get(bucket);
    if (group) {
      group.push(node);
    } else {
      layers.set(bucket, [node]);
    }
  }

  const sortedBuckets = Array.from(layers.keys()).sort((a, b) => a - b);
  const delayById = new Map<string, number>();

  sortedBuckets.forEach((bucket, layerIdx) => {
    const row = layers.get(bucket) ?? [];
    row.sort((a, b) => secondaryCoord(a) - secondaryCoord(b));
    row.forEach((node, colIdx) => {
      delayById.set(node.id, Math.min(520, layerIdx * 65 + colIdx * 25));
    });
  });

  return nodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      entranceDelayMs:
        node.type === "systemBoundary" ? 0 : (delayById.get(node.id) ?? 0),
    },
  })) as CockpitCanvasNode[];
}

function hasNodeDoubleClickAction(
  node: CockpitCanvasNode,
  diagramView: DiagramViewId,
): boolean {
  if (node.type !== "cockpit") {
    return false;
  }

  if (diagramView === "architecture") {
    if (node.data.isFocusedSubtreeRoot) {
      return true;
    }
    if (node.data.node.kind === "system") {
      return Boolean(
        node.data.node.collapsed &&
          node.data.ghostState !== "proposed" &&
          (node.data.hasChildren || node.data.hiddenDescendantCount > 0),
      );
    }
    return (node.data.internalChildCount ?? 0) > 0;
  }

  return Boolean(
    node.data.node.collapsed && node.data.ghostState !== "proposed",
  );
}

function CockpitCanvasInner() {
  const { theme } = useTheme();
  const { fitView } = useReactFlow();
  const nodesInitialized = useNodesInitialized();
  const storeApi = useStoreApi();

  const activeProject = useCockpitStore((state) => state.activeProject);
  const loading = useCockpitStore((state) => state.loading);
  const selectedNodeId = useCockpitStore((state) => state.selectedNodeId);
  const ghostPreview = useCockpitStore((state) => state.ghostPreview);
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
  const [hoveredNode, setHoveredNode] = useState<{
    scopeKey: string;
    id: string;
  } | null>(null);
  const [focusEnabledScope, setFocusEnabledScope] = useState<string | null>(
    null,
  );

  const layoutGenRef = useRef(0);
  const measuredDimsRef = useRef<
    Map<string, { width: number; height: number }>
  >(new Map());
  const boundaryIdsRef = useRef<Set<string>>(new Set());
  const satelliteIdsRef = useRef<Set<string>>(new Set());
  const dimsRafRef = useRef<number | null>(null);
  const pendingSidePanelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const lastFitSignatureRef = useRef<string | null>(null);
  const lastFitScopeRef = useRef<string | null>(null);
  const archEntranceTrackerRef = useRef<ArchEntranceTracker | null>(null);
  const pendingArchEntranceCommitRef = useRef<ArchEntranceCommit | null>(null);

  const activeProjectId = activeProject?.id ?? null;
  const projectNodes = activeProject?.nodes;
  const projectEdges = activeProject?.edges;
  const projectStaged = activeProject?.stagedChanges;

  useEffect(() => {
    measuredDimsRef.current.clear();
  }, [activeProjectId]);

  const clearPendingSidePanelOpen = useCallback(() => {
    if (pendingSidePanelTimerRef.current !== null) {
      clearTimeout(pendingSidePanelTimerRef.current);
      pendingSidePanelTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (dimsRafRef.current !== null) {
        cancelAnimationFrame(dimsRafRef.current);
        dimsRafRef.current = null;
      }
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

  useEffect(() => {
    const gen = ++layoutGenRef.current;

    if (!activeProjectId || !projectNodes || !projectEdges || !projectStaged) {
      lastFitSignatureRef.current = null;
      lastFitScopeRef.current = null;
      archEntranceTrackerRef.current = null;
      pendingArchEntranceCommitRef.current = null;
      return;
    }

    const entranceKey = `${activeProjectId}:${diagramView}`;

    const preview = buildPreviewGraph(
      projectNodes,
      projectEdges,
      projectStaged,
      ghostPreview,
    );

    const runLayout = async (): Promise<{
      nodes: CockpitCanvasNode[];
      edges: CockpitFlowEdge[];
      fitSignature: string;
      viewScopeKey: string;
      breadcrumbs: ArchitectureBreadcrumb[];
      activeRingCount: number;
      skipLayerDelays?: boolean;
      archEntranceCommit: ArchEntranceCommit | null;
    }> => {
      if (diagramView === "architecture") {
        const projection = projectArchitectureGraph(
          preview,
          architectureFocusNodeId,
        );
        boundaryIdsRef.current = new Set();

        if (architectureFocusNodeId !== null && projection.fallbackTriggered) {
          const nextFocusId =
            projection.isSubtree && projection.focusNode
              ? projection.focusNode.id
              : null;
          queueMicrotask(() => {
            if (gen === layoutGenRef.current) {
              setArchitectureFocusNodeId(nextFocusId);
            }
          });
        }

        const focusId = projection.focusNode?.id ?? "system";
        const archScopeKey = `${activeProjectId}:architecture:${focusId}`;
        const tracker = archEntranceTrackerRef.current;
        const isSameScope = tracker !== null && tracker.scopeKey === archScopeKey;
        const parentRemainingVisibleMsById = new Map<string, number>();
        const preservedSatelliteSchedules = new Map<
          string,
          SatelliteEntranceSchedule
        >();

        if (isSameScope) {
          const nowMs = performance.now();
          for (const [parentId, visibleAtMs] of tracker.parentVisibleAtById) {
            parentRemainingVisibleMsById.set(
              parentId,
              Math.max(0, Math.round(visibleAtMs - nowMs)),
            );
          }
          for (const [satId, entry] of tracker.satelliteEntriesById) {
            preservedSatelliteSchedules.set(
              satId,
              nowMs < entry.completedAtMs + 150
                ? entry.schedule
                : {
                    edgeDelayMs: 0,
                    edgeDurationMs: 180,
                    nodeDelayMs: 0,
                    nodeDurationMs: 180,
                  },
            );
          }
        }
        const parentBreadcrumb =
          projection.breadcrumbs.length >= 2
            ? projection.breadcrumbs[projection.breadcrumbs.length - 2]
            : null;
        const centerResolvedType =
          projection.focusNode && projection.focusNode.kind !== "system"
            ? (projection.resolvedTypesById.get(projection.focusNode.id) ??
                resolveContainerType(projection.focusNode))
            : undefined;

        const rootRfNode: CockpitFlowNode | null = projection.focusNode
          ? (() => {
              const previewNode = projection.focusNode;
              const dims = measuredDimsRef.current.get(previewNode.id);
              const { ghostState, ...graphNode } = previewNode;
              return {
                id: previewNode.id,
                type: "cockpit",
                zIndex: 10,
                position: { x: 0, y: 0 },
                draggable: false,
                deletable: false,
                ...(dims ? { measured: dims } : {}),
                data: {
                  node: graphNode,
                  ...(centerResolvedType
                    ? {
                        resolvedContainerType: centerResolvedType,
                        isExternal: centerResolvedType === "external",
                      }
                    : {}),
                  diagramView: "architecture",
                  isFocusedSubtreeRoot: projection.isSubtree,
                  parentFocusId: parentBreadcrumb?.id ?? null,
                  parentFocusName: parentBreadcrumb?.name,
                  hiddenDescendantCount: projection.rootHiddenCount,
                  hasChildren: projection.rootHasChildren,
                  isRunning: false,
                  ghostState,
                  layoutDirection,
                  entranceKey: archScopeKey,
                },
              };
            })()
          : null;

        const ringRfNodes: CockpitFlowNode[] = projection.containers.map(
          (previewNode) => {
            const dims = measuredDimsRef.current.get(previewNode.id);
            const { ghostState, ...graphNode } = previewNode;
            const resolvedType =
              projection.resolvedTypesById.get(previewNode.id) ??
              resolveContainerType(previewNode);
            return {
              id: previewNode.id,
              type: "cockpit",
              zIndex: 10,
              position: { x: 0, y: 0 },
              draggable: false,
              deletable: false,
              ...(dims ? { measured: dims } : {}),
              data: {
                node: graphNode,
                resolvedContainerType: resolvedType,
                isExternal: resolvedType === "external",
                diagramView: "architecture",
                isFocusedSubtreeRoot: false,
                directChildCount:
                  projection.directChildCountById.get(previewNode.id) ?? 0,
                internalChildCount:
                  projection.internalChildCountById.get(previewNode.id) ?? 0,
                hiddenDescendantCount: 0,
                hasChildren: false,
                isRunning: false,
                ghostState,
                layoutDirection,
                entranceKey: archScopeKey,
              },
            };
          },
        );

        const satellitesByParentId = new Map<string, MiniSatelliteFlowNode[]>();
        const satelliteEdges: CockpitFlowEdge[] = [];
        const nextSatelliteIds = new Set<string>();

        for (const container of projection.containers) {
          const children =
            projection.directChildrenById.get(container.id) ?? [];
          if (children.length === 0) continue;

          const childEdges =
            projection.satelliteEdgesByParentId.get(container.id) ?? [];
          const edgeByChildId = new Map(
            childEdges.map((edge) => [edge.target, edge]),
          );

          const hasOverflow = children.length > MAX_VISIBLE_SATELLITES;
          const shownCount = hasOverflow
            ? MAX_VISIBLE_SATELLITES - 1
            : children.length;
          const shownChildren = children.slice(0, shownCount);
          const overflowChildren = hasOverflow
            ? children.slice(shownCount)
            : [];

          const parentSatNodes: MiniSatelliteFlowNode[] = [];

          for (const child of shownChildren) {
            const satId = `sat:${container.id}:${child.id}`;
            nextSatelliteIds.add(satId);
            const resolvedType =
              projection.resolvedTypesById.get(child.id) ??
              resolveContainerType(child);
            parentSatNodes.push({
              id: satId,
              type: "miniSatellite",
              zIndex: 8,
              position: { x: 0, y: 0 },
              width: MINI_SATELLITE_SIZE,
              height: MINI_SATELLITE_SIZE,
              selectable: false,
              draggable: false,
              connectable: false,
              deletable: false,
              focusable: false,
              data: {
                parentId: container.id,
                label:
                  child.ghostState === "proposed"
                    ? `${child.name} (Proposed)`
                    : child.ghostState === "modified"
                      ? `${child.name} (Modified)`
                      : child.ghostState === "deleted"
                        ? `${child.name} (Removed?)`
                        : child.name,
                resolvedContainerType: resolvedType,
                ghostState: child.ghostState,
                entranceKey: archScopeKey,
              },
            });

            const rawEdge = edgeByChildId.get(child.id);
            satelliteEdges.push(
              buildFlowEdge(
                {
                  id: `sat-edge:${container.id}:${child.id}`,
                  source: container.id,
                  target: satId,
                  label: "",
                  kind: "hierarchy",
                  ghostState: rawEdge?.ghostState ?? child.ghostState,
                },
                { entranceKey: archScopeKey, isSatellite: true },
              ),
            );
          }

          if (hasOverflow) {
            const satId = `sat:${container.id}:overflow`;
            nextSatelliteIds.add(satId);
            const anyProposed = overflowChildren.some(
              (child) => child.ghostState === "proposed",
            );
            const overflowGhostState = anyProposed ? "proposed" : null;
            parentSatNodes.push({
              id: satId,
              type: "miniSatellite",
              zIndex: 8,
              position: { x: 0, y: 0 },
              width: MINI_SATELLITE_SIZE,
              height: MINI_SATELLITE_SIZE,
              selectable: false,
              draggable: false,
              connectable: false,
              deletable: false,
              focusable: false,
              data: {
                parentId: container.id,
                label: `+${overflowChildren.length} more component${overflowChildren.length === 1 ? "" : "s"}`,
                resolvedContainerType: "service",
                ghostState: overflowGhostState,
                overflowCount: overflowChildren.length,
                entranceKey: archScopeKey,
              },
            });

            satelliteEdges.push(
              buildFlowEdge(
                {
                  id: `sat-edge:${container.id}:overflow`,
                  source: container.id,
                  target: satId,
                  label: "",
                  kind: "hierarchy",
                  ghostState: overflowGhostState,
                },
                { entranceKey: archScopeKey, isSatellite: true },
              ),
            );
          }

          satellitesByParentId.set(container.id, parentSatNodes);
        }
        satelliteIdsRef.current = nextSatelliteIds;

        const radialEdges = projection.edges.map((edge) =>
          buildFlowEdge(edge, { entranceKey: archScopeKey }),
        );
        const visibleNodeKey = [
          ...(projection.focusNode
            ? [
                `${projection.focusNode.id}:${!projection.isSubtree && projection.focusNode.collapsed ? "c" : "e"}`,
              ]
            : []),
          ...projection.containers.map((node) => node.id),
          ...Array.from(nextSatelliteIds),
        ]
          .sort()
          .join(",");
        const visibleEdgeKey = projection.edges
          .map((edge) => `${edge.source}->${edge.target}`)
          .sort()
          .join(",");
        const fitSignature = `${activeProjectId}:architecture-radial:${focusId}:${ghostPreview ? "ghost" : "committed"}:${dimsVersion}:${visibleNodeKey}|${visibleEdgeKey}`;

        const laid = computeRadialLayout(
          rootRfNode,
          ringRfNodes,
          [...radialEdges, ...satelliteEdges],
          {
            satellitesByParentId,
            ...(isSameScope
              ? {
                  parentRemainingVisibleMsById,
                  preservedSatelliteSchedules,
                }
              : {}),
          },
        );
        return {
          nodes: laid.nodes,
          edges: laid.edges,
          fitSignature,
          viewScopeKey: archScopeKey,
          breadcrumbs: projection.breadcrumbs,
          activeRingCount: projection.containers.length,
          skipLayerDelays: true,
          archEntranceCommit: {
            scopeKey: archScopeKey,
            parentVisibleDurationById: laid.parentVisibleDurationById,
            satelliteSchedulesById: laid.satelliteSchedulesById,
          },
        };
      }

      boundaryIdsRef.current = new Set();
      satelliteIdsRef.current = new Set();
      const parentsWithChildren = computeParentChildPresence(
        preview.nodes,
        preview.edges,
      );
      const filtered = filterCollapsedSubtrees(preview.nodes, preview.edges);

      const initialNodes: CockpitFlowNode[] = filtered.nodes.map(
        (previewNode) => {
          const dims = measuredDimsRef.current.get(previewNode.id);
          const { ghostState, ...graphNode } = previewNode;
          const resolvedType =
            previewNode.kind === "system"
              ? undefined
              : resolveContainerType(previewNode);
          return {
            id: previewNode.id,
            type: "cockpit",
            zIndex: 10,
            position: { x: 0, y: 0 },
            draggable: false,
            deletable: false,
            ...(dims ? { measured: dims } : {}),
            data: {
              node: graphNode,
              ...(resolvedType
                ? {
                    resolvedContainerType: resolvedType,
                    isExternal: resolvedType === "external",
                  }
                : {}),
              diagramView: "graph",
              hiddenDescendantCount:
                filtered.hiddenDescendantCounts.get(previewNode.id) ?? 0,
              hasChildren: parentsWithChildren.has(previewNode.id),
              isRunning: false,
              ghostState,
              layoutDirection,
              entranceKey,
            },
          };
        },
      );

      const filteredByKind = filtered.edges.filter((edge) =>
        edgeFilter === "all" ? true : edge.kind === edgeFilter,
      );
      const nextEdges = filteredByKind.map((edge) =>
        buildFlowEdge(edge, { entranceKey }),
      );
      const visibleNodeKey = filtered.nodes
        .map((node) => node.id)
        .sort()
        .join(",");
      const visibleEdgeKey = filteredByKind
        .map((edge) => `${edge.source}->${edge.target}:${edge.kind}`)
        .sort()
        .join(",");
      const fitSignature = `${activeProjectId}:graph:${layoutDirection}:${edgeFilter}:${ghostPreview ? "ghost" : "committed"}:${dimsVersion}:${visibleNodeKey}|${visibleEdgeKey}`;

      const laid = await computeElkLayout(initialNodes, nextEdges, {
        direction: layoutDirection,
      });
      return {
        nodes: laid.nodes,
        edges: laid.edges,
        fitSignature,
        viewScopeKey: `${activeProjectId}:graph`,
        breadcrumbs: [],
        activeRingCount: 0,
        archEntranceCommit: null,
      };
    };

    void runLayout().then(
      ({
        nodes: positioned,
        edges: layoutedEdges,
        fitSignature,
        viewScopeKey,
        breadcrumbs,
        activeRingCount,
        skipLayerDelays,
        archEntranceCommit,
      }) => {
        if (gen !== layoutGenRef.current) return;

        if (archEntranceCommit) {
          pendingArchEntranceCommitRef.current = archEntranceCommit;
          if (
            archEntranceTrackerRef.current?.scopeKey ===
            archEntranceCommit.scopeKey
          ) {
            const commitNowMs = performance.now();
            const prev = archEntranceTrackerRef.current;

            const nextParentVisibleAtById = new Map<string, number>();
            for (const [
              parentId,
              durationMs,
            ] of archEntranceCommit.parentVisibleDurationById) {
              const existingVisibleAt = prev.parentVisibleAtById.get(parentId);
              nextParentVisibleAtById.set(
                parentId,
                existingVisibleAt !== undefined
                  ? existingVisibleAt
                  : commitNowMs + durationMs,
              );
            }

            const nextSatelliteEntriesById = new Map<
              string,
              {
                schedule: SatelliteEntranceSchedule;
                completedAtMs: number;
              }
            >();
            for (const [
              satId,
              schedule,
            ] of archEntranceCommit.satelliteSchedulesById) {
              const existingEntry = prev.satelliteEntriesById.get(satId);
              nextSatelliteEntriesById.set(
                satId,
                existingEntry ?? {
                  schedule,
                  completedAtMs:
                    commitNowMs + schedule.nodeDelayMs + schedule.nodeDurationMs,
                },
              );
            }

            archEntranceTrackerRef.current = {
              scopeKey: archEntranceCommit.scopeKey,
              parentVisibleAtById: nextParentVisibleAtById,
              satelliteEntriesById: nextSatelliteEntriesById,
            };
          } else {
            archEntranceTrackerRef.current = null;
          }
        } else {
          pendingArchEntranceCommitRef.current = null;
          archEntranceTrackerRef.current = null;
          setReadyScopeKey(null);
        }

        const shouldFitView = lastFitSignatureRef.current !== fitSignature;
        const staggeredNodes = skipLayerDelays
          ? positioned
          : assignEntranceDelays(positioned, layoutDirection);

        let finalEdges = layoutedEdges;
        if (!skipLayerDelays) {
          const nodeDelayById = new Map<string, number>();
          for (const node of staggeredNodes) {
            if (node.type === "cockpit") {
              nodeDelayById.set(node.id, node.data.entranceDelayMs ?? 0);
            }
          }
          finalEdges = layoutedEdges.map((edge) => {
            if (!edge.data || edge.data.edge.kind !== "hierarchy") return edge;
            const targetDelay = nodeDelayById.get(edge.target) ?? 0;
            return {
              ...edge,
              data: {
                ...edge.data,
                entranceDelayMs: Math.max(0, targetDelay - 100),
              },
            };
          });
        }

        setLayoutState({
          projectId: activeProjectId,
          scopeKey: viewScopeKey,
          breadcrumbs,
          activeRingCount,
          nodes: staggeredNodes,
          edges: finalEdges,
        });

        if (shouldFitView) {
          const isFreshScope = lastFitScopeRef.current !== viewScopeKey;
          lastFitSignatureRef.current = fitSignature;
          lastFitScopeRef.current = viewScopeKey;
          if (!(diagramView === "architecture" && isFreshScope)) {
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                if (gen === layoutGenRef.current) {
                  void fitView({ duration: isFreshScope ? 0 : 250 });
                }
              });
            });
          }
        }
      },
    );
  }, [
    activeProjectId,
    projectNodes,
    projectEdges,
    projectStaged,
    ghostPreview,
    diagramView,
    architectureFocusNodeId,
    layoutDirection,
    edgeFilter,
    dimsVersion,
    fitView,
    setArchitectureFocusNodeId,
  ]);

  const canvasScopeKey = activeProjectId
    ? `${activeProjectId}:${diagramView}:${
        diagramView === "architecture"
          ? (architectureFocusNodeId ?? "system")
          : "all"
      }`
    : "";

  const canvasScopeKeyRef = useRef(canvasScopeKey);
  useEffect(() => {
    canvasScopeKeyRef.current = canvasScopeKey;
  }, [canvasScopeKey]);

  useEffect(() => {
    if (
      diagramView !== "architecture" ||
      !activeProjectId ||
      !canvasScopeKey ||
      !nodesInitialized ||
      layoutState.projectId !== activeProjectId ||
      layoutState.scopeKey !== canvasScopeKey ||
      layoutState.nodes.length === 0 ||
      readyScopeKey === canvasScopeKey
    ) {
      return;
    }

    const rafId = requestAnimationFrame(() => {
      const rfState = storeApi.getState();
      if (!rfState.nodesInitialized) return;
      const allMeasured = layoutState.nodes.every((node) => {
        const internal = rfState.nodeLookup.get(node.id);
        return (
          internal !== undefined &&
          (internal.measured?.width ?? 0) > 0 &&
          (internal.measured?.height ?? 0) > 0
        );
      });
      if (!allMeasured) return;

      const commit = pendingArchEntranceCommitRef.current;
      if (commit && commit.scopeKey === canvasScopeKey) {
        const readyNowMs = performance.now();
        const nextParentVisibleAtById = new Map<string, number>();
        for (const [parentId, durationMs] of commit.parentVisibleDurationById) {
          nextParentVisibleAtById.set(parentId, readyNowMs + durationMs);
        }
        const nextSatelliteEntriesById = new Map<
          string,
          {
            schedule: SatelliteEntranceSchedule;
            completedAtMs: number;
          }
        >();
        for (const [satId, schedule] of commit.satelliteSchedulesById) {
          nextSatelliteEntriesById.set(satId, {
            schedule,
            completedAtMs:
              readyNowMs + schedule.nodeDelayMs + schedule.nodeDurationMs,
          });
        }
        archEntranceTrackerRef.current = {
          scopeKey: commit.scopeKey,
          parentVisibleAtById: nextParentVisibleAtById,
          satelliteEntriesById: nextSatelliteEntriesById,
        };
      }

      void fitView({ duration: 0 });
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
    storeApi,
    fitView,
  ]);

  const isArchEntranceReady =
    diagramView !== "architecture" ||
    (canvasScopeKey !== "" &&
      readyScopeKey === canvasScopeKey &&
      layoutState.scopeKey === canvasScopeKey);

  const hoveredNodeId =
    hoveredNode?.scopeKey === canvasScopeKey ? hoveredNode.id : null;

  const focusState = useMemo(() => {
    if (layoutState.projectId !== activeProjectId) {
      return {
        selection: createEmptyFocusNeighborhood(),
        hover: createEmptyFocusNeighborhood(),
      };
    }

    const selectedFocusNodeId =
      focusEnabledScope === canvasScopeKey && layoutState.nodes.length > 1
        ? selectedNodeId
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
    focusEnabledScope,
    canvasScopeKey,
  ]);

  const displayNodes = useMemo((): CockpitCanvasNode[] => {
    if (layoutState.projectId !== activeProjectId) {
      return [];
    }
    return layoutState.nodes.map((node) => {
      const isSelected = selectedNodeId === node.id;
      const isRunning = Boolean(runningNodeIds[node.id]);

      if (node.type === "systemBoundary") {
        if (node.selected === isSelected && node.data.isRunning === isRunning) {
          return node;
        }
        return {
          ...node,
          selected: isSelected,
          data: {
            ...node.data,
            isRunning,
          },
        };
      }

      if (node.type === "miniSatellite") {
        const highlighted = focusState.hover.highlightedNodeIds.has(node.id);
        const subtleHighlighted = focusState.hover.subtleHighlightedNodeIds.has(
          node.id,
        );
        const selectionHighlighted =
          focusState.selection.highlightedNodeIds.has(node.id);
        const subtleSelectionHighlighted =
          focusState.selection.subtleHighlightedNodeIds.has(node.id);
        const dimmed = false;
        if (
          Boolean(node.data.highlighted) === highlighted &&
          Boolean(node.data.subtleHighlighted) === subtleHighlighted &&
          Boolean(node.data.selectionHighlighted) === selectionHighlighted &&
          Boolean(node.data.subtleSelectionHighlighted) ===
            subtleSelectionHighlighted &&
          Boolean(node.data.dimmed) === dimmed &&
          node.data.entranceReady === isArchEntranceReady
        ) {
          return node;
        }
        return {
          ...node,
          data: {
            ...node.data,
            entranceReady: isArchEntranceReady,
            highlighted,
            subtleHighlighted,
            selectionHighlighted,
            subtleSelectionHighlighted,
            dimmed,
          },
        };
      }

      const highlighted = focusState.hover.highlightedNodeIds.has(node.id);
      const isFocusTarget = focusState.hover.targetId === node.id;
      const selectionHighlighted = focusState.selection.highlightedNodeIds.has(
        node.id,
      );
      const dimmed = false;
      if (
        node.selected === isSelected &&
        node.data.isRunning === isRunning &&
        Boolean(node.data.highlighted) === highlighted &&
        Boolean(node.data.isFocusTarget) === isFocusTarget &&
        Boolean(node.data.selectionHighlighted) === selectionHighlighted &&
        Boolean(node.data.dimmed) === dimmed &&
        node.data.entranceReady === isArchEntranceReady
      ) {
        return node;
      }
      return {
        ...node,
        selected: isSelected,
        data: {
          ...node.data,
          entranceReady: isArchEntranceReady,
          isRunning,
          highlighted,
          isFocusTarget,
          selectionHighlighted,
          dimmed,
        },
      };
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
    return layoutState.edges.map((edge) => {
      const highlighted = focusState.hover.highlightedEdgeIds.has(edge.id);
      const subtleHighlighted = focusState.hover.subtleHighlightedEdgeIds.has(
        edge.id,
      );
      const selectionHighlighted = focusState.selection.highlightedEdgeIds.has(
        edge.id,
      );
      const subtleSelectionHighlighted =
        focusState.selection.subtleHighlightedEdgeIds.has(edge.id);
      const dimmed = false;
      const nextZIndex = selectionHighlighted
        ? 6
        : highlighted
          ? 5
          : subtleSelectionHighlighted || subtleHighlighted
            ? 4
            : 0;

      if (
        edge.data &&
        Boolean(edge.data.highlighted) === highlighted &&
        Boolean(edge.data.subtleHighlighted) === subtleHighlighted &&
        Boolean(edge.data.selectionHighlighted) === selectionHighlighted &&
        Boolean(edge.data.subtleSelectionHighlighted) ===
          subtleSelectionHighlighted &&
        Boolean(edge.data.dimmed) === dimmed &&
        edge.data.entranceReady === isArchEntranceReady &&
        (edge.zIndex ?? 0) === nextZIndex
      ) {
        return edge;
      }

      return {
        ...edge,
        zIndex: nextZIndex,
        data: edge.data
          ? {
              ...edge.data,
              entranceReady: isArchEntranceReady,
              highlighted,
              subtleHighlighted,
              selectionHighlighted,
              subtleSelectionHighlighted,
              dimmed,
            }
          : edge.data,
      };
    });
  }, [layoutState, activeProjectId, focusState, isArchEntranceReady]);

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
          const prevDims = measuredDimsRef.current.get(change.id);
          const nextWidth = change.dimensions.width;
          const nextHeight = change.dimensions.height;
          if (!prevDims) {
            measuredDimsRef.current.set(change.id, {
              width: nextWidth,
              height: nextHeight,
            });
          }
          const baselineWidth = prevDims?.width ?? DEFAULT_NODE_WIDTH;
          const baselineHeight = prevDims?.height ?? DEFAULT_NODE_HEIGHT;
          if (
            Math.abs(baselineWidth - nextWidth) > 12 ||
            Math.abs(baselineHeight - nextHeight) > 12
          ) {
            measuredDimsRef.current.set(change.id, {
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

  const handleNodeClick = useCallback(
    (_event: unknown, node: CockpitCanvasNode) => {
      if (node.type === "miniSatellite") return;
      if (node.type === "cockpit" && node.data.ghostState === "proposed") {
        setActiveTab("review");
        scheduleSidePanelOpen(node);
        return;
      }
      if (node.type === "systemBoundary") {
        setFocusEnabledScope(null);
      } else {
        setFocusEnabledScope(canvasScopeKey);
      }
      setSelectedNodeId(node.id);
      setActiveTab("inspector");
      scheduleSidePanelOpen(node);
    },
    [canvasScopeKey, scheduleSidePanelOpen, setActiveTab, setSelectedNodeId],
  );

  const handleSelectionChange = useCallback(
    ({ nodes }: OnSelectionChangeParams) => {
      if (nodes.length === 1) {
        const picked = nodes[0] as CockpitCanvasNode | undefined;
        if (!picked || picked.type === "miniSatellite") return;
        if (
          picked.type === "cockpit" &&
          picked.data?.ghostState === "proposed"
        ) {
          setActiveTab("review");
          scheduleSidePanelOpen(picked);
          return;
        }
        if (picked.id !== useCockpitStore.getState().selectedNodeId) {
          if (picked.type === "systemBoundary") {
            setFocusEnabledScope(null);
          } else {
            setFocusEnabledScope(canvasScopeKeyRef.current);
          }
          setSelectedNodeId(picked.id);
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
          if (node.data.node.kind === "system") {
            if (
              node.data.node.collapsed &&
              node.data.ghostState !== "proposed" &&
              (node.data.hasChildren || node.data.hiddenDescendantCount > 0)
            ) {
              void toggleCollapseNode(node.id);
            }
            return;
          }
          if ((node.data.internalChildCount ?? 0) > 0) {
            setHoveredNode(null);
            setArchitectureFocusNodeId(node.id);
            if (node.data.ghostState !== "proposed") {
              setSelectedNodeId(node.id);
            }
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
    setFocusEnabledScope(null);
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

  const showSubtreeBreadcrumbs =
    diagramView === "architecture" &&
    layoutState.projectId === activeProjectId &&
    layoutState.breadcrumbs.length > 1;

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

    const parentBreadcrumb =
      layoutState.breadcrumbs[layoutState.breadcrumbs.length - 2];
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
  }, [
    showSubtreeBreadcrumbs,
    layoutState.breadcrumbs,
    handleNavigateBreadcrumb,
  ]);

  const handleNodeMouseLeave: NodeMouseHandler<CockpitCanvasNode> =
    useCallback(() => {
      setHoveredNode(null);
    }, []);

  if (!activeProject) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-background p-8 text-center">
        <div className="flex max-w-sm flex-col items-center gap-4 rounded-xl border border-border bg-card p-6 shadow-xs">
          <span className="flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            {loading ? (
              <Loader2 className="size-5 animate-spin text-primary" />
            ) : (
              <Layers className="size-5" />
            )}
          </span>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-foreground">
              {loading ? "Loading project..." : "No architecture project open"}
            </h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {loading
                ? "Fetching nodes, edges, and staging queue."
                : "Create a new project or pick an existing one from the top toolbar to start mapping your system."}
            </p>
          </div>
          {!loading && (
            <Button
              type="button"
              size="sm"
              className="gap-1.5"
              onClick={() => void createProject({ name: "Untitled System" })}
            >
              <Plus className="size-3.5" />
              <span>Create New Project</span>
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full bg-background">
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
        zoomOnDoubleClick={false}
        nodesDraggable={false}
        nodesConnectable={false}
        edgesFocusable={false}
        edgesReconnectable={false}
        deleteKeyCode={null}
        fitView
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1}
          color="var(--border)"
        />
        <Controls
          showInteractive={false}
          className="!border-border !bg-card !shadow-sm"
        />
        {showSubtreeBreadcrumbs && (
          <Panel position="top-left">
            <nav
              aria-label="Subtree navigation"
              className="flex max-w-[calc(100vw-28rem)] items-center gap-1 rounded-lg border border-border bg-card/90 px-2 py-1 text-xs shadow-sm backdrop-blur"
            >
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() =>
                  handleNavigateBreadcrumb(
                    layoutState.breadcrumbs[layoutState.breadcrumbs.length - 2]
                      ?.id ?? "system",
                  )
                }
                aria-label={`Back to ${
                  layoutState.breadcrumbs[layoutState.breadcrumbs.length - 2]
                    ?.name ?? "System"
                }`}
                title={`Back to ${
                  layoutState.breadcrumbs[layoutState.breadcrumbs.length - 2]
                    ?.name ?? "System"
                } (Esc)`}
                className="shrink-0 text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="size-3.5" aria-hidden="true" />
              </Button>
              <span
                className="mx-0.5 h-3.5 w-px shrink-0 bg-border"
                aria-hidden="true"
              />
              <ol className="flex min-w-0 items-center gap-1">
                {layoutState.breadcrumbs.map((crumb, index) => {
                  const isCurrent =
                    index === layoutState.breadcrumbs.length - 1;
                  return (
                    <Fragment key={crumb.id}>
                      {index > 0 && (
                        <ChevronRight
                          className="size-3 shrink-0 text-muted-foreground/60"
                          aria-hidden="true"
                        />
                      )}
                      <li className="flex min-w-0 items-center">
                        {isCurrent ? (
                          <span
                            className="flex items-center gap-1.5 font-semibold text-foreground"
                            aria-current="location"
                          >
                            <span className="max-w-[180px] truncate">
                              {crumb.name}
                            </span>
                            <Badge
                              variant="secondary"
                              className="h-4 shrink-0 px-1.5 text-[10px] font-medium"
                            >
                              {layoutState.activeRingCount}
                            </Badge>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleNavigateBreadcrumb(crumb.id)}
                            className="max-w-[160px] cursor-pointer truncate rounded px-1 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            title={crumb.name}
                          >
                            {crumb.name}
                          </button>
                        )}
                      </li>
                    </Fragment>
                  );
                })}
              </ol>
            </nav>
          </Panel>
        )}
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
