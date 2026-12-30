"""Kabelnummern: Vorgabe je Art und die nächste Nummer, z. B. „CU-0001“ und „LWL-0001“.

Vergeben wird beim Verbinden, wenn niemand selbst etwas einträgt. Der Zähler steht neben der
Vorgabe und läuft nur vorwärts: Eine so vergebene Nummer kommt nach dem Trennen nicht noch einmal,
weil sie am alten Kabel kleben kann. Vorhandene, eingelesene und aus dem Netzplan übernommene Kabel
bekommen keine; auf ihnen steht sie nicht.
"""

import re
from dataclasses import asdict, dataclass, replace
from typing import Annotated, Any, Literal

from fastapi import Depends, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.app_settings import get_setting, set_setting
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.racks.common import Reader, audit, conflict, invalid, lock_racks, request_ip
from werkbank.modules.racks.models import PORT_KINDS, RackCable, RackCassette

Admin = Annotated[CurrentUser, Depends(require_roles(Role.RACKS_ADMIN))]
Kind = Literal["kupfer", "lwl", "strom"]

SETTING_KEY = "racks.cable_numbers"
PREFIX = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,9}")
DIGITS_MIN, DIGITS_MAX = 3, 6
COUNT_MAX = 999_999
# Eintragen lässt sich höchstens COUNT_MAX, danach zählt es weiter; mehr ist ein kaputter Wert
STORED_MAX = 999_999_999


@dataclass(frozen=True)
class NumberRange:
    on: bool
    prefix: str
    # Mindestens so viele Stellen, mit führenden Nullen; nach 9999 kommt 10000
    digits: int
    # Zähler: die nächste Nummer, wenn sie noch frei ist
    next: int

    def text(self, count: int) -> str:
        return f"{self.prefix}{count:0{self.digits}d}"


DEFAULTS: dict[str, NumberRange] = {
    "kupfer": NumberRange(True, "CU-", 4, 1),
    "lwl": NumberRange(True, "LWL-", 4, 1),
    "strom": NumberRange(False, "ST-", 4, 1),
}


def _range(value: Any, default: NumberRange) -> NumberRange:
    """Gespeicherte Vorgabe; bei unbrauchbaren Werten die mitgelieferte"""
    try:
        found = NumberRange(**value)
    except TypeError:
        return default
    usable = (
        isinstance(found.on, bool)
        and isinstance(found.prefix, str)
        and PREFIX.fullmatch(found.prefix)
        and type(found.digits) is int
        and DIGITS_MIN <= found.digits <= DIGITS_MAX
        and type(found.next) is int
        and 1 <= found.next <= STORED_MAX
    )
    return found if usable else default


def load_ranges(db: Session) -> dict[str, NumberRange]:
    stored = get_setting(db, SETTING_KEY)
    values = stored if isinstance(stored, dict) else {}
    return {kind: _range(values.get(kind), default) for kind, default in DEFAULTS.items()}


def _store(db: Session, user: CurrentUser, ranges: dict[str, NumberRange]) -> None:
    value = {kind: asdict(entry) for kind, entry in ranges.items()}
    set_setting(db, SETTING_KEY, value, user.user_id)


def _free_count(db: Session, entry: NumberRange) -> int:
    """Der Zähler, an Nummern vorbei, die schon jemand von Hand oder per Import vergeben hat"""
    used: set[str] = set()
    # Kassetten zählen auch eingezogen: Ihre Nummer steht auf dem Etikett
    for column in (RackCable.label, RackCassette.label):
        text = func.lower(column)
        where = text.startswith(entry.prefix.lower(), autoescape=True)
        used.update(db.scalars(select(text).where(where)))
    count = entry.next
    while entry.text(count).lower() in used:
        count += 1
    return count


def next_number(db: Session, kind: str) -> str:
    """Welche Nummer das nächste Kabel dieser Art bekäme; leer: Die Art hat keine Nummern."""
    entry = load_ranges(db).get(kind.lower())
    return entry.text(_free_count(db, entry)) if entry and entry.on else ""


def take_number(db: Session, user: CurrentUser, kind: str) -> str:
    """Vergibt die nächste Nummer. `lock_racks` hält der Aufrufer, sonst bekämen zwei dieselbe."""
    ranges = load_ranges(db)
    entry = ranges.get(kind.lower())
    if entry is None or not entry.on:
        return ""
    count = _free_count(db, entry)
    _store(db, user, {**ranges, kind.lower(): replace(entry, next=count + 1)})
    return entry.text(count)


def check_number(
    db: Session, label: str, cable_id: int | None = None, cassette_id: int | None = None
) -> None:
    """Von Hand eingetragen: Eine Nummer nach Vorgabe gibt es nur einmal. Andere Bezeichnungen
    dürfen mehrfach vorkommen, z. B. „Uplink“. `cable_id` und `cassette_id`: wofür die Nummer ist;
    ein Kabel und die Kassette, aus der es kommt, heißen gleich."""
    if not any(
        re.fullmatch(re.escape(entry.prefix) + "[0-9]+", label, re.IGNORECASE)
        for entry in load_ranges(db).values()
        if entry.on
    ):
        return
    query = select(RackCable.id).where(func.lower(RackCable.label) == label.lower())
    if cable_id is not None:
        query = query.where(RackCable.id != cable_id)
    if db.scalar(query.limit(1)) is not None:
        raise conflict(f"Die Nummer „{label}“ hat schon ein anderes Kabel.")
    cassettes = select(RackCassette.id).where(
        func.lower(RackCassette.label) == label.lower(),
        # Leer (eingezogen) zählt auch als „nicht dieses Kabel“
        RackCassette.cable_id.is_distinct_from(cable_id if cable_id is not None else -1),
    )
    if cassette_id is not None:
        cassettes = cassettes.where(RackCassette.id != cassette_id)
    if db.scalar(cassettes.limit(1)) is not None:
        raise conflict(f"Die Nummer „{label}“ hat schon eine Kassette.")


# --- Schnittstelle ----------------------------------------------------------------------------


class NumberRangeOut(BaseModel):
    kind: str
    kind_text: str
    on: bool
    prefix: str
    digits: int
    next: int
    # So heißt das nächste Kabel
    example: str


class NumbersOut(BaseModel):
    ranges: list[NumberRangeOut]
    can_edit: bool


class NumberRangeIn(BaseModel):
    kind: Kind
    on: bool
    prefix: str = Field(max_length=10)
    digits: int = Field(ge=DIGITS_MIN, le=DIGITS_MAX)
    # null: Der Zähler bleibt, auch wenn inzwischen jemand ein Kabel gesteckt hat
    next: int | None = Field(default=None, ge=1, le=COUNT_MAX)

    @field_validator("prefix")
    @classmethod
    def clean_prefix(cls, value: str) -> str:
        value = value.strip()
        if not PREFIX.fullmatch(value):
            raise ValueError("Erlaubt sind Buchstaben, Ziffern und . _ / -, höchstens 10 Zeichen.")
        return value


class NumbersIn(BaseModel):
    ranges: list[NumberRangeIn] = Field(min_length=1, max_length=len(DEFAULTS))


def _out(db: Session, user: CurrentUser) -> NumbersOut:
    rows = []
    for kind, entry in load_ranges(db).items():
        count = _free_count(db, entry)
        rows.append(
            NumberRangeOut(
                kind=kind,
                kind_text=PORT_KINDS[kind],
                on=entry.on,
                prefix=entry.prefix,
                digits=entry.digits,
                next=count,
                example=entry.text(count),
            )
        )
    return NumbersOut(ranges=rows, can_edit=user.has_any_role(Role.RACKS_ADMIN))


# Beide Routen meldet `cables.py` am Router der Kabel an
def numbers(user: Reader, db: DbDep) -> NumbersOut:
    return _out(db, user)


def save_numbers(request: Request, body: NumbersIn, user: Admin, db: DbDep) -> NumbersOut:
    if len({row.kind for row in body.ranges}) < len(body.ranges):
        raise invalid("Jede Art geht nur einmal.")
    # Dieselbe Sperre wie beim Verbinden: Der Zähler darf nicht zurückspringen
    lock_racks(db)
    before = load_ranges(db)
    after = dict(before)
    for row in body.ranges:
        count = row.next if row.next is not None else before[row.kind].next
        after[row.kind] = NumberRange(row.on, row.prefix, row.digits, count)
    prefixes = [entry.prefix.lower() for entry in after.values() if entry.on]
    if len(set(prefixes)) < len(prefixes):
        raise invalid("Jede Art braucht ein eigenes Präfix, sonst gäbe es Nummern doppelt.")
    if after != before:
        _store(db, user, after)
        details = {
            kind: {"vorher": asdict(before[kind]), "nachher": asdict(entry)}
            for kind, entry in after.items()
            if entry != before[kind]
        }
        ip = request_ip(request)
        audit(db, user, ip, "rack_kabelnummern.geaendert", "rack_kabel", "nummern", details)
        db.commit()
    return _out(db, user)
