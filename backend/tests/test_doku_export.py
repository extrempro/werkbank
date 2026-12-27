"""Dokumentation: Export als PDF und Word, Teil einer Mail, Rechte und Angriffe."""

# ruff: noqa: F811 (Fixtures aus test_doku)

import base64
import io
import json
import subprocess
import uuid
import zipfile
from typing import Any, cast
from xml.dom.minidom import parseString

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_doku import (
    BASE,
    client_for,
    db,  # noqa: F401 (Fixture)
    member,
    new_page,
    space,  # noqa: F401 (Fixture)
)
from tests.test_doku_bilder import image_doc, png, put, upload
from werkbank.core.mail_layout import MailBrand
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.doku import export_api
from werkbank.modules.doku.content import clean_content
from werkbank.modules.doku.export import document, pdf
from werkbank.modules.doku.export.document import Options, Picture, Source, build, table_block
from werkbank.modules.doku.export.docx import to_docx
from werkbank.modules.doku.export.mail import to_mail
from werkbank.modules.doku.export.pdf import to_pdf, to_preview
from werkbank.modules.doku.refs import LiveOut

EDITOR, READER, STRANGER = "Max Muster", "Lea Leser", "Udo Unbekannt"
BRAND = MailBrand("Beispiel & Co", "#1f57c3", png(80, 40))


def text(value: str, *marks: dict[str, Any]) -> dict[str, Any]:
    return {"type": "text", "text": value, **({"marks": list(marks)} if marks else {})}


def para(*nodes: Any) -> dict[str, Any]:
    return {
        "type": "paragraph",
        "content": [text(n) if isinstance(n, str) else n for n in nodes],
    }


def cell(kind: str, value: str, **attrs: Any) -> dict[str, Any]:
    return {"type": kind, "attrs": attrs, "content": [para(value)]}


def link(href: str) -> dict[str, Any]:
    return {"type": "link", "attrs": {"href": href}}


def everything(image_id: str) -> dict[str, Any]:
    """Alle Bausteine auf einer Seite, dazu Zeichen, die in PDF, Word oder HTML etwas bedeuten."""

    def item(*blocks: dict[str, Any]) -> dict[str, Any]:
        return {"type": "listItem", "content": list(blocks)}

    vault = [{"url": "https://vault.example.com/#/vault?itemId=1", "name": "Router", "hint": ""}]
    content = [
        para(
            "Hallo {Vorname}, frag {Führungskraft}. {Anderes} bleibt. ",
            text("fett", {"type": "bold"}),
            text('#read("/etc/passwd")', {"type": "code"}),
            text("außen", link("https://example.com/?a=1&b=2")),
            text("innen", link("/tickets/1")),
        ),
        para("<script>alert(1)</script> #let x = 1 $x$ @marke *stern* ]]> \" & ' \\ {"),
        {"type": "toc", "attrs": {"levels": 3, "numbered": False}},
        {"type": "heading", "attrs": {"level": 1}, "content": [text("Verbinden")]},
        {
            "type": "orderedList",
            "attrs": {"start": 3},
            "content": [
                item(para("Eins"), {"type": "bulletList", "content": [item(para("innen"))]}),
                item(para("Zwei")),
            ],
        },
        {
            "type": "taskList",
            "content": [
                {"type": "taskItem", "attrs": {"checked": True}, "content": [para("fertig")]}
            ],
        },
        {"type": "callout", "attrs": {"kind": "warnung"}, "content": [para("Achtung")]},
        {"type": "blockquote", "content": [para("Zitat")]},
        {"type": "horizontalRule"},
        image_doc(image_id, percent=50)["content"][0],
        {
            "type": "table",
            "content": [
                {
                    "type": "tableRow",
                    "content": [cell("tableHeader", "Nr."), cell("tableHeader", "Was hilft")],
                },
                {"type": "tableRow", "content": [cell("tableCell", "über alles", colspan=2)]},
            ],
        },
        {"type": "codeBlock", "attrs": {"language": "bash"}, "content": [text("ls\n  -la")]},
        {
            "type": "codeBlock",
            "attrs": {"language": "mermaid"},
            "content": [text("graph TD\n  A-->B")],
        },
        {"type": "bitwarden", "attrs": {"items": json.dumps(vault)}},
        {"type": "liveBlock", "attrs": {"kind": "tickets"}},
        para({"type": "werkbankRef", "attrs": {"kind": "ticket", "id": "1"}}),
    ]
    cleaned, _ = clean_content({"type": "doc", "content": content})
    return cleaned


def built(
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
    options: Options | None = None,
    count: int = 1,
    image: bytes | None = None,
) -> document.ExportDocument:
    page_id, image_id = uuid.uuid4(), uuid.uuid4()
    pictures = {f"{page_id}/{image_id}": Picture("image/png", image or png(), 40, 30)}
    monkeypatch.setattr(document, "_load_pictures", lambda _db, _sources: dict(pictures))
    source = Source(page_id, "VPN <einrichten>", everything(str(image_id)), now_utc())
    return build(db, "VPN <einrichten>", [source] * count, options or Options())


def word_parts(data: bytes) -> dict[str, str]:
    archive = zipfile.ZipFile(io.BytesIO(data))
    assert archive.testzip() is None
    parts = {
        name: archive.read(name).decode()
        for name in archive.namelist()
        if name.endswith((".xml", ".rels"))
    }
    for xml in parts.values():
        parseString(xml)  # noqa: S318 (eigene Datei)
    return parts


# --- Aufbereiten --------------------------------------------------------------------------


def test_build_fills_placeholders_and_lists_what_stays_out(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    result = built(db, monkeypatch, Options(fill={"Vorname": "Ina"}))
    runs = result.pages[0]["blocks"][0]["runs"]
    assert runs[:5] == [
        {"x": "Hallo "},
        {"x": "Ina"},
        {"x": ", frag "},
        {"line": "Führungskraft"},
        {"x": ". {Anderes} bleibt. "},
    ]
    assert result.placeholders == ["Vorname", "Führungskraft"]
    assert result.has_live
    assert result.diagrams == ["graph TD\n  A-->B"]
    out = " | ".join(result.left_out)
    for expected in ("Router", "Live-Baustein „Tickets“", "Link „innen“", "Diagramm"):
        assert expected in out
    # Weder die Adresse des Tresors noch Links in die Werkbank stehen in der Datei
    whole = json.dumps(result.pages)
    assert "vault.example.com" not in whole
    assert "/tickets/1" not in whole
    assert "https://example.com/?a=1&b=2" in whole


def test_table_grid_survives_broken_spans() -> None:
    def entry(**attrs: Any) -> dict[str, Any]:
        return {"head": False, "colspan": 1, "rowspan": 1, "blocks": [], **attrs}

    grid = table_block([[entry(rowspan=9), entry()], [entry(colspan=5)], []])
    assert grid["rows"] == 3
    taken = [
        (c["y"] + dy, c["x"] + dx)
        for c in grid["cells"]
        for dy in range(c["rowspan"])
        for dx in range(c["colspan"])
    ]
    assert len(taken) == len(set(taken))
    assert all(y < grid["rows"] and x < grid["columns"] for y, x in taken)


def source_of(*content: dict[str, Any], title: str = "Seite") -> Source:
    cleaned, _ = clean_content({"type": "doc", "content": list(content)})
    return Source(uuid.uuid4(), title, cleaned, now_utc())


def row(*cells: dict[str, Any]) -> dict[str, Any]:
    return {"type": "tableRow", "content": list(cells)}


def heading(value: str) -> dict[str, Any]:
    return {"type": "heading", "attrs": {"level": 1}, "content": [text(value)]}


TOC = {"type": "toc", "attrs": {"levels": 3, "numbered": False}}


@pytest.mark.parametrize(
    "content",
    [
        # Wenige verbundene Zellen, riesiges Raster
        [
            {
                "type": "table",
                "content": [
                    row(*[cell("tableCell", "x", colspan=50, rowspan=500)] * 40),
                    *[row(cell("tableCell", "x"))] * 499,
                ],
            }
        ],
        # Eine breite Zeile und viele schmale
        [{"type": "table", "content": [row(*[cell("tableCell", "x")] * 101), row()]}],
        [{"type": "codeBlock", "content": [text("\n" * 60_000)]}],
        [para("{}" * 31_000)],
    ],
)
def test_small_pages_cannot_blow_up(db: Session, content: list[dict[str, Any]]) -> None:
    with pytest.raises(document.ExportTooLargeError, match="Seite"):
        build(db, "T", [source_of(*content)], Options())


def test_many_parts_over_all_pages(db: Session) -> None:
    page = source_of(*[para("x")] * 1000)
    assert build(db, "T", [page] * 20, Options()).pages
    with pytest.raises(document.ExportTooLargeError):
        build(db, "T", [page] * 31, Options())


def test_one_table_of_contents_and_limited_nesting(db: Session) -> None:
    deep: dict[str, Any] = para("ganz innen")
    for _ in range(35):
        deep = {"type": "blockquote", "content": [deep]}
    result = build(db, "T", [source_of(TOC, TOC, heading("A"), deep)], Options())
    assert [b["t"] for b in result.pages[0]["blocks"]] == ["toc", "h", "quote"]
    assert "ganz innen" in json.dumps(result.pages)
    assert to_pdf(result, BRAND).startswith(b"%PDF-")


def test_heading_in_repeated_table_head(db: Session) -> None:
    head = {"type": "tableHeader", "attrs": {}, "content": [heading("Kopf")]}
    table = {"type": "table", "content": [row(head), *[row(cell("tableCell", "x"))] * 120]}
    result = build(db, "T", [source_of(TOC, table)], Options())
    assert to_pdf(result, BRAND).startswith(b"%PDF-")
    word_parts(to_docx(result, BRAND))


def test_live_blocks_are_asked_once_and_limited(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked: list[Any] = []

    def live(_rights: Any, attrs: Any, _lookup: Any) -> LiveOut:
        asked.append(attrs)
        return LiveOut("tickets", True)

    monkeypatch.setattr(document, "live_data", live)
    page = source_of(*[{"type": "liveBlock", "attrs": {"kind": "tickets"}}] * 60)
    rights, lookup = cast(Any, object()), cast(Any, object())
    monkeypatch.setattr(document, "resolve", lambda _rights, _refs: [])
    result = build(db, "T", [page], Options(live=True), rights, lookup)
    assert len(asked) == 1
    assert len(result.pages[0]["blocks"]) == document.LIVE_MAX
    assert result.left_out == ["Live-Baustein „Tickets“"]


# --- Dateien ------------------------------------------------------------------------------


def test_png_loses_profiles_and_texts() -> None:
    clean = png()
    extra = b"\x00\x00\x00\x04iCCPabcd\x00\x00\x00\x00"
    assert pdf.plain_png(clean[:33] + extra + clean[33:]) == clean
    assert pdf.plain_png(clean) == clean
    # Abgeschnitten oder mit falscher Länge: kein Fehler, keine Endlosschleife
    pdf.plain_png(clean[:50])
    pdf.plain_png(clean[:8] + b"\xff" * 40)


def test_preview_of_long_documents_draws_only_the_beginning(db: Session) -> None:
    pages = [source_of(TOC, *[para("x"), heading("H")] * 300, title=f"S{n}") for n in range(5)]
    sheets, total = to_preview(build(db, "T", pages, Options()), BRAND)
    assert len(sheets) == pdf.PREVIEW_PAGES
    assert total is None


def test_abort_for_memory_is_explained(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    done = subprocess.CompletedProcess([], -6, b"", b"memory allocation failed")
    monkeypatch.setattr(subprocess, "run", lambda *_a, **_k: done)
    with pytest.raises(document.ExportTooLargeError, match="weniger Seiten"):
        to_pdf(built(db, monkeypatch), BRAND)


def test_pdf_and_preview(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    result = built(db, monkeypatch, count=3)
    data = to_pdf(result, BRAND)
    assert data.startswith(b"%PDF-")
    # Auszeichnung für Screenreader
    assert b"/StructTreeRoot" in data or b"/ObjStm" in data
    sheets, total = to_preview(result, BRAND)
    assert total == len(sheets) >= 4
    assert all(sheet.startswith(b"\x89PNG") for sheet in sheets)
    with pytest.raises(document.ExportTooLargeError):
        to_pdf(result, BRAND, max_bytes=1000)


def test_pdf_with_damaged_picture(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    result = built(db, monkeypatch, image=png()[:60])
    assert to_pdf(result, BRAND).startswith(b"%PDF-")


def test_pdf_refuses_too_many_pixels(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    result = built(db, monkeypatch)
    result.pictures = {str(n): Picture("image/png", b"", 4000, 4000) for n in range(6)}
    with pytest.raises(document.ExportTooLargeError, match="Word"):
        to_pdf(result, BRAND)


def test_pdf_process_gets_no_secrets_and_has_a_time_limit(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    result = built(db, monkeypatch)
    seen: dict[str, Any] = {}

    def run(*args: Any, **kwargs: Any) -> None:
        seen.update(kwargs)
        raise subprocess.TimeoutExpired("x", 1)

    monkeypatch.setattr(subprocess, "run", run)
    with pytest.raises(document.ExportTooLargeError):
        to_pdf(result, BRAND)
    assert seen["env"] == {}
    assert seen["timeout"] == pdf.TIMEOUT_SECONDS


def test_word_is_valid_and_encodes_text(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    diagram = Picture("image/png", png(200, 100), 200, 100)
    options = Options(diagrams={"graph TD\n  A-->B": diagram})
    parts = word_parts(to_docx(built(db, monkeypatch, options, count=2), BRAND))
    body = parts["word/document.xml"]
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in body
    assert "VPN &lt;einrichten&gt;" in body
    assert 'descr="Startfenster"' in body
    assert 'w:val="Heading2"' in body
    assert '<w:gridSpan w:val="2"/>' in body
    relations = parts["word/_rels/document.xml.rels"]
    assert 'Target="https://example.com/?a=1&amp;b=2" TargetMode="External"' in relations
    assert relations.count("media/") == 2
    assert "Beispiel &amp; Co" in parts["word/header1.xml"]


def test_mail_encodes_text_and_embeds_pictures(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    part = to_mail(built(db, monkeypatch), prefix="vpn")
    assert "<script" not in part.html
    assert "&lt;script&gt;" in part.html
    assert list(part.pictures) == ["vpn1@doku"]
    assert 'src="cid:vpn1@doku"' in part.html
    assert 'href="https://example.com/?a=1&amp;b=2"' in part.html
    assert "3. Eins" in part.text
    assert "[Bild: Startfenster]" in part.text


# --- Schnittstelle ------------------------------------------------------------------------


def export(client: TestClient, page: str, what: str = "vorschau", **body: Any) -> Any:
    if what == "datei":
        body.setdefault("format", "docx")
    return client.post(f"{BASE}/pages/{page}/export/{what}", json=body)


def test_download_needs_read_and_is_logged(db: Session, space: int) -> None:
    editor, reader, stranger = client_for(EDITOR), client_for(READER), client_for(STRANGER)
    page = new_page(editor, space, 'VPN: "neu" / alt')
    image = upload(editor, page["id"], png()).json()["id"]
    put(editor, page, image_doc(image))

    done = export(reader, page["id"], "datei", format="pdf")
    assert done.status_code == 200, done.text
    assert done.content.startswith(b"%PDF-")
    assert done.headers["content-type"] == "application/pdf"
    assert done.headers["cache-control"] == "no-store"
    assert done.headers["content-disposition"].endswith("''VPN%20neu%20alt.pdf")
    entry = db.scalars(
        select(AuditLog).where(AuditLog.action == "exportiert").order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None
    assert entry.object_id == page["id"]
    assert entry.details == {
        "format": "pdf",
        "umfang": "seite",
        "seiten": 1,
        "seiten_ids": [],
        "live_bausteine": False,
    }

    for what in ("vorschau", "datei"):
        assert export(stranger, page["id"], what).status_code == 404
        assert export(reader, str(uuid.uuid4()), what).status_code == 404


def test_only_visible_pages_in_tree_order(db: Session, space: int) -> None:
    editor, reader = client_for(EDITOR), client_for(READER)
    top = new_page(editor, space, "Oben")
    new_page(editor, space, "Erste", top["id"])
    hidden = new_page(editor, space, "Geheim", top["id"])
    new_page(editor, space, "Unter Geheim", hidden["id"])
    new_page(editor, space, "Letzte", top["id"])
    new_page(editor, space, "Andere")
    # „Geheim“ hat eigene Rechte ohne Lea, auch die Seite darunter
    rights = {"own_rights": True, "entries": [member(EDITOR, "edit"), member(READER, "none")]}
    response = editor.put(f"{BASE}/pages/{hidden['id']}/rights", json=rights)
    assert response.status_code == 200, response.text

    def titles(client: TestClient, scope: str) -> list[str]:
        data = export(client, top["id"], "datei", scope=scope)
        assert data.status_code == 200, data.text
        body = parseString(word_parts(data.content)["word/document.xml"])  # noqa: S318
        found = []
        for paragraph in body.getElementsByTagName("w:p"):
            style = paragraph.getElementsByTagName("w:pStyle")
            if style and style[0].getAttribute("w:val") == "Heading1":
                found.append(paragraph.getElementsByTagName("w:t")[0].firstChild)
        return [str(node.nodeValue) for node in found if node]

    assert titles(editor, "unterseiten") == ["Oben", "Erste", "Geheim", "Unter Geheim", "Letzte"]
    assert titles(reader, "unterseiten") == ["Oben", "Erste", "Letzte"]
    assert titles(reader, "bereich") == ["Oben", "Erste", "Letzte", "Andere"]
    assert titles(reader, "seite") == ["Oben"]


def test_foreign_picture_stays_out(db: Session, space: int) -> None:
    editor = client_for(EDITOR)
    source, target = new_page(editor, space, "Quelle"), new_page(editor, space, "Ziel")
    image = upload(editor, source["id"], png()).json()["id"]
    put(editor, target, image_doc(image))
    data = export(editor, target["id"]).json()
    assert data["left_out"] == ["Bild „Startfenster“, es fehlt auf der Seite"]


def test_preview_live_blocks_and_diagrams(db: Session, space: int) -> None:
    editor = client_for(EDITOR)
    page = new_page(editor, space, "Alles")
    image = upload(editor, page["id"], png()).json()["id"]
    put(editor, page, everything(image))
    data = export(editor, page["id"]).json()
    assert data["pages"] == 1
    assert data["total"] == len(data["sheets"])
    assert base64.b64decode(data["sheets"][0]).startswith(b"\x89PNG")
    assert data["placeholders"] == ["Vorname", "Führungskraft"]
    assert data["has_live"]
    assert data["diagrams"] == ["graph TD\n  A-->B"]

    # Ohne das Recht auf Tickets bleibt der Baustein auch auf Wunsch draußen
    drawn = [{"code": data["diagrams"][0], "png": base64.b64encode(png(200, 100)).decode()}]
    again = export(editor, page["id"], live=True, diagrams=drawn).json()
    assert again["diagrams"] == []
    assert "Live-Baustein „Tickets“" in again["left_out"]


@pytest.mark.parametrize(
    "body",
    [
        {"scope": "alles"},
        {"values": {"Passwort": "x"}},
        {"values": {"Vorname": "x" * 101}},
        {"values": {"Vorname": "a\nb"}},
        {"values": {"Vorname": "\u0000"}},
        {"diagrams": [{"code": "x", "png": "kein base64!"}]},
        {"diagrams": [{"code": "x", "png": base64.b64encode(b"<svg/>").decode()}]},
        {"diagrams": [{"code": "x", "png": ""}] * 41},
    ],
)
def test_rejects_bad_input(db: Session, space: int, body: dict[str, Any]) -> None:
    editor = client_for(EDITOR)
    page = new_page(editor, space, "Seite")
    assert export(editor, page["id"], **body).status_code == 422


def test_one_person_cannot_fill_the_queue(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    editor = client_for(EDITOR)
    page = new_page(editor, space, "Seite")
    monkeypatch.setattr(export_api, "PER_PERSON", 0)
    assert export(editor, page["id"]).status_code == 429
    monkeypatch.undo()
    assert export(editor, page["id"]).status_code == 200
    assert not export_api._running


def test_file_name() -> None:
    assert export_api.file_name("a/b\\c:\u202e?", "pdf") == "a b c.pdf"
    assert export_api.file_name("...", "docx") == "Dokumentation.docx"
