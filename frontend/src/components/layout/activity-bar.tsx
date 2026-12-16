import { useMemo } from "react";
import { Bot, Component, GitBranch, GraphPath } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { isNodeChange } from "@/lib/changes";
import { cn } from "@/lib/utils";
import { useWorkspaceStore } from "@/store/use-workspace-store";
import type { SidebarTab } from "@/types/store";

interface ActivityBarItem {
  id: SidebarTab;
  label: string;
  icon: LucideIcon;
}

const ACTIVITY_ITEMS: ActivityBarItem[] = [
  { id: "hierarchy", label: "Components", icon: Component },
  { id: "connections", label: "Connections", icon: GraphPath },
  { id: "changes", label: "Changes", icon: GitBranch },
  { id: "agents", label: "Agents", icon: Bot },
];

interface ActivityBarProps {
  activeTab: SidebarTab;
  leftPanelOpen: boolean;
  onSelectTab: (tab: SidebarTab) => void;
}

export function ActivityBar({
  activeTab,
  leftPanelOpen,
  onSelectTab,
}: ActivityBarProps) {
  const stagedChanges = useWorkspaceStore(
    (state) => state.activeProject?.pendingChanges,
  );

  const pendingCount = useMemo(() => {
    let pending = 0;
    for (const change of stagedChanges ?? []) {
      if (!isNodeChange(change)) continue;
      if (change.status !== "rejected") pending += 1;
    }
    return pending;
  }, [stagedChanges]);

  return (
    <nav
      aria-label="Left panel views"
      className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-border bg-card py-2 text-card-foreground"
    >
      <TooltipProvider delay={250}>
        {ACTIVITY_ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = leftPanelOpen && activeTab === id;
          const showBadge = id === "changes" && pendingCount > 0;
          const tooltipLabel = showBadge
            ? `${label} (${pendingCount} pending)`
            : label;

          return (
            <Tooltip key={id}>
              <TooltipTrigger
                type="button"
                aria-label={tooltipLabel}
                aria-pressed={isActive}
                onClick={() => onSelectTab(id)}
                className={cn(
                  "relative flex size-10 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  isActive
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <Icon className="size-6" aria-hidden="true" />
                {showBadge && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-0.5 bottom-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[10px] font-semibold leading-none text-white shadow-xs ring-2 ring-card dark:bg-blue-500"
                  >
                    {pendingCount > 99 ? "99+" : pendingCount}
                  </span>
                )}
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={8}>
                {tooltipLabel}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </TooltipProvider>
    </nav>
  );
}
