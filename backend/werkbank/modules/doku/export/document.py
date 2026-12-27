"""Seiten der Dokumentation zum Weitergeben aufbereiten (spec.md 8f, „Export“).

Aus dem Inhalt des Editors wird eine schlichte Zwischenform aus Blöcken, die PDF (`pdf.py`), Word
(`docx.py`) und Mail (`mail.py`) gemeinsam nutzen. Was in eine Datei nicht gehört, fällt hier weg
und steht in der Liste `left_out`: Bitwarden-Einträge immer, Live-Bausteine ohne ausdrücklichen
Wunsch, Links in die Werkbank (der Text bleibt).
"""

import json
import re
import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.security_events import BERLIN
from werkbank.core.sessions import now_utc
from werkbank.modules.doku.content import vault_items
from werkbank.modules.doku.export.live import live_block
from werkbank.modules.doku.models import DokuImage
from werkbank.modules.doku.refs import KIND_LABELS, Rights, live_data, resolve
from werkbank.modules.inventory.people import PersonLookup

Block = dict[str, Any]
Run = dict[str, Any]

# Platzhalter, die beim Export oder für eine Mail gefüllt werden; andere {…} bleiben Text
PLACEHOLDERS = ("Vorname", "Nachname", "Mailadresse", "Erster Tag", "Führungskraft")
_PLACEHOLDER = re.compile(r"\{(" + "|".join(PLACEHOLDERS) + r")\}")

# Grenzen je Datei
PAGES_MAX = 200
CHARS_MAX = 2_000_000
IMAGE_BYTES_MAX = 60 * 1024 * 1024
LEFT_OUT_MAX = 50
# Bausteine, Textstücke und Zeilenumbrüche zusammen. Der Text allein sagt wenig über den Aufwand:
# Ein leerer Absatz kostet im Speicher so viel wie ein voller. Eine normale Seite hat 50 bis 300.
PARTS_MAX = 60_000
# Felder aller Tabellen (Zeilen mal Spalten) und Spalten je Tabelle; verbundene Zellen können aus
# wenigen Angaben riesige Raster machen
FIELDS_MAX = 100_000
COLUMNS_MAX = 100
# Tiefer verschachtelt (Zitat im Zitat …) bleibt nur der Text; das PDF bricht sonst ab
NESTING_MAX = 12
LIVE_MAX = 50
# Breite des Texts auf A4 in Zentimetern
TEXT_WIDTH = 17.0

LIVE_LABELS = {
    "tickets": "Tickets",
    "geraete": "Geräte",
    "projekt": "IT-Projekt",
    "vertraege": "Kündigungstermine",
    "zustaendigkeiten": "Ansprechpartner",
    "dns": "DNS-Zone",
    "geraet": "Gerätekarte",
    "rack": "Rackansicht",
    "netz": "Netz",
    "softwarekarte": "Softwarekarte",
}


class ExportTooLargeError(Exception):
    """Zu viele Seiten, Bilder oder Text für eine Datei; der Text ist für die Person."""


class TableTooLargeError(Exception):
    """Das Raster einer Tabelle ist zu groß (table_block)."""


@dataclass(frozen=True)
class Source:
    """Eine Seite in dem Stand, der in die Datei soll (z. B. auch eine Version)."""

    page_id: uuid.UUID
    title: str
    content: dict[str, Any]
    changed: datetime


@dataclass(frozen=True)
class Picture:
    content_type: str
    data: bytes
    width: int
    height: int


@dataclass(frozen=True)
class Options:
    # Werte für Platzhalter; ohne Wert steht eine Linie zum Ausfüllen
    fill: dict[str, str] = field(default_factory=dict)
    # Live-Bausteine als Tabelle mitnehmen (nur mit `rights`)
    live: bool = False
    # Im Browser gezeichnete Diagramme: Mermaid-Code → Bild
    diagrams: dict[str, Picture] = field(default_factory=dict)


@dataclass
class ExportDocument:
    title: str
    # Je Seite: Titel, Stand (TT.MM.JJJJ) und Blöcke
    pages: list[dict[str, Any]] = field(default_factory=list)
    # Schlüssel aus den Blöcken `image` → Bild
    pictures: dict[str, Picture] = field(default_factory=dict)
    left_out: list[str] = field(default_factory=list)
    placeholders: list[str] = field(default_factory=list)
    has_live: bool = False
    # Mermaid-Code der Diagramme, zu denen noch kein Bild da ist
    diagrams: list[str] = field(default_factory=list)
    # Felder aller Tabellen, für FIELDS_MAX
    fields: int = 0


def _day(value: datetime) -> str:
    return value.astimezone(BERLIN).strftime("%d.%m.%Y")


def _parts(node: dict[str, Any]) -> int:
    """Wie viel ein Knoten zum Umfang beiträgt; Platzhalter teilen den Text in Stücke."""
    text = str(node.get("text", ""))
    return 1 + text.count("\n") + 2 * text.count("{")


def _nodes(node: dict[str, Any]) -> Iterable[dict[str, Any]]:
    stack = [node]
    while stack:
        current = stack.pop()
        yield current
        stack.extend(reversed(current.get("content") or []))


def _load_pictures(db: Session, sources: list[Source]) -> dict[str, Picture]:
    """Bilder der Seiten. Nur Bilder, die zur jeweiligen Seite gehören: Die Kennung im Inhalt
    allein genügt nicht (wie bei der Auslieferung, images_api.py)."""
    pictures: dict[str, Picture] = {}
    total = 0
    for source in sources:
        ids = {
            uuid.UUID(node["attrs"]["id"])
            for node in _nodes(source.content)
            if node.get("type") == "image"
        }
        if not ids:
            continue
        mine = (DokuImage.page_id == source.page_id, DokuImage.id.in_(ids))
        total += sum(db.scalars(select(DokuImage.size).where(*mine)))
        if total > IMAGE_BYTES_MAX:
            raise ExportTooLargeError(
                "Die Bilder sind zusammen zu groß für eine Datei. Nimm weniger Seiten."
            )
        for image_id, kind, data, width, height in db.execute(
            select(
                DokuImage.id,
                DokuImage.content_type,
                DokuImage.data,
                DokuImage.width,
                DokuImage.height,
            ).where(*mine)
        ):
            pictures[f"{source.page_id}/{image_id}"] = Picture(kind, data, width, height)
    return pictures


class _Builder:
    """Übersetzt den Inhalt einer Seite in Blöcke."""

    def __init__(
        self,
        out: ExportDocument,
        source: Source,
        index: int,
        options: Options,
        refs: dict[tuple[str, str], str],
        live: dict[int, Block],
    ) -> None:
        self.out = out
        self.source = source
        self.options = options
        self.refs = refs
        self.live = live
        self.anchor = f"s{index}"
        self.headings: list[dict[str, Any]] = []
        self.depth = 0
        self.in_table_head = False
        self.has_toc = False

    def leave_out(self, text: str) -> None:
        if text not in self.out.left_out and len(self.out.left_out) < LEFT_OUT_MAX:
            self.out.left_out.append(text)

    # --- Text ---

    def _filled(self, text: str, style: Run) -> list[Run]:
        """Platzhalter ersetzen; ohne Wert eine Linie zum Ausfüllen."""
        runs: list[Run] = []
        for index, part in enumerate(_PLACEHOLDER.split(text)):
            if index % 2 == 0:
                if part:
                    runs.append({**style, "x": part})
                continue
            if part not in self.out.placeholders:
                self.out.placeholders.append(part)
            value = self.options.fill.get(part, "").strip()
            runs.append({**style, "x": value} if value else {"line": part})
        return runs

    def _text(self, node: dict[str, Any]) -> list[Run]:
        style: Run = {}
        for mark in node.get("marks") or []:
            kind = mark["type"]
            if kind == "link":
                href = str(mark["attrs"]["href"])
                if href.startswith("/"):
                    self.leave_out(f"Link „{node['text'][:80]}“ in die Werkbank, der Text bleibt")
                else:
                    style["href"] = href
            else:
                style[kind] = True
        if style.get("code"):
            return [{**style, "x": node["text"]}]
        return self._filled(node["text"], style)

    def runs(self, node: dict[str, Any]) -> list[Run]:
        result: list[Run] = []
        for child in node.get("content") or []:
            kind = child["type"]
            attrs = child.get("attrs") or {}
            if kind == "text":
                result += self._text(child)
            elif kind == "hardBreak":
                result.append({"br": True})
            elif kind == "date":
                result.append({"x": date.fromisoformat(attrs["day"]).strftime("%d.%m.%Y")})
            elif kind == "werkbankRef":
                title = self.refs.get((attrs["kind"], attrs["id"]))
                label = title or KIND_LABELS.get(attrs["kind"], "Verweis")
                self.leave_out(f"Link „{label[:80]}“ in die Werkbank, der Text bleibt")
                result.append({"x": label})
        return result

    # --- Blöcke ---

    def blocks(self, nodes: list[dict[str, Any]] | None) -> list[Block]:
        result: list[Block] = []
        for node in nodes or []:
            block = self.block(node)
            if block is not None:
                result.append(block)
        return result

    def block(self, node: dict[str, Any]) -> Block | None:
        if self.depth >= NESTING_MAX and node["type"] not in ("paragraph", "heading"):
            text = " ".join(n["text"] for n in _nodes(node) if n["type"] == "text")
            return {"t": "p", "runs": self._filled(text, {})} if text else None
        self.depth += 1
        try:
            return self._block(node)
        finally:
            self.depth -= 1

    def _block(self, node: dict[str, Any]) -> Block | None:
        kind = node["type"]
        attrs = node.get("attrs") or {}
        content = node.get("content")
        if kind == "paragraph":
            return {"t": "p", "runs": self.runs(node)}
        if kind == "heading":
            return self._heading(node, int(attrs.get("level", 1)))
        if kind in ("bulletList", "orderedList", "taskList"):
            return {
                "t": "list",
                "kind": {"bulletList": "ul", "orderedList": "ol", "taskList": "task"}[kind],
                "start": int(attrs.get("start", 1)),
                "items": [
                    {
                        "done": bool((item.get("attrs") or {}).get("checked")),
                        "blocks": self.blocks(item.get("content")),
                    }
                    for item in content or []
                ],
            }
        if kind == "blockquote":
            return {"t": "quote", "blocks": self.blocks(content)}
        if kind == "callout":
            return {"t": "note", "kind": attrs.get("kind", "info"), "blocks": self.blocks(content)}
        if kind == "codeBlock":
            return self._code("".join(c.get("text", "") for c in content or []), attrs)
        if kind == "horizontalRule":
            return {"t": "hr"}
        if kind == "table":
            return self._table(content or [])
        if kind == "image":
            return self._image(attrs)
        if kind == "toc":
            # Eins je Seite genügt; viele würden die Datei nur aufblähen. Gefüllt, wenn alle
            # Überschriften der Seite bekannt sind (build)
            if self.has_toc:
                return None
            self.has_toc = True
            return {"t": "toc", "levels": attrs.get("levels", 3), "items": self.headings}
        if kind == "liveBlock":
            return self._live(node, attrs)
        if kind == "bitwarden":
            for item in vault_items(attrs.get("items", "[]")):
                self.leave_out(f"Bitwarden-Eintrag „{item['name']}“")
        return None

    def _heading(self, node: dict[str, Any], level: int) -> Block:
        runs = self.runs(node)
        if self.in_table_head:
            # Kopfzeilen wiederholen sich auf jedem Blatt, ein Sprungziel wäre mehrdeutig
            return {"t": "h", "level": level, "runs": runs, "id": ""}
        anchor = f"{self.anchor}-{len(self.headings) + 1}"
        text = "".join(run.get("x", " ") for run in runs).strip()
        self.headings.append({"level": level, "x": text, "id": anchor})
        return {"t": "h", "level": level, "runs": runs, "id": anchor}

    def _code(self, text: str, attrs: dict[str, Any]) -> Block | None:
        if attrs.get("language") != "mermaid":
            return {"t": "code", "x": text}
        picture = self.options.diagrams.get(text)
        if picture is None:
            if text not in self.out.diagrams:
                self.out.diagrams.append(text)
            self.leave_out("Diagramm, das sich nicht zeichnen ließ")
            return None
        # Dasselbe Diagramm auf mehreren Seiten steht nur einmal in der Datei
        key = f"diagramm/{list(self.options.diagrams).index(text)}"
        self.out.pictures[key] = picture
        # Mit doppelter Auflösung gezeichnet
        return _picture_block(key, picture, "Diagramm", "", 100, scale=2)

    def _image(self, attrs: dict[str, Any]) -> Block | None:
        key = f"{self.source.page_id}/{attrs['id']}"
        picture = self.out.pictures.get(key)
        alt, caption = attrs.get("alt", ""), attrs.get("caption", "")
        if picture is None:
            self.leave_out(f"Bild „{alt or 'ohne Beschreibung'}“, es fehlt auf der Seite")
            return None
        return _picture_block(key, picture, alt, caption, attrs.get("percent", 100))

    def _table(self, rows: list[dict[str, Any]]) -> Block:
        cells = [[self._cell(cell) for cell in row.get("content") or []] for row in rows]
        try:
            table = table_block(cells)
        except TableTooLargeError as error:
            raise self.too_large("hat eine sehr große Tabelle") from error
        self.out.fields += table["rows"] * table["columns"]
        if self.out.fields > FIELDS_MAX:
            raise ExportTooLargeError(
                "Die Tabellen sind zusammen zu groß für eine Datei. Nimm weniger Seiten."
            )
        return table

    def _cell(self, cell: dict[str, Any]) -> dict[str, Any]:
        attrs = cell.get("attrs") or {}
        head = cell["type"] == "tableHeader"
        before, self.in_table_head = self.in_table_head, self.in_table_head or head
        blocks = self.blocks(cell.get("content"))
        self.in_table_head = before
        return {
            "head": head,
            "colspan": int(attrs.get("colspan", 1)),
            "rowspan": int(attrs.get("rowspan", 1)),
            "colwidth": attrs.get("colwidth"),
            "blocks": blocks,
        }

    def too_large(self, reason: str) -> ExportTooLargeError:
        return ExportTooLargeError(
            f"Die Seite „{self.source.title[:80]}“ {reason}. So passt sie nicht in eine Datei."
        )

    def _live(self, node: dict[str, Any], attrs: dict[str, Any]) -> Block | None:
        self.out.has_live = True
        block = self.live.get(id(node))
        if block is None:
            label = LIVE_LABELS.get(attrs["kind"], "Live-Baustein")
            self.leave_out(f"Live-Baustein „{label}“")
        return block


def _picture_block(
    key: str, picture: Picture, alt: str, caption: str, percent: int, scale: float = 1
) -> Block:
    """Breite in Zentimetern: Anteil an der Textbreite wie auf der Seite, höchstens eine
    Seitenhöhe hoch. Diagramme (`scale`) nie größer als gezeichnet."""
    width = TEXT_WIDTH * percent / 100
    if scale != 1:
        width = min(width, picture.width / scale / 96 * 2.54)
    height = width * picture.height / picture.width
    if height > 20:
        width, height = width * 20 / height, 20.0
    return {
        "t": "image",
        "key": key,
        "alt": alt or caption or "Bild ohne Beschreibung",
        "caption": caption,
        "width": round(max(width, 0.1), 2),
        "height": round(max(height, 0.1), 2),
    }


def _plain(blocks: list[Block]) -> str:
    """Text der Blöcke, um Spaltenbreiten zu schätzen."""
    parts: list[str] = []
    for block in blocks:
        parts += [run.get("x", "") for run in block.get("runs") or []]
        for item in block.get("items") or []:
            if isinstance(item, dict) and "blocks" in item:
                parts.append(_plain(item["blocks"]))
    return " ".join(parts)


def table_block(rows: list[list[dict[str, Any]]]) -> Block:
    """Tabelle auf ein festes Raster legen: Zellen mit Spalte und Zeile, dazu Breiten je Spalte.

    Überlappende oder über den Rand ragende Zellen (von Hand gebaute Anfragen) werden gekürzt,
    damit weder PDF noch Word daran scheitern. Ein zu großes Raster: TableTooLargeError, bevor es
    im Speicher entsteht."""
    covered = sum(cell["colspan"] * min(cell["rowspan"], len(rows)) for row in rows for cell in row)
    if covered > FIELDS_MAX:
        raise TableTooLargeError
    taken: set[tuple[int, int]] = set()
    cells: list[dict[str, Any]] = []
    columns = 0
    for y, row in enumerate(rows):
        x = 0
        for cell in row:
            while (y, x) in taken:
                x += 1
            wide = 1
            while wide < cell["colspan"] and (y, x + wide) not in taken:
                wide += 1
            high = min(cell["rowspan"], len(rows) - y)
            taken |= {(y + dy, x + dx) for dy in range(high) for dx in range(wide)}
            cells.append({**cell, "x": x, "y": y, "colspan": wide, "rowspan": high})
            x += wide
            columns = max(columns, x)
    if columns > COLUMNS_MAX or columns * len(rows) > FIELDS_MAX:
        raise TableTooLargeError
    widths = [0.0] * columns
    for cell in cells:
        if cell["colspan"] != 1:
            continue
        fixed = cell.pop("colwidth", None)
        # Ohne gezogene Breite nach dem längsten Text, damit „Nr.“ schmal bleibt
        guess = float(min(max(len(_plain(cell["blocks"])), 6), 45) * 8)
        value = float(fixed[0]) if fixed and 0 < fixed[0] <= 5000 else guess
        widths[cell["x"]] = max(widths[cell["x"]], value)
    head = 0
    while head < len(rows) and all(
        c["head"] for c in cells if c["y"] <= head < c["y"] + c["rowspan"]
    ):
        head += 1
    for cell in cells:
        cell.pop("colwidth", None)
    return {
        "t": "table",
        "columns": columns,
        "rows": len(rows),
        "widths": [value or 80.0 for value in widths],
        # Kopfzeilen, die sich auf jeder Seite wiederholen; eine ganze Tabelle aus Köpfen nicht
        "head": head if head < len(rows) else 0,
        "cells": cells,
    }


def _live_blocks(
    nodes: list[dict[str, Any]], rights: Rights, lookup: PersonLookup
) -> dict[int, Block]:
    """Daten der ersten LIVE_MAX Live-Bausteine, gleiche nur einmal abgefragt; weitere bleiben
    draußen."""
    stand = _day(now_utc())
    known: dict[str, Block | None] = {}
    live: dict[int, Block] = {}
    for node in nodes[:LIVE_MAX]:
        key = json.dumps(node["attrs"], sort_keys=True)
        if key not in known:
            data = live_data(rights, node["attrs"], lookup)
            label = LIVE_LABELS.get(data.kind, "Live-Baustein")
            known[key] = live_block(data, label, stand, table_block) if data.allowed else None
        block = known[key]
        if block is not None:
            live[id(node)] = block
    return live


def build(
    db: Session,
    title: str,
    sources: list[Source],
    options: Options,
    rights: Rights | None = None,
    lookup: PersonLookup | None = None,
) -> ExportDocument:
    """Seiten für den Export aufbereiten.

    `sources` müssen schon auf Leserecht geprüft sein. Namen von Verweisen und Live-Bausteine
    kommen mit den Rechten aus `rights`; ohne (Mail an neue Personen) steht statt des Namens nur
    die Art da, und Live-Bausteine bleiben draußen."""
    if len(sources) > PAGES_MAX:
        raise ExportTooLargeError(f"In eine Datei passen höchstens {PAGES_MAX} Seiten.")
    nodes: list[dict[str, Any]] = []
    parts = 0
    for source in sources:
        for node in _nodes(source.content):
            nodes.append(node)
            parts += _parts(node)
        if parts > PARTS_MAX:
            raise ExportTooLargeError(
                f"Das ist zu viel für eine Datei (bis „{source.title[:80]}“). Nimm weniger Seiten."
            )
    if sum(len(node.get("text", "")) for node in nodes) > CHARS_MAX:
        raise ExportTooLargeError("Das ist zu viel Text für eine Datei. Nimm weniger Seiten.")
    refs: dict[tuple[str, str], str] = {}
    live: dict[int, Block] = {}
    if rights is not None:
        wanted = [
            (node["attrs"]["kind"], node["attrs"]["id"])
            for node in nodes
            if node["type"] == "werkbankRef"
        ]
        refs = {(hit.kind, hit.id): hit.title for hit in resolve(rights, wanted) if hit.title}
        if options.live and lookup is not None:
            blocks = [node for node in nodes if node["type"] == "liveBlock"]
            live = _live_blocks(blocks, rights, lookup)
    out = ExportDocument(title=title, pictures=_load_pictures(db, sources))
    for index, source in enumerate(sources, start=1):
        builder = _Builder(out, source, index, options, refs, live)
        out.pages.append(
            {
                "title": source.title,
                "id": f"s{index}",
                "changed": _day(source.changed),
                "blocks": builder.blocks(source.content.get("content")),
            }
        )
    return out
