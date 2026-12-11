/** Collapsible right-hand cockpit side panel hosting Node Inspector and Review Diff tabs. */

import { useMemo } from "react";
import {
  GitCompareArrows,
  PanelRightClose,
  SlidersHorizontal,
} from "lucide-react";
import { NodeInspector } from "@/components/cockpit/node-inspector";
import { ReviewDiffPanel } from "@/components/cockpit/review-diff-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isNodeStagedChange } from "@/lib/staging";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";

/**
 * Right-hand collapsible side panel switching between Node Inspector and Pre-Canvas Review Diff.
 */
export function SidePanel() {
  const sidePanelOpen = useCockpitStore((state) => state.sidePanelOpen);
  const setSidePanelOpen = useCockpitStore((state) => state.setSidePanelOpen);
  const activeTab = useCockpitStore((state) => state.activeTab);
  const setActiveTab = useCockpitStore((state) => state.setActiveTab);
  const stagedChanges = useCockpitStore(
    (state) => state.activeProject?.stagedChanges,
  );

  const { pendingCount, acceptedCount } = useMemo(() => {
    let pending = 0;
    let accepted = 0;
    for (const change of stagedChanges ?? []) {
      if (!isNodeStagedChange(change)) continue;
      if (change.status === "pending") pending += 1;
      else if (change.status === "accepted") accepted += 1;
    }
    return { pendingCount: pending, acceptedCount: accepted };
  }, [stagedChanges]);

  if (!sidePanelOpen) {
    return null;
  }

  const handleTabChange = (value: unknown): void => {
    if (value === "inspector" || value === "review") {
      setActiveTab(value);
    }
  };

  const badgeCount = pendingCount > 0 ? pendingCount : acceptedCount;

  return (
    <aside
      aria-label="Cockpit inspector and review panel"
      className="flex h-full min-h-0 w-[400px] shrink-0 flex-col overflow-hidden border-l border-border bg-card text-card-foreground"
    >
      <Tabs
        value={activeTab}
        onValueChange={handleTabChange}
        className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
          <TabsList className="grid flex-1 grid-cols-2">
            <TabsTrigger value="inspector" className="gap-1.5 text-xs">
              <SlidersHorizontal className="size-3.5" />
              <span>Node Inspector</span>
            </TabsTrigger>

            <TabsTrigger value="review" className="gap-1.5 text-xs">
              <GitCompareArrows className="size-3.5" />
              <span>Review Diff</span>
              <Badge
                variant={pendingCount > 0 ? "default" : "secondary"}
                className={cn(
                  "h-4 min-w-4 px-1 text-[10px] leading-none",
                  pendingCount > 0 &&
                    "bg-amber-500 text-white dark:bg-amber-400 dark:text-zinc-950",
                  pendingCount === 0 &&
                    acceptedCount > 0 &&
                    "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                )}
                title={
                  pendingCount > 0
                    ? `${pendingCount} pending staged change${pendingCount === 1 ? "" : "s"}`
                    : acceptedCount > 0
                      ? `${acceptedCount} accepted change${acceptedCount === 1 ? "" : "s"} ready to apply`
                      : "No pending staged changes"
                }
              >
                {badgeCount}
              </Badge>
            </TabsTrigger>
          </TabsList>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => setSidePanelOpen(false)}
            aria-label="Close side panel"
            title="Collapse side panel"
          >
            <PanelRightClose className="size-4" />
          </Button>
        </div>

        <TabsContent
          value="inspector"
          className="flex min-h-0 flex-1 flex-col overflow-hidden [&[hidden]]:hidden"
        >
          <NodeInspector />
        </TabsContent>

        <TabsContent
          value="review"
          className="flex min-h-0 flex-1 flex-col overflow-hidden [&[hidden]]:hidden"
        >
          <ReviewDiffPanel />
        </TabsContent>
      </Tabs>
    </aside>
  );
}
