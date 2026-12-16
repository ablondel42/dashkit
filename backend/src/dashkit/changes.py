from typing import Any
from uuid import uuid4

from dashkit.models import (
    ApplyMode,
    ChangeStatus,
    CreateChangeRequest,
    CreateEdgeRequest,
    CreateNodeRequest,
    GraphEdge,
    GraphNode,
    PendingChange,
    Project,
    UpdateNodeRequest,
    utc_now_iso,
)
from dashkit.project_store import (
    DEFAULT_PROJECT_NAME,
    EntityNotFoundError,
    collect_subtree_node_ids,
    find_root_node,
    has_edge_duplicate,
    make_edge_id,
    make_node_id,
    would_create_parent_cycle,
)


def _new_change_id() -> str:
    return f"chg-{uuid4().hex[:10]}"


def _apply_node_create(
    project_name_ref: list[str],
    nodes: list[GraphNode],
    nodes_by_id: dict[str, GraphNode],
    change: PendingChange,
) -> bool:
    if change.target_id in nodes_by_id:
        return False
    raw = dict(change.payload)
    raw["id"] = change.target_id
    raw.setdefault("kind", "component")
    raw.setdefault("createdBy", "agent")
    if not raw.get("createdAt") and not raw.get("created_at"):
        raw["createdAt"] = change.created_at
    try:
        node = GraphNode.model_validate(raw)
    except Exception:
        return False
    if node.kind != "component":
        return False
    if not node.name.strip():
        return False
    node.name = node.name.strip()
    if node.parent_id is None:
        if find_root_node(nodes) is not None:
            return False
    elif node.parent_id not in nodes_by_id:
        return False
    nodes.append(node)
    nodes_by_id[node.id] = node
    if node.parent_id is None and project_name_ref[0] == DEFAULT_PROJECT_NAME:
        project_name_ref[0] = node.name
    return True


def _apply_node_update(
    nodes_by_id: dict[str, GraphNode],
    edges: list[GraphEdge],
    change: PendingChange,
) -> bool:
    node = nodes_by_id.get(change.target_id)
    if node is None:
        return False
    try:
        patch = UpdateNodeRequest.model_validate(change.payload)
    except Exception:
        return False

    fields = patch.model_fields_set
    if "kind" in fields and patch.kind is not None:
        node.kind = patch.kind

    if "container_type" in fields:
        node.container_type = patch.container_type

    if "name" in fields and patch.name is not None:
        cleaned = patch.name.strip()
        if not cleaned:
            return False
        node.name = cleaned

    if "description" in fields and patch.description is not None:
        node.description = patch.description
    if "tags" in fields and patch.tags is not None:
        node.tags = list(patch.tags)
    if "prompt" in fields and patch.prompt is not None:
        node.prompt = patch.prompt
    if "isolated_session" in fields and patch.isolated_session is not None:
        node.isolated_session = patch.isolated_session
    if "collapsed" in fields and patch.collapsed is not None:
        node.collapsed = patch.collapsed

    if "parent_id" in fields:
        new_parent = patch.parent_id
        if new_parent is None:
            other_root = next(
                (
                    candidate
                    for candidate in nodes_by_id.values()
                    if candidate.id != node.id and candidate.parent_id is None
                ),
                None,
            )
            if other_root is not None:
                return False
        else:
            if new_parent not in nodes_by_id:
                return False
            if would_create_parent_cycle(nodes_by_id, node.id, new_parent):
                return False
        node.parent_id = new_parent
        edges[:] = [e for e in edges if not (e.kind == "hierarchy" and e.target == node.id)]
        if new_parent is not None and not has_edge_duplicate(
            edges, new_parent, node.id, "hierarchy"
        ):
            edge_id = make_edge_id(new_parent, node.id, "hierarchy", (e.id for e in edges))
            edges.append(GraphEdge(id=edge_id, source=new_parent, target=node.id, kind="hierarchy"))

    return True


def _apply_node_delete(
    nodes: list[GraphNode],
    nodes_by_id: dict[str, GraphNode],
    edges: list[GraphEdge],
    removed_edge_ids: set[str],
    change: PendingChange,
) -> bool:
    if change.target_id not in nodes_by_id:
        return False

    subtree_ids = collect_subtree_node_ids(nodes, edges, change.target_id)
    for node_id in subtree_ids:
        nodes_by_id.pop(node_id, None)
    nodes[:] = [n for n in nodes if n.id not in subtree_ids]

    kept_edges: list[GraphEdge] = []
    for edge in edges:
        if edge.source in subtree_ids or edge.target in subtree_ids:
            removed_edge_ids.add(edge.id)
        else:
            kept_edges.append(edge)
    edges[:] = kept_edges
    return True


def _apply_edge_create(
    nodes_by_id: dict[str, GraphNode],
    edges: list[GraphEdge],
    change: PendingChange,
) -> bool:
    raw = dict(change.payload)
    raw["id"] = change.target_id
    try:
        edge = GraphEdge.model_validate(raw)
    except Exception:
        return False

    if edge.source not in nodes_by_id or edge.target not in nodes_by_id:
        return False
    if edge.source == edge.target:
        return False
    if has_edge_duplicate(edges, edge.source, edge.target, edge.kind):
        return False
    if any(existing.id == edge.id for existing in edges):
        return False

    if edge.kind == "hierarchy":
        if would_create_parent_cycle(nodes_by_id, edge.target, edge.source):
            return False
        nodes_by_id[edge.target].parent_id = edge.source
        edges[:] = [e for e in edges if not (e.kind == "hierarchy" and e.target == edge.target)]

    edges.append(edge)
    return True


def _apply_edge_delete(
    nodes_by_id: dict[str, GraphNode],
    edges: list[GraphEdge],
    removed_edge_ids: set[str],
    change: PendingChange,
) -> bool:
    target_edge = next((e for e in edges if e.id == change.target_id), None)
    if target_edge is not None:
        edges[:] = [e for e in edges if e.id != change.target_id]
        if target_edge.kind == "hierarchy":
            child = nodes_by_id.get(target_edge.target)
            if child is not None and child.parent_id == target_edge.source:
                child.parent_id = None
        return True
    return change.target_id in removed_edge_ids


def _replay_changes(
    project: Project,
    changes: list[PendingChange],
) -> tuple[str, list[GraphNode], list[GraphEdge], list[str], list[str]]:
    nodes = [n.model_copy(deep=True) for n in project.nodes]
    edges = [e.model_copy(deep=True) for e in project.edges]
    nodes_by_id = {n.id: n for n in nodes}
    project_name_ref = [project.name]
    removed_edge_ids: set[str] = set()
    applied_ids: list[str] = []
    skipped_ids: list[str] = []

    for change in changes:
        if change.op == "create_node":
            ok = _apply_node_create(project_name_ref, nodes, nodes_by_id, change)
        elif change.op == "update_node":
            ok = _apply_node_update(nodes_by_id, edges, change)
        elif change.op == "delete_node":
            ok = _apply_node_delete(nodes, nodes_by_id, edges, removed_edge_ids, change)
        elif change.op == "create_edge":
            ok = _apply_edge_create(nodes_by_id, edges, change)
        else:
            ok = _apply_edge_delete(nodes_by_id, edges, removed_edge_ids, change)
        (applied_ids if ok else skipped_ids).append(change.id)

    return project_name_ref[0], nodes, edges, applied_ids, skipped_ids


def compute_projected_graph(project: Project) -> tuple[list[GraphNode], list[GraphEdge]]:
    active_changes = [c for c in project.pending_changes if c.status != "rejected"]
    _, nodes, edges, _, _ = _replay_changes(project, active_changes)
    return nodes, edges


def _all_known_edge_ids(project: Project, projected_edges: list[GraphEdge]) -> set[str]:
    ids = {e.id for e in project.edges}
    ids.update(e.id for e in projected_edges)
    ids.update(c.target_id for c in project.pending_changes if c.op == "create_edge")
    return ids


def _record_create_node(
    project: Project,
    req: CreateChangeRequest,
    proj_nodes: list[GraphNode],
    proj_edges: list[GraphEdge],
) -> list[PendingChange]:
    proj_nodes_by_id = {n.id: n for n in proj_nodes}
    raw: dict[str, Any] = dict(req.payload)
    raw.setdefault("createdBy", "agent")
    if req.target_id is not None and "id" not in raw:
        raw["id"] = req.target_id
    parsed = CreateNodeRequest.model_validate(raw)

    cleaned_name = parsed.name.strip()
    if not cleaned_name:
        raise ValueError("Node name cannot be empty")

    taken_node_ids = set(proj_nodes_by_id.keys()) | {
        c.target_id
        for c in project.pending_changes
        if c.op == "create_node" and c.status != "rejected"
    }
    node_id = (
        parsed.id.strip() if parsed.id is not None else make_node_id(cleaned_name, taken_node_ids)
    )
    if not node_id:
        raise ValueError("Node ID cannot be empty")
    if parsed.kind != "component":
        raise ValueError("Pending nodes must have kind 'component'")
    if node_id in proj_nodes_by_id:
        raise ValueError(f"Node '{node_id}' already exists in projected graph")

    if parsed.parent_id is not None:
        if parsed.parent_id not in proj_nodes_by_id:
            raise ValueError(f"Parent node '{parsed.parent_id}' does not exist in projected graph")
        if parsed.parent_id == node_id:
            raise ValueError("A node cannot be its own parent")
    else:
        existing_root = find_root_node(proj_nodes)
        if existing_root is not None:
            raise ValueError(
                f"Project already has a root node '{existing_root.id}'; "
                f"pass parent_id='{existing_root.id}' (or another existing node ID) "
                "to attach child components"
            )

    now = utc_now_iso()
    node = GraphNode(
        id=node_id,
        kind=parsed.kind,
        container_type=parsed.container_type,
        name=cleaned_name,
        description=parsed.description,
        tags=list(parsed.tags),
        prompt=parsed.prompt,
        parent_id=parsed.parent_id,
        isolated_session=parsed.isolated_session,
        collapsed=parsed.collapsed,
        created_by=parsed.created_by,
        created_at=now,
    )
    node_change = PendingChange(
        id=_new_change_id(),
        op="create_node",
        status="pending",
        target_id=node.id,
        summary=req.summary or f"Create node '{node.name}'",
        payload=node.model_dump(mode="json", by_alias=True),
        before=None,
        source_node_id=req.source_node_id,
        created_at=now,
    )
    created = [node_change]

    if parsed.parent_id is not None and not has_edge_duplicate(
        proj_edges, parsed.parent_id, node.id, "hierarchy"
    ):
        edge_id = make_edge_id(
            parsed.parent_id,
            node.id,
            "hierarchy",
            _all_known_edge_ids(project, proj_edges),
        )
        edge = GraphEdge(id=edge_id, source=parsed.parent_id, target=node.id, kind="hierarchy")
        edge_change = PendingChange(
            id=_new_change_id(),
            op="create_edge",
            status="pending",
            target_id=edge.id,
            summary=f"Link '{parsed.parent_id}' -> '{node.name}'",
            payload=edge.model_dump(mode="json", by_alias=True),
            before=None,
            source_node_id=req.source_node_id,
        )
        created.append(edge_change)

    project.pending_changes.extend(created)
    return created


def _record_update_node(
    project: Project,
    req: CreateChangeRequest,
    proj_nodes: list[GraphNode],
) -> list[PendingChange]:
    proj_nodes_by_id = {n.id: n for n in proj_nodes}
    target_id = req.target_id or req.payload.get("id")
    if not isinstance(target_id, str) or not target_id.strip():
        raise ValueError("update_node requires targetId")
    existing = proj_nodes_by_id.get(target_id)
    if existing is None:
        raise ValueError(f"Node '{target_id}' does not exist in projected graph")

    patch = UpdateNodeRequest.model_validate(req.payload)
    fields = patch.model_fields_set
    if not fields:
        raise ValueError("update_node payload must contain at least one editable field")

    if "name" in fields and (patch.name is None or not patch.name.strip()):
        raise ValueError("Node name cannot be empty")
    if "parent_id" in fields:
        if patch.parent_id is None:
            other_root = next(
                (n for n in proj_nodes if n.id != target_id and n.parent_id is None),
                None,
            )
            if other_root is not None:
                raise ValueError(f"Project already has a root node '{other_root.id}'")
        else:
            if patch.parent_id not in proj_nodes_by_id:
                raise ValueError(
                    f"Parent node '{patch.parent_id}' does not exist in projected graph"
                )
            if would_create_parent_cycle(proj_nodes_by_id, target_id, patch.parent_id):
                raise ValueError("Reparenting would introduce a hierarchy cycle")

    change = PendingChange(
        id=_new_change_id(),
        op="update_node",
        status="pending",
        target_id=target_id,
        summary=req.summary or f"Update node '{existing.name}'",
        payload=patch.model_dump(mode="json", by_alias=True, exclude_unset=True),
        before=existing.model_dump(mode="json", by_alias=True),
        source_node_id=req.source_node_id,
    )
    project.pending_changes.append(change)
    return [change]


def _record_delete_node(
    project: Project,
    req: CreateChangeRequest,
    proj_nodes: list[GraphNode],
    proj_edges: list[GraphEdge],
) -> list[PendingChange]:
    proj_nodes_by_id = {n.id: n for n in proj_nodes}
    target_id = req.target_id or req.payload.get("id")
    if not isinstance(target_id, str) or not target_id.strip():
        raise ValueError("delete_node requires targetId")
    if req.source_node_id and target_id == req.source_node_id:
        raise ValueError(
            f"Cannot delete the active node '{target_id}' from its own chat message"
        )
    existing = proj_nodes_by_id.get(target_id)
    if existing is None:
        raise ValueError(f"Node '{target_id}' does not exist in projected graph")

    subtree_ids = collect_subtree_node_ids(proj_nodes, proj_edges, target_id)
    descendant_count = max(0, len(subtree_ids) - 1)
    default_summary = (
        f"Delete subtree '{existing.name}' (+{descendant_count} descendant"
        f"{'' if descendant_count == 1 else 's'})"
        if descendant_count > 0
        else f"Delete node '{existing.name}'"
    )

    created: list[PendingChange] = [
        PendingChange(
            id=_new_change_id(),
            op="delete_node",
            status="pending",
            target_id=target_id,
            summary=req.summary or default_summary,
            payload={},
            before=existing.model_dump(mode="json", by_alias=True),
            source_node_id=req.source_node_id,
        )
    ]

    for edge in proj_edges:
        if edge.source in subtree_ids or edge.target in subtree_ids:
            created.append(
                PendingChange(
                    id=_new_change_id(),
                    op="delete_edge",
                    status="pending",
                    target_id=edge.id,
                    summary=f"Delete edge '{edge.source}' -> '{edge.target}'",
                    payload={},
                    before=edge.model_dump(mode="json", by_alias=True),
                    source_node_id=req.source_node_id,
                )
            )

    project.pending_changes.extend(created)
    return created


def _record_create_edge(
    project: Project,
    req: CreateChangeRequest,
    proj_nodes: list[GraphNode],
    proj_edges: list[GraphEdge],
) -> list[PendingChange]:
    proj_nodes_by_id = {n.id: n for n in proj_nodes}
    raw = dict(req.payload)
    if req.target_id is not None and "id" not in raw:
        raw["id"] = req.target_id
    parsed = CreateEdgeRequest.model_validate(raw)

    if parsed.source not in proj_nodes_by_id:
        raise ValueError(f"Source node '{parsed.source}' does not exist in projected graph")
    if parsed.target not in proj_nodes_by_id:
        raise ValueError(f"Target node '{parsed.target}' does not exist in projected graph")
    if parsed.source == parsed.target:
        raise ValueError("Self-loop edges are not allowed")
    if parsed.kind == "hierarchy" and would_create_parent_cycle(
        proj_nodes_by_id, parsed.target, parsed.source
    ):
        raise ValueError("Hierarchy edge would introduce a cycle")

    if has_edge_duplicate(proj_edges, parsed.source, parsed.target, parsed.kind):
        return []

    known_edge_ids = _all_known_edge_ids(project, proj_edges)
    edge_id = (
        parsed.id.strip()
        if parsed.id is not None
        else make_edge_id(parsed.source, parsed.target, parsed.kind, known_edge_ids)
    )
    if not edge_id:
        raise ValueError("Edge ID cannot be empty")
    if any(e.id == edge_id for e in proj_edges):
        raise ValueError(f"Edge '{edge_id}' already exists in projected graph")

    edge = GraphEdge(
        id=edge_id,
        source=parsed.source,
        target=parsed.target,
        label=parsed.label,
        kind=parsed.kind,
    )
    change = PendingChange(
        id=_new_change_id(),
        op="create_edge",
        status="pending",
        target_id=edge.id,
        summary=req.summary or f"Connect '{edge.source}' -> '{edge.target}'",
        payload=edge.model_dump(mode="json", by_alias=True),
        before=None,
        source_node_id=req.source_node_id,
    )
    project.pending_changes.append(change)
    return [change]


def _record_delete_edge(
    project: Project,
    req: CreateChangeRequest,
    proj_edges: list[GraphEdge],
) -> list[PendingChange]:
    target_id = req.target_id or req.payload.get("id")
    if not isinstance(target_id, str) or not target_id.strip():
        raise ValueError("delete_edge requires targetId")
    existing = next((e for e in proj_edges if e.id == target_id), None)
    if existing is None:
        raise ValueError(f"Edge '{target_id}' does not exist in projected graph")

    change = PendingChange(
        id=_new_change_id(),
        op="delete_edge",
        status="pending",
        target_id=target_id,
        summary=req.summary or f"Delete edge '{existing.source}' -> '{existing.target}'",
        payload={},
        before=existing.model_dump(mode="json", by_alias=True),
        source_node_id=req.source_node_id,
    )
    project.pending_changes.append(change)
    return [change]


def record_change(project: Project, req: CreateChangeRequest) -> list[PendingChange]:
    proj_nodes, proj_edges = compute_projected_graph(project)
    if req.op == "create_node":
        return _record_create_node(project, req, proj_nodes, proj_edges)
    if req.op == "update_node":
        return _record_update_node(project, req, proj_nodes)
    if req.op == "delete_node":
        return _record_delete_node(project, req, proj_nodes, proj_edges)
    if req.op == "create_edge":
        return _record_create_edge(project, req, proj_nodes, proj_edges)
    if req.op == "delete_edge":
        return _record_delete_edge(project, req, proj_edges)
    raise ValueError(f"Unsupported change op: {req.op}")


def set_change_status(project: Project, change_id: str, status: ChangeStatus) -> Project:
    change = next((c for c in project.pending_changes if c.id == change_id), None)
    if change is None:
        raise EntityNotFoundError(f"Pending change '{change_id}' not found")
    change.status = status
    return project


def set_changes_status(
    project: Project,
    change_ids: list[str],
    status: ChangeStatus,
) -> list[PendingChange]:
    ordered_ids: list[str] = []
    seen: set[str] = set()
    for raw_id in change_ids:
        cleaned = raw_id.strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            ordered_ids.append(cleaned)
    if not ordered_ids:
        raise ValueError("At least one change ID is required")

    by_id = {c.id: c for c in project.pending_changes}
    updated_changes: list[PendingChange] = []
    for cid in ordered_ids:
        change = by_id.get(cid)
        if change is None:
            raise EntityNotFoundError(f"Pending change '{cid}' not found")
        updated_changes.append(change)

    for change in updated_changes:
        change.status = status
    return updated_changes


def _read_payload_parent_id(payload: dict[str, Any]) -> str | None:
    raw = payload.get("parentId") if "parentId" in payload else payload.get("parent_id")
    return raw if isinstance(raw, str) and raw else None


def apply_selected_changes(
    project: Project,
    change_ids: list[str],
) -> tuple[Project, list[str], list[str]]:
    ordered_ids: list[str] = []
    seen: set[str] = set()
    for raw_id in change_ids:
        cleaned = raw_id.strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            ordered_ids.append(cleaned)
    if not ordered_ids:
        raise ValueError("At least one change ID is required")

    index_by_id = {change.id: idx for idx, change in enumerate(project.pending_changes)}
    by_id = {change.id: change for change in project.pending_changes}
    targets: list[tuple[int, PendingChange]] = []
    for cid in ordered_ids:
        change = by_id.get(cid)
        if change is None:
            raise EntityNotFoundError(f"Pending change '{cid}' not found")
        targets.append((index_by_id[cid], change))

    target_id_set = set(ordered_ids)
    committed_node_ids = {node.id for node in project.nodes}
    create_by_node_id: dict[str, PendingChange] = {}
    updates_by_node_id: dict[str, list[PendingChange]] = {}

    for change in project.pending_changes:
        if change.status == "rejected" and change.id not in target_id_set:
            continue
        if change.op == "create_node":
            create_by_node_id[change.target_id] = change
        elif change.op == "update_node":
            updates_by_node_id.setdefault(change.target_id, []).append(change)

    selected_node_ids: set[str] = set()
    enqueued: set[tuple[str, bool, int | None]] = set()
    queue: list[tuple[str, bool, int | None]] = []

    def enqueue_node(
        node_id: str | None,
        *,
        include_all_updates: bool = True,
        up_to_index: int | None = None,
    ) -> None:
        if not node_id or node_id in committed_node_ids:
            return
        key = (node_id, include_all_updates, None if include_all_updates else up_to_index)
        if key not in enqueued:
            enqueued.add(key)
            queue.append(key)

    for target_idx, target in targets:
        if target.op == "create_node":
            enqueue_node(target.target_id, include_all_updates=True)
        elif target.op == "update_node":
            selected_node_ids.add(target.id)
            if target.target_id not in committed_node_ids:
                enqueue_node(target.target_id, include_all_updates=False, up_to_index=target_idx)
            target_parent = _read_payload_parent_id(target.payload)
            if target_parent is not None:
                enqueue_node(target_parent, include_all_updates=True)
        elif target.op == "delete_node":
            selected_node_ids.add(target.id)
            if target.target_id not in committed_node_ids:
                enqueue_node(target.target_id, include_all_updates=False, up_to_index=target_idx)
        elif target.op == "create_edge":
            selected_node_ids.add(target.id)
            raw_src = target.payload.get("source")
            raw_dst = target.payload.get("target")
            if isinstance(raw_src, str) and raw_src:
                enqueue_node(raw_src, include_all_updates=True)
            if isinstance(raw_dst, str) and raw_dst:
                enqueue_node(raw_dst, include_all_updates=True)
        else:
            selected_node_ids.add(target.id)

    while queue:
        nid, include_all_updates, up_to_index = queue.pop(0)
        if nid in committed_node_ids:
            continue
        create_chg = create_by_node_id.get(nid)
        if create_chg is None:
            continue
        if create_chg.id not in selected_node_ids:
            selected_node_ids.add(create_chg.id)
            parent_id = _read_payload_parent_id(create_chg.payload)
            if parent_id is not None:
                enqueue_node(parent_id, include_all_updates=True)
        for upd in updates_by_node_id.get(nid, []):
            upd_idx = index_by_id[upd.id]
            if include_all_updates or (up_to_index is not None and upd_idx <= up_to_index):
                if upd.id not in selected_node_ids:
                    selected_node_ids.add(upd.id)
                upd_parent = _read_payload_parent_id(upd.payload)
                if upd_parent is not None:
                    enqueue_node(upd_parent, include_all_updates=True)

    selected_node_changes = [
        change for change in project.pending_changes if change.id in selected_node_ids
    ]
    _, sim_nodes, _, sim_applied, _ = _replay_changes(project, selected_node_changes)
    sim_applied_set = set(sim_applied)
    post_node_ids = {node.id for node in sim_nodes}
    deleted_node_ids = committed_node_ids - post_node_ids
    touched_node_ids = {
        change.target_id
        for change in selected_node_changes
        if change.id in sim_applied_set and change.op in ("create_node", "update_node")
    }

    selected_ids = set(selected_node_ids)
    for change in project.pending_changes:
        if change.status == "rejected" and change.id not in target_id_set:
            continue
        if change.op == "create_edge":
            src = change.payload.get("source")
            dst = change.payload.get("target")
            if (
                isinstance(src, str)
                and isinstance(dst, str)
                and src in post_node_ids
                and dst in post_node_ids
                and (src in touched_node_ids or dst in touched_node_ids)
            ):
                selected_ids.add(change.id)
        elif change.op == "delete_edge":
            before = change.before if isinstance(change.before, dict) else None
            b_src = before.get("source") if before is not None else None
            b_dst = before.get("target") if before is not None else None
            if (isinstance(b_src, str) and b_src in deleted_node_ids) or (
                isinstance(b_dst, str) and b_dst in deleted_node_ids
            ):
                selected_ids.add(change.id)

    eligible = [change for change in project.pending_changes if change.id in selected_ids]
    new_name, new_nodes, new_edges, applied_ids, skipped_ids = _replay_changes(project, eligible)
    applied_set = set(applied_ids)
    for _, target in targets:
        if target.id not in applied_set:
            raise ValueError(
                f"Cannot accept pending change '{target.id}' ({target.op} on "
                f"'{target.target_id}'): a required parent or target node is rejected or missing"
            )

    updated = project.model_copy(deep=True)
    updated.name = new_name
    updated.nodes = new_nodes
    updated.edges = new_edges
    updated.pending_changes = [
        change for change in updated.pending_changes if change.id not in applied_set
    ]
    return updated, applied_ids, skipped_ids


def apply_single_change(
    project: Project,
    change_id: str,
) -> tuple[Project, list[str], list[str]]:
    return apply_selected_changes(project, [change_id])


def apply_changes(
    project: Project,
    mode: ApplyMode = "all_non_rejected",
) -> tuple[Project, list[str], list[str]]:
    if mode == "accepted_only":
        eligible = [c for c in project.pending_changes if c.status == "accepted"]
    else:
        eligible = [c for c in project.pending_changes if c.status != "rejected"]

    new_name, new_nodes, new_edges, applied_ids, skipped_ids = _replay_changes(project, eligible)
    processed = set(applied_ids) | set(skipped_ids)

    updated = project.model_copy(deep=True)
    updated.name = new_name
    updated.nodes = new_nodes
    updated.edges = new_edges
    updated.pending_changes = [
        c for c in updated.pending_changes if c.id not in processed and c.status != "rejected"
    ]
    return updated, applied_ids, skipped_ids


def discard_all_changes(project: Project) -> Project:
    project.pending_changes = []
    return project


def discard_changes(project: Project, change_ids: list[str]) -> list[str]:
    requested = {cid.strip() for cid in change_ids if isinstance(cid, str) and cid.strip()}
    if not requested or not project.pending_changes:
        return []

    to_remove = {c.id for c in project.pending_changes if c.id in requested}
    if not to_remove:
        return []

    removed_node_ids: set[str] = set()
    changed = True
    while changed:
        changed = False
        for change in project.pending_changes:
            if change.id in to_remove and change.op == "create_node":
                if change.target_id not in removed_node_ids:
                    removed_node_ids.add(change.target_id)
                    changed = True
                raw_id = change.payload.get("id")
                if isinstance(raw_id, str) and raw_id and raw_id not in removed_node_ids:
                    removed_node_ids.add(raw_id)
                    changed = True

        if not removed_node_ids:
            continue

        for change in project.pending_changes:
            if change.id in to_remove:
                continue
            if change.op == "create_node":
                parent_id = _read_payload_parent_id(change.payload)
                if parent_id is not None and parent_id in removed_node_ids:
                    to_remove.add(change.id)
                    changed = True
            elif change.op in ("update_node", "delete_node"):
                parent_id = _read_payload_parent_id(change.payload)
                if change.target_id in removed_node_ids or (
                    parent_id is not None and parent_id in removed_node_ids
                ):
                    to_remove.add(change.id)
                    changed = True
            elif change.op == "create_edge":
                src = change.payload.get("source")
                dst = change.payload.get("target")
                if src in removed_node_ids or dst in removed_node_ids:
                    to_remove.add(change.id)
                    changed = True

    removed_in_order = [c.id for c in project.pending_changes if c.id in to_remove]
    project.pending_changes = [c for c in project.pending_changes if c.id not in to_remove]
    return removed_in_order
