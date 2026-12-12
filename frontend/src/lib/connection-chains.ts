/** Pure graph index and cycle-safe chain traversal helpers for the Nodes inspector. */

import type { GraphEdge } from "@/types/cockpit";
import type { PreviewEdge, PreviewNode } from "@/types/layout";

/** Direction of a node connection relative to the inspected node. */
export type ConnectionDirection = "outgoing" | "incoming";

/** Edge category used to partition connection subgroups. */
export type ConnectionEdgeKind = "hierarchy" | "relation";

/** Directional arrow icon variant for a single connection hop. */
export type ConnectionArrow = "right" | "left" | "both";

/** Bulk expand/collapse command broadcast from the Connections section header. */
export interface ConnectionBulkExpandCommand {
  open: boolean;
  seq: number;
}

/** Precomputed adjacency index and root-distance table for a preview graph. */
export interface ConnectionGraphIndex {
  nodesById: Map<string, PreviewNode>;
  outgoingByKind: Record<ConnectionEdgeKind, Map<string, GraphEdge[]>>;
  incomingByKind: Record<ConnectionEdgeKind, Map<string, GraphEdge[]>>;
  pairKeys: Set<string>;
  distToRootByKind: Record<ConnectionEdgeKind, Map<string, number>>;
}

/** Lazy next-hop entry for an expandable Outgoing connection subtree. */
export interface OutgoingChildEntry {
  edge: GraphEdge;
  targetId: string;
  targetName: string;
  arrow: ConnectionArrow;
  isCycle: boolean;
  hasFurtherHops: boolean;
}

/** Single node step along a chronological Incoming lineage chain. */
export interface IncomingChainStep {
  nodeId: string;
  nodeName: string;
  isCurrent: boolean;
  incomingEdge: GraphEdge | null;
  arrow: ConnectionArrow | null;
  extraUpstreamEdges: GraphEdge[];
  cycleEdges: GraphEdge[];
}

/** Primary oldest-ancestor-to-target Incoming chain and its visited node IDs. */
export interface IncomingChainResult {
  steps: IncomingChainStep[];
  visitedNodeIds: Set<string>;
}

/** Build a lookup key for directed edge existence checks. */
function makePairKey(
  kind: ConnectionEdgeKind,
  sourceId: string,
  targetId: string,
): string {
  return `${kind}|${sourceId}|${targetId}`;
}

/** Append an edge into a node-keyed adjacency bucket map. */
function pushEdgeBucket(
  bucketMap: Map<string, GraphEdge[]>,
  key: string,
  edge: GraphEdge,
): void {
  const existing = bucketMap.get(key);
  if (existing) {
    existing.push(edge);
  } else {
    bucketMap.set(key, [edge]);
  }
}

/** Compute shortest forward BFS distances from zero-in-degree root nodes. */
function computeDistToRoot(
  activeNodeIds: string[],
  outgoingMap: Map<string, GraphEdge[]>,
  incomingMap: Map<string, GraphEdge[]>,
): Map<string, number> {
  const dist = new Map<string, number>();
  const queue: string[] = [];

  for (const nodeId of activeNodeIds) {
    if ((incomingMap.get(nodeId)?.length ?? 0) === 0) {
      dist.set(nodeId, 0);
      queue.push(nodeId);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const currentId = queue[head++];
    const currentDist = dist.get(currentId) ?? 0;
    const outgoing = outgoingMap.get(currentId) ?? [];
    for (const edge of outgoing) {
      if (!dist.has(edge.target)) {
        dist.set(edge.target, currentDist + 1);
        queue.push(edge.target);
      }
    }
  }

  return dist;
}

/** Build a reusable graph index with virtual hierarchy fallback and root distances. */
export function buildConnectionGraphIndex(
  nodes: PreviewNode[],
  edges: PreviewEdge[],
): ConnectionGraphIndex {
  const nodesById = new Map<string, PreviewNode>();
  const activeNodeIds: string[] = [];
  for (const node of nodes) {
    nodesById.set(node.id, node);
    if (node.ghostState !== "deleted") {
      activeNodeIds.push(node.id);
    }
  }

  const outgoingByKind: Record<ConnectionEdgeKind, Map<string, GraphEdge[]>> = {
    hierarchy: new Map(),
    relation: new Map(),
  };
  const incomingByKind: Record<ConnectionEdgeKind, Map<string, GraphEdge[]>> = {
    hierarchy: new Map(),
    relation: new Map(),
  };
  const pairKeys = new Set<string>();

  const indexEdge = (edge: GraphEdge): void => {
    const kind: ConnectionEdgeKind =
      edge.kind === "hierarchy" ? "hierarchy" : "relation";
    pairKeys.add(makePairKey(kind, edge.source, edge.target));
    pushEdgeBucket(outgoingByKind[kind], edge.source, edge);
    pushEdgeBucket(incomingByKind[kind], edge.target, edge);
  };

  for (const edge of edges) {
    if (edge.ghostState === "deleted") continue;
    if (edge.source === edge.target) continue;
    const sourceNode = nodesById.get(edge.source);
    const targetNode = nodesById.get(edge.target);
    if (!sourceNode || !targetNode) continue;
    if (sourceNode.ghostState === "deleted" || targetNode.ghostState === "deleted") {
      continue;
    }
    indexEdge(edge);
  }

  for (const node of nodes) {
    if (node.ghostState === "deleted" || !node.parentId) continue;
    if (node.parentId === node.id) continue;
    const parentNode = nodesById.get(node.parentId);
    if (!parentNode || parentNode.ghostState === "deleted") continue;
    const key = makePairKey("hierarchy", node.parentId, node.id);
    if (!pairKeys.has(key)) {
      indexEdge({
        id: `virtual-hier-${node.parentId}-${node.id}`,
        source: node.parentId,
        target: node.id,
        label: "",
        kind: "hierarchy",
      });
    }
  }

  const resolveName = (nodeId: string): string =>
    nodesById.get(nodeId)?.name ?? nodeId;

  const sortOutgoingBucket = (bucket: GraphEdge[]): void => {
    bucket.sort((left, right) => {
      const nameDiff = resolveName(left.target).localeCompare(
        resolveName(right.target),
      );
      if (nameDiff !== 0) return nameDiff;
      const labelDiff = left.label.localeCompare(right.label);
      if (labelDiff !== 0) return labelDiff;
      return left.id.localeCompare(right.id);
    });
  };

  const sortIncomingBucket = (bucket: GraphEdge[]): void => {
    bucket.sort((left, right) => {
      const nameDiff = resolveName(left.source).localeCompare(
        resolveName(right.source),
      );
      if (nameDiff !== 0) return nameDiff;
      const labelDiff = left.label.localeCompare(right.label);
      if (labelDiff !== 0) return labelDiff;
      return left.id.localeCompare(right.id);
    });
  };

  for (const kind of ["hierarchy", "relation"] as const) {
    for (const bucket of outgoingByKind[kind].values()) {
      sortOutgoingBucket(bucket);
    }
    for (const bucket of incomingByKind[kind].values()) {
      sortIncomingBucket(bucket);
    }
  }

  const distToRootByKind: Record<ConnectionEdgeKind, Map<string, number>> = {
    hierarchy: computeDistToRoot(
      activeNodeIds,
      outgoingByKind.hierarchy,
      incomingByKind.hierarchy,
    ),
    relation: computeDistToRoot(
      activeNodeIds,
      outgoingByKind.relation,
      incomingByKind.relation,
    ),
  };

  return {
    nodesById,
    outgoingByKind,
    incomingByKind,
    pairKeys,
    distToRootByKind,
  };
}

/** Resolve whether a hop is unidirectional (left/right) or bidirectional (both). */
export function resolveConnectionArrow(
  index: ConnectionGraphIndex,
  kind: ConnectionEdgeKind,
  sourceId: string,
  targetId: string,
  direction: ConnectionDirection,
): ConnectionArrow {
  if (index.pairKeys.has(makePairKey(kind, targetId, sourceId))) {
    return "both";
  }
  return direction === "outgoing" ? "right" : "left";
}

/** Return sorted next outgoing hops for lazy tree expansion, stopping on cycles. */
export function getOutgoingChildEntries(
  index: ConnectionGraphIndex,
  kind: ConnectionEdgeKind,
  nodeId: string,
  visited: ReadonlySet<string>,
  immediateParentId: string | null,
): OutgoingChildEntry[] {
  const edges = index.outgoingByKind[kind].get(nodeId) ?? [];
  const entries: OutgoingChildEntry[] = [];

  for (const edge of edges) {
    if (immediateParentId !== null && edge.target === immediateParentId) {
      continue;
    }
    const targetName = index.nodesById.get(edge.target)?.name ?? edge.target;
    const arrow = resolveConnectionArrow(
      index,
      kind,
      nodeId,
      edge.target,
      "outgoing",
    );
    if (visited.has(edge.target)) {
      entries.push({
        edge,
        targetId: edge.target,
        targetName,
        arrow,
        isCycle: true,
        hasFurtherHops: false,
      });
      continue;
    }
    const hasFurtherHops = (
      index.outgoingByKind[kind].get(edge.target) ?? []
    ).some((nextEdge) => nextEdge.target !== nodeId);
    entries.push({
      edge,
      targetId: edge.target,
      targetName,
      arrow,
      isCycle: false,
      hasFurtherHops,
    });
  }

  return entries;
}

/** Build a chronological oldest-ancestor-to-target Incoming chain with fan-in branches. */
export function buildPrimaryIncomingChain(
  index: ConnectionGraphIndex,
  kind: ConnectionEdgeKind,
  targetNodeId: string,
  directEdge: GraphEdge,
  outerVisited?: ReadonlySet<string>,
  markTargetAsCurrent = true,
): IncomingChainResult {
  const visited = new Set<string>(outerVisited ?? []);
  visited.add(targetNodeId);
  visited.add(directEdge.source);

  const distMap = index.distToRootByKind[kind];
  const resolveName = (nodeId: string): string =>
    index.nodesById.get(nodeId)?.name ?? nodeId;

  interface ReverseWalkStep {
    nodeId: string;
    incomingEdge: GraphEdge | null;
    extraUpstreamEdges: GraphEdge[];
    cycleEdges: GraphEdge[];
  }

  const reverseSteps: ReverseWalkStep[] = [
    {
      nodeId: targetNodeId,
      incomingEdge: directEdge,
      extraUpstreamEdges: [],
      cycleEdges: [],
    },
  ];

  let currId = directEdge.source;
  let childId = targetNodeId;

  while (true) {
    const candidates = (index.incomingByKind[kind].get(currId) ?? []).filter(
      (edge) => edge.source !== childId,
    );
    const cycleEdges: GraphEdge[] = [];
    const unvisitedCandidates: GraphEdge[] = [];

    for (const edge of candidates) {
      if (visited.has(edge.source)) {
        cycleEdges.push(edge);
      } else {
        unvisitedCandidates.push(edge);
      }
    }

    if (unvisitedCandidates.length === 0) {
      reverseSteps.push({
        nodeId: currId,
        incomingEdge: null,
        extraUpstreamEdges: [],
        cycleEdges,
      });
      break;
    }

    unvisitedCandidates.sort((left, right) => {
      const leftHasDist = distMap.has(left.source) ? 0 : 1;
      const rightHasDist = distMap.has(right.source) ? 0 : 1;
      if (leftHasDist !== rightHasDist) {
        return leftHasDist - rightHasDist;
      }
      const leftDist = distMap.get(left.source) ?? Number.POSITIVE_INFINITY;
      const rightDist = distMap.get(right.source) ?? Number.POSITIVE_INFINITY;
      if (leftDist !== rightDist) {
        return leftDist - rightDist;
      }
      const nameDiff = resolveName(left.source).localeCompare(
        resolveName(right.source),
      );
      if (nameDiff !== 0) return nameDiff;
      const labelDiff = left.label.localeCompare(right.label);
      if (labelDiff !== 0) return labelDiff;
      return left.id.localeCompare(right.id);
    });

    const primary = unvisitedCandidates[0];
    reverseSteps.push({
      nodeId: currId,
      incomingEdge: primary,
      extraUpstreamEdges: unvisitedCandidates.slice(1),
      cycleEdges,
    });

    visited.add(primary.source);
    childId = currId;
    currId = primary.source;
  }

  reverseSteps.reverse();

  const steps: IncomingChainStep[] = reverseSteps.map((step, idx) => ({
    nodeId: step.nodeId,
    nodeName: resolveName(step.nodeId),
    isCurrent: markTargetAsCurrent && idx === reverseSteps.length - 1,
    incomingEdge: step.incomingEdge,
    arrow: step.incomingEdge
      ? resolveConnectionArrow(
          index,
          kind,
          step.incomingEdge.source,
          step.incomingEdge.target,
          "outgoing",
        )
      : null,
    extraUpstreamEdges: step.extraUpstreamEdges,
    cycleEdges: step.cycleEdges,
  }));

  return {
    steps,
    visitedNodeIds: visited,
  };
}
