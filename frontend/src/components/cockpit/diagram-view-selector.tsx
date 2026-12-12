/** Floating canvas controls for switching diagram views and Full Graph layout/edge options. */

import {
  ArrowDown,
  ArrowRight,
  Boxes,
  Check,
  ChevronDown,
  Network,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DIAGRAM_VIEWS, getDiagramViewMeta } from "@/lib/diagrams";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { DiagramViewId } from "@/types/cockpit";

/** Render the icon representing a specific diagram view mode. */
function DiagramViewIcon({ viewId }: { viewId: DiagramViewId }) {
  return viewId === "architecture" ? (
    <Boxes
      className="size-3.5 shrink-0"
      aria-hidden="true"
    />
  ) : (
    <Network
      className="size-3.5 shrink-0"
      aria-hidden="true"
    />
  );
}

/** Floating top-right canvas selector for diagram views and Full Graph controls. */
export function DiagramViewSelector() {
  const diagramView = useCockpitStore((state) => state.diagramView);
  const layoutDirection = useCockpitStore((state) => state.layoutDirection);
  const edgeFilter = useCockpitStore((state) => state.edgeFilter);

  const setDiagramView = useCockpitStore((state) => state.setDiagramView);
  const setLayoutDirection = useCockpitStore(
    (state) => state.setLayoutDirection,
  );
  const setEdgeFilter = useCockpitStore((state) => state.setEdgeFilter);

  const activeViewMeta = getDiagramViewMeta(diagramView);

  return (
    <div className="flex items-center gap-2">
      {activeViewMeta.supportsDirection && (
        <div
          className="flex items-center rounded-lg border border-border bg-card/90 p-0.5 shadow-sm backdrop-blur"
          role="group"
          aria-label="Layout direction"
        >
          <Button
            type="button"
            variant={layoutDirection === "DOWN" ? "secondary" : "ghost"}
            size="xs"
            onClick={() => setLayoutDirection("DOWN")}
            aria-pressed={layoutDirection === "DOWN"}
            title="Top-down layered layout"
            className={cn(
              "gap-1 px-2",
              layoutDirection === "DOWN" && "bg-background shadow-2xs",
            )}
          >
            <ArrowDown className="size-3" />
            <span>DOWN</span>
          </Button>
          <Button
            type="button"
            variant={layoutDirection === "RIGHT" ? "secondary" : "ghost"}
            size="xs"
            onClick={() => setLayoutDirection("RIGHT")}
            aria-pressed={layoutDirection === "RIGHT"}
            title="Left-to-right layered layout"
            className={cn(
              "gap-1 px-2",
              layoutDirection === "RIGHT" && "bg-background shadow-2xs",
            )}
          >
            <ArrowRight className="size-3" />
            <span>RIGHT</span>
          </Button>
        </div>
      )}

      {activeViewMeta.supportsEdgeFilter && (
        <div
          className="flex items-center rounded-lg border border-border bg-card/90 p-0.5 shadow-sm backdrop-blur"
          role="group"
          aria-label="Edge visibility filter"
        >
          <Button
            type="button"
            variant={edgeFilter === "all" ? "secondary" : "ghost"}
            size="xs"
            onClick={() => setEdgeFilter("all")}
            aria-pressed={edgeFilter === "all"}
            title="Show hierarchy and data-flow edges"
            className={cn(
              "px-2",
              edgeFilter === "all" && "bg-background shadow-2xs",
            )}
          >
            All
          </Button>
          <Button
            type="button"
            variant={edgeFilter === "hierarchy" ? "secondary" : "ghost"}
            size="xs"
            onClick={() => setEdgeFilter("hierarchy")}
            aria-pressed={edgeFilter === "hierarchy"}
            title="Show hierarchy tree edges only"
            className={cn(
              "px-2",
              edgeFilter === "hierarchy" && "bg-background shadow-2xs",
            )}
          >
            Tree
          </Button>
          <Button
            type="button"
            variant={edgeFilter === "relation" ? "secondary" : "ghost"}
            size="xs"
            onClick={() => setEdgeFilter("relation")}
            aria-pressed={edgeFilter === "relation"}
            title="Show relation flow edges only"
            className={cn(
              "px-2",
              edgeFilter === "relation" && "bg-background shadow-2xs",
            )}
          >
            Flow
          </Button>
        </div>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              size="sm"
              aria-label={`Diagram view: ${activeViewMeta.label}`}
              title={activeViewMeta.description}
              className="gap-1.5 bg-card/90 font-normal shadow-sm backdrop-blur hover:bg-accent/90"
            >
              <DiagramViewIcon viewId={diagramView} />
              <span className="font-medium text-foreground">
                {activeViewMeta.shortLabel}
              </span>
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
            </Button>
          }
        />
        <DropdownMenuContent
          align="end"
          className="w-72"
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel>Diagram View</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {DIAGRAM_VIEWS.map((view) => {
              const isActive = view.id === diagramView;
              return (
                <DropdownMenuItem
                  key={view.id}
                  onClick={() => setDiagramView(view.id)}
                  className="items-start gap-2 py-2"
                >
                  <Check
                    className={cn(
                      "mt-0.5 size-3.5 shrink-0",
                      isActive ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <DiagramViewIcon viewId={view.id} />
                      <span>{view.label}</span>
                    </div>
                    <p className="text-[11px] leading-snug text-muted-foreground">
                      {view.description}
                    </p>
                  </div>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
