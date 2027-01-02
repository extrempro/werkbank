"""Gemeinsames des Bereichs „Racks & Kabel“: Rechte, Namen, Verlauf und Protokoll.

Lesen: jedes Recht „Racks & Kabel“. Pflegen: je Rack und Gerät nach seinem Bereich, wie bei den
internen Netzen (network/areas.py), bei jeder Anfrage und jedem Eintrag neu geprüft. Bereiche und
Freigaben sind dieselben; ob sie hier wirken, entscheidet das Recht „Racks & Kabel“.
"""

import re
import unicodedata
from collections.abc import Collection, Iterable
from dataclasses import dataclass
from itertools import groupby
from typing import Annotated, Any, Protocol
from unicodedata import combining

from fastapi import Depends, HTTPException, Request
from pydantic import AfterValidator, BaseModel, Field
from sqlalchemy import ColumnElement, case, func, or_, select, true
from sqlalchemy.orm import Session

from werkbank.core.admin_settings import client_ip
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_DB_ID
from werkbank.core.deps import require_roles
from werkbank.core.locks import WAIT_SECONDS, advisory_lock
from werkbank.core.people import oid_of, user_oids
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryFloor,
    InventoryPosition,
    InventoryRoom,
    InventorySection,
    InventorySite,
)
from werkbank.modules.inventory.personnel_list import KEEP
from werkbank.modules.inventory.room_kinds import HALLWAY, TECH_KINDS, is_tech, tech_room
from werkbank.modules.network.areas import NetAccess, access_of
from werkbank.modules.network.ips import HistoryChange, HistoryOut
from werkbank.modules.network.models import NetArea
from werkbank.modules.network.responsible import (
    Ref,
    ResponsibleOut,
    responsible_out,
)
from werkbank.modules.network.subnets import INVENTORY_ROLES, READ_ROLES
from werkbank.modules.racks.models import UNITS_MAX, Rack, RackDevice, RackHistory
from werkbank.modules.racks.room_names import shown_name

MODULE = "racks"
RACK_ROLES = (Role.RACKS_READER, Role.RACKS_EDITOR, Role.RACKS_ADMIN)
NETZ_ROLES = READ_ROLES

Reader = Annotated[CurrentUser, Depends(require_roles(*RACK_ROLES))]
DbId = Annotated[int, Field(ge=1, le=MAX_DB_ID)]
FOREIGN = "gehört nicht zu deinen Bereichen"
HISTORY_TEXT = 1000


def _half_step(value: float) -> float:
    if value * 2 != int(value * 2):
        raise ValueError("Höheneinheiten gehen nur in halben Schritten.")
    return value


# Höheneinheiten in halben Schritten; `1.5` lässt sich als Gleitkommazahl genau darstellen
HalfUnits = Annotated[
    float, Field(ge=0.5, le=UNITS_MAX, allow_inf_nan=False), AfterValidator(_half_step)
]


def he_number(value: float) -> int | float:
    """Ganze Höheneinheiten ohne Nachkommastelle, z. B. für Excel"""
    return int(value) if value == int(value) else value


def he_text(value: float) -> str:
    """„12“ oder „12,5“"""
    return str(he_number(value)).replace(".", ",")


DIGITS = re.compile(r"([0-9]+)")

# Art des Raums für Listen und Excel; „Büro und übrige“ haben keine
ROOM_KINDS: dict[str, str] = {**TECH_KINDS, HALLWAY: "Flur"}

# Einbauen und Umbauen nacheinander, damit nie zwei Geräte auf demselben Platz sitzen
RACKS_LOCK = 715_302


def lock_racks(db: Session, wait_seconds: int = WAIT_SECONDS) -> None:
    """Erst nach der Prüfung der Rechte aufrufen: Wer nichts darf, soll niemanden aufhalten."""
    advisory_lock(db, RACKS_LOCK, wait_seconds)


def rack_access(db: Session, user: CurrentUser) -> NetAccess:
    return access_of(db, user, admin=Role.RACKS_ADMIN, editor=Role.RACKS_EDITOR)


class Cared(Protocol):
    """Gerät oder Anschluss daran"""

    @property
    def area_id(self) -> int | None: ...
    @property
    def shared(self) -> bool: ...


def may_care(access: NetAccess, item: Cared) -> bool:
    """Darf die Person dieses Gerät ändern? Gemeinsam genutzte jeder, der irgendeinen Bereich
    pflegt. Was Kabel anderer löst, prüft zusätzlich `check_unplugged` (shared.py)."""
    return access.may_edit(item.area_id) or (item.shared and access.any)


def maintainer(db: Session, user: CurrentUser) -> NetAccess:
    access = rack_access(db, user)
    if not access.any:
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    return access


def invalid(text: str) -> HTTPException:
    return HTTPException(status_code=422, detail=text)


def conflict(text: str) -> HTTPException:
    return HTTPException(status_code=409, detail=text)


def forbidden(noun: str) -> HTTPException:
    return HTTPException(status_code=403, detail=f"{noun} {FOREIGN}.")


def none_own(noun: str) -> HTTPException:
    """Zwei Enden, und keins davon pflegt die Person."""
    detail = f"Keins der beiden {noun} gehört zu deinen Bereichen."
    return HTTPException(status_code=403, detail=detail)


def check_area(db: Session, access: NetAccess, area_id: int | None) -> None:
    """Darf die Person einen Eintrag in diesen Bereich legen? Hält den Bereich fest."""
    if area_id is not None and db.get(NetArea, area_id, with_for_update=KEEP) is None:
        raise invalid("Diesen Bereich gibt es nicht.")
    if not access.may_place(area_id):
        if area_id is None and access.any:
            raise invalid("Bitte einen Bereich wählen.")
        raise forbidden("Der Eintrag")


# --- Räume ------------------------------------------------------------------------------------


class RoomRef(BaseModel):
    """Raum mit seinem Ort; ohne Personen und Arbeitsplätze. Von allem, was kein Technikraum ist,
    nur die Nummer (room_names.py)."""

    id: int
    name: str
    description: str
    # serverraum, verteiler, flur oder leer
    kind: str
    floor_id: int
    floor: str
    section: str
    site_id: int
    # Standort mit Stadt, z. B. „Standort A, Beispielstadt“
    site: str


def room_refs(db: Session) -> dict[int, RoomRef]:
    """Alle Technikräume, sortiert nach Ort. Racks stehen nur dort (locations.py hält das ein)."""
    return _room_refs(db, tech_room())


def device_rooms(db: Session) -> dict[int, RoomRef]:
    """Alle Technikräume und jeder andere Raum, in dem ein Gerät ohne Rack steht"""
    used = select(RackDevice.room_id).where(RackDevice.room_id.is_not(None))
    return _room_refs(db, or_(tech_room(), InventoryRoom.id.in_(used)))


def all_rooms(db: Session, ids: Collection[int] | None = None) -> dict[int, RoomRef]:
    return _room_refs(db, InventoryRoom.id.in_(ids) if ids is not None else true())


def _room_refs(db: Session, where: ColumnElement[bool]) -> dict[int, RoomRef]:
    rows = db.execute(
        select(
            InventoryRoom,
            InventoryFloor.name,
            InventorySection.name,
            InventorySite.id,
            InventorySite.name,
            InventoryCity.name,
        )
        .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        .join(InventorySite, InventorySite.id == InventorySection.site_id)
        .join(InventoryCity, InventoryCity.id == InventorySite.city_id)
        .where(where)
        .order_by(
            func.lower(InventorySite.name),
            InventorySite.id,
            func.lower(InventorySection.name),
            InventoryFloor.position,
            InventoryFloor.id,
            # Die übrigen folgen unten nach ihrer Nummer: Die Reihenfolge des ganzen Namens
            # verriete seinen Anfang
            case((tech_room(), 0), else_=1),
            case((tech_room(), func.lower(InventoryRoom.name)), else_=""),
            InventoryRoom.id,
        )
    ).all()
    found = [
        RoomRef(
            id=room.id,
            name=shown_name(room.name, room.kind),
            description=room.description if is_tech(room.kind) else "",
            kind=room.kind,
            floor_id=room.floor_id,
            floor=floor,
            section=section,
            site_id=site_id,
            site=f"{site}, {city}",
        )
        for room, floor, section, site_id, site, city in rows
    ]
    out: dict[int, RoomRef] = {}
    for _, rooms in groupby(found, key=lambda room: (room.floor_id, is_tech(room.kind))):
        listed = list(rooms)
        if not is_tech(listed[0].kind):
            listed.sort(key=lambda room: (name_order(room.name), room.id))
        out.update((room.id, room) for room in listed)
    return out


def name_order(name: str) -> list[str | int]:
    """Wie in den Listen im Browser: „R-2“ vor „R-10“, „Ä“ bei „A“."""
    text = "".join(
        char for char in unicodedata.normalize("NFKD", name.casefold()) if not combining(char)
    )
    # Abwechselnd Text und Zahl, darum immer vergleichbar
    return [int(part) if odd % 2 else part for odd, part in enumerate(DIGITS.split(text))]


def row_order(rack: Rack) -> tuple[bool, int, list[str | int], int]:
    """Reihenfolge der Racks eines Raums, von links nach rechts; überall dieselbe."""
    return rack.position is None, rack.position or 0, name_order(rack.name), rack.id


# --- Namen ------------------------------------------------------------------------------------


@dataclass
class Labels:
    """Namen zu Bereich und Abteilung, und was die lesende Person darf."""

    access: NetAccess
    inventory: bool
    departments: dict[int, DepartmentRef]
    # Nur für ältere Einträge ohne Abteilung
    positions: dict[int, InventoryPosition]

    def area(self, area_id: int | None) -> Ref | None:
        name = self.access.areas.get(area_id or 0)
        return Ref(id=area_id, name=name) if area_id is not None and name else None

    def responsible(self, row: Rack | RackDevice) -> ResponsibleOut | None:
        return responsible_out(row, self.departments, self.positions, self.inventory)


def labels_for(db: Session, user: CurrentUser) -> Labels:
    used = (
        select(Rack.position_id)
        .where(Rack.department_id.is_(None))
        .union(select(RackDevice.position_id).where(RackDevice.department_id.is_(None)))
    )
    return Labels(
        access=rack_access(db, user),
        inventory=user.has_any_role(*INVENTORY_ROLES),
        departments=department_refs(db),
        positions={
            row.id: row
            for row in db.scalars(select(InventoryPosition).where(InventoryPosition.id.in_(used)))
        },
    )


def area_name(db: Session, area_id: int | None) -> str:
    row = db.get(NetArea, area_id) if area_id else None
    return row.name if row else ""


# --- Verlauf und Protokoll --------------------------------------------------------------------


def _short(value: str) -> str:
    """Lange Texte stehen im Verlauf nur mit ihrem Anfang und ihrer Länge."""
    if len(value) <= HISTORY_TEXT:
        return value
    return f"{value[:HISTORY_TEXT]} … ({len(value)} Zeichen)"


def changes_of(before: dict[str, str] | None, after: dict[str, str]) -> list[dict[str, str]]:
    old = before or {}
    keys = [*after, *(key for key in old if key not in after)]
    return [
        {"feld": key, "vorher": _short(old.get(key, "")), "nachher": _short(after.get(key, ""))}
        for key in keys
        if old.get(key, "") != after.get(key, "")
    ]


def log(
    db: Session,
    user: CurrentUser,
    row: Rack | RackDevice,
    before: dict[str, str] | None,
    after: dict[str, str],
    action: str = "geaendert",
) -> None:
    """Verlauf; ohne Änderung kein Eintrag."""
    changes = changes_of(before, after)
    if before is not None and not changes:
        return
    db.add(
        RackHistory(
            rack_id=row.id if isinstance(row, Rack) else None,
            device_id=row.id if isinstance(row, RackDevice) else None,
            action="angelegt" if before is None else action,
            changes=changes,
            by=user.display_name[:200],
            by_id=user.user_id,
        )
    )


# Kabel und feste Leitungen im Verlauf eines Geräts: Einträge, die auch entstehen, wenn
# jemand nur das andere Ende pflegt
CABLES = "kabel"
# Von selbst übernommene VLANs; auch sie verdrängen nichts anderes
READ = "gelesen"
HISTORY_ROWS = 200


def history(db: Session, row: Rack | RackDevice) -> list[HistoryOut]:
    """Die neuesten Einträge. Kabel und Gelesenes zählen für sich, damit sie die übrigen nicht
    verdrängen."""
    column = RackHistory.rack_id if isinstance(row, Rack) else RackHistory.device_id
    rows = [
        item
        for kind in (
            RackHistory.action.not_in((CABLES, READ)),
            RackHistory.action == CABLES,
            RackHistory.action == READ,
        )
        for item in db.scalars(
            select(RackHistory)
            .where(column == row.id, kind)
            .order_by(RackHistory.at.desc(), RackHistory.id.desc())
            .limit(HISTORY_ROWS)
        )
    ]
    rows.sort(key=lambda item: (item.at, item.id), reverse=True)
    oids = user_oids(db, [item.by_id for item in rows])
    return [
        HistoryOut(
            at=item.at,
            action="geaendert" if item.action == CABLES else item.action,
            changes=[HistoryChange(**change) for change in item.changes or []],
            by=item.by,
            by_oid=oid_of(oids, item.by_id),
            read_from=item.read_from,
        )
        for item in rows
    ]


def touch(row: Rack | RackDevice, user: CurrentUser) -> None:
    row.updated_by = user.display_name[:200]
    row.updated_by_id = user.user_id


# Freitext steht im Audit-Log nur mit seiner Länge
FREE_TEXT = "Notiz"


def audit_values(values: dict[str, str]) -> dict[str, Any]:
    out: dict[str, Any] = {key: value for key, value in values.items() if key != FREE_TEXT}
    out["notiz_zeichen"] = len(values.get(FREE_TEXT, ""))
    return out


def audit(
    db: Session,
    user: CurrentUser,
    ip: str | None,
    action: str,
    object_type: str,
    object_id: int | str,
    details: dict[str, Any],
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=action,
        user_id=user.user_id,
        object_type=object_type,
        object_id=str(object_id),
        ip=ip,
        details=details,
    )


def request_ip(request: Request) -> str | None:
    return client_ip(request)


class InArea(Protocol):
    @property
    def area_id(self) -> int | None: ...


def area_ids(ends: Iterable[InArea]) -> list[int]:
    """Bereiche der Geräte an beiden Enden, jeder einmal"""
    return sorted({end.area_id for end in ends if end.area_id is not None})


def refs(names: dict[int, str]) -> list[Ref]:
    return [Ref(id=key, name=name) for key, name in names.items()]
