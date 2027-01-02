"""Suche für Auswahlfelder im IT-Bestand: Stellen, Arbeitsplätze, Räume und Geräte.

Statt alle Einträge auf einmal zu laden, fragt die Oberfläche hier nach einem Suchbegriff und
bekommt höchstens 20 Treffer (zum Beispiel beim Zuordnen eines Geräts in einem Vorgang).
"""

from collections.abc import Iterable
from typing import Annotated, Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel, StringConstraints
from sqlalchemy import select

from werkbank.core.deps import DbDep
from werkbank.modules.inventory.api import STATUS_RETIRED, Reader
from werkbank.modules.inventory.hardware_usage import usages
from werkbank.modules.inventory.models import (
    COMPUTER_KINDS,
    InventoryCity,
    InventoryDepartment,
    InventoryFloor,
    InventoryHardware,
    InventoryKind,
    InventoryPosition,
    InventoryRoom,
    InventorySection,
    InventorySite,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.room_kinds import room_label

router = APIRouter(prefix="/api/inventory")

LOOKUP_MAX = 20

LookupKind = Literal["position", "workplace", "room", "hardware"]
KindName = Annotated[str, StringConstraints(max_length=80)]


class LookupItem(BaseModel):
    id: int
    label: str
    detail: str
    # nur bei Räumen: Etage, damit die Oberfläche den Grundriss zeigen kann
    floor_id: int | None = None


class LookupOut(BaseModel):
    items: list[LookupItem]
    total: int


def fold(text: str) -> str:
    """Klein, Umlaute ausgeschrieben: „ae“ findet „ä“."""
    return (
        text.casefold().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    )


def matches(words: list[str], *fields: str) -> bool:
    """Jedes Wort muss in einem der Felder vorkommen."""
    haystack = fold(" ".join(fields))
    return all(word in haystack for word in words)


def _pick(
    words: list[str], rows: Iterable[tuple[LookupItem, tuple[str, ...]]], limit: int
) -> LookupOut:
    found = [item for item, fields in rows if matches(words, *fields)]
    return LookupOut(items=found[:limit], total=len(found))


def _room_paths(db: DbDep) -> dict[int, tuple[str, str, str, int]]:
    """Raumname, Beschreibung, Pfad (Stadt / Standort / Abschnitt / Etage) und Etage je Raum."""
    rows = db.execute(
        select(
            InventoryRoom.id,
            InventoryRoom.name,
            InventoryRoom.description,
            InventoryFloor.id,
            InventoryFloor.name,
            InventorySection.name,
            InventorySite.name,
            InventoryCity.name,
        )
        .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        .join(InventorySite, InventorySite.id == InventorySection.site_id)
        .join(InventoryCity, InventoryCity.id == InventorySite.city_id)
        .order_by(InventoryCity.name, InventorySite.name, InventoryFloor.name, InventoryRoom.name)
    ).all()
    return {
        room_id: (room, description, f"{city} / {site} / {section} / {floor}", floor_id)
        for room_id, room, description, floor_id, floor, section, site, city in rows
    }


@router.get("/lookup")
def lookup(
    user: Reader,
    db: DbDep,
    kind: LookupKind,
    q: Annotated[str, Query(max_length=100)] = "",
    computers: bool = False,
    free: bool = False,
    art: Annotated[list[KindName] | None, Query(max_length=50)] = None,
    limit: Annotated[int, Query(ge=1, le=LOOKUP_MAX)] = LOOKUP_MAX,
) -> LookupOut:
    """Treffer für ein Auswahlfeld; ohne Suchbegriff die ersten Einträge.

    ``free``: nur Geräte, die man jetzt jemandem geben kann (nicht verliehen, reserviert, im Rack).
    ``art``: nur Geräte dieser Arten, z. B. für eine Zeile der Ausstattungsvorlage.
    """
    words = fold(q).split()
    if kind == "position":
        departments = dict(
            db.execute(select(InventoryDepartment.id, InventoryDepartment.name)).all()
        )
        positions = db.scalars(select(InventoryPosition).order_by(InventoryPosition.number)).all()
        return _pick(
            words,
            (
                (
                    LookupItem(
                        id=row.id,
                        label=f"{row.number} {row.name}",
                        detail=" · ".join(
                            part
                            for part in (
                                row.person_name if row.person_oid else "unbesetzt",
                                departments.get(row.department_id or 0, ""),
                            )
                            if part
                        ),
                    ),
                    (
                        row.number,
                        row.former_numbers,
                        row.name,
                        row.person_name,
                        row.person_upn,
                        departments.get(row.department_id or 0, ""),
                    ),
                )
                for row in positions
            ),
            limit,
        )
    rooms = _room_paths(db)
    if kind == "room":
        return _pick(
            words,
            (
                (
                    LookupItem(
                        id=room_id,
                        label=room_label(name),
                        detail=f"{description} · {path}" if description else path,
                        floor_id=floor_id,
                    ),
                    (name, description, path),
                )
                for room_id, (name, description, path, floor_id) in rooms.items()
            ),
            limit,
        )
    if kind == "workplace":
        people: dict[int, list[str]] = {}
        for workplace_id, person, number in db.execute(
            select(
                InventoryWorkplacePosition.workplace_id,
                InventoryPosition.person_name,
                InventoryPosition.number,
            ).join(
                InventoryPosition, InventoryPosition.id == InventoryWorkplacePosition.position_id
            )
        ):
            people.setdefault(workplace_id, []).append(person or number)
        workplaces = db.scalars(
            select(InventoryWorkplace).order_by(InventoryWorkplace.number)
        ).all()

        def workplace_item(row: InventoryWorkplace) -> tuple[LookupItem, tuple[str, ...]]:
            room, description, path, _floor = rooms.get(row.room_id or 0, ("", "", "", 0))
            holders = ", ".join(people.get(row.id, [])) or "frei"
            label = f"{row.number} · {room_label(room)}" if room else row.number
            return (
                LookupItem(
                    id=row.id, label=label, detail=f"{holders} · {path}" if path else holders
                ),
                (row.number, row.former_numbers, room, description, path, holders),
            )

        return _pick(words, (workplace_item(row) for row in workplaces), limit)
    query = (
        select(InventoryHardware, InventoryKind.name)
        .join(InventoryKind, InventoryKind.id == InventoryHardware.kind_id)
        .where(InventoryHardware.status != STATUS_RETIRED)
        .order_by(InventoryHardware.label)
    )
    if computers:
        query = query.where(InventoryKind.name.in_(COMPUTER_KINDS))

    def hardware_item(row: InventoryHardware, kind_name: str) -> tuple[LookupItem, tuple[str, ...]]:
        parts = [kind_name]
        if row.label != row.name:
            parts.append(row.name)
        elif row.hostname:
            parts.append(row.hostname)
        if row.serial:
            parts.append(f"SN {row.serial}")
        if row.inventory_no:
            parts.append(f"Inv. {row.inventory_no}")
        return (
            LookupItem(id=row.id, label=row.label, detail=" · ".join(parts)),
            (row.name, row.hostname, row.serial, row.inventory_no or "", kind_name),
        )

    devices = [(row, name) for row, name in db.execute(query) if not art or name in art]
    if free:
        found = usages(db, [row for row, _name in devices])
        devices = [(row, name) for row, name in devices if found[row.id].use == "frei"]
    return _pick(words, (hardware_item(row, name) for row, name in devices), limit)
