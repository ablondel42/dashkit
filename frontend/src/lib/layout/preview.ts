/** Pure staged-diff projection building ghost preview nodes and edges. */

import {
  isContainerType,
  readParentIdField,
  readRecordField,
  readString,
  readStringArray,
} from "@/lib/payload";
import type { GraphEdge, GraphNode, StagedChange } from "@/types/cockpit";
import type { PreviewEdge, PreviewGraph, PreviewNode } from "@/types/layout";

/** Build a proposed GraphNode from a staged create_node change payload. */
function buildProposedNode(change: StagedChange): GraphNode {
  const payload = change.payload;
  const id = readString(payload.id) ?? change.targetId;
  const parentId = readParentIdField(payload, false).value;
  const rawIsolated = readRecordField(
    payload,
    "isolatedSession",
    "isolated_session",
  ).value;
  const rawCreatedBy = readRecordField(payload, "createdBy", "created_by").value;
  const rawContainerType = readRecordField(
    payload,
    "containerType",
    "container_type",
  ).value;

  const rawCreatedAt = readRecordField(payload, "createdAt", "created_at").value;

  return {
    id,
    kind: payload.kind === "system" ? "system" : "component",
    containerType: isContainerType(rawContainerType) ? rawContainerType : null,
    name: readString(payload.name) ?? id,
    description:
      typeof payload.description === "string" ? payload.description : "",
    tags: readStringArray(payload.tags),
    prompt: typeof payload.prompt === "string" ? payload.prompt : "",
    parentId,
    isolatedSession: typeof rawIsolated === "boolean" ? rawIsolated : false,
    collapsed: typeof payload.collapsed === "boolean" ? payload.collapsed : false,
    createdBy: rawCreatedBy === "user" ? "user" : "agent",
    createdAt: readString(rawCreatedAt) ?? change.createdAt,
  };
}

/** Apply a staged update_node payload patch onto an existing preview node. */
function applyNodePatch(
  node: PreviewNode,
  payload: Record<string, unknown>,
): PreviewNode {
  const next: PreviewNode = { ...node };
  if (typeof payload.name === "string") next.name = payload.name;
  if (typeof payload.description === "string") {
    next.description = payload.description;
  }
  if (Array.isArray(payload.tags)) next.tags = readStringArray(payload.tags);
  if (typeof payload.prompt === "string") next.prompt = payload.prompt;
  if (payload.kind === "system" || payload.kind === "component") {
    next.kind = payload.kind;
  }

  const containerField = readRecordField(
    payload,
    "containerType",
    "container_type",
  );
  if (containerField.present) {
    next.containerType = isContainerType(containerField.value)
      ? containerField.value
      : null;
  }

  const parentField = readParentIdField(payload, false);
  if (parentField.present) {
    next.parentId = parentField.value;
  }

  const isolatedField = readRecordField(
    payload,
    "isolatedSession",
    "isolated_session",
  );
  if (typeof isolatedField.value === "boolean") {
    next.isolatedSession = isolatedField.value;
  }

  if (typeof payload.collapsed === "boolean") {
    next.collapsed = payload.collapsed;
  }

  next.ghostState = node.ghostState === "proposed" ? "proposed" : "modified";
  return next;
}

/** Compare ISO-8601 creation timestamps ascending while preserving sub-millisecond order. */
function compareCreatedAt(left: string, right: string): number {
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  if (!Number.isNaN(leftMs) && !Number.isNaN(rightMs) && leftMs !== rightMs) {
    return leftMs - rightMs;
  }
  const leftBare = left.endsWith("Z") ? left.slice(0, -1) : left;
  const rightBare = right.endsWith("Z") ? right.slice(0, -1) : right;
  return leftBare < rightBare ? -1 : leftBare > rightBare ? 1 : 0;
}

/** Classify a preview node into root (0), legacy un-timestamped (1), or timestamped (2). */
function getNodeSortGroup(node: PreviewNode): number {
  if (!node.parentId || node.kind === "system") return 0;
  return node.createdAt ? 2 : 1;
}

/** Preserve existing first-seen node ordering in a session while appending unseen node IDs. */
export function stabilizePreviewNodeOrder(
  preview: PreviewGraph,
  orderById: Map<string, number>,
): PreviewGraph {
  for (const node of preview.nodes) {
    if (!orderById.has(node.id)) {
      orderById.set(node.id, orderById.size);
    }
  }
  return {
    ...preview,
    nodes: [...preview.nodes].sort(
      (left, right) =>
        (orderById.get(left.id) ?? 0) - (orderById.get(right.id) ?? 0),
    ),
  };
}

/** Project committed nodes and edges with non-rejected staged diff overlays. */
export function buildPreviewGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  stagedChanges: StagedChange[],
): PreviewGraph {
  const nodeMap = new Map<string, PreviewNode>();
  for (const node of nodes) {
    nodeMap.set(node.id, { ...node, ghostState: null, stagedChangeId: null });
  }

  const edgeMap = new Map<string, PreviewEdge>();
  for (const edge of edges) {
    edgeMap.set(edge.id, { ...edge, ghostState: null });
  }

  for (const change of stagedChanges) {
    if (change.status === "rejected") continue;

    switch (change.op) {
      case "create_node": {
        const created = buildProposedNode(change);
        nodeMap.set(created.id, {
          ...created,
          ghostState: "proposed",
          stagedChangeId: change.id,
        });
        break;
      }
      case "update_node": {
        const existing = nodeMap.get(change.targetId);
        if (!existing) break;
        const patched = applyNodePatch(existing, change.payload);
        nodeMap.set(existing.id, {
          ...patched,
          stagedChangeId:
            existing.ghostState === "proposed"
              ? existing.stagedChangeId
              : change.id,
        });

        if ("parentId" in change.payload || "parent_id" in change.payload) {
          for (const [edgeId, edge] of edgeMap) {
            if (edge.kind === "hierarchy" && edge.target === existing.id) {
              if (edge.ghostState === "proposed") {
                edgeMap.delete(edgeId);
              } else {
                edgeMap.set(edgeId, { ...edge, ghostState: "deleted" });
              }
            }
          }
          if (patched.parentId && nodeMap.has(patched.parentId)) {
            const hasActiveHierarchy = Array.from(edgeMap.values()).some(
              (edge) =>
                edge.kind === "hierarchy" &&
                edge.source === patched.parentId &&
                edge.target === existing.id &&
                edge.ghostState !== "deleted",
            );
            if (!hasActiveHierarchy) {
              const previewEdgeId = `preview-hier-${patched.parentId}-${existing.id}`;
              edgeMap.set(previewEdgeId, {
                id: previewEdgeId,
                source: patched.parentId,
                target: existing.id,
                label: "",
                kind: "hierarchy",
                ghostState: "proposed",
              });
            }
          }
        }
        break;
      }
      case "delete_node": {
        const existing = nodeMap.get(change.targetId);
        if (existing) {
          nodeMap.set(existing.id, {
            ...existing,
            ghostState: "deleted",
            stagedChangeId: change.id,
          });
        }
        break;
      }
      case "create_edge": {
        const id = readString(change.payload.id) ?? change.targetId;
        const source = readString(change.payload.source);
        const target = readString(change.payload.target);
        if (!source || !target || source === target) break;
        const sourceNode = nodeMap.get(source);
        const targetNode = nodeMap.get(target);
        if (!sourceNode || !targetNode) break;
        const label =
          typeof change.payload.label === "string" ? change.payload.label : "";
        const kind =
          change.payload.kind === "hierarchy" ? "hierarchy" : "relation";

        if (kind === "hierarchy") {
          for (const [edgeId, edge] of edgeMap) {
            if (edge.kind === "hierarchy" && edge.target === target) {
              if (edge.ghostState === "proposed") {
                edgeMap.delete(edgeId);
              } else {
                edgeMap.set(edgeId, { ...edge, ghostState: "deleted" });
              }
            }
          }
          nodeMap.set(target, { ...targetNode, parentId: source });
        }

        edgeMap.set(id, {
          id,
          source,
          target,
          label,
          kind,
          ghostState: "proposed",
        });
        break;
      }
      case "delete_edge": {
        const existing = edgeMap.get(change.targetId);
        if (existing) {
          edgeMap.set(existing.id, { ...existing, ghostState: "deleted" });
          if (existing.kind === "hierarchy") {
            const targetNode = nodeMap.get(existing.target);
            if (targetNode && targetNode.parentId === existing.source) {
              nodeMap.set(existing.target, { ...targetNode, parentId: null });
            }
          }
        }
        break;
      }
    }
  }

  let prunedProposed = true;
  while (prunedProposed) {
    prunedProposed = false;
    for (const [nodeId, node] of nodeMap) {
      if (
        node.ghostState === "proposed" &&
        typeof node.parentId === "string" &&
        node.parentId.length > 0 &&
        !nodeMap.has(node.parentId)
      ) {
        nodeMap.delete(nodeId);
        prunedProposed = true;
      }
    }
  }
  for (const [edgeId, edge] of edgeMap) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) {
      edgeMap.delete(edgeId);
    }
  }

  let deletedPropagationChanged = true;
  while (deletedPropagationChanged) {
    deletedPropagationChanged = false;
    for (const [nodeId, node] of nodeMap) {
      if (node.ghostState === "deleted") continue;
      if (node.parentId && nodeMap.get(node.parentId)?.ghostState === "deleted") {
        nodeMap.set(nodeId, {
          ...node,
          ghostState: "deleted",
          stagedChangeId: null,
        });
        deletedPropagationChanged = true;
      }
    }
    for (const edge of edgeMap.values()) {
      if (
        edge.kind === "hierarchy" &&
        edge.ghostState !== "deleted" &&
        nodeMap.get(edge.source)?.ghostState === "deleted"
      ) {
        const targetNode = nodeMap.get(edge.target);
        if (targetNode && targetNode.ghostState !== "deleted") {
          nodeMap.set(edge.target, {
            ...targetNode,
            ghostState: "deleted",
            stagedChangeId: null,
          });
          deletedPropagationChanged = true;
        }
      }
    }
  }

  for (const [edgeId, edge] of edgeMap) {
    const sourceNode = nodeMap.get(edge.source);
    const targetNode = nodeMap.get(edge.target);
    if (
      (sourceNode?.ghostState === "deleted" ||
        targetNode?.ghostState === "deleted") &&
      edge.ghostState !== "deleted"
    ) {
      edgeMap.set(edgeId, { ...edge, ghostState: "deleted" });
    }
  }

  const orderedNodes = Array.from(nodeMap.values())
    .map((node, index) => ({ node, index }))
    .sort((left, right) => {
      const groupDiff =
        getNodeSortGroup(left.node) - getNodeSortGroup(right.node);
      if (groupDiff !== 0) return groupDiff;
      if (left.node.createdAt && right.node.createdAt) {
        const timeDiff = compareCreatedAt(
          left.node.createdAt,
          right.node.createdAt,
        );
        if (timeDiff !== 0) return timeDiff;
      }
      return left.index - right.index;
    })
    .map((entry) => entry.node);

  return {
    nodes: orderedNodes,
    edges: Array.from(edgeMap.values()),
  };
}
