import { Check } from "lucide-react";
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

export function DiagramViewSelector() {
  const activeProjectId = useCockpitStore(
    (state) => state.activeProject?.id ?? null,
  );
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
    <DropdownMenu>
      <DropdownMenuTrigger
        type="button"
        disabled={activeProjectId === null}
        aria-label="View menu"
        className="inline-flex h-full cursor-pointer items-center rounded-none px-3 text-xs font-medium text-foreground/90 outline-none select-none transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground data-popup-open:bg-accent data-popup-open:text-foreground disabled:pointer-events-none disabled:opacity-40"
      >
        View
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={0}
        className="w-72 rounded-none"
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
                className="items-start gap-2 rounded-none py-2"
              >
                <Check
                  className={cn(
                    "mt-0.5 size-3.5 shrink-0",
                    isActive ? "opacity-100" : "opacity-0",
                  )}
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-xs font-medium text-foreground">
                    {view.label}
                  </div>
                  <p className="text-[11px] leading-snug text-muted-foreground">
                    {view.description}
                  </p>
                </div>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>

        {activeViewMeta.supportsDirection && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Layout Direction</DropdownMenuLabel>
              <DropdownMenuItem
                onClick={() => setLayoutDirection("DOWN")}
                className="gap-2 rounded-none"
              >
                <Check
                  className={cn(
                    "size-3.5 shrink-0",
                    layoutDirection === "DOWN" ? "opacity-100" : "opacity-0",
                  )}
                />
                <span>Top-Down</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setLayoutDirection("RIGHT")}
                className="gap-2 rounded-none"
              >
                <Check
                  className={cn(
                    "size-3.5 shrink-0",
                    layoutDirection === "RIGHT" ? "opacity-100" : "opacity-0",
                  )}
                />
                <span>Left-to-Right</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        )}

        {activeViewMeta.supportsEdgeFilter && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Edges</DropdownMenuLabel>
              <DropdownMenuItem
                onClick={() => setEdgeFilter("all")}
                className="gap-2 rounded-none"
              >
                <Check
                  className={cn(
                    "size-3.5 shrink-0",
                    edgeFilter === "all" ? "opacity-100" : "opacity-0",
                  )}
                />
                <span>All</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setEdgeFilter("hierarchy")}
                className="gap-2 rounded-none"
              >
                <Check
                  className={cn(
                    "size-3.5 shrink-0",
                    edgeFilter === "hierarchy" ? "opacity-100" : "opacity-0",
                  )}
                />
                <span>Tree</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setEdgeFilter("relation")}
                className="gap-2 rounded-none"
              >
                <Check
                  className={cn(
                    "size-3.5 shrink-0",
                    edgeFilter === "relation" ? "opacity-100" : "opacity-0",
                  )}
                />
                <span>Flow</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
