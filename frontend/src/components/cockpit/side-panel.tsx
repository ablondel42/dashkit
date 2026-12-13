import { AgentsPanel } from "@/components/cockpit/agents/agents-panel";
import { ConnectionsPanel } from "@/components/cockpit/connections-panel";
import { NodeInspector } from "@/components/cockpit/node-inspector";
import { PanelChartMenu } from "@/components/cockpit/panel-chart-menu";
import { ReviewDiffPanel } from "@/components/cockpit/review-diff-panel";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { CockpitTab } from "@/types/cockpit";

const TAB_TITLES: Record<Exclude<CockpitTab, "review" | "agents">, string> = {
  inspector: "Components",
  connections: "Connections",
};

export function SidePanel() {
  const activeTab = useCockpitStore((state) => state.activeTab);

  return (
    <aside
      aria-label="Cockpit inspector, connections, and review panel"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-card text-card-foreground"
    >
      {activeTab !== "review" && activeTab !== "agents" && (
        <div className="flex min-h-12.25 shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2">
          <h2 className="text-sm font-semibold text-foreground">
            {TAB_TITLES[activeTab]}
          </h2>
          <PanelChartMenu
            view={activeTab === "connections" ? "graph" : "architecture"}
          />
        </div>
      )}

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
          activeTab !== "connections" && "hidden",
        )}
      >
        <ConnectionsPanel />
      </div>

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden",
          activeTab !== "review" && "hidden",
        )}
      >
        <ReviewDiffPanel />
      </div>

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden",
          activeTab !== "agents" && "hidden",
        )}
      >
        <AgentsPanel />
      </div>
    </aside>
  );
}
