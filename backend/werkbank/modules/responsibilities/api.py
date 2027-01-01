"""IT-Bestand, Zuständigkeiten: Liste, Laufwerke, Teams, Personen, Rollen, Mehrfach, Export.

Rechte (docs/spec.md, Zuständigkeiten): Sehen darf, wer IT-Bestand oder Software lesen darf.
Pflegen je Art: Software mit „Software verwalten“, Laufwerke und Teams mit „IT-Bestand
bearbeiten“. Die
Rollen pflegt, wer eins von beiden darf. Benachrichtigt wird niemand.

Zuständig ist in der Regel eine Stelle (die Person kommt aus der Stelle); eine Person aus Entra
direkt ist die Ausnahme, Externe kommen aus dem IT-Budget.
"""

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.sessions import CurrentUser
from werkbank.core.validation import plain_line
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.budget.models import BudgetContact, BudgetPartner
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.inventory.people import PeopleError, PeopleFinder, get_people_finder
from werkbank.modules.projects.team_api import OID_PATTERN
from werkbank.modules.responsibilities.models import (
    Drive,
    Responsibility,
    ResponsibilityRole,
    Subject,
    Team,
    TeamOwner,
)
from werkbank.modules.responsibilities.service import (
    KIND_LABELS,
    MODULE,
    PEOPLE_MAX,
    POSITIONS_PATH,
    READ_ROLES,
    ROLE_EDIT_ROLES,
    Person,
    all_roles,
    can_edit_kind,
    can_edit_roles,
    can_open_positions,
    count_people,
    hints,
    next_position,
    people_for,
    role_fits,
    usage_by_role,
)
from werkbank.modules.responsibilities.teams import (
    TeamDirectory,
    TeamsError,
    apply_snapshot,
    fetch_team,
    get_team_directory,
)
from werkbank.modules.software.models import Software

router = APIRouter(prefix="/api/responsibilities")

Reader = Annotated[CurrentUser, Depends(require_roles(*READ_ROLES))]
Editor = Annotated[CurrentUser, Depends(require_roles(*ROLE_EDIT_ROLES))]
ItemId = Annotated[int, Path(ge=1, le=2_000_000_000)]

ROLES_MAX = 60
SOFTWARE_PATH = "/bestand/software"
CHOICES_MAX = 20


def _ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def _single_line(value: str) -> str:
    """Einzeilig und sichtbar (core/validation.py)."""
    return plain_line(value)


def _required_line(value: str) -> str:
    return plain_line(value, required=True)


# Kennungen in Listen (Auswahl, Export) wie in Pfaden begrenzt
ListId = Annotated[int, Field(ge=1, le=2_000_000_000)]
# Schlüssel der Sperre beim Anlegen von Rollen (Höchstzahl auch bei gleichzeitigen Anfragen)
ROLES_LOCK = 715_201
# Laufwerke und Teams: Grenze, damit Liste, Auswahl im Ticket und Vorschlag schnell bleiben
ENTRIES_MAX = 1000
ENTRIES_LOCK = 715_202


@contextmanager
def _no_race(db: Session) -> Iterator[None]:
    """Gleichzeitige Änderungen (eindeutige Werte, Fremdschlüssel) ergeben 409 statt 500."""
    try:
        yield
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Das wurde gerade gleichzeitig geändert. Lade neu und versuch es noch einmal.",
        ) from exc


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")


def _conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


def _invalid(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)


def _forbidden() -> HTTPException:
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Keine Berechtigung")


def _audit(
    db: Session,
    request: Request | None,
    user: CurrentUser,
    action: str,
    object_type: str,
    object_id: str,
    details: dict[str, Any],
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"zustaendigkeiten.{action}",
        user_id=user.user_id,
        object_type=object_type,
        object_id=object_id,
        ip=_ip(request) if request else None,
        details=details,
    )


# --- Ausgaben -------------------------------------------------------------------------------


class RoleOut(BaseModel):
    id: int
    name: str
    description: str
    for_software: bool
    for_drive: bool
    for_team: bool
    required_software: bool
    required_drive: bool
    required_team: bool
    allow_external: bool
    offered: bool
    position: int
    # Wie oft vergeben
    used: int


class PersonOut(BaseModel):
    id: int
    role_id: int
    role: str
    # „stelle“, „intern“ (Person direkt) oder „extern“
    kind: str
    # Objekt-ID in Entra: der Person bzw. bei Stellen der Person auf der Stelle; extern: None
    oid: str | None
    # Name der Person (bei Stellen: wer sie besetzt, leer bei unbesetzter Stelle)
    name: str
    budget_contact_id: int | None
    partner_name: str
    function: str
    email: str
    phone: str
    # Stelle: Kennung, Nummer und Name; Link nur mit Leserecht im IT-Bestand
    position_id: int | None = None
    position_label: str = ""
    department_id: int | None = None
    position_link: str | None = None
    vacant: bool = False
    # Person direkt, der beim Umzug keine Stelle eindeutig zuzuordnen war
    needs_position: bool = False


class OwnerOut(BaseModel):
    """Besitzer eines Teams aus Entra (Stand des letzten Abgleichs)."""

    oid: str
    name: str
    enabled: bool


class SubjectOut(BaseModel):
    id: int
    kind: str
    title: str
    # Laufwerk: Pfad; Software: Hersteller; Team: Beschreibung aus Entra
    detail: str
    # Seite der Software (Laufwerke und Teams haben keine eigene Seite)
    link: str | None
    # Software außer Betrieb: keine Hinweise
    retired: bool
    people: list[PersonOut]
    # Nur Teams: Besitzer aus Entra
    owners: list[OwnerOut]
    hints: list[str]
    can_edit: bool
    created_at: datetime


class DriveOut(BaseModel):
    name: str
    path: str
    note: str


class TeamOut(BaseModel):
    group_oid: str
    description: str
    synced_at: datetime | None
    sync_error: str
    # In Entra nicht mehr gefunden
    gone: bool


class SubjectDetailOut(SubjectOut):
    drive: DriveOut | None
    team: TeamOut | None


class ListOut(BaseModel):
    items: list[SubjectOut]
    roles: list[RoleOut]
    can_edit_roles: bool
    can_add_drives: bool
    can_add_teams: bool
    # Abteilungen der zuständigen Stellen, für den Filter
    departments: list[DepartmentRef] = []


def role_out(role: ResponsibilityRole, used: dict[int, int]) -> RoleOut:
    return RoleOut(
        id=role.id,
        name=role.name,
        description=role.description,
        for_software=role.for_software,
        for_drive=role.for_drive,
        for_team=role.for_team,
        required_software=role.required_software,
        required_drive=role.required_drive,
        required_team=role.required_team,
        allow_external=role.allow_external,
        offered=role.offered,
        position=role.position,
        used=used.get(role.id, 0),
    )


def person_out(person: Person, *, position_links: bool = False) -> PersonOut:
    contact = person.contact
    stelle = person.stelle
    return PersonOut(
        id=person.row.id,
        role_id=person.role.id,
        role=person.role.name,
        kind=person.row.kind,
        oid=person.oid,
        name=person.name,
        position_id=stelle.id if stelle is not None else None,
        position_label=person.position_label,
        department_id=stelle.department_id if stelle is not None else None,
        position_link=f"{POSITIONS_PATH}/{stelle.id}"
        if stelle is not None and position_links
        else None,
        vacant=person.vacant,
        needs_position=person.row.kind == "intern" and person.row.needs_position,
        budget_contact_id=person.row.budget_contact_id,
        partner_name=person.partner_name,
        function=contact.function if contact else "",
        email=contact.email if contact else "",
        phone=contact.phone if contact else "",
    )


def _subjects(
    db: Session, user: CurrentUser, ids: set[int] | None = None
) -> list[tuple[Subject, SubjectOut]]:
    """Alle Gegenstände (oder die gewählten) mit Zuständigen und Hinweisen."""
    query = (
        select(Subject, Software, Drive, Team, BudgetPartner.name)
        .outerjoin(Software, Software.id == Subject.software_id)
        .outerjoin(Drive, Drive.id == Subject.drive_id)
        .outerjoin(Team, Team.id == Subject.team_id)
        .outerjoin(BudgetPartner, BudgetPartner.id == Software.partner_id)
        .order_by(Subject.id)
    )
    if ids is not None:
        query = query.where(Subject.id.in_(ids))
    rows = db.execute(query).all()
    people = people_for(db, [row[0].id for row in rows])
    owners = team_owners(db, [row[3].id for row in rows if row[3] is not None])
    roles = all_roles(db)
    links = can_open_positions(user)
    result: list[tuple[Subject, SubjectOut]] = []
    for subject, software, drive, team, partner_name in rows:
        own = people.get(subject.id, [])
        team_owners_of: list[OwnerOut] = []
        extra_hints: list[str] = []
        if subject.kind == "software" and software is not None:
            title = software.name
            detail = partner_name or ""
            link: str | None = f"{SOFTWARE_PATH}/{software.id}"
            retired = software.status == "ausser_betrieb"
        elif drive is not None:
            title = drive.name
            detail = drive.path
            link = None
            retired = False
        elif team is not None:
            title = team.name or "Team ohne Namen"
            detail = team.description
            link = None
            retired = False
            team_owners_of = owners.get(team.id, [])
            extra_hints = team_hints(team, team_owners_of)
        else:
            continue
        result.append(
            (
                subject,
                SubjectOut(
                    id=subject.id,
                    kind=subject.kind,
                    title=title,
                    detail=detail,
                    link=link,
                    retired=retired,
                    people=[person_out(person, position_links=links) for person in own],
                    owners=team_owners_of,
                    hints=[] if retired else extra_hints + hints(subject.kind, own, roles),
                    can_edit=can_edit_kind(user, subject.kind),
                    created_at=subject.created_at,
                ),
            )
        )
    return result


def _load_subject(db: Session, subject_id: int) -> Subject:
    row = db.get(Subject, subject_id)
    if row is None:
        raise _not_found()
    return row


def _detail(db: Session, user: CurrentUser, subject: Subject) -> SubjectDetailOut:
    found = _subjects(db, user, {subject.id})
    if not found:
        raise _not_found()
    drive = db.get(Drive, subject.drive_id) if subject.drive_id else None
    team = db.get(Team, subject.team_id) if subject.team_id else None
    return SubjectDetailOut(
        **found[0][1].model_dump(),
        drive=DriveOut(name=drive.name, path=drive.path, note=drive.note) if drive else None,
        team=TeamOut(
            group_oid=team.group_oid,
            description=team.description,
            synced_at=team.synced_at,
            sync_error=team.sync_error,
            gone=team.gone,
        )
        if team
        else None,
    )


def team_owners(db: Session, team_ids: list[int]) -> dict[int, list[OwnerOut]]:
    """Besitzer je Team, aktive zuerst, dann nach Namen."""
    if not team_ids:
        return {}
    result: dict[int, list[OwnerOut]] = {}
    for row in db.scalars(
        select(TeamOwner)
        .where(TeamOwner.team_id.in_(team_ids))
        .order_by(TeamOwner.enabled.desc(), func.lower(TeamOwner.name))
    ):
        result.setdefault(row.team_id, []).append(
            OwnerOut(oid=row.oid, name=row.name, enabled=row.enabled)
        )
    return result


def team_hints(team: Team, owners: list[OwnerOut]) -> list[str]:
    """Hinweise zu einem Team: aus Entra verschwunden, Abgleich gescheitert, kein Besitzer."""
    if team.gone:
        return ["in Entra nicht mehr vorhanden"]
    found: list[str] = []
    if team.sync_error:
        found.append("Abgleich mit Entra fehlgeschlagen")
    elif team.synced_at is not None and not any(owner.enabled for owner in owners):
        found.append("kein aktiver Besitzer")
    return found


# --- Liste und Gegenstände ------------------------------------------------------------------


@router.get("")
def list_subjects(user: Reader, db: DbDep) -> ListOut:
    used = usage_by_role(db)
    items = [out for _, out in _subjects(db, user)]
    present = {person.department_id for item in items for person in item.people}
    return ListOut(
        items=items,
        roles=[role_out(role, used) for role in all_roles(db)],
        can_edit_roles=can_edit_roles(user),
        can_add_drives=can_edit_kind(user, "laufwerk"),
        can_add_teams=can_edit_kind(user, "team"),
        departments=[ref for key, ref in department_refs(db).items() if key in present],
    )


@router.get("/subjects/{subject_id}")
def get_subject(subject_id: ItemId, user: Reader, db: DbDep) -> SubjectDetailOut:
    return _detail(db, user, _load_subject(db, subject_id))


class DriveIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    path: str = Field(default="", max_length=260)
    note: str = Field(default="", max_length=500)

    @field_validator("name")
    @classmethod
    def plain_name(cls, value: str) -> str:
        return _required_line(value)

    @field_validator("path", "note")
    @classmethod
    def plain_text(cls, value: str) -> str:
        return _single_line(value)


def _drive_name_free(db: Session, name: str, own_id: int | None = None) -> None:
    query = select(Drive.id).where(func.lower(Drive.name) == name.lower())
    if own_id is not None:
        query = query.where(Drive.id != own_id)
    if db.scalar(query) is not None:
        raise _conflict("Ein Laufwerk mit diesem Namen gibt es schon.")


def _require_kind(user: CurrentUser, kind: str) -> None:
    if not can_edit_kind(user, kind):
        raise _forbidden()


@router.post("/drives", status_code=status.HTTP_201_CREATED)
def create_drive(request: Request, body: DriveIn, user: Reader, db: DbDep) -> SubjectDetailOut:
    _require_kind(user, "laufwerk")
    db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": ENTRIES_LOCK})
    _drive_name_free(db, body.name)
    if (db.scalar(select(func.count()).select_from(Drive)) or 0) >= ENTRIES_MAX:
        raise _invalid(f"Höchstens {ENTRIES_MAX} Laufwerke.")
    drive = Drive(name=body.name, path=body.path, note=body.note)
    db.add(drive)
    db.flush()
    subject = Subject(kind="laufwerk", drive_id=drive.id)
    db.add(subject)
    db.flush()
    _audit(db, request, user, "laufwerk_angelegt", "laufwerk", str(subject.id), {})
    db.commit()
    return _detail(db, user, subject)


@router.put("/subjects/{subject_id}/drive")
def update_drive(
    request: Request, subject_id: ItemId, body: DriveIn, user: Reader, db: DbDep
) -> SubjectDetailOut:
    subject = _load_subject(db, subject_id)
    if subject.kind != "laufwerk" or subject.drive_id is None:
        raise _not_found()
    _require_kind(user, "laufwerk")
    drive = db.get(Drive, subject.drive_id)
    if drive is None:
        raise _not_found()
    _drive_name_free(db, body.name, drive.id)
    drive.name = body.name
    drive.path = body.path
    drive.note = body.note
    _audit(db, request, user, "laufwerk_geaendert", "laufwerk", str(subject.id), {})
    db.commit()
    return _detail(db, user, subject)


class DeletedOut(BaseModel):
    title: str


@router.delete("/subjects/{subject_id}")
def delete_drive(request: Request, subject_id: ItemId, user: Reader, db: DbDep) -> DeletedOut:
    """Löscht ein Laufwerk oder trägt ein Team aus, mit den Zuständigkeiten. Software löscht man
    unter Software; in Entra und Teams ändert sich nichts."""
    subject = _load_subject(db, subject_id)
    if subject.kind == "software":
        raise _invalid("Nur Laufwerke und Teams lassen sich hier löschen.")
    _require_kind(user, subject.kind)
    people = count_people(db, subject.id)
    details: dict[str, Any] = {"personen": people}
    if subject.team_id is not None:
        details["gruppe"] = db.scalar(select(Team.group_oid).where(Team.id == subject.team_id))
    title = _remove_subject(db, subject)
    _audit(
        db,
        request,
        user,
        "laufwerk_geloescht" if subject.kind == "laufwerk" else "team_ausgetragen",
        subject.kind,
        str(subject_id),
        details,
    )
    db.commit()
    return DeletedOut(title=title)


def _remove_subject(db: Session, subject: Subject) -> str:
    """Löscht das Laufwerk bzw. Team (der Gegenstand folgt per Fremdschlüssel); gibt den Namen."""
    if subject.drive_id is not None:
        drive = db.get(Drive, subject.drive_id)
        db.execute(delete(Drive).where(Drive.id == subject.drive_id))
        return drive.name if drive else ""
    if subject.team_id is not None:
        team = db.get(Team, subject.team_id)
        db.execute(delete(Team).where(Team.id == subject.team_id))
        return team.name if team else ""
    return ""


# --- Teams aus Entra ------------------------------------------------------------------------


class TeamIn(BaseModel):
    group_oid: str = Field(
        pattern=r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    )


class TeamChoiceOut(BaseModel):
    group_oid: str
    name: str
    description: str
    # Schon in den Zuständigkeiten eingetragen
    taken: bool


TeamsDep = Annotated[TeamDirectory, Depends(get_team_directory)]


def _teams_unavailable(exc: TeamsError) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=f"Entra ist gerade nicht erreichbar. {exc}",
    )


@router.get("/choices/teams")
def choose_teams(
    user: Reader,
    db: DbDep,
    directory: TeamsDep,
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[TeamChoiceOut]:
    """Teams aus Entra zum Eintragen (nur für Pflegende)."""
    _require_kind(user, "team")
    try:
        query = plain_line(q, required=True)
    except ValueError as exc:
        raise _invalid(str(exc)) from exc
    # Erst Entra fragen, dann lesen: keine offene Transaktion während der Anfrage
    db.rollback()
    try:
        hits = directory.search(query)
    except TeamsError as exc:
        raise _teams_unavailable(exc) from exc
    taken = set(db.scalars(select(Team.group_oid)))
    return [
        TeamChoiceOut(
            group_oid=hit.oid, name=hit.name, description=hit.description, taken=hit.oid in taken
        )
        for hit in hits
    ]


@router.post("/teams", status_code=status.HTTP_201_CREATED)
def create_team(
    request: Request, body: TeamIn, user: Reader, db: DbDep, directory: TeamsDep
) -> SubjectDetailOut:
    """Trägt ein Team aus Entra ein und liest seine Besitzer."""
    _require_kind(user, "team")
    oid = body.group_oid.lower()
    if db.scalar(select(Team.id).where(Team.group_oid == oid)) is not None:
        raise _conflict("Dieses Team ist schon eingetragen.")
    if (db.scalar(select(func.count()).select_from(Team)) or 0) >= ENTRIES_MAX:
        raise _invalid(f"Höchstens {ENTRIES_MAX} Teams.")
    # Keine offene Transaktion während der Anfrage an Entra
    db.rollback()
    snapshot = fetch_team(directory, oid)
    if snapshot.info is None and snapshot.error:
        raise _teams_unavailable(TeamsError(snapshot.error))
    if snapshot.info is None or not snapshot.info.is_team:
        raise _invalid("In Entra gibt es kein Team mit dieser Kennung.")
    with _no_race(db):
        team = Team(
            group_oid=oid,
            name=snapshot.info.name[:256],
            description=snapshot.info.description[:500],
        )
        db.add(team)
        db.flush()
        apply_snapshot(db, team, snapshot)
        subject = Subject(kind="team", team_id=team.id)
        db.add(subject)
        db.flush()
        _audit(db, request, user, "team_eingetragen", "team", str(subject.id), {"gruppe": oid})
        db.commit()
    return _detail(db, user, subject)


@router.post("/subjects/{subject_id}/team/refresh")
def refresh_one_team(
    request: Request, subject_id: ItemId, user: Reader, db: DbDep, directory: TeamsDep
) -> SubjectDetailOut:
    """Liest Name und Besitzer eines Teams jetzt neu („Jetzt abgleichen“)."""
    subject = _load_subject(db, subject_id)
    if subject.kind != "team" or subject.team_id is None:
        raise _not_found()
    _require_kind(user, "team")
    team_id = subject.team_id
    group_oid = db.scalar(select(Team.group_oid).where(Team.id == team_id))
    if group_oid is None:
        raise _not_found()
    # Erst Entra fragen, dann die Zeile des Teams sperren und schreiben
    db.rollback()
    snapshot = fetch_team(directory, group_oid)
    with _no_race(db):
        team = db.scalar(select(Team).where(Team.id == team_id).with_for_update())
        if team is None:
            raise _not_found()
        apply_snapshot(db, team, snapshot)
        _audit(
            db,
            request,
            user,
            "team_abgeglichen",
            "team",
            str(subject_id),
            {"gruppe": group_oid},
        )
        db.commit()
    return _detail(db, user, _load_subject(db, subject_id))


# --- Personen an einem Gegenstand -----------------------------------------------------------


class PersonIn(BaseModel):
    role_id: int = Field(ge=1, le=2_000_000_000)
    kind: Literal["stelle", "intern", "extern"]
    oid: str | None = Field(default=None, pattern=OID_PATTERN)
    name: str = Field(default="", max_length=160)
    budget_contact_id: int | None = Field(default=None, ge=1, le=2_000_000_000)
    position_id: int | None = Field(default=None, ge=1, le=2_000_000_000, strict=True)

    @field_validator("name")
    @classmethod
    def plain_name(cls, value: str) -> str:
        return _single_line(value)

    @model_validator(mode="after")
    def person_given(self) -> PersonIn:
        if self.kind == "intern" and (not self.oid or not self.name):
            raise ValueError("Bitte wähle eine Person aus Entra.")
        if self.kind == "extern" and self.budget_contact_id is None:
            raise ValueError("Bitte wähle einen Ansprechpartner aus dem IT-Budget.")
        if self.kind == "stelle" and self.position_id is None:
            raise ValueError("Bitte wähle eine Stelle.")
        return self


class PersonRoleIn(BaseModel):
    role_id: int = Field(ge=1, le=2_000_000_000)


def check_role(db: Session, role_id: int, kind: str, person_kind: str) -> ResponsibilityRole:
    """Die Rolle muss es geben, angeboten werden, zur Art passen und Externe erlauben."""
    role = db.get(ResponsibilityRole, role_id)
    if role is None:
        raise _invalid("Diese Rolle gibt es nicht.")
    if not role.offered:
        raise _invalid(f"Die Rolle „{role.name}“ wird nicht mehr angeboten.")
    if not role_fits(role, kind):
        raise _invalid(f"Die Rolle „{role.name}“ gilt nicht für {KIND_LABELS[kind]}.")
    if person_kind == "extern" and not role.allow_external:
        raise _invalid(f"Die Rolle „{role.name}“ ist nur für Stellen und Personen aus Entra.")
    return role


def load_position(db: Session, position_id: int | None) -> InventoryPosition:
    position = db.get(InventoryPosition, position_id) if position_id else None
    if position is None:
        raise _invalid("Diese Stelle gibt es nicht.")
    return position


def insert_person(
    db: Session,
    subject: Subject,
    *,
    role_id: int,
    kind: str,
    oid: str | None = None,
    name: str = "",
    budget_contact_id: int | None = None,
    position_id: int | None = None,
) -> Responsibility:
    """Trägt eine Stelle, Person oder externe Person ein (Rechte prüft der Aufrufer); 409 bei
    Doppelten."""
    check_role(db, role_id, subject.kind, kind)
    # Zeile des Gegenstands sperren: die Höchstzahl gilt auch bei gleichzeitigen Anfragen
    db.execute(select(Subject.id).where(Subject.id == subject.id).with_for_update())
    if count_people(db, subject.id) >= PEOPLE_MAX:
        raise _invalid(f"Ein Gegenstand hat höchstens {PEOPLE_MAX} Zuständige.")
    same = select(Responsibility.id).where(
        Responsibility.subject_id == subject.id, Responsibility.role_id == role_id
    )
    if kind == "stelle":
        position = load_position(db, position_id)
        taken = db.scalar(same.where(Responsibility.inventory_position_id == position.id))
        row = Responsibility(
            subject_id=subject.id,
            role_id=role_id,
            kind="stelle",
            inventory_position_id=position.id,
            position=next_position(db, subject.id),
        )
        if taken is not None:
            raise _conflict("Die Stelle hat diese Rolle schon.")
    elif kind == "intern":
        oid = (oid or "").lower()
        taken = db.scalar(same.where(Responsibility.oid == oid))
        row = Responsibility(
            subject_id=subject.id,
            role_id=role_id,
            kind="intern",
            oid=oid,
            name=name,
            position=next_position(db, subject.id),
        )
    else:
        contact = db.get(BudgetContact, budget_contact_id) if budget_contact_id else None
        # Nur aktive Ansprechpartner (wie in der Auswahl), keine „früheren“
        if contact is None or not contact.active:
            raise _invalid("Diesen Ansprechpartner gibt es nicht oder er ist nicht mehr aktiv.")
        taken = db.scalar(same.where(Responsibility.budget_contact_id == budget_contact_id))
        row = Responsibility(
            subject_id=subject.id,
            role_id=role_id,
            kind="extern",
            budget_contact_id=budget_contact_id,
            position=next_position(db, subject.id),
        )
    if taken is not None:
        raise _conflict("Die Person hat diese Rolle schon.")
    db.add(row)
    db.flush()
    return row


def load_person(db: Session, subject: Subject, person_id: int) -> Responsibility:
    row = db.get(Responsibility, person_id)
    if row is None or row.subject_id != subject.id:
        raise _not_found()
    return row


def same_holder(query: Any, row: Responsibility) -> Any:
    """Schränkt eine Abfrage auf Zeilen derselben Stelle, Person oder externen Person ein."""
    if row.kind == "stelle":
        return query.where(
            Responsibility.kind == "stelle",
            Responsibility.inventory_position_id == row.inventory_position_id,
        )
    if row.kind == "intern":
        return query.where(Responsibility.kind == "intern", Responsibility.oid == row.oid)
    return query.where(
        Responsibility.kind == "extern",
        Responsibility.budget_contact_id == row.budget_contact_id,
    )


def change_role(db: Session, subject: Subject, row: Responsibility, role_id: int) -> None:
    check_role(db, role_id, subject.kind, row.kind)
    if role_id == row.role_id:
        return
    same = select(Responsibility.id).where(
        Responsibility.subject_id == subject.id,
        Responsibility.role_id == role_id,
        Responsibility.id != row.id,
    )
    if db.scalar(same_holder(same, row)) is not None:
        raise _conflict(
            "Die Stelle hat diese Rolle schon."
            if row.kind == "stelle"
            else "Die Person hat diese Rolle schon."
        )
    row.role_id = role_id


def assign_position(
    db: Session, subject: Subject, row: Responsibility, position_id: int | None
) -> str:
    """Person direkt: Stelle zuordnen (die Zeile wird zur Stelle) oder bewusst als Person
    lassen (``None``, der Hinweis entfällt). Liefert die Audit-Aktion."""
    if row.kind != "intern":
        raise _invalid("Eine Stelle ordnest du nur einer Person zu, die direkt eingetragen ist.")
    if position_id is None:
        row.needs_position = False
        return "person_bleibt"
    position = load_position(db, position_id)
    taken = db.scalar(
        select(Responsibility.id).where(
            Responsibility.subject_id == subject.id,
            Responsibility.role_id == row.role_id,
            Responsibility.inventory_position_id == position.id,
        )
    )
    if taken is not None:
        # Die Stelle steht schon in dieser Rolle: die Person direkt fällt weg
        db.delete(row)
        return "stelle_zugeordnet"
    row.kind = "stelle"
    row.inventory_position_id = position.id
    row.oid = None
    row.name = ""
    row.needs_position = False
    return "stelle_zugeordnet"


@router.post("/subjects/{subject_id}/people", status_code=status.HTTP_201_CREATED)
def post_person(
    request: Request, subject_id: ItemId, body: PersonIn, user: Reader, db: DbDep
) -> SubjectDetailOut:
    subject = _load_subject(db, subject_id)
    _require_kind(user, subject.kind)
    with _no_race(db):
        insert_person(
            db,
            subject,
            role_id=body.role_id,
            kind=body.kind,
            oid=body.oid,
            name=body.name,
            budget_contact_id=body.budget_contact_id,
            position_id=body.position_id,
        )
        _audit(
            db,
            request,
            user,
            "person_eingetragen",
            subject.kind,
            str(subject.id),
            {"art": body.kind, "rolle": body.role_id}
            | ({"stelle": body.position_id} if body.position_id else {}),
        )
        db.commit()
    return _detail(db, user, subject)


@router.put("/subjects/{subject_id}/people/{person_id}")
def put_person(
    request: Request,
    subject_id: ItemId,
    person_id: ItemId,
    body: PersonRoleIn,
    user: Reader,
    db: DbDep,
) -> SubjectDetailOut:
    subject = _load_subject(db, subject_id)
    _require_kind(user, subject.kind)
    row = load_person(db, subject, person_id)
    with _no_race(db):
        change_role(db, subject, row, body.role_id)
        _audit(
            db,
            request,
            user,
            "person_rolle_geaendert",
            subject.kind,
            str(subject.id),
            {"art": row.kind, "rolle": body.role_id},
        )
        db.commit()
    return _detail(db, user, subject)


class AssignIn(BaseModel):
    # Stelle zuordnen; leer: bewusst als Person lassen
    position_id: int | None = Field(ge=1, le=2_000_000_000, strict=True)


@router.put("/subjects/{subject_id}/people/{person_id}/stelle")
def put_person_position(
    request: Request,
    subject_id: ItemId,
    person_id: ItemId,
    body: AssignIn,
    user: Reader,
    db: DbDep,
) -> SubjectDetailOut:
    """Person direkt: Stelle zuordnen oder bewusst als Person lassen."""
    subject = _load_subject(db, subject_id)
    _require_kind(user, subject.kind)
    row = load_person(db, subject, person_id)
    with _no_race(db):
        action = assign_position(db, subject, row, body.position_id)
        _audit(
            db,
            request,
            user,
            action,
            subject.kind,
            str(subject.id),
            {"stelle": body.position_id} if body.position_id else {},
        )
        db.commit()
    return _detail(db, user, subject)


@router.delete("/subjects/{subject_id}/people/{person_id}")
def remove_person(
    request: Request, subject_id: ItemId, person_id: ItemId, user: Reader, db: DbDep
) -> SubjectDetailOut:
    subject = _load_subject(db, subject_id)
    _require_kind(user, subject.kind)
    row = load_person(db, subject, person_id)
    kind = row.kind
    position_id = row.inventory_position_id
    db.delete(row)
    _audit(
        db,
        request,
        user,
        "person_entfernt",
        subject.kind,
        str(subject.id),
        {"art": kind} | ({"stelle": position_id} if position_id else {}),
    )
    db.commit()
    return _detail(db, user, subject)


# --- Auswahl: Personen aus Entra und Ansprechpartner aus dem IT-Budget ----------------------


class PersonChoiceOut(BaseModel):
    oid: str
    name: str
    upn: str
    department: str = ""
    enabled: bool = True


class ContactChoiceOut(BaseModel):
    id: int
    name: str
    partner_name: str
    function: str


def _any_editor(user: CurrentUser) -> None:
    if not any(can_edit_kind(user, kind) for kind in ("software", "laufwerk", "team")):
        raise _forbidden()


@router.get("/choices/people")
def choose_people(
    user: Reader,
    finder: Annotated[PeopleFinder, Depends(get_people_finder)],
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[PersonChoiceOut]:
    """Personen aus Entra zum Eintragen (nur für Pflegende)."""
    _any_editor(user)
    try:
        people = finder(q)
    except PeopleError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Die Suche in Entra ist gerade nicht möglich. {exc}",
        ) from exc
    return [
        PersonChoiceOut(
            oid=p.oid.lower(), name=p.name, upn=p.upn, department=p.department, enabled=p.enabled
        )
        for p in people
    ]


class PositionChoiceOut(BaseModel):
    id: int
    number: str
    name: str
    # Wer die Stelle besetzt (leer: unbesetzt); Objekt-ID für den Avatar
    person: str
    oid: str | None


def _search_text(q: str) -> str:
    """Suchtext: eine Zeile ohne Steuerzeichen, mindestens zwei Zeichen (sonst 422)."""
    try:
        cleaned = plain_line(q, required=True)
    except ValueError as exc:
        raise _invalid("Bitte gib einen Suchtext ohne Sonderzeichen ein.") from exc
    if len(cleaned) < 2:
        raise _invalid("Bitte gib mindestens zwei Zeichen ein.")
    return cleaned


def _like(q: str) -> str:
    escaped = q.strip().lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


@router.get("/choices/positions")
def choose_positions(
    user: Reader,
    db: DbDep,
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[PositionChoiceOut]:
    """Stellen zum Eintragen (nur für Pflegende): Suche nach Nummer, Bezeichnung und Person."""
    _any_editor(user)
    needle = _like(_search_text(q))
    rows = db.scalars(
        select(InventoryPosition)
        .where(
            func.lower(InventoryPosition.number).like(needle, escape="\\")
            | func.lower(InventoryPosition.former_numbers).like(needle, escape="\\")
            | func.lower(InventoryPosition.name).like(needle, escape="\\")
            | func.lower(InventoryPosition.person_name).like(needle, escape="\\")
            | func.lower(InventoryPosition.person_text).like(needle, escape="\\")
        )
        .order_by(InventoryPosition.number, InventoryPosition.id)
        .limit(CHOICES_MAX)
    ).all()
    return [
        PositionChoiceOut(
            id=row.id,
            number=row.number,
            name=row.name,
            person=row.person_name or row.person_text,
            oid=row.person_oid.lower() if row.person_oid else None,
        )
        for row in rows
    ]


@router.get("/choices/contacts")
def choose_contacts(
    user: Reader,
    db: DbDep,
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[ContactChoiceOut]:
    """Ansprechpartner aus dem IT-Budget zum Eintragen (nur für Pflegende)."""
    _any_editor(user)
    needle = _like(_search_text(q))
    rows = db.execute(
        select(BudgetContact, BudgetPartner.name)
        .join(BudgetPartner, BudgetPartner.id == BudgetContact.partner_id)
        .where(BudgetContact.active.is_(True))
        .where(
            func.lower(BudgetContact.name).like(needle, escape="\\")
            | func.lower(BudgetPartner.name).like(needle, escape="\\")
        )
        .order_by(func.lower(BudgetPartner.name), func.lower(BudgetContact.name))
        .limit(CHOICES_MAX)
    ).all()
    return [
        ContactChoiceOut(id=c.id, name=c.name, partner_name=p or "", function=c.function)
        for c, p in rows
    ]


# --- Rollen ---------------------------------------------------------------------------------


class RoleIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=200)
    for_software: bool = True
    for_drive: bool = True
    for_team: bool = True
    required_software: bool = False
    required_drive: bool = False
    required_team: bool = False
    allow_external: bool = False
    offered: bool = True

    @field_validator("name")
    @classmethod
    def plain_name(cls, value: str) -> str:
        return _required_line(value)

    @field_validator("description")
    @classmethod
    def plain_text(cls, value: str) -> str:
        return _single_line(value)

    @model_validator(mode="after")
    def consistent(self) -> RoleIn:
        if not (self.for_software or self.for_drive or self.for_team):
            raise ValueError("Die Rolle muss für Software, Laufwerke oder Teams gelten.")
        if self.required_software and not self.for_software:
            raise ValueError("Pflicht geht nur, wo die Rolle gilt.")
        if self.required_drive and not self.for_drive:
            raise ValueError("Pflicht geht nur, wo die Rolle gilt.")
        if self.required_team and not self.for_team:
            raise ValueError("Pflicht geht nur, wo die Rolle gilt.")
        return self


class RoleMergeIn(BaseModel):
    target_id: int = Field(ge=1, le=2_000_000_000)


class RoleOrderIn(BaseModel):
    # Großzügiger als ROLES_MAX: auch nach einem Überlauf bleibt die Reihenfolge änderbar
    ids: list[ListId] = Field(min_length=1, max_length=500)


def _role_name_free(db: Session, name: str, own_id: int | None = None) -> None:
    query = select(ResponsibilityRole.id).where(func.lower(ResponsibilityRole.name) == name.lower())
    if own_id is not None:
        query = query.where(ResponsibilityRole.id != own_id)
    if db.scalar(query) is not None:
        raise _conflict("Eine Rolle mit diesem Namen gibt es schon.")


def _load_role(db: Session, role_id: int) -> ResponsibilityRole:
    role = db.get(ResponsibilityRole, role_id)
    if role is None:
        raise _not_found()
    return role


def _roles_out(db: Session) -> list[RoleOut]:
    used = usage_by_role(db)
    return [role_out(role, used) for role in all_roles(db)]


def _apply_role(role: ResponsibilityRole, body: RoleIn) -> None:
    role.name = body.name
    role.description = body.description
    role.for_software = body.for_software
    role.for_drive = body.for_drive
    role.for_team = body.for_team
    role.required_software = body.required_software
    role.required_drive = body.required_drive
    role.required_team = body.required_team
    role.allow_external = body.allow_external
    role.offered = body.offered


def _role_still_fits(db: Session, role: ResponsibilityRole) -> None:
    """Vergebene Rollen dürfen den Gegenständen, an denen sie stehen, nicht entzogen werden."""
    kinds = set(
        db.scalars(
            select(Subject.kind)
            .join(Responsibility, Responsibility.subject_id == Subject.id)
            .where(Responsibility.role_id == role.id)
            .distinct()
        )
    )
    for kind in kinds:
        if not role_fits(role, kind):
            raise _invalid(
                f"Die Rolle ist bei {KIND_LABELS[kind]} vergeben. Nimm sie dort erst heraus."
            )
    if not role.allow_external and db.scalar(
        select(Responsibility.id).where(
            Responsibility.role_id == role.id, Responsibility.kind == "extern"
        )
    ):
        raise _invalid("Die Rolle ist an Externe vergeben. Nimm sie dort erst heraus.")


@router.get("/roles")
def list_roles(user: Reader, db: DbDep) -> list[RoleOut]:
    return _roles_out(db)


@router.post("/roles", status_code=status.HTTP_201_CREATED)
def create_role(request: Request, body: RoleIn, user: Editor, db: DbDep) -> list[RoleOut]:
    db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": ROLES_LOCK})
    _role_name_free(db, body.name)
    if (db.scalar(select(func.count()).select_from(ResponsibilityRole)) or 0) >= ROLES_MAX:
        raise _invalid(f"Höchstens {ROLES_MAX} Rollen.")
    position = db.scalar(select(func.max(ResponsibilityRole.position)))
    role = ResponsibilityRole(position=(position if position is not None else -1) + 1)
    _apply_role(role, body)
    with _no_race(db):
        db.add(role)
        db.flush()
        _audit(db, request, user, "rolle_angelegt", "rolle", str(role.id), {"name": role.name})
        db.commit()
    return _roles_out(db)


@router.put("/roles/{role_id}")
def update_role(
    request: Request, role_id: ItemId, body: RoleIn, user: Editor, db: DbDep
) -> list[RoleOut]:
    role = _load_role(db, role_id)
    _role_name_free(db, body.name, role.id)
    _apply_role(role, body)
    _role_still_fits(db, role)
    with _no_race(db):
        _audit(db, request, user, "rolle_geaendert", "rolle", str(role.id), {"name": role.name})
        db.commit()
    return _roles_out(db)


@router.delete("/roles/{role_id}")
def delete_role(request: Request, role_id: ItemId, user: Editor, db: DbDep) -> list[RoleOut]:
    role = _load_role(db, role_id)
    used = usage_by_role(db).get(role.id, 0)
    if used:
        raise _conflict(
            f"Die Rolle ist noch {used}-mal vergeben. Stell sie auf „nicht mehr anbieten“ "
            "oder leg sie mit einer anderen zusammen."
        )
    name = role.name
    with _no_race(db):
        db.delete(role)
        _audit(db, request, user, "rolle_geloescht", "rolle", str(role_id), {"name": name})
        db.commit()
    return _roles_out(db)


@router.post("/roles/{role_id}/merge")
def merge_role(
    request: Request, role_id: ItemId, body: RoleMergeIn, user: Editor, db: DbDep
) -> list[RoleOut]:
    """Hängt alle Einträge der Rolle an die Zielrolle und löscht sie danach."""
    role = _load_role(db, role_id)
    target = _load_role(db, body.target_id)
    if target.id == role.id:
        raise _invalid("Wähle eine andere Rolle als Ziel.")
    # Zusammenlegen hängt Zuständigkeiten um: nur wer alle betroffenen Arten pflegen darf
    affected = set(
        db.scalars(
            select(Subject.kind)
            .join(Responsibility, Responsibility.subject_id == Subject.id)
            .where(Responsibility.role_id == role.id)
            .distinct()
        )
    )
    missing = sorted(KIND_LABELS[kind] for kind in affected if not can_edit_kind(user, kind))
    if missing:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Die Rolle ist auch bei {', '.join(missing)} vergeben. Zusammenlegen darf nur, "
            "wer dort pflegen darf.",
        )
    rows = list(db.scalars(select(Responsibility).where(Responsibility.role_id == role.id)))
    moved = dropped = 0
    for row in rows:
        kind = db.scalar(select(Subject.kind).where(Subject.id == row.subject_id)) or "software"
        # Das Ziel gilt danach überall, wo die Rolle stand
        if kind == "software":
            target.for_software = True
        elif kind == "team":
            target.for_team = True
        else:
            target.for_drive = True
        if row.kind == "extern":
            target.allow_external = True
        twin = select(Responsibility.id).where(
            Responsibility.subject_id == row.subject_id, Responsibility.role_id == target.id
        )
        if db.scalar(same_holder(twin, row)) is not None:
            db.delete(row)
            dropped += 1
        else:
            row.role_id = target.id
            moved += 1
    name = role.name
    with _no_race(db):
        db.flush()
        db.delete(role)
        _audit(
            db,
            request,
            user,
            "rollen_zusammengelegt",
            "rolle",
            str(target.id),
            {"von": name, "nach": target.name, "verschoben": moved, "doppelt": dropped},
        )
        db.commit()
    return _roles_out(db)


@router.put("/roles-order")
def order_roles(request: Request, body: RoleOrderIn, user: Editor, db: DbDep) -> list[RoleOut]:
    roles = {role.id: role for role in all_roles(db)}
    if set(body.ids) != set(roles) or len(body.ids) != len(roles):
        raise _invalid("Die Reihenfolge muss alle Rollen genau einmal enthalten.")
    for position, role_id in enumerate(body.ids):
        roles[role_id].position = position
    _audit(db, request, user, "rollen_sortiert", "rolle", "mehrere", {})
    db.commit()
    return _roles_out(db)


# --- Mehrfachaktionen -----------------------------------------------------------------------


class PersonRef(BaseModel):
    """Wen eine Mehrfachaktion betrifft: eine Stelle oder eine Person direkt."""

    kind: Literal["stelle", "person"] = "person"
    oid: str | None = Field(default=None, pattern=OID_PATTERN)
    name: str = Field(default="", max_length=160)
    position_id: int | None = Field(default=None, ge=1, le=2_000_000_000, strict=True)

    @field_validator("name")
    @classmethod
    def plain_name(cls, value: str) -> str:
        return _single_line(value)

    @model_validator(mode="after")
    def given(self) -> PersonRef:
        if self.kind == "person" and (not self.oid or not self.name):
            raise ValueError("Bitte wähle eine Person aus Entra.")
        if self.kind == "stelle" and self.position_id is None:
            raise ValueError("Bitte wähle eine Stelle.")
        return self


class SubjectBulk(BaseModel):
    ids: list[ListId] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["hinzufuegen", "entfernen", "ersetzen", "loeschen"]
    role_id: int | None = Field(default=None, ge=1, le=2_000_000_000)
    person: PersonRef | None = None
    new_person: PersonRef | None = None

    @model_validator(mode="after")
    def complete(self) -> SubjectBulk:
        if self.action != "loeschen" and self.person is None:
            raise ValueError("Bitte wähle eine Stelle oder Person.")
        if self.action == "hinzufuegen" and self.role_id is None:
            raise ValueError("Bitte wähle eine Rolle.")
        if self.action == "ersetzen" and self.new_person is None:
            raise ValueError("Bitte wähle, wer übernimmt.")
        return self


class ExportIn(BaseModel):
    ids: list[ListId] | None = Field(default=None, max_length=MAX_IDS)


def _bulk_subjects(
    db: Session, user: CurrentUser, ids: list[int]
) -> list[tuple[Subject, SubjectOut]]:
    found = _subjects(db, user, set(ids))
    if len(found) != len(set(ids)):
        raise _invalid("Nicht alle Einträge gibt es noch.")
    return found


@dataclass(frozen=True)
class Target:
    """Stelle oder Person direkt einer Mehrfachaktion, mit Text für die Vorschau."""

    kind: str
    oid: str
    position_id: int | None
    label: str

    def matches(self, person: PersonOut) -> bool:
        if self.kind == "stelle":
            return person.kind == "stelle" and person.position_id == self.position_id
        return person.kind == "intern" and person.oid == self.oid

    def where(self) -> Any:
        if self.kind == "stelle":
            return Responsibility.inventory_position_id == self.position_id
        return (Responsibility.kind == "intern") & (Responsibility.oid == self.oid)

    def put(self, row: Responsibility) -> None:
        """Setzt die Zeile auf dieses Ziel (beim Ersetzen und Eintragen)."""
        if self.kind == "stelle":
            row.kind = "stelle"
            row.inventory_position_id = self.position_id
            row.oid = None
            row.name = ""
        else:
            row.kind = "intern"
            row.inventory_position_id = None
            row.oid = self.oid
            row.name = self.label
        row.needs_position = False


def _audit_target(ref: PersonRef | None) -> dict[str, Any] | None:
    """Wen eine Mehrfachaktion betraf, für das Audit-Log (Stelle oder Objekt-ID, kein Name)."""
    if ref is None:
        return None
    if ref.kind == "stelle":
        return {"art": "stelle", "stelle": ref.position_id}
    return {"art": "person", "oid": (ref.oid or "").lower()}


def _target(db: Session, ref: PersonRef | None) -> Target | None:
    if ref is None:
        return None
    if ref.kind == "stelle":
        position = load_position(db, ref.position_id)
        label = f"{position.number} {position.name}"
        return Target("stelle", "", position.id, f"Stelle {label}")
    return Target("person", (ref.oid or "").lower(), None, ref.name)


def _roles_of(out: SubjectOut, target: Target) -> list[PersonOut]:
    return [person for person in out.people if target.matches(person)]


def _plan(
    db: Session, user: CurrentUser, body: SubjectBulk, found: list[tuple[Subject, SubjectOut]]
) -> Plan:
    plan = Plan(delete=body.action == "loeschen")
    role = db.get(ResponsibilityRole, body.role_id) if body.role_id else None
    if body.action == "hinzufuegen" and (role is None or not role.offered):
        raise _invalid("Diese Rolle gibt es nicht oder sie wird nicht mehr angeboten.")
    target = _target(db, body.person)
    new_target = _target(db, body.new_person)
    if body.action == "ersetzen" and target == new_target:
        raise _invalid("Wähle zwei verschiedene Stellen oder Personen.")
    name = target.label if target else ""
    new_name = new_target.label if new_target else ""
    for subject, out in found:
        if not can_edit_kind(user, subject.kind):
            plan.add_blocked(subject.id, f"keine Berechtigung für {KIND_LABELS[subject.kind]}")
            continue
        own = _roles_of(out, target) if target else []
        current = [person.role for person in own]
        if body.action == "loeschen":
            if subject.kind == "software":
                plan.add_blocked(subject.id, "Software löschst du unter Software")
            else:
                plan.add_change(subject.id, out.title, out.title, "gelöscht")
        elif body.action == "hinzufuegen" and role is not None:
            if not role_fits(role, subject.kind):
                plan.add_blocked(subject.id, f"Rolle gilt nicht für {KIND_LABELS[subject.kind]}")
            elif any(person.role_id == role.id for person in own):
                plan.same.append(subject.id)
            elif len(out.people) >= PEOPLE_MAX:
                plan.add_blocked(subject.id, f"hat schon {PEOPLE_MAX} Zuständige")
            else:
                plan.add_change(
                    subject.id,
                    out.title,
                    ", ".join(_short(p) for p in out.people if p.role_id == role.id) or "niemand",
                    f"+ {name} ({role.name})",
                )
        elif body.action == "entfernen":
            if not current:
                plan.same.append(subject.id)
            else:
                plan.add_change(subject.id, out.title, f"{name} ({', '.join(current)})", "niemand")
        else:
            if not current:
                plan.same.append(subject.id)
            else:
                plan.add_change(
                    subject.id,
                    out.title,
                    f"{name} ({', '.join(current)})",
                    f"{new_name} ({', '.join(current)})",
                )
    return plan


def _short(person: PersonOut) -> str:
    if person.kind == "stelle":
        return person.name or f"Stelle {person.position_label} (unbesetzt)"
    return person.name


@router.post("/bulk/preview")
def bulk_preview(body: SubjectBulk, user: Reader, db: DbDep) -> BulkPreview:
    found = _bulk_subjects(db, user, body.ids)
    return _plan(db, user, body, found).preview(len(found))


@router.post("/bulk/apply")
def bulk_apply(
    request: Request, body: SubjectBulk, user: Reader, db: DbDep, settings: SettingsDep
) -> BulkResult:
    found = _bulk_subjects(db, user, body.ids)
    plan = _plan(db, user, body, found)
    with _no_race(db):
        return run_bulk(db, settings, "zustaendigkeiten.eintrag", user, body, _ip(request), plan)


@register_bulk(
    "zustaendigkeiten.eintrag",
    SubjectBulk,
    ("Eintrag", "Einträge"),
    "/bestand/zustaendigkeiten",
    READ_ROLES,
)
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: SubjectBulk, ip: str | None
) -> BulkResult:
    found = _bulk_subjects(db, user, body.ids)
    plan = _plan(db, user, body, found)
    chosen = set(plan.change)
    target = _target(db, body.person)
    new_target = _target(db, body.new_person)
    for subject, _ in found:
        if subject.id not in chosen:
            continue
        if body.action == "loeschen":
            _remove_subject(db, subject)
        elif body.action == "hinzufuegen" and body.role_id is not None and target is not None:
            # Höchstzahl auch bei gleichzeitigen Anfragen
            db.execute(select(Subject.id).where(Subject.id == subject.id).with_for_update())
            if count_people(db, subject.id) >= PEOPLE_MAX:
                continue
            row = Responsibility(
                subject_id=subject.id,
                role_id=body.role_id,
                position=next_position(db, subject.id),
            )
            target.put(row)
            db.add(row)
        elif body.action == "entfernen" and target is not None:
            db.execute(
                delete(Responsibility).where(
                    Responsibility.subject_id == subject.id, target.where()
                )
            )
        elif target is not None and new_target is not None:
            taken = set(
                db.scalars(
                    select(Responsibility.role_id).where(
                        Responsibility.subject_id == subject.id, new_target.where()
                    )
                )
            )
            for row in db.scalars(
                select(Responsibility).where(
                    Responsibility.subject_id == subject.id, target.where()
                )
            ):
                if row.role_id in taken:
                    db.delete(row)
                else:
                    new_target.put(row)
        db.flush()
    result = plan.result()
    write_audit(
        db,
        module=MODULE,
        action=f"zustaendigkeiten.mehrfach_{body.action}",
        user_id=user.user_id,
        object_type="eintrag",
        object_id="mehrere",
        ip=ip,
        details={
            "rolle": body.role_id,
            "von": _audit_target(body.person),
            "nach": _audit_target(body.new_person),
            "eintraege": result.affected,
            "gleich": result.unchanged,
            "uebersprungen": result.skipped,
        },
    )
    db.commit()
    return result


# --- Excel-Export ---------------------------------------------------------------------------


def _person_text(person: PersonOut) -> str:
    if person.kind == "extern":
        return f"{person.name} ({person.partner_name})" if person.partner_name else person.name
    if person.kind == "stelle":
        return f"{person.name or 'unbesetzt'} (Stelle {person.position_label})"
    return person.name


@router.post("/export")
def export(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    """Alle oder die gewählten Gegenstände: je Rolle eine Spalte mit den Zuständigen."""
    found = [out for _, out in _subjects(db, user, set(body.ids) if body.ids is not None else None)]
    found.sort(key=lambda out: (out.title.lower(), out.id))
    roles = all_roles(db)
    header: list[Cell] = ["Gegenstand", "Art", "Pfad oder Hersteller", "Besitzer (Entra)"]
    header += [role.name for role in roles]
    header.append("Hinweise")
    table: list[list[Cell]] = [header]
    for out in found:
        row: list[Cell] = [
            out.title,
            KIND_LABELS.get(out.kind, out.kind),
            out.detail or None,
            ", ".join(o.name for o in out.owners if o.enabled) or None,
        ]
        for role in roles:
            names = [_person_text(p) for p in out.people if p.role_id == role.id]
            row.append(", ".join(names) or None)
        row.append(", ".join(out.hints) or None)
        table.append(row)
    write_audit(
        db,
        module=MODULE,
        action="zustaendigkeiten.exportiert",
        user_id=user.user_id,
        object_type="eintrag",
        object_id="mehrere",
        ip=_ip(request),
        details={"eintraege": len(found)},
    )
    db.commit()
    return download([Sheet(name="Zuständigkeiten", rows=table)], "zustaendigkeiten.xlsx")
