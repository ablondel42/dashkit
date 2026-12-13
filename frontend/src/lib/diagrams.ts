import {
  computeForwardFanAngles,
  computeRadialRingAngles,
} from "@/lib/layout/geometry";
import type {
  ArchitectureBreadcrumb,
  ArchitectureProjection,
  FlowFocusProjection,
  FlowOverviewProjection,
  PreviewEdge,
  PreviewGraph,
  PreviewNode,
} from "@/types/layout";

export function projectArchitectureGraph(
  preview: PreviewGraph,
  focusNodeId?: string | null,
  expandedAll = false,
): ArchitectureProjection {
  const systemNode =
    preview.nodes.find((node) => !node.parentId) ??
    preview.nodes.find(
      (node) => node.kind === "system" || node.id === "system",
    ) ??
    null;
  const systemId = systemNode?.id ?? "";

  const nodeById = new Map<string, PreviewNode>();
  for (const node of preview.nodes) {
    nodeById.set(node.id, node);
  }

  const parentById = new Map<string, string>();
  for (const node of preview.nodes) {
    if (
      node.id !== systemId &&
      node.parentId &&
      node.parentId !== node.id &&
      nodeById.has(node.parentId)
    ) {
      parentById.set(node.id, node.parentId);
    }
  }

  const hierarchyEdgeByPair = new Map<string, PreviewEdge>();
  const deferredHierarchyEdges: PreviewEdge[] = [];
  for (const edge of preview.edges) {
    if (
      edge.kind !== "hierarchy" ||
      edge.source === edge.target ||
      !nodeById.has(edge.source) ||
      !nodeById.has(edge.target)
    ) {
      continue;
    }

    const pairKey = `${edge.source}->${edge.target}`;
    const existing = hierarchyEdgeByPair.get(pairKey);
    if (
      !existing ||
      (existing.ghostState === "deleted" && edge.ghostState !== "deleted")
    ) {
      hierarchyEdgeByPair.set(pairKey, edge);
    }

    if (edge.target === systemId || parentById.has(edge.target)) {
      continue;
    }
    if (edge.ghostState !== "deleted") {
      parentById.set(edge.target, edge.source);
    } else {
      deferredHierarchyEdges.push(edge);
    }
  }

  for (const edge of deferredHierarchyEdges) {
    if (!parentById.has(edge.target)) {
      parentById.set(edge.target, edge.source);
    }
  }

  const requestedFocus =
    focusNodeId && focusNodeId !== systemId ? focusNodeId : null;
  const matchedFocus = requestedFocus
    ? (nodeById.get(requestedFocus) ?? null)
    : null;
  const fallbackTriggered = Boolean(requestedFocus && !matchedFocus);
  const focusNode = matchedFocus ?? systemNode;
  const focusId = focusNode?.id ?? systemId;
  const isSubtree = Boolean(
    focusNode && systemNode && focusNode.id !== systemNode.id,
  );

  const breadcrumbs: ArchitectureBreadcrumb[] = [];
  if (focusNode) {
    const visited = new Set<string>();
    let current: PreviewNode | undefined = focusNode;
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      breadcrumbs.push({
        id: current.id,
        name: current.name,
        kind: current.kind,
      });
      if (current.id === systemId) break;
      const parentId = parentById.get(current.id);
      current = parentId ? nodeById.get(parentId) : undefined;
    }
    breadcrumbs.reverse();
    if (systemNode && breadcrumbs[0]?.id !== systemNode.id) {
      breadcrumbs.unshift({
        id: systemNode.id,
        name: systemNode.name,
        kind: systemNode.kind,
      });
    }
  }

  const childrenByParent = new Map<string, PreviewNode[]>();
  for (const node of preview.nodes) {
    if (node.id === systemId) continue;
    let resolvedParentId = parentById.get(node.id) ?? null;
    if (!resolvedParentId) {
      if (
        typeof node.parentId === "string" &&
        node.parentId.length > 0 &&
        !nodeById.has(node.parentId)
      ) {
        continue;
      }
      resolvedParentId = systemNode ? systemId : null;
    }
    if (!resolvedParentId) continue;
    const existing = childrenByParent.get(resolvedParentId);
    if (existing) {
      existing.push(node);
    } else {
      childrenByParent.set(resolvedParentId, [node]);
    }
  }

  const allChildren = focusNode
    ? (childrenByParent.get(focusNode.id) ?? [])
    : [];

  const countStrictDescendants = (rootId: string): number => {
    const descendants = new Set<string>();
    const queue = [...(childrenByParent.get(rootId) ?? [])];
    let index = 0;

    while (index < queue.length) {
      const child = queue[index++];
      if (child.id === rootId || descendants.has(child.id)) continue;
      descendants.add(child.id);
      const grandChildren = childrenByParent.get(child.id);
      if (grandChildren) {
        for (const grandChild of grandChildren) {
          if (grandChild.id !== rootId && !descendants.has(grandChild.id)) {
            queue.push(grandChild);
          }
        }
      }
    }

    return descendants.size;
  };

  const depthCache = new Map<string, number>();
  const visitingDepth = new Set<string>();
  const computeSubtreeDepth = (rootId: string): number => {
    const cached = depthCache.get(rootId);
    if (cached !== undefined) return cached;
    if (visitingDepth.has(rootId)) return 0;
    visitingDepth.add(rootId);
    let maxChildDepth = -1;
    for (const child of childrenByParent.get(rootId) ?? []) {
      const childDepth = computeSubtreeDepth(child.id);
      if (childDepth > maxChildDepth) {
        maxChildDepth = childDepth;
      }
    }
    visitingDepth.delete(rootId);
    const result = maxChildDepth + 1;
    depthCache.set(rootId, result);
    return result;
  };

  const rankChildrenByDepth = (kids: readonly PreviewNode[]): PreviewNode[] =>
    kids
      .map((node, index) => ({
        node,
        index,
        depth: computeSubtreeDepth(node.id),
        descendants: countStrictDescendants(node.id),
      }))
      .sort((a, b) => {
        if (b.depth !== a.depth) return b.depth - a.depth;
        if (b.descendants !== a.descendants) return b.descendants - a.descendants;
        return a.index - b.index;
      })
      .map((item) => item.node);

  const orderRadialRingChildren = (
    kids: readonly PreviewNode[],
  ): PreviewNode[] => {
    const sorted = rankChildrenByDepth(kids);
    const n = sorted.length;
    if (n <= 2) return sorted;
    const orderIndices: number[] = [0];
    const used = new Set<number>([0]);
    const bottomIdx = Math.floor(n / 2);
    if (!used.has(bottomIdx)) {
      orderIndices.push(bottomIdx);
      used.add(bottomIdx);
    }
    for (let offset = 1; orderIndices.length < n; offset += 1) {
      const rightIdx = offset % n;
      const leftIdx = (n - offset) % n;
      if (!used.has(rightIdx)) {
        orderIndices.push(rightIdx);
        used.add(rightIdx);
      }
      if (orderIndices.length < n && !used.has(leftIdx)) {
        orderIndices.push(leftIdx);
        used.add(leftIdx);
      }
    }
    const slots = new Array<PreviewNode>(n);
    sorted.forEach((node, rank) => {
      slots[orderIndices[rank]] = node;
    });
    return slots;
  };

  const orderForwardFanChildren = (
    kids: readonly PreviewNode[],
    currentDir: number,
  ): PreviewNode[] => {
    const sorted = rankChildrenByDepth(kids);
    const n = sorted.length;
    if (n <= 1) return sorted;
    const cosD = Math.cos(currentDir);
    const sinD = Math.sin(currentDir);
    const preferHigherIndex = sinD < 0 ? cosD < 0 : cosD > 0;
    const centerIdx =
      n % 2 === 1
        ? (n - 1) / 2
        : preferHigherIndex
          ? n / 2
          : n / 2 - 1;
    const indices: number[] = [centerIdx];
    for (let step = 1; indices.length < n; step += 1) {
      const first = preferHigherIndex ? centerIdx - step : centerIdx + step;
      const second = preferHigherIndex ? centerIdx + step : centerIdx - step;
      if (first >= 0 && first < n) {
        indices.push(first);
      }
      if (indices.length < n && second >= 0 && second < n) {
        indices.push(second);
      }
    }
    const slots = new Array<PreviewNode>(n);
    sorted.forEach((node, rank) => {
      slots[indices[rank]] = node;
    });
    return slots;
  };

  if (expandedAll && systemNode) {
    const directChildCountById = new Map<string, number>();
    const internalChildCountById = new Map<string, number>();
    const containers: PreviewNode[] = [];
    const edges: PreviewEdge[] = [];

    const rootKids = orderRadialRingChildren(
      childrenByParent.get(systemNode.id) ?? [],
    );
    directChildCountById.set(systemNode.id, rootKids.length);
    internalChildCountById.set(
      systemNode.id,
      countStrictDescendants(systemNode.id),
    );

    const visited = new Set<string>([systemNode.id]);
    const bfsQueue: PreviewNode[] = [systemNode];
    for (let i = 0; i < bfsQueue.length; i += 1) {
      const parent = bfsQueue[i];
      const rawKids = childrenByParent.get(parent.id) ?? [];
      const kids =
        parent.id === systemNode.id
          ? rootKids
          : orderForwardFanChildren(rawKids, -Math.PI / 2);
      for (const child of kids) {
        if (visited.has(child.id)) continue;
        visited.add(child.id);
        const grandKids = childrenByParent.get(child.id) ?? [];
        directChildCountById.set(child.id, grandKids.length);
        internalChildCountById.set(child.id, countStrictDescendants(child.id));
        containers.push(child);
        const existingEdge = hierarchyEdgeByPair.get(`${parent.id}->${child.id}`);
        if (existingEdge) {
          edges.push(existingEdge);
        } else {
          edges.push({
            id: `arch-hier-${parent.id}-${child.id}`,
            source: parent.id,
            target: child.id,
            label: "",
            kind: "hierarchy",
            ghostState: child.ghostState,
          });
        }
        bfsQueue.push(child);
      }
    }

    return {
      systemNode,
      focusNode: systemNode,
      isSubtree: false,
      isExpandedAll: true,
      fallbackTriggered: false,
      breadcrumbs: [
        {
          id: systemNode.id,
          name: systemNode.name,
          kind: systemNode.kind,
        },
      ],
      ancestors: [],
      ancestorEdges: [],
      directionAngle: null,
      containers,
      rootHasChildren: rootKids.length > 0,
      directChildCountById,
      internalChildCountById,
      edges,
    };
  }

  const directChildCountById = new Map<string, number>();
  const internalChildCountById = new Map<string, number>();

  let directionAngle: number | null = null;
  if (isSubtree && focusNode) {
    let currentDir: number | null = null;
    for (let i = 0; i < breadcrumbs.length - 1; i += 1) {
      const parentCrumb = breadcrumbs[i];
      const childCrumb = breadcrumbs[i + 1];
      const rawSiblings = childrenByParent.get(parentCrumb.id) ?? [];
      const siblings: PreviewNode[] =
        currentDir === null
          ? orderRadialRingChildren(rawSiblings)
          : orderForwardFanChildren(rawSiblings, currentDir);
      const angles: number[] =
        currentDir === null
          ? computeRadialRingAngles(siblings.length)
          : computeForwardFanAngles(currentDir, siblings.length);
      const childIdx = siblings.findIndex((item) => item.id === childCrumb.id);
      currentDir =
        childIdx >= 0 && childIdx < angles.length
          ? angles[childIdx]
          : (currentDir ?? -Math.PI / 2);
    }
    directionAngle = currentDir ?? -Math.PI / 2;
  }

  const orderedChildren =
    isSubtree && directionAngle !== null
      ? orderForwardFanChildren(allChildren, directionAngle)
      : orderRadialRingChildren(allChildren);

  if (focusNode) {
    directChildCountById.set(focusNode.id, orderedChildren.length);
    internalChildCountById.set(
      focusNode.id,
      countStrictDescendants(focusNode.id),
    );
  }

  for (const child of orderedChildren) {
    const subChildren = childrenByParent.get(child.id) ?? [];
    directChildCountById.set(child.id, subChildren.length);
    internalChildCountById.set(child.id, countStrictDescendants(child.id));
  }

  const rootHasChildren = orderedChildren.length > 0;
  const containers = orderedChildren;

  const edges: PreviewEdge[] = [];
  if (focusNode) {
    for (const container of containers) {
      const existingEdge = hierarchyEdgeByPair.get(
        `${focusId}->${container.id}`,
      );
      if (existingEdge) {
        edges.push(existingEdge);
      } else {
        edges.push({
          id: `arch-hier-${focusId}-${container.id}`,
          source: focusId,
          target: container.id,
          label: "",
          kind: "hierarchy",
          ghostState: container.ghostState,
        });
      }
    }
  }

  const ancestors: PreviewNode[] = [];
  const ancestorEdges: PreviewEdge[] = [];

  if (isSubtree && focusNode) {
    for (const crumb of breadcrumbs.slice(0, -1)) {
      const resolved = nodeById.get(crumb.id);
      if (resolved) {
        ancestors.push(resolved);
      }
    }

    const chain = [...ancestors, focusNode];
    for (let i = 0; i < chain.length - 1; i += 1) {
      const src = chain[i];
      const dst = chain[i + 1];
      const existingEdge = hierarchyEdgeByPair.get(`${src.id}->${dst.id}`);
      if (existingEdge) {
        ancestorEdges.push(existingEdge);
      } else {
        ancestorEdges.push({
          id: `arch-anc-hier-${src.id}-${dst.id}`,
          source: src.id,
          target: dst.id,
          label: "",
          kind: "hierarchy",
          ghostState: dst.ghostState,
        });
      }
    }

    for (const anc of ancestors) {
      const rawChildren = childrenByParent.get(anc.id) ?? [];
      directChildCountById.set(anc.id, rawChildren.length);
      internalChildCountById.set(anc.id, countStrictDescendants(anc.id));
    }
  }

  return {
    systemNode,
    focusNode,
    isSubtree,
    isExpandedAll: false,
    fallbackTriggered,
    breadcrumbs,
    ancestors,
    ancestorEdges,
    directionAngle,
    containers,
    rootHasChildren,
    directChildCountById,
    internalChildCountById,
    edges,
  };
}

function collectValidFlowEdges(
  preview: PreviewGraph,
  nodeById: ReadonlyMap<string, PreviewNode>,
): PreviewEdge[] {
  return preview.edges.filter(
    (edge) =>
      edge.kind === "relation" &&
      edge.source !== edge.target &&
      nodeById.has(edge.source) &&
      nodeById.has(edge.target),
  );
}

function mergeBidirectionalFlowEdges(edges: PreviewEdge[]): PreviewEdge[] {
  const buckets = new Map<
    string,
    { minId: string; forward: PreviewEdge[]; backward: PreviewEdge[] }
  >();

  for (const edge of edges) {
    const minId = edge.source < edge.target ? edge.source : edge.target;
    const maxId = edge.source < edge.target ? edge.target : edge.source;
    const key = `${minId}|${maxId}|${edge.ghostState ?? ""}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { minId, forward: [], backward: [] };
      buckets.set(key, bucket);
    }
    if (edge.source === minId) {
      bucket.forward.push(edge);
    } else {
      bucket.backward.push(edge);
    }
  }

  const merged: PreviewEdge[] = [];
  for (const bucket of buckets.values()) {
    const pairCount = Math.min(bucket.forward.length, bucket.backward.length);
    for (let i = 0; i < pairCount; i += 1) {
      const fwd = bucket.forward[i];
      const bwd = bucket.backward[i];
      const [idA, idB] = fwd.id < bwd.id ? [fwd.id, bwd.id] : [bwd.id, fwd.id];
      const l1 = fwd.label.trim();
      const l2 = bwd.label.trim();
      const label =
        l1 && l2 ? (l1 === l2 ? l1 : `${l1} ⇄ ${l2}`) : l1 || l2;
      merged.push({
        ...fwd,
        id: `bi:${idA}:${idB}`,
        source: fwd.source,
        target: fwd.target,
        label,
        bidirectional: true,
      });
    }
    for (let i = pairCount; i < bucket.forward.length; i += 1) {
      merged.push(bucket.forward[i]);
    }
    for (let i = pairCount; i < bucket.backward.length; i += 1) {
      merged.push(bucket.backward[i]);
    }
  }

  return merged;
}

export function projectFlowOverviewGraph(
  preview: PreviewGraph,
): FlowOverviewProjection {
  const nodeById = new Map<string, PreviewNode>();
  for (const node of preview.nodes) {
    nodeById.set(node.id, node);
  }
  const rawEdges = collectValidFlowEdges(preview, nodeById);
  const edges = mergeBidirectionalFlowEdges(rawEdges);
  const connectedIds = new Set<string>();
  for (const edge of edges) {
    connectedIds.add(edge.source);
    connectedIds.add(edge.target);
  }
  return {
    nodes: preview.nodes.filter((node) => connectedIds.has(node.id)),
    edges,
  };
}

export function projectFlowFocusGraph(
  preview: PreviewGraph,
  focusNodeId: string,
): FlowFocusProjection {
  const nodeById = new Map<string, PreviewNode>();
  for (const node of preview.nodes) {
    nodeById.set(node.id, node);
  }
  const focusNode = nodeById.get(focusNodeId) ?? null;
  const validFlowEdges = collectValidFlowEdges(preview, nodeById);
  const incidentEdges = focusNode
    ? validFlowEdges.filter(
        (edge) => edge.source === focusNodeId || edge.target === focusNodeId,
      )
    : [];

  if (!focusNode || incidentEdges.length === 0) {
    return {
      focusNode: null,
      neighbors: [],
      edges: [],
      fallbackTriggered: true,
    };
  }

  const incomingSet = new Set<string>();
  const outgoingSet = new Set<string>();
  for (const edge of incidentEdges) {
    if (edge.target === focusNodeId) {
      incomingSet.add(edge.source);
    }
    if (edge.source === focusNodeId) {
      outgoingSet.add(edge.target);
    }
  }

  const incomingOnly: PreviewNode[] = [];
  const bidirectional: PreviewNode[] = [];
  const outgoingOnly: PreviewNode[] = [];
  for (const node of preview.nodes) {
    if (node.id === focusNodeId) continue;
    const isIncoming = incomingSet.has(node.id);
    const isOutgoing = outgoingSet.has(node.id);
    if (!isIncoming && !isOutgoing) continue;
    if (isIncoming && isOutgoing) {
      bidirectional.push(node);
    } else if (isOutgoing) {
      outgoingOnly.push(node);
    } else {
      incomingOnly.push(node);
    }
  }

  const biTopCount = Math.ceil(bidirectional.length / 2);
  const neighbors = [
    ...bidirectional.slice(0, biTopCount),
    ...outgoingOnly,
    ...bidirectional.slice(biTopCount),
    ...incomingOnly,
  ];

  return {
    focusNode,
    neighbors,
    edges: mergeBidirectionalFlowEdges(incidentEdges),
    fallbackTriggered: false,
  };
}
