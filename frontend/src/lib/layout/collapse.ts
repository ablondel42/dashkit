/** Pure subtree visibility filter for collapsed hierarchy nodes. */

import type { GraphEdge, GraphNode } from "@/types/cockpit";
import type { CollapsedSubtreeResult } from "@/types/layout";

/** Hide strict descendants of collapsed nodes along parentId and hierarchy edges. */
export function filterCollapsedSubtrees<
  TNode extends GraphNode,
  TEdge extends GraphEdge,
>(nodes: TNode[], edges: TEdge[]): CollapsedSubtreeResult<TNode, TEdge> {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const childrenByParent = new Map<string, Set<string>>();

  const addChild = (parentId: string, childId: string): void => {
    if (parentId === childId) return;
    if (!nodeIds.has(parentId) || !nodeIds.has(childId)) return;
    let children = childrenByParent.get(parentId);
    if (!children) {
      children = new Set<string>();
      childrenByParent.set(parentId, children);
    }
    children.add(childId);
  };

  for (const node of nodes) {
    if (node.parentId) {
      addChild(node.parentId, node.id);
    }
  }

  for (const edge of edges) {
    if (edge.kind === "hierarchy") {
      addChild(edge.source, edge.target);
    }
  }

  const collectStrictDescendants = (rootId: string): Set<string> => {
    const descendants = new Set<string>();
    const queue = Array.from(childrenByParent.get(rootId) ?? []);
    let index = 0;

    while (index < queue.length) {
      const current = queue[index++];
      if (current === rootId || descendants.has(current)) continue;
      descendants.add(current);
      const nextChildren = childrenByParent.get(current);
      if (nextChildren) {
        for (const child of nextChildren) {
          if (child !== rootId && !descendants.has(child)) {
            queue.push(child);
          }
        }
      }
    }

    return descendants;
  };

  const hiddenIds = new Set<string>();
  const descendantsByCollapsed = new Map<string, Set<string>>();

  for (const node of nodes) {
    if (!node.collapsed) continue;
    const descendants = collectStrictDescendants(node.id);
    descendantsByCollapsed.set(node.id, descendants);
    for (const descendantId of descendants) {
      hiddenIds.add(descendantId);
    }
  }

  const visibleNodes = nodes.filter((node) => !hiddenIds.has(node.id));
  const visibleNodeIds = new Set(visibleNodes.map((node) => node.id));
  const visibleEdges = edges.filter(
    (edge) => visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target),
  );

  const hiddenDescendantCounts = new Map<string, number>();
  for (const node of visibleNodes) {
    if (!node.collapsed) continue;
    hiddenDescendantCounts.set(
      node.id,
      descendantsByCollapsed.get(node.id)?.size ?? 0,
    );
  }

  return {
    nodes: visibleNodes,
    edges: visibleEdges,
    hiddenDescendantCounts,
  };
}
