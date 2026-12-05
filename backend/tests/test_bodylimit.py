"""Höchstgröße des Anfragekörpers (core/bodylimit.py)."""

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from pydantic import BaseModel

import werkbank
from tests.test_auth import ORIGIN, make_app, make_settings
from werkbank.core.bodylimit import BodyLimitMiddleware, allow_body

LIMIT = 1024


class Body(BaseModel):
    text: str


def small_app() -> TestClient:
    app = FastAPI()
    app.add_middleware(BodyLimitMiddleware, max_bytes=LIMIT)

    @app.post("/json")
    def read_json(body: Body) -> dict[str, int]:
        return {"length": len(body.text)}

    @app.put("/datei")
    async def read_file(request: Request) -> dict[str, int]:
        allow_body(request, 4 * LIMIT)
        size = 0
        async for chunk in request.stream():
            size += len(chunk)
        return {"length": size}

    @app.put("/vergessen")
    async def read_without_allowance(request: Request) -> dict[str, int]:
        return {"length": len(await request.body())}

    return TestClient(app)


def chunks(size: int) -> Iterator[bytes]:
    for _ in range(size // 256):
        yield b"x" * 256


def test_json_body_within_limit_passes() -> None:
    assert small_app().post("/json", json={"text": "hallo"}).json() == {"length": 5}


def test_json_body_over_limit_is_rejected() -> None:
    response = small_app().post("/json", json={"text": "x" * 2 * LIMIT})
    assert response.status_code == 413
    assert response.json() == {"detail": "Die Anfrage ist zu groß."}


def test_limit_holds_without_honest_length() -> None:
    # ohne Content-Length (chunked): gezählt wird, was wirklich ankommt
    response = small_app().post(
        "/json", content=chunks(4 * LIMIT), headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 413


def test_file_endpoint_raises_its_own_limit() -> None:
    client = small_app()
    assert client.put("/datei", content=b"x" * 3 * LIMIT).json() == {"length": 3 * LIMIT}
    assert client.put("/datei", content=b"x" * 5 * LIMIT).status_code == 413
    assert client.put("/datei", content=chunks(8 * LIMIT)).status_code == 413
    # wer seine Grenze nicht anmeldet, bleibt bei der allgemeinen
    assert client.put("/vergessen", content=b"x" * 2 * LIMIT).status_code == 413


@pytest.mark.db
def test_anonymous_large_body_is_not_read(migrated_db: None) -> None:
    """Auch ohne Anmeldung: 413 statt den Körper ganz in den Speicher zu lesen."""
    client = TestClient(make_app(make_settings(request_body_max_mb=1)))
    body = b'{"x": "' + b"A" * (2 * 1024 * 1024) + b'"}'
    headers = {"Origin": ORIGIN, "Content-Type": "application/json"}
    assert client.post("/api/tickets/bulk/apply", content=body, headers=headers).status_code == 413
    public = "/api/public/ausgabe/" + "x" * 43
    assert client.post(public, content=body, headers=headers).status_code == 413
    # kleine Anfragen wie bisher: erst die Anmeldung
    small = client.post("/api/tickets/bulk/apply", json={}, headers={"Origin": ORIGIN})
    assert small.status_code == 401


@pytest.mark.parametrize(
    "path",
    sorted(
        str(path.relative_to(Path(werkbank.__file__).parent))
        for path in Path(werkbank.__file__).parent.rglob("*.py")
        if "request.stream()" in path.read_text(encoding="utf-8")
    ),
)
def test_every_streaming_endpoint_announces_its_limit(path: str) -> None:
    """Datei-Endpunkte lesen selbst und müssen ihre Grenze mit allow_body anmelden."""
    source = (Path(werkbank.__file__).parent / path).read_text(encoding="utf-8")
    assert "allow_body(request, " in source, path
