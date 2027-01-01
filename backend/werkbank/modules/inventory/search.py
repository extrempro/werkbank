"""Suche im IT-Bestand: Geräte, Stellen, Arbeitsplätze, Abteilungen und Räume."""

from sqlalchemy import case, func, select

from werkbank.core.roles import Role
from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryFloor,
    InventoryHardware,
    InventoryKind,
    InventoryMaker,
    InventoryModel,
    InventoryPosition,
    InventoryRoom,
    InventorySection,
    InventorySite,
    InventoryWorkplace,
)
from werkbank.modules.inventory.room_kinds import room_label

MODULE = "IT-Bestand"


def escape_like(value: str) -> str:
    """Platzhalter von LIKE als Text behandeln."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def former_hint(ctx: SearchContext, former: str) -> str:
    """„früher AP-017“, wenn der Suchbegriff eine frühere Nummer trifft: erklärt den Treffer."""
    words = [word.casefold() for word in ctx.words]
    hits = [number for number in former.split() if any(w in number.casefold() for w in words)]
    return f"früher {', '.join(hits)}" if hits else ""


def inventory_search(ctx: SearchContext) -> list[SearchHit]:
    """Nur für Rollen des IT-Bestands. Jede Art hat ihre eigene Grenze."""
    if not ctx.user.has_any_role(Role.INVENTORY_READER, Role.INVENTORY_EDITOR):
        return []
    return [*_hardware(ctx), *_positions(ctx), *_workplaces(ctx), *_departments(ctx), *_rooms(ctx)]


def _hardware(ctx: SearchContext) -> list[SearchHit]:
    """Geräte nach Kennungen, Art, Hersteller, Modell und Notiz."""
    rows = ctx.db.execute(
        select(InventoryHardware, InventoryKind.name)
        .join(InventoryKind, InventoryKind.id == InventoryHardware.kind_id)
        .outerjoin(InventoryModel, InventoryModel.id == InventoryHardware.model_id)
        .outerjoin(InventoryMaker, InventoryMaker.id == InventoryModel.maker_id)
        .where(
            ctx.where(
                InventoryHardware.name,
                InventoryHardware.serial,
                InventoryHardware.inventory_no,
                InventoryHardware.hostname,
                InventoryHardware.note,
                InventoryKind.name,
                InventoryModel.name,
                InventoryMaker.name,
            )
        )
        .order_by(
            ctx.order(InventoryHardware.label),
            func.lower(InventoryHardware.label),
            InventoryHardware.id,
        )
        .limit(FETCH_PER_KIND)
    ).all()
    hits: list[SearchHit] = []
    for row, kind in rows:
        parts = [kind]
        if row.label != row.name:
            parts.append(row.name)
        if row.inventory_no:
            parts.append(f"Inventurnummer {row.inventory_no}")
        if row.serial:
            parts.append(f"SN {row.serial}")
        if row.status == "ausgemustert":
            parts.append("ausgemustert")
        hits.append(
            SearchHit(
                module=MODULE,
                kind="Hardware",
                title=row.label,
                subtitle=" · ".join(parts),
                link=f"/bestand/hardware/{row.id}",
            )
        )
    return hits


def _positions(ctx: SearchContext) -> list[SearchHit]:
    """Stellen nach Nummer, Bezeichnung, Person, Abteilung, Gruppe und Notiz."""
    rows = ctx.db.scalars(
        select(InventoryPosition)
        .outerjoin(InventoryDepartment, InventoryDepartment.id == InventoryPosition.department_id)
        .where(
            ctx.where(
                InventoryPosition.number,
                InventoryPosition.former_numbers,
                InventoryPosition.name,
                InventoryPosition.person_name,
                InventoryPosition.person_upn,
                # Neben einem Konto zeigt die Seite diesen Text nicht
                case((InventoryPosition.person_oid.is_(None), InventoryPosition.person_text)),
                InventoryPosition.staff_group,
                InventoryPosition.note,
                InventoryDepartment.name,
            )
        )
        .order_by(ctx.order(InventoryPosition.name), InventoryPosition.number)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Stelle",
            title=f"{row.number} {row.name}",
            subtitle=" · ".join(
                part
                for part in (
                    (row.person_name if row.person_oid else row.person_text) or "unbesetzt",
                    former_hint(ctx, row.former_numbers),
                )
                if part
            ),
            link=f"/bestand/stellen/{row.id}",
        )
        for row in rows
    ]


def _workplaces(ctx: SearchContext) -> list[SearchHit]:
    """Arbeitsplätze nach Nummer, Name, Raum, Abteilung und Notiz."""
    rows = ctx.db.execute(
        select(InventoryWorkplace, InventoryRoom.name)
        .outerjoin(InventoryRoom, InventoryRoom.id == InventoryWorkplace.room_id)
        .outerjoin(InventoryDepartment, InventoryDepartment.id == InventoryWorkplace.department_id)
        .where(
            ctx.where(
                InventoryWorkplace.number,
                InventoryWorkplace.former_numbers,
                InventoryWorkplace.name,
                InventoryWorkplace.note,
                InventoryRoom.name,
                InventoryRoom.description,
                InventoryDepartment.name,
            )
        )
        .order_by(ctx.order(InventoryWorkplace.number), InventoryWorkplace.number)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Arbeitsplatz",
            title=" ".join(part for part in (row.number, row.name) if part),
            subtitle=" · ".join(
                part
                for part in (
                    "Pool" if row.pool else "geteilt" if row.shared else "einzeln",
                    room_label(room) if room else "",
                    former_hint(ctx, row.former_numbers),
                )
                if part
            ),
            link=f"/bestand/arbeitsplaetze/{row.id}",
        )
        for row, room in rows
    ]


def _departments(ctx: SearchContext) -> list[SearchHit]:
    """Abteilungen nach Name und Kürzel."""
    rows = ctx.db.scalars(
        select(InventoryDepartment)
        .where(ctx.where(InventoryDepartment.name, InventoryDepartment.short))
        .order_by(
            ctx.order(InventoryDepartment.name),
            func.lower(InventoryDepartment.name),
            InventoryDepartment.id,
        )
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Abteilung",
            title=row.name,
            subtitle=row.short if row.short != row.name.upper() else "",
            link=f"/bestand/abteilungen/{row.id}",
        )
        for row in rows
    ]


def _rooms(ctx: SearchContext) -> list[SearchHit]:
    """Räume nach Name, Beschreibung und Ort; der Treffer öffnet die Etage mit markiertem Raum."""
    rows = ctx.db.execute(
        select(InventoryRoom.id, InventoryRoom.name, InventoryFloor.id, InventoryFloor.name)
        .add_columns(InventorySite.name, InventoryRoom.description)
        .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        .join(InventorySite, InventorySite.id == InventorySection.site_id)
        .where(
            ctx.where(
                InventoryRoom.name,
                InventoryRoom.description,
                InventoryFloor.name,
                InventorySite.name,
            )
        )
        .order_by(ctx.order(InventoryRoom.name), func.lower(InventoryRoom.name), InventoryRoom.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Raum",
            title=room_label(name),
            subtitle=" · ".join(part for part in (description, site, floor) if part),
            link=f"/bestand/standorte/etage/{floor_id}/raum/{room_id}",
        )
        for room_id, name, floor_id, floor, site, description in rows
    ]
