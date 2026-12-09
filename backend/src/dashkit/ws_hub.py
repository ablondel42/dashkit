"""Async per-project WebSocket registry and fan-out broadcaster."""

from contextlib import suppress
from typing import Any

from fastapi import WebSocket


class WebSocketHub:
    """Manage active WebSocket subscribers grouped by project ID."""

    def __init__(self) -> None:
        """Initialize an empty connection registry."""
        self._connections: dict[str, set[WebSocket]] = {}

    async def connect(self, project_id: str, websocket: WebSocket) -> None:
        """Accept and register a WebSocket connection for a project."""
        await websocket.accept()
        self._connections.setdefault(project_id, set()).add(websocket)

    def disconnect(self, project_id: str, websocket: WebSocket) -> None:
        """Remove a WebSocket connection from a project's subscriber set."""
        sockets = self._connections.get(project_id)
        if sockets is None:
            return
        sockets.discard(websocket)
        if not sockets:
            self._connections.pop(project_id, None)

    def connection_count(self, project_id: str) -> int:
        """Return the number of currently active subscribers for a project."""
        return len(self._connections.get(project_id, ()))

    async def broadcast(self, project_id: str, event: dict[str, Any]) -> None:
        """Send a JSON event to all project subscribers, pruning broken sockets safely."""
        sockets = list(self._connections.get(project_id, ()))
        if not sockets:
            return
        dead: list[WebSocket] = []
        for websocket in sockets:
            try:
                await websocket.send_json(event)
            except Exception:
                dead.append(websocket)
        for websocket in dead:
            self.disconnect(project_id, websocket)

    async def close_all(self) -> None:
        """Close all tracked WebSocket connections during application shutdown."""
        all_entries = [
            (project_id, list(sockets)) for project_id, sockets in self._connections.items()
        ]
        self._connections.clear()
        for _, sockets in all_entries:
            for websocket in sockets:
                with suppress(Exception):
                    await websocket.close()
