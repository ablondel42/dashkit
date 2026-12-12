/** Left-panel inspector container projecting selected node specifications and explorer. */

import { useMemo } from "react";
import { Layers, MousePointerClick } from "lucide-react";
import { GetStartedPromptButton } from "@/components/cockpit/canvas/canvas-empty-state";
import { NodeInspectorEditor } from "@/components/cockpit/inspector/node-inspector-editor";
import { useSelectedNode } from "@/hooks/use-selected-node";
import { findRootNode } from "@/store/helpers";
import { useCockpitStore } from "@/store/useCockpitStore";

/**
 * Node inspector panel for inspecting architecture specifications
 * and navigating the project's component explorer.
 */
export function NodeInspector() {
  const activeProjectId = useCockpitStore(
    (state) => state.activeProject?.id ?? null,
  );
  const requestFocusPrompt = useCockpitStore(
    (state) => state.requestFocusPrompt,
  );
  const { preview, selectedNode } = useSelectedNode();

  const previewNodes = useMemo(() => preview?.nodes ?? [], [preview]);

  const fallbackRootNode = useMemo(
    () => findRootNode(previewNodes) ?? previewNodes[0] ?? null,
    [previewNodes],
  );
  const inspectedNode = selectedNode ?? fallbackRootNode;

  if (!inspectedNode) {
    if (activeProjectId !== null && previewNodes.length === 0) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-full border border-border bg-muted/50 text-muted-foreground">
            <Layers className="size-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">
              No components yet
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Prompt the agent to generate your architecture.
            </p>
          </div>
          <GetStartedPromptButton onGetStarted={requestFocusPrompt} />
        </div>
      );
    }
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="flex size-10 items-center justify-center rounded-full border border-border bg-muted/50 text-muted-foreground">
          <MousePointerClick className="size-5" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">
            No node selected
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Select a node on the canvas to inspect its specifications.
          </p>
        </div>
      </div>
    );
  }

  return (
    <NodeInspectorEditor
      projectKey={activeProjectId ?? "none"}
      node={inspectedNode}
      nodes={previewNodes}
    />
  );
}
