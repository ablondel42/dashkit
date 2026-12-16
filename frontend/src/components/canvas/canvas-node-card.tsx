import type { ReactNode } from "react";
import { Box, Layers, Loader2 } from "lucide-react";
import {
  BaseNodeContent,
  BaseNodeHeader,
  BaseNodeHeaderTitle,
} from "@/components/canvas/base-node";
import { TagsRow } from "@/components/canvas/tags-row";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { ChangeKind } from "@/types/changes";
import type { GraphNode } from "@/types/project";

interface CanvasNodeCardProps {
  node: GraphNode;
  isRootCard: boolean;
  isTopRoot: boolean;
  compactHeaderOnly?: boolean;
  isRunning?: boolean;
  changeState: ChangeKind | null;
  headerActions?: ReactNode;
}

export function CanvasNodeCard({
  node,
  isRootCard,
  isTopRoot,
  compactHeaderOnly = false,
  isRunning = false,
  changeState,
  headerActions,
}: CanvasNodeCardProps) {
  const hasDescription = node.description.trim().length > 0;

  return (
    <>
      <BaseNodeHeader
        className={cn(
          compactHeaderOnly
            ? "mb-0 flex h-full shrink-0 items-center gap-2 px-3 py-2"
            : cn(
                "mb-0 shrink-0 gap-2 border-b border-border/60",
                isRootCard ? "px-4 py-3.5" : "px-3 py-2.5",
              ),
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className={cn(
              "flex shrink-0 items-center justify-center rounded-md",
              isRootCard ? "size-7" : "size-6",
              isTopRoot
                ? "bg-primary/12 text-primary"
                : "bg-muted text-foreground/80",
            )}
          >
            {isTopRoot ? (
              <Layers
                className={isRootCard ? "size-4" : "size-3.5"}
                aria-hidden="true"
              />
            ) : (
              <Box
                className={isRootCard ? "size-4" : "size-3.5"}
                aria-hidden="true"
              />
            )}
          </span>
          <BaseNodeHeaderTitle
            className={cn(
              "truncate leading-tight font-semibold text-foreground",
              isRootCard ? "text-base" : "text-sm",
              changeState === "deleted" && "line-through text-muted-foreground",
            )}
            title={node.name}
          >
            {node.name}
          </BaseNodeHeaderTitle>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isRunning && (
            <Loader2
              className="size-3.5 animate-spin text-primary"
              aria-label="Agent running"
            />
          )}

          {changeState === "modified" && (
            <Badge
              variant="outline"
              className="h-4 border-amber-500/50 bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
            >
              Modified
            </Badge>
          )}

          {changeState === "deleted" && (
            <Badge
              variant="destructive"
              className="h-4 px-1.5 text-[10px]"
            >
              Remove?
            </Badge>
          )}

          {headerActions}
        </div>
      </BaseNodeHeader>

      {!compactHeaderOnly && (
        <BaseNodeContent
          className={cn(
            "flex min-h-0 flex-1 flex-col justify-between overflow-hidden",
            isRootCard ? "gap-3 px-4 py-3.5" : "gap-2 px-3 py-2.5",
          )}
        >
          {hasDescription ? (
            <p
              className={cn(
                isRootCard
                  ? "line-clamp-4 text-[13px] leading-relaxed"
                  : "line-clamp-2 text-xs leading-relaxed",
                "min-h-0 text-muted-foreground",
              )}
            >
              {node.description}
            </p>
          ) : (
            <span
              className="text-[11px] italic text-muted-foreground/50"
              aria-hidden="true"
            >
              No description yet
            </span>
          )}

          {node.tags.length > 0 && (
            <div className="flex h-5 shrink-0 items-center justify-between gap-2">
              <TagsRow
                tags={node.tags}
                isExpandedWidth={isRootCard}
                className="min-w-0 flex-1"
              />
            </div>
          )}
        </BaseNodeContent>
      )}
    </>
  );
}
