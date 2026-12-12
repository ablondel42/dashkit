/** Non-interactive rounded-square satellite mini-node for radial child previews in Architecture view. */

import { memo } from "react";
import type { CSSProperties } from "react";
import { Handle, Position } from "@xyflow/react";
import type { Node, NodeProps } from "@xyflow/react";
import { Box } from "lucide-react";
import {
  getSatelliteFrameClasses,
  getSatelliteInnerFillClasses,
} from "@/lib/canvas/focus";
import type { MiniSatelliteNodeData } from "@/types/cockpit";

type MiniSatelliteFlowNode = Node<MiniSatelliteNodeData, "miniSatellite">;

function MiniSatelliteNodeInner({ data }: NodeProps<MiniSatelliteFlowNode>) {
  const {
    label,
    ghostState,
    overflowCount,
    highlighted = false,
    subtleHighlighted = false,
    selectionHighlighted = false,
    subtleSelectionHighlighted = false,
    isSelectionTarget = false,
    entranceKey,
    entranceReady = true,
    suppressEntrance = false,
    entranceDelayMs = 0,
    entranceDurationMs = 260,
    entranceOffset,
  } = data;

  const enterStyle: CSSProperties &
    Record<"--dashkit-enter-x" | "--dashkit-enter-y", string> = {
    animationDelay: `${entranceDelayMs}ms`,
    animationDuration: `${entranceDurationMs}ms`,
    "--dashkit-enter-x": `${entranceOffset?.x ?? 0}px`,
    "--dashkit-enter-y": `${entranceOffset?.y ?? 0}px`,
  };

  const isOverflow = overflowCount !== undefined && overflowCount > 0;

  return (
    <>
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={false}
        isConnectableStart={false}
        isConnectableEnd={false}
        aria-hidden="true"
        className="!pointer-events-none !size-0 !min-h-0 !min-w-0 !border-0 !bg-transparent !opacity-0"
      />
      <div
        key={entranceKey}
        className={
          !entranceReady
            ? "opacity-0"
            : suppressEntrance
              ? undefined
              : "dashkit-node-enter"
        }
        style={entranceReady && !suppressEntrance ? enterStyle : undefined}
      >
        <div
          title={label}
          aria-label={label}
          className={getSatelliteFrameClasses({
            ghostState,
            isSelectionTarget,
            selectionHighlighted,
            highlighted,
            subtleSelectionHighlighted,
            subtleHighlighted,
          })}
        >
          {isOverflow ? (
            <span
              className={getSatelliteInnerFillClasses({
                isOverflow: true,
                isSelectionTarget,
                ghostState,
              })}
            >
              +{overflowCount}
            </span>
          ) : (
            <span
              className={getSatelliteInnerFillClasses({
                isOverflow: false,
                isSelectionTarget,
                ghostState,
              })}
            >
              <Box
                className="pointer-events-none size-3.5"
                aria-hidden="true"
              />
            </span>
          )}
        </div>
      </div>
    </>
  );
}

export const MiniSatelliteNode = memo(MiniSatelliteNodeInner);
MiniSatelliteNode.displayName = "MiniSatelliteNode";
