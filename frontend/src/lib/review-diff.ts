/** Pure helpers computing staged field diffs, operation badges, and skip dependency warnings. */

import {
  readRecordField,
  readStringArray,
  readTrimmedString,
} from "@/lib/payload";
import type { GraphNode, StagedChange, StagedOp } from "@/types/cockpit";
import type { FieldDiffEntry, OpBadgeMeta } from "@/types/review";

/** Format a node reference ID with its human-readable name when known. */
export function formatNodeReference(
  nodeId: unknown,
  nodeNameById: Map<string, string>,
): string {
  const id = readTrimmedString(nodeId);
  if (!id) return "(none)";
  const name = nodeNameById.get(id);
  return name && name !== id ? `${name} (${id})` : id;
}

/** Format a before/after field value from a staged node diff into readable text. */
export function formatDiffValue(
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

/** Compute ordered before/after diff rows for a staged update_node change. */
export function computeUpdateDiffs(
  change: StagedChange,
  nodeNameById: Map<string, string>,
): FieldDiffEntry[] {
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

  const entries: FieldDiffEntry[] = [];
  for (const spec of specs) {
    const afterField = readRecordField(change.payload, spec.key, spec.snakeKey);
    if (!afterField.present) continue;
    const beforeField = readRecordField(change.before, spec.key, spec.snakeKey);
    const beforeText = formatDiffValue(
      spec.key,
      beforeField.value,
      nodeNameById,
    );
    const afterText = formatDiffValue(spec.key, afterField.value, nodeNameById);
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

/** Return badge label and theme classes for a staged operation kind. */
export function getOpBadgeMeta(op: StagedOp): OpBadgeMeta {
  switch (op) {
    case "create_node":
      return {
        label: "+ Node",
        className:
          "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      };
    case "update_node":
      return {
        label: "~ Node",
        className:
          "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      };
    case "delete_node":
      return {
        label: "- Node",
        className: "border-destructive/30 bg-destructive/10 text-destructive",
      };
    case "create_edge":
      return {
        label: "+ Edge",
        className:
          "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
      };
    case "delete_edge":
      return {
        label: "- Edge",
        className: "border-destructive/30 bg-destructive/10 text-destructive",
      };
  }
}

/** Detect staged changes that will be skipped when applied due to missing or rejected dependencies. */
export function computeDependencyWarnings(
  committedNodes: GraphNode[],
  stagedChanges: StagedChange[],
  nodeNameById: Map<string, string>,
): Map<string, string> {
  const warnings = new Map<string, string>();
  const committedIds = new Set(committedNodes.map((node) => node.id));
  const rejectedCreateIds = new Set<string>();
  const activeCreateIds = new Set<string>();
  const activeDeleteIds = new Set<string>();

  for (const change of stagedChanges) {
    if (change.op === "create_node") {
      if (change.status === "rejected") {
        rejectedCreateIds.add(change.targetId);
      } else {
        activeCreateIds.add(change.targetId);
      }
    } else if (
      change.op === "delete_node" &&
      change.status !== "rejected" &&
      change.targetId !== "system"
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
          node.id !== "system" &&
          node.parentId &&
          activeDeleteIds.has(node.parentId) &&
          !activeDeleteIds.has(node.id)
        ) {
          activeDeleteIds.add(node.id);
          deleteChanged = true;
        }
      }
      for (const change of stagedChanges) {
        if (change.status === "rejected" || change.op !== "create_node") continue;
        const parentField = readRecordField(
          change.payload,
          "parentId",
          "parent_id",
        );
        const parentId = readTrimmedString(parentField.value);
        if (
          change.targetId !== "system" &&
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
    return name && name !== id ? `"${name}" (${id})` : `"${id}"`;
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
      return `${formatLabel(id)} is staged for deletion`;
    }
    if (!committedIds.has(id) && !activeCreateIds.has(id)) {
      return `${formatLabel(id)} does not exist`;
    }
    return null;
  };

  for (const change of stagedChanges) {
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
    } else if (change.op === "delete_node" && change.targetId === "system") {
      warnings.set(
        change.id,
        'Will be skipped on apply: root "system" node cannot be deleted.',
      );
    }
  }

  return warnings;
}
