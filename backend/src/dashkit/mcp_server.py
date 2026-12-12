"""Standalone stdio MCP server exposing Dashkit graph query and staging tools."""

import json
import logging
import os
import sys
from typing import Annotated, Any, Literal

import httpx
from mcp.server.mcpserver import Context, MCPServer
from pydantic import Field

from dashkit.models import ContainerType, EdgeKind

logging.basicConfig(stream=sys.stderr, level=logging.WARNING)
logger = logging.getLogger("dashkit.mcp_server")

_HTTP_TIMEOUT_SECONDS = 10.0
_REPORT_TIMEOUT_SECONDS = 2.0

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
        "get_graph and propose all structural changes via the stage_* tools. All newly "
        "staged nodes always have kind='component'. When the graph is empty, first stage "
        "one single root component by omitting parent_id, then attach child components, "
        "services, APIs, or external nodes beneath it via parent_id. Classify nodes "
        "with container_type (frontend, service, database, queue, or external) when "
        "applicable for Components and Full Graph views."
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
    name: str,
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
    name: str | None = None,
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
        "(source_id -> target_id); stage both directions for two-way links."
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


def main() -> None:
    """Run the Dashkit MCP server over stdio."""
    server.run(transport="stdio")


if __name__ == "__main__":
    main()
