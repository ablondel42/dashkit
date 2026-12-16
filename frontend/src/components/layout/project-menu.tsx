import { useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { Check, Trash2 } from "lucide-react";
import {
  AppBarMenuContent,
  AppBarMenuTrigger,
} from "@/components/layout/app-bar-menu";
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
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useWorkspaceStore } from "@/store/use-workspace-store";

export function ProjectMenu() {
  const projects = useWorkspaceStore((state) => state.projects);
  const activeProjectId = useWorkspaceStore(
    (state) => state.activeProject?.id ?? null,
  );

  const selectProject = useWorkspaceStore((state) => state.selectProject);
  const createProject = useWorkspaceStore((state) => state.createProject);
  const deleteProject = useWorkspaceStore((state) => state.deleteProject);

  const [menuOpen, setMenuOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [repoPath, setRepoPath] = useState("");
  const [submitting, setSubmitting] = useState(false);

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
      <DropdownMenu
        open={menuOpen}
        onOpenChange={setMenuOpen}
      >
        <AppBarMenuTrigger
          type="button"
          aria-label="Project menu"
        >
          Project
        </AppBarMenuTrigger>
        <AppBarMenuContent className={projects.length > 0 ? "w-72" : "w-48"}>
          {projects.length > 0 ? (
            <>
              <DropdownMenuGroup>
                {projects.map((project) => {
                  const isActive = project.id === activeProjectId;
                  return (
                    <div
                      key={project.id}
                      className="flex items-center gap-1 pr-1"
                    >
                      <DropdownMenuItem
                        className="min-w-0 flex-1 justify-between gap-2 rounded-sm"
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
                              <div className="truncate text-[11px] text-muted-foreground">
                                {project.repoPath}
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
                        className="shrink-0 rounded-sm text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  );
                })}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="rounded-sm font-medium"
                onClick={handleOpenNewProject}
              >
                <span>New Project</span>
              </DropdownMenuItem>
            </>
          ) : (
            <DropdownMenuItem
              className="rounded-sm font-medium"
              onClick={handleOpenNewProject}
            >
              <span>New Project</span>
            </DropdownMenuItem>
          )}
        </AppBarMenuContent>
      </DropdownMenu>

      <Dialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create Architecture Project</DialogTitle>
            <DialogDescription>
              Starts with an empty canvas ready to prompt the agent.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={handleCreateSubmit}
            className="grid gap-4"
          >
            <div className="grid gap-1.5">
              <label
                htmlFor="new-project-name"
                className="text-xs font-medium text-foreground"
              >
                Project Name
              </label>
              <Input
                id="new-project-name"
                value={projectName}
                onChange={(event) => setProjectName(event.target.value)}
                placeholder="Untitled Project"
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
                  <Button
                    type="button"
                    variant="outline"
                  >
                    Cancel
                  </Button>
                }
              />
              <Button
                type="submit"
                disabled={submitting}
              >
                {submitting ? "Creating..." : "Create Project"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
