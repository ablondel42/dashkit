/** Single-line tag row measuring overflow dynamically to append a compact +N chip. */

import { useLayoutEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface SingleLineTagsProps {
  tags: string[];
  isExpandedWidth?: boolean;
  hasEndActions?: boolean;
  className?: string;
}

/** Render a single non-wrapping line of tag pills with automatic overflow measurement. */
export function SingleLineTags({
  tags,
  isExpandedWidth = false,
  hasEndActions = false,
  className,
}: SingleLineTagsProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const overflowRef = useRef<HTMLSpanElement>(null);
  const [visibleCount, setVisibleCount] = useState<number>(tags.length);

  useLayoutEffect(() => {
    if (tags.length === 0) return;

    const measure = () => {
      const container = containerRef.current;
      const measureRow = measureRef.current;
      if (!container || !measureRow) return;

      const available = container.clientWidth;
      if (available <= 0) {
        setVisibleCount(tags.length);
        return;
      }

      const gap = 4;
      const tagEls = Array.from(
        measureRow.querySelectorAll<HTMLElement>("[data-tag-measure]"),
      );
      const overflowWidth = overflowRef.current?.offsetWidth ?? 28;

      let totalWidth = 0;
      for (let i = 0; i < tagEls.length; i += 1) {
        totalWidth += (i > 0 ? gap : 0) + tagEls[i].offsetWidth;
      }

      if (totalWidth <= available) {
        setVisibleCount(tags.length);
        return;
      }

      let usedWidth = 0;
      let count = 0;
      for (let i = 0; i < tagEls.length; i += 1) {
        const nextWidth = (i > 0 ? gap : 0) + tagEls[i].offsetWidth;
        if (usedWidth + nextWidth + gap + overflowWidth <= available) {
          usedWidth += nextWidth;
          count += 1;
        } else {
          break;
        }
      }

      setVisibleCount(Math.max(1, count));
    };

    measure();

    const container = containerRef.current;
    const resizeObserver =
      container && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => measure())
        : null;
    if (container && resizeObserver) {
      resizeObserver.observe(container);
    }

    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) {
        measure();
      }
    });

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
    };
  }, [tags, isExpandedWidth, hasEndActions]);

  if (tags.length === 0) return null;

  const clampedVisible = Math.min(Math.max(1, visibleCount), tags.length);
  const shownTags = tags.slice(0, clampedVisible);
  const hiddenTags = tags.slice(clampedVisible);
  const singleTruncatedTag = shownTags.length === 1 && hiddenTags.length > 0;

  return (
    <div
      ref={containerRef}
      className={cn("relative h-4 shrink-0 overflow-hidden", className)}
    >
      <div
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute top-0 left-0 flex flex-nowrap items-center gap-1 whitespace-nowrap"
      >
        {tags.map((tag) => (
          <span key={tag} data-tag-measure="" className="inline-flex shrink-0">
            <Badge
              variant="secondary"
              className="h-4 shrink-0 px-1.5 text-[10px] font-normal"
            >
              {tag}
            </Badge>
          </span>
        ))}
        <span ref={overflowRef} className="inline-flex shrink-0">
          <Badge
            variant="outline"
            className="h-4 shrink-0 px-1.5 text-[10px] font-normal"
          >
            +{tags.length}
          </Badge>
        </span>
      </div>

      <div className="flex h-4 flex-nowrap items-center gap-1 overflow-hidden">
        {shownTags.map((tag) => (
          <Badge
            key={tag}
            variant="secondary"
            className={cn(
              "h-4 px-1.5 text-[10px] font-normal",
              singleTruncatedTag ? "min-w-0 max-w-full shrink" : "shrink-0",
            )}
            title={tag}
          >
            <span className={cn(singleTruncatedTag && "truncate")}>{tag}</span>
          </Badge>
        ))}
        {hiddenTags.length > 0 && (
          <Badge
            variant="outline"
            className="h-4 shrink-0 px-1.5 text-[10px] font-normal text-muted-foreground"
            title={hiddenTags.join(", ")}
          >
            +{hiddenTags.length}
          </Badge>
        )}
      </div>
    </div>
  );
}
