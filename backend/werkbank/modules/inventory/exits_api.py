"""Austritte: Liste, Einzelheiten und die Schritte der Bereiche.

Wer IT-Bestand, Lizenzverwaltung oder Software lesen darf, sieht die Austritte, in denen sein
Bereich vorkommt. Einzelheiten (Geräte, Pakete, Nutzerlisten) gibt es nur zum eigenen Bereich;
von den anderen Teilen steht dort nur, ob sie erledigt sind. Audit ohne Namen.
"""

import unicodedata
from collections.abc import Collection
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkId
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.inventory.api import ObjectId, _audit, client_ip, single_line
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.inventory.exits import (
    DEVICES,
    EXIT_DONE,
    EXIT_NONE,
    EXIT_OPEN,
    LICENSE,
    POSITION,
    QUOTA,
    SOFTWARE,
    Found,
    evaluate,
    find,
    kept_positions,
    running,
    settle,
    state_of,
)
from werkbank.modules.inventory.issues import (
    ReturnOut,
    detach_missing,
    drop_exit_return,
    ensure_exit_return,
    exit_returns,
)
from werkbank.modules.inventory.models import (
    InventoryExit,
    InventoryExitPart,
    InventoryPosition,
)
from werkbank.modules.inventory.person_change import change_person, lock_changes
from werkbank.modules.inventory.position_links import PersonSoftware, leaving_software
from werkbank.modules.inventory.staff import position_state, record_changes
from werkbank.modules.licensing.models import LicPosition, LicQuotaMember

router = APIRouter(prefix="/api/inventory/exits")

INVENTORY = (Role.INVENTORY_READER, Role.INVENTORY_EDITOR)
LICENSES = (Role.LICENSE_READER, Role.LICENSE_MANAGER)
SOFTWARE_ROLES = (Role.SOFTWARE_READER, Role.SOFTWARE_MANAGER)
# Teil → wer Einzelheiten sieht, und wer ihn erledigt
READ: dict[str, tuple[str, ...]] = {
    POSITION: (*INVENTORY, *LICENSES),
    DEVICES: INVENTORY,
    LICENSE: LICENSES,
    QUOTA: LICENSES,
    SOFTWARE: SOFTWARE_ROLES,
}
EDIT: dict[str, tuple[str, ...]] = {
    POSITION: (Role.INVENTORY_EDITOR, Role.LICENSE_MANAGER),
    DEVICES: (Role.INVENTORY_EDITOR,),
    LICENSE: (Role.LICENSE_MANAGER,),
    QUOTA: (Role.LICENSE_MANAGER,),
    SOFTWARE: (Role.SOFTWARE_MANAGER,),
}
# Wer den ganzen Austritt schließen oder wieder öffnen darf
DECIDE = (Role.INVENTORY_EDITOR, Role.LICENSE_MANAGER)
# Hängt nur Software an der Person, sehen ihn die anderen gar nicht
DECIDE_SOFTWARE = (*DECIDE, Role.SOFTWARE_MANAGER)

Reader = Annotated[CurrentUser, Depends(require_roles(*INVENTORY, *LICENSES, *SOFTWARE_ROLES))]
PositionEditor = Annotated[CurrentUser, Depends(require_roles(*EDIT[POSITION]))]
QuotaEditor = Annotated[CurrentUser, Depends(require_roles(*EDIT[QUOTA]))]
SoftwareEditor = Annotated[CurrentUser, Depends(require_roles(*EDIT[SOFTWARE]))]
Decider = Annotated[CurrentUser, Depends(require_roles(*DECIDE_SOFTWARE))]


def allowed(user: CurrentUser, rules: dict[str, tuple[str, ...]]) -> set[str]:
    """Teile, die ``user`` nach ``rules`` sehen bzw. erledigen darf."""
    return {kind for kind, roles in rules.items() if user.has_any_role(*roles)}


def can_decide(user: CurrentUser, parts: Collection[str]) -> bool:
    return user.has_any_role(*(DECIDE_SOFTWARE if set(parts) == {SOFTWARE} else DECIDE))


class PartState(BaseModel):
    kind: str
    done: bool


class ExitSummary(BaseModel):
    id: int
    person_oid: str
    person_name: str
    person_upn: str
    reason: str
    since: datetime
    state: str
    # Grund bei „Kein Austritt“, nur für alle, die ihn eintragen dürfen
    note: str
    parts: list[PartState]
    # Etwas Offenes, das diese Person erledigen darf
    mine: bool
    closed_at: datetime | None


class ExitListOut(BaseModel):
    exits: list[ExitSummary]


class ExitPositionOut(BaseModel):
    id: int
    number: str
    name: str
    department: str
    # Farbe und Kürzel dazu
    department_ref: DepartmentRef | None
    # Nummer in der Lizenzverwaltung (Link für Lizenz-Rollen)
    license_id: int | None
    kept: bool


class ExitQuotaOut(BaseModel):
    id: int
    name: str


class ExitSoftwareOut(BaseModel):
    id: int
    name: str
    quota_name: str
    # Folgt der Gruppe: Die Liste ändert sich nur über Entra
    follows: bool


class ExitPartOut(PartState):
    visible: bool
    can_edit: bool
    done_at: datetime | None
    done_by: str


class ExitOut(ExitSummary):
    details: list[ExitPartOut]
    closed_by: str
    can_decide: bool
    positions: list[ExitPositionOut]
    returns: list[ReturnOut]
    packages: list[str]
    quotas: list[ExitQuotaOut]
    software: list[ExitSoftwareOut]


class PlaceIn(BaseModel):
    position_id: BulkId


class ReasonIn(BaseModel):
    reason: str = Field(min_length=1, max_length=300)

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        value = single_line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        if any(unicodedata.category(char) == "Cf" for char in value):
            raise ValueError("Darf keine unsichtbaren Zeichen enthalten")
        return value


def _conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=409, detail=detail)


def _summary(row: InventoryExit, parts: dict[str, bool], user: CurrentUser) -> ExitSummary:
    state = state_of(row, parts)
    can = allowed(user, EDIT)
    return ExitSummary(
        id=row.id,
        person_oid=row.person_oid,
        person_name=row.person_name,
        person_upn=row.person_upn,
        reason=row.reason,
        since=row.since,
        state=state,
        note=row.note if can_decide(user, parts) else "",
        parts=[PartState(kind=kind, done=done) for kind, done in parts.items()],
        mine=state == EXIT_OPEN and any(kind in can for kind, done in parts.items() if not done),
        closed_at=row.closed_at,
    )


def visible_exits(db: Session, user: CurrentUser) -> list[ExitSummary]:
    """Alle Austritte, in denen ein Bereich der Person vorkommt, neueste zuerst."""
    rows = db.scalars(
        select(InventoryExit).order_by(InventoryExit.since.desc(), InventoryExit.id.desc())
    ).all()
    found = find(db, {row.person_oid for row in rows if not row.over})
    can_read = allowed(user, READ)
    result = []
    for row in rows:
        parts = evaluate(row, None if row.over else found[row.person_oid])
        if can_read & set(parts):
            result.append(_summary(row, parts, user))
    return result


@router.get("")
def list_exits(user: Reader, db: DbDep) -> ExitListOut:
    """Offene und (12 Monate lang) geschlossene; die Oberfläche sucht und filtert."""
    return ExitListOut(exits=visible_exits(db, user))


def _load(db: Session, exit_id: int, user: CurrentUser) -> InventoryExit:
    row = db.get(InventoryExit, exit_id, populate_existing=True)
    if row is not None:
        found = None if row.over else find(db, [row.person_oid])[row.person_oid]
        if allowed(user, READ) & set(evaluate(row, found)):
            return row
    raise HTTPException(status_code=404, detail="Diesen Austritt gibt es nicht.")


def _positions(db: Session, row: InventoryExit, found: Found) -> list[ExitPositionOut]:
    if not found.positions:
        return []
    departments = department_refs(db)
    licenses = dict(
        db.execute(
            select(LicPosition.inventory_position_id, LicPosition.id).where(
                LicPosition.inventory_position_id.in_([item.id for item in found.positions])
            )
        )
        .tuples()
        .all()
    )
    kept = kept_positions(row)
    return [
        ExitPositionOut(
            id=item.id,
            number=item.number,
            name=item.name,
            department=department.name if department else "",
            department_ref=department,
            license_id=licenses.get(item.id),
            kept=item.id in kept,
        )
        for item in found.positions
        for department in [departments.get(item.department_id or 0)]
    ]


def exit_out(db: Session, row: InventoryExit, user: CurrentUser) -> ExitOut:
    found = Found() if row.over else find(db, [row.person_oid])[row.person_oid]
    parts = evaluate(row, None if row.over else found)
    stored = {part.kind: part for part in row.parts}
    can_read, can_edit = allowed(user, READ), allowed(user, EDIT)
    summary = _summary(row, parts, user)

    def part_out(kind: str, done: bool) -> ExitPartOut:
        part = stored.get(kind) if done else None
        return ExitPartOut(
            kind=kind,
            done=done,
            visible=kind in can_read,
            can_edit=kind in can_edit and summary.state in (EXIT_OPEN, EXIT_DONE),
            done_at=part.done_at if part else None,
            done_by=part.done_by if part else "",
        )

    return ExitOut(
        **summary.model_dump(),
        details=[part_out(kind, done) for kind, done in parts.items()],
        closed_by=row.closed_by,
        can_decide=can_decide(user, parts),
        positions=_positions(db, row, found) if POSITION in can_read else [],
        returns=(
            exit_returns(db, row.person_oid, row.since)
            if DEVICES in can_read and not row.over
            else []
        ),
        packages=found.packages if LICENSE in can_read else [],
        quotas=(
            [ExitQuotaOut(id=item.id, name=item.name) for item in found.quotas]
            if QUOTA in can_read
            else []
        ),
        software=(
            [
                ExitSoftwareOut(
                    id=item.id,
                    name=item.name,
                    quota_name=quota.name,
                    follows=quota.leader == "gruppe",
                )
                for item, quota in found.software
            ]
            if SOFTWARE in can_read
            else []
        ),
    )


@router.get("/{exit_id}")
def read_exit(exit_id: ObjectId, user: Reader, db: DbDep) -> ExitOut:
    return exit_out(db, _load(db, exit_id, user), user)


def _running(db: Session, exit_id: int, user: CurrentUser) -> InventoryExit:
    """Der Austritt zum Bearbeiten. Zuerst die Reihe, damit der gelesene Stand gilt."""
    lock_changes(db)
    row = _load(db, exit_id, user)
    if row.over:
        raise _conflict("Das Konto ist wieder aktiv, der Austritt ist geschlossen.")
    if row.state == EXIT_NONE:
        raise _conflict("Das ist als „Kein Austritt“ geschlossen. Öffne es zuerst wieder.")
    return row


def _done(
    db: Session,
    request: Request,
    user: CurrentUser,
    row: InventoryExit,
    action: str,
    details: dict[str, object] | None = None,
) -> ExitOut:
    db.flush()
    settle(row, find(db, [row.person_oid])[row.person_oid], now_utc(), user.display_name)
    _audit(db, request, user, f"austritt_{action}", "austritt", row.id, details)
    db.commit()
    return exit_out(db, row, user)


def _place(db: Session, row: InventoryExit, position_id: int) -> InventoryPosition:
    position = db.get(InventoryPosition, position_id, populate_existing=True)
    if position is None or position.person_oid != row.person_oid:
        raise _conflict("Die Stelle ist inzwischen anders besetzt. Lade die Seite neu.")
    return position


@router.post("/{exit_id}/position/free")
def free_position(
    request: Request, exit_id: ObjectId, body: PlaceIn, user: PositionEditor, db: DbDep
) -> ExitOut:
    """Person von der Stelle nehmen. Ihre Geräte stehen in der Rückgabe, das Paket bleibt."""
    row = _running(db, exit_id, user)
    position = _place(db, row, body.position_id)
    # Auch ein Gerät, das erst nach dem letzten Abgleich an die Stelle kam, geht zurück
    ensure_exit_return(db, row.person_oid, row.person_name, row.since)
    detach_missing(db, user, position, row.since)
    change_person(db, user, position, None, "", [])
    before = position_state(db, position)
    position.person_oid = None
    position.person_name = ""
    position.person_upn = ""
    position.person_text = ""
    record_changes(db, user, position, before, "Austritt")
    return _done(db, request, user, row, "stelle_frei", {"stelle": position.id})


@router.post("/{exit_id}/position/keep")
def keep_position(
    request: Request, exit_id: ObjectId, body: PlaceIn, user: PositionEditor, db: DbDep
) -> ExitOut:
    """Die Stelle bleibt vorerst besetzt; der Teil gilt als erledigt."""
    row = _running(db, exit_id, user)
    position = _place(db, row, body.position_id)
    part = next((item for item in row.parts if item.kind == POSITION), None)
    if part is None:
        part = InventoryExitPart(kind=POSITION, done_by="", kept=[])
        row.parts.append(part)
    part.kept = sorted({*part.kept, position.id})
    return _done(db, request, user, row, "stelle_bleibt", {"stelle": position.id})


@router.post("/{exit_id}/quotas/remove")
def remove_from_quotas(
    request: Request, exit_id: ObjectId, user: QuotaEditor, db: DbDep
) -> ExitOut:
    """Person aus allen Kontingenten der Lizenzverwaltung nehmen."""
    row = _running(db, exit_id, user)
    members = db.scalars(
        select(LicQuotaMember)
        .where(func.lower(LicQuotaMember.person_oid) == row.person_oid)
        .order_by(LicQuotaMember.id)
        .with_for_update()
    ).all()
    for member in members:
        db.delete(member)
        write_audit(
            db,
            module="lizenzen",
            action="lizenzen.kontingent_person_entfernt",
            user_id=user.user_id,
            object_type="kontingent",
            object_id=str(member.quota_id),
            ip=client_ip(request),
            details={"austritt": row.id},
        )
    return _done(db, request, user, row, "kontingente", {"kontingente": len(members)})


class LeavingIn(BaseModel):
    # Woher die IDs kommen: Stellen im IT-Bestand oder ihr Teil in der Lizenzverwaltung
    area: Literal["bestand", "lizenz"]
    ids: list[BulkId] = Field(min_length=1, max_length=MAX_IDS)


@router.post("/leaving/software")
def read_leaving_software(body: LeavingIn, user: PositionEditor, db: DbDep) -> list[PersonSoftware]:
    """Personenwechsel ohne Austritt: Software-Zugänge der Personen an diesen Stellen.

    Nur ein Hinweis, geändert wird nichts. Welche Software es ist, sieht nur, wer sie lesen darf.
    """
    query = select(InventoryPosition).order_by(InventoryPosition.number)
    if body.area == "lizenz":
        query = query.join(
            LicPosition, LicPosition.inventory_position_id == InventoryPosition.id
        ).where(LicPosition.id.in_(set(body.ids)))
    else:
        query = query.where(InventoryPosition.id.in_(set(body.ids)))
    return leaving_software(db, user, db.scalars(query))


@router.post("/{exit_id}/software/remove")
def remove_from_software(
    request: Request, exit_id: ObjectId, user: SoftwareEditor, db: DbDep
) -> ExitOut:
    """Person aus allen von Hand geführten Nutzerlisten nehmen."""
    from werkbank.modules.software.persons_api import remove_everywhere

    row = _running(db, exit_id, user)
    count = remove_everywhere(db, user, client_ip(request), row.person_oid)
    return _done(db, request, user, row, "software", {"listen": count})


def _may_decide(user: CurrentUser, row: InventoryExit, found: Found | None) -> None:
    if not can_decide(user, evaluate(row, found)):
        raise HTTPException(status_code=403, detail="Dafür fehlt dir die Berechtigung.")


@router.post("/{exit_id}/none")
def no_exit(
    request: Request, exit_id: ObjectId, body: ReasonIn, user: Decider, db: DbDep
) -> ExitOut:
    """Kein Austritt, z. B. längere Abwesenheit: schließen, bis Entra das Konto löscht."""
    row = _running(db, exit_id, user)
    found = find(db, [row.person_oid])[row.person_oid]
    _may_decide(user, row, found)
    settle(row, found, now_utc())
    if row.state != EXIT_OPEN:
        raise _conflict("Der Austritt ist schon abgeschlossen.")
    row.state, row.note = EXIT_NONE, body.reason
    row.closed_at, row.closed_by = now_utc(), user.display_name[:200]
    drop_exit_return(db, row.person_oid)
    return _done(db, request, user, row, "kein_austritt")


@router.post("/{exit_id}/reopen")
def reopen(request: Request, exit_id: ObjectId, user: Decider, db: DbDep) -> ExitOut:
    """Doch ein Austritt: wieder öffnen, mit der Rückgabe der Geräte."""
    lock_changes(db)
    row = _load(db, exit_id, user)
    _may_decide(user, row, None)
    if row.state != EXIT_NONE or row.over or running(db, row.person_oid) is not row:
        raise _conflict("Nur „Kein Austritt“ lässt sich wieder öffnen.")
    row.state, row.note, row.closed_at, row.closed_by = EXIT_OPEN, "", None, ""
    ensure_exit_return(db, row.person_oid, row.person_name, row.since)
    return _done(db, request, user, row, "wieder_offen")
