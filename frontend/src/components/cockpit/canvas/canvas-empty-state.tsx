/** Empty-project and loading placeholder overlay for the cockpit canvas. */

import { Layers, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

interface CanvasEmptyStateProps {
  loading: boolean;
  onCreateProject: () => void;
}

/** Render centered loading or create-project guidance when no project is open. */
export function CanvasEmptyState({
  loading,
  onCreateProject,
}: CanvasEmptyStateProps) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center p-8 text-center">
      <div className="flex max-w-sm flex-col items-center gap-4 rounded-xl border border-border bg-card p-6 shadow-xs">
        <span className="flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          {loading ? (
            <Loader2 className="size-5 animate-spin text-primary" />
          ) : (
            <Layers className="size-5" />
          )}
        </span>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-foreground">
            {loading ? "Loading project..." : "No architecture project open"}
          </h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {loading
              ? "Fetching nodes, edges, and staging queue."
              : "Create a new project or pick an existing one from the project menu to start mapping your system."}
          </p>
        </div>
        {!loading && (
          <Button
            type="button"
            size="sm"
            className="gap-1.5"
            onClick={onCreateProject}
          >
            <Plus className="size-3.5" />
            <span>Create New Project</span>
          </Button>
        )}
      </div>
    </div>
  );
}
