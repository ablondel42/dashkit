/** Extensible diagram view registry and pure Architecture / Container graph projection. */

import type { DiagramViewId } from "@/types/cockpit";
import type {
  ArchitectureBreadcrumb,
  ArchitectureProjection,
  DiagramViewMeta,
  PreviewEdge,
  PreviewGraph,
  PreviewNode,
} from "@/types/layout";

export const DIAGRAM_VIEWS: readonly DiagramViewMeta[] = [
  {
    id: "architecture",
    label: "Components",
    shortLabel: "Components",
    description:
      "Centered system overview with top-level components arranged radially",
    supportsDirection: false,
    supportsEdgeFilter: false,
  },
  {
    id: "graph",
    label: "Full Graph",
    shortLabel: "Full Graph",
    description:
      "All components, nested subtrees, hierarchy tree, and detailed flows",
    supportsDirection: true,
    supportsEdgeFilter: true,
  },
];

const DIAGRAM_VIEW_MAP = new Map<DiagramViewId, DiagramViewMeta>(
  DIAGRAM_VIEWS.map((view) => [view.id, view]),
);

/**
 * Return registry metadata for the requested diagram view ID.
 */
export function getDiagramViewMeta(id: DiagramViewId): DiagramViewMeta {
  return DIAGRAM_VIEW_MAP.get(id) ?? DIAGRAM_VIEWS[0];
}

/**
 * Project a full Dashkit graph into a clean centered radial Architecture view:
 * either the root system node or a drilled-in subtree parent at center, its direct
 * children on the outer ring, and clean hierarchy spokes connecting them.
 */
export function projectArchitectureGraph(
  preview: PreviewGraph,
  focusNodeId?: string | null,
): ArchitectureProjection {
  const systemNode =
    preview.nodes.find((node) => !node.parentId) ??
    preview.nodes.find(
      (node) => node.kind === "system" || node.id === "system",
    ) ??
    null;
  const systemId = systemNode?.id ?? "";

  const nodeById = new Map<string, PreviewNode>();
  for (const node of preview.nodes) {
    nodeById.set(node.id, node);
  }

  const parentById = new Map<string, string>();
  for (const node of preview.nodes) {
    if (
      node.id !== systemId &&
      node.parentId &&
      node.parentId !== node.id &&
      nodeById.has(node.parentId)
    ) {
      parentById.set(node.id, node.parentId);
    }
  }

  const hierarchyEdgeByPair = new Map<string, PreviewEdge>();
  const deferredHierarchyEdges: PreviewEdge[] = [];
  for (const edge of preview.edges) {
    if (
      edge.kind !== "hierarchy" ||
      edge.source === edge.target ||
      !nodeById.has(edge.source) ||
      !nodeById.has(edge.target)
    ) {
      continue;
    }

    const pairKey = `${edge.source}->${edge.target}`;
    const existing = hierarchyEdgeByPair.get(pairKey);
    if (
      !existing ||
      (existing.ghostState === "deleted" && edge.ghostState !== "deleted")
    ) {
      hierarchyEdgeByPair.set(pairKey, edge);
    }

    if (edge.target === systemId || parentById.has(edge.target)) {
      continue;
    }
    if (edge.ghostState !== "deleted") {
      parentById.set(edge.target, edge.source);
    } else {
      deferredHierarchyEdges.push(edge);
    }
  }

  for (const edge of deferredHierarchyEdges) {
    if (!parentById.has(edge.target)) {
      parentById.set(edge.target, edge.source);
    }
  }

  const requestedFocus =
    focusNodeId && focusNodeId !== systemId ? focusNodeId : null;
  const matchedFocus = requestedFocus
    ? (nodeById.get(requestedFocus) ?? null)
    : null;
  const fallbackTriggered = Boolean(requestedFocus && !matchedFocus);
  const focusNode = matchedFocus ?? systemNode;
  const focusId = focusNode?.id ?? systemId;
  const isSubtree = Boolean(
    focusNode && systemNode && focusNode.id !== systemNode.id,
  );

  const breadcrumbs: ArchitectureBreadcrumb[] = [];
  if (focusNode) {
    const visited = new Set<string>();
    let current: PreviewNode | undefined = focusNode;
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      breadcrumbs.push({
        id: current.id,
        name: current.name,
        kind: current.kind,
      });
      if (current.id === systemId) break;
      const parentId = parentById.get(current.id);
      current = parentId ? nodeById.get(parentId) : undefined;
    }
    breadcrumbs.reverse();
    if (systemNode && breadcrumbs[0]?.id !== systemNode.id) {
      breadcrumbs.unshift({
        id: systemNode.id,
        name: systemNode.name,
        kind: systemNode.kind,
      });
    }
  }

  const childrenByParent = new Map<string, PreviewNode[]>();
  for (const node of preview.nodes) {
    if (node.id === systemId) continue;
    let resolvedParentId = parentById.get(node.id) ?? null;
    if (!resolvedParentId) {
      // Never promote a node with an explicit missing parentId onto root "system".
      if (
        typeof node.parentId === "string" &&
        node.parentId.length > 0 &&
        !nodeById.has(node.parentId)
      ) {
        continue;
      }
      resolvedParentId = systemNode ? systemId : null;
    }
    if (!resolvedParentId) continue;
    const existing = childrenByParent.get(resolvedParentId);
    if (existing) {
      existing.push(node);
    } else {
      childrenByParent.set(resolvedParentId, [node]);
    }
  }

  const allChildren = focusNode
    ? (childrenByParent.get(focusNode.id) ?? [])
    : [];

  const countStrictDescendants = (rootId: string): number => {
    const descendants = new Set<string>();
    const queue = [...(childrenByParent.get(rootId) ?? [])];
    let index = 0;

    while (index < queue.length) {
      const child = queue[index++];
      if (child.id === rootId || descendants.has(child.id)) continue;
      descendants.add(child.id);
      const grandChildren = childrenByParent.get(child.id);
      if (grandChildren) {
        for (const grandChild of grandChildren) {
          if (grandChild.id !== rootId && !descendants.has(grandChild.id)) {
            queue.push(grandChild);
          }
        }
      }
    }

    return descendants.size;
  };

  const directChildCountById = new Map<string, number>();
  const internalChildCountById = new Map<string, number>();
  const directChildrenById = new Map<string, PreviewNode[]>();
  const satelliteEdgesByParentId = new Map<string, PreviewEdge[]>();

  if (focusNode) {
    directChildCountById.set(focusNode.id, allChildren.length);
    internalChildCountById.set(
      focusNode.id,
      countStrictDescendants(focusNode.id),
    );
  }

  for (const child of allChildren) {
    const subChildren = childrenByParent.get(child.id) ?? [];
    directChildCountById.set(child.id, subChildren.length);
    internalChildCountById.set(child.id, countStrictDescendants(child.id));
    if (subChildren.length > 0) {
      directChildrenById.set(child.id, subChildren);
      satelliteEdgesByParentId.set(
        child.id,
        subChildren.map((subChild) => {
          const existing = hierarchyEdgeByPair.get(
            `${child.id}->${subChild.id}`,
          );
          if (existing) return existing;
          return {
            id: `arch-sat-hier-${child.id}-${subChild.id}`,
            source: child.id,
            target: subChild.id,
            label: "",
            kind: "hierarchy",
            ghostState: subChild.ghostState,
          };
        }),
      );
    }
  }

  const rootHasChildren = allChildren.length > 0;
  const containers = allChildren;

  const edges: PreviewEdge[] = [];
  if (focusNode) {
    for (const container of containers) {
      const existingEdge = hierarchyEdgeByPair.get(
        `${focusId}->${container.id}`,
      );
      if (existingEdge) {
        edges.push(existingEdge);
      } else {
        edges.push({
          id: `arch-hier-${focusId}-${container.id}`,
          source: focusId,
          target: container.id,
          label: "",
          kind: "hierarchy",
          ghostState: container.ghostState,
        });
      }
    }
  }

  return {
    systemNode,
    focusNode,
    isSubtree,
    fallbackTriggered,
    breadcrumbs,
    containers,
    rootHasChildren,
    directChildCountById,
    internalChildCountById,
    directChildrenById,
    satelliteEdgesByParentId,
    edges,
  };
}
