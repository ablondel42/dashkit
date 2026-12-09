/** Top cockpit toolbar with project switcher, creation dialog, layout controls, and WS status. */

import { useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import {
  ArrowDown,
  ArrowRight,
  Boxes,
  Check,
  ChevronDown,
  FolderGit2,
  GitPullRequestDraft,
  Layers,
  Network,
  Plus,
  Trash2,
} from "lucide-react";
import { ModeToggle } from "@/components/theme/mode-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { DIAGRAM_VIEWS, getDiagramViewMeta } from "@/lib/diagrams";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { DiagramViewId, WsConnectionStatus } from "@/types/cockpit";

function wsStatusConfig(status: WsConnectionStatus): {
  label: string;
  dotClass: string;
} {
  switch (status) {
    case "connected":
      return {
        label: "Connected",
        dotClass: "bg-emerald-500",
      };
    case "connecting":
      return {
        label: "Connecting",
        dotClass: "bg-amber-500 animate-pulse",
      };
    case "disconnected":
      return {
        label: "Disconnected",
        dotClass: "bg-muted-foreground/60",
      };
  }
}

function DiagramViewIcon({ viewId }: { viewId: DiagramViewId }) {
  return viewId === "architecture" ? (
    <Boxes className="size-3.5 shrink-0" aria-hidden="true" />
  ) : (
    <Network className="size-3.5 shrink-0" aria-hidden="true" />
  );
}

export function ProjectHeader() {
  const projects = useCockpitStore((state) => state.projects);
  const activeProject = useCockpitStore((state) => state.activeProject);
  const wsStatus = useCockpitStore((state) => state.wsStatus);
  const diagramView = useCockpitStore((state) => state.diagramView);
  const layoutDirection = useCockpitStore((state) => state.layoutDirection);
  const edgeFilter = useCockpitStore((state) => state.edgeFilter);
  const activeTab = useCockpitStore((state) => state.activeTab);
  const sidePanelOpen = useCockpitStore((state) => state.sidePanelOpen);

  const selectProject = useCockpitStore((state) => state.selectProject);
  const createProject = useCockpitStore((state) => state.createProject);
  const deleteProject = useCockpitStore((state) => state.deleteProject);
  const setDiagramView = useCockpitStore((state) => state.setDiagramView);
  const setLayoutDirection = useCockpitStore(
    (state) => state.setLayoutDirection,
  );
  const setEdgeFilter = useCockpitStore((state) => state.setEdgeFilter);
  const setActiveTab = useCockpitStore((state) => state.setActiveTab);
  const setSidePanelOpen = useCockpitStore((state) => state.setSidePanelOpen);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [repoPath, setRepoPath] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const pendingReviewCount =
    activeProject?.stagedChanges.filter((change) => change.status === "pending")
      .length ?? 0;
  const totalStagedCount = activeProject?.stagedChanges.length ?? 0;
  const wsIndicator = wsStatusConfig(wsStatus);
  const activeViewMeta = getDiagramViewMeta(diagramView);
  const isReviewOpen = sidePanelOpen && activeTab === "review";

  const handleCreateSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const trimmedName = projectName.trim();
      const trimmedRepo = repoPath.trim();
      const created = await createProject({
        name: trimmedName.length > 0 ? trimmedName : undefined,
        repoPath: trimmedRepo.length > 0 ? trimmedRepo : null,
      });
      if (created) {
        setProjectName("");
        setRepoPath("");
        setDialogOpen(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteProject = (
    event: MouseEvent<HTMLButtonElement>,
    projectId: string,
  ) => {
    event.stopPropagation();
    void deleteProject(projectId);
  };

  const handleReviewToggle = () => {
    if (isReviewOpen) {
      setSidePanelOpen(false);
      return;
    }
    setActiveTab("review");
    setSidePanelOpen(true);
  };

  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b bg-card/80 px-4 backdrop-blur">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
            <Layers className="size-4" aria-hidden="true" />
          </span>
          <span className="text-sm font-semibold tracking-tight text-foreground">
            Dashkit
          </span>
        </div>

        <Separator orientation="vertical" className="h-5" />

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                className="max-w-[240px] justify-between gap-2 font-normal"
              >
                <span className="truncate font-medium text-foreground">
                  {activeProject ? activeProject.name : "Select project"}
                </span>
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
              </Button>
            }
          />
          <DropdownMenuContent align="start" className="w-72">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Projects</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {projects.length === 0 ? (
                <div className="px-2 py-3 text-center text-xs text-muted-foreground">
                  No projects yet. Create one to start mapping.
                </div>
              ) : (
                projects.map((project) => {
                  const isActive = project.id === activeProject?.id;
                  return (
                    <div
                      key={project.id}
                      className="flex items-center gap-1 pr-1"
                    >
                      <DropdownMenuItem
                        className="min-w-0 flex-1 justify-between gap-2"
                        onClick={() => void selectProject(project.id)}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <Check
                            className={cn(
                              "size-3.5 shrink-0",
                              isActive ? "opacity-100" : "opacity-0",
                            )}
                          />
                          <div className="min-w-0">
                            <div className="truncate font-medium">
                              {project.name}
                            </div>
                            {project.repoPath && (
                              <div className="flex items-center gap-1 truncate text-[11px] text-muted-foreground">
                                <FolderGit2 className="size-3 shrink-0" />
                                <span className="truncate">
                                  {project.repoPath}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {project.nodeCount}n
                        </span>
                      </DropdownMenuItem>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Delete ${project.name}`}
                        title={`Delete ${project.name}`}
                        onClick={(event) =>
                          handleDeleteProject(event, project.id)
                        }
                        className="shrink-0 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  );
                })
              )}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger
            render={
              <Button size="sm" variant="default" className="gap-1.5">
                <Plus className="size-3.5" />
                <span>New Project</span>
              </Button>
            }
          />
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Create Architecture Project</DialogTitle>
              <DialogDescription>
                Starts with a centered root System node ready for manual editing
                or agent architecture exploration.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleCreateSubmit} className="grid gap-4">
              <div className="grid gap-1.5">
                <label
                  htmlFor="new-project-name"
                  className="text-xs font-medium text-foreground"
                >
                  System Name
                </label>
                <Input
                  id="new-project-name"
                  value={projectName}
                  onChange={(event) => setProjectName(event.target.value)}
                  placeholder="Untitled System"
                  autoFocus
                />
              </div>

              <div className="grid gap-1.5">
                <label
                  htmlFor="new-project-repo"
                  className="text-xs font-medium text-foreground"
                >
                  Repository Path{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional)
                  </span>
                </label>
                <Input
                  id="new-project-repo"
                  value={repoPath}
                  onChange={(event) => setRepoPath(event.target.value)}
                  placeholder="/path/to/local/repository"
                />
              </div>

              <DialogFooter>
                <DialogClose
                  render={
                    <Button type="button" variant="outline">
                      Cancel
                    </Button>
                  }
                />
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Creating..." : "Create Project"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <div className="flex items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                aria-label={`Diagram view: ${activeViewMeta.label}`}
                title={activeViewMeta.description}
                className="gap-1.5 font-normal"
              >
                <DiagramViewIcon viewId={diagramView} />
                <span className="font-medium text-foreground">
                  {activeViewMeta.shortLabel}
                </span>
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
              </Button>
            }
          />
          <DropdownMenuContent align="end" className="w-72">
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

        {activeViewMeta.supportsDirection && (
          <div
            className="flex items-center rounded-lg border border-border bg-muted/50 p-0.5"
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
            className="flex items-center rounded-lg border border-border bg-muted/50 p-0.5"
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

        <Separator orientation="vertical" className="h-5" />

        <div
          className="flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground"
          title={`WebSocket status: ${wsIndicator.label}`}
        >
          <span
            className={cn("size-2 rounded-full", wsIndicator.dotClass)}
            aria-hidden="true"
          />
          <span className="hidden md:inline">{wsIndicator.label}</span>
        </div>

        <Button
          type="button"
          variant={isReviewOpen ? "secondary" : "outline"}
          size="sm"
          onClick={handleReviewToggle}
          disabled={!activeProject}
          className="gap-1.5"
        >
          <GitPullRequestDraft className="size-3.5" />
          <span className="hidden sm:inline">Review</span>
          {totalStagedCount > 0 && (
            <Badge
              variant={pendingReviewCount > 0 ? "default" : "secondary"}
              className="h-4 min-w-4 px-1 text-[10px]"
            >
              {pendingReviewCount > 0 ? pendingReviewCount : totalStagedCount}
            </Badge>
          )}
        </Button>

        <ModeToggle />
      </div>
    </header>
  );
}
