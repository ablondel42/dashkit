"""Standalone stdio MCP server exposing Dashkit graph query and staging tools."""

import json
import logging
import os
import sys
from typing import Annotated, Any, Literal

import httpx
from mcp.server.mcpserver import Context, MCPServer
from pydantic import BaseModel, Field

from dashkit.models import ContainerType, EdgeKind

logging.basicConfig(stream=sys.stderr, level=logging.WARNING)
logger = logging.getLogger("dashkit.mcp_server")

_HTTP_TIMEOUT_SECONDS = 10.0
_REPORT_TIMEOUT_SECONDS = 2.0

_ConciseNodeName = Annotated[
    str,
    Field(
        description=(
            "Concise, scannable component name (2-4 words max, e.g. 'API Gateway', "
            "'KPI Strip', 'Document Table', 'SignalR Hub'). Put technologies, "
            "parentheticals, and explanations in description or tags, never in name."
        )
    ),
]
_OptionalConciseNodeName = Annotated[
    str | None,
    Field(
        description=(
            "Optional concise component name (2-4 words max). Put details or "
            "parentheticals in description or tags, never in name."
        )
    ),
]
_CreatedNodeKind = Annotated[
    Literal["component"],
    Field(
        description=(
            "Node kind. Always 'component' (use container_type for C4 categories: "
            "frontend, service, database, queue, or external)."
        ),
        json_schema_extra={"enum": ["component"]},
    ),
]
_OptionalContainerType = Annotated[
    ContainerType | None,
    Field(
        description=(
            "Optional C4 container category: frontend (web/mobile/desktop), service, database, "
            "queue, or external."
        )
    ),
]
_EdgeKindParam = Annotated[
    EdgeKind,
    Field(
        description=(
            "Edge kind: 'relation' for data/event flow or 'hierarchy' for parent->child ownership."
        )
    ),
]


class _QuestionInput(BaseModel):
    """Structured clarifying question passed to the ask_question MCP tool."""

    question: str = Field(description="Clear, concise architectural question to ask the user.")
    options: list[str] = Field(
        description=(
            "2 to 5 concrete answer choices; put the recommended choice first prefixed "
            "with '(Recommended)'."
        )
    )
    is_multi_select: bool = Field(
        default=False,
        description="Whether the user may select multiple options.",
    )


def _read_session_scope() -> str | None:
    """Return the optional ACP session scope injected for tool-call correlation."""
    scope = os.environ.get("DASHKIT_SESSION_SCOPE", "").strip()
    return scope or None


def _extract_call_tool_result_text(result: Any) -> str | None:
    """Extract displayable text or JSON from an MCP CallToolResult."""
    if isinstance(result, str):
        return result
    content = getattr(result, "content", None)
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            text = getattr(block, "text", None)
            if isinstance(text, str) and text:
                parts.append(text)
        if parts:
            return "\n".join(parts)
    structured = getattr(result, "structured_content", None)
    if structured is not None:
        try:
            return json.dumps(structured, indent=2)
        except TypeError:
            return str(structured)
    return None


async def _report_tool_result(
    tool_name: str,
    arguments: dict[str, Any] | None,
    status: str,
    output: str | None,
) -> None:
    """Post an MCP tool output or failure to Dashkit's internal correlation endpoint."""
    api_url = os.environ.get("DASHKIT_API_URL", "http://127.0.0.1:8000").rstrip("/")
    project_id = os.environ.get("DASHKIT_PROJECT_ID", "").strip()
    token = os.environ.get("DASHKIT_INTERNAL_TOKEN", "").strip()
    if not project_id or not token:
        return
    body = {
        "scope": _read_session_scope(),
        "toolName": tool_name,
        "input": arguments,
        "status": status,
        "output": output,
    }
    url = f"{api_url}/internal/projects/{project_id}/tool-result"
    headers = {"X-Dashkit-Token": token}
    try:
        async with httpx.AsyncClient(timeout=_REPORT_TIMEOUT_SECONDS) as client:
            response = await client.post(url, headers=headers, json=body)
        if response.status_code >= 400:
            logger.warning(
                "MCP tool result report for %s rejected (%s): %s",
                tool_name,
                response.status_code,
                response.text[:200],
            )
    except Exception as exc:
        logger.warning("Failed to report MCP tool result for %s: %s", tool_name, exc)


class _ReportingMCPServer(MCPServer):
    """MCPServer subclass that reports tool outputs and errors back to Dashkit."""

    async def call_tool(
        self,
        name: str,
        arguments: dict[str, Any],
        context: Context[Any, Any] | None = None,
    ) -> Any:
        """Execute the requested MCP tool and report its output or error before returning."""
        try:
            result = await super().call_tool(name, arguments, context)
        except Exception as exc:
            error_text = str(exc.__cause__ or exc)
            await _report_tool_result(name, arguments, "error", error_text)
            raise
        output_text = _extract_call_tool_result_text(result)
        is_error = bool(getattr(result, "is_error", False))
        status = "error" if is_error else "completed"
        await _report_tool_result(name, arguments, status, output_text)
        return result


server = _ReportingMCPServer(
    name="dashkit",
    instructions=(
        "Graph architecture tools for Dashkit. Read the current projected graph with "
        "get_graph. Always keep component names concise and scannable (2-4 words max, "
        "putting technologies and details in description or tags). Propose changes via "
        "stage_* (kind='component', container_type one of frontend, service, database, "
        "queue, or external), wire relation (Flow) edges directly to functional "
        "subcomponents and leaf nodes as well as top-level containers, and remove stale "
        "preview items via unstage_changes. In read-only Plan/Grill mode, stage_* tools are "
        "disabled — use ask_question and save_plan. In interactive Reconciliation mode on "
        "committed graphs, stage live preview diffs with stage_*, align ambiguities via "
        "ask_question, refine via unstage_changes, and publish the diff summary via "
        "save_reconciliation."
    ),
)


def _read_config() -> tuple[str, str, str, str | None]:
    """Read required Dashkit loopback API settings from environment variables."""
    api_url = os.environ.get("DASHKIT_API_URL", "http://127.0.0.1:8000").rstrip("/")
    project_id = os.environ.get("DASHKIT_PROJECT_ID", "").strip()
    token = os.environ.get("DASHKIT_INTERNAL_TOKEN", "").strip()
    source_node_id = os.environ.get("DASHKIT_SOURCE_NODE_ID", "").strip() or None
    if not project_id:
        raise RuntimeError("DASHKIT_PROJECT_ID environment variable is required")
    if not token:
        raise RuntimeError("DASHKIT_INTERNAL_TOKEN environment variable is required")
    return api_url, project_id, token, source_node_id


async def _request_internal(
    method: str,
    path: str,
    json_body: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Perform an authenticated loopback HTTP request to Dashkit's internal API."""
    api_url, _, token, _ = _read_config()
    url = f"{api_url}{path}"
    headers = {"X-Dashkit-Token": token}
    async with httpx.AsyncClient(timeout=_HTTP_TIMEOUT_SECONDS) as client:
        response = await client.request(method, url, headers=headers, json=json_body)
    if response.status_code >= 400:
        detail = response.text
        try:
            parsed = response.json()
            if isinstance(parsed, dict) and "detail" in parsed:
                detail = str(parsed["detail"])
        except ValueError:
            pass
        raise RuntimeError(f"Dashkit API error ({response.status_code}): {detail}")
    return response.json()


def _resolve_source_node_id(explicit: str | None) -> str | None:
    """Resolve explicit tool source_node_id or fall back to environment default."""
    if explicit and explicit.strip():
        return explicit.strip()
    _, _, _, env_source = _read_config()
    return env_source


@server.tool(description="Return the projected architecture graph (committed + staged changes).")
async def get_graph() -> str:
    """Fetch the current projected nodes, edges, and staged queue for the active project."""
    _, project_id, _, _ = _read_config()
    data = await _request_internal("GET", f"/internal/projects/{project_id}/graph")
    return json.dumps(data, indent=2)


@server.tool(
    description=(
        "Stage creation of a new component node (and optional parent hierarchy link). Always "
        "use kind='component', and classify nodes via optional container_type (frontend, "
        "service, database, queue, or external). On an empty graph, omit parent_id to create "
        "the root component; once a root exists, omit parent_id to attach under the focused "
        "node (or root) or pass an explicit parent_id."
    )
)
async def stage_create_node(
    name: _ConciseNodeName,
    kind: _CreatedNodeKind = "component",
    container_type: _OptionalContainerType = None,
    description: str = "",
    tags: list[str] | None = None,
    parent_id: str | None = None,
    node_id: str | None = None,
    summary: str = "",
    source_node_id: str | None = None,
) -> str:
    """Stage a create_node mutation and return the assigned nodeId and staged entries."""
    _, project_id, _, _ = _read_config()
    resolved_source = _resolve_source_node_id(source_node_id)
    payload: dict[str, Any] = {
        "name": name,
        "kind": kind,
        "description": description,
        "tags": list(tags or []),
        "createdBy": "agent",
    }
    if parent_id is not None:
        cleaned_parent = parent_id.strip()
        payload["parentId"] = cleaned_parent if cleaned_parent else None
    elif resolved_source is not None:
        payload["parentId"] = resolved_source
    if container_type is not None:
        payload["containerType"] = container_type
    if node_id is not None:
        payload["id"] = node_id
    body: dict[str, Any] = {
        "op": "create_node",
        "targetId": node_id,
        "summary": summary or f"Add component '{name}'",
        "payload": payload,
        "sourceNodeId": resolved_source,
    }
    data = await _request_internal("POST", f"/internal/projects/{project_id}/stage", body)
    staged_list = data.get("staged", [])
    created_node_id = staged_list[0]["targetId"] if staged_list else node_id
    return json.dumps({"nodeId": created_node_id, "staged": staged_list}, indent=2)


@server.tool(
    description=(
        "Stage updates to an existing committed or staged node's metadata. "
        "Optional container_type: frontend, service, database, queue, or external."
    )
)
async def stage_update_node(
    node_id: str,
    name: _OptionalConciseNodeName = None,
    container_type: _OptionalContainerType = None,
    description: str | None = None,
    tags: list[str] | None = None,
    parent_id: str | None = None,
    summary: str = "",
    source_node_id: str | None = None,
) -> str:
    """Stage an update_node patch for the specified node ID."""
    _, project_id, _, _ = _read_config()
    payload: dict[str, Any] = {}
    if name is not None:
        payload["name"] = name
    if container_type is not None:
        payload["containerType"] = container_type
    if description is not None:
        payload["description"] = description
    if tags is not None:
        payload["tags"] = list(tags)
    if parent_id is not None:
        payload["parentId"] = parent_id
    body: dict[str, Any] = {
        "op": "update_node",
        "targetId": node_id,
        "summary": summary or f"Update node '{node_id}'",
        "payload": payload,
        "sourceNodeId": _resolve_source_node_id(source_node_id),
    }
    data = await _request_internal("POST", f"/internal/projects/{project_id}/stage", body)
    return json.dumps({"staged": data.get("staged", [])}, indent=2)


@server.tool(description="Stage removal of a node, its descendants, and incident edges.")
async def stage_delete_node(
    node_id: str,
    summary: str = "",
    source_node_id: str | None = None,
) -> str:
    """Stage a delete_node mutation for a non-root node ID."""
    _, project_id, _, _ = _read_config()
    body: dict[str, Any] = {
        "op": "delete_node",
        "targetId": node_id,
        "summary": summary or f"Remove node '{node_id}'",
        "payload": {},
        "sourceNodeId": _resolve_source_node_id(source_node_id),
    }
    data = await _request_internal("POST", f"/internal/projects/{project_id}/stage", body)
    return json.dumps({"staged": data.get("staged", [])}, indent=2)


@server.tool(
    description=(
        "Stage a directed hierarchy or relation edge between two nodes. "
        "Relation edges must follow Producer -> Consumer data/event flow "
        "(source_id -> target_id); stage both directions for genuinely two-way links. "
        "Also wire relation edges directly to functional subcomponents and leaf nodes "
        "(not only their parent containers) so every subcomponent shows what sends data "
        "to or from it, without speculative cross-wiring onto unrelated nodes."
    )
)
async def stage_connect_nodes(
    source_id: str,
    target_id: str,
    label: str = "",
    kind: _EdgeKindParam = "relation",
    summary: str = "",
    source_node_id: str | None = None,
) -> str:
    """Stage a deduplicated create_edge mutation between two projected nodes."""
    _, project_id, _, _ = _read_config()
    body: dict[str, Any] = {
        "op": "create_edge",
        "summary": summary or f"Connect '{source_id}' -> '{target_id}'",
        "payload": {
            "source": source_id,
            "target": target_id,
            "label": label,
            "kind": kind,
        },
        "sourceNodeId": _resolve_source_node_id(source_node_id),
    }
    data = await _request_internal("POST", f"/internal/projects/{project_id}/stage", body)
    staged_list = data.get("staged", [])
    return json.dumps(
        {
            "deduplicated": len(staged_list) == 0,
            "staged": staged_list,
        },
        indent=2,
    )


@server.tool(description="Stage deletion of an existing committed or staged edge by edge ID.")
async def stage_disconnect_nodes(
    edge_id: str,
    summary: str = "",
    source_node_id: str | None = None,
) -> str:
    """Stage a delete_edge mutation for the specified edge ID."""
    _, project_id, _, _ = _read_config()
    body: dict[str, Any] = {
        "op": "delete_edge",
        "targetId": edge_id,
        "summary": summary or f"Remove edge '{edge_id}'",
        "payload": {},
        "sourceNodeId": _resolve_source_node_id(source_node_id),
    }
    data = await _request_internal("POST", f"/internal/projects/{project_id}/stage", body)
    return json.dumps({"staged": data.get("staged", [])}, indent=2)


@server.tool(
    description=(
        "Remove previously staged preview changes by change ID when refining a "
        "modification or reconciliation diff."
    )
)
async def unstage_changes(change_ids: list[str]) -> str:
    """Remove specified staged preview changes (and dependent entries) from staging."""
    cleaned = [cid.strip() for cid in change_ids if isinstance(cid, str) and cid.strip()]
    if not cleaned:
        return json.dumps({"removedIds": [], "stagedChanges": []}, indent=2)
    _, project_id, _, _ = _read_config()
    data = await _request_internal(
        "POST",
        f"/internal/projects/{project_id}/unstage",
        {"changeIds": cleaned},
    )
    return json.dumps(
        {
            "removedIds": data.get("removedIds", []),
            "remainingCount": len(data.get("stagedChanges", [])),
        },
        indent=2,
    )


@server.tool(
    description=(
        "Publish or update the Markdown reconciliation diff summary after staging "
        "preview modifications on a committed graph, so the user can click Reconcile "
        "or Revert."
    )
)
async def save_reconciliation(
    title: str,
    markdown: str,
    summary: str = "",
) -> str:
    """Persist a reconciliation diff summary on the active Reconcile-mode prompt turn."""
    cleaned_title = title.strip()
    cleaned_markdown = markdown.strip()
    if not cleaned_title:
        raise ValueError("Reconciliation title cannot be empty")
    if not cleaned_markdown:
        raise ValueError("Reconciliation markdown cannot be empty")
    _, project_id, _, _ = _read_config()
    body: dict[str, Any] = {
        "scope": _read_session_scope(),
        "title": cleaned_title,
        "summary": summary.strip(),
        "markdown": cleaned_markdown,
    }
    data = await _request_internal(
        "POST",
        f"/internal/projects/{project_id}/reconciliation",
        body,
    )
    rec = data.get("reconciliation", {})
    return json.dumps(
        {
            "status": "saved",
            "reconciliationId": rec.get("id"),
            "version": rec.get("version"),
            "title": rec.get("title"),
            "instruction": (
                "The Reconciliation card is now shown to the user with Reconcile and "
                "Revert buttons. Do NOT repeat the full Markdown diff in your reply; "
                "end your turn with a concise 1-sentence note."
            ),
        },
        indent=2,
    )


@server.tool(
    description=(
        "Present structured clarifying questions to the user during Plan/Grill mode and "
        "wait for their answer before continuing."
    )
)
async def ask_question(questions: list[_QuestionInput]) -> str:
    """Attach interactive clarifying questions to the active turn in Plan/Grill mode."""
    if not questions:
        raise ValueError("ask_question requires at least one question")
    cleaned_questions: list[dict[str, Any]] = []
    for item in questions:
        q_text = item.question.strip()
        opts = [opt.strip() for opt in item.options if opt.strip()]
        if not q_text:
            raise ValueError("Question text cannot be empty")
        if len(opts) < 2 or len(opts) > 6:
            raise ValueError("Each question must provide between 2 and 6 non-empty options")
        cleaned_questions.append(
            {
                "question": q_text,
                "options": opts,
                "isMultiSelect": item.is_multi_select,
            }
        )
    _, project_id, _, _ = _read_config()
    body: dict[str, Any] = {
        "scope": _read_session_scope(),
        "questions": cleaned_questions,
    }
    data = await _request_internal(
        "POST",
        f"/internal/projects/{project_id}/plan/questions",
        body,
    )
    saved = data.get("questions", [])
    return json.dumps(
        {
            "status": "presented",
            "questionCount": len(saved),
            "instruction": (
                "Questions have been rendered as interactive cards for the user. End your turn "
                "immediately without repeating the questions in text and wait for the user's "
                "answer."
            ),
        },
        indent=2,
    )


@server.tool(
    description=(
        "Save or update the Markdown architecture plan in Plan mode so the user can review "
        "it and click Proceed to stage the architecture."
    )
)
async def save_plan(title: str, markdown: str) -> str:
    """Persist a Markdown architecture plan on the active Plan-mode prompt turn."""
    cleaned_title = title.strip()
    cleaned_markdown = markdown.strip()
    if not cleaned_title:
        raise ValueError("Plan title cannot be empty")
    if not cleaned_markdown:
        raise ValueError("Plan markdown cannot be empty")
    _, project_id, _, _ = _read_config()
    body: dict[str, Any] = {
        "scope": _read_session_scope(),
        "title": cleaned_title,
        "markdown": cleaned_markdown,
    }
    data = await _request_internal("POST", f"/internal/projects/{project_id}/plan", body)
    plan = data.get("plan", {})
    return json.dumps(
        {
            "status": "saved",
            "planId": plan.get("id"),
            "version": plan.get("version"),
            "title": plan.get("title"),
            "instruction": (
                "The Markdown plan card is now shown to the user with a Proceed button. "
                "Do NOT repeat the plan content in your reply; end your turn now."
            ),
        },
        indent=2,
    )


def main() -> None:
    """Run the Dashkit MCP server over stdio."""
    server.run(transport="stdio")


if __name__ == "__main__":
    main()
