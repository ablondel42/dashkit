/** Vertical left-edge Activity Bar rail switching and toggling left panel views. */

import { useMemo } from "react";
import { Box, GitBranch, Waypoints } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { isNodeStagedChange } from "@/lib/staging";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { CockpitTab } from "@/types/cockpit";

interface ActivityBarItem {
  id: CockpitTab;
  label: string;
  icon: LucideIcon;
}

const ACTIVITY_ITEMS: ActivityBarItem[] = [
  { id: "inspector", label: "Components", icon: Box },
  { id: "connections", label: "Connections", icon: Waypoints },
  { id: "review", label: "Changes", icon: GitBranch },
];

interface ActivityBarProps {
  activeTab: CockpitTab;
  leftPanelOpen: boolean;
  onSelectTab: (tab: CockpitTab) => void;
}

/** Render the always-visible left Activity Bar with Nodes, Connections, and Changes triggers. */
export function ActivityBar({
  activeTab,
  leftPanelOpen,
  onSelectTab,
}: ActivityBarProps) {
  const stagedChanges = useCockpitStore(
    (state) => state.activeProject?.stagedChanges,
  );

  const pendingCount = useMemo(() => {
    let pending = 0;
    for (const change of stagedChanges ?? []) {
      if (!isNodeStagedChange(change)) continue;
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
          const showBadge = id === "review" && pendingCount > 0;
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
                  "relative flex size-9 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  isActive
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <Icon className="size-5" aria-hidden="true" />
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
