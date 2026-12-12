/** Root Dashkit cockpit shell mounting header and 4-panel workspace. */

import { useEffect } from "react";
import { CockpitWorkspace } from "@/components/cockpit/cockpit-workspace";
import { ProjectHeader } from "@/components/cockpit/project-header";
import { useCockpitStore } from "@/store/useCockpitStore";

export default function App() {
  const loadProjects = useCockpitStore((state) => state.loadProjects);
  const disconnect = useCockpitStore((state) => state.disconnect);

  useEffect(() => {
    void loadProjects();
    return () => {
      disconnect();
    };
  }, [loadProjects, disconnect]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      <ProjectHeader />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <CockpitWorkspace />
      </div>
    </div>
  );
}
