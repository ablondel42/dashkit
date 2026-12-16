import { AgentsPanel } from "@/components/agents/agents-panel";
import { ConnectionsPanel } from "@/components/connections/connections-panel";
import { HierarchyPanel } from "@/components/hierarchy/hierarchy-panel";
import { CanvasMenu } from "@/components/canvas/canvas-menu";
import { ChangesPanel } from "@/components/changes/changes-panel";
import { cn } from "@/lib/utils";
import { useWorkspaceStore } from "@/store/use-workspace-store";
import type { SidebarTab } from "@/types/store";

const TAB_TITLES: Record<Exclude<SidebarTab, "changes" | "agents">, string> = {
  hierarchy: "Components",
  connections: "Connections",
};

export function SidePanel() {
  const activeTab = useWorkspaceStore((state) => state.activeTab);

  return (
    <aside
      aria-label="Workspace side panel"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-card text-card-foreground"
    >
      {activeTab !== "changes" && activeTab !== "agents" && (
        <div className="flex min-h-12.25 shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2">
          <h2 className="text-sm font-semibold text-foreground">
            {TAB_TITLES[activeTab]}
          </h2>
          <CanvasMenu
            view={activeTab === "connections" ? "connections" : "hierarchy"}
          />
        </div>
      )}

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden",
          activeTab !== "hierarchy" && "hidden",
        )}
      >
        <HierarchyPanel />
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
          activeTab !== "changes" && "hidden",
        )}
      >
        <ChangesPanel />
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
