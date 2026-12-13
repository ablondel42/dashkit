import { Menubar } from "@base-ui/react/menubar";
import { DiagramViewSelector } from "@/components/cockpit/diagram-view-selector";
import { ProjectSelector } from "@/components/cockpit/project-selector";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { WorkspacePanelId } from "@/types/store";

function PanelToggleIcon({
  panel,
  open,
}: {
  panel: WorkspacePanelId;
  open: boolean;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-4"
      aria-hidden="true"
    >
      <rect
        x="3"
        y="3"
        width="18"
        height="18"
        rx="2.5"
      />
      {panel === "left" && (
        <>
          {open && (
            <path
              d="M5.5 3H9.5V21H5.5A2.5 2.5 0 0 1 3 18.5V5.5A2.5 2.5 0 0 1 5.5 3Z"
              fill="currentColor"
              stroke="none"
            />
          )}
          <path d="M9.5 3v18" />
        </>
      )}
      {panel === "bottom" && (
        <>
          {open && (
            <path
              d="M3 14.5H21V18.5A2.5 2.5 0 0 1 18.5 21H5.5A2.5 2.5 0 0 1 3 18.5V14.5Z"
              fill="currentColor"
              stroke="none"
            />
          )}
          <path d="M3 14.5h18" />
        </>
      )}
      {panel === "right" && (
        <>
          {open && (
            <path
              d="M14.5 3H18.5A2.5 2.5 0 0 1 21 5.5V18.5A2.5 2.5 0 0 1 18.5 21H14.5V3Z"
              fill="currentColor"
              stroke="none"
            />
          )}
          <path d="M14.5 3v18" />
        </>
      )}
    </svg>
  );
}

export function ProjectHeader() {
  const leftPanelOpen = useCockpitStore((state) => state.leftPanelOpen);
  const bottomPanelOpen = useCockpitStore((state) => state.bottomPanelOpen);
  const rightPanelOpen = useCockpitStore((state) => state.rightPanelOpen);
  const requestTogglePanel = useCockpitStore(
    (state) => state.requestTogglePanel,
  );

  const panelToggles: Array<{
    panel: WorkspacePanelId;
    open: boolean;
    label: string;
  }> = [
    {
      panel: "left",
      open: leftPanelOpen,
      label: leftPanelOpen ? "Hide inspector panel" : "Show inspector panel",
    },
    {
      panel: "bottom",
      open: bottomPanelOpen,
      label: bottomPanelOpen ? "Hide bottom panel" : "Show bottom panel",
    },
    {
      panel: "right",
      open: rightPanelOpen,
      label: rightPanelOpen ? "Hide agent panel" : "Show agent panel",
    },
  ];

  return (
    <header className="flex h-9 shrink-0 items-center justify-between border-b bg-card/80 px-2 backdrop-blur">
      <Menubar className="flex items-center gap-0.5">
        <ProjectSelector />
        <DiagramViewSelector />
      </Menubar>
      <div
        className="flex items-center gap-0.5"
        role="group"
        aria-label="Toggle workspace panels"
      >
        {panelToggles.map(({ panel, open, label }) => (
          <Button
            key={panel}
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-pressed={open}
            aria-label={label}
            title={label}
            onClick={() => requestTogglePanel(panel)}
            className={cn(
              open
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <PanelToggleIcon panel={panel} open={open} />
          </Button>
        ))}
      </div>
    </header>
  );
}
