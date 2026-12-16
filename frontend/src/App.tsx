import { useEffect } from "react";
import { AppBar } from "@/components/layout/app-bar";
import { Workspace } from "@/components/layout/workspace";
import { useWorkspaceStore } from "@/store/use-workspace-store";

export default function App() {
  const loadProjects = useWorkspaceStore((state) => state.loadProjects);
  const loadAgents = useWorkspaceStore((state) => state.loadAgents);
  const disconnect = useWorkspaceStore((state) => state.disconnect);

  useEffect(() => {
    void loadProjects();
    void loadAgents();
    return () => {
      disconnect();
    };
  }, [loadProjects, loadAgents, disconnect]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      <AppBar />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Workspace />
      </div>
    </div>
  );
}
