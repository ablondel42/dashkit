import {
  readParentIdField,
  readRecordField,
  readStringArray,
  readTrimmedString,
} from "@/lib/payload";
import type {
  ChangeGlyphMeta,
  ChangeOp,
  ChangeStatus,
  ChangeTree,
  ChangeTreeNode,
  FieldChange,
  PendingChange,
} from "@/types/changes";
import type { GraphEdge, GraphNode, Project } from "@/types/project";

interface ChangeStatusUpdate {
  changeId: string;
  status: ChangeStatus;
}

function addChildLink(
  childrenByParent: Map<string, Set<string>>,
  parentId: string,
  childId: string,
): void {
  if (!parentId || !childId) return;
  let children = childrenByParent.get(parentId);
  if (!children) {
    children = new Set<string>();
    childrenByParent.set(parentId, children);
  }
  children.add(childId);
}

function collectSubtreeFromAdjacency(
  childrenByParent: Map<string, Set<string>>,
  rootId: string,
): Set<string> {
  const subtree = new Set<string>([rootId]);
  const queue: string[] = [rootId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childrenByParent.get(current);
    if (!children) continue;
    for (const childId of children) {
      if (!subtree.has(childId)) {
        subtree.add(childId);
        queue.push(childId);
      }
    }
  }
  return subtree;
}

function buildSubtreeIds(
  nodes: GraphNode[],
  edges: GraphEdge[],
  pendingChanges: PendingChange[],
  rootId: string,
): Set<string> {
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
  for (const change of pendingChanges) {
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

export function isNodeChange(change: PendingChange): boolean {
  return (
    change.op === "create_node" ||
    change.op === "update_node" ||
    change.op === "delete_node"
  );
}

export function computeLinkedDeleteEdgeStatusUpdates(
  project: Project,
  targetChangeId: string,
  nextStatus: ChangeStatus,
): ChangeStatusUpdate[] {
  const targetChange = project.pendingChanges.find(
    (change) => change.id === targetChangeId,
  );
  if (!targetChange || targetChange.op !== "delete_node") {
    return [];
  }

  const targetSubtree = buildSubtreeIds(
    project.nodes,
    project.edges,
    project.pendingChanges,
    targetChange.targetId,
  );

  const activeDeletedIds = new Set<string>();
  const acceptedDeletedIds = new Set<string>();

  for (const change of project.pendingChanges) {
    if (change.op !== "delete_node") continue;
    const simulatedStatus =
      change.id === targetChangeId ? nextStatus : change.status;
    if (simulatedStatus === "rejected") continue;

    const subtree = buildSubtreeIds(
      project.nodes,
      project.edges,
      project.pendingChanges,
      change.targetId,
    );
    for (const nodeId of subtree) {
      activeDeletedIds.add(nodeId);
      if (simulatedStatus === "accepted") {
        acceptedDeletedIds.add(nodeId);
      }
    }
  }

  const updates: ChangeStatusUpdate[] = [];
  for (const edgeChange of project.pendingChanges) {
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

    const desiredStatus: ChangeStatus = touchesAccepted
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

function formatNodeReference(
  nodeId: unknown,
  nodeNameById: Map<string, string>,
): string {
  const id = readTrimmedString(nodeId);
  if (!id) return "(none)";
  const name = nodeNameById.get(id);
  return name ?? id;
}

function formatFieldValue(
  key: string,
  value: unknown,
  nodeNameById: Map<string, string>,
): string {
  if (key === "tags") {
    const tags = readStringArray(value);
    return tags.length > 0 ? tags.join(", ") : "(none)";
  }
  if (key === "parentId") {
    return formatNodeReference(value, nodeNameById);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "string") {
    return value.trim().length > 0 ? value : "(empty)";
  }
  if (value === null || value === undefined) {
    return "(none)";
  }
  return String(value);
}

export function computeFieldChanges(
  change: PendingChange,
  nodeNameById: Map<string, string>,
): FieldChange[] {
  const specs: Array<{ key: string; snakeKey?: string; label: string }> = [
    { key: "name", label: "Name" },
    { key: "description", label: "Description" },
    { key: "tags", label: "Tags" },
    { key: "parentId", snakeKey: "parent_id", label: "Parent" },
    { key: "prompt", label: "Prompt" },
    { key: "kind", label: "Kind" },
    {
      key: "isolatedSession",
      snakeKey: "isolated_session",
      label: "Isolated Session",
    },
  ];

  const entries: FieldChange[] = [];
  for (const spec of specs) {
    const afterField = readRecordField(change.payload, spec.key, spec.snakeKey);
    if (!afterField.present) continue;
    const beforeField = readRecordField(change.before, spec.key, spec.snakeKey);
    const beforeText = formatFieldValue(
      spec.key,
      beforeField.value,
      nodeNameById,
    );
    const afterText = formatFieldValue(
      spec.key,
      afterField.value,
      nodeNameById,
    );
    if (beforeField.present && beforeText === afterText) continue;
    entries.push({
      key: spec.key,
      label: spec.label,
      beforeText,
      afterText,
    });
  }
  return entries;
}

export function getChangeGlyphMeta(op: ChangeOp): ChangeGlyphMeta {
  switch (op) {
    case "create_node":
      return {
        symbol: "U",
        label: "Untracked",
        className: "text-emerald-600 dark:text-emerald-400",
      };
    case "update_node":
      return {
        symbol: "M",
        label: "Modified",
        className: "text-amber-700 dark:text-amber-200/80",
      };
    case "delete_node":
      return {
        symbol: "D",
        label: "Deleted",
        className: "text-red-600 dark:text-red-400/90",
      };
    case "create_edge":
      return {
        symbol: "U",
        label: "Untracked",
        className: "text-emerald-600 dark:text-emerald-400",
      };
    case "delete_edge":
      return {
        symbol: "D",
        label: "Deleted",
        className: "text-red-600 dark:text-red-400/90",
      };
  }
}

export function computeDependencyWarnings(
  committedNodes: GraphNode[],
  pendingChanges: PendingChange[],
  nodeNameById: Map<string, string>,
): Map<string, string> {
  const warnings = new Map<string, string>();
  const committedIds = new Set(committedNodes.map((node) => node.id));
  const rejectedCreateIds = new Set<string>();
  const activeCreateIds = new Set<string>();
  const activeDeleteIds = new Set<string>();

  for (const change of pendingChanges) {
    if (change.op === "create_node") {
      if (change.status === "rejected") {
        rejectedCreateIds.add(change.targetId);
      } else {
        activeCreateIds.add(change.targetId);
      }
    } else if (
      change.op === "delete_node" &&
      change.status !== "rejected"
    ) {
      activeDeleteIds.add(change.targetId);
    }
  }

  if (activeDeleteIds.size > 0) {
    let deleteChanged = true;
    while (deleteChanged) {
      deleteChanged = false;
      for (const node of committedNodes) {
        if (
          node.parentId &&
          activeDeleteIds.has(node.parentId) &&
          !activeDeleteIds.has(node.id)
        ) {
          activeDeleteIds.add(node.id);
          deleteChanged = true;
        }
      }
      for (const change of pendingChanges) {
        if (change.status === "rejected" || change.op !== "create_node") continue;
        const parentField = readRecordField(
          change.payload,
          "parentId",
          "parent_id",
        );
        const parentId = readTrimmedString(parentField.value);
        if (
          parentId &&
          activeDeleteIds.has(parentId) &&
          !activeDeleteIds.has(change.targetId)
        ) {
          activeDeleteIds.add(change.targetId);
          deleteChanged = true;
        }
      }
    }
  }

  const formatLabel = (id: string): string => {
    const name = nodeNameById.get(id);
    return name ? `"${name}"` : `"${id}"`;
  };

  const describeMissingEndpoint = (id: string | null): string | null => {
    if (!id) return "missing endpoint";
    if (
      rejectedCreateIds.has(id) &&
      !committedIds.has(id) &&
      !activeCreateIds.has(id)
    ) {
      return `${formatLabel(id)} creation is rejected`;
    }
    if (activeDeleteIds.has(id)) {
      return `${formatLabel(id)} is marked for deletion`;
    }
    if (!committedIds.has(id) && !activeCreateIds.has(id)) {
      return `${formatLabel(id)} does not exist`;
    }
    return null;
  };

  for (const change of pendingChanges) {
    if (change.status === "rejected") continue;

    if (change.op === "create_node") {
      const parentField = readRecordField(
        change.payload,
        "parentId",
        "parent_id",
      );
      const parentId = readTrimmedString(parentField.value);
      if (parentField.present && parentId) {
        const parentIssue = describeMissingEndpoint(parentId);
        if (parentIssue) {
          warnings.set(
            change.id,
            `Will be skipped on apply: parent ${parentIssue}.`,
          );
        }
      }
    } else if (change.op === "update_node") {
      const targetIssue = describeMissingEndpoint(change.targetId);
      if (targetIssue) {
        warnings.set(change.id, `Will be skipped on apply: ${targetIssue}.`);
        continue;
      }
      const parentField = readRecordField(
        change.payload,
        "parentId",
        "parent_id",
      );
      const parentId = readTrimmedString(parentField.value);
      if (parentField.present && parentId) {
        const parentIssue = describeMissingEndpoint(parentId);
        if (parentIssue) {
          warnings.set(
            change.id,
            `Will be skipped on apply: parent ${parentIssue}.`,
          );
        }
      }
    }
  }

  return warnings;
}

function compareTreeNodes(
  left: ChangeTreeNode,
  right: ChangeTreeNode,
): number {
  const nameDiff = left.name.localeCompare(right.name);
  if (nameDiff !== 0) return nameDiff;
  return left.nodeId.localeCompare(right.nodeId);
}

function resolveChangeParentId(
  nodeId: string,
  changes: PendingChange[],
  committedById: Map<string, GraphNode>,
): string | null {
  for (let i = changes.length - 1; i >= 0; i -= 1) {
    const change = changes[i];
    if (change.status === "rejected") continue;
    if (change.op === "create_node" || change.op === "update_node") {
      const parentField = readParentIdField(change.payload, false);
      if (parentField.present) return parentField.value;
    }
  }
  const committed = committedById.get(nodeId);
  if (committed) return committed.parentId;
  for (let i = changes.length - 1; i >= 0; i -= 1) {
    const change = changes[i];
    if (change.op === "create_node" || change.op === "update_node") {
      const parentField = readParentIdField(change.payload, false);
      if (parentField.present) return parentField.value;
    }
    const beforeParent = readParentIdField(change.before ?? null, false);
    if (beforeParent.present) return beforeParent.value;
  }
  return null;
}

function selectPrimaryChange(changes: PendingChange[]): PendingChange | null {
  if (changes.length === 0) return null;
  const createChange = changes.find((change) => change.op === "create_node");
  if (createChange) return createChange;
  const deleteChange = changes.find((change) => change.op === "delete_node");
  if (deleteChange) return deleteChange;
  return changes[0];
}

export function buildChangeTree(
  committedNodes: GraphNode[],
  nodeChanges: PendingChange[],
  nodeNameById: Map<string, string>,
): ChangeTree {
  if (nodeChanges.length === 0) {
    return {
      roots: [],
      hasRootBranches: false,
      hasNestedBranches: false,
      autoExpandSingleRoot: false,
    };
  }

  const committedById = new Map<string, GraphNode>();
  for (const node of committedNodes) {
    committedById.set(node.id, node);
  }

  const changesByNodeId = new Map<string, PendingChange[]>();
  for (const change of nodeChanges) {
    const bucket = changesByNodeId.get(change.targetId);
    if (bucket) {
      bucket.push(change);
    } else {
      changesByNodeId.set(change.targetId, [change]);
    }
  }

  const parentById = new Map<string, string | null>();
  const includedIds = new Set<string>();
  const queue = Array.from(changesByNodeId.keys());

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (includedIds.has(currentId)) continue;
    includedIds.add(currentId);
    const parentId = resolveChangeParentId(
      currentId,
      changesByNodeId.get(currentId) ?? [],
      committedById,
    );
    parentById.set(currentId, parentId);
    if (
      parentId &&
      parentId !== currentId &&
      !includedIds.has(parentId) &&
      (changesByNodeId.has(parentId) || committedById.has(parentId))
    ) {
      queue.push(parentId);
    }
  }

  const childrenIdsByParent = new Map<string, string[]>();
  const rawRootIds: string[] = [];

  for (const nodeId of includedIds) {
    const parentId = parentById.get(nodeId) ?? null;
    if (parentId && parentId !== nodeId && includedIds.has(parentId)) {
      const bucket = childrenIdsByParent.get(parentId);
      if (bucket) {
        bucket.push(nodeId);
      } else {
        childrenIdsByParent.set(parentId, [nodeId]);
      }
    } else {
      rawRootIds.push(nodeId);
    }
  }

  const buildNode = (
    nodeId: string,
    visited: ReadonlySet<string>,
  ): ChangeTreeNode => {
    const nextVisited = new Set(visited);
    nextVisited.add(nodeId);

    const selfChanges = changesByNodeId.get(nodeId) ?? [];
    const primaryChange = selectPrimaryChange(selfChanges);
    const childIds = (childrenIdsByParent.get(nodeId) ?? []).filter(
      (childId) => !nextVisited.has(childId),
    );
    const children = childIds
      .map((childId) => buildNode(childId, nextVisited))
      .sort(compareTreeNodes);

    const pendingChangeIds: string[] = [];
    const rejectedChangeIds: string[] = [];
    const allChangeIds: string[] = [];

    for (const change of selfChanges) {
      allChangeIds.push(change.id);
      if (change.status === "rejected") {
        rejectedChangeIds.push(change.id);
      } else {
        pendingChangeIds.push(change.id);
      }
    }
    for (const child of children) {
      for (const id of child.pendingChangeIds) pendingChangeIds.push(id);
      for (const id of child.rejectedChangeIds) rejectedChangeIds.push(id);
      for (const id of child.allChangeIds) allChangeIds.push(id);
    }

    const name =
      (primaryChange ? readTrimmedString(primaryChange.payload.name) : null) ??
      (primaryChange
        ? readTrimmedString(primaryChange.before?.name)
        : null) ??
      nodeNameById.get(nodeId) ??
      nodeId;

    return {
      nodeId,
      name,
      parentId: parentById.get(nodeId) ?? null,
      selfChanges,
      primaryChange,
      children,
      pendingChangeIds,
      rejectedChangeIds,
      allChangeIds,
      isAllRejected:
        allChangeIds.length > 0 && pendingChangeIds.length === 0,
    };
  };

  const roots: ChangeTreeNode[] = [];
  for (const rootId of rawRootIds) {
    const built = buildNode(rootId, new Set());
    if (built.selfChanges.length === 0 && built.parentId === null) {
      for (const child of built.children) {
        roots.push(child);
      }
    } else {
      roots.push(built);
    }
  }

  roots.sort((left, right) => {
    const leftIsTrueRoot = left.parentId === null ? 0 : 1;
    const rightIsTrueRoot = right.parentId === null ? 0 : 1;
    if (leftIsTrueRoot !== rightIsTrueRoot) {
      return leftIsTrueRoot - rightIsTrueRoot;
    }
    return compareTreeNodes(left, right);
  });

  const hasRootBranches = roots.some((root) => root.children.length > 0);
  let hasNestedBranches = false;
  const stack: Array<{ node: ChangeTreeNode; depth: number }> = roots.map(
    (node) => ({ node, depth: 0 }),
  );
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth >= 1 && current.node.children.length > 0) {
      hasNestedBranches = true;
      break;
    }
    for (const child of current.node.children) {
      stack.push({ node: child, depth: current.depth + 1 });
    }
  }

  return {
    roots,
    hasRootBranches,
    hasNestedBranches,
    autoExpandSingleRoot: roots.length === 1 && hasNestedBranches,
  };
}
