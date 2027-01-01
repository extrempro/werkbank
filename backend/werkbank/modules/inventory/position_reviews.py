"""Vorgänge „Zusammenführung prüfen“ aus dem Zusammenlegen der Stellenpläne (Migration 0139).

Für IT-Bestand und Lizenzverwaltung (Rollen Bestand.Editor oder Lizenzen.Verwaltung). Arten und
was man tun kann (der Server bietet je Vorgang nur die passenden Aktionen an):

- „gleiche_person“ und „verknuepfung“: zwei Stellen zu einer zusammenführen (eine bleibt, Geräte,
  Arbeitsplätze, Ausgaben, Pakete und Verlauf der anderen wandern mit) oder bewusst so lassen.
- „kostenstelle“: Abteilung wählen, auf Wunsch die Kostenstelle dafür merken. Gilt für alle
  offenen Vorgänge mit derselben Kostenstelle. Hängt keine Stelle mehr dran, ist der Vorgang
  erledigt; die Kostenstelle fragt der nächste Abgleich mit der Personalliste ab.
- „kontingente“: die neu angelegte Abteilung umbenennen oder die Kontingente einer vorhandenen
  Abteilung geben.

„Bewusst so lassen“ braucht einen Grund. Gelöscht wird nur die Stelle, die beim Zusammenführen
in der anderen aufgeht.
"""

from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import cast, delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskItem
from werkbank.core.xlsx import XLSX_TYPE, Cell, Sheet, workbook
from werkbank.modules.inventory.api import _audit, single_line
from werkbank.modules.inventory.departments import alias_key
from werkbank.modules.inventory.duplicates import (
    KIND_DUPLICATE,
    REASON_ACCOUNTS,
    REASON_MIXED,
    REASON_SIMILAR,
    REASON_TEXT,
    create_reviews,
)
from werkbank.modules.inventory.entries import holder_name
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryDepartmentAlias,
    InventoryEntry,
    InventoryEvent,
    InventoryHardware,
    InventoryIssue,
    InventoryPosition,
    InventoryPositionReview,
    InventoryReturnItem,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.person_change import lock_changes, named, undecided
from werkbank.modules.inventory.personnel_list import KEEP
from werkbank.modules.inventory.staff import add_staff_event
from werkbank.modules.inventory.successions import running
from werkbank.modules.licensing.importer import normalize
from werkbank.modules.licensing.models import (
    LicCase,
    LicPosition,
    LicPositionEvent,
    LicQuota,
)

router = APIRouter(prefix="/api/stellenplan/reviews")

Editor = Annotated[CurrentUser, Depends(require_roles(Role.INVENTORY_EDITOR, Role.LICENSE_MANAGER))]
ReviewId = Annotated[int, Path(ge=1, le=2_147_483_647)]

KIND_PERSON = "gleiche_person"
KIND_COST = "kostenstelle"
KIND_QUOTAS = "kontingente"
KIND_LINK = "verknuepfung"
KIND_LABELS = {
    KIND_DUPLICATE: "Doppelte Stelle",
    KIND_PERSON: "Gleiche Person auf mehreren Stellen",
    KIND_COST: "Kostenstelle ohne Abteilung",
    KIND_QUOTAS: "Kontingente ohne Abteilung",
    KIND_LINK: "Verknüpfung widerspricht der Person",
}
NOTE_MAX = 500


class PositionRef(BaseModel):
    id: int
    number: str
    name: str
    department: str
    person_oid: str | None
    person_name: str
    person_text: str
    staff_group: str
    hardware: int
    workplaces: int
    # Lizenz-Teil: ID in der Lizenzverwaltung und geplante Pakete
    license_id: int | None
    packages: list[str]


class ActionOut(BaseModel):
    # zusammenfuehren, abteilung, umbenennen, kontingente, lassen
    action: str
    label: str


class ReviewOut(BaseModel):
    id: int
    kind: str
    kind_label: str
    status: str
    # Was nicht stimmt, in einem Satz
    summary: str
    positions: list[PositionRef]
    department_id: int | None
    department: str
    detail: dict[str, object]
    actions: list[ActionOut]
    # Kostenstelle: weitere offene Vorgänge mit derselben Kostenstelle (entscheiden mit)
    same_cost: int = 0
    created_at: datetime
    closed_at: datetime | None
    closed_by: str
    resolution: str


class ReviewListOut(BaseModel):
    items: list[ReviewOut]
    open_counts: dict[str, int]


DUPLICATE_TEXTS = {
    REASON_MIXED: "einmal mit Konto in Entra, einmal nur als Name",
    REASON_TEXT: "als Name ohne Konto, auch mit vertauschtem Vor- und Nachnamen",
    REASON_ACCOUNTS: "mit verschiedenen Konten in Entra; beim Zusammenführen bleibt das Konto "
    "der Stelle, die du behältst",
}


def _summary(row: InventoryPositionReview, refs: list[PositionRef], dept: str) -> str:
    detail = row.detail or {}
    if row.kind == KIND_DUPLICATE and detail.get("grund") == REASON_SIMILAR:
        names = detail.get("namen")
        spelled = (
            " und ".join(f"„{name}“" for name in names)
            if isinstance(names, list) and len(names) >= 2
            else "Zwei Namen"
        )
        return (
            f"{spelled} sind vermutlich dieselbe Person: Ein Name enthält den anderen, "
            "etwa mit weiterem Vornamen oder Doppelnamen. Prüf, ob es wirklich dieselbe ist."
        )
    if row.kind == KIND_DUPLICATE:
        person = str(detail.get("person", "")) or "Eine Person"
        how = DUPLICATE_TEXTS.get(str(detail.get("grund", "")), "mit demselben Konto")
        return f"{person} steht vermutlich doppelt auf {len(refs)} Stellen, {how}."
    if row.kind == KIND_PERSON:
        person = str(detail.get("person", "")) or "Eine Person"
        return f"{person} steht auf {len(refs)} Stellen. Meist ist es eine Stelle."
    if row.kind == KIND_COST:
        cost = str(detail.get("kostenstelle") or detail.get("abteilung") or "")
        return f"Die Kostenstelle „{cost}“ passt zu keiner Abteilung."
    if row.kind == KIND_QUOTAS:
        org = str(detail.get("organisation", ""))
        return (
            f"Die Kontingente der früheren Organisation „{org}“ hängen jetzt an der neu "
            f"angelegten Abteilung „{dept}“."
        )
    if detail.get("grund") == "mehrfach":
        return "Mehrere Stellen der Lizenzverwaltung waren mit derselben Stelle verknüpft."
    return "Die verknüpften Stellen nennen verschiedene Personen."


def _actions(row: InventoryPositionReview, refs: list[PositionRef]) -> list[ActionOut]:
    if row.status != "offen":
        return []
    result: list[ActionOut] = []
    if row.kind in (KIND_PERSON, KIND_LINK, KIND_DUPLICATE) and len(refs) >= 2:
        result.append(ActionOut(action="zusammenfuehren", label="Zusammenführen"))
    if row.kind == KIND_COST and _cost_key(row) and refs:
        # Nur mit Stelle; ohne Stelle fragt der Abgleich mit der Personalliste die Kostenstelle ab
        result.append(ActionOut(action="abteilung", label="Abteilung wählen"))
    if row.kind == KIND_QUOTAS and row.department_id is not None:
        result.append(ActionOut(action="umbenennen", label="Abteilung umbenennen"))
        result.append(ActionOut(action="kontingente", label="Andere Abteilung wählen"))
    result.append(ActionOut(action="lassen", label="Bewusst so lassen"))
    return result


def _refs(db: Session, ids: set[int]) -> dict[int, PositionRef]:
    if not ids:
        return {}
    rows = list(db.scalars(select(InventoryPosition).where(InventoryPosition.id.in_(ids))))
    names = dict(db.execute(select(InventoryDepartment.id, InventoryDepartment.name)).all())
    lic = {
        row.inventory_position_id: row
        for row in db.scalars(select(LicPosition).where(LicPosition.inventory_position_id.in_(ids)))
    }

    def counts(column: object) -> dict[int, int]:
        return dict(
            db.execute(
                select(column, func.count())  # type: ignore[call-overload]
                .where(column.in_(ids))  # type: ignore[attr-defined]
                .group_by(column)
            ).all()
        )

    hardware = counts(InventoryHardware.position_id)
    workplaces = counts(InventoryWorkplacePosition.position_id)
    return {
        row.id: PositionRef(
            id=row.id,
            number=row.number,
            name=row.name,
            department=names.get(row.department_id or 0, ""),
            person_oid=row.person_oid,
            person_name=row.person_name,
            person_text=row.person_text,
            staff_group=row.staff_group,
            hardware=hardware.get(row.id, 0),
            workplaces=workplaces.get(row.id, 0),
            license_id=lic[row.id].id if row.id in lic else None,
            packages=[pack.name for pack in lic[row.id].packages] if row.id in lic else [],
        )
        for row in rows
    }


def _cost_name(row: InventoryPositionReview) -> str:
    detail = row.detail or {}
    return str(detail.get("kostenstelle") or detail.get("abteilung") or "")


def _cost_key(row: InventoryPositionReview) -> str:
    return alias_key(normalize(_cost_name(row)))


def _open_cost_reviews(db: Session) -> dict[str, list[InventoryPositionReview]]:
    """Offene Vorgänge „Kostenstelle ohne Abteilung“, nach Kostenstelle."""
    groups: dict[str, list[InventoryPositionReview]] = {}
    for row in db.scalars(
        select(InventoryPositionReview)
        .where(
            InventoryPositionReview.kind == KIND_COST,
            InventoryPositionReview.status == "offen",
        )
        .order_by(InventoryPositionReview.id)
    ):
        key = _cost_key(row)
        if key:
            groups.setdefault(key, []).append(row)
    return groups


COST_GONE = "Keine Stelle mehr; die Kostenstelle fragt der nächste Abgleich ab"


def forget_positions(db: Session, position_ids: list[int], user_name: str) -> None:
    """Vor dem Löschen von Stellen: aus den Vorgängen nehmen. Ein offener Vorgang, dem dadurch
    die Stellen ausgehen (beim Zusammenführen: weniger als zwei), ist erledigt. Das gilt auch für
    Kostenstellen: ohne Stelle fragt der nächste Abgleich die Kostenstelle ab. Kontingente
    hängen an der Abteilung und bleiben offen. Konten, die nicht mehr unter „Konten ohne Stelle“
    stehen, lassen die Stelle als Zuständige los."""
    gone = set(position_ids)
    if not gone:
        return
    # Spät importiert: hängt selbst an den Stellen
    from werkbank.modules.responsibilities.positions import release_accounts

    release_accounts(db, gone, user_name)
    now = datetime.now(UTC)
    # Nur betroffene Vorgänge, gesperrt in fester Reihenfolge: erst Vorgänge, dann Stellen
    # (wie beim Entscheiden), damit gleichzeitiges Löschen und Entscheiden nicht verklemmt
    touched = or_(
        *(InventoryPositionReview.position_ids.contains(cast([pid], JSONB)) for pid in sorted(gone))
    )
    for row in db.scalars(
        select(InventoryPositionReview)
        .where(touched)
        .order_by(InventoryPositionReview.id)
        .with_for_update()
    ):
        ids = list(row.position_ids or [])
        if not gone.intersection(ids):
            continue
        row.position_ids = [pid for pid in ids if pid not in gone]
        if row.status != "offen" or row.kind == KIND_QUOTAS:
            continue
        needed = 2 if row.kind in (KIND_PERSON, KIND_LINK, KIND_DUPLICATE) else 1
        if len(row.position_ids) < needed:
            row.status = "erledigt"
            row.closed_at = now
            row.closed_by = user_name[:200]
            row.resolution = COST_GONE if row.kind == KIND_COST else "Stelle gelöscht"


def reviews_out(db: Session, rows: list[InventoryPositionReview]) -> list[ReviewOut]:
    refs = _refs(db, {pid for row in rows for pid in row.position_ids or []})
    cost_groups = _open_cost_reviews(db) if any(r.kind == KIND_COST for r in rows) else {}
    names = dict(db.execute(select(InventoryDepartment.id, InventoryDepartment.name)).all())
    result: list[ReviewOut] = []
    for row in rows:
        mine = [refs[pid] for pid in row.position_ids or [] if pid in refs]
        dept = names.get(row.department_id or 0, "")
        result.append(
            ReviewOut(
                id=row.id,
                kind=row.kind,
                kind_label=KIND_LABELS.get(row.kind, row.kind),
                status=row.status,
                summary=_summary(row, mine, dept),
                positions=mine,
                department_id=row.department_id,
                department=dept,
                detail=dict(row.detail or {}),
                actions=_actions(row, mine),
                same_cost=max(len(cost_groups.get(_cost_key(row), [])) - 1, 0)
                if row.kind == KIND_COST and row.status == "offen"
                else 0,
                created_at=row.created_at,
                closed_at=row.closed_at,
                closed_by=row.closed_by,
                resolution=row.resolution,
            )
        )
    return result


StatusQuery = Annotated[Literal["offen", "erledigt", "alle"], Query()]


def _query(db: Session, state: str, ids: list[int] | None = None) -> list[InventoryPositionReview]:
    query = select(InventoryPositionReview).order_by(
        InventoryPositionReview.kind, InventoryPositionReview.id
    )
    if state == "offen":
        query = query.where(InventoryPositionReview.status == "offen")
    elif state == "erledigt":
        query = query.where(InventoryPositionReview.status != "offen")
    if ids is not None:
        query = query.where(InventoryPositionReview.id.in_(set(ids)))
    return list(db.scalars(query))


def open_count(db: Session) -> int:
    return int(
        db.scalar(select(func.count()).where(InventoryPositionReview.status == "offen")) or 0
    )


class DepartmentRef(BaseModel):
    id: int
    name: str


@router.get("/departments")
def list_departments(user: Editor, db: DbDep) -> list[DepartmentRef]:
    """Abteilungen zur Auswahl im Vorgang (für beide Bereiche)."""
    return [
        DepartmentRef(id=row.id, name=row.name)
        for row in db.scalars(select(InventoryDepartment).order_by(InventoryDepartment.name))
    ]


class FoundOut(BaseModel):
    created: int


@router.post("/doppelte")
def search_duplicates(request: Request, user: Editor, db: DbDep) -> FoundOut:
    """Sucht doppelte Stellen und legt für neue Funde Vorgänge an."""
    created = create_reviews(db)
    _audit(db, request, user, "stellenplan_doppelte_gesucht", "pruefung", 0, {"neu": created})
    db.commit()
    return FoundOut(created=created)


@router.get("")
def list_reviews(user: Editor, db: DbDep, status: StatusQuery = "offen") -> ReviewListOut:
    counts: dict[str, int] = {}
    for kind in db.scalars(
        select(InventoryPositionReview.kind).where(InventoryPositionReview.status == "offen")
    ):
        counts[kind] = counts.get(kind, 0) + 1
    return ReviewListOut(items=reviews_out(db, _query(db, status)), open_counts=counts)


def _open(db: Session, review_id: int, action: str) -> tuple[InventoryPositionReview, ReviewOut]:
    row = db.get(InventoryPositionReview, review_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Diesen Vorgang gibt es nicht.")
    if row.status != "offen":
        raise HTTPException(status_code=409, detail="Der Vorgang ist schon entschieden.")
    out = reviews_out(db, [row])[0]
    if action not in {item.action for item in out.actions}:
        raise HTTPException(status_code=422, detail="Das passt nicht zu diesem Vorgang.")
    return row, out


def _close(
    db: Session,
    request: Request,
    user: CurrentUser,
    row: InventoryPositionReview,
    status_: str,
    resolution: str,
    action: str,
) -> ReviewOut:
    row.status = status_
    row.closed_at = datetime.now(UTC)
    row.closed_by = user.display_name[:200]
    row.resolution = resolution[:300]
    _audit(db, request, user, f"stellenplan_{action}", "pruefung", row.id, {"art": row.kind})
    db.commit()
    return reviews_out(db, [row])[0]


def _department(db: Session, department_id: int) -> InventoryDepartment:
    dept = db.get(InventoryDepartment, department_id, with_for_update=KEEP)
    if dept is None:
        raise HTTPException(status_code=422, detail="Diese Abteilung gibt es nicht.")
    return dept


# --- Zusammenführen ---------------------------------------------------------------------------


class MergeIn(BaseModel):
    keep_id: int = Field(ge=1)
    merge_id: int = Field(ge=1)


def open_entries(db: Session, position_ids: list[int]) -> list[int]:
    """Offene Eintritte an diesen Stellen; je Stelle ist höchstens einer erlaubt."""
    return list(
        db.scalars(
            select(InventoryEntry.id).where(
                InventoryEntry.position_id.in_(position_ids), InventoryEntry.state == "offen"
            )
        )
    )


def merge_positions(
    db: Session, user: CurrentUser, keep: InventoryPosition, other: InventoryPosition
) -> list[str]:
    """Führt ``other`` in ``keep`` zusammen und löscht ``other``. Liefert Hinweise."""
    hints: list[str] = []
    # Ein Konto in Entra geht vor einem Namen ohne Konto; zwei Konten: das der bleibenden Stelle
    if (not keep.person_oid and other.person_oid) or (not keep.person_oid and not keep.person_text):
        keep.person_oid, keep.person_name, keep.person_upn = (
            other.person_oid,
            other.person_name,
            other.person_upn,
        )
        keep.person_text = "" if other.person_oid else other.person_text
    elif keep.person_oid and other.person_oid and keep.person_oid != other.person_oid:
        hints.append(f"Das Konto {other.person_upn or other.person_name} entfällt an der Stelle.")
    keep.outside_list = keep.outside_list or other.outside_list
    if other.listed_at and (keep.listed_at is None or other.listed_at > keep.listed_at):
        keep.listed_at = other.listed_at
    if keep.department_id is None:
        keep.department_id = other.department_id
    if not keep.staff_group:
        keep.staff_group = other.staff_group
    if other.note.strip() and other.note.strip() != keep.note.strip():
        keep.note = f"{keep.note} · {other.note}".strip(" ·")[:NOTE_MAX]
    # IT-Bestand: Geräte, Ausgaben, Rückgaben, Eintritte, Verlauf, Arbeitsplätze wandern mit
    for model in (
        InventoryHardware,
        InventoryIssue,
        InventoryReturnItem,
        InventoryEvent,
        InventoryEntry,
    ):
        db.execute(update(model).where(model.position_id == other.id).values(position_id=keep.id))
    shared = set(
        db.scalars(
            select(InventoryWorkplacePosition.workplace_id).where(
                InventoryWorkplacePosition.position_id == keep.id
            )
        )
    )
    db.execute(
        delete(InventoryWorkplacePosition).where(
            InventoryWorkplacePosition.position_id == other.id,
            InventoryWorkplacePosition.workplace_id.in_(shared),
        )
    )
    db.execute(
        update(InventoryWorkplacePosition)
        .where(InventoryWorkplacePosition.position_id == other.id)
        .values(position_id=keep.id)
    )
    # Lizenzverwaltung: Pakete vereinen (ein Basispaket bleibt), Gruppe, Vorgänge, Verlauf
    keep_lic = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == keep.id))
    other_lic = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == other.id))
    if keep_lic is not None and other_lic is not None:
        packs = {pack.id: pack for pack in keep_lic.packages}
        has_basis = any(pack.kind == "basis" for pack in packs.values())
        for pack in other_lic.packages:
            if pack.id in packs:
                continue
            if pack.kind == "basis" and has_basis:
                hints.append(f"Basispaket „{pack.name}“ der anderen Stelle entfällt.")
                continue
            packs[pack.id] = pack
            has_basis = has_basis or pack.kind == "basis"
        keep_lic.packages = sorted(packs.values(), key=lambda pack: pack.id)
        if not keep_lic.group_label:
            keep_lic.group_label = other_lic.group_label
        db.execute(
            update(LicCase)
            .where(LicCase.position_id == other_lic.id, LicCase.status != "offen")
            .values(position_id=keep_lic.id)
        )
        db.execute(
            update(LicPositionEvent)
            .where(LicPositionEvent.position_id == other_lic.id)
            .values(position_id=keep_lic.id)
        )
        db.add(
            LicPositionEvent(
                position_id=keep_lic.id,
                user_name=user.display_name[:200],
                text=f"Mit Stelle {other.number} zusammengeführt",
            )
        )
    # Zuständigkeiten wandern mit (Doppelte in derselben Rolle fallen weg)
    from werkbank.modules.responsibilities.positions import move_entries
    from werkbank.modules.responsibilities.service import move_position

    move_position(db, other.id, keep.id)
    move_entries(db, user, other, keep)
    # Netze, für die die Stelle zuständig ist
    from werkbank.modules.network.subnets import move_position as move_networks

    move_networks(db, user, other.id, keep.id)
    from werkbank.modules.racks.bulk_api import move_position as move_racks

    move_racks(db, user, other.id, keep.id)
    add_staff_event(db, user, f"Mit Stelle {other.number} zusammengeführt", position_id=keep.id)
    db.flush()
    db.delete(other)
    return hints


@router.post("/{review_id}/zusammenfuehren")
def merge(
    request: Request, review_id: ReviewId, body: MergeIn, user: Editor, db: DbDep
) -> ReviewOut:
    """Zwei Stellen des Vorgangs zu einer machen: ``keep_id`` bleibt, ``merge_id`` geht auf."""
    from werkbank.modules.network.ips import lock_nets
    from werkbank.modules.racks.common import lock_racks

    lock_changes(db)
    # Vor den Zeilen von Stellen und Geräten, wie beim Ändern von Netzen und Racks
    lock_nets(db)
    lock_racks(db)
    row, out = _open(db, review_id, "zusammenfuehren")
    ids = {ref.id for ref in out.positions}
    if body.keep_id == body.merge_id or not {body.keep_id, body.merge_id} <= ids:
        raise HTTPException(status_code=422, detail="Wähle zwei Stellen aus diesem Vorgang.")
    keep = db.get(InventoryPosition, body.keep_id, with_for_update=True)
    other = db.get(InventoryPosition, body.merge_id, with_for_update=True)
    if keep is None or other is None:  # pragma: no cover - oben geprüft
        raise HTTPException(status_code=404, detail="Die Stelle gibt es nicht mehr.")
    different = keep.person_oid and other.person_oid and keep.person_oid != other.person_oid
    if different and row.kind == KIND_PERSON:
        raise HTTPException(status_code=422, detail="Die Stellen nennen verschiedene Personen.")
    if different and (names := undecided(db, [other], []).get(other.id)):
        # Diese Person verlöre ihre Stelle; über ihre Geräte entscheidet man an der Stelle
        raise HTTPException(
            status_code=409,
            detail=f"An {other.number} hängen noch Geräte von {other.person_name}: "
            f"{named(names)}. Nimm die Person zuerst dort von der Stelle.",
        )
    holders = {holder_name(keep), holder_name(other)} - {""}
    if (different or len(holders) > 1) and running(db, [keep.id, other.id]):
        # Die neue Person löste sonst jemand anderen ab, als im Eintritt steht
        raise HTTPException(
            status_code=409,
            detail="An einer der Stellen läuft eine Nachfolge, und dort stehen verschiedene "
            "Personen. Schließ zuerst den Eintritt ab.",
        )
    if len(open_entries(db, [keep.id, other.id])) > 1:
        raise HTTPException(
            status_code=409,
            detail="Auf beide Stellen wartet ein offener Eintritt. Schließ zuerst einen davon.",
        )
    number = other.number
    hints = merge_positions(db, user, keep, other)
    # Andere Vorgänge, die die aufgelöste Stelle nennen, zeigen auf die bleibende
    for item in db.scalars(
        select(InventoryPositionReview).where(InventoryPositionReview.id != row.id)
    ):
        if other.id in (item.position_ids or []):
            item.position_ids = list(
                dict.fromkeys(keep.id if pid == other.id else pid for pid in item.position_ids)
            )
    resolution = f"{number} in {keep.number} zusammengeführt"
    if hints:
        resolution += ". " + " ".join(hints)
    remaining = [pid for pid in row.position_ids if pid != other.id]
    row.position_ids = remaining
    return _close(db, request, user, row, "erledigt", resolution, "zusammengefuehrt")


# --- Abteilung --------------------------------------------------------------------------------


class DepartmentIn(BaseModel):
    department_id: int = Field(ge=1, le=2_147_483_647)
    # Kostenstelle für den Abgleich mit der Personalliste merken
    remember: bool = True


def _assign_cost(
    db: Session,
    user: CurrentUser,
    rows: list[InventoryPositionReview],
    dept: InventoryDepartment,
    remember: bool,
) -> tuple[int, int]:
    """Setzt die Abteilung für die Stellen der Vorgänge, die noch keine Abteilung haben (eine
    andere Abteilung bleibt), merkt die Kostenstellen und schließt die Vorgänge.
    Liefert (Vorgänge, geänderte Stellen)."""
    now = datetime.now(UTC)
    changed = 0
    seen_keys: set[str] = set()
    ids = {pid for row in rows for pid in row.position_ids or []}
    # Erst Vorgänge (Aufrufer), dann Stellen sperren: dieselbe Reihenfolge wie beim Löschen
    positions = (
        {
            p.id: p
            for p in db.scalars(
                select(InventoryPosition)
                .where(InventoryPosition.id.in_(ids))
                .order_by(InventoryPosition.id)
                .with_for_update()
            )
        }
        if ids
        else {}
    )
    for row in rows:
        for pid in row.position_ids or []:
            position = positions.get(pid)
            if position is not None and position.department_id is None:
                position.department_id = dept.id
                changed += 1
                add_staff_event(db, user, f"Abteilung: {dept.name} (Kostenstelle)", position_id=pid)
        key = _cost_key(row)
        if remember and key and key not in seen_keys and key != normalize(dept.name):
            seen_keys.add(key)
            # Upsert: der Abgleich mit der Personalliste kann denselben Schlüssel schreiben
            values = {
                "key": key,
                "list_name": _cost_name(row)[:200],
                "department_id": dept.id,
                "created_by": user.display_name[:200],
            }
            db.execute(
                pg_insert(InventoryDepartmentAlias)
                .values(**values)
                .on_conflict_do_update(
                    index_elements=[InventoryDepartmentAlias.key],
                    set_={k: v for k, v in values.items() if k != "key"},
                )
            )
        row.status = "erledigt"
        row.closed_at = now
        row.closed_by = user.display_name[:200]
        row.resolution = (
            f"Abteilung „{dept.name}“ gesetzt" + (" und Kostenstelle gemerkt" if remember else "")
        )[:300]
    return len(rows), changed


@router.post("/{review_id}/abteilung")
def set_department(
    request: Request, review_id: ReviewId, body: DepartmentIn, user: Editor, db: DbDep
) -> ReviewOut:
    """Abteilung für die Kostenstelle: gilt für alle offenen Vorgänge mit derselben
    Kostenstelle."""
    row, _ = _open(db, review_id, "abteilung")
    dept = _department(db, body.department_id)
    group = _open_cost_reviews(db).get(_cost_key(row), [row])
    for item in group:
        db.refresh(item, with_for_update=True)
    group = [item for item in group if item.status == "offen"]
    if row not in group:
        raise HTTPException(status_code=409, detail="Der Vorgang ist schon entschieden.")
    _count, changed = _assign_cost(db, user, group, dept, body.remember)
    _audit(
        db,
        request,
        user,
        "stellenplan_abteilung",
        "pruefung",
        row.id,
        {
            "art": row.kind,
            "vorgaenge": [item.id for item in group],
            "stellen": changed,
            "abteilung": dept.id,
            "kostenstelle": _cost_key(row),
            "gemerkt": body.remember,
        },
    )
    db.commit()
    return reviews_out(db, [row])[0]


class RenameIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)

    @field_validator("name")
    @classmethod
    def plain(cls, value: str) -> str:
        value = single_line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value


@router.post("/{review_id}/umbenennen")
def rename_department(
    request: Request, review_id: ReviewId, body: RenameIn, user: Editor, db: DbDep
) -> ReviewOut:
    row, _ = _open(db, review_id, "umbenennen")
    dept = _department(db, row.department_id or 0)
    clash = db.scalar(
        select(InventoryDepartment.id).where(
            func.lower(InventoryDepartment.name) == body.name.lower(),
            InventoryDepartment.id != dept.id,
        )
    )
    if clash:
        raise HTTPException(
            status_code=409,
            detail="Diese Abteilung gibt es schon. Wähle „Andere Abteilung wählen“.",
        )
    old = dept.name
    dept.name = body.name
    return _close(
        db,
        request,
        user,
        row,
        "erledigt",
        f"Abteilung „{old}“ in „{body.name}“ umbenannt",
        "umbenannt",
    )


@router.post("/{review_id}/kontingente")
def move_quotas(
    request: Request, review_id: ReviewId, body: DepartmentIn, user: Editor, db: DbDep
) -> ReviewOut:
    """Kontingente der neu angelegten Abteilung einer vorhandenen geben (die Abteilung bleibt)."""
    row, _ = _open(db, review_id, "kontingente")
    dept = _department(db, body.department_id)
    if dept.id == row.department_id:
        raise HTTPException(status_code=422, detail="Wähle eine andere Abteilung.")
    quotas = list(db.scalars(select(LicQuota).where(LicQuota.department_id == row.department_id)))
    for quota in quotas:
        quota.department_id = dept.id
    moved = len(quotas)
    return _close(
        db,
        request,
        user,
        row,
        "erledigt",
        f"{moved} Kontingent(e) an „{dept.name}“ gegeben",
        "kontingente",
    )


# --- Bewusst so lassen ------------------------------------------------------------------------


class ReasonIn(BaseModel):
    reason: str = Field(min_length=3, max_length=300)

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        value = single_line(value)
        if len(value) < 3:
            raise ValueError("Bitte einen Grund angeben")
        return value


@router.post("/{review_id}/lassen")
def keep_as_is(
    request: Request, review_id: ReviewId, body: ReasonIn, user: Editor, db: DbDep
) -> ReviewOut:
    row, _ = _open(db, review_id, "lassen")
    return _close(db, request, user, row, "gelassen", body.reason, "gelassen")


@router.post("/{review_id}/oeffnen")
def reopen(request: Request, review_id: ReviewId, user: Editor, db: DbDep) -> ReviewOut:
    row = db.get(InventoryPositionReview, review_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Diesen Vorgang gibt es nicht.")
    if row.status != "gelassen":
        raise HTTPException(status_code=409, detail="Nur bewusst gelassene Vorgänge.")
    db.refresh(row, with_for_update=True)
    if row.status != "gelassen":
        raise HTTPException(status_code=409, detail="Nur bewusst gelassene Vorgänge.")
    if row.kind == KIND_COST and not _refs(db, set(row.position_ids or [])):
        # Kostenstelle ohne Stelle: nichts mehr zu entscheiden, erledigt statt offen ohne Aktion
        row.status = "erledigt"
        row.closed_at = datetime.now(UTC)
        row.closed_by = user.display_name[:200]
        row.resolution = COST_GONE
        action = "stellenplan_erledigt"
    else:
        row.status = "offen"
        row.closed_at = None
        row.closed_by = ""
        row.resolution = ""
        action = "stellenplan_geoeffnet"
    _audit(db, request, user, action, "pruefung", row.id, {"art": row.kind})
    db.commit()
    return reviews_out(db, [row])[0]


class BulkKeep(BaseModel):
    ids: list[Annotated[int, Field(ge=1, le=2_147_483_647)]] = Field(
        min_length=1, max_length=MAX_IDS
    )
    # „lassen“: bewusst so lassen (mit Grund); „abteilung“: Kostenstellen einer Abteilung zuordnen
    action: Literal["lassen", "abteilung"] = "lassen"
    reason: str = Field(default="", max_length=300)
    department_id: int | None = Field(default=None, ge=1, le=2_147_483_647)
    remember: bool = True

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)

    @model_validator(mode="after")
    def complete(self) -> BulkKeep:
        if self.action == "lassen" and len(self.reason) < 3:
            raise ValueError("Bitte gib einen Grund an (mindestens drei Zeichen).")
        if self.action == "abteilung" and self.department_id is None:
            raise ValueError("Bitte wähle eine Abteilung.")
        return self


def _bulk_plan(db: Session, body: BulkKeep) -> tuple[Plan, list[InventoryPositionReview]]:
    rows = _query(db, "alle", body.ids)
    if len(rows) != len(set(body.ids)):
        raise HTTPException(status_code=422, detail="Nicht alle Vorgänge gibt es noch.")
    dept = _department(db, body.department_id) if body.department_id else None
    if body.action == "abteilung":
        # Eine Kostenstelle entscheidet man einmal: weitere offene Vorgänge derselben
        # Kostenstelle kommen mit (wie beim einzelnen Vorgang)
        groups = _open_cost_reviews(db)
        chosen_ids = {row.id for row in rows}
        for row in list(rows):
            if row.kind == KIND_COST and row.status == "offen":
                for other in groups.get(_cost_key(row), []):
                    if other.id not in chosen_ids:
                        chosen_ids.add(other.id)
                        rows.append(other)
    refs = _refs(db, {pid for row in rows for pid in row.position_ids or []})
    plan = Plan()
    for row in rows:
        label = KIND_LABELS.get(row.kind, row.kind)
        if body.action == "abteilung":
            if row.status != "offen":
                plan.add_blocked(row.id, "schon entschieden")
            elif row.kind != KIND_COST or not _cost_key(row):
                plan.add_blocked(row.id, "betrifft keine Kostenstelle")
            elif not any(pid in refs for pid in row.position_ids or []):
                plan.add_blocked(row.id, "keine Stelle mehr")
            else:
                mine = [refs[pid] for pid in row.position_ids or [] if pid in refs]
                free = [ref for ref in mine if not ref.department]
                taken = sorted({ref.department for ref in mine if ref.department})
                parts = [f"{len(free)} ohne Abteilung" if free else ""]
                parts.append(f"bleibt: {', '.join(taken)}" if taken else "")
                before = ", ".join(p for p in parts if p)
                after = dept.name if dept and free else "Kostenstelle gemerkt"
                plan.add_change(row.id, _cost_name(row), before, after)
        elif row.status == "gelassen":
            plan.same.append(row.id)
        elif row.status != "offen":
            plan.add_blocked(row.id, "schon entschieden")
        else:
            plan.add_change(row.id, label, "offen", "bewusst so gelassen")
    return plan, rows


@router.post("/bulk/preview")
def bulk_preview(body: BulkKeep, user: Editor, db: DbDep) -> BulkPreview:
    plan, rows = _bulk_plan(db, body)
    return plan.preview(len(rows))


@router.post("/bulk/apply")
def bulk_apply(request: Request, body: BulkKeep, user: Editor, db: DbDep) -> BulkResult:
    plan, rows = _bulk_plan(db, body)
    chosen = set(plan.change)
    for row in sorted(rows, key=lambda item: item.id):
        if row.id in chosen:
            db.refresh(row, with_for_update=True)
    picked = [row for row in rows if row.id in chosen and row.status == "offen"]
    if body.action == "abteilung" and body.department_id is not None:
        dept = _department(db, body.department_id)
        _count, changed = _assign_cost(db, user, picked, dept, body.remember)
        _audit(
            db,
            request,
            user,
            "stellenplan_mehrfach_abteilung",
            "pruefung",
            0,
            {
                "vorgaenge": [row.id for row in picked],
                "stellen": changed,
                "abteilung": dept.id,
                "gemerkt": body.remember,
            },
        )
    else:
        now = datetime.now(UTC)
        for row in picked:
            row.status = "gelassen"
            row.closed_at = now
            row.closed_by = user.display_name[:200]
            row.resolution = body.reason[:300]
        _audit(
            db,
            request,
            user,
            "stellenplan_mehrfach_gelassen",
            "pruefung",
            0,
            {"vorgaenge": [row.id for row in picked]},
        )
    db.commit()
    # Gezählt wird, was wirklich geändert wurde (gleichzeitig Entschiedenes fällt heraus)
    plan.change = [row.id for row in picked]
    return plan.result()


# --- Export -----------------------------------------------------------------------------------


class ExportIn(BaseModel):
    status: Literal["offen", "erledigt", "alle"] = "offen"
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)


@router.post("/export")
def export_reviews(request: Request, body: ExportIn, user: Editor, db: DbDep) -> Response:
    rows = reviews_out(db, _query(db, "alle" if body.ids is not None else body.status, body.ids))
    table: list[list[Cell]] = [
        ["Art", "Status", "Was nicht stimmt", "Stellen", "Abteilung", "Angelegt", "Ergebnis"]
    ]
    for row in rows:
        table.append(
            [
                row.kind_label,
                row.status,
                row.summary,
                ", ".join(f"{ref.number} {ref.name}" for ref in row.positions) or None,
                row.department or None,
                row.created_at.date(),
                row.resolution or None,
            ]
        )
    _audit(db, request, user, "stellenplan_exportiert", "pruefung", 0, {"vorgaenge": len(rows)})
    db.commit()
    return Response(
        content=workbook([Sheet(name="Zusammenführung prüfen", rows=table)]),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="zusammenfuehrung.xlsx"'},
    )


def review_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Aufgabe, solange Vorgänge „Zusammenführung prüfen“ offen sind."""
    if not user.has_any_role(Role.INVENTORY_EDITOR, Role.LICENSE_MANAGER):
        return []
    count = open_count(db)
    if not count:
        return []
    inventory = user.has_any_role(Role.INVENTORY_EDITOR)
    return [
        TaskItem(
            module="IT-Bestand" if inventory else "Microsoft 365",
            area="Stellen" if inventory else "Lizenzverwaltung",
            title="Zusammenführung prüfen",
            subtitle="Stellen zusammenführen, Abteilung wählen oder so lassen",
            link="/bestand/stellen/zusammenfuehrung"
            if inventory
            else "/m365/lizenzverwaltung/zusammenfuehrung",
            count=count,
        )
    ]
