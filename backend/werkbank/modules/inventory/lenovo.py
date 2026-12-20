"""Garantie zu Lenovo-Geräten aus der Lenovo Support-API (``supportapi.lenovo.com``, v2.5).

Abgefragt wird je Seriennummer: ``POST /v2.5/warranty`` mit ``Serial=SN1,SN2,…`` und der
Client-ID im Header ``ClientID``. Gesendet werden nur Seriennummern. Die Antwort nennt je
Gerät Garantien (Name, Art, Beginn, Ende), Liefer- und Kaufdatum, Lieferland und die
Produkt-ID, aus der sich das Maschinentyp-Modell (MTM) lesen lässt. Fehlercode 100: keine
Daten; 101: Seriennummer mehrdeutig, dann mit ``Seriennummer.Maschinentyp`` erneut fragen.
"""

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import httpx

from werkbank.modules.inventory.psref import is_mtm

BASE_URL = "https://supportapi.lenovo.com/v2.5"
WARRANTY_PATH = "/warranty"
# Produkt zur Seriennummer: volle ID bis zum Modell (…/MACHINE-TYPE/MODEL/SERIAL)
PRODUCT_PATH = "/Product"
PRODUCT_MAX = 200
TIMEOUT_SECONDS = 30.0
# Höchstens so viele Seriennummern je Anfrage
BATCH_SIZE = 50
# Größte Antwort, die gelesen wird
RESPONSE_MAX = 5 * 1024 * 1024
ENTRIES_MAX = 30
TEXT_MAX = 160
USER_AGENT = "Werkbank (IT-Bestand; liest Garantien je Seriennummer)"
# Seriennummern nur aus Buchstaben, Ziffern und Bindestrich (kein Komma: trennt die Liste)
_SERIAL = re.compile(r"^[A-Za-z0-9-]{4,40}$")
# Seriennummer mit Maschinentyp für mehrdeutige Seriennummern
_SERIAL_MT = re.compile(r"^[A-Za-z0-9-]{4,40}\.[A-Za-z0-9]{4}$")

CODE_NOT_FOUND = "100"
CODE_AMBIGUOUS = "101"


class LenovoError(Exception):
    """Support-API nicht erreichbar, Anmeldung abgelehnt oder Antwort nicht lesbar."""


@dataclass(frozen=True)
class WarrantyEntry:
    name: str
    kind: str
    start: date | None
    end: date | None


@dataclass(frozen=True)
class WarrantyResult:
    """Antwort zu einer Seriennummer. ``code`` gesetzt (100, 101): keine Garantiedaten."""

    serial: str
    code: str = ""
    in_warranty: bool | None = None
    purchased: date | None = None
    shipped: date | None = None
    country: str = ""
    mtm: str = ""
    # Produkt laut Lenovo, wie geliefert (gekürzt); zeigt, woraus das MTM gelesen wurde
    product: str = ""
    entries: tuple[WarrantyEntry, ...] = field(default_factory=tuple)

    @property
    def ends_on(self) -> date | None:
        ends = [entry.end for entry in self.entries if entry.end is not None]
        return max(ends) if ends else None


_CLIENT_ID = re.compile(r"^[\x21-\x7e]{1,200}$")


def valid_client_id(client_id: str) -> bool:
    """Nur sichtbare ASCII-Zeichen (Header-Wert), höchstens 200."""
    return bool(_CLIENT_ID.fullmatch(client_id))


def valid_serial(serial: str) -> bool:
    return bool(_SERIAL.fullmatch(serial) or _SERIAL_MT.fullmatch(serial))


def _text(value: Any, limit: int = TEXT_MAX) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())[:limit]


def _day(value: Any) -> date | None:
    """Datum aus der Antwort (ISO, auch mit Uhrzeit); sonst None."""
    if not isinstance(value, str) or len(value) < 10:
        return None
    try:
        day = date.fromisoformat(value[:10])
    except ValueError:
        return None
    # Platzhalter wie 0001-01-01 gelten als leer
    return day if day.year >= 1980 else None


def _get(data: dict[str, Any], *names: str) -> Any:
    """Wert zu einem Schlüssel, ohne auf Groß- und Kleinschreibung zu achten."""
    lowered = {key.lower(): value for key, value in data.items() if isinstance(key, str)}
    for name in names:
        if name.lower() in lowered:
            return lowered[name.lower()]
    return None


def _list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


_MACHINE_TYPE = re.compile(r"[0-9A-Z]{4}")
_MODEL_PART = re.compile(r"[0-9A-Z]{6}")


def mtm_from_product(value: Any, serial: str = "") -> str:
    """Maschinentyp-Modell aus der Produkt-ID (…/MACHINE-TYPE/MODEL[/SERIAL]); sonst leer.

    Gelesen wird der Teil direkt nach dem Maschinentyp (vier Zeichen). Lenovo schreibt dort das
    volle Maschinentyp-Modell (beginnt mit dem Maschinentyp) oder nur den Modellteil (sechs
    Zeichen); dann gehören beide zusammen, aber nur, wenn die eigene Seriennummer bekannt und
    am Ende abgeschnitten ist, damit eine kurze Seriennummer nie als Modellteil zählt. Die
    Seriennummer (auch mit zehn Zeichen) zählt nie. Ausgewertet wird nur, was gespeichert wird.
    """
    text = _text(value, PRODUCT_MAX)
    if not text or not text.isascii():
        return ""
    own = serial.split(".", 1)[0].strip().upper()
    parts = [part.strip().upper() for part in text.split("/")]
    while parts and not parts[-1]:
        parts.pop()
    short_allowed = False
    if own and parts and parts[-1] == own:
        parts.pop()
        short_allowed = True
    for index in range(len(parts) - 1, 0, -1):
        code, machine_type = parts[index], parts[index - 1]
        if not _MACHINE_TYPE.fullmatch(machine_type) or code == own:
            continue
        if is_mtm(code) and code.startswith(machine_type):
            return code
        if short_allowed and _MODEL_PART.fullmatch(code) and is_mtm(machine_type + code):
            return machine_type + code
    return ""


def _kind(value: Any) -> str:
    kinds = {"BASE": "Basis", "UPGRADE": "Upgrade", "EXTENDED": "Erweiterung"}
    text = _text(value, 40)
    return kinds.get(text.upper(), text)


def parse_item(data: Any) -> WarrantyResult | None:
    """Ein Objekt der Antwort; None, wenn es keine Seriennummer nennt."""
    if not isinstance(data, dict):
        return None
    serial = _text(_get(data, "Serial"), 60)
    if not serial:
        return None
    code = _get(data, "ErrorCode", "Code")
    code_text = str(code).strip() if isinstance(code, (int, str)) else ""
    if code_text in (CODE_NOT_FOUND, CODE_AMBIGUOUS):
        return WarrantyResult(serial=serial, code=code_text)
    entries: list[WarrantyEntry] = []
    for item in _list(_get(data, "Warranty")):
        if not isinstance(item, dict) or len(entries) >= ENTRIES_MAX:
            continue
        entries.append(
            WarrantyEntry(
                name=_text(_get(item, "Name")) or _text(_get(item, "Description")),
                kind=_kind(_get(item, "Type")),
                start=_day(_get(item, "Start")),
                end=_day(_get(item, "End")),
            )
        )
    for item in _list(_get(data, "Contract")):
        if not isinstance(item, dict) or len(entries) >= ENTRIES_MAX:
            continue
        entries.append(
            WarrantyEntry(
                name=_text(_get(item, "SLA")) or "Servicevertrag",
                kind="Vertrag",
                start=_day(_get(item, "Start")),
                end=_day(_get(item, "End")),
            )
        )
    in_warranty = _get(data, "InWarranty")
    return WarrantyResult(
        serial=serial,
        in_warranty=in_warranty if isinstance(in_warranty, bool) else None,
        purchased=_day(_get(data, "Purchased")),
        shipped=_day(_get(data, "Shipped")),
        country=_text(_get(data, "Country"), 80),
        mtm=mtm_from_product(_get(data, "Product"), serial),
        product=_text(_get(data, "Product"), PRODUCT_MAX),
        entries=tuple(entries),
    )


def parse_response(data: Any) -> list[WarrantyResult]:
    items = data if isinstance(data, list) else [data]
    return [result for result in (parse_item(item) for item in items) if result is not None]


def _send(http: httpx.Client, client_id: str, method: str, path: str, **options: Any) -> Any:
    """Eine Anfrage an die feste Adresse; liefert das gelesene JSON."""
    if not valid_client_id(client_id):
        raise LenovoError("Die Client-ID enthält Zeichen, die Lenovo nicht annimmt.")
    try:
        response = http.request(
            method,
            f"{BASE_URL}{path}",
            headers={"ClientID": client_id, "Accept": "application/json", "User-Agent": USER_AGENT},
            **options,
        )
    except httpx.HTTPError as exc:
        raise LenovoError(f"Lenovo nicht erreichbar: {type(exc).__name__}") from exc
    if response.status_code in (401, 403):
        raise LenovoError("Lenovo lehnt die Client-ID für diese Abfrage ab.")
    if response.status_code >= 400:
        raise LenovoError(f"Lenovo antwortet mit {response.status_code}.")
    if len(response.content) > RESPONSE_MAX:
        raise LenovoError("Antwort von Lenovo ist zu groß.")
    try:
        return response.json()
    except (ValueError, RecursionError) as exc:
        raise LenovoError("Antwort von Lenovo ist kein JSON.") from exc


def products_with(http: httpx.Client, client_id: str, serials: Sequence[str]) -> dict[str, str]:
    """Produkt-ID je Seriennummer (``GET /Product?Serial=…``); Schlüssel: Seriennummer groß.

    Zugeordnet wird über den letzten Teil der ID (die Seriennummer); bei nur einer
    angefragten Seriennummer und nur einem Ergebnis auch ohne diesen Teil.
    """
    chosen = [serial for serial in serials if valid_serial(serial)]
    if not chosen:
        return {}
    if len(chosen) > BATCH_SIZE:
        raise LenovoError(f"Höchstens {BATCH_SIZE} Seriennummern je Anfrage.")
    data = _send(http, client_id, "GET", PRODUCT_PATH, params=[("Serial", s) for s in chosen])
    items = [
        item for item in (data if isinstance(data, list) else [data]) if isinstance(item, dict)
    ]
    wanted = {serial.split(".", 1)[0].upper() for serial in chosen}
    found: dict[str, str] = {}
    twice: set[str] = set()
    for item in items:
        product = _text(_get(item, "ID"), PRODUCT_MAX)
        last = product.rsplit("/", 1)[-1].strip().upper()
        if last not in wanted:
            continue
        if last in found and found[last] != product:
            # Zwei verschiedene Produkte zur selben Seriennummer: nichts zuordnen
            twice.add(last)
        found[last] = product
    for serial in twice:
        found.pop(serial, None)
    if not found and not twice and len(wanted) == 1 and len(items) == 1:
        # Nur eine ID ohne Seriennummer am Ende (letzter Teil ist das Modell)
        product = _text(_get(items[0], "ID"), PRODUCT_MAX)
        serial = next(iter(wanted))
        last = product.rsplit("/", 1)[-1].strip().upper()
        # Nur, wenn die ID mit dem Modell endet (keine fremde Seriennummer dahinter)
        if mtm_from_product(product, serial) == last:
            found[serial] = product
    return found


def fetch_products(client_id: str, serials: Sequence[str]) -> dict[str, str]:
    with httpx.Client(timeout=TIMEOUT_SECONDS, follow_redirects=False) as http:
        return products_with(http, client_id, serials)


def fetch_with(http: httpx.Client, client_id: str, serials: Sequence[str]) -> list[WarrantyResult]:
    """Eine Anfrage für bis zu ``BATCH_SIZE`` Seriennummern."""
    chosen = [serial for serial in serials if valid_serial(serial)]
    if not chosen:
        return []
    if len(chosen) > BATCH_SIZE:
        raise LenovoError(f"Höchstens {BATCH_SIZE} Seriennummern je Anfrage.")
    data = _send(http, client_id, "POST", WARRANTY_PATH, data={"Serial": ",".join(chosen)})
    try:
        return parse_response(data)
    except (TypeError, ValueError, AttributeError, RecursionError) as exc:
        raise LenovoError("Antwort von Lenovo ist nicht lesbar.") from exc


def fetch(client_id: str, serials: Sequence[str]) -> list[WarrantyResult]:
    """Ein Abruf mit eigener Verbindung, ohne Weiterleitungen und mit Zeitlimit."""
    with httpx.Client(timeout=TIMEOUT_SECONDS, follow_redirects=False) as http:
        return fetch_with(http, client_id, serials)


# (Client-ID, Seriennummern) → Ergebnisse; in Tests ersetzbar
Fetcher = Callable[[str, Sequence[str]], list[WarrantyResult]]
# (Client-ID, Seriennummern) → Produkt-ID je Seriennummer; in Tests ersetzbar
ProductFetcher = Callable[[str, Sequence[str]], dict[str, str]]
