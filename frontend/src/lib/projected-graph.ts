import {
  isContainerType,
  readParentIdField,
  readRecordField,
  readString,
  readStringArray,
} from "@/lib/payload";
import type { PendingChange } from "@/types/changes";
import type {
  GraphEdge,
  GraphNode,
  ProjectedEdge,
  ProjectedGraph,
  ProjectedNode,
} from "@/types/project";

export function compareNodesByName(
  left: Pick<ProjectedNode, "id" | "name">,
  right: Pick<ProjectedNode, "id" | "name">,
): number {
  const nameDiff = left.name.localeCompare(right.name);
  if (nameDiff !== 0) return nameDiff;
  return left.id.localeCompare(right.id);
}

function buildAddedNode(change: PendingChange): GraphNode {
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

function applyNodePatch(
  node: ProjectedNode,
  payload: Record<string, unknown>,
): ProjectedNode {
  const next: ProjectedNode = { ...node };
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

  next.changeState = node.changeState === "added" ? "added" : "modified";
  return next;
}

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

function getNodeSortGroup(node: ProjectedNode): number {
  if (!node.parentId || node.kind === "system") return 0;
  return node.createdAt ? 2 : 1;
}

export function stabilizeProjectedNodeOrder(
  projected: ProjectedGraph,
  orderById: Map<string, number>,
): ProjectedGraph {
  for (const node of projected.nodes) {
    if (!orderById.has(node.id)) {
      orderById.set(node.id, orderById.size);
    }
  }
  return {
    ...projected,
    nodes: [...projected.nodes].sort(
      (left, right) =>
        (orderById.get(left.id) ?? 0) - (orderById.get(right.id) ?? 0),
    ),
  };
}

export function buildProjectedGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  pendingChanges: PendingChange[],
): ProjectedGraph {
  const nodeMap = new Map<string, ProjectedNode>();
  for (const node of nodes) {
    nodeMap.set(node.id, { ...node, changeState: null, pendingChangeId: null });
  }

  const edgeMap = new Map<string, ProjectedEdge>();
  for (const edge of edges) {
    edgeMap.set(edge.id, { ...edge, changeState: null });
  }

  for (const change of pendingChanges) {
    if (change.status === "rejected") continue;

    switch (change.op) {
      case "create_node": {
        const created = buildAddedNode(change);
        nodeMap.set(created.id, {
          ...created,
          changeState: "added",
          pendingChangeId: change.id,
        });
        break;
      }
      case "update_node": {
        const existing = nodeMap.get(change.targetId);
        if (!existing) break;
        const patched = applyNodePatch(existing, change.payload);
        nodeMap.set(existing.id, {
          ...patched,
          pendingChangeId:
            existing.changeState === "added"
              ? existing.pendingChangeId
              : change.id,
        });

        if ("parentId" in change.payload || "parent_id" in change.payload) {
          for (const [edgeId, edge] of edgeMap) {
            if (edge.kind === "hierarchy" && edge.target === existing.id) {
              if (edge.changeState === "added") {
                edgeMap.delete(edgeId);
              } else {
                edgeMap.set(edgeId, { ...edge, changeState: "deleted" });
              }
            }
          }
          if (patched.parentId && nodeMap.has(patched.parentId)) {
            const hasActiveHierarchy = Array.from(edgeMap.values()).some(
              (edge) =>
                edge.kind === "hierarchy" &&
                edge.source === patched.parentId &&
                edge.target === existing.id &&
                edge.changeState !== "deleted",
            );
            if (!hasActiveHierarchy) {
              const projectedEdgeId = `proj-hier-${patched.parentId}-${existing.id}`;
              edgeMap.set(projectedEdgeId, {
                id: projectedEdgeId,
                source: patched.parentId,
                target: existing.id,
                label: "",
                kind: "hierarchy",
                changeState: "added",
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
            changeState: "deleted",
            pendingChangeId: change.id,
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
          change.payload.kind === "hierarchy" ? "hierarchy" : "connection";

        if (kind === "hierarchy") {
          for (const [edgeId, edge] of edgeMap) {
            if (edge.kind === "hierarchy" && edge.target === target) {
              if (edge.changeState === "added") {
                edgeMap.delete(edgeId);
              } else {
                edgeMap.set(edgeId, { ...edge, changeState: "deleted" });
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
          changeState: "added",
        });
        break;
      }
      case "delete_edge": {
        const existing = edgeMap.get(change.targetId);
        if (existing) {
          edgeMap.set(existing.id, { ...existing, changeState: "deleted" });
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

  let prunedAdded = true;
  while (prunedAdded) {
    prunedAdded = false;
    for (const [nodeId, node] of nodeMap) {
      if (
        node.changeState === "added" &&
        typeof node.parentId === "string" &&
        node.parentId.length > 0 &&
        !nodeMap.has(node.parentId)
      ) {
        nodeMap.delete(nodeId);
        prunedAdded = true;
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
      if (node.changeState === "deleted") continue;
      if (node.parentId && nodeMap.get(node.parentId)?.changeState === "deleted") {
        nodeMap.set(nodeId, {
          ...node,
          changeState: "deleted",
          pendingChangeId: null,
        });
        deletedPropagationChanged = true;
      }
    }
    for (const edge of edgeMap.values()) {
      if (
        edge.kind === "hierarchy" &&
        edge.changeState !== "deleted" &&
        nodeMap.get(edge.source)?.changeState === "deleted"
      ) {
        const targetNode = nodeMap.get(edge.target);
        if (targetNode && targetNode.changeState !== "deleted") {
          nodeMap.set(edge.target, {
            ...targetNode,
            changeState: "deleted",
            pendingChangeId: null,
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
      (sourceNode?.changeState === "deleted" ||
        targetNode?.changeState === "deleted") &&
      edge.changeState !== "deleted"
    ) {
      edgeMap.set(edgeId, { ...edge, changeState: "deleted" });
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
