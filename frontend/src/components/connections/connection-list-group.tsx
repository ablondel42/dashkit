import { ChevronRight } from "lucide-react";
import { ConnectionChainRow } from "@/components/connections/connection-chain-row";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type {
  ConnectionDirection,
  ConnectionGraphIndex,
} from "@/lib/connection-chains";
import type { GraphEdge } from "@/types/cockpit";

interface ConnectionListGroupProps {
  direction: ConnectionDirection;
  selectedNodeId: string;
  edges: GraphEdge[];
  index: ConnectionGraphIndex;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectNode: (nodeId: string) => void;
}

export function ConnectionListGroup({
  direction,
  selectedNodeId,
  edges,
  index,
  open,
  onOpenChange,
  onSelectNode,
}: ConnectionListGroupProps) {
  if (edges.length === 0) return null;

  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      className="space-y-1.5"
    >
      <CollapsibleTrigger className="group/dir-trigger flex w-full cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-left text-[10px] font-medium uppercase tracking-wider text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground">
        <ChevronRight className="size-3 shrink-0 transition-transform duration-150 group-aria-expanded/dir-trigger:rotate-90" />
        <span>{direction === "outgoing" ? "Outgoing" : "Incoming"}</span>
        <span className="tabular-nums text-muted-foreground/75">
          ({edges.length})
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-0.5">
        {edges.map((edge) => (
          <ConnectionChainRow
            key={edge.id}
            direction={direction}
            selectedNodeId={selectedNodeId}
            edge={edge}
            index={index}
            onSelectNode={onSelectNode}
          />
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}
