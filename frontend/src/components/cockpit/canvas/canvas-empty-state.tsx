/** Empty-project and loading placeholder overlays for the cockpit canvas. */

import { useState } from "react";
import { Layers, Loader2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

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

interface AddRootComponentActionProps {
  onCreateRoot: (name: string) => Promise<void>;
  inputClassName?: string;
}

/** Shared inline toggle button + input form for manually creating the root component. */
export function AddRootComponentAction({
  onCreateRoot,
  inputClassName,
}: AddRootComponentActionProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [rootName, setRootName] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (): Promise<void> => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const cleaned = rootName.trim();
      await onCreateRoot(cleaned.length > 0 ? cleaned : "Root Component");
      setRootName("");
      setIsAdding(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isAdding) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="gap-1.5 text-xs"
        onClick={() => setIsAdding(true)}
      >
        <Plus className="size-3.5" />
        <span>Add Root Component</span>
      </Button>
    );
  }

  return (
    <div className={inputClassName ?? "flex w-full items-center gap-1.5"}>
      <Input
        value={rootName}
        onChange={(event) => setRootName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void handleSubmit();
          } else if (event.key === "Escape") {
            setIsAdding(false);
            setRootName("");
          }
        }}
        placeholder="Root component name…"
        className="h-7 bg-background text-xs"
        autoFocus
        disabled={isSubmitting}
      />
      <Button
        type="button"
        size="sm"
        className="h-7 px-2.5 text-xs"
        disabled={isSubmitting}
        onClick={() => void handleSubmit()}
      >
        {isSubmitting ? <Loader2 className="size-3.5 animate-spin" /> : "Add"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="size-7 shrink-0"
        onClick={() => {
          setIsAdding(false);
          setRootName("");
        }}
        aria-label="Cancel adding root component"
      >
        <X className="size-3.5" />
      </Button>
    </div>
  );
}

interface EmptyProjectCanvasOverlayProps {
  onCreateRoot: (name: string) => Promise<void>;
}

/** Centered empty-canvas hint and compact manual root component creator. */
export function EmptyProjectCanvasOverlay({
  onCreateRoot,
}: EmptyProjectCanvasOverlayProps) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
      <div className="pointer-events-auto flex max-w-xs flex-col items-center gap-3 rounded-xl border border-border/80 bg-card/90 p-5 text-center shadow-xs backdrop-blur-xs">
        <span className="flex size-9 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
          <Layers className="size-4" />
        </span>
        <div className="space-y-1">
          <p className="text-xs font-medium text-foreground">Empty canvas</p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Describe your architecture in the Agent panel to get started.
          </p>
        </div>
        <AddRootComponentAction onCreateRoot={onCreateRoot} />
      </div>
    </div>
  );
}
