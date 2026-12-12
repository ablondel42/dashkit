/** Hook that coalesces live-generation staged graph bursts into smooth visual waves. */

import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import {
  GENERATION_BURST_COALESCE_MS,
  GENERATION_WAVE_INTERVAL_MS,
} from "@/constants/layout";
import type { DiagramViewId, StagedChange } from "@/types/cockpit";

interface UseGenerationSnapshotOptions {
  activeProjectId: string | null;
  diagramView: DiagramViewId;
  architectureFocusNodeId: string | null;
  projectStaged: StagedChange[] | undefined;
  runningNodeIds: Record<string, boolean>;
}

/** Return throttled staged changes during active agent turns alongside wave refs. */
export function useGenerationSnapshot({
  activeProjectId,
  diagramView,
  architectureFocusNodeId,
  projectStaged,
  runningNodeIds,
}: UseGenerationSnapshotOptions): {
  effectiveStaged: StagedChange[] | undefined;
  isGeneratingRef: RefObject<boolean>;
  pendingFinalGenerationWaveRef: RefObject<boolean>;
} {
  const isGenerating = Object.values(runningNodeIds).some(Boolean);
  const stagedScope = `${activeProjectId ?? ""}:${diagramView}:${architectureFocusNodeId ?? "__root__"}`;

  const [generationSnapshot, setGenerationSnapshot] = useState<{
    scope: string;
    isGenerating: boolean;
    staged: StagedChange[] | undefined;
  }>({
    scope: stagedScope,
    isGenerating: false,
    staged: undefined,
  });

  if (
    isGenerating &&
    (!generationSnapshot.isGenerating ||
      generationSnapshot.scope !== stagedScope)
  ) {
    setGenerationSnapshot({
      scope: stagedScope,
      isGenerating: true,
      staged: projectStaged,
    });
  } else if (!isGenerating && generationSnapshot.isGenerating) {
    setGenerationSnapshot({
      scope: stagedScope,
      isGenerating: false,
      staged: undefined,
    });
  }

  const latestStagedRef = useRef(projectStaged);
  const batchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastBatchFlushAtRef = useRef(0);
  const prevGeneratingScopeRef = useRef<string | null>(null);
  const isGeneratingRef = useRef(isGenerating);
  const pendingFinalGenerationWaveRef = useRef(false);

  useEffect(() => {
    return () => {
      if (batchTimerRef.current !== null) {
        clearTimeout(batchTimerRef.current);
        batchTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    latestStagedRef.current = projectStaged;
    isGeneratingRef.current = isGenerating;

    if (!isGenerating) {
      if (batchTimerRef.current !== null) {
        clearTimeout(batchTimerRef.current);
        batchTimerRef.current = null;
        pendingFinalGenerationWaveRef.current = true;
      }
      prevGeneratingScopeRef.current = null;
      return;
    }

    if (prevGeneratingScopeRef.current !== stagedScope) {
      if (batchTimerRef.current !== null) {
        clearTimeout(batchTimerRef.current);
        batchTimerRef.current = null;
      }
      prevGeneratingScopeRef.current = stagedScope;
      lastBatchFlushAtRef.current = performance.now();
      return;
    }

    if (batchTimerRef.current === null) {
      const elapsed = performance.now() - lastBatchFlushAtRef.current;
      const waitMs = Math.max(
        GENERATION_BURST_COALESCE_MS,
        GENERATION_WAVE_INTERVAL_MS - elapsed,
      );
      batchTimerRef.current = setTimeout(() => {
        batchTimerRef.current = null;
        lastBatchFlushAtRef.current = performance.now();
        setGenerationSnapshot({
          scope: stagedScope,
          isGenerating: true,
          staged: latestStagedRef.current,
        });
      }, waitMs);
    }
  }, [isGenerating, stagedScope, projectStaged]);

  const effectiveStaged =
    isGenerating &&
    generationSnapshot.isGenerating &&
    generationSnapshot.scope === stagedScope
      ? generationSnapshot.staged
      : projectStaged;

  return {
    effectiveStaged,
    isGeneratingRef,
    pendingFinalGenerationWaveRef,
  };
}
