"""Jede Route der API als Fremder aufrufen: ohne Anmeldung nichts (OWASP Top 10, Zugriff).

Neue Routen sind automatisch dabei. Absichtlich öffentliche Routen stehen mit Grund in PUBLIC.
"""

import re
from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.routing import APIRoute, APIWebSocketRoute
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from werkbank.config import Settings
from werkbank.main import create_app

ORIGIN = "https://testserver"

# Absichtlich ohne Anmeldung erreichbar: (Methode, Pfad) → erlaubte Antworten, mit Grund
PUBLIC: dict[tuple[str, str], set[int]] = {
    # Anmeldung selbst (ohne eingerichtetes Entra im Test ein Fehler, nie Daten)
    ("GET", "/auth/login"): {302, 303, 500},
    ("GET", "/auth/callback"): {302, 303, 400, 403, 500},
    ("POST", "/auth/logout"): {303},
    # Farben und Logo für die Anmeldeseite, keine Daten
    ("GET", "/api/branding"): {200},
    ("GET", "/api/branding/assets/{kind}"): {200, 404, 422},
    # Bestätigung einer Ausgabe per Link mit geheimem Token (unbekanntes Token: 404)
    ("GET", "/api/public/ausgabe/{token}"): {404},
    ("POST", "/api/public/ausgabe/{token}"): {404, 422},
}


def _plain_routes(app: FastAPI) -> Iterator[object]:
    """Alle Routen, auch aus eingebundenen Routern (FastAPI fasst diese zusammen)."""
    for route in app.routes:
        included = getattr(route, "original_router", None)
        if included is not None:
            yield from included.routes
        else:
            yield route


def websocket_routes(app: FastAPI) -> list[str]:
    return sorted(
        route.path for route in _plain_routes(app) if isinstance(route, APIWebSocketRoute)
    )


def api_routes(app: FastAPI) -> Iterator[tuple[str, str]]:
    """Alle HTTP-Routen mit Methode, auch aus eingebundenen Routern."""
    for route in app.routes:
        candidates = getattr(route, "effective_candidates", None)
        if candidates is not None:
            for ctx in candidates():
                if not ctx.path:
                    continue  # WebSocket: eigener Test unten
                for method in sorted(set(ctx.methods or ()) - {"HEAD"}):
                    yield method, ctx.path
        elif isinstance(route, APIRoute):
            for method in sorted(set(route.methods or ()) - {"HEAD"}):
                yield method, route.path


def _app() -> FastAPI:
    settings = Settings(
        public_url=ORIGIN,
        environment="test",
        rate_limit_api_per_minute=0,
        rate_limit_login_per_minute=0,
        rate_limit_export_per_minute=0,
        rate_limit_tools_net_per_minute=0,
        metrics_token="m" * 40,
    )
    return create_app(settings)


ROUTES = sorted(
    (method, path)
    for method, path in api_routes(_app())
    if path.startswith(("/api/", "/auth/", "/metrics"))
)
WEBSOCKETS = websocket_routes(_app())


def test_routes_are_found() -> None:
    assert len(ROUTES) > 300
    assert ("GET", "/metrics") in ROUTES
    # Der WebSocket der Live-Bearbeitung darf nicht unbemerkt aus der Prüfung fallen
    assert WEBSOCKETS == ["/api/doku/live/{page_id}"]


def test_public_list_is_current() -> None:
    """Jede Ausnahme gibt es noch als Route (sonst veraltet die Liste unbemerkt)."""
    assert set(PUBLIC) <= set(ROUTES)


@pytest.mark.db
def test_every_route_refuses_strangers(migrated_db: None) -> None:
    client = TestClient(
        _app(), base_url=ORIGIN, follow_redirects=False, raise_server_exceptions=False
    )
    unexpected = {}
    for method, path in ROUTES:
        url = re.sub(r"\{[^}]+\}", "1", path)
        status = client.request(method, url, headers={"Origin": ORIGIN}).status_code
        allowed = PUBLIC.get((method, path), {401})
        if status not in allowed:
            unexpected[(method, path)] = status
    assert unexpected == {}


@pytest.mark.db
@pytest.mark.parametrize("path", WEBSOCKETS)
@pytest.mark.parametrize("origin", [ORIGIN, "https://fremd.example.com"])
def test_every_websocket_refuses_strangers(migrated_db: None, path: str, origin: str) -> None:
    client = TestClient(_app(), base_url=ORIGIN)
    url = re.sub(r"\{[^}]+\}", "00000000-0000-4000-8000-000000000001", path)
    with (
        client.websocket_connect(url, headers={"Origin": origin}) as ws,
        pytest.raises(WebSocketDisconnect) as closed,
    ):
        ws.receive_bytes()
    assert closed.value.code == 4403
