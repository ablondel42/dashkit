import type { MouseEvent, ReactNode } from "react";
import { ArrowLeft, ArrowLeftRight, ArrowRight } from "lucide-react";
import { resolveConnectionArrow } from "@/lib/connection-chains";
import type {
  ConnectionArrow,
  ConnectionDirection,
  ConnectionGraphIndex,
} from "@/lib/connection-chains";
import { cn } from "@/lib/utils";
import type { GraphEdge } from "@/types/cockpit";

interface ConnectionChainRowProps {
  direction: ConnectionDirection;
  selectedNodeId: string;
  edge: GraphEdge;
  index: ConnectionGraphIndex;
  onSelectNode: (nodeId: string) => void;
}

function ConnectionArrowIcon({
  arrow,
  className,
}: {
  arrow: ConnectionArrow;
  className?: string;
}) {
  if (arrow === "both") {
    return <ArrowLeftRight className={className} aria-hidden="true" />;
  }
  if (arrow === "left") {
    return <ArrowLeft className={className} aria-hidden="true" />;
  }
  return <ArrowRight className={className} aria-hidden="true" />;
}

function NodeJumpButton({
  nodeId,
  name,
  onSelectNode,
}: {
  nodeId: string;
  name: string;
  onSelectNode: (nodeId: string) => void;
}) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    onSelectNode(nodeId);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      title={`Jump to ${name}`}
      className="cursor-pointer text-left text-xs font-medium text-foreground transition-colors hover:text-primary hover:underline wrap-break-word"
    >
      {name}
    </button>
  );
}

function FlowLabelPill({ label }: { label: string }) {
  const trimmed = label.trim();
  return (
    <span
      className={cn(
        "rounded bg-muted/60 px-1.5 py-0.5 text-[11px] leading-tight wrap-break-word",
        trimmed.length > 0
          ? "text-foreground/85"
          : "italic text-muted-foreground",
      )}
    >
      {trimmed.length > 0 ? trimmed : "unlabeled flow"}
    </span>
  );
}

function FlowEdgeInline({
  leftNode,
  rightNode,
  label,
  arrow,
}: {
  leftNode: ReactNode;
  rightNode: ReactNode;
  label: string;
  arrow: ConnectionArrow;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs leading-snug">
      {leftNode}
      <ConnectionArrowIcon
        arrow={arrow}
        className="size-3 shrink-0 text-muted-foreground/80"
      />
      <FlowLabelPill label={label} />
      <ConnectionArrowIcon
        arrow={arrow}
        className="size-3 shrink-0 text-muted-foreground/80"
      />
      {rightNode}
    </div>
  );
}

export function ConnectionChainRow({
  direction,
  selectedNodeId,
  edge,
  index,
  onSelectNode,
}: ConnectionChainRowProps) {
  const selectedNodeName =
    index.nodesById.get(selectedNodeId)?.name ?? selectedNodeId;
  const neighborId = direction === "outgoing" ? edge.target : edge.source;
  const neighborName = index.nodesById.get(neighborId)?.name ?? neighborId;
  const arrow = resolveConnectionArrow(
    index,
    edge.source,
    edge.target,
    direction,
  );

  return (
    <div className="rounded-md px-1.5 py-1 transition-colors hover:bg-muted/40">
      <FlowEdgeInline
        leftNode={
          <NodeJumpButton
            nodeId={selectedNodeId}
            name={selectedNodeName}
            onSelectNode={onSelectNode}
          />
        }
        rightNode={
          <NodeJumpButton
            nodeId={neighborId}
            name={neighborName}
            onSelectNode={onSelectNode}
          />
        }
        label={edge.label}
        arrow={arrow}
      />
    </div>
  );
}
