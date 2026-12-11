/** Top cockpit app bar with brand mark, ACP connection status badge, and theme toggle. */

import { Layers } from "lucide-react";
import { ModeToggle } from "@/components/theme/mode-toggle";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type { WsConnectionStatus } from "@/types/cockpit";

function wsStatusConfig(status: WsConnectionStatus): {
  label: string;
  dotClass: string;
} {
  switch (status) {
    case "connected":
      return {
        label: "Connected",
        dotClass: "bg-emerald-500",
      };
    case "connecting":
      return {
        label: "Connecting",
        dotClass: "bg-amber-500 animate-pulse",
      };
    case "disconnected":
      return {
        label: "Disconnected",
        dotClass: "bg-muted-foreground/60",
      };
  }
}

/** Top cockpit application header bar. */
export function ProjectHeader() {
  const wsStatus = useCockpitStore((state) => state.wsStatus);
  const wsIndicator = wsStatusConfig(wsStatus);

  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b bg-card/80 px-4 backdrop-blur">
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
          <Layers
            className="size-[24px]"
            aria-hidden="true"
          />
        </span>
        <span className="text-2xl font-semibold tracking-tight text-foreground">
          Sightline
        </span>
      </div>

      <div className="flex items-center gap-2">
        <div
          className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 text-xs font-medium text-muted-foreground"
          title={`ACP: ${wsIndicator.label}`}
          aria-label={`ACP: ${wsIndicator.label}`}
        >
          <span
            className={cn("size-2 rounded-full", wsIndicator.dotClass)}
            aria-hidden="true"
          />
          <span>ACP</span>
        </div>

        <ModeToggle />
      </div>
    </header>
  );
}
