"""Unsichtbare Zeichen, die die Schreibrichtung ändern, kommen in keinen Text der Werkbank.

Sie können die Anzeige daneben verfälschen, z. B. Beträge oder Dateinamen umdrehen. Die Oberfläche
entfernt sie vor dem Senden (sie hängen oft unbemerkt an kopierten Texten). Diese Schicht lehnt
JSON-Anfragen ab, die trotzdem welche enthalten. Texte aus anderen Systemen (Entra, NinjaOne, Mail,
Excel) bereinigt der jeweilige Leser mit ``strip_direction``.
"""

import json
import re
from email.message import Message as EmailMessageHeaders

from fastapi import HTTPException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

_DIRECTION = re.compile("[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]")
# Dieselben Zeichen in JSON: als UTF-8 oder als \uXXXX (nicht nach einem maskierten Backslash)
_IN_JSON = re.compile(
    rb"\xd8\x9c|\xe2\x80[\x8e\x8f\xaa-\xae]|\xe2\x81[\xa6-\xa9]"
    rb"|(?<!\\)(?:\\\\)*\\u(?:061c|200[ef]|202[a-e]|206[6-9])",
    re.IGNORECASE,
)
MESSAGE = (
    "Der Text enthält unsichtbare Zeichen, die die Schreibrichtung ändern. "
    "Tipp ihn neu ein, statt ihn einzufügen."
)


def strip_direction(value: str) -> str:
    """Text ohne Steuerzeichen der Schreibrichtung."""
    return _DIRECTION.sub("", value)


def _has_direction(body: bytes) -> bool:
    encoding = json.detect_encoding(body)
    if not encoding.startswith("utf-8"):
        # JSON darf auch UTF-16 oder UTF-32 sein
        body = body.decode(encoding, "replace").encode("utf-8", "replace")
    return _IN_JSON.search(body) is not None


def _is_json(scope: Scope) -> bool:
    """Liest FastAPI den Körper als JSON? Gleiche Auswertung wie dort."""
    for name, value in scope.get("headers") or []:
        if name == b"content-type":
            message = EmailMessageHeaders()
            message["content-type"] = value.decode("latin-1")
            subtype = message.get_content_subtype()
            return message.get_content_maintype() == "application" and (
                subtype == "json" or subtype.endswith("+json")
            )
    return False


class HiddenCharsMiddleware:
    """Weist JSON-Anfragen mit Steuerzeichen der Schreibrichtung mit 422 ab."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or scope["method"] in ("GET", "HEAD", "OPTIONS")
            or not _is_json(scope)
        ):
            await self.app(scope, receive, send)
            return
        # Die Größe begrenzt schon die Schicht darüber (bodylimit.py)
        held: list[Message] = []
        parts: list[bytes] = []
        more, failed = True, None
        while more:
            try:
                message = await receive()
            except HTTPException as exc:
                # Zu groß (bodylimit.py): Beim Lesen in der Anwendung melden, sonst wäre es ein 500
                failed = exc
                break
            held.append(message)
            if message["type"] != "http.request":
                break
            parts.append(message.get("body") or b"")
            more = message.get("more_body", False)
        if failed is None and _has_direction(b"".join(parts)):
            await JSONResponse({"detail": MESSAGE}, status_code=422)(scope, receive, send)
            return

        async def replay() -> Message:
            if held:
                return held.pop(0)
            if failed is not None:
                raise failed
            return await receive()

        await self.app(scope, replay, send)
