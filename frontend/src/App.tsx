/** Root Dashkit cockpit shell mounting header, error banner, and 4-panel workspace. */

import { useEffect } from "react";
import { AlertCircle, X } from "lucide-react";
import { CockpitWorkspace } from "@/components/cockpit/cockpit-workspace";
import { ProjectHeader } from "@/components/cockpit/project-header";
import { Button } from "@/components/ui/button";
import { useCockpitStore } from "@/store/useCockpitStore";

export default function App() {
  const error = useCockpitStore((state) => state.error);
  const loadProjects = useCockpitStore((state) => state.loadProjects);
  const disconnect = useCockpitStore((state) => state.disconnect);
  const clearError = useCockpitStore((state) => state.clearError);

  useEffect(() => {
    void loadProjects();
    return () => {
      disconnect();
    };
  }, [loadProjects, disconnect]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      <ProjectHeader />

      {error && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate font-medium">{error}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={clearError}
            aria-label="Dismiss error"
            className="shrink-0 text-destructive hover:bg-destructive/15 hover:text-destructive"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <CockpitWorkspace />
      </div>
    </div>
  );
}
