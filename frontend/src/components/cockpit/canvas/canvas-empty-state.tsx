import { GraphPath, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

interface CanvasEmptyStateProps {
  loading: boolean;
  onCreateProject: () => void;
}

export function CanvasEmptyState({
  loading,
  onCreateProject,
}: CanvasEmptyStateProps) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center p-8 text-center">
      <div className="flex max-w-sm flex-col items-center gap-4 rounded-xl border border-border bg-card p-6 shadow-xs">
        {loading && (
          <span className="flex size-14 items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground">
            <Loader2 className="size-6 animate-spin text-primary" />
          </span>
        )}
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

interface GetStartedPromptButtonProps {
  onGetStarted: () => void;
}

export function GetStartedPromptButton({
  onGetStarted,
}: GetStartedPromptButtonProps) {
  return (
    <Button
      type="button"
      size="sm"
      className="cursor-pointer border-0 bg-blue-600 text-xs font-medium text-white hover:bg-blue-500 dark:bg-blue-600 dark:hover:bg-blue-500"
      onClick={onGetStarted}
    >
      <span>Get started</span>
    </Button>
  );
}

interface EmptyProjectCanvasOverlayProps {
  onGetStarted: () => void;
}

export function EmptyProjectCanvasOverlay({
  onGetStarted,
}: EmptyProjectCanvasOverlayProps) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
      <div className="pointer-events-auto flex max-w-xs flex-col items-center gap-3 rounded-xl border border-border/80 bg-card/90 p-5 text-center shadow-xs backdrop-blur-xs">
        <div className="space-y-1">
          <p className="text-xs font-medium text-foreground">Empty Project</p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Describe what you want to build in the Agent panel.
          </p>
        </div>
        <GetStartedPromptButton onGetStarted={onGetStarted} />
      </div>
    </div>
  );
}

interface EmptyFlowGraphOverlayProps {
  onSwitchToComponents: () => void;
}

export function EmptyFlowGraphOverlay({
  onSwitchToComponents,
}: EmptyFlowGraphOverlayProps) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
      <div className="pointer-events-auto flex max-w-xs flex-col items-center gap-3 rounded-xl border border-border/80 bg-card/90 p-5 text-center shadow-xs backdrop-blur-xs">
        <span className="flex size-10 items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground">
          <GraphPath className="size-5" />
        </span>
        <div className="space-y-1">
          <p className="text-xs font-medium text-foreground">
            No flow connections yet
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Switch to Components to browse the hierarchy, or ask the agent to
            connect data flows.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="cursor-pointer text-xs"
          onClick={onSwitchToComponents}
        >
          <span>View Components</span>
        </Button>
      </div>
    </div>
  );
}
