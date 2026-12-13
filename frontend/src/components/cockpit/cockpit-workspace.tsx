import { useCallback, useEffect, useRef, useState } from "react";
import { useDefaultLayout, usePanelRef } from "react-resizable-panels";
import type { PanelSize } from "react-resizable-panels";
import { ActivityBar } from "@/components/cockpit/activity-bar";
import { AgentPanel } from "@/components/cockpit/agent-panel";
import { AgentStudioEditor } from "@/components/cockpit/agents/agent-studio-editor";
import { BottomPanel } from "@/components/cockpit/bottom-panel";
import { CockpitCanvas } from "@/components/cockpit/cockpit-canvas";
import { SidePanel } from "@/components/cockpit/side-panel";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { CockpitTab } from "@/types/cockpit";

const RIGHT_PANEL_MIN_WIDTH_PX = 400;
const ACTIVITY_BAR_WIDTH_PX = 48;
const LEFT_PANEL_MIN_WIDTH_PX =
  RIGHT_PANEL_MIN_WIDTH_PX - ACTIVITY_BAR_WIDTH_PX;

export function CockpitWorkspace() {
  const activeProject = useCockpitStore((state) => state.activeProject);
  const loading = useCockpitStore((state) => state.loading);
  const expandNodePanelsRequestId = useCockpitStore(
    (state) => state.expandNodePanelsRequestId,
  );
  const focusPromptRequestId = useCockpitStore(
    (state) => state.focusPromptRequestId,
  );
  const panelToggleRequest = useCockpitStore(
    (state) => state.panelToggleRequest,
  );
  const setLeftPanelOpen = useCockpitStore((state) => state.setLeftPanelOpen);
  const setBottomPanelOpen = useCockpitStore(
    (state) => state.setBottomPanelOpen,
  );
  const setRightPanelOpen = useCockpitStore((state) => state.setRightPanelOpen);
  const activeTab = useCockpitStore((state) => state.activeTab);
  const agentEditorOpen = useCockpitStore((state) => state.agentEditorOpen);
  const setActiveTab = useCockpitStore((state) => state.setActiveTab);
  const setAgentEditorOpen = useCockpitStore(
    (state) => state.setAgentEditorOpen,
  );
  const setDiagramView = useCockpitStore((state) => state.setDiagramView);

  const horizontalLayout = useDefaultLayout({
    id: "dashkit-workspace-horizontal-v2",
    panelIds: ["left", "center", "right"],
  });
  const verticalLayout = useDefaultLayout({
    id: "dashkit-workspace-vertical",
    panelIds: ["flow", "bottom"],
  });

  const leftPanelRef = usePanelRef();
  const bottomPanelRef = usePanelRef();
  const rightPanelRef = usePanelRef();

  const [leftCollapsed, setLeftCollapsed] = useState(
    () => (horizontalLayout.defaultLayout?.left ?? 1) <= 0,
  );
  const [rightCollapsed, setRightCollapsed] = useState(
    () => (horizontalLayout.defaultLayout?.right ?? 1) <= 0,
  );
  const [bottomCollapsed, setBottomCollapsed] = useState(
    () => (verticalLayout.defaultLayout?.bottom ?? 1) <= 0,
  );

  const initialLeftCollapsedRef = useRef(leftCollapsed);
  const initialBottomCollapsedRef = useRef(bottomCollapsed);
  const initialRightCollapsedRef = useRef(rightCollapsed);
  const lastExpandRequestRef = useRef(expandNodePanelsRequestId);
  const lastFocusPromptRequestRef = useRef(focusPromptRequestId);
  const lastToggleSeqRef = useRef(panelToggleRequest?.seq ?? 0);
  const lastHandledEmptyCheckKeyRef = useRef<string | null>(null);
  const hasLoadedOnceRef = useRef(false);

  const activeProjectId = activeProject?.id ?? null;
  const isProjectEmpty =
    activeProject !== null &&
    activeProject.nodes.length === 0 &&
    activeProject.stagedChanges.every((change) => change.status === "rejected");

  useEffect(() => {
    setLeftPanelOpen(!initialLeftCollapsedRef.current);
    setBottomPanelOpen(!initialBottomCollapsedRef.current);
    setRightPanelOpen(!initialRightCollapsedRef.current);
  }, [setBottomPanelOpen, setLeftPanelOpen, setRightPanelOpen]);

  useEffect(() => {
    if (loading) {
      hasLoadedOnceRef.current = true;
      return;
    }
    if (activeProjectId === null && !hasLoadedOnceRef.current) {
      return;
    }
    const checkKey = activeProjectId ?? "__none__";
    if (lastHandledEmptyCheckKeyRef.current === checkKey) {
      return;
    }
    lastHandledEmptyCheckKeyRef.current = checkKey;

    if (
      activeTab !== "agents" &&
      (activeProjectId === null || isProjectEmpty) &&
      leftPanelRef.current &&
      !leftPanelRef.current.isCollapsed()
    ) {
      leftPanelRef.current.collapse();
    }
  }, [activeProjectId, activeTab, isProjectEmpty, leftPanelRef, loading]);

  useEffect(() => {
    if (expandNodePanelsRequestId === lastExpandRequestRef.current) return;
    lastExpandRequestRef.current = expandNodePanelsRequestId;

    if (leftPanelRef.current?.isCollapsed()) {
      leftPanelRef.current.expand();
    }
    if (rightPanelRef.current?.isCollapsed()) {
      rightPanelRef.current.expand();
    }
  }, [expandNodePanelsRequestId, leftPanelRef, rightPanelRef]);

  useEffect(() => {
    if (focusPromptRequestId === lastFocusPromptRequestRef.current) return;
    lastFocusPromptRequestRef.current = focusPromptRequestId;

    if (rightPanelRef.current?.isCollapsed()) {
      rightPanelRef.current.expand();
    }
  }, [focusPromptRequestId, rightPanelRef]);

  useEffect(() => {
    if (
      !panelToggleRequest ||
      panelToggleRequest.seq === lastToggleSeqRef.current
    ) {
      return;
    }
    lastToggleSeqRef.current = panelToggleRequest.seq;

    const targetRef =
      panelToggleRequest.panel === "left"
        ? leftPanelRef
        : panelToggleRequest.panel === "bottom"
          ? bottomPanelRef
          : rightPanelRef;
    const panel = targetRef.current;
    if (!panel) return;
    if (panel.isCollapsed()) {
      panel.expand();
    } else {
      panel.collapse();
    }
  }, [bottomPanelRef, leftPanelRef, panelToggleRequest, rightPanelRef]);

  const handleLeftResize = useCallback(
    (size: PanelSize) => {
      const collapsed =
        leftPanelRef.current?.isCollapsed() ?? size.asPercentage === 0;
      setLeftCollapsed((prev) => (prev === collapsed ? prev : collapsed));
      setLeftPanelOpen(!collapsed);
    },
    [leftPanelRef, setLeftPanelOpen],
  );

  const handleRightResize = useCallback(
    (size: PanelSize) => {
      const collapsed =
        rightPanelRef.current?.isCollapsed() ?? size.asPercentage === 0;
      setRightCollapsed((prev) => (prev === collapsed ? prev : collapsed));
      setRightPanelOpen(!collapsed);
    },
    [rightPanelRef, setRightPanelOpen],
  );

  const handleBottomResize = useCallback(
    (size: PanelSize) => {
      const collapsed =
        bottomPanelRef.current?.isCollapsed() ?? size.asPercentage === 0;
      setBottomCollapsed((prev) => (prev === collapsed ? prev : collapsed));
      setBottomPanelOpen(!collapsed);
    },
    [bottomPanelRef, setBottomPanelOpen],
  );

  const handleActivityBarSelect = useCallback(
    (tab: CockpitTab) => {
      const syncViewForTab = (nextTab: CockpitTab) => {
        if (nextTab === "agents") {
          setAgentEditorOpen(true);
        } else {
          setAgentEditorOpen(false);
          if (nextTab === "inspector") {
            setDiagramView("architecture");
          } else if (nextTab === "connections") {
            setDiagramView("graph");
          }
        }
      };

      const panel = leftPanelRef.current;
      if (!panel) {
        setActiveTab(tab);
        syncViewForTab(tab);
        return;
      }
      if (panel.isCollapsed()) {
        setActiveTab(tab);
        syncViewForTab(tab);
        panel.expand();
      } else if (activeTab === tab) {
        panel.collapse();
      } else {
        setActiveTab(tab);
        syncViewForTab(tab);
      }
    },
    [
      activeTab,
      leftPanelRef,
      setActiveTab,
      setAgentEditorOpen,
      setDiagramView,
    ],
  );

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <ActivityBar
        activeTab={activeTab}
        leftPanelOpen={!leftCollapsed}
        onSelectTab={handleActivityBarSelect}
      />

      <ResizablePanelGroup
        id="dashkit-workspace-horizontal-v2"
        orientation="horizontal"
        defaultLayout={horizontalLayout.defaultLayout}
        onLayoutChanged={horizontalLayout.onLayoutChanged}
        className="min-h-0 flex-1 overflow-hidden"
      >
      <ResizablePanel
        id="left"
        panelRef={leftPanelRef}
        defaultSize={`${LEFT_PANEL_MIN_WIDTH_PX}px`}
        minSize={`${LEFT_PANEL_MIN_WIDTH_PX}px`}
        collapsible
        collapsedSize={0}
        groupResizeBehavior="preserve-pixel-size"
        onResize={handleLeftResize}
        style={{ overflow: "hidden" }}
        className="flex h-full min-h-0 min-w-0 flex-col"
      >
        <div
          aria-hidden={leftCollapsed}
          className={cn(
            "flex h-full min-h-0 w-full flex-col overflow-hidden",
            leftCollapsed && "invisible pointer-events-none",
          )}
        >
          <SidePanel />
        </div>
      </ResizablePanel>

      <ResizableHandle
        className={cn(leftCollapsed ? "w-0 bg-transparent" : "w-1")}
      />

      <ResizablePanel
        id="center"
        minSize="240px"
        groupResizeBehavior="preserve-relative-size"
        style={{ overflow: "hidden" }}
        className="flex h-full min-h-0 min-w-0 flex-col"
      >
        <ResizablePanelGroup
          id="dashkit-workspace-vertical"
          orientation="vertical"
          defaultLayout={verticalLayout.defaultLayout}
          onLayoutChanged={verticalLayout.onLayoutChanged}
          className="min-h-0 flex-1 overflow-hidden"
        >
          <ResizablePanel
            id="flow"
            minSize="200px"
            groupResizeBehavior="preserve-relative-size"
            style={{ overflow: "hidden" }}
            className="flex h-full min-h-0 min-w-0 flex-col"
          >
            <main className="relative h-full min-h-0 w-full min-w-0 overflow-hidden">
              {activeTab === "agents" && agentEditorOpen ? (
                <AgentStudioEditor />
              ) : (
                <CockpitCanvas />
              )}
            </main>
          </ResizablePanel>

          <ResizableHandle
            className={cn(
              bottomCollapsed
                ? "bg-transparent aria-[orientation=horizontal]:h-0"
                : "aria-[orientation=horizontal]:h-1",
            )}
          />

          <ResizablePanel
            id="bottom"
            panelRef={bottomPanelRef}
            defaultSize="200px"
            minSize="200px"
            collapsible
            collapsedSize={0}
            groupResizeBehavior="preserve-pixel-size"
            onResize={handleBottomResize}
            style={{ overflow: "hidden" }}
            className="flex h-full min-h-0 min-w-0 flex-col"
          >
            <div
              aria-hidden={bottomCollapsed}
              className={cn(
                "flex h-full min-h-0 w-full flex-col overflow-hidden",
                bottomCollapsed && "invisible pointer-events-none",
              )}
            >
              <BottomPanel />
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </ResizablePanel>

      <ResizableHandle
        className={cn(rightCollapsed ? "w-0 bg-transparent" : "w-1")}
      />

      <ResizablePanel
        id="right"
        panelRef={rightPanelRef}
        defaultSize={`${RIGHT_PANEL_MIN_WIDTH_PX}px`}
        minSize={`${RIGHT_PANEL_MIN_WIDTH_PX}px`}
        collapsible
        collapsedSize={0}
        groupResizeBehavior="preserve-pixel-size"
        onResize={handleRightResize}
        style={{ overflow: "hidden" }}
        className="flex h-full min-h-0 min-w-0 flex-col"
      >
        <div
          aria-hidden={rightCollapsed}
          className={cn(
            "flex h-full min-h-0 w-full flex-col overflow-hidden",
            rightCollapsed && "invisible pointer-events-none",
          )}
        >
          <AgentPanel />
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
    </div>
  );
}
