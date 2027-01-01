"""Gemeinsames der Listen für Import und Export: Spalten, Werte und Nachschlagen.

Eine Liste (`Table`) kennt ihre Spalten, liest ihre Einträge als Text und speichert Texte über
dieselben Funktionen wie die Seiten. Dadurch gelten beim Import dieselben Rechte und Prüfungen.
"""

import re
from abc import ABC, abstractmethod
from collections.abc import Collection, Hashable, Iterable
from dataclasses import dataclass, field
from datetime import date
from functools import cached_property
from typing import Any

from fastapi import Request
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID
from werkbank.core.sessions import CurrentUser
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.network.ips import _note
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.common import HalfUnits, he_text

ID_COLUMN = "Kennung"
# Spalte → Text, immer mit allen Spalten der Liste
Values = dict[str, str]


class RowError(ValueError):
    """Grund, warum eine Zeile nicht übernommen wird."""


class ChoiceMissingError(RowError):
    """Bereich oder Abteilung fehlen; beides lässt sich für den ganzen Import wählen."""

    def __init__(self, *, area: bool, department: bool) -> None:
        self.area = area
        self.department = department
        reasons = []
        if area:
            reasons.append(
                "Der Bereich fehlt. Wähl ihn unter „Bereich für neue Einträge“ oder trag ihn in "
                "der Datei ein."
            )
        if department:
            reasons.append(
                "Die zuständige Abteilung fehlt. Wähl sie unter „Zuständige Abteilung für neue "
                "Einträge“."
            )
        super().__init__(" ".join(reasons))


@dataclass(frozen=True)
class Column:
    name: str
    help: str = ""
    # Ohne diese Spalte erkennt die Werkbank die Datei nicht; neue Zeilen müssen sie füllen,
    # bei vorhandenen heißt leer: bleibt
    required: bool = False
    # Leere Zelle: Der Wert bleibt, wie er ist (sonst wird er geleert)
    keep_empty: bool = False
    # Nur zum Nachlesen, wird beim Import übergangen
    info: bool = False
    # So hieß die Spalte in älteren Exporten; Dateien damit gehen weiter
    former: str = ""


@dataclass
class Item:
    """Eine Zeile, die sich ändert oder neu ist. `values` enthält, was in der Datei steht; beim
    Speichern eines vorhandenen Eintrags nur noch, was davon abweicht."""

    id: int | None
    values: Values
    before: Values | None


@dataclass
class Scope:
    """Auswahl beim Export: ein Bereich, ein Standort."""

    area_id: int | None = None
    site_id: int | None = None

    @property
    def all(self) -> bool:
        return self.area_id is None and self.site_id is None


@dataclass
class Context:
    db: Session
    request: Request
    user: CurrentUser
    # Bereich für Einträge, die noch keinen haben und bei denen keiner angegeben ist
    area_id: int | None = None
    # Zuständige Abteilung für alles Neue und die Abteilungen zur Auswahl; ohne sie geht es auch so
    department_id: int | None = None
    departments: dict[int, str] = field(default_factory=dict)
    # Einträge je Liste nach ihrem Schlüssel; `former` kennt auch Namen von vor dem Import
    keys: dict[str, dict[Hashable, int]] = field(default_factory=dict)
    former: dict[str, dict[Hashable, int]] = field(default_factory=dict)
    # In diesem Import geschrieben: (Liste, Kennung) → Zeile; und was die aktuelle Zeile davon nutzt
    written: dict[tuple[str, int], str] = field(default_factory=dict)
    needs: set[str] = field(default_factory=set)
    # Was eine Liste sich für ihre Zeilen merkt; nach jeder Änderung und jeder Liste leer
    cache: dict[str, Any] = field(default_factory=dict)
    # Aus NetBox: Geräte (klein geschrieben), die ihre Anschlüsse selbst mitbringen
    own_ports: set[str] = field(default_factory=set)
    # Aus NetBox: Anschlüsse („sw-1, 5“), denen ein VLAN fehlt, weil offen ist, welches gemeint ist
    without_vlan: set[str] = field(default_factory=set)
    # Geräte, die in diesem Import erst in ihr Rack kommen → Zeile; ohne Rack gibt es kein Kabel
    seated: dict[int, str] = field(default_factory=dict)
    # Neue Geräte, die darum ohne Anschlüsse angelegt sind → ihr Modell
    emptied: dict[int, int] = field(default_factory=dict)

    def find(self, table: Table, key: Hashable) -> int | None:
        """Eintrag einer Liste nach ihrem Schlüssel, auch unter dem Namen von vor dem Import"""
        if table.key not in self.keys:
            self.remember(table, table.load(self, None))
        found = self.keys[table.key].get(key)
        if found is None:
            found = self.former[table.key].get(key)
        if found is not None and (row := self.written.get((table.key, found))):
            self.needs.add(row)
        return found

    def remember(self, table: Table, entries: dict[int, Values]) -> None:
        keys = {table.key_of(values): entry_id for entry_id, values in entries.items()}
        self.keys[table.key] = dict(keys)
        self.former[table.key] = keys


class Table(ABC):
    key: str
    title: str
    # Name der Datei ohne Endung; leer: wie `key`
    file = ""
    # Buchstabe vor der Nummer in der Spalte „Kennung“
    prefix: str
    columns: tuple[Column, ...]
    # Rechte: lesen (Export) und überhaupt importieren; der Rest gilt je Zeile
    readers: tuple[str, ...]
    writers: tuple[str, ...]
    # Wirkt die Auswahl nach Bereich und Standort?
    scoped = True

    def hidden(self, ctx: Context) -> set[str]:
        """Spalten, die die Person nicht lesen darf; im Export fehlen sie"""
        return set()

    @cached_property
    def names(self) -> dict[str, Column]:
        """Spaltenname aus der Datei, auch ein früherer → Spalte"""
        former = {column.former.casefold(): column for column in self.columns if column.former}
        return former | {column.name.casefold(): column for column in self.columns}

    @cached_property
    def required(self) -> set[str]:
        return {column.name for column in self.columns if column.required}

    def ident(self, entry_id: int) -> str:
        return f"{self.prefix}-{entry_id}"

    def parse_ident(self, text: str) -> int:
        found = re.fullmatch(rf"{self.prefix}-?([0-9]{{1,10}})", text.strip(), re.IGNORECASE)
        if found is None or not 1 <= int(found[1]) <= MAX_DB_ID:
            raise RowError(f"„{text[:40]}“ ist keine Kennung dieser Liste.")
        return int(found[1])

    @abstractmethod
    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        """Einträge als Text, in der Reihenfolge der Liste; None: alle"""

    def in_scope(self, ctx: Context, scope: Scope) -> set[int] | None:
        """Kennungen in dieser Auswahl; None: alle"""
        return None

    @abstractmethod
    def key_of(self, values: Values) -> Hashable:
        """Woran ein Eintrag ohne Kennung wiederzuerkennen ist"""

    @abstractmethod
    def title_of(self, values: Values) -> str: ...

    def clean(self, ctx: Context, column: str, text: str) -> str:
        """Wert einer Zelle so, wie `load` ihn schreibt; sonst RowError"""
        return line(text, 5000)

    def prepare(self, ctx: Context, item: Item) -> None:  # noqa: B027 (freiwillig)
        """Was mehrere Spalten zusammen angeht; darf `values` ergänzen"""

    def not_from_netbox(self, ctx: Context, item: Item) -> None:  # noqa: B027 (freiwillig)
        """Nimmt aus `values`, was für einen vorhandenen Eintrag nicht aus NetBox kommen kann"""

    def bundle(self, item: Item) -> Hashable | None:
        """Zeilen mit gleichem Wert werden zusammen gespeichert; None: jede für sich"""
        return None

    def save(self, ctx: Context, items: list[Item]) -> list[int]:
        """Speichert die Zeilen eines Bündels; liefert je Zeile die Kennung"""
        return [self.save_one(ctx, item) for item in items]

    def save_one(self, ctx: Context, item: Item) -> int:
        """Speichert über die Funktionen der Seiten, mit deren Rechten und Prüfungen"""
        raise NotImplementedError

    def may_import(self, ctx: Context) -> bool:
        """Darf die Person hier überhaupt etwas ändern? Je Zeile prüft es das Speichern"""
        return ctx.user.has_any_role(*self.writers)


# --- Werte lesen und schreiben ----------------------------------------------------------------


def line(text: str, limit: int, name: str = "Der Wert") -> str:
    """Eine Zeile Text; zu lang ist ein Fehler, kein stilles Kürzen"""
    clean = plain_text(text, limit + 1)
    if len(clean) > limit:
        raise RowError(f"{name} ist länger als {limit} Zeichen.")
    return clean


def note(text: str, limit: int) -> str:
    clean = _note(text.replace("\r\n", "\n"), limit + 1)
    if len(clean) > limit:
        raise RowError(f"Die Notiz ist länger als {limit} Zeichen.")
    return clean


def choice(text: str, options: dict[str, str], name: str) -> str:
    """Bezeichnung oder Schlüssel, ohne Groß- und Kleinschreibung → Bezeichnung"""
    wanted = text.strip().casefold()
    for key, title in options.items():
        if wanted in (key.casefold(), title.casefold()):
            return title
    raise RowError(
        f"„{text[:40]}“ gibt es bei „{name}“ nicht. Möglich: {', '.join(options.values())}."
    )


def key_for(title: str, options: dict[str, str]) -> str:
    return next(key for key, value in options.items() if value == title)


TRUE = {"ja", "j", "x", "1", "wahr", "true", "yes"}
FALSE = {"nein", "n", "0", "falsch", "false", "no"}


def yes_no(text: str, name: str) -> str:
    wanted = text.strip().casefold()
    if wanted in TRUE:
        return "ja"
    if wanted in FALSE:
        return "nein"
    raise RowError(f"Bei „{name}“ steht „{text[:40]}“. Möglich: ja, nein.")


def number(text: str, low: int, high: int, name: str) -> str:
    clean = text.strip()
    if not re.fullmatch(r"[0-9]{1,10}", clean) or not low <= int(clean) <= high:
        raise RowError(f"Bei „{name}“ steht „{text[:40]}“. Möglich: {low} bis {high}.")
    return str(int(clean))


def units(text: str, name: str, low: float = 0.5, high: int = 60) -> str:
    """Höheneinheiten in halben Schritten, mit Komma oder Punkt"""
    clean = text.strip().replace(",", ".")
    value = float(clean) if re.fullmatch(r"[0-9]{1,3}(\.[0-9]{1,2})?", clean) else 0
    if not low <= value <= high or value * 2 != int(value * 2):
        raise RowError(
            f"Bei „{name}“ steht „{text[:40]}“. "
            f"Möglich: {he_text(low)} bis {high} in halben Schritten."
        )
    return he_text(value)


def units_value(text: str) -> HalfUnits:
    return float(text.replace(",", "."))


def day(text: str, name: str) -> str:
    """Datum wie „31.12.2026“ oder „2026-12-31“"""
    clean = text.strip()
    try:
        if found := re.fullmatch(r"([0-9]{1,2})\.([0-9]{1,2})\.([0-9]{4})", clean):
            value = date(int(found[3]), int(found[2]), int(found[1]))
        elif re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", clean):
            value = date.fromisoformat(clean)
        else:
            raise ValueError
    except ValueError:
        raise RowError(f"„{text[:40]}“ bei „{name}“ ist kein Datum.") from None
    return f"{value.day:02}.{value.month:02}.{value.year:04}"


def day_value(text: str) -> date | None:
    if not text:
        return None
    day_no, month, year = text.split(".")
    return date(int(year), int(month), int(day_no))


def unique(names: Iterable[tuple[int, str]], text: str, noun: str) -> int:
    """Kennung zu einem Namen; mehrere gleiche sind ein Fehler"""
    found = [entry_id for entry_id, name in names if name.casefold() == text.casefold()]
    if not found:
        raise RowError(f"{noun} „{text[:80]}“ gibt es nicht.")
    if len(found) > 1:
        raise RowError(f"{noun} „{text[:80]}“ gibt es mehrmals.")
    return found[0]


def clean_area(access: NetAccess, text: str) -> str:
    return access.areas[unique(access.areas.items(), plain_text(text, 200), "Den Bereich")]


def area_id_of(access: NetAccess, item: Item, current: Any) -> int | None:
    """Bereich für das Speichern; steht keiner in der Datei, bleibt der bisherige"""
    if "Bereich" not in item.values:
        return current.area_id if current is not None else None
    text = item.values["Bereich"]
    return unique(access.areas.items(), text, "Den Bereich") if text else None


def lacks_department(ctx: Context, item: Item) -> bool:
    """Neues braucht eine zuständige Abteilung, sobald es welche gibt"""
    return (
        item.before is None and bool(ctx.departments) and ctx.department_id not in ctx.departments
    )


def need_department(ctx: Context, item: Item) -> None:
    """Für Listen ohne Bereich (DNS-Zonen, öffentliche Blöcke)"""
    if lacks_department(ctx, item):
        raise ChoiceMissingError(area=False, department=True)


def default_choices(ctx: Context, access: NetAccess, item: Item) -> None:
    """Was für den ganzen Import gewählt ist. Einträge ohne Bereich kommen in den gewählten: neue
    immer, vorhandene nur, wenn sich an ihnen ohnehin etwas ändert. Wer schon einen Bereich hat,
    behält ihn. Neue brauchen dazu eine zuständige Abteilung, vorhandene behalten ihre."""
    before = item.before
    changes = before is None or any(before[key] != text for key, text in item.values.items())
    needs_area = changes and not access.legacy and not merged(item).get("Bereich")
    no_area = needs_area and ctx.area_id not in access.areas
    no_department = lacks_department(ctx, item)
    if no_area or no_department:
        raise ChoiceMissingError(area=no_area, department=no_department)
    if needs_area and ctx.area_id is not None:
        item.values["Bereich"] = access.areas[ctx.area_id]


def department_of(ctx: Context, current: Any) -> int | None:
    """Neue Einträge bekommen die gewählte Abteilung, vorhandene behalten ihre"""
    if current is not None:
        found: int | None = current.department_id
        return found
    return ctx.department_id if ctx.department_id in ctx.departments else None


def merged(item: Item) -> Values:
    """Alle Spalten: was in der Datei steht, sonst wie bisher (neu: leer)"""
    return {**(item.before or {}), **item.values}
