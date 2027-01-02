"""Inhalt einer Seite: Dokument des Editors (Tiptap/ProseMirror) als JSON.

Der Server nimmt nur bekannte Bausteine, Auszeichnungen und Eigenschaften an (Positivliste) und
prüft Werte und Größe. Die Oberfläche baut daraus die Seite selbst auf; HTML wird nie gespeichert
oder ausgeliefert.
"""

import json
import re
from datetime import date
from typing import Any

from werkbank.core.hidden_chars import strip_direction

# Größte Seite: Zeichen des JSON, Tiefe der Verschachtelung, Zahl der Bausteine
CONTENT_MAX_CHARS = 1_000_000
DEPTH_MAX = 40
NODES_MAX = 60_000
TEXT_MAX = 200_000
TITLE_MAX = 200

LINK_SCHEMES = ("https://", "mailto:")
# Verweise und Live-Bausteine (D3): nur Art, Kennung und Einstellungen, nie Titel oder Stand
REF_KINDS = (
    "ticket",
    "hardware",
    "stelle",
    "arbeitsplatz",
    "raum",
    "projekt",
    "vertrag",
    "software",
    "bestandteil",
    "laufwerk",
    "team",
    # IT-Bestand, Netz: DNS-Zone, Eintrag einer Zone, öffentliche IP-Adresse
    "zone",
    "dnseintrag",
    "ip",
    "abteilung",
)
# Kennung eines Verweises: nur ASCII-Ziffern ohne führende Null
REF_ID = re.compile(r"[1-9][0-9]{0,11}")
LIVE_KINDS = (
    "tickets",
    "geraete",
    "projekt",
    "vertraege",
    "zustaendigkeiten",
    "dns",
    "geraet",
    "rack",
    "netz",
    "softwarekarte",
)
# Typen, nach denen der Live-Baustein „DNS-Zone“ filtern kann
LIVE_DNS_TYPES = ("A", "AAAA", "CNAME", "MX", "TXT", "SPF", "CAA", "NS", "SRV", "PTR", "SOA")
CALLOUT_KINDS = ("info", "warnung", "erfolg")


# Bitwarden-Einträge: Verweise auf Einträge im Passwort-Tresor, nie Passwörter
VAULT_ITEMS_MAX = 20
VAULT_NAME_MAX = 120
VAULT_HINT_MAX = 160
VAULT_URL_MAX = 2000


def _plain_line(value: object, limit: int, required: bool) -> bool:
    if not isinstance(value, str) or len(value) > limit:
        return False
    if required and not value.strip():
        return False
    return not any(ord(ch) < 32 for ch in value)


def vault_items(value: object) -> list[dict[str, str]]:
    """Einträge eines Bitwarden-Bausteins (JSON-Text). Wirft ValueError, wenn etwas nicht passt.

    Nur https-Links; ob sie zum eingestellten Tresor führen, prüft die Seite beim Anzeigen, weil
    sich die Adresse des Tresors später ändern kann."""
    if not isinstance(value, str) or len(value) > 12_000:
        raise ValueError("Einträge ungültig.")
    try:
        items = json.loads(value)
    except ValueError as exc:
        raise ValueError("Einträge ungültig.") from exc
    if not isinstance(items, list) or len(items) > VAULT_ITEMS_MAX:
        raise ValueError("Einträge ungültig.")
    result: list[dict[str, str]] = []
    for item in items:
        if not isinstance(item, dict) or set(item) - {"url", "name", "hint"}:
            raise ValueError("Eintrag ungültig.")
        url, name, hint = item.get("url"), item.get("name"), item.get("hint", "")
        if (
            not _plain_line(url, VAULT_URL_MAX, True)
            or not str(url).lower().startswith("https://")
            or "\\" in str(url)
            or not _plain_line(name, VAULT_NAME_MAX, True)
            or not _plain_line(hint, VAULT_HINT_MAX, False)
        ):
            raise ValueError("Eintrag ungültig.")
        result.append({"url": str(url), "name": str(name).strip(), "hint": str(hint).strip()})
    return result


def _valid_vault_items(value: object) -> bool:
    try:
        vault_items(value)
    except ValueError:
        return False
    return True


# Datum im Text: nur der Tag, wie ihn der Kalender im Browser liefert
DAY = re.compile(r"(?:19|2[0-9])[0-9]{2}-[0-9]{2}-[0-9]{2}")


def _valid_day(value: object) -> bool:
    if not isinstance(value, str) or DAY.fullmatch(value) is None:
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


# Bilder: nur die Kennung des hochgeladenen Bilds, nie eine Adresse oder Bilddaten
IMAGE_ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
IMAGE_TEXT_MAX = 300
IMAGE_SIDE_MAX = 4000


def _image_side(value: object) -> bool:
    return value is None or (
        isinstance(value, int) and not isinstance(value, bool) and 0 < value <= IMAGE_SIDE_MAX
    )


def _opt_id(value: object) -> bool:
    return value is None or (
        isinstance(value, int) and not isinstance(value, bool) and 0 < value < 2**31
    )


# Bausteine mit ihren erlaubten Eigenschaften und einer Prüfung je Wert
_NODES: dict[str, dict[str, Any]] = {
    "doc": {},
    "paragraph": {},
    "text": {},
    "heading": {"level": lambda v: v in (1, 2, 3)},
    "bulletList": {},
    "orderedList": {
        "start": lambda v: isinstance(v, int) and 0 <= v <= 100_000,
        "type": lambda v: v is None or v in ("1", "a", "A", "i", "I"),
    },
    "listItem": {},
    "taskList": {},
    "taskItem": {"checked": lambda v: isinstance(v, bool)},
    "blockquote": {},
    "codeBlock": {"language": lambda v: v is None or (isinstance(v, str) and len(v) <= 30)},
    "horizontalRule": {},
    "hardBreak": {},
    "table": {},
    "tableRow": {},
    "tableHeader": {},
    "tableCell": {},
    "callout": {"kind": lambda v: v in CALLOUT_KINDS},
    "werkbankRef": {
        "kind": lambda v: v in REF_KINDS,
        # Nur ASCII-Ziffern ohne führende Null (isdigit nähme auch hochgestellte und breite)
        "id": lambda v: isinstance(v, str) and REF_ID.fullmatch(v) is not None,
    },
    "date": {"day": _valid_day},
    # Zu welcher Seite das Bild gehört, prüft die Auslieferung (images_api.py), nicht der Inhalt
    "image": {
        "id": lambda v: isinstance(v, str) and IMAGE_ID.fullmatch(v) is not None,
        "alt": lambda v: _plain_line(v, IMAGE_TEXT_MAX, False),
        "caption": lambda v: _plain_line(v, IMAGE_TEXT_MAX, False),
        # Breite in Prozent der Textbreite
        "percent": lambda v: isinstance(v, int) and not isinstance(v, bool) and 10 <= v <= 100,
        # Abmessungen, damit der Platz schon vor dem Laden frei bleibt
        "width": _image_side,
        "height": _image_side,
    },
    "liveBlock": {
        "kind": lambda v: v in LIVE_KINDS,
        "area": _opt_id,
        "status": lambda v: v is None or v in ("offen", "alle"),
        "q": lambda v: v is None or (isinstance(v, str) and len(v) <= 60),
        "floor": _opt_id,
        "room": _opt_id,
        "hwkind": _opt_id,
        "project": _opt_id,
        "months": lambda v: v is None or v in (3, 6, 12),
        "subject": _opt_id,
        # DNS-Zone: Zone und Filter nach Typ (Name über `q`)
        "zone": _opt_id,
        "rtype": lambda v: v is None or v in LIVE_DNS_TYPES,
        # Gerätekarte; Rackansicht mit der Seite, die zuerst zu sehen ist; Netz mit Zweck
        "device": _opt_id,
        "rack": _opt_id,
        "side": lambda v: v is None or v in ("vorn", "hinten"),
        "subnet": _opt_id,
        "purpose": lambda v: v is None or (isinstance(v, str) and len(v) <= 60),
        # Softwarekarte
        "software": _opt_id,
    },
    "bitwarden": {"items": _valid_vault_items},
    # Inhaltsverzeichnis: Überschriften bis Ebene, nummeriert
    "toc": {
        "levels": lambda v: v in (1, 2, 3),
        "numbered": lambda v: isinstance(v, bool),
    },
}
_CELL_ATTRS = {
    "colspan": lambda v: isinstance(v, int) and 1 <= v <= 50,
    "rowspan": lambda v: isinstance(v, int) and 1 <= v <= 500,
    "colwidth": lambda v: (
        v is None or (isinstance(v, list) and len(v) <= 50 and all(isinstance(x, int) for x in v))
    ),
}
_NODES["tableHeader"] = _CELL_ATTRS
_NODES["tableCell"] = _CELL_ATTRS


def _valid_href(value: object) -> bool:
    if not isinstance(value, str) or not value or len(value) > 2000:
        return False
    if any(ord(ch) < 32 for ch in value):
        return False
    lower = value.lower()
    # Links innerhalb der Werkbank (z. B. auf eine andere Seite) oder https und mailto.
    # Kein Backslash in Pfaden: Browser lesen „/\host“ wie „//host“ (fremde Seite).
    return lower.startswith(LINK_SCHEMES) or (
        value.startswith("/") and not value.startswith("//") and "\\" not in value
    )


_MARKS: dict[str, dict[str, Any]] = {
    "bold": {},
    "italic": {},
    "strike": {},
    "underline": {},
    "code": {},
    "link": {
        "href": _valid_href,
        # Setzt der Editor selbst; der Server erzwingt feste Werte
        "target": lambda v: True,
        "rel": lambda v: True,
        "class": lambda v: True,
        "title": lambda v: v is None or (isinstance(v, str) and len(v) <= 300),
    },
}


class ContentError(ValueError):
    """Inhalt ist nicht erlaubt (Baustein, Eigenschaft, Größe)."""


def empty_doc() -> dict[str, Any]:
    return {"type": "doc", "content": [{"type": "paragraph"}]}


def _clean_attrs(kind: str, attrs: object, allowed: dict[str, Any]) -> dict[str, Any]:
    if attrs is None:
        return {}
    if not isinstance(attrs, dict):
        raise ContentError(f"Eigenschaften von „{kind}“ sind ungültig.")
    result: dict[str, Any] = {}
    for key, value in attrs.items():
        check = allowed.get(key)
        if check is None:
            # Unbekannte Eigenschaften (z. B. aus Erweiterungen des Editors) fallen weg
            continue
        if isinstance(value, str):
            value = strip_direction(value)
            if "\x00" in value:
                # Das Nullzeichen kann die Datenbank nicht speichern
                raise ContentError(f"Wert von „{key}“ an „{kind}“ ist nicht erlaubt.")
        if not check(value):
            raise ContentError(f"Wert von „{key}“ an „{kind}“ ist nicht erlaubt.")
        result[key] = value
    return result


class _Walker:
    def __init__(self) -> None:
        self.nodes = 0
        self.text: list[str] = []
        self.chars = 0

    def mark(self, mark: object) -> dict[str, Any]:
        if not isinstance(mark, dict) or mark.get("type") not in _MARKS:
            raise ContentError("Unbekannte Auszeichnung im Text.")
        kind = str(mark["type"])
        attrs = _clean_attrs(kind, mark.get("attrs"), _MARKS[kind])
        if kind == "link":
            if "href" not in attrs:
                raise ContentError("Link ohne Adresse.")
            # Feste Werte: neue Seite ohne Zugriff auf die Werkbank
            attrs["target"] = "_blank" if not str(attrs["href"]).startswith("/") else None
            attrs["rel"] = "noopener noreferrer nofollow"
            attrs["class"] = None
        return {"type": kind, "attrs": attrs} if attrs else {"type": kind}

    def node(self, node: object, depth: int, parent: str = "") -> dict[str, Any]:
        if depth > DEPTH_MAX:
            raise ContentError("Der Inhalt ist zu tief verschachtelt.")
        self.nodes += 1
        if self.nodes > NODES_MAX:
            raise ContentError("Die Seite hat zu viele Bausteine.")
        if not isinstance(node, dict) or node.get("type") not in _NODES:
            raise ContentError("Unbekannter Baustein.")
        kind = str(node["type"])
        result: dict[str, Any] = {"type": kind}
        attrs = _clean_attrs(kind, node.get("attrs"), _NODES[kind])
        if attrs:
            result["attrs"] = attrs
        if kind == "text":
            value = node.get("text")
            if not isinstance(value, str) or not value:
                raise ContentError("Leerer Text.")
            # Steuerzeichen raus; Zeilenumbrüche bleiben nur im Codeblock (dort sind sie Inhalt)
            keep = "\t\n" if parent == "codeBlock" else "\t"
            value = strip_direction("".join(ch for ch in value if ch in keep or ord(ch) >= 32))
            # Leere Textstellen kann der Editor nicht laden
            value = value or " "
            self.chars += len(value)
            if self.chars > TEXT_MAX:
                raise ContentError("Die Seite hat zu viel Text.")
            self.text.append(value)
            result["text"] = value
            marks = node.get("marks")
            if marks is not None:
                if not isinstance(marks, list) or len(marks) > 10:
                    raise ContentError("Auszeichnungen sind ungültig.")
                result["marks"] = [self.mark(mark) for mark in marks]
            return result
        children = node.get("content")
        if children is not None:
            if not isinstance(children, list):
                raise ContentError(f"Inhalt von „{kind}“ ist ungültig.")
            result["content"] = [self.node(child, depth + 1, kind) for child in children]
        if kind in ("werkbankRef", "liveBlock") and "kind" not in attrs:
            raise ContentError("Verweis oder Live-Baustein ohne Art.")
        if kind == "werkbankRef" and "id" not in attrs:
            raise ContentError("Verweis ohne Kennung.")
        if kind == "date":
            if "day" not in attrs:
                raise ContentError("Datum ohne Tag.")
            # In der Suche so zu finden, wie es auf der Seite steht
            self.text.append(date.fromisoformat(attrs["day"]).strftime("%d.%m.%Y"))
        if kind == "image":
            if "id" not in attrs:
                raise ContentError("Bild ohne Kennung.")
            # Beschreibung und Bildunterschrift sind über die Suche zu finden
            self.text.append(f"{attrs.get('alt', '')} {attrs.get('caption', '')}\n")
        if kind == "bitwarden":
            # Namen und Hinweise sind über die Suche zu finden
            for item in vault_items(attrs.get("items", "[]")):
                self.text.append(f"{item['name']} {item['hint']}\n")
        if kind in ("paragraph", "heading", "codeBlock", "tableCell", "tableHeader", "taskItem"):
            self.text.append("\n")
        return result


# Eigenschaften, die der Editor kennt, der Server aber nicht speichert (fallen beim Prüfen weg)
_EDITOR_ONLY: dict[str, frozenset[str]] = {
    "tableHeader": frozenset({"align"}),
    "tableCell": frozenset({"align"}),
}


def has_foreign_attrs(raw: object) -> bool:
    """Trägt der Inhalt Eigenschaften, die es im Editor nicht gibt?

    Für die Live-Bearbeitung: Der Editor schickt nur Eigenschaften aus seinem Schema. Alles
    andere (z. B. ``onclick`` oder ``style``) kommt von einem veränderten Client. ``clean_content``
    lässt es fallen, im gemeinsamen Dokument stünde es aber weiter. Nur nach ``clean_content``
    aufrufen (Tiefe und Aufbau sind dann geprüft)."""
    if not isinstance(raw, dict):
        return False
    kind = raw.get("type")
    attrs = raw.get("attrs")
    if isinstance(attrs, dict) and isinstance(kind, str):
        known = set(_NODES.get(kind, {})) | _EDITOR_ONLY.get(kind, frozenset())
        if any(key not in known and value is not None for key, value in attrs.items()):
            return True
    for mark in raw.get("marks") or []:
        if not isinstance(mark, dict):
            continue
        mark_attrs = mark.get("attrs")
        allowed = _MARKS.get(str(mark.get("type")), {})
        if isinstance(mark_attrs, dict) and any(
            key not in allowed and value is not None for key, value in mark_attrs.items()
        ):
            return True
    return any(has_foreign_attrs(child) for child in raw.get("content") or [])


def clean_content(raw: object) -> tuple[dict[str, Any], str]:
    """Geprüfter Inhalt und sein reiner Text (für die Suche). Wirft ContentError."""
    if not isinstance(raw, dict) or raw.get("type") != "doc":
        raise ContentError("Der Inhalt muss ein Dokument sein.")
    walker = _Walker()
    doc = walker.node(raw, 0)
    if not doc.get("content"):
        doc = empty_doc()
    try:
        "".join([*walker.text, json.dumps(doc, ensure_ascii=False)]).encode()
    except UnicodeEncodeError as exc:
        # Halbe Zeichen (einzelne Surrogate) kann die Datenbank nicht speichern
        raise ContentError("Der Text enthält ungültige Zeichen.") from exc
    if doc_size(doc) > CONTENT_MAX_CHARS:
        raise ContentError("Die Seite ist zu groß.")
    text = " ".join("".join(walker.text).split())
    return doc, text


def doc_size(doc: dict[str, Any]) -> int:
    """Grobe Größe für die Grenze (Zeichen im JSON)."""
    return len(json.dumps(doc, ensure_ascii=False, separators=(",", ":")))


# --- Emoji vor Titeln ---------------------------------------------------------------------

ICON_MAX_CODEPOINTS = 10
_ICON_RANGES = (
    (0x1F000, 0x1FAFF),  # Bildzeichen, Flaggen, Hauttöne
    (0x2190, 0x21FF),  # Pfeile
    (0x2300, 0x23FF),  # Technik (Uhr, Tastatur …)
    (0x2460, 0x24FF),
    (0x25A0, 0x27BF),  # Formen, Dingbats, Wetter
    (0x2900, 0x297F),
    (0x2B00, 0x2BFF),
    (0x3030, 0x3030),
    (0x303D, 0x303D),
    (0x3297, 0x3299),
    (0x00A9, 0x00A9),
    (0x00AE, 0x00AE),
    (0x203C, 0x203C),
    (0x2049, 0x2049),
    (0x2122, 0x2122),
    (0x2139, 0x2139),
    (0x200D, 0x200D),  # Verbinder für zusammengesetzte Emoji
    (0xFE0F, 0xFE0F),  # Darstellung als Emoji
    (0x20E3, 0x20E3),  # Tastenkappe
    (0xE0020, 0xE007F),  # Tags (Flaggen von Landesteilen)
)


def clean_icon(value: str) -> str:
    """Genau ein Emoji oder leer. Buchstaben, Ziffern (außer Tastenkappen) und Steuerzeichen
    werden abgelehnt, damit hier kein Text und kein Markup landet."""
    value = value.strip()
    if not value:
        return ""
    points = [ord(ch) for ch in value]
    if len(points) > ICON_MAX_CODEPOINTS:
        raise ValueError("Bitte genau ein Emoji wählen.")
    keycap = 0x20E3 in points
    for point in points:
        if keycap and (0x30 <= point <= 0x39 or point in (0x23, 0x2A)):
            continue
        if not any(low <= point <= high for low, high in _ICON_RANGES):
            raise ValueError("Bitte genau ein Emoji wählen.")
    if all(point in (0x200D, 0xFE0F, 0x20E3) for point in points):
        raise ValueError("Bitte genau ein Emoji wählen.")
    return value
