/** Custom scroll area and hover-revealed scrollbar with 1s pointer-leave fade-out. */

import type { CSSProperties, Ref, UIEventHandler } from "react";
import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import { cn } from "@/lib/utils";

const PROGRESSIVE_BLUR_LAYERS: readonly CSSProperties[] = [
  {
    backdropFilter: "blur(0.3px)",
    WebkitBackdropFilter: "blur(0.3px)",
    maskImage:
      "linear-gradient(to bottom, transparent 0%, black 45%, black 100%)",
    WebkitMaskImage:
      "linear-gradient(to bottom, transparent 0%, black 45%, black 100%)",
  },
  {
    backdropFilter: "blur(0.6px)",
    WebkitBackdropFilter: "blur(0.6px)",
    maskImage:
      "linear-gradient(to bottom, transparent 35%, black 75%, black 100%)",
    WebkitMaskImage:
      "linear-gradient(to bottom, transparent 35%, black 75%, black 100%)",
  },
  {
    backdropFilter: "blur(1px)",
    WebkitBackdropFilter: "blur(1px)",
    maskImage: "linear-gradient(to bottom, transparent 65%, black 100%)",
    WebkitMaskImage:
      "linear-gradient(to bottom, transparent 65%, black 100%)",
  },
];

/** Render a Base UI scrollbar that fades in on hover when content overflows and fades out over 1s on leave. */
export function HoverScrollBar({
  className,
  orientation = "vertical",
  ...props
}: ScrollAreaPrimitive.Scrollbar.Props) {
  return (
    <ScrollAreaPrimitive.Scrollbar
      data-slot="scroll-area-scrollbar"
      data-orientation={orientation}
      orientation={orientation}
      className={cn(
        "pointer-events-none flex touch-none p-px opacity-0 transition-opacity duration-1000 ease-out select-none data-horizontal:h-2.5 data-horizontal:flex-col data-horizontal:border-t data-horizontal:border-t-transparent data-vertical:h-full data-vertical:w-2.5 data-vertical:border-l data-vertical:border-l-transparent data-hovering:pointer-events-auto data-hovering:opacity-100 data-hovering:duration-150 active:pointer-events-auto active:opacity-100 active:duration-150",
        className,
      )}
      {...props}
    >
      <ScrollAreaPrimitive.Thumb
        data-slot="scroll-area-thumb"
        className="relative flex-1 rounded-full bg-border transition-colors duration-150 hover:bg-muted-foreground/40"
      />
    </ScrollAreaPrimitive.Scrollbar>
  );
}

/** Render a bottom overflow blur overlay controlled by its direct parent scroll-area root. */
export function HoverScrollBottomBlur({ className }: { className?: string }) {
  return (
    <div
      data-slot="scroll-area-bottom-blur"
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 h-6 opacity-0 transition-opacity duration-200",
        className,
      )}
    >
      {PROGRESSIVE_BLUR_LAYERS.map((layerStyle, index) => (
        <div key={index} className="absolute inset-0" style={layerStyle} />
      ))}
    </div>
  );
}

/** Render a Base UI scroll area using HoverScrollBar and ResizeObserver-tracked content overflow. */
export function HoverScrollArea({
  className,
  children,
  bottomBlur = true,
  bottomBlurClassName,
  overflowEdgeThreshold,
  viewportRef,
  onViewportScroll,
  ...props
}: ScrollAreaPrimitive.Root.Props & {
  bottomBlur?: boolean;
  bottomBlurClassName?: string;
  viewportRef?: Ref<HTMLDivElement>;
  onViewportScroll?: UIEventHandler<HTMLDivElement>;
}) {
  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      overflowEdgeThreshold={
        overflowEdgeThreshold ?? (bottomBlur ? { yEnd: 2 } : undefined)
      }
      className={cn(
        "relative",
        bottomBlur &&
          "data-overflow-y-end:*:data-[slot=scroll-area-bottom-blur]:opacity-100",
        className,
      )}
      {...props}
    >
      <ScrollAreaPrimitive.Viewport
        ref={viewportRef}
        onScroll={onViewportScroll}
        data-slot="scroll-area-viewport"
        className={cn(
          "size-full rounded-[inherit] transition-[color,box-shadow] outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1",
          bottomBlur && "dashkit-scroll-fade-b",
        )}
      >
        <ScrollAreaPrimitive.Content style={{ minWidth: 0 }}>
          {children}
        </ScrollAreaPrimitive.Content>
      </ScrollAreaPrimitive.Viewport>
      {bottomBlur && <HoverScrollBottomBlur className={bottomBlurClassName} />}
      <HoverScrollBar />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  );
}
