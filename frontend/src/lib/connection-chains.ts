import type { GraphEdge } from "@/types/cockpit";
import type { PreviewEdge, PreviewNode } from "@/types/layout";

export type ConnectionDirection = "outgoing" | "incoming";

export type ConnectionArrow = "right" | "left" | "both";

export interface ConnectionGraphIndex {
  nodesById: Map<string, PreviewNode>;
  outgoing: Map<string, GraphEdge[]>;
  incoming: Map<string, GraphEdge[]>;
  allEdges: GraphEdge[];
  pairKeys: Set<string>;
}

function makePairKey(sourceId: string, targetId: string): string {
  return `${sourceId}|${targetId}`;
}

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

export function buildConnectionGraphIndex(
  nodes: PreviewNode[],
  edges: PreviewEdge[],
): ConnectionGraphIndex {
  const nodesById = new Map<string, PreviewNode>();
  for (const node of nodes) {
    nodesById.set(node.id, node);
  }

  const outgoing = new Map<string, GraphEdge[]>();
  const incoming = new Map<string, GraphEdge[]>();
  const allEdges: GraphEdge[] = [];
  const pairKeys = new Set<string>();

  for (const edge of edges) {
    if (edge.kind !== "relation") continue;
    if (edge.ghostState === "deleted") continue;
    if (edge.source === edge.target) continue;
    const sourceNode = nodesById.get(edge.source);
    const targetNode = nodesById.get(edge.target);
    if (!sourceNode || !targetNode) continue;
    if (
      sourceNode.ghostState === "deleted" ||
      targetNode.ghostState === "deleted"
    ) {
      continue;
    }
    pairKeys.add(makePairKey(edge.source, edge.target));
    pushEdgeBucket(outgoing, edge.source, edge);
    pushEdgeBucket(incoming, edge.target, edge);
    allEdges.push(edge);
  }

  const resolveName = (nodeId: string): string =>
    nodesById.get(nodeId)?.name ?? nodeId;

  allEdges.sort((left, right) => {
    const srcDiff = resolveName(left.source).localeCompare(
      resolveName(right.source),
    );
    if (srcDiff !== 0) return srcDiff;
    const tgtDiff = resolveName(left.target).localeCompare(
      resolveName(right.target),
    );
    if (tgtDiff !== 0) return tgtDiff;
    const labelDiff = left.label.localeCompare(right.label);
    if (labelDiff !== 0) return labelDiff;
    return left.id.localeCompare(right.id);
  });

  for (const bucket of outgoing.values()) {
    bucket.sort((left, right) => {
      const nameDiff = resolveName(left.target).localeCompare(
        resolveName(right.target),
      );
      if (nameDiff !== 0) return nameDiff;
      const labelDiff = left.label.localeCompare(right.label);
      if (labelDiff !== 0) return labelDiff;
      return left.id.localeCompare(right.id);
    });
  }

  for (const bucket of incoming.values()) {
    bucket.sort((left, right) => {
      const nameDiff = resolveName(left.source).localeCompare(
        resolveName(right.source),
      );
      if (nameDiff !== 0) return nameDiff;
      const labelDiff = left.label.localeCompare(right.label);
      if (labelDiff !== 0) return labelDiff;
      return left.id.localeCompare(right.id);
    });
  }

  return {
    nodesById,
    outgoing,
    incoming,
    allEdges,
    pairKeys,
  };
}

export function resolveConnectionArrow(
  index: ConnectionGraphIndex,
  sourceId: string,
  targetId: string,
  direction: ConnectionDirection,
): ConnectionArrow {
  if (index.pairKeys.has(makePairKey(targetId, sourceId))) {
    return "both";
  }
  return direction === "outgoing" ? "right" : "left";
}
