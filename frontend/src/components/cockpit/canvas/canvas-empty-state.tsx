import { GraphPath, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

const SUB_NODE_RECTS: ReadonlyArray<readonly [number, number]> = [
  [17.2, 7.8],
  [27.85, 15.54],
  [23.78, 28.06],
  [10.62, 28.06],
  [6.55, 15.54],
];

const SATELLITE_RECTS: ReadonlyArray<readonly [number, number]> = [
  [16.34, 3.71],
  [21.46, 3.71],
  [33.92, 12.64],
  [35.5, 17.02],
  [30.74, 31.46],
  [26.6, 34.16],
  [11.2, 34.16],
  [7.06, 31.46],
  [2.3, 17.02],
  [3.88, 12.64],
];

function RadialGraphIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 40 40"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M20 18.1L20 11.6 M24.2 19.54L27.85 18.35 M22.03 23.7L25.2 28.06 M17.97 23.7L14.8 28.06 M15.8 19.54L12.15 18.35"
        strokeWidth={1.2}
        strokeOpacity={0.85}
        vectorEffect="non-scaling-stroke"
      />
      <path
        d="M19.11 7.8L17.96 5.91 M20.89 7.8L22.04 5.91 M32.65 15.56L34.07 14.63 M33.45 17.79L35.5 17.98 M29.22 31.41L30.75 31.96 M26.94 31.86L27.49 34.16 M13.06 31.86L12.51 34.16 M10.78 31.41L9.25 31.96 M6.55 17.79L4.5 17.98 M7.35 15.56L5.93 14.63"
        strokeWidth={1}
        strokeOpacity={0.6}
        vectorEffect="non-scaling-stroke"
      />
      <rect
        x={15.8}
        y={18.1}
        width={8.4}
        height={5.6}
        rx={1.4}
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
      {SUB_NODE_RECTS.map(([x, y]) => (
        <rect
          key={`sub-${x}-${y}`}
          x={x}
          y={y}
          width={5.6}
          height={3.8}
          rx={1}
          strokeWidth={1.3}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {SATELLITE_RECTS.map(([x, y]) => (
        <rect
          key={`sat-${x}-${y}`}
          x={x}
          y={y}
          width={2.2}
          height={2.2}
          rx={0.6}
          strokeWidth={1.15}
          strokeOpacity={0.8}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}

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
        <span className="flex size-20 items-center justify-center rounded-2xl bg-transparent text-muted-foreground">
          {loading ? (
            <Loader2 className="size-6 animate-spin text-primary" />
          ) : (
            <RadialGraphIcon className="size-20" />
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
        <span className="flex size-24 items-center justify-center text-muted-foreground">
          <RadialGraphIcon className="size-24" />
        </span>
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
