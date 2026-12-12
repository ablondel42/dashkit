"""Atomic JSON file persistence and per-project locking for Dashkit projects."""

import asyncio
import os
import re
import shutil
import tempfile
from collections.abc import Iterable
from pathlib import Path
from typing import Any
from uuid import uuid4

from dashkit.models import (
    CreateEdgeRequest,
    CreateNodeRequest,
    GraphEdge,
    GraphNode,
    Project,
    ProjectSummary,
    PromptCheckpoint,
    UpdateNodeRequest,
    UpdateProjectRequest,
    utc_now_iso,
)

DEFAULT_PROJECT_NAME = "Untitled Project"
_PROJECT_ID_RE = re.compile(r"^[A-Za-z0-9_-]+$")
_SLUG_RE = re.compile(r"[^a-z0-9]+")
_MAX_CONTEXT_NOTES = 20


def append_context_note(project: Project, note: str) -> None:
    """Append a bounded passive context note for the next agent prompt turn."""
    cleaned = note.strip()
    if not cleaned:
        return
    project.pending_context_notes.append(cleaned)
    if len(project.pending_context_notes) > _MAX_CONTEXT_NOTES:
        project.pending_context_notes = project.pending_context_notes[-_MAX_CONTEXT_NOTES:]


def find_root_node(nodes: Iterable[GraphNode]) -> GraphNode | None:
    """Return the single parentless root node of a graph, or None when empty."""
    fallback: GraphNode | None = None
    for node in nodes:
        if node.parent_id is None:
            return node
        if fallback is None and (node.kind == "system" or node.id == "system"):
            fallback = node
    return fallback


class ProjectNotFoundError(KeyError):
    """Raised when a requested project does not exist on disk."""


class EntityNotFoundError(KeyError):
    """Raised when a requested node, edge, or staged change does not exist."""


def default_data_dir() -> Path:
    """Return the default backend data directory for persisted projects."""
    return Path(__file__).resolve().parents[2] / "data"


def make_node_id(name: str, existing_ids: Iterable[str]) -> str:
    """Generate a readable, collision-free node identifier from a display name."""
    taken = set(existing_ids)
    slug = _SLUG_RE.sub("-", name.lower()).strip("-")[:32] or "node"
    if slug not in taken:
        return slug
    index = 2
    while f"{slug}-{index}" in taken:
        index += 1
    return f"{slug}-{index}"


def make_edge_id(source: str, target: str, kind: str, existing_ids: Iterable[str]) -> str:
    """Generate a deterministic-style, collision-free edge identifier."""
    taken = set(existing_ids)
    prefix = "h" if kind == "hierarchy" else "r"
    base = f"edge-{prefix}-{source}-{target}"
    if base not in taken:
        return base
    index = 2
    while f"{base}-{index}" in taken:
        index += 1
    return f"{base}-{index}"


def has_edge_duplicate(edges: Iterable[GraphEdge], source: str, target: str, kind: str) -> bool:
    """Return True if an edge with the same endpoints and kind already exists."""
    return any(e.source == source and e.target == target and e.kind == kind for e in edges)


def would_create_parent_cycle(
    nodes_by_id: dict[str, GraphNode],
    node_id: str,
    new_parent_id: str,
) -> bool:
    """Check whether assigning new_parent_id to node_id would introduce a hierarchy cycle."""
    cursor: str | None = new_parent_id
    visited: set[str] = set()
    while cursor is not None:
        if cursor == node_id:
            return True
        if cursor in visited:
            return False
        visited.add(cursor)
        parent_node = nodes_by_id.get(cursor)
        cursor = parent_node.parent_id if parent_node is not None else None
    return False


def collect_subtree_node_ids(
    nodes: Iterable[GraphNode],
    edges: Iterable[GraphEdge],
    root_id: str,
) -> set[str]:
    """Collect root_id and all descendant node IDs connected via parent_id or hierarchy edges."""
    node_list = list(nodes)
    hierarchy_edges = [e for e in edges if e.kind == "hierarchy"]
    subtree: set[str] = {root_id}
    changed = True
    while changed:
        changed = False
        for node in node_list:
            if node.parent_id in subtree and node.id not in subtree:
                subtree.add(node.id)
                changed = True
        for edge in hierarchy_edges:
            if edge.source in subtree and edge.target not in subtree:
                subtree.add(edge.target)
                changed = True
    return subtree


def _read_staged_parent_id(payload: dict[str, Any]) -> str | None:
    """Read optional camelCase or snake_case parentId from a staged change payload."""
    raw = payload.get("parentId") if "parentId" in payload else payload.get("parent_id")
    return raw if isinstance(raw, str) and raw else None


def _prune_staged_changes_for_deleted_node(
    project: Project,
    deleted_node_ids: set[str],
    deleted_edge_ids: set[str],
) -> None:
    """Prune staged diffs transitively referencing deleted nodes or their deleted edges."""
    if not project.staged_changes or not deleted_node_ids:
        return

    removed_node_ids: set[str] = set(deleted_node_ids)
    changed = True
    while changed:
        changed = False
        for change in project.staged_changes:
            if change.op != "create_node":
                continue
            parent_id = _read_staged_parent_id(change.payload)
            raw_created_id = change.payload.get("id")
            created_id = (
                raw_created_id
                if isinstance(raw_created_id, str) and raw_created_id
                else change.target_id
            )
            if (
                change.target_id in removed_node_ids
                or created_id in removed_node_ids
                or (parent_id is not None and parent_id in removed_node_ids)
            ):
                if change.target_id and change.target_id not in removed_node_ids:
                    removed_node_ids.add(change.target_id)
                    changed = True
                if created_id and created_id not in removed_node_ids:
                    removed_node_ids.add(created_id)
                    changed = True

    removed_edge_ids: set[str] = set(deleted_edge_ids)
    for change in project.staged_changes:
        if change.op != "create_edge":
            continue
        source = change.payload.get("source")
        target = change.payload.get("target")
        if source in removed_node_ids or target in removed_node_ids:
            removed_edge_ids.add(change.target_id)
            raw_edge_id = change.payload.get("id")
            if isinstance(raw_edge_id, str) and raw_edge_id:
                removed_edge_ids.add(raw_edge_id)

    kept = []
    for change in project.staged_changes:
        if change.op == "create_node":
            parent_id = _read_staged_parent_id(change.payload)
            raw_created_id = change.payload.get("id")
            if (
                change.target_id in removed_node_ids
                or (isinstance(raw_created_id, str) and raw_created_id in removed_node_ids)
                or (parent_id is not None and parent_id in removed_node_ids)
            ):
                continue
        elif change.op == "update_node":
            parent_id = _read_staged_parent_id(change.payload)
            if change.target_id in removed_node_ids or (
                parent_id is not None and parent_id in removed_node_ids
            ):
                continue
        elif change.op == "delete_node":
            if change.target_id in removed_node_ids:
                continue
        elif change.op == "create_edge":
            source = change.payload.get("source")
            target = change.payload.get("target")
            if (
                change.target_id in removed_edge_ids
                or source in removed_node_ids
                or target in removed_node_ids
            ):
                continue
        elif change.op == "delete_edge":
            before = change.before if isinstance(change.before, dict) else None
            before_source = before.get("source") if before is not None else None
            before_target = before.get("target") if before is not None else None
            if (
                change.target_id in removed_edge_ids
                or before_source in removed_node_ids
                or before_target in removed_node_ids
            ):
                continue
        kept.append(change)

    project.staged_changes = kept


class ProjectStore:
    """Thread/async-safe atomic JSON repository for Dashkit projects."""

    def __init__(self, data_dir: Path | str | None = None) -> None:
        """Initialize the store rooted at data_dir/projects."""
        base_dir = Path(data_dir) if data_dir is not None else default_data_dir()
        self.data_dir = base_dir
        self.projects_dir = base_dir / "projects"
        self.checkpoints_dir = base_dir / "checkpoints"
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        self._locks: dict[str, asyncio.Lock] = {}

    def get_lock(self, project_id: str) -> asyncio.Lock:
        """Return the per-project asyncio lock, creating it on first access."""
        self._validate_project_id(project_id)
        lock = self._locks.get(project_id)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[project_id] = lock
        return lock

    def _validate_project_id(self, project_id: str) -> None:
        """Ensure project_id is safe for filesystem paths."""
        if not project_id or not _PROJECT_ID_RE.match(project_id):
            raise ValueError(f"Invalid project ID: {project_id!r}")

    def _validate_entry_id(self, entry_id: str) -> None:
        """Ensure entry_id is safe for filesystem paths."""
        if not entry_id or not _PROJECT_ID_RE.match(entry_id):
            raise ValueError(f"Invalid prompt entry ID: {entry_id!r}")

    def _project_path(self, project_id: str) -> Path:
        """Resolve the JSON file path for a validated project_id."""
        self._validate_project_id(project_id)
        return self.projects_dir / f"{project_id}.json"

    def _checkpoint_path(self, project_id: str, entry_id: str) -> Path:
        """Resolve the JSON checkpoint path for a validated project and prompt entry ID."""
        self._validate_project_id(project_id)
        self._validate_entry_id(entry_id)
        return self.checkpoints_dir / project_id / f"{entry_id}.json"

    def _reconciliation_baseline_path(self, project_id: str, baseline_id: str) -> Path:
        """Resolve the JSON baseline checkpoint path for a reconciliation cycle."""
        self._validate_project_id(project_id)
        self._validate_entry_id(baseline_id)
        return self.checkpoints_dir / project_id / f"reconcile-{baseline_id}.json"

    def _write_json_atomic(self, target: Path, payload: str) -> None:
        """Atomically write a serialized JSON string to disk via temp file + fsync + replace."""
        target.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(
            dir=target.parent,
            prefix=f".{target.stem}.",
            suffix=".tmp",
            text=True,
        )
        tmp_path = Path(tmp_name)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp_path, target)
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise

    def _write_atomic(self, project: Project) -> None:
        """Atomically write project JSON to disk via temp file + fsync + replace."""
        target = self._project_path(project.id)
        payload = project.model_dump_json(indent=2, by_alias=True)
        self._write_json_atomic(target, payload)

    def save_reconciliation_baseline_unlocked(self, project: Project, baseline_id: str) -> None:
        """Save an atomic pre-reconciliation baseline while caller holds the project lock."""
        checkpoint = PromptCheckpoint(
            project_name=project.name,
            nodes=[node.model_copy(deep=True) for node in project.nodes],
            edges=[edge.model_copy(deep=True) for edge in project.edges],
            staged_changes=[change.model_copy(deep=True) for change in project.staged_changes],
            plan_mode=project.plan_mode,
            active_plan_id=project.active_plan_id,
            grill_active=project.grill_active,
            reconciliation_mode=project.reconciliation_mode,
            active_reconciliation_id=project.active_reconciliation_id,
            reconciliation_baseline_id=project.reconciliation_baseline_id,
            pending_context_notes=list(project.pending_context_notes),
        )
        payload = checkpoint.model_dump_json(indent=2, by_alias=True)
        self._write_json_atomic(
            self._reconciliation_baseline_path(project.id, baseline_id), payload
        )

    def load_reconciliation_baseline_unlocked(
        self,
        project_id: str,
        baseline_id: str,
    ) -> PromptCheckpoint | None:
        """Load a pre-reconciliation baseline snapshot if present on disk."""
        path = self._reconciliation_baseline_path(project_id, baseline_id)
        if not path.is_file():
            return None
        return PromptCheckpoint.model_validate_json(path.read_text(encoding="utf-8"))

    def unlink_reconciliation_baseline(self, project_id: str, baseline_id: str | None) -> None:
        """Delete a pre-reconciliation baseline snapshot file if present."""
        if not baseline_id:
            return
        self._reconciliation_baseline_path(project_id, baseline_id).unlink(missing_ok=True)

    def save_prompt_checkpoint_unlocked(self, project: Project, entry_id: str) -> None:
        """Save an atomic pre-prompt checkpoint for project while caller holds its lock."""
        checkpoint = PromptCheckpoint(
            project_name=project.name,
            nodes=[node.model_copy(deep=True) for node in project.nodes],
            edges=[edge.model_copy(deep=True) for edge in project.edges],
            staged_changes=[change.model_copy(deep=True) for change in project.staged_changes],
            plan_mode=project.plan_mode,
            active_plan_id=project.active_plan_id,
            grill_active=project.grill_active,
            reconciliation_mode=project.reconciliation_mode,
            active_reconciliation_id=project.active_reconciliation_id,
            reconciliation_baseline_id=project.reconciliation_baseline_id,
            pending_context_notes=list(project.pending_context_notes),
        )
        payload = checkpoint.model_dump_json(indent=2, by_alias=True)
        self._write_json_atomic(self._checkpoint_path(project.id, entry_id), payload)

    async def revert_to_prompt(self, project_id: str, entry_id: str) -> Project:
        """Restore committed graph, staging, plan/reconcile mode, and history before entry_id."""
        self._validate_project_id(project_id)
        self._validate_entry_id(entry_id)
        async with self.get_lock(project_id):
            project = self._read_unlocked(project_id)
            idx = next(
                (i for i, item in enumerate(project.prompt_history) if item.id == entry_id),
                None,
            )
            if idx is None:
                raise EntityNotFoundError(f"Prompt entry '{entry_id}' not found")
            cp_path = self._checkpoint_path(project_id, entry_id)
            if not cp_path.is_file():
                raise ValueError(f"No checkpoint saved for prompt '{entry_id}'")
            checkpoint = PromptCheckpoint.model_validate_json(
                cp_path.read_text(encoding="utf-8")
            )
            project.name = checkpoint.project_name
            project.nodes = [node.model_copy(deep=True) for node in checkpoint.nodes]
            project.edges = [edge.model_copy(deep=True) for edge in checkpoint.edges]
            project.staged_changes = [
                change.model_copy(deep=True) for change in checkpoint.staged_changes
            ]
            project.plan_mode = checkpoint.plan_mode
            project.active_plan_id = checkpoint.active_plan_id
            project.grill_active = checkpoint.grill_active
            project.reconciliation_mode = checkpoint.reconciliation_mode
            project.active_reconciliation_id = checkpoint.active_reconciliation_id
            project.reconciliation_baseline_id = checkpoint.reconciliation_baseline_id
            project.pending_context_notes = list(checkpoint.pending_context_notes)
            removed_ids = [item.id for item in project.prompt_history[idx:]]
            removed_id_set = set(removed_ids)
            project.prompt_history = project.prompt_history[:idx]
            for surviving in project.prompt_history:
                if surviving.answered_by_entry_id in removed_id_set:
                    surviving.question_answers = []
                    surviving.answered_by_entry_id = None
                if (
                    surviving.plan is not None
                    and checkpoint.active_plan_id is not None
                    and surviving.plan.id == checkpoint.active_plan_id
                ):
                    surviving.plan.status = "draft"
                if (
                    surviving.reconciliation is not None
                    and checkpoint.active_reconciliation_id is not None
                    and surviving.reconciliation.id == checkpoint.active_reconciliation_id
                ):
                    surviving.reconciliation.status = "pending"
            saved = self.save_unlocked(project)
            for removed_id in removed_ids:
                self._checkpoint_path(project_id, removed_id).unlink(missing_ok=True)
            return saved

    async def revert_reconciliation(self, project_id: str, reconciliation_id: str) -> Project:
        """Restore pre-reconciliation graph/staging state, mark card reverted, and note it."""
        async with self.get_lock(project_id):
            project = self._read_unlocked(project_id)
            target_doc = next(
                (
                    item.reconciliation
                    for item in project.prompt_history
                    if item.reconciliation is not None
                    and item.reconciliation.id == reconciliation_id
                ),
                None,
            )
            if target_doc is None:
                raise EntityNotFoundError(f"Reconciliation '{reconciliation_id}' not found")
            if (
                not project.reconciliation_mode
                or project.active_reconciliation_id != reconciliation_id
                or target_doc.status != "pending"
            ):
                raise ValueError(f"Reconciliation '{reconciliation_id}' is not active")

            baseline_id = project.reconciliation_baseline_id
            baseline = (
                self.load_reconciliation_baseline_unlocked(project_id, baseline_id)
                if baseline_id
                else None
            )
            if baseline is not None:
                project.name = baseline.project_name
                project.nodes = [node.model_copy(deep=True) for node in baseline.nodes]
                project.edges = [edge.model_copy(deep=True) for edge in baseline.edges]
                project.staged_changes = [
                    change.model_copy(deep=True) for change in baseline.staged_changes
                ]
            else:
                project.staged_changes = []

            for item in project.prompt_history:
                if item.reconciliation is not None and item.reconciliation.status == "pending":
                    item.reconciliation.status = "reverted"

            project.reconciliation_mode = False
            project.active_reconciliation_id = None
            project.reconciliation_baseline_id = None
            append_context_note(
                project,
                (
                    f"User reverted reconciliation '{target_doc.title}'; "
                    "graph and staging were restored to their pre-reconciliation state."
                ),
            )
            saved = self.save_unlocked(project)
            self.unlink_reconciliation_baseline(project_id, baseline_id)
            return saved

    async def exit_plan_mode(self, project_id: str) -> Project:
        """Exit Plan mode for a project and mark any active draft plan as cancelled."""
        async with self.get_lock(project_id):
            project = self._read_unlocked(project_id)
            for item in project.prompt_history:
                if item.plan is not None and item.plan.status == "draft":
                    item.plan.status = "cancelled"
            project.plan_mode = False
            project.grill_active = False
            project.active_plan_id = None
            return self.save_unlocked(project)

    def _read_unlocked(self, project_id: str) -> Project:
        """Read and validate a project JSON file without acquiring a lock."""
        path = self._project_path(project_id)
        if not path.is_file():
            raise ProjectNotFoundError(f"Project '{project_id}' not found")
        return Project.model_validate_json(path.read_text(encoding="utf-8"))

    async def list_projects(self) -> list[ProjectSummary]:
        """List summaries of all persisted projects sorted by most recently updated."""
        summaries: list[ProjectSummary] = []
        for path in self.projects_dir.glob("*.json"):
            project = Project.model_validate_json(path.read_text(encoding="utf-8"))
            summaries.append(project.to_summary())
        summaries.sort(key=lambda item: item.updated_at, reverse=True)
        return summaries

    async def create_project(
        self,
        name: str | None = None,
        repo_path: str | None = None,
    ) -> Project:
        """Create and persist a new empty project."""
        resolved_name = (name or "").strip() or DEFAULT_PROJECT_NAME
        project_id = f"proj-{uuid4().hex[:12]}"
        now = utc_now_iso()
        project = Project(
            id=project_id,
            name=resolved_name,
            repo_path=repo_path,
            nodes=[],
            edges=[],
            staged_changes=[],
            prompt_history=[],
            created_at=now,
            updated_at=now,
        )
        async with self.get_lock(project_id):
            self._write_atomic(project)
        return project

    async def get_project(self, project_id: str) -> Project:
        """Load a persisted project by ID under its per-project lock."""
        async with self.get_lock(project_id):
            return self._read_unlocked(project_id)

    async def save_project(self, project: Project) -> Project:
        """Persist a full project snapshot atomically under its per-project lock."""
        async with self.get_lock(project.id):
            return self.save_unlocked(project)

    def save_unlocked(self, project: Project) -> Project:
        """Bump updated_at and write a project atomically while caller holds its lock."""
        project.updated_at = utc_now_iso()
        self._write_atomic(project)
        return project

    def load_unlocked(self, project_id: str) -> Project:
        """Read a project while the caller already holds its per-project lock."""
        return self._read_unlocked(project_id)

    async def update_project(self, project_id: str, req: UpdateProjectRequest) -> Project:
        """Patch project metadata without synchronizing node names."""
        async with self.get_lock(project_id):
            project = self._read_unlocked(project_id)
            if "name" in req.model_fields_set and req.name is not None:
                cleaned = req.name.strip()
                if not cleaned:
                    raise ValueError("Project name cannot be empty")
                project.name = cleaned
            if "repo_path" in req.model_fields_set:
                project.repo_path = req.repo_path
            return self.save_unlocked(project)

    async def delete_project(self, project_id: str) -> None:
        """Delete a persisted project file and its checkpoints from disk."""
        async with self.get_lock(project_id):
            path = self._project_path(project_id)
            if not path.is_file():
                raise ProjectNotFoundError(f"Project '{project_id}' not found")
            path.unlink()
            shutil.rmtree(self.checkpoints_dir / project_id, ignore_errors=True)
        self._locks.pop(project_id, None)

    async def create_node(self, project_id: str, req: CreateNodeRequest) -> Project:
        """Create a node in the committed graph and auto-link its hierarchy edge."""
        async with self.get_lock(project_id):
            project = self._read_unlocked(project_id)
            nodes_by_id = {n.id: n for n in project.nodes}

            cleaned_name = req.name.strip()
            if not cleaned_name:
                raise ValueError("Node name cannot be empty")

            node_id = req.id.strip() if req.id is not None else make_node_id(
                cleaned_name, nodes_by_id.keys()
            )
            if not node_id:
                raise ValueError("Node ID cannot be empty")
            if node_id in nodes_by_id:
                raise ValueError(f"Node '{node_id}' already exists")

            if req.parent_id is not None:
                if req.parent_id not in nodes_by_id:
                    raise ValueError(f"Parent node '{req.parent_id}' does not exist")
                if req.parent_id == node_id:
                    raise ValueError("A node cannot be its own parent")
            else:
                existing_root = find_root_node(project.nodes)
                if existing_root is not None:
                    raise ValueError(
                        f"Project already has a root node '{existing_root.id}'; "
                        "specify parentId to attach a child node"
                    )
                if project.name == DEFAULT_PROJECT_NAME:
                    project.name = cleaned_name

            new_node = GraphNode(
                id=node_id,
                kind=req.kind,
                container_type=req.container_type,
                name=cleaned_name,
                description=req.description,
                tags=list(req.tags),
                prompt=req.prompt,
                parent_id=req.parent_id,
                isolated_session=req.isolated_session,
                collapsed=req.collapsed,
                created_by=req.created_by,
                created_at=utc_now_iso(),
            )
            project.nodes.append(new_node)

            if req.parent_id is not None and not has_edge_duplicate(
                project.edges, req.parent_id, node_id, "hierarchy"
            ):
                edge_id = make_edge_id(
                    req.parent_id,
                    node_id,
                    "hierarchy",
                    (e.id for e in project.edges),
                )
                project.edges.append(
                    GraphEdge(
                        id=edge_id,
                        source=req.parent_id,
                        target=node_id,
                        kind="hierarchy",
                    )
                )

            return self.save_unlocked(project)

    async def update_node(
        self,
        project_id: str,
        node_id: str,
        req: UpdateNodeRequest,
    ) -> Project:
        """Patch an existing node, keeping system name and hierarchy edges consistent."""
        async with self.get_lock(project_id):
            project = self._read_unlocked(project_id)
            nodes_by_id = {n.id: n for n in project.nodes}
            node = nodes_by_id.get(node_id)
            if node is None:
                raise EntityNotFoundError(f"Node '{node_id}' not found")

            fields = req.model_fields_set
            if "kind" in fields and req.kind is not None:
                node.kind = req.kind

            if "container_type" in fields:
                node.container_type = req.container_type

            if "name" in fields and req.name is not None:
                cleaned = req.name.strip()
                if not cleaned:
                    raise ValueError("Node name cannot be empty")
                node.name = cleaned

            if "description" in fields and req.description is not None:
                node.description = req.description
            if "tags" in fields and req.tags is not None:
                node.tags = list(req.tags)
            if "prompt" in fields and req.prompt is not None:
                node.prompt = req.prompt
            if "isolated_session" in fields and req.isolated_session is not None:
                node.isolated_session = req.isolated_session
            if "collapsed" in fields and req.collapsed is not None:
                node.collapsed = req.collapsed

            if "parent_id" in fields:
                new_parent = req.parent_id
                if new_parent is None:
                    other_root = next(
                        (n for n in project.nodes if n.id != node_id and n.parent_id is None),
                        None,
                    )
                    if other_root is not None:
                        raise ValueError(
                            f"Project already has a root node '{other_root.id}'"
                        )
                else:
                    if new_parent not in nodes_by_id:
                        raise ValueError(f"Parent node '{new_parent}' does not exist")
                    if would_create_parent_cycle(nodes_by_id, node_id, new_parent):
                        raise ValueError("Reparenting would introduce a hierarchy cycle")
                node.parent_id = new_parent
                project.edges = [
                    e
                    for e in project.edges
                    if not (e.kind == "hierarchy" and e.target == node_id)
                ]
                if new_parent is not None and not has_edge_duplicate(
                    project.edges, new_parent, node_id, "hierarchy"
                ):
                    edge_id = make_edge_id(
                        new_parent,
                        node_id,
                        "hierarchy",
                        (e.id for e in project.edges),
                    )
                    project.edges.append(
                        GraphEdge(
                            id=edge_id,
                            source=new_parent,
                            target=node_id,
                            kind="hierarchy",
                        )
                    )

            return self.save_unlocked(project)

    async def set_node_isolated_session(
        self,
        project_id: str,
        node_id: str,
        isolated: bool = True,
    ) -> Project:
        """Persist isolated_session on a committed node or active staged create_node."""
        async with self.get_lock(project_id):
            project = self._read_unlocked(project_id)
            for node in project.nodes:
                if node.id == node_id:
                    node.isolated_session = isolated
                    return self.save_unlocked(project)
            for change in project.staged_changes:
                if change.status == "rejected" or change.op != "create_node":
                    continue
                payload_id = change.payload.get("id")
                if change.target_id == node_id or payload_id == node_id:
                    change.payload["isolatedSession"] = isolated
                    return self.save_unlocked(project)
            raise EntityNotFoundError(f"Node '{node_id}' not found")

    async def delete_node(self, project_id: str, node_id: str) -> Project:
        """Delete a node and its entire subtree without reparenting children."""
        async with self.get_lock(project_id):
            project = self._read_unlocked(project_id)
            target_node = next((n for n in project.nodes if n.id == node_id), None)
            if target_node is None:
                raise EntityNotFoundError(f"Node '{node_id}' not found")

            subtree_ids = collect_subtree_node_ids(project.nodes, project.edges, node_id)
            deleted_edge_ids = {
                e.id
                for e in project.edges
                if e.source in subtree_ids or e.target in subtree_ids
            }
            project.nodes = [n for n in project.nodes if n.id not in subtree_ids]
            project.edges = [
                e
                for e in project.edges
                if e.source not in subtree_ids and e.target not in subtree_ids
            ]

            _prune_staged_changes_for_deleted_node(project, subtree_ids, deleted_edge_ids)
            return self.save_unlocked(project)

    async def create_edge(self, project_id: str, req: CreateEdgeRequest) -> Project:
        """Create a validated, deduplicated edge in the committed graph."""
        async with self.get_lock(project_id):
            project = self._read_unlocked(project_id)
            nodes_by_id = {n.id: n for n in project.nodes}
            if req.source not in nodes_by_id:
                raise ValueError(f"Source node '{req.source}' does not exist")
            if req.target not in nodes_by_id:
                raise ValueError(f"Target node '{req.target}' does not exist")
            if req.source == req.target:
                raise ValueError("Self-loop edges are not allowed")

            if has_edge_duplicate(project.edges, req.source, req.target, req.kind):
                return project

            existing_edge_ids = {e.id for e in project.edges}
            edge_id = (
                req.id.strip()
                if req.id is not None
                else make_edge_id(req.source, req.target, req.kind, existing_edge_ids)
            )
            if not edge_id:
                raise ValueError("Edge ID cannot be empty")
            if edge_id in existing_edge_ids:
                raise ValueError(f"Edge '{edge_id}' already exists")

            if req.kind == "hierarchy":
                target_node = nodes_by_id[req.target]
                if would_create_parent_cycle(nodes_by_id, req.target, req.source):
                    raise ValueError("Hierarchy edge would introduce a cycle")
                target_node.parent_id = req.source
                project.edges = [
                    e
                    for e in project.edges
                    if not (e.kind == "hierarchy" and e.target == req.target)
                ]

            project.edges.append(
                GraphEdge(
                    id=edge_id,
                    source=req.source,
                    target=req.target,
                    label=req.label,
                    kind=req.kind,
                )
            )
            return self.save_unlocked(project)

    async def delete_edge(self, project_id: str, edge_id: str) -> Project:
        """Remove an edge by ID, clearing target parent_id when removing a hierarchy edge."""
        async with self.get_lock(project_id):
            project = self._read_unlocked(project_id)
            edge = next((e for e in project.edges if e.id == edge_id), None)
            if edge is None:
                raise EntityNotFoundError(f"Edge '{edge_id}' not found")
            project.edges = [e for e in project.edges if e.id != edge_id]
            if edge.kind == "hierarchy":
                for node in project.nodes:
                    if node.id == edge.target and node.parent_id == edge.source:
                        node.parent_id = None
                        break
            return self.save_unlocked(project)

    async def flip_edge(self, project_id: str, edge_id: str) -> Project:
        """Swap source and target on a unidirectional relation edge atomically."""
        async with self.get_lock(project_id):
            project = self._read_unlocked(project_id)
            edge = next((e for e in project.edges if e.id == edge_id), None)
            if edge is None:
                raise EntityNotFoundError(f"Edge '{edge_id}' not found")
            if edge.kind == "hierarchy":
                raise ValueError("Hierarchy edges cannot be flipped")
            if has_edge_duplicate(project.edges, edge.target, edge.source, edge.kind):
                raise ValueError(
                    "A reverse relation edge already exists between these nodes"
                )
            edge.source, edge.target = edge.target, edge.source
            return self.save_unlocked(project)
