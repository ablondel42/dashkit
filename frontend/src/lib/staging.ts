/** Pure helpers for node-focused staging counts and synchronized edge statuses. */

import { readParentIdField, readTrimmedString } from "@/lib/payload";
import type {
  GraphEdge,
  GraphNode,
  Project,
  StagedChange,
  StagedStatus,
} from "@/types/cockpit";

/** Target change ID and desired review status for batch synchronization. */
export interface StagedStatusUpdate {
  changeId: string;
  status: StagedStatus;
}

/** Add a directed parent-to-child relationship to an adjacency map. */
function addChildLink(
  childrenByParent: Map<string, Set<string>>,
  parentId: string,
  childId: string,
): void {
  if (!parentId || !childId || childId === "system") return;
  let children = childrenByParent.get(parentId);
  if (!children) {
    children = new Set<string>();
    childrenByParent.set(parentId, children);
  }
  children.add(childId);
}

/** Traverse descendants of rootId in a parent-to-child adjacency map. */
function collectSubtreeFromAdjacency(
  childrenByParent: Map<string, Set<string>>,
  rootId: string,
): Set<string> {
  if (rootId === "system") return new Set<string>();
  const subtree = new Set<string>([rootId]);
  const queue: string[] = [rootId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childrenByParent.get(current);
    if (!children) continue;
    for (const childId of children) {
      if (childId !== "system" && !subtree.has(childId)) {
        subtree.add(childId);
        queue.push(childId);
      }
    }
  }
  return subtree;
}

/** Build parent-to-child adjacency across committed graph state and non-rejected staged additions. */
function buildSubtreeIds(
  nodes: GraphNode[],
  edges: GraphEdge[],
  stagedChanges: StagedChange[],
  rootId: string,
): Set<string> {
  if (rootId === "system") return new Set<string>();
  const childrenByParent = new Map<string, Set<string>>();

  for (const node of nodes) {
    if (node.parentId) {
      addChildLink(childrenByParent, node.parentId, node.id);
    }
  }
  for (const edge of edges) {
    if (edge.kind === "hierarchy") {
      addChildLink(childrenByParent, edge.source, edge.target);
    }
  }
  for (const change of stagedChanges) {
    if (change.status === "rejected") continue;
    if (change.op === "create_node") {
      const parentId = readParentIdField(change.payload).value;
      if (parentId) {
        addChildLink(childrenByParent, parentId, change.targetId);
        const payloadId = readTrimmedString(change.payload.id);
        if (payloadId) {
          addChildLink(childrenByParent, parentId, payloadId);
        }
      }
    } else if (
      change.op === "create_edge" &&
      change.payload.kind === "hierarchy"
    ) {
      const source = readTrimmedString(change.payload.source);
      const target = readTrimmedString(change.payload.target);
      if (source && target) {
        addChildLink(childrenByParent, source, target);
      }
    }
  }

  return collectSubtreeFromAdjacency(childrenByParent, rootId);
}

/** Check whether setting childId's parent to newParentId introduces a parent cycle. */
function wouldCreateParentCycle(
  parentById: Map<string, string | null>,
  childId: string,
  newParentId: string | null,
): boolean {
  let cursor = newParentId;
  const visited = new Set<string>();
  while (cursor !== null) {
    if (cursor === childId) return true;
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    cursor = parentById.get(cursor) ?? null;
  }
  return false;
}

/** Collect descendants of rootId inside postNodes using current parentById and intact committed hierarchy edges. */
function collectAcceptedDeleteSubtree(
  postNodes: Set<string>,
  parentById: Map<string, string | null>,
  committedEdges: GraphEdge[],
  reparentedIds: Set<string>,
  rootId: string,
): Set<string> {
  if (rootId === "system" || !postNodes.has(rootId)) return new Set<string>();
  const childrenByParent = new Map<string, Set<string>>();

  for (const [nodeId, parentId] of parentById) {
    if (parentId && postNodes.has(nodeId) && postNodes.has(parentId)) {
      addChildLink(childrenByParent, parentId, nodeId);
    }
  }
  for (const edge of committedEdges) {
    if (
      edge.kind === "hierarchy" &&
      !reparentedIds.has(edge.target) &&
      postNodes.has(edge.source) &&
      postNodes.has(edge.target)
    ) {
      addChildLink(childrenByParent, edge.source, edge.target);
    }
  }

  return collectSubtreeFromAdjacency(childrenByParent, rootId);
}

/** Return true for node-level staged operations shown in the Review Diff panel. */
export function isNodeStagedChange(change: StagedChange): boolean {
  return (
    change.op === "create_node" ||
    change.op === "update_node" ||
    change.op === "delete_node"
  );
}

/** Compute synchronized status updates for hidden delete_edge items when toggling a delete_node entry. */
export function computeLinkedDeleteEdgeStatusUpdates(
  project: Project,
  targetChangeId: string,
  nextStatus: StagedStatus,
): StagedStatusUpdate[] {
  const targetChange = project.stagedChanges.find(
    (change) => change.id === targetChangeId,
  );
  if (!targetChange || targetChange.op !== "delete_node") {
    return [];
  }

  const targetSubtree = buildSubtreeIds(
    project.nodes,
    project.edges,
    project.stagedChanges,
    targetChange.targetId,
  );

  const activeDeletedIds = new Set<string>();
  const acceptedDeletedIds = new Set<string>();

  for (const change of project.stagedChanges) {
    if (change.op !== "delete_node" || change.targetId === "system") continue;
    const simulatedStatus =
      change.id === targetChangeId ? nextStatus : change.status;
    if (simulatedStatus === "rejected") continue;

    const subtree = buildSubtreeIds(
      project.nodes,
      project.edges,
      project.stagedChanges,
      change.targetId,
    );
    for (const nodeId of subtree) {
      activeDeletedIds.add(nodeId);
      if (simulatedStatus === "accepted") {
        acceptedDeletedIds.add(nodeId);
      }
    }
  }

  const updates: StagedStatusUpdate[] = [];
  for (const edgeChange of project.stagedChanges) {
    if (edgeChange.op !== "delete_edge") continue;
    const beforeSource = readTrimmedString(edgeChange.before?.source);
    const beforeTarget = readTrimmedString(edgeChange.before?.target);

    const touchesTarget =
      (beforeSource !== null && targetSubtree.has(beforeSource)) ||
      (beforeTarget !== null && targetSubtree.has(beforeTarget));
    if (!touchesTarget) continue;

    const touchesAccepted =
      (beforeSource !== null && acceptedDeletedIds.has(beforeSource)) ||
      (beforeTarget !== null && acceptedDeletedIds.has(beforeTarget));
    const touchesActive =
      (beforeSource !== null && activeDeletedIds.has(beforeSource)) ||
      (beforeTarget !== null && activeDeletedIds.has(beforeTarget));

    const desiredStatus: StagedStatus = touchesAccepted
      ? "accepted"
      : touchesActive
        ? "pending"
        : "rejected";

    if (edgeChange.status !== desiredStatus) {
      updates.push({ changeId: edgeChange.id, status: desiredStatus });
    }
  }

  return updates;
}

/** Compute edge status promotions/rejections required before applying accepted-only node changes. */
export function computeAcceptedOnlyEdgeStatusUpdates(
  project: Project,
): StagedStatusUpdate[] {
  const postNodes = new Set<string>(project.nodes.map((node) => node.id));
  const parentById = new Map<string, string | null>(
    project.nodes.map((node) => [node.id, node.parentId]),
  );
  const rejectedCreateNodeIds = new Set<string>();
  const acceptedDeletedNodeIds = new Set<string>();
  const reparentedIds = new Set<string>();

  for (const change of project.stagedChanges) {
    if (change.op === "create_node" && change.status === "rejected") {
      rejectedCreateNodeIds.add(change.targetId);
      const payloadId = readTrimmedString(change.payload.id);
      if (payloadId) rejectedCreateNodeIds.add(payloadId);
    }
  }

  for (const change of project.stagedChanges) {
    if (change.status !== "accepted") continue;

    if (change.op === "create_node") {
      const parentId = readParentIdField(change.payload).value;
      if (
        change.targetId !== "system" &&
        !postNodes.has(change.targetId) &&
        (parentId === null || postNodes.has(parentId))
      ) {
        postNodes.add(change.targetId);
        parentById.set(change.targetId, parentId);
      }
    } else if (change.op === "update_node") {
      if (!postNodes.has(change.targetId)) continue;
      const parentField = readParentIdField(change.payload);
      if (!parentField.present) continue;
      const newParent = parentField.value;
      if (
        change.targetId !== "system" &&
        (newParent === null || postNodes.has(newParent)) &&
        !wouldCreateParentCycle(parentById, change.targetId, newParent)
      ) {
        parentById.set(change.targetId, newParent);
        reparentedIds.add(change.targetId);
      }
    } else if (change.op === "delete_node") {
      if (change.targetId === "system" || !postNodes.has(change.targetId)) {
        continue;
      }
      const subtree = collectAcceptedDeleteSubtree(
        postNodes,
        parentById,
        project.edges,
        reparentedIds,
        change.targetId,
      );
      for (const nodeId of subtree) {
        postNodes.delete(nodeId);
        parentById.delete(nodeId);
        acceptedDeletedNodeIds.add(nodeId);
      }
    }
  }

  const updates: StagedStatusUpdate[] = [];
  for (const change of project.stagedChanges) {
    if (change.status !== "pending") continue;

    if (change.op === "create_edge") {
      const source = readTrimmedString(change.payload.source);
      const target = readTrimmedString(change.payload.target);
      if (source && target && postNodes.has(source) && postNodes.has(target)) {
        updates.push({ changeId: change.id, status: "accepted" });
      } else if (
        (source &&
          rejectedCreateNodeIds.has(source) &&
          !postNodes.has(source)) ||
        (target &&
          rejectedCreateNodeIds.has(target) &&
          !postNodes.has(target))
      ) {
        updates.push({ changeId: change.id, status: "rejected" });
      }
    } else if (change.op === "delete_edge") {
      const source = readTrimmedString(change.before?.source);
      const target = readTrimmedString(change.before?.target);
      if (
        (source && acceptedDeletedNodeIds.has(source)) ||
        (target && acceptedDeletedNodeIds.has(target))
      ) {
        updates.push({ changeId: change.id, status: "accepted" });
      }
    }
  }

  return updates;
}
