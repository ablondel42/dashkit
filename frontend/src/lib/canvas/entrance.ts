import type { InternalNode } from "@xyflow/react";
import type {
  ArchEntranceCommit,
  ArchEntranceEntry,
  ArchEntranceTracker,
  CockpitCanvasNode,
} from "@/types/canvas";
import type { NodeEntranceSchedule, ViewportBounds } from "@/types/layout";

const SETTLED_ENTRANCE_SCHEDULE: NodeEntranceSchedule = {
  nodeDelayMs: 0,
  nodeDurationMs: 180,
};

export function extractPreservedArchSchedules(
  tracker: ArchEntranceTracker | null,
  scopeKey: string,
  nowMs: number,
): {
  isSameScope: boolean;
  preservedRingSchedules: Map<string, NodeEntranceSchedule>;
} {
  const isSameScope = tracker !== null && tracker.scopeKey === scopeKey;
  const preservedRingSchedules = new Map<string, NodeEntranceSchedule>();

  if (!isSameScope) {
    return {
      isSameScope,
      preservedRingSchedules,
    };
  }

  for (const [ringId, entry] of tracker.ringEntriesById) {
    preservedRingSchedules.set(
      ringId,
      nowMs < entry.completedAtMs + 150
        ? entry.schedule
        : SETTLED_ENTRANCE_SCHEDULE,
    );
  }

  return {
    isSameScope,
    preservedRingSchedules,
  };
}

function buildEntranceEntryMap(
  schedulesById: Map<string, NodeEntranceSchedule>,
  nowMs: number,
  existingById?: Map<string, ArchEntranceEntry>,
): Map<string, ArchEntranceEntry> {
  const nextEntries = new Map<string, ArchEntranceEntry>();
  for (const [id, schedule] of schedulesById) {
    const existingEntry = existingById?.get(id);
    nextEntries.set(
      id,
      existingEntry ?? {
        schedule,
        completedAtMs: nowMs + schedule.nodeDelayMs + schedule.nodeDurationMs,
      },
    );
  }
  return nextEntries;
}

export function createArchEntranceTracker(
  commit: ArchEntranceCommit,
  nowMs: number,
): ArchEntranceTracker {
  return {
    scopeKey: commit.scopeKey,
    ringEntriesById: buildEntranceEntryMap(commit.ringSchedulesById, nowMs),
  };
}

export function mergeArchEntranceTracker(
  prev: ArchEntranceTracker,
  commit: ArchEntranceCommit,
  nowMs: number,
): ArchEntranceTracker {
  return {
    scopeKey: commit.scopeKey,
    ringEntriesById: buildEntranceEntryMap(
      commit.ringSchedulesById,
      nowMs,
      prev.ringEntriesById,
    ),
  };
}

export function formatViewportBoundsKey(bounds: ViewportBounds): string {
  return `${Math.round(bounds.x)},${Math.round(bounds.y)},${Math.round(bounds.width)},${Math.round(bounds.height)}`;
}

export function preserveInitializedNodeMeasurements(
  nodes: CockpitCanvasNode[],
  nodeLookup: ReadonlyMap<string, InternalNode>,
  isSameScope: boolean,
): CockpitCanvasNode[] {
  if (!isSameScope) {
    return nodes;
  }

  return nodes.map((node) => {
    const internal = nodeLookup.get(node.id);
    if (
      !internal ||
      internal.type !== node.type ||
      internal.internals.handleBounds === undefined
    ) {
      return node;
    }

    const width = internal.measured?.width;
    const height = internal.measured?.height;
    if (
      width === undefined ||
      height === undefined ||
      width <= 0 ||
      height <= 0
    ) {
      return node;
    }

    return { ...node, measured: { width, height } };
  });
}
