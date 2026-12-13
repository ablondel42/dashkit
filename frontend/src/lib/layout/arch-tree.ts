import { Position } from "@xyflow/react";
import type { Edge, Node } from "@xyflow/react";
import {
  ANCESTOR_NODE_HEIGHT,
  ANCESTOR_NODE_WIDTH,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  ROOT_NODE_HEIGHT,
  ROOT_NODE_WIDTH,
} from "@/constants/layout";
import { resolveDimension } from "@/lib/layout/geometry";
import type {
  CockpitEdgeData,
  CockpitNodeData,
  EdgeRouteData,
  EdgeRoutePoint,
  LayoutDirection,
} from "@/types/cockpit";
import type { NodeEntranceSchedule, RadialLayoutResult } from "@/types/layout";

interface ArchitectureTreeLayoutOptions<
  TNode extends Node<CockpitNodeData> = Node<CockpitNodeData>,
> {
  direction: LayoutDirection;
  ancestorNodes?: TNode[];
  preservedRingSchedules?: Map<string, NodeEntranceSchedule>;
  isLiveGeneration?: boolean;
}

interface PlacedNodeBox<TNode extends Node<CockpitNodeData>> {
  node: TNode;
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
}

const ANCESTOR_STACK_GAP = 24;
const DOWN_PARENT_TO_FOCUS_GAP = 40;
const DOWN_FOCUS_TO_CHILDREN_GAP = 64;
const DOWN_CHILD_SIBLING_GAP = 32;
const RIGHT_PARENT_TO_FOCUS_GAP = 56;
const RIGHT_FOCUS_TO_CHILDREN_GAP = 72;
const RIGHT_CHILD_SIBLING_GAP = 28;

export function computeArchitectureTreeLayout<
  TNode extends Node<CockpitNodeData> = Node<CockpitNodeData>,
  TEdge extends Edge<CockpitEdgeData> = Edge<CockpitEdgeData>,
>(
  rootNode: TNode | null,
  childNodes: TNode[],
  rfEdges: TEdge[],
  options: ArchitectureTreeLayoutOptions<TNode>,
): RadialLayoutResult<TNode, TEdge> {
  const {
    direction,
    ancestorNodes = [],
    preservedRingSchedules,
    isLiveGeneration = false,
  } = options;

  const rootW = rootNode
    ? resolveDimension(rootNode.measured?.width ?? rootNode.width, ROOT_NODE_WIDTH)
    : ROOT_NODE_WIDTH;
  const rootH = rootNode
    ? resolveDimension(rootNode.measured?.height ?? rootNode.height, ROOT_NODE_HEIGHT)
    : ROOT_NODE_HEIGHT;

  const sourcePosition =
    direction === "DOWN" ? Position.Bottom : Position.Right;
  const targetPosition = direction === "DOWN" ? Position.Top : Position.Left;

  const rootX = Math.round(-rootW / 2);
  const rootY = Math.round(-rootH / 2);
  const positionedRoot: TNode | null = rootNode
    ? {
        ...rootNode,
        parentId: undefined,
        position: { x: rootX, y: rootY },
        width: rootW,
        height: rootH,
        sourcePosition,
        targetPosition,
        data: {
          ...rootNode.data,
          entranceDelayMs: 0,
          entranceDurationMs: 160,
          entranceOffset: { x: 0, y: 0 },
        },
      }
    : null;

  const boxById = new Map<string, PlacedNodeBox<TNode>>();
  if (positionedRoot) {
    boxById.set(positionedRoot.id, {
      node: positionedRoot,
      x: rootX,
      y: rootY,
      width: rootW,
      height: rootH,
      cx: rootX + rootW / 2,
      cy: rootY + rootH / 2,
    });
  }

  const positionedAncestors: TNode[] = [];
  if (ancestorNodes.length > 0) {
    const ancSizes = ancestorNodes.map((anc) => ({
      width: resolveDimension(anc.measured?.width ?? anc.width, ANCESTOR_NODE_WIDTH),
      height: resolveDimension(
        anc.measured?.height ?? anc.height,
        ANCESTOR_NODE_HEIGHT,
      ),
    }));

    const maxAncW = ancSizes.reduce(
      (maxW, size) => Math.max(maxW, size.width),
      ANCESTOR_NODE_WIDTH,
    );

    const reversedAncestors: TNode[] = [];
    let prevTop = 0;

    for (let i = ancestorNodes.length - 1; i >= 0; i -= 1) {
      const anc = ancestorNodes[i];
      const { width: ancW, height: ancH } = ancSizes[i];
      const isImmediateParent = i === ancestorNodes.length - 1;

      let x = 0;
      let y = 0;

      if (direction === "DOWN") {
        x = Math.round(-ancW / 2);
        const bottom = isImmediateParent
          ? rootY - DOWN_PARENT_TO_FOCUS_GAP
          : prevTop - ANCESTOR_STACK_GAP;
        y = Math.round(bottom - ancH);
        prevTop = y;
      } else {
        const colCenterX = rootX - RIGHT_PARENT_TO_FOCUS_GAP - maxAncW / 2;
        x = Math.round(colCenterX - ancW / 2);
        if (isImmediateParent) {
          y = Math.round(-ancH / 2);
        } else {
          y = Math.round(prevTop - ANCESTOR_STACK_GAP - ancH);
        }
        prevTop = y;
      }

      const placed: TNode = {
        ...anc,
        parentId: undefined,
        position: { x, y },
        width: ancW,
        height: ancH,
        sourcePosition: direction === "DOWN" || !isImmediateParent
          ? Position.Bottom
          : Position.Right,
        targetPosition: Position.Top,
        data: {
          ...anc.data,
          entranceDelayMs: 0,
          entranceDurationMs: 160,
          entranceOffset: { x: 0, y: 0 },
        },
      };

      reversedAncestors.push(placed);
      boxById.set(placed.id, {
        node: placed,
        x,
        y,
        width: ancW,
        height: ancH,
        cx: x + ancW / 2,
        cy: y + ancH / 2,
      });
    }

    reversedAncestors.reverse();
    positionedAncestors.push(...reversedAncestors);
  }

  const ringSchedulesById = new Map<string, NodeEntranceSchedule>();
  const edgeScheduleByTargetId = new Map<
    string,
    { delayMs: number; durationMs: number }
  >();
  for (const anc of positionedAncestors) {
    edgeScheduleByTargetId.set(anc.id, { delayMs: 0, durationMs: 160 });
  }
  if (positionedRoot) {
    edgeScheduleByTargetId.set(positionedRoot.id, {
      delayMs: 0,
      durationMs: 160,
    });
  }

  const positionedChildren: TNode[] = [];
  if (childNodes.length > 0) {
    const childSizes = childNodes.map((child) => ({
      width: resolveDimension(
        child.measured?.width ?? child.width,
        DEFAULT_NODE_WIDTH,
      ),
      height: resolveDimension(
        child.measured?.height ?? child.height,
        DEFAULT_NODE_HEIGHT,
      ),
    }));

    const isSameScopeUpdate = preservedRingSchedules !== undefined;
    const totalW =
      childSizes.reduce((sum, s) => sum + s.width, 0) +
      Math.max(0, childSizes.length - 1) * DOWN_CHILD_SIBLING_GAP;
    const totalH =
      childSizes.reduce((sum, s) => sum + s.height, 0) +
      Math.max(0, childSizes.length - 1) * RIGHT_CHILD_SIBLING_GAP;

    let cursorX = Math.round(-totalW / 2);
    let cursorY = Math.round(-totalH / 2);

    childNodes.forEach((child, index) => {
      const { width: childW, height: childH } = childSizes[index];
      const x =
        direction === "DOWN"
          ? cursorX
          : Math.round(rootX + rootW + RIGHT_FOCUS_TO_CHILDREN_GAP);
      const y =
        direction === "DOWN"
          ? Math.round(rootY + rootH + DOWN_FOCUS_TO_CHILDREN_GAP)
          : cursorY;

      if (direction === "DOWN") {
        cursorX += childW + DOWN_CHILD_SIBLING_GAP;
      } else {
        cursorY += childH + RIGHT_CHILD_SIBLING_GAP;
      }

      const preserved = preservedRingSchedules?.get(child.id);
      const schedule: NodeEntranceSchedule = preserved
        ? preserved
        : isSameScopeUpdate
          ? isLiveGeneration
            ? { nodeDelayMs: index * 120 + 180, nodeDurationMs: 420 }
            : { nodeDelayMs: 100, nodeDurationMs: 220 }
          : { nodeDelayMs: 220, nodeDurationMs: 220 };

      ringSchedulesById.set(child.id, schedule);
      edgeScheduleByTargetId.set(child.id, {
        delayMs: schedule.nodeDelayMs,
        durationMs: schedule.nodeDurationMs,
      });

      const placed: TNode = {
        ...child,
        parentId: undefined,
        position: { x, y },
        width: childW,
        height: childH,
        sourcePosition,
        targetPosition,
        data: {
          ...child.data,
          entranceDelayMs: schedule.nodeDelayMs,
          entranceDurationMs: schedule.nodeDurationMs,
          entranceOffset:
            direction === "DOWN" ? { x: 0, y: -10 } : { x: -10, y: 0 },
        },
      };

      positionedChildren.push(placed);
      boxById.set(placed.id, {
        node: placed,
        x,
        y,
        width: childW,
        height: childH,
        cx: x + childW / 2,
        cy: y + childH / 2,
      });
    });
  }

  const immediateParentId =
    positionedAncestors.length > 0
      ? positionedAncestors[positionedAncestors.length - 1].id
      : null;

  const routedEdges = rfEdges.map((edge) => {
    if (!edge.data) return edge;
    const srcBox = boxById.get(edge.source);
    const dstBox = boxById.get(edge.target);
    const edgeSchedule = edgeScheduleByTargetId.get(edge.target);

    let route: EdgeRouteData | null = null;
    if (srcBox && dstBox) {
      let points: EdgeRoutePoint[];
      const isAncestorToAncestor =
        positionedRoot &&
        edge.source !== positionedRoot.id &&
        edge.target !== positionedRoot.id;
      const isParentToFocus =
        positionedRoot &&
        edge.target === positionedRoot.id &&
        edge.source === immediateParentId;

      if (direction === "DOWN" || isAncestorToAncestor) {
        const sx = srcBox.cx;
        const sy = srcBox.y + srcBox.height;
        const tx = dstBox.cx;
        const ty = dstBox.y;
        if (Math.abs(sx - tx) < 1) {
          points = [
            { x: sx, y: sy },
            { x: tx, y: ty },
          ];
        } else {
          const midY = sy + DOWN_FOCUS_TO_CHILDREN_GAP / 2;
          points = [
            { x: sx, y: sy },
            { x: sx, y: midY },
            { x: tx, y: midY },
            { x: tx, y: ty },
          ];
        }
      } else if (isParentToFocus) {
        points = [
          { x: srcBox.x + srcBox.width, y: srcBox.cy },
          { x: dstBox.x, y: dstBox.cy },
        ];
      } else {
        const sx = srcBox.x + srcBox.width;
        const sy = srcBox.cy;
        const tx = dstBox.x;
        const ty = dstBox.cy;
        if (Math.abs(sy - ty) < 1) {
          points = [
            { x: sx, y: sy },
            { x: tx, y: ty },
          ];
        } else {
          const midX = sx + RIGHT_FOCUS_TO_CHILDREN_GAP / 2;
          points = [
            { x: sx, y: sy },
            { x: midX, y: sy },
            { x: midX, y: ty },
            { x: tx, y: ty },
          ];
        }
      }

      route = {
        points,
        sourceOrigin: { x: srcBox.x, y: srcBox.y },
        targetOrigin: { x: dstBox.x, y: dstBox.y },
      };
    }

    return {
      ...edge,
      data: {
        ...edge.data,
        route,
        edgeStyle: "orthogonal" as const,
        ...(edgeSchedule
          ? {
              entranceDelayMs: edgeSchedule.delayMs,
              entranceDurationMs: edgeSchedule.durationMs,
            }
          : {}),
      },
    };
  });

  return {
    nodes: [
      ...positionedAncestors,
      ...(positionedRoot ? [positionedRoot] : []),
      ...positionedChildren,
    ],
    edges: routedEdges,
    ringSchedulesById,
  };
}
