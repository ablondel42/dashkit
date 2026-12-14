import { Check, SlidersHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { DiagramViewId } from "@/types/cockpit";

interface CanvasMenuProps {
  view: DiagramViewId;
}

export function CanvasMenu({ view }: CanvasMenuProps) {
  const activeProjectId = useCockpitStore(
    (state) => state.activeProject?.id ?? null,
  );
  const layoutMode = useCockpitStore((state) =>
    view === "architecture" ? state.componentsLayoutMode : state.flowLayoutMode,
  );
  const layoutDirection = useCockpitStore((state) =>
    view === "architecture"
      ? state.componentsLayoutDirection
      : state.flowLayoutDirection,
  );
  const setLayoutMode = useCockpitStore((state) =>
    view === "architecture"
      ? state.setComponentsLayoutMode
      : state.setFlowLayoutMode,
  );
  const setLayoutDirection = useCockpitStore((state) =>
    view === "architecture"
      ? state.setComponentsLayoutDirection
      : state.setFlowLayoutDirection,
  );
  const showFlowArrowheads = useCockpitStore(
    (state) => state.showFlowArrowheads,
  );
  const showFlowEdgeLabels = useCockpitStore(
    (state) => state.showFlowEdgeLabels,
  );
  const setShowFlowArrowheads = useCockpitStore(
    (state) => state.setShowFlowArrowheads,
  );
  const setShowFlowEdgeLabels = useCockpitStore(
    (state) => state.setShowFlowEdgeLabels,
  );

  const handleSelectRadial = (): void => {
    setLayoutMode("radial");
  };

  const handleSelectTree = (): void => {
    setLayoutMode("tree");
  };

  const handleSelectDown = (): void => {
    setLayoutDirection("DOWN");
  };

  const handleSelectRight = (): void => {
    setLayoutDirection("RIGHT");
  };

  const handleToggleArrowheads = (): void => {
    setShowFlowArrowheads(!showFlowArrowheads);
  };

  const handleToggleLabels = (): void => {
    setShowFlowEdgeLabels(!showFlowEdgeLabels);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        type="button"
        disabled={activeProjectId === null}
        aria-label={
          view === "architecture"
            ? "Components chart options"
            : "Connections chart options"
        }
        title="Chart options"
        className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <SlidersHorizontal
          className="size-4"
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        side="bottom"
        sideOffset={6}
        className="w-48"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel>Layout</DropdownMenuLabel>
          <DropdownMenuItem
            onClick={handleSelectRadial}
            className="gap-2 rounded-sm"
          >
            <Check
              className={cn(
                "size-3.5 shrink-0",
                layoutMode === "radial" ? "opacity-100" : "opacity-0",
              )}
            />
            <span>Radial</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={handleSelectTree}
            className="gap-2 rounded-sm"
          >
            <Check
              className={cn(
                "size-3.5 shrink-0",
                layoutMode === "tree" ? "opacity-100" : "opacity-0",
              )}
            />
            <span>Tree</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />

        <DropdownMenuGroup>
          <DropdownMenuLabel>Direction</DropdownMenuLabel>
          <DropdownMenuItem
            disabled={layoutMode !== "tree"}
            onClick={handleSelectDown}
            className="gap-2 rounded-sm"
          >
            <Check
              className={cn(
                "size-3.5 shrink-0",
                layoutMode === "tree" && layoutDirection === "DOWN"
                  ? "opacity-100"
                  : "opacity-0",
              )}
            />
            <span>Top-to-Bottom</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={layoutMode !== "tree"}
            onClick={handleSelectRight}
            className="gap-2 rounded-sm"
          >
            <Check
              className={cn(
                "size-3.5 shrink-0",
                layoutMode === "tree" && layoutDirection === "RIGHT"
                  ? "opacity-100"
                  : "opacity-0",
              )}
            />
            <span>Left-to-Right</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>

        {view === "graph" && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Edges</DropdownMenuLabel>
              <DropdownMenuItem
                onClick={handleToggleArrowheads}
                className="gap-2 rounded-sm"
              >
                <Check
                  className={cn(
                    "size-3.5 shrink-0",
                    showFlowArrowheads ? "opacity-100" : "opacity-0",
                  )}
                />
                <span>Arrowheads</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={handleToggleLabels}
                className="gap-2 rounded-sm"
              >
                <Check
                  className={cn(
                    "size-3.5 shrink-0",
                    showFlowEdgeLabels ? "opacity-100" : "opacity-0",
                  )}
                />
                <span>Labels</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
