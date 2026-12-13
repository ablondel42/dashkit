from contextlib import suppress
from typing import Any

from fastapi import WebSocket


class WebSocketHub:
    def __init__(self) -> None:
        self._connections: dict[str, set[WebSocket]] = {}

    async def connect(self, project_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self._connections.setdefault(project_id, set()).add(websocket)

    def disconnect(self, project_id: str, websocket: WebSocket) -> None:
        sockets = self._connections.get(project_id)
        if sockets is None:
            return
        sockets.discard(websocket)
        if not sockets:
            self._connections.pop(project_id, None)

    def connection_count(self, project_id: str) -> int:
        return len(self._connections.get(project_id, ()))

    async def broadcast(self, project_id: str, event: dict[str, Any]) -> None:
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
        all_entries = [
            (project_id, list(sockets)) for project_id, sockets in self._connections.items()
        ]
        self._connections.clear()
        for _, sockets in all_entries:
            for websocket in sockets:
                with suppress(Exception):
                    await websocket.close()
