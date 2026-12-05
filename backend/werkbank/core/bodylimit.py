"""Höchstgröße des Anfragekörpers (Schutz vor Überlastung, docs/security/asvs-l2.md).

Ohne Grenze liest der Server jeden Körper ganz in den Speicher, auch von nicht angemeldeten
Absendern: FastAPI liest ihn, bevor die Anmeldung geprüft wird. Diese Schicht bricht mit 413
ab, sobald mehr als ``max_bytes`` ankommen, auch wenn die Längenangabe fehlt oder nicht stimmt.

Endpunkte für Dateien lesen den Körper selbst und haben eigene, höhere Grenzen. Sie melden ihre
Grenze vorher mit ``allow_body`` an; wer das vergisst, bleibt bei der allgemeinen Grenze.
"""

from dataclasses import dataclass

from fastapi import HTTPException, Request, status
from starlette.types import ASGIApp, Message, Receive, Scope, Send

SCOPE_KEY = "werkbank.body_limit"


@dataclass
class BodyState:
    limit: int
    seen: int = 0


def too_large() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail="Die Anfrage ist zu groß."
    )


def allow_body(request: Request, max_bytes: int) -> None:
    """Hebt die Grenze für diese eine Anfrage an (Datei-Endpunkte mit eigener Prüfung)."""
    state = request.scope.get(SCOPE_KEY)
    if isinstance(state, BodyState):
        state.limit = max(state.limit, max_bytes)


def _declared(scope: Scope) -> int | None:
    for name, value in scope.get("headers") or []:
        if name == b"content-length":
            text = value.decode("latin-1").strip()
            return int(text) if text.isdigit() else None
    return None


class BodyLimitMiddleware:
    """Zählt die Bytes des Körpers mit und bricht über der Grenze mit 413 ab."""

    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        state = BodyState(limit=self.max_bytes)
        scope[SCOPE_KEY] = state
        declared = _declared(scope)

        async def limited() -> Message:
            # Erst beim Lesen prüfen: Bis dahin kann ein Datei-Endpunkt seine Grenze anmelden.
            if declared is not None and declared > state.limit:
                raise too_large()
            message = await receive()
            if message["type"] == "http.request":
                state.seen += len(message.get("body") or b"")
                if state.seen > state.limit:
                    raise too_large()
            return message

        await self.app(scope, limited, send)
