import asyncio
import json
import re
import socket
import sys
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import httpx
import pytest
import uvicorn
import websockets
from fastapi import FastAPI

from dashkit.acp_manager import build_prompt_envelope
from dashkit.agent_store import (
    DEFAULT_AGENT_ID,
    AgentNotFoundError,
    AgentStore,
    compute_agent_fingerprint,
)
from dashkit.main import create_app
from dashkit.models import (
    AgentDefinition,
    AgentModes,
    AgentSkill,
    CreateAgentRequest,
    CreateNodeRequest,
    DuplicateAgentRequest,
    UpdateAgentRequest,
)
from dashkit.store import ProjectStore

_SESSION_RE = re.compile(r"session=([a-z0-9-]+), turn=(\d+)")


@asynccontextmanager
async def _running_server(tmp_path: Path) -> AsyncIterator[tuple[FastAPI, str, str]]:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind(("127.0.0.1", 0))
    sock.listen(64)
    port = sock.getsockname()[1]

    base_url = f"http://127.0.0.1:{port}"
    ws_base_url = f"ws://127.0.0.1:{port}"
    app = create_app(
        data_dir=tmp_path,
        internal_token="e2e-agents-token",
        acp_cmd=[sys.executable, "-m", "dashkit.mock_acp_agent"],
        api_base_url=base_url,
    )
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)
    serve_task = asyncio.create_task(server.serve(sockets=[sock]))

    try:
        deadline = asyncio.get_running_loop().time() + 5.0
        while not server.started:
            if serve_task.done():
                serve_task.result()
                raise RuntimeError("Uvicorn exited before starting")
            if asyncio.get_running_loop().time() > deadline:
                raise TimeoutError("Timed out waiting for uvicorn server startup")
            await asyncio.sleep(0.02)
        yield app, base_url, ws_base_url
    finally:
        server.should_exit = True
        try:
            await asyncio.wait_for(serve_task, timeout=10.0)
        except TimeoutError:
            serve_task.cancel()
            await asyncio.gather(serve_task, return_exceptions=True)
        sock.close()


async def _collect_until_turn_finished(ws: Any, timeout: float = 20.0) -> dict[str, Any]:
    deadline = asyncio.get_running_loop().time() + timeout
    while True:
        remaining = deadline - asyncio.get_running_loop().time()
        if remaining <= 0:
            raise TimeoutError("Timed out waiting for agent.turn_finished")
        event = json.loads(await asyncio.wait_for(ws.recv(), timeout=remaining))
        if event.get("type") == "agent.turn_finished":
            return event


async def test_agent_store_auto_seeds_software_architect_markdown_folder(tmp_path: Path) -> None:
    store = AgentStore(data_dir=tmp_path)
    agents = await store.list_agents()

    assert len(agents) == 1
    architect = agents[0]
    assert architect.id == DEFAULT_AGENT_ID
    assert architect.name == "Software Architect"
    assert architect.is_built_in is True
    assert [s.id for s in architect.skills] == ["hierarchy-modeling", "data-flow-wiring"]
    assert all(s.enabled for s in architect.skills)

    agent_dir = tmp_path / "agents" / DEFAULT_AGENT_ID
    assert (agent_dir / "agent.json").is_file()
    assert (agent_dir / "system-prompt.md").is_file()
    assert (agent_dir / "modes" / "execute.md").is_file()
    assert (agent_dir / "modes" / "plan.md").is_file()
    assert (agent_dir / "modes" / "grill.md").is_file()
    assert (agent_dir / "modes" / "reconcile.md").is_file()
    assert (agent_dir / "skills" / "hierarchy-modeling.md").is_file()
    assert (agent_dir / "skills" / "data-flow-wiring.md").is_file()


async def test_agent_store_detects_external_markdown_edits_and_discovers_skills(
    tmp_path: Path,
) -> None:
    store = AgentStore(data_dir=tmp_path)
    initial = await store.get_agent(DEFAULT_AGENT_ID)
    initial_fp = compute_agent_fingerprint(initial)

    agent_dir = tmp_path / "agents" / DEFAULT_AGENT_ID
    (agent_dir / "system-prompt.md").write_text("Custom architect prompt.", encoding="utf-8")
    (agent_dir / "skills" / "custom-security.md").write_text(
        "- Always model auth boundaries.", encoding="utf-8"
    )

    reloaded = await store.get_agent(DEFAULT_AGENT_ID)
    assert reloaded.system_prompt == "Custom architect prompt."
    assert [s.id for s in reloaded.skills] == [
        "hierarchy-modeling",
        "data-flow-wiring",
        "custom-security",
    ]
    custom_skill = reloaded.skills[-1]
    assert custom_skill.name == "Custom Security"
    assert custom_skill.enabled is True
    assert custom_skill.content == "- Always model auth boundaries."
    assert compute_agent_fingerprint(reloaded) != initial_fp


async def test_agent_store_crud_duplicate_prune_and_reset(tmp_path: Path) -> None:
    store = AgentStore(data_dir=tmp_path)

    created = await store.create_agent(
        CreateAgentRequest(
            name="Cloud Reviewer",
            description="Reviews Azure topology",
            system_prompt="Review cloud components.",
            modes=AgentModes(execute="Execute cloud checks."),
            skills=[
                AgentSkill(
                    id="azure-rules",
                    name="Azure Rules",
                    description="Check managed services",
                    enabled=True,
                    content="Prefer managed PaaS.",
                )
            ],
        )
    )
    assert created.id == "cloud-reviewer"
    assert created.is_built_in is False

    updated = await store.update_agent(
        created.id,
        UpdateAgentRequest(
            name="Cloud Reviewer v2",
            description="Updated description",
            system_prompt="Updated prompt.",
            modes=AgentModes(execute="Execute v2."),
            skills=[
                AgentSkill(
                    id="new-skill",
                    name="New Skill",
                    description="",
                    enabled=False,
                    content="Disabled content.",
                )
            ],
        ),
    )
    assert updated.name == "Cloud Reviewer v2"
    skills_dir = tmp_path / "agents" / created.id / "skills"
    assert not (skills_dir / "azure-rules.md").exists()
    assert (skills_dir / "new-skill.md").is_file()

    duplicated = await store.duplicate_agent(
        DEFAULT_AGENT_ID, DuplicateAgentRequest(name="Architect Fork")
    )
    assert duplicated.id == "architect-fork"
    assert duplicated.is_built_in is False
    assert len(duplicated.skills) == 2

    with pytest.raises(ValueError, match="cannot be deleted"):
        await store.delete_agent(DEFAULT_AGENT_ID)

    await store.delete_agent(created.id)
    with pytest.raises(AgentNotFoundError):
        await store.get_agent(created.id)

    await store.update_agent(
        DEFAULT_AGENT_ID,
        UpdateAgentRequest(
            name="Software Architect",
            description="Edited",
            system_prompt="Overridden prompt",
            modes=AgentModes(execute="Overridden execute"),
            skills=[],
        ),
    )
    restored = await store.reset_agent(DEFAULT_AGENT_ID)
    assert restored.is_built_in is True
    assert "visual system architecture cockpit" in restored.system_prompt
    assert len(restored.skills) == 2

    fallback = await store.resolve_agent("non-existent-agent")
    assert fallback.id == DEFAULT_AGENT_ID


async def test_prompt_envelope_uses_custom_agent_and_filters_disabled_skills(
    tmp_path: Path,
) -> None:
    project_store = ProjectStore(data_dir=tmp_path)
    project = await project_store.create_project(name="EnvelopeTest")
    custom_agent = AgentDefinition(
        id="custom-arch",
        name="Custom Architect",
        system_prompt="You are a custom security-first architect.",
        modes=AgentModes(execute="Execute with strict validation."),
        skills=[
            AgentSkill(
                id="enabled-skill",
                name="Zero Trust",
                enabled=True,
                content="- Always isolate external ingress.",
            ),
            AgentSkill(
                id="disabled-skill",
                name="Legacy Rules",
                enabled=False,
                content="- DO_NOT_INCLUDE_THIS_SKILL.",
            ),
        ],
    )

    envelope = build_prompt_envelope(
        project,
        None,
        "Design an API",
        agent=custom_agent,
    )
    assert "You are a custom security-first architect." in envelope
    assert "## Zero Trust" in envelope
    assert "- Always isolate external ingress." in envelope
    assert "Legacy Rules" not in envelope
    assert "DO_NOT_INCLUDE_THIS_SKILL" not in envelope
    assert "Execute with strict validation." in envelope


async def test_custom_agent_envelope_has_no_leaked_hardcoded_architecture_examples(
    tmp_path: Path,
) -> None:
    project_store = ProjectStore(data_dir=tmp_path)
    empty_project = await project_store.create_project(name="CleanEnvelope")
    custom_agent = AgentDefinition(
        id="domain-modeler",
        name="Domain Modeler",
        system_prompt="Model domain boundaries only.",
        modes=AgentModes(
            execute="Execute custom rules.",
            plan="Plan custom rules.",
            grill="Grill custom rules.",
            reconcile="Reconcile custom rules.",
        ),
        skills=[],
    )
    leaked_phrases = (
        "App Shell",
        "External Services",
        "Data & State",
        "KPI Strip",
        "pure layout wrappers",
        "functional subcomponents",
        "optional metadata only",
    )

    empty_env = build_prompt_envelope(empty_project, None, "Build app", agent=custom_agent)
    for phrase in leaked_phrases:
        assert phrase not in empty_env

    proj = await project_store.create_node(
        empty_project.id,
        CreateNodeRequest(id="core-system", name="Core System", parent_id=None),
    )
    proj = await project_store.create_node(
        empty_project.id,
        CreateNodeRequest(id="billing", name="Billing", parent_id="core-system"),
    )
    root_node = next(n for n in proj.nodes if n.id == "core-system")
    child_node = next(n for n in proj.nodes if n.id == "billing")

    for target_node in (root_node, child_node):
        for mode in ("execute", "plan", "grill", "reconcile"):
            env = build_prompt_envelope(
                proj,
                target_node,
                "Update system",
                turn_mode=mode,
                agent=custom_agent,
            )
            for phrase in leaked_phrases:
                assert phrase not in env


async def test_e2e_agents_rest_and_live_acp_session_reloads(tmp_path: Path) -> None:
    async with (
        _running_server(tmp_path) as (_app, base_url, ws_base_url),
        httpx.AsyncClient(base_url=base_url, timeout=10.0) as http,
    ):
        listed = (await http.get("/api/agents")).json()
        assert len(listed["agents"]) == 1
        assert listed["agents"][0]["id"] == DEFAULT_AGENT_ID

        del_builtin = await http.delete(f"/api/agents/{DEFAULT_AGENT_ID}")
        assert del_builtin.status_code == 400

        duplicated_resp = await http.post(
            f"/api/agents/{DEFAULT_AGENT_ID}/duplicate",
            json={"name": "Latency Specialist"},
        )
        assert duplicated_resp.status_code == 200
        custom_agent = duplicated_resp.json()
        custom_id = custom_agent["id"]

        project = (await http.post("/api/projects", json={"name": "Agent Test"})).json()
        project_id = project["id"]

        async with websockets.connect(f"{ws_base_url}/ws/projects/{project_id}") as ws:
            snapshot = json.loads(await asyncio.wait_for(ws.recv(), timeout=5.0))
            assert snapshot["type"] == "project.snapshot"

            await ws.send(
                json.dumps({"type": "prompt.send", "nodeId": None, "prompt": "Build dashboard"})
            )
            turn1 = await _collect_until_turn_finished(ws)
            m1 = _SESSION_RE.search(turn1["entry"]["response"])
            assert m1 is not None
            sess_1, turn_num_1 = m1.group(1), int(m1.group(2))
            assert turn_num_1 == 1
            assert turn1["entry"]["agentId"] == DEFAULT_AGENT_ID

            await ws.send(
                json.dumps({"type": "prompt.send", "nodeId": None, "prompt": "Add metrics"})
            )
            turn2 = await _collect_until_turn_finished(ws)
            m2 = _SESSION_RE.search(turn2["entry"]["response"])
            assert m2 is not None
            assert m2.group(1) == sess_1
            assert int(m2.group(2)) == 2

            patch_res = await http.patch(
                f"/api/projects/{project_id}",
                json={"agentId": custom_id},
            )
            assert patch_res.status_code == 200
            assert patch_res.json()["agentId"] == custom_id

            await ws.send(
                json.dumps({"type": "prompt.send", "nodeId": None, "prompt": "Optimize edges"})
            )
            turn3 = await _collect_until_turn_finished(ws)
            m3 = _SESSION_RE.search(turn3["entry"]["response"])
            assert m3 is not None
            sess_2 = m3.group(1)
            assert sess_2 != sess_1
            assert int(m3.group(2)) == 1
            assert turn3["entry"]["agentId"] == custom_id
            assert turn3["entry"]["agentName"] == "Latency Specialist"

            custom_agent["systemPrompt"] = "Updated custom system prompt."
            upd_res = await http.put(
                f"/api/agents/{custom_id}",
                json={
                    "name": custom_agent["name"],
                    "description": custom_agent["description"],
                    "systemPrompt": custom_agent["systemPrompt"],
                    "modes": custom_agent["modes"],
                    "skills": custom_agent["skills"],
                },
            )
            assert upd_res.status_code == 200

            await ws.send(
                json.dumps({"type": "prompt.send", "nodeId": None, "prompt": "Refine again"})
            )
            turn4 = await _collect_until_turn_finished(ws)
            m4 = _SESSION_RE.search(turn4["entry"]["response"])
            assert m4 is not None
            sess_3 = m4.group(1)
            assert sess_3 != sess_2
            assert int(m4.group(2)) == 1

            reset_res = await http.post(f"/api/projects/{project_id}/session/reset")
            assert reset_res.status_code == 200
            assert reset_res.json()["reset"] is True

            await ws.send(
                json.dumps({"type": "prompt.send", "nodeId": None, "prompt": "Fresh start"})
            )
            turn5 = await _collect_until_turn_finished(ws)
            m5 = _SESSION_RE.search(turn5["entry"]["response"])
            assert m5 is not None
            assert m5.group(1) != sess_3
            assert int(m5.group(2)) == 1

        proj_after = (await http.get(f"/api/projects/{project_id}")).json()
        assert len(proj_after["promptHistory"]) == 5
