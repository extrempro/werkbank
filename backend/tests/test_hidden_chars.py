"""Steuerzeichen der Schreibrichtung kommen in keinen Text der Werkbank."""

import json

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from pydantic import BaseModel

from werkbank.core.bodylimit import BodyLimitMiddleware
from werkbank.core.hidden_chars import HiddenCharsMiddleware, strip_direction
from werkbank.modules.doku.content import clean_content
from werkbank.modules.inventory.monitors import parse_monitor_field
from werkbank.modules.tickets.mailparse import clean_subject

HIDDEN = [chr(code) for code in (0x61C, 0x200E, 0x200F, *range(0x202A, 0x202F))]
HIDDEN += [chr(code) for code in range(0x2066, 0x206A)]
JSON = {"Content-Type": "application/json"}


class Text(BaseModel):
    text: str


@pytest.fixture
def client() -> TestClient:
    app = FastAPI()
    app.add_middleware(HiddenCharsMiddleware)

    @app.post("/text")
    def text(body: Text) -> Text:
        return body

    @app.post("/datei")
    async def upload(request: Request) -> int:
        return len(await request.body())

    return TestClient(app)


@pytest.mark.parametrize("char", HIDDEN)
def test_hidden_characters_are_refused(client: TestClient, char: str) -> None:
    body = {"text": f"Betrag {char}100"}
    raw = json.dumps(body, ensure_ascii=False)
    escaped = json.dumps(body)
    for data in (raw.encode(), escaped.encode(), escaped.upper().replace("\\U", "\\u").encode()):
        answer = client.post("/text", content=data, headers=JSON)
        assert answer.status_code == 422 and "Schreibrichtung" in answer.json()["detail"]
    for encoding in ("utf-16", "utf-16-le", "utf-32"):
        assert client.post("/text", content=raw.encode(encoding), headers=JSON).status_code == 422
    other = {"Content-Type": "application/problem+json; charset=utf-8"}
    assert client.post("/text", content=raw.encode(), headers=other).status_code == 422
    # Auch als Schlüssel
    assert client.post("/text", json={char: "x", "text": "a"}).status_code == 422


def test_other_texts_pass_unchanged(client: TestClient) -> None:
    # Umlaute, Emoji mit Verbinder, Hebräisch, weiches Trennzeichen, der Text „\\u202e“ selbst
    for text in ("Größe 👩\u200d💻", "שלום", "Trenn\u00adung", r"\u202e", r"C:\u200e", "a\nb", ""):
        for data in (json.dumps({"text": text}), json.dumps({"text": text}, ensure_ascii=False)):
            answer = client.post("/text", content=data.encode(), headers=JSON)
            assert answer.status_code == 200 and answer.json()["text"] == text
    assert client.post("/text", content=b"{", headers=JSON).status_code == 422
    # Dateien prüft die Schicht nicht
    assert client.post("/datei", content="\u202e".encode()).json() == 3


def test_too_large_stays_413() -> None:
    app = FastAPI()
    app.add_middleware(HiddenCharsMiddleware)
    app.add_middleware(BodyLimitMiddleware, max_bytes=1000)

    @app.post("/text")
    def text(body: Text) -> Text:
        return body

    client = TestClient(app)
    big = json.dumps({"text": "a" * 2000}).encode()
    assert client.post("/text", content=big, headers=JSON).status_code == 413
    assert (
        client.post("/text", content=iter([big[:600], big[600:]]), headers=JSON).status_code == 413
    )
    assert client.post("/text", content=big[:10], headers=JSON).status_code == 422


def test_foreign_texts_are_cleaned() -> None:
    assert strip_direction("Rechnung\u202efdp.exe") == "Rechnungfdp.exe"
    assert clean_subject("AW: \u200eDrucker\u202e") == "Drucker"
    page = {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text"}]}]}
    page["content"][0]["content"][0]["text"] = "a\u202eb"  # type: ignore[index]
    assert clean_content(page)[1].strip() == "ab"
    assert parse_monitor_field("Dell | U2724\u202eD | SN1\u200e") == parse_monitor_field(
        "Dell | U2724D | SN1"
    )
