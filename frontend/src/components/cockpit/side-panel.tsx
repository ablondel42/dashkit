/** Left-hand collapsible cockpit panel displaying Nodes or Diff content. */

import { NodeInspector } from "@/components/cockpit/node-inspector";
import { ReviewDiffPanel } from "@/components/cockpit/review-diff-panel";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";

/** Render the active Nodes inspector or Diff review pane under a single-line header. */
export function SidePanel() {
  const activeTab = useCockpitStore((state) => state.activeTab);

  return (
    <aside
      aria-label="Cockpit inspector and review panel"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-card text-card-foreground"
    >
      <div className="flex min-h-12.25 shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2">
        <h2 className="text-sm font-semibold text-foreground">
          {activeTab === "inspector" ? "Nodes" : "Changes"}
        </h2>
      </div>

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden",
          activeTab !== "inspector" && "hidden",
        )}
      >
        <NodeInspector />
      </div>

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden",
          activeTab !== "review" && "hidden",
        )}
      >
        <ReviewDiffPanel />
      </div>
    </aside>
  );
}
