import asyncio
import hashlib
import json
import os
import re
import shutil
import tempfile
from collections.abc import Iterable
from pathlib import Path

from pydantic import Field

from dashkit.models import (
    AgentDefinition,
    AgentModes,
    AgentSkill,
    CamelModel,
    CreateAgentRequest,
    DuplicateAgentRequest,
    UpdateAgentRequest,
    utc_now_iso,
)
from dashkit.store import default_data_dir

DEFAULT_AGENT_ID = "software-architect"
_AGENT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_SLUG_RE = re.compile(r"[^a-z0-9]+")

DEFAULT_SYSTEM_PROMPT = "\n".join(
    [
        "You are assisting inside Dashkit, a visual system architecture cockpit.",
        "- Dashkit runs in strict graph-only mode. NEVER read/write files or run "
        "shell/terminal commands.",
        "- Keep component names concise and scannable (2-4 words max, e.g. 'API Gateway', "
        "'KPI Strip', 'Document Table', 'SignalR Hub') — place technologies, parentheticals, "
        "and details in `description` or `tags`, never in `name`.",
        '- Keep `kind="component"` (never `"container"` or `"system"`). `container_type` '
        "(`frontend`, `service`, `database`, `queue`, `external`) is optional metadata only — "
        "never let it dictate hierarchy levels or flatten ownership.",
    ]
)

DEFAULT_HIERARCHY_SKILL_CONTENT = "\n".join(
    [
        "- `parent_id` represents real codebase/module ownership and ownership-first "
        "composition at natural depth (typically 3-5 levels), NOT flat feature or category "
        "buckets under root.",
        "- Frontend / UI apps: `App Shell` (or the top-level layout root) owns its layout "
        "regions (`Sidebar`, `Header`, `Main Workspace`, `Drawer`, `Toasts`), and layout/router "
        "regions own the views, sections, and widgets they mount (e.g. `Root -> App Shell -> "
        "Main Workspace -> Overview View -> KPI Strip -> Throughput Card`). Cross-cutting non-UI "
        "modules (`Data & State`, `Auth & RBAC`) sit as siblings of `App Shell` under the root.",
        "- Backend services & full-stack monorepos: nest as `Root -> Deployable App / Service / "
        "Package -> Domain Module / Router / Subsystem -> Handler / Worker / Store`.",
        "- External / pre-existing systems: group third-party or upstream infrastructure under "
        "one dedicated sibling branch under root (e.g. `External Services`) at boundary level "
        "only — never invent speculative internals inside external systems.",
        "- Natural depth & readable fan-out: nest as deep as real ownership requires, stop at "
        "meaningful cohesive components rather than splitting trivial primitives, and keep "
        "per-parent fan-out readable (~2-6 direct children when a natural intermediate layout "
        "region or module owner exists — do not dump 8-10 peer feature buckets directly under "
        "root).",
        "- Reparenting: when reorganizing an existing graph, prefer "
        "`stage_update_node(node_id=..., parent_id=...)` to move existing nodes or subtrees "
        "rather than deleting and recreating them.",
    ]
)

DEFAULT_DATA_FLOW_SKILL_CONTENT = "\n".join(
    [
        "- Direct every `relation` (Flow) edge along `producer/sender -> consumer/receiver` "
        "(e.g. Gateway -> Dashboard for pushed telemetry). For genuinely two-way links, stage "
        "both directed relation edges with distinct labels.",
        "- Wire `relation` edges directly at the true producer/consumer level down to functional "
        "subcomponents and leaf nodes too — never leave leaf subcomponents (such as individual "
        "charts, KPI cards, tables, panels, or handlers) disconnected from runtime data flows "
        "while only connecting their parent container. Connect each subcomponent directly to the "
        "specific data store, service, API, parent dispatcher, or peer it actually reads from or "
        'writes to using concise 2-4 word labels (e.g. "error breakdown series", '
        '"live throughput points", "HTTP API"), without speculative cross-wiring onto unrelated '
        "components.",
        "- Avoid redundant roll-ups onto pure layout wrappers (`App Shell`, `Main Workspace`, "
        "`Overview View`, etc.) — skip wiring leaf data flows onto structural wrappers unless "
        "the wrapper itself consumes state or enforces guards (e.g. `RBAC Guard -> Workspace "
        "Router`, `Sidebar Navigation -> Workspace Router`).",
    ]
)

DEFAULT_MODES = AgentModes(
    execute=(
        "- Use ONLY the `dashkit` MCP tools (`get_graph`, `stage_create_node`, "
        "`stage_update_node`, `stage_delete_node`, `stage_connect_nodes`, "
        "`stage_disconnect_nodes`, `unstage_changes`) to inspect and propose changes."
    ),
    plan="\n".join(
        [
            "- All `stage_*` mutation tools are BLOCKED until the user clicks Proceed. NEVER "
            "call `stage_create_node`, `stage_update_node`, `stage_delete_node`, "
            "`stage_connect_nodes`, or `stage_disconnect_nodes`.",
            "- Use ONLY `get_graph`, `save_plan`, and (only when a critical ambiguity blocks "
            "planning) `ask_question`.",
            "- Draft or revise the architecture plan by calling `save_plan(title=..., "
            "markdown=...)` with Markdown opening with an explicit **indented `parent -> child` "
            "hierarchy tree** at full ownership depth (showing root, owned boundaries, layout "
            "regions, mounted views, modules, cohesive leaves, and any `External Services` "
            "branch), followed by concise component specs and directed data flows (including "
            "subcomponent-level flows, skipping redundant roll-ups on pure layout wrappers).",
            "- When `save_plan` succeeds, Dashkit renders the Plan card with a Proceed button "
            "automatically — do NOT repeat the full Markdown plan in chat prose; summarize your "
            "update in 1 concise sentence.",
        ]
    ),
    grill="\n".join(
        [
            "- All `stage_*` mutation tools are BLOCKED in this mode. NEVER attempt to stage "
            "nodes or edges yet.",
            "- Use ONLY `get_graph`, `ask_question`, and `save_plan`.",
            "- Interview the user to resolve architectural and ownership ambiguities one decision "
            "at a time using `ask_question` (1 focused question per turn, 2-5 concise options, "
            "placing your recommended option first prefixed with `(Recommended)`). Clarify layout "
            "and module ownership boundaries (how `App Shell` / layout regions own views or how "
            "apps/modules split) alongside transport, auth, and state when ambiguous.",
            "- After calling `ask_question`, end your turn right away with a brief 1-line note "
            "so the user can click an option on the interactive card.",
            "- Once aligned, call `save_plan(title=..., markdown=...)` with a Markdown plan "
            "opening with an explicit **indented `parent -> child` hierarchy tree** at full "
            "ownership depth (showing root, owned boundaries, layout regions, mounted views, "
            "modules, cohesive leaves, and any `External Services` branch), followed by concise "
            "component specs and directed relation flows (including subcomponent-level data "
            "flows, skipping redundant roll-ups on pure layout wrappers). Keep your final chat "
            "reply to a concise 1-sentence note.",
        ]
    ),
    reconcile="\n".join(
        [
            "- Start by calling `get_graph` to inspect the full committed + staged graph.",
            "- If the user is asking a pure read-only question with NO modification intent, "
            "answer concisely in plain prose without calling `stage_*` or `save_reconciliation`.",
            "- When modifying the committed graph:",
            "  1. Stage preview diffs immediately via `stage_*` (`stage_create_node`, "
            "`stage_update_node`, `stage_delete_node`, `stage_connect_nodes`, "
            "`stage_disconnect_nodes`) and remove superseded/unwanted preview diffs via "
            "`unstage_changes(change_ids=[...])` so the user sees dashed diffs live on the "
            "canvas and Diff panel. Use `stage_update_node(node_id=..., parent_id=...)` to "
            "reparent or reorganize existing nodes and subtrees rather than deleting and "
            "recreating them.",
            "  2. If scope, ripple effects across sibling/connected nodes, or architectural "
            "trade-offs need alignment, call `ask_question` with 1 focused question (2-5 "
            "choices, `(Recommended)` first) and end your turn with a brief 1-line note.",
            "  3. Once aligned (or immediately if the modification is unambiguous), call "
            "`save_reconciliation(title=..., summary=..., markdown=...)` detailing every "
            "staged change and cascading impact. Do NOT repeat the full Markdown diff in "
            "chat prose; end with a concise 1-sentence note.",
        ]
    ),
)


class AgentNotFoundError(KeyError):
    pass


class _AgentSkillManifest(CamelModel):
    id: str
    name: str
    description: str = ""
    enabled: bool = True


class _AgentManifest(CamelModel):
    id: str
    name: str
    description: str = ""
    is_built_in: bool = False
    skills: list[_AgentSkillManifest] = Field(default_factory=list)
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)


def build_default_software_architect_agent(
    *,
    created_at: str | None = None,
    updated_at: str | None = None,
) -> AgentDefinition:
    now = utc_now_iso()
    return AgentDefinition(
        id=DEFAULT_AGENT_ID,
        name="Software Architect",
        description="Designs component ownership hierarchies and data flow relations for projects.",
        is_built_in=True,
        system_prompt=DEFAULT_SYSTEM_PROMPT,
        modes=DEFAULT_MODES.model_copy(deep=True),
        skills=[
            AgentSkill(
                id="hierarchy-modeling",
                name="Hierarchy Modeling",
                description="Ownership-first component hierarchy depth and reparenting rules.",
                enabled=True,
                content=DEFAULT_HIERARCHY_SKILL_CONTENT,
            ),
            AgentSkill(
                id="data-flow-wiring",
                name="Data Flow Wiring",
                description="Producer-to-consumer data flow edge rules down to functional leaves.",
                enabled=True,
                content=DEFAULT_DATA_FLOW_SKILL_CONTENT,
            ),
        ],
        created_at=created_at or now,
        updated_at=updated_at or now,
    )


def compute_agent_fingerprint(agent: AgentDefinition) -> str:
    payload = {
        "id": agent.id,
        "name": agent.name.strip(),
        "systemPrompt": agent.system_prompt.strip(),
        "modes": {
            "execute": agent.modes.execute.strip(),
            "plan": agent.modes.plan.strip(),
            "grill": agent.modes.grill.strip(),
            "reconcile": agent.modes.reconcile.strip(),
        },
        "skills": [
            {
                "id": skill.id,
                "name": skill.name.strip(),
                "content": skill.content.strip(),
            }
            for skill in agent.skills
            if skill.enabled
        ],
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _slugify(value: str, fallback: str) -> str:
    slug = _SLUG_RE.sub("-", value.lower()).strip("-")[:48]
    if slug and _AGENT_ID_RE.match(slug):
        return slug
    return fallback


def _unique_slug(name: str, taken: Iterable[str], fallback: str) -> str:
    taken_set = set(taken)
    base = _slugify(name, fallback)
    if base not in taken_set:
        return base
    index = 2
    while f"{base}-{index}" in taken_set:
        index += 1
    return f"{base}-{index}"


def _title_from_stem(stem: str) -> str:
    words = [part for part in re.split(r"[-_]+", stem) if part]
    return " ".join(word.capitalize() for word in words) or "Custom Skill"


class AgentStore:
    def __init__(self, data_dir: Path | str | None = None) -> None:
        base_dir = Path(data_dir) if data_dir is not None else default_data_dir()
        self.data_dir = base_dir
        self.agents_dir = base_dir / "agents"
        self.agents_dir.mkdir(parents=True, exist_ok=True)
        self._locks: dict[str, asyncio.Lock] = {}
        self._ensure_default_agent_seeded()

    def get_lock(self, agent_id: str) -> asyncio.Lock:
        self._validate_id(agent_id)
        lock = self._locks.get(agent_id)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[agent_id] = lock
        return lock

    def _validate_id(self, identifier: str) -> None:
        if not identifier or not _AGENT_ID_RE.match(identifier):
            raise ValueError(f"Invalid agent or skill ID: {identifier!r}")

    def _agent_dir(self, agent_id: str) -> Path:
        self._validate_id(agent_id)
        return self.agents_dir / agent_id

    def _manifest_path(self, agent_id: str) -> Path:
        return self._agent_dir(agent_id) / "agent.json"

    def _write_text_atomic(self, target: Path, content: str) -> None:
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
                handle.write(content)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp_path, target)
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise

    def _read_text_or_default(self, path: Path, default: str = "") -> str:
        if not path.is_file():
            return default
        return path.read_text(encoding="utf-8")

    def _write_agent_unlocked(self, agent: AgentDefinition) -> AgentDefinition:
        agent_dir = self._agent_dir(agent.id)
        modes_dir = agent_dir / "modes"
        skills_dir = agent_dir / "skills"
        modes_dir.mkdir(parents=True, exist_ok=True)
        skills_dir.mkdir(parents=True, exist_ok=True)

        manifest = _AgentManifest(
            id=agent.id,
            name=agent.name,
            description=agent.description,
            is_built_in=agent.is_built_in,
            skills=[
                _AgentSkillManifest(
                    id=skill.id,
                    name=skill.name,
                    description=skill.description,
                    enabled=skill.enabled,
                )
                for skill in agent.skills
            ],
            created_at=agent.created_at,
            updated_at=agent.updated_at,
        )
        self._write_text_atomic(
            self._manifest_path(agent.id),
            manifest.model_dump_json(indent=2, by_alias=True),
        )
        self._write_text_atomic(agent_dir / "system-prompt.md", agent.system_prompt)
        self._write_text_atomic(modes_dir / "execute.md", agent.modes.execute)
        self._write_text_atomic(modes_dir / "plan.md", agent.modes.plan)
        self._write_text_atomic(modes_dir / "grill.md", agent.modes.grill)
        self._write_text_atomic(modes_dir / "reconcile.md", agent.modes.reconcile)

        expected_skill_files: set[str] = set()
        for skill in agent.skills:
            self._validate_id(skill.id)
            filename = f"{skill.id}.md"
            expected_skill_files.add(filename)
            self._write_text_atomic(skills_dir / filename, skill.content)

        for existing in skills_dir.glob("*.md"):
            if existing.name not in expected_skill_files:
                existing.unlink(missing_ok=True)

        return agent

    def _read_agent_unlocked(self, agent_id: str) -> AgentDefinition:
        manifest_path = self._manifest_path(agent_id)
        if not manifest_path.is_file():
            raise AgentNotFoundError(f"Agent '{agent_id}' not found")

        manifest = _AgentManifest.model_validate_json(manifest_path.read_text(encoding="utf-8"))
        agent_dir = self._agent_dir(agent_id)
        modes_dir = agent_dir / "modes"
        skills_dir = agent_dir / "skills"

        skills: list[AgentSkill] = []
        seen_skill_ids: set[str] = set()
        for entry in manifest.skills:
            self._validate_id(entry.id)
            seen_skill_ids.add(entry.id)
            content = self._read_text_or_default(skills_dir / f"{entry.id}.md")
            skills.append(
                AgentSkill(
                    id=entry.id,
                    name=entry.name,
                    description=entry.description,
                    enabled=entry.enabled,
                    content=content,
                )
            )

        if skills_dir.is_dir():
            for extra_path in sorted(skills_dir.glob("*.md")):
                stem = extra_path.stem
                if stem in seen_skill_ids or not _AGENT_ID_RE.match(stem):
                    continue
                seen_skill_ids.add(stem)
                skills.append(
                    AgentSkill(
                        id=stem,
                        name=_title_from_stem(stem),
                        description="",
                        enabled=True,
                        content=extra_path.read_text(encoding="utf-8"),
                    )
                )

        return AgentDefinition(
            id=manifest.id,
            name=manifest.name,
            description=manifest.description,
            is_built_in=manifest.is_built_in,
            system_prompt=self._read_text_or_default(agent_dir / "system-prompt.md"),
            modes=AgentModes(
                execute=self._read_text_or_default(modes_dir / "execute.md"),
                plan=self._read_text_or_default(modes_dir / "plan.md"),
                grill=self._read_text_or_default(modes_dir / "grill.md"),
                reconcile=self._read_text_or_default(modes_dir / "reconcile.md"),
            ),
            skills=skills,
            created_at=manifest.created_at,
            updated_at=manifest.updated_at,
        )

    def _ensure_default_agent_seeded(self) -> None:
        if self._manifest_path(DEFAULT_AGENT_ID).is_file():
            return
        default_agent = build_default_software_architect_agent()
        self._write_agent_unlocked(default_agent)

    def _normalize_skills(self, raw_skills: list[AgentSkill]) -> list[AgentSkill]:
        normalized: list[AgentSkill] = []
        taken_ids: set[str] = set()
        for raw in raw_skills:
            cleaned_name = raw.name.strip()
            if not cleaned_name:
                raise ValueError("Skill name cannot be empty")
            candidate_id = raw.id.strip()
            if candidate_id and _AGENT_ID_RE.match(candidate_id) and candidate_id not in taken_ids:
                skill_id = candidate_id
            else:
                skill_id = _unique_slug(cleaned_name, taken_ids, "skill")
            taken_ids.add(skill_id)
            normalized.append(
                AgentSkill(
                    id=skill_id,
                    name=cleaned_name,
                    description=raw.description.strip(),
                    enabled=bool(raw.enabled),
                    content=raw.content,
                )
            )
        return normalized

    async def list_agents(self) -> list[AgentDefinition]:
        self._ensure_default_agent_seeded()
        agents: list[AgentDefinition] = []
        for entry in self.agents_dir.iterdir():
            if not entry.is_dir():
                continue
            if not (entry / "agent.json").is_file():
                continue
            if not _AGENT_ID_RE.match(entry.name):
                continue
            async with self.get_lock(entry.name):
                if self._manifest_path(entry.name).is_file():
                    agents.append(self._read_agent_unlocked(entry.name))
        agents.sort(key=lambda item: (0 if item.is_built_in else 1, item.name.lower(), item.id))
        return agents

    async def get_agent(self, agent_id: str) -> AgentDefinition:
        self._ensure_default_agent_seeded()
        async with self.get_lock(agent_id):
            return self._read_agent_unlocked(agent_id)

    async def resolve_agent(self, agent_id: str | None) -> AgentDefinition:
        self._ensure_default_agent_seeded()
        target_id = (agent_id or "").strip() or DEFAULT_AGENT_ID
        try:
            return await self.get_agent(target_id)
        except (AgentNotFoundError, ValueError):
            if target_id != DEFAULT_AGENT_ID:
                try:
                    return await self.get_agent(DEFAULT_AGENT_ID)
                except AgentNotFoundError:
                    pass
            return build_default_software_architect_agent()

    async def create_agent(self, req: CreateAgentRequest) -> AgentDefinition:
        cleaned_name = req.name.strip()
        if not cleaned_name:
            raise ValueError("Agent name cannot be empty")
        existing_ids = {p.name for p in self.agents_dir.iterdir() if p.is_dir()}
        agent_id = _unique_slug(cleaned_name, existing_ids, "agent")
        now = utc_now_iso()
        modes = req.modes.model_copy(deep=True) if req.modes is not None else AgentModes()
        agent = AgentDefinition(
            id=agent_id,
            name=cleaned_name,
            description=req.description.strip(),
            is_built_in=False,
            system_prompt=req.system_prompt,
            modes=modes,
            skills=self._normalize_skills(req.skills),
            created_at=now,
            updated_at=now,
        )
        async with self.get_lock(agent_id):
            return self._write_agent_unlocked(agent)

    async def update_agent(self, agent_id: str, req: UpdateAgentRequest) -> AgentDefinition:
        cleaned_name = req.name.strip()
        if not cleaned_name:
            raise ValueError("Agent name cannot be empty")
        async with self.get_lock(agent_id):
            existing = self._read_agent_unlocked(agent_id)
            updated = AgentDefinition(
                id=existing.id,
                name=cleaned_name,
                description=req.description.strip(),
                is_built_in=existing.is_built_in,
                system_prompt=req.system_prompt,
                modes=req.modes.model_copy(deep=True),
                skills=self._normalize_skills(req.skills),
                created_at=existing.created_at,
                updated_at=utc_now_iso(),
            )
            return self._write_agent_unlocked(updated)

    async def duplicate_agent(
        self,
        agent_id: str,
        req: DuplicateAgentRequest | None = None,
    ) -> AgentDefinition:
        source = await self.get_agent(agent_id)
        requested_name = req.name.strip() if req is not None and req.name is not None else ""
        copy_name = requested_name or f"{source.name} Copy"
        existing_ids = {p.name for p in self.agents_dir.iterdir() if p.is_dir()}
        new_id = _unique_slug(copy_name, existing_ids, "agent")
        now = utc_now_iso()
        duplicated = AgentDefinition(
            id=new_id,
            name=copy_name,
            description=source.description,
            is_built_in=False,
            system_prompt=source.system_prompt,
            modes=source.modes.model_copy(deep=True),
            skills=[skill.model_copy(deep=True) for skill in source.skills],
            created_at=now,
            updated_at=now,
        )
        async with self.get_lock(new_id):
            return self._write_agent_unlocked(duplicated)

    async def delete_agent(self, agent_id: str) -> None:
        async with self.get_lock(agent_id):
            existing = self._read_agent_unlocked(agent_id)
            if existing.is_built_in:
                raise ValueError(f"Built-in agent '{agent_id}' cannot be deleted")
            shutil.rmtree(self._agent_dir(agent_id), ignore_errors=False)
        self._locks.pop(agent_id, None)

    async def reset_agent(self, agent_id: str) -> AgentDefinition:
        async with self.get_lock(agent_id):
            existing = self._read_agent_unlocked(agent_id)
            if not existing.is_built_in or agent_id != DEFAULT_AGENT_ID:
                raise ValueError(f"Only built-in agent '{DEFAULT_AGENT_ID}' can be reset")
            restored = build_default_software_architect_agent(
                created_at=existing.created_at,
                updated_at=utc_now_iso(),
            )
            return self._write_agent_unlocked(restored)
