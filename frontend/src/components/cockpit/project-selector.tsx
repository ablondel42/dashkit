/** Floating canvas project switcher dropdown and project creation dialog. */

import { useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import {
  Check,
  ChevronDown,
  FolderGit2,
  Plus,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";

/** Floating top-left canvas dropdown to switch, create, or delete architecture projects. */
export function ProjectSelector() {
  const projects = useCockpitStore((state) => state.projects);
  const activeProjectId = useCockpitStore(
    (state) => state.activeProject?.id ?? null,
  );
  const activeProjectName = useCockpitStore(
    (state) => state.activeProject?.name ?? null,
  );
  const loading = useCockpitStore((state) => state.loading);

  const selectProject = useCockpitStore((state) => state.selectProject);
  const createProject = useCockpitStore((state) => state.createProject);
  const deleteProject = useCockpitStore((state) => state.deleteProject);

  const [menuOpen, setMenuOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [repoPath, setRepoPath] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const projectMenuLabel =
    activeProjectName !== null
      ? activeProjectName
      : loading
        ? "Loading..."
        : projects.length === 0
          ? "New Project"
          : "Select project";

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

  const handleOpenNewProject = () => {
    setMenuOpen(false);
    setDialogOpen(true);
  };

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              size="sm"
              className="max-w-[240px] justify-between gap-2 bg-card/90 font-normal shadow-sm backdrop-blur hover:bg-accent/90"
            >
              <span className="truncate font-medium text-foreground">
                {projectMenuLabel}
              </span>
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
            </Button>
          }
        />
        <DropdownMenuContent
          align="start"
          className={projects.length > 0 ? "w-72" : "w-48"}
        >
          {projects.length > 0 ? (
            <>
              <DropdownMenuGroup>
                <div className="flex items-center justify-between gap-2 pr-1">
                  <DropdownMenuLabel>Projects</DropdownMenuLabel>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={handleOpenNewProject}
                    className="h-6 gap-1 px-1.5 text-xs font-medium text-foreground"
                  >
                    <Plus className="size-3" />
                    <span>New Project</span>
                  </Button>
                </div>
                <DropdownMenuSeparator />
                {projects.map((project) => {
                  const isActive = project.id === activeProjectId;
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
                })}
              </DropdownMenuGroup>
            </>
          ) : (
            <DropdownMenuItem
              className="gap-2 font-medium"
              onClick={handleOpenNewProject}
            >
              <Plus className="size-3.5" />
              <span>New Project</span>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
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
    </>
  );
}
