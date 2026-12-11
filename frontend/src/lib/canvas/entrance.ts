/** Pure entrance schedule tracking and viewport bound key helpers for Architecture view. */

import type { InternalNode } from "@xyflow/react";
import type {
  ArchEntranceCommit,
  ArchEntranceEntry,
  ArchEntranceTracker,
  CockpitCanvasNode,
} from "@/types/canvas";
import type { SatelliteEntranceSchedule, ViewportBounds } from "@/types/layout";

const SETTLED_ENTRANCE_SCHEDULE: SatelliteEntranceSchedule = {
  nodeDelayMs: 0,
  nodeDurationMs: 180,
};

/** Preserve still-running or already-settled ring and satellite entrance schedules for an active scope. */
export function extractPreservedArchSchedules(
  tracker: ArchEntranceTracker | null,
  scopeKey: string,
  nowMs: number,
): {
  isSameScope: boolean;
  parentRemainingVisibleMsById: Map<string, number>;
  preservedRingSchedules: Map<string, SatelliteEntranceSchedule>;
  preservedSatelliteSchedules: Map<string, SatelliteEntranceSchedule>;
} {
  const isSameScope = tracker !== null && tracker.scopeKey === scopeKey;
  const parentRemainingVisibleMsById = new Map<string, number>();
  const preservedRingSchedules = new Map<string, SatelliteEntranceSchedule>();
  const preservedSatelliteSchedules = new Map<
    string,
    SatelliteEntranceSchedule
  >();

  if (!isSameScope) {
    return {
      isSameScope,
      parentRemainingVisibleMsById,
      preservedRingSchedules,
      preservedSatelliteSchedules,
    };
  }

  for (const [parentId, visibleAtMs] of tracker.parentVisibleAtById) {
    parentRemainingVisibleMsById.set(
      parentId,
      Math.max(0, Math.round(visibleAtMs - nowMs)),
    );
  }
  for (const [ringId, entry] of tracker.ringEntriesById) {
    preservedRingSchedules.set(
      ringId,
      nowMs < entry.completedAtMs + 150
        ? entry.schedule
        : SETTLED_ENTRANCE_SCHEDULE,
    );
  }
  for (const [satId, entry] of tracker.satelliteEntriesById) {
    preservedSatelliteSchedules.set(
      satId,
      nowMs < entry.completedAtMs + 150
        ? entry.schedule
        : SETTLED_ENTRANCE_SCHEDULE,
    );
  }

  return {
    isSameScope,
    parentRemainingVisibleMsById,
    preservedRingSchedules,
    preservedSatelliteSchedules,
  };
}

/** Build entrance completion entries from computed schedules, optionally keeping prior entries. */
function buildEntranceEntryMap(
  schedulesById: Map<string, SatelliteEntranceSchedule>,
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

/** Create a fresh entrance tracker once an Architecture scope finishes initial DOM measurement. */
export function createArchEntranceTracker(
  commit: ArchEntranceCommit,
  nowMs: number,
): ArchEntranceTracker {
  const nextParentVisibleAtById = new Map<string, number>();
  for (const [parentId, durationMs] of commit.parentVisibleDurationById) {
    nextParentVisibleAtById.set(parentId, nowMs + durationMs);
  }

  return {
    scopeKey: commit.scopeKey,
    parentVisibleAtById: nextParentVisibleAtById,
    ringEntriesById: buildEntranceEntryMap(commit.ringSchedulesById, nowMs),
    satelliteEntriesById: buildEntranceEntryMap(
      commit.satelliteSchedulesById,
      nowMs,
    ),
  };
}

/** Merge newly staged nodes/satellites into an active same-scope entrance tracker. */
export function mergeArchEntranceTracker(
  prev: ArchEntranceTracker,
  commit: ArchEntranceCommit,
  nowMs: number,
): ArchEntranceTracker {
  const nextParentVisibleAtById = new Map<string, number>();
  for (const [parentId, durationMs] of commit.parentVisibleDurationById) {
    const existingVisibleAt = prev.parentVisibleAtById.get(parentId);
    nextParentVisibleAtById.set(
      parentId,
      existingVisibleAt !== undefined ? existingVisibleAt : nowMs + durationMs,
    );
  }

  return {
    scopeKey: commit.scopeKey,
    parentVisibleAtById: nextParentVisibleAtById,
    ringEntriesById: buildEntranceEntryMap(
      commit.ringSchedulesById,
      nowMs,
      prev.ringEntriesById,
    ),
    satelliteEntriesById: buildEntranceEntryMap(
      commit.satelliteSchedulesById,
      nowMs,
      prev.satelliteEntriesById,
    ),
  };
}

/** Serialize viewport bounds into a rounded key for same-scope auto-fit deduplication. */
export function formatViewportBoundsKey(bounds: ViewportBounds): string {
  return `${Math.round(bounds.x)},${Math.round(bounds.y)},${Math.round(bounds.width)},${Math.round(bounds.height)}`;
}

/** Rehydrate live measured dimensions on same-scope updates so React Flow retains handleBounds. */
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

    const measured = { width, height };
    if (node.type === "miniSatellite") {
      return { ...node, measured };
    }
    return { ...node, measured };
  });
}
