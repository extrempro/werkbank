"""Eintritte: Liste, Einzelheiten und die Schritte der Bereiche.

Wer IT-Bestand, Lizenzverwaltung oder Software lesen darf, sieht die Eintritte, in denen sein
Bereich eine Aufgabe hat. Einzelne Aufgaben gibt es nur zum eigenen Bereich, von den anderen
steht dort nur die Zahl. Anlegen, ändern und absagen dürfen ``Bestand.Editor`` und
``Lizenzen.Verwaltung``. Audit ohne Namen.
"""

from collections.abc import Iterable
from datetime import date, datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkId
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.people import oid_of, user_oids
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.validation import plain_line
from werkbank.core.xlsx import download, table
from werkbank.modules.inventory.api import MODULE, ObjectId, _audit, client_ip
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.inventory.entries import (
    ACCOUNT,
    AREAS,
    CUSTOM,
    ENTRY_CANCELLED,
    ENTRY_DONE,
    ENTRY_OPEN,
    MUST,
    TAKEOVER,
    TAKEOVER_TITLE,
    Area,
    TemplateStep,
    due_of,
    finish,
    full_name,
    holder_name,
    local_day,
    log,
    open_tasks,
    position_problem,
    ready_tasks,
    reserved,
    same_person,
    settle,
    waiting,
)
from werkbank.modules.inventory.entry_links import (
    QuotaInfo,
    account_hints,
    issues_of,
    listed_titles,
    name_mark,
    planned_packages,
    quota_infos,
    recognise,
    reported,
)
from werkbank.modules.inventory.entry_mails import (
    FAILED,
    RUNNING,
    SENT,
    UNCLEAR,
    forget_lead,
    forget_mail,
    lead_missing,
    mail_blocked,
    missing_pages,
    retry_at,
    sending,
    stuck,
)
from werkbank.modules.inventory.entry_templates_api import TemplateOut, templates_out
from werkbank.modules.inventory.exits_api import DECIDE, INVENTORY, LICENSES, SOFTWARE_ROLES
from werkbank.modules.inventory.issues import ACTIVE_STATES
from werkbank.modules.inventory.models import (
    InventoryEntry,
    InventoryEntryEvent,
    InventoryEntryTask,
    InventoryEntryTemplate,
    InventoryIssue,
    InventoryPersonState,
    InventoryPosition,
    InventoryRoom,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.people import (
    PeopleError,
    PeopleFinder,
    PersonLookup,
    get_people_finder,
    get_person_lookup,
)
from werkbank.modules.inventory.person_change import (
    DeviceChoices,
    change_person,
    devices_of,
    lock_changes,
)
from werkbank.modules.inventory.staff import (
    PersonIn,
    PersonOut,
    _department,
    add_staff_event,
    next_number,
    position_state,
    record_changes,
)
from werkbank.modules.inventory.successions import owners
from werkbank.modules.inventory.ticket_links import actor_name, link_ticket, notify_done
from werkbank.modules.licensing.deviations import shortages
from werkbank.modules.licensing.models import LicPackage, LicPosition
from werkbank.modules.software.models import SoftwareUser
from werkbank.modules.software.persons_api import AddIn, add_to_list
from werkbank.modules.software.persons_api import PersonIn as ListPersonIn
from werkbank.modules.tickets.access import AccessDep

router = APIRouter(prefix="/api/inventory/entries")

READ: dict[str, tuple[str, ...]] = {
    "bestand": INVENTORY,
    "lizenz": LICENSES,
    "software": SOFTWARE_ROLES,
}
EDIT: dict[str, tuple[str, ...]] = {
    "bestand": (Role.INVENTORY_EDITOR,),
    "lizenz": (Role.LICENSE_MANAGER,),
    "software": (Role.SOFTWARE_MANAGER,),
}
AREA_LABELS = {"lizenz": "Lizenzverwaltung", "bestand": "IT-Bestand", "software": "Software"}

Reader = Annotated[CurrentUser, Depends(require_roles(*INVENTORY, *LICENSES, *SOFTWARE_ROLES))]
Editor = Annotated[CurrentUser, Depends(require_roles(*DECIDE, Role.SOFTWARE_MANAGER))]
Decider = Annotated[CurrentUser, Depends(require_roles(*DECIDE))]
AccountEditor = Annotated[CurrentUser, Depends(require_roles(*EDIT["lizenz"]))]
StockEditor = Annotated[CurrentUser, Depends(require_roles(*EDIT["bestand"]))]
SoftwareEditor = Annotated[CurrentUser, Depends(require_roles(*EDIT["software"]))]
Lookup = Annotated[PersonLookup, Depends(get_person_lookup)]

# Der erste Tag darf schon vorbei sein, wenn der Bescheid zu spät kam
PAST_DAYS = 31
FUTURE_DAYS = 730
TASKS_MAX = 60


def allowed(user: CurrentUser, rules: dict[str, tuple[str, ...]]) -> set[str]:
    """Bereiche, deren Aufgaben ``user`` nach ``rules`` sehen bzw. erledigen darf."""
    return {area for area, roles in rules.items() if user.has_any_role(*roles)}


def _today() -> date:
    return local_day(now_utc())


def _conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=409, detail=detail)


def _invalid(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)


# --- Schemas ------------------------------------------------------------------------------


class EntryPositionOut(BaseModel):
    id: int
    number: str
    name: str
    department: str
    # Farbe und Kürzel dazu
    department_ref: DepartmentRef | None
    # Nummer in der Lizenzverwaltung (Link für Lizenz-Rollen)
    license_id: int | None = None


class AreaState(BaseModel):
    area: Area
    open: int
    total: int


class SuccessionOut(BaseModel):
    # Wer beim Anlegen an der Stelle stand
    replaces: str
    replaces_oid: str | None
    # Letzter Tag dieser Person
    leave_on: date
    # Die neue Person steht jetzt selbst an der Stelle
    taken_over: bool


class EntrySummary(BaseModel):
    id: int
    name: str
    person_oid: str | None
    person_upn: str
    first_day: date
    # None auch ohne Leserecht für Stellen, wie bei Austritten
    position: EntryPositionOut | None
    state: str
    areas: list[AreaState]
    # Offene Aufgaben, die heute oder früher fällig sind
    due: int
    # Etwas Offenes, das diese Person jetzt erledigen kann
    mine: bool
    # Nachfolge an einer besetzten Stelle; None auch ohne Leserecht für Stellen
    succession: SuccessionOut | None
    created_at: datetime


class EntryListOut(BaseModel):
    entries: list[EntrySummary]


class EntryWorkplaceOut(BaseModel):
    id: int
    number: str
    room: str


class EntryTaskOut(BaseModel):
    id: int
    kind: str
    title: str
    area: Area
    due: date
    # Wartet auf das Konto in Entra
    waiting: bool
    done_at: datetime | None
    done_by: str
    done_by_oid: str | None
    # Was der Server dieser Person für die Aufgabe anbietet
    can_finish: bool
    can_reopen: bool
    can_drop: bool
    # Software: Name der Entra-Gruppen, denen die Nutzerliste folgt
    groups: list[str] = []
    # Software: „Auf die Nutzerliste setzen“
    can_assign: bool = False
    # Nachfolge: „Stelle übergeben“
    can_take_over: bool = False
    # „Arbeitsplatz einrichten“: was die Stelle schon hat, und ob sich hier einer anlegen lässt
    workplaces: list[EntryWorkplaceOut] = []
    can_add_workplace: bool = False


class IssueRef(BaseModel):
    id: int
    number: str
    state: str


class PlannedPackageOut(BaseModel):
    name: str
    group: str
    # Mehr geplant als gekauft
    shortage: str


class EntryMailState(BaseModel):
    """Mail am ersten Tag und Info an die Führungskraft."""

    # ohne: gehört nicht dazu; wartet: auf das Konto; geplant: am ersten Tag von selbst
    state: Literal["ohne", "wartet", "geplant", "laeuft", "gesendet", "fehler", "unklar"]
    at: datetime | None
    to: str
    error: str
    # Nächster eigener Versuch nach einem Fehler
    retry_at: datetime | None
    can_send: bool
    # Seiten, die nicht freigegeben sind: Von selbst geht die Mail so nicht hinaus
    missing: int
    # Leer, laeuft, gesendet oder unklar
    lead_state: str
    lead_at: datetime | None
    # Was der Führungskraft noch nicht als bereit gemeldet werden kann
    lead_missing: list[str]
    can_send_lead: bool


class AccountHintOut(BaseModel):
    oid: str
    name: str
    upn: str


class EntryEventOut(BaseModel):
    at: datetime
    text: str
    user_name: str
    user_oid: str | None


class EntryOut(EntrySummary):
    first_name: str
    last_name: str
    lead_oid: str | None
    lead_name: str
    template_name: str
    # Nur Aufgaben der Bereiche, die diese Person lesen darf
    tasks: list[EntryTaskOut]
    events: list[EntryEventOut]
    can_decide: bool
    # Konto bestätigen bzw. die Bestätigung zurücknehmen
    can_account: bool
    # Kennung ohne Namen, wie sie in Tickets steht
    number: str
    # Ausgaben an die Person seit dem Anlegen (nur IT-Bestand)
    issues: list[IssueRef]
    # Pakete der Stelle (nur Lizenzverwaltung); None: nicht sichtbar
    packages: list[PlannedPackageOut] | None
    # Vermutlich das neue Konto; nur für die Rolle, die es bestätigt
    account_hints: list[AccountHintOut]
    # Der letzte Abgleich mit Entra fand das bestätigte Konto deaktiviert oder gelöscht
    account_inactive: bool
    # None: nicht sichtbar (nur IT-Bestand und Lizenzverwaltung)
    mail: EntryMailState | None


class FreePositionOut(EntryPositionOut):
    # Name, der ohne Konto schon an der Stelle steht, z. B. aus der Personalliste
    person_text: str


class OccupiedPositionOut(EntryPositionOut):
    # Wer dort gerade steht, auch ein Name ohne Konto
    holder: str


class ReportedOut(BaseModel):
    """Neu in der Personalliste, noch ohne Eintritt."""

    position_id: int
    name: str
    number: str
    title: str
    department: str
    # Farbe und Kürzel dazu
    department_ref: DepartmentRef | None


class EntryOptionsOut(BaseModel):
    templates: list[TemplateOut]
    positions: list[FreePositionOut]
    # Besetzt und noch ohne Nachfolge
    occupied: list[OccupiedPositionOut]
    departments: list[DepartmentRef]


def first_day_problem(day: date) -> str:
    """Warum dieser erste Tag nicht geht (leer: in Ordnung)."""
    today = _today()
    if day < today - timedelta(days=PAST_DAYS):
        return "Der erste Tag liegt mehr als einen Monat zurück."
    if day > today + timedelta(days=FUTURE_DAYS):
        return "Der erste Tag liegt mehr als zwei Jahre in der Zukunft."
    return ""


def leave_problem(day: date) -> str:
    """Warum dieser letzte Tag nicht geht (leer: in Ordnung)."""
    today = _today()
    if not today - timedelta(days=PAST_DAYS) <= day <= today + timedelta(days=FUTURE_DAYS):
        return "Der letzte Tag liegt zu weit weg."
    return ""


class EntryBase(BaseModel):
    first_name: str = Field(min_length=1, max_length=80)
    last_name: str = Field(min_length=1, max_length=110)
    first_day: date
    lead: PersonIn | None = None

    @field_validator("first_name", "last_name")
    @classmethod
    def plain(cls, value: str) -> str:
        return plain_line(value, required=True)

    @property
    def name(self) -> str:
        return f"{self.first_name} {self.last_name}"


class NewPositionIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    department_id: BulkId | None = None

    @field_validator("name")
    @classmethod
    def plain(cls, value: str) -> str:
        return plain_line(value, required=True)


class EntryCreateIn(EntryBase):
    template_id: BulkId
    # Aufgaben der Vorlage, die hier nicht nötig sind
    skip: list[str] = Field(default=[], max_length=60)
    position_id: BulkId | None = None
    new_position: NewPositionIn | None = None
    # Nur bei einer besetzten Stelle: letzter Tag der bisherigen Person
    leave_on: date | None = None
    # Es gibt schon einen offenen Eintritt mit diesem Namen, es ist aber eine andere Person
    confirm_duplicate: bool = False
    # Ticket, das gleich verknüpft wird (freiwillig)
    ticket_number: int | None = Field(default=None, ge=1, le=1_000_000_000_000)

    @field_validator("first_day")
    @classmethod
    def in_range(cls, value: date) -> date:
        if problem := first_day_problem(value):
            raise ValueError(problem)
        return value

    @model_validator(mode="after")
    def one_position(self) -> EntryCreateIn:
        if (self.position_id is None) == (self.new_position is None):
            raise ValueError("Entweder eine vorhandene oder eine neue Stelle")
        if self.leave_on is not None:
            if self.position_id is None:
                raise ValueError("Eine neue Stelle hat keine Nachfolge")
            if problem := leave_problem(self.leave_on):
                raise ValueError(problem)
        return self


class EntryChangeIn(EntryBase):
    position_id: BulkId
    # Nur bei einer Nachfolge
    leave_on: date | None = None


class TakeoverIn(BaseModel):
    """Wechsel an der Stelle; ``person_oid`` und ``holder``: wer dort laut Anzeige steht."""

    # Leer: kein Konto
    person_oid: str | None = Field(default=None, min_length=36, max_length=36)
    # Leer: Die Stelle ist inzwischen frei
    holder: str = Field(max_length=250)
    devices: DeviceChoices = []


class EntryTaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    area: Area
    due_on: date

    @field_validator("title")
    @classmethod
    def plain(cls, value: str) -> str:
        return plain_line(value, required=True)

    @field_validator("due_on")
    @classmethod
    def in_range(cls, value: date) -> date:
        today = _today()
        if not today <= value <= today + timedelta(days=FUTURE_DAYS):
            raise ValueError("Die Frist liegt zwischen heute und in zwei Jahren")
        return value


class AccountIn(BaseModel):
    oid: str = Field(min_length=36, max_length=36)


class EntriesExportIn(BaseModel):
    # Die Einträge in der Reihenfolge der Liste
    ids: list[BulkId] = Field(max_length=MAX_IDS)


# --- Ausgabe ------------------------------------------------------------------------------


def _positions(db: Session, ids: Iterable[int | None]) -> dict[int, EntryPositionOut]:
    wanted = {value for value in ids if value is not None}
    if not wanted:
        return {}
    rows = db.execute(
        select(InventoryPosition, LicPosition.id)
        .outerjoin(LicPosition, LicPosition.inventory_position_id == InventoryPosition.id)
        .where(InventoryPosition.id.in_(wanted))
    )
    departments = department_refs(db)
    return {
        row.id: EntryPositionOut(
            id=row.id,
            number=row.number,
            name=row.name,
            department=department.name if department else "",
            department_ref=department,
            license_id=license_id,
        )
        for row, license_id in rows
        for department in [departments.get(row.department_id or 0)]
    }


def _visible(entry: InventoryEntry, user: CurrentUser) -> bool:
    return user.has_any_role(*DECIDE) or bool(
        allowed(user, READ) & {task.area for task in entry.tasks}
    )


def _succession(entry: InventoryEntry) -> SuccessionOut | None:
    if not entry.succession or entry.leave_on is None:
        return None
    return SuccessionOut(
        replaces=entry.replaces_name,
        replaces_oid=entry.replaces_oid,
        leave_on=entry.leave_on,
        taken_over=all(task.done_at is not None for task in entry.tasks if task.kind == TAKEOVER),
    )


def _summary(
    entry: InventoryEntry, position: EntryPositionOut | None, user: CurrentUser, today: date
) -> EntrySummary:
    pending = open_tasks(entry)
    return EntrySummary(
        id=entry.id,
        name=full_name(entry),
        person_oid=entry.person_oid,
        person_upn=entry.person_upn,
        first_day=entry.first_day,
        position=position,
        state=entry.state,
        areas=[
            AreaState(
                area=area,
                open=sum(1 for task in pending if task.area == area),
                total=sum(1 for task in entry.tasks if task.area == area),
            )
            for area in AREAS
            if any(task.area == area for task in entry.tasks)
        ],
        due=sum(1 for task in pending if due_of(entry, task) <= today),
        mine=bool(ready_tasks(entry, allowed(user, EDIT))),
        created_at=entry.created_at,
        succession=_succession(entry) if user.has_any_role(*INVENTORY, *LICENSES) else None,
    )


def visible_entries(db: Session, user: CurrentUser) -> list[InventoryEntry]:
    """Alle Eintritte, in denen ein Bereich der Person vorkommt, nächster erster Tag zuerst."""
    rows = db.scalars(
        select(InventoryEntry).order_by(InventoryEntry.first_day, InventoryEntry.id)
    ).all()
    return [row for row in rows if _visible(row, user)]


def _summaries(db: Session, rows: list[InventoryEntry], user: CurrentUser) -> list[EntrySummary]:
    see_positions = user.has_any_role(*INVENTORY, *LICENSES)
    positions = _positions(db, (row.position_id for row in rows)) if see_positions else {}
    today = _today()
    return [_summary(row, positions.get(row.position_id or 0), user, today) for row in rows]


def _is_workplace_task(task: InventoryEntryTask) -> bool:
    """Aufgabe aus den mitgelieferten Vorlagen; ältere Eintritte kennen nur den Titel."""
    return (
        task.kind == CUSTOM
        and task.area == "bestand"
        and (task.step == "platz" or task.title.strip().lower() == "arbeitsplatz einrichten")
    )


def _workplaces(db: Session, entry: InventoryEntry) -> list[EntryWorkplaceOut]:
    if entry.position_id is None:
        return []
    rows = db.execute(
        select(InventoryWorkplace.id, InventoryWorkplace.number, InventoryRoom.name)
        .join(
            InventoryWorkplacePosition,
            InventoryWorkplacePosition.workplace_id == InventoryWorkplace.id,
        )
        .outerjoin(InventoryRoom, InventoryRoom.id == InventoryWorkplace.room_id)
        .where(InventoryWorkplacePosition.position_id == entry.position_id)
        .order_by(InventoryWorkplace.number)
    )
    return [EntryWorkplaceOut(id=key, number=number, room=room or "") for key, number, room in rows]


def _task_out(
    entry: InventoryEntry,
    task: InventoryEntryTask,
    user: CurrentUser,
    oid: str | None,
    quota: QuotaInfo | None,
    workplaces: list[EntryWorkplaceOut],
) -> EntryTaskOut:
    mine = user.has_any_role(*EDIT[task.area]) and entry.state != ENTRY_CANCELLED
    by_hand = task.kind not in (*MUST, TAKEOVER)
    done = task.done_at is not None
    blocked = waiting(entry, task)
    place = _is_workplace_task(task)
    return EntryTaskOut.model_validate(
        {
            "id": task.id,
            "kind": task.kind,
            "title": task.title,
            "area": task.area,
            "due": due_of(entry, task),
            "waiting": blocked and not done,
            "done_at": task.done_at,
            "done_by": task.done_by,
            "done_by_oid": oid,
            "can_finish": mine and by_hand and not done and not blocked,
            "can_reopen": mine and by_hand and done,
            "groups": list(quota.groups) if quota and quota.follows_group else [],
            "can_assign": (
                mine and not done and not blocked and quota is not None and not quota.follows_group
            ),
            "workplaces": workplaces if place else [],
            "can_add_workplace": (
                place
                and mine
                and not done
                and not blocked
                and not workplaces
                and entry.position_id is not None
            ),
            "can_take_over": mine and task.kind == TAKEOVER and not done and not blocked,
            "can_drop": (
                user.has_any_role(*DECIDE)
                and by_hand
                and not done
                and entry.state != ENTRY_CANCELLED
            ),
        }
    )


def _packages(db: Session, entry: InventoryEntry) -> list[PlannedPackageOut]:
    rows = db.scalars(
        select(LicPackage)
        .where(LicPackage.id.in_(planned_packages(db, entry.position_id)))
        .order_by(LicPackage.sort, LicPackage.name)
    ).all()
    short = shortages(db) if rows and entry.state == ENTRY_OPEN else {}
    return [
        PlannedPackageOut(name=row.name, group=row.group_name, shortage=short.get(row.sku_id, ""))
        for row in rows
    ]


def _hints(db: Session, entry: InventoryEntry, user: CurrentUser) -> list[AccountHintOut]:
    if not user.has_any_role(*EDIT["lizenz"]):
        return []
    return [
        AccountHintOut(oid=row.oid, name=row.name, upn=row.upn) for row in account_hints(db, entry)
    ]


def _inactive(db: Session, oid: str | None) -> bool:
    if oid is None:
        return False
    state = db.get(InventoryPersonState, oid)
    return state is not None and state.inactive_since is not None


def _mail_state(db: Session, entry: InventoryEntry, user: CurrentUser) -> EntryMailState | None:
    if not user.has_any_role(*INVENTORY, *LICENSES):
        return None
    now = now_utc()
    state: Literal["ohne", "wartet", "geplant", "laeuft", "gesendet", "fehler", "unklar"]
    if entry.mail_state == SENT:
        state = "gesendet"
    elif not entry.mail or entry.state == ENTRY_CANCELLED:
        state = "ohne"
    elif entry.mail_state == RUNNING:
        state = "unklar" if stuck(entry.mail_state, entry.mail_at, now) else "laeuft"
    elif entry.mail_state == UNCLEAR:
        state = "unklar"
    elif entry.mail_state == FAILED:
        state = "fehler"
    else:
        state = "geplant" if entry.person_oid else "wartet"
    decide = user.has_any_role(*DECIDE)
    missing = lead_missing(db, entry)
    lead_unclear = stuck(entry.lead_state, entry.lead_mail_at, now)
    return EntryMailState(
        state=state,
        at=entry.mail_at,
        to=entry.mail_to,
        error=entry.mail_error,
        retry_at=retry_at(entry),
        can_send=decide and not mail_blocked(entry, now),
        missing=missing_pages(db, entry) if state != "ohne" and state != "gesendet" else 0,
        lead_state="unklar" if lead_unclear else entry.lead_state,
        lead_at=entry.lead_mail_at,
        lead_missing=missing,
        can_send_lead=(
            decide
            and entry.state != ENTRY_CANCELLED
            and entry.lead_oid is not None
            and (not entry.lead_state or lead_unclear)
            and not missing
        ),
    )


def entry_out(db: Session, entry: InventoryEntry, user: CurrentUser) -> EntryOut:
    can_read = allowed(user, READ)
    tasks = [task for task in entry.tasks if task.area in can_read]
    events = db.scalars(
        select(InventoryEntryEvent)
        .where(
            InventoryEntryEvent.entry_id == entry.id,
            InventoryEntryEvent.area.in_({"", *can_read}),
        )
        .order_by(InventoryEntryEvent.occurred_at.desc(), InventoryEntryEvent.id.desc())
    ).all()
    oids = user_oids(db, [*(task.done_by_id for task in tasks), *(e.user_id for e in events)])
    summary = _summaries(db, [entry], user)[0]
    quotas = quota_infos(db, [task.quota_id for task in tasks if task.quota_id is not None])
    issues = issues_of(db, entry) if "bestand" in can_read else []
    workplaces = _workplaces(db, entry) if any(map(_is_workplace_task, tasks)) else []
    return EntryOut(
        **summary.model_dump(),
        first_name=entry.first_name,
        last_name=entry.last_name,
        lead_oid=entry.lead_oid,
        lead_name=entry.lead_name,
        template_name=entry.template_name,
        tasks=[
            _task_out(
                entry,
                task,
                user,
                oid_of(oids, task.done_by_id),
                quotas.get(task.quota_id or 0),
                workplaces,
            )
            for task in tasks
        ],
        events=[
            EntryEventOut(
                at=event.occurred_at,
                text=event.text,
                user_name=event.user_name,
                user_oid=oid_of(oids, event.user_id),
            )
            for event in events
        ],
        can_decide=user.has_any_role(*DECIDE) and entry.state == ENTRY_OPEN,
        can_account=user.has_any_role(*EDIT["lizenz"]) and entry.state != ENTRY_CANCELLED,
        number=entry.number,
        issues=[IssueRef(id=row.id, number=row.number, state=row.state) for row in issues],
        packages=_packages(db, entry) if "lizenz" in can_read else None,
        account_hints=_hints(db, entry, user),
        account_inactive=_inactive(db, entry.person_oid),
        mail=_mail_state(db, entry, user),
    )


# --- Lesen --------------------------------------------------------------------------------


@router.get("")
def list_entries(user: Reader, db: DbDep) -> EntryListOut:
    """Offene und (12 Monate lang) geschlossene; die Oberfläche sucht und filtert."""
    return EntryListOut(entries=_summaries(db, visible_entries(db, user), user))


@router.get("/options")
def entry_options(user: Decider, db: DbDep) -> EntryOptionsOut:
    """Auswahl zum Anlegen und Ändern: Vorlagen, freie Stellen, Abteilungen."""
    free = list(
        db.scalars(
            select(InventoryPosition)
            .where(InventoryPosition.person_oid.is_(None))
            .order_by(InventoryPosition.name, InventoryPosition.number)
        )
    )
    taken = reserved(db)
    refs = _positions(db, (row.id for row in free if row.id not in taken))
    held = [
        row
        for row in db.scalars(
            select(InventoryPosition)
            .where(
                or_(InventoryPosition.person_oid.is_not(None), InventoryPosition.person_text != "")
            )
            .order_by(InventoryPosition.name, InventoryPosition.number)
        )
        if row.id not in taken
    ]
    held_refs = _positions(db, (row.id for row in held))
    return EntryOptionsOut(
        templates=templates_out(db),
        positions=[
            FreePositionOut(**refs[row.id].model_dump(), person_text=row.person_text)
            for row in free
            if row.id in refs
        ],
        occupied=[
            OccupiedPositionOut(**held_refs[row.id].model_dump(), holder=holder_name(row))
            for row in held
            if row.id in held_refs
        ],
        departments=list(department_refs(db).values()),
    )


@router.get("/reported")
def list_reported(user: Decider, db: DbDep) -> list[ReportedOut]:
    """Neue Namen aus der Personalliste, für die es noch keinen Eintritt gibt."""
    return [
        ReportedOut(
            position_id=item.position.id,
            name=item.position.person_text,
            number=item.position.number,
            title=item.position.name,
            department=item.department.name if item.department else "",
            department_ref=item.department,
        )
        for item in reported(db)
    ]


@router.post("/reported/{position_id}/decline")
def decline_reported(
    request: Request, position_id: ObjectId, user: Decider, db: DbDep
) -> list[ReportedOut]:
    """„Kein Eintritt nötig“; ein anderer Name an der Stelle erscheint wieder."""
    lock_changes(db)
    row = next((item.position for item in reported(db) if item.position.id == position_id), None)
    if row is None:
        raise _conflict("Dieser Vorschlag gilt nicht mehr.")
    row.entry_declined = name_mark(row.person_text)
    _audit(db, request, user, "eintritt_nicht_noetig", "stelle", row.id, {"nummer": row.number})
    db.commit()
    return list_reported(user, db)


@router.get("/people")
def search_entry_people(
    user: Decider,
    finder: Annotated[PeopleFinder, Depends(get_people_finder)],
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[PersonOut]:
    """Personen aus Entra: Führungskraft und Konto der neuen Person."""
    try:
        people = finder(q)
    except PeopleError as exc:
        raise HTTPException(
            status_code=503, detail=f"Die Suche in Entra ist gerade nicht möglich. {exc}"
        ) from exc
    return [PersonOut(**vars(person)) for person in people]


def _load(db: Session, entry_id: int, user: CurrentUser) -> InventoryEntry:
    row = db.get(InventoryEntry, entry_id, populate_existing=True)
    if row is None or not _visible(row, user):
        raise HTTPException(status_code=404, detail="Diesen Eintritt gibt es nicht.")
    return row


@router.get("/{entry_id}")
def read_entry(entry_id: ObjectId, user: Reader, db: DbDep) -> EntryOut:
    return entry_out(db, _load(db, entry_id, user), user)


STATES = {ENTRY_OPEN: "offen", ENTRY_DONE: "abgeschlossen", ENTRY_CANCELLED: "abgesagt"}


@router.post("/export")
def export_entries(body: EntriesExportIn, user: Reader, db: DbDep) -> Response:
    """Die Liste als Excel-Datei, nur mit Eintritten, die diese Person sehen darf."""
    found = {row.id: row for row in _summaries(db, visible_entries(db, user), user)}
    rows: list[list[Any]] = [
        [
            "Person",
            "Anmeldename",
            "Erster Tag",
            "Stelle",
            "Bezeichnung",
            "Abteilung",
            "Status",
            "Offene Aufgaben",
            "Davon fällig",
            "Angelegt",
        ]
    ]
    for row in (found[value] for value in dict.fromkeys(body.ids) if value in found):
        rows.append(
            [
                row.name,
                row.person_upn,
                row.first_day,
                row.position.number if row.position else "",
                row.position.name if row.position else "",
                row.position.department if row.position else "",
                STATES[row.state],
                sum(area.open for area in row.areas),
                row.due,
                row.created_at,
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="bestand.eintritte_exportiert",
        user_id=user.user_id,
        object_type="eintritt",
        object_id="mehrere",
        details={"zeilen": len(rows) - 1},
    )
    db.commit()
    return download([table("Eintritte", rows)], "eintritte.xlsx")


# --- Anlegen, ändern, absagen -----------------------------------------------------------------


def _editable(db: Session, entry_id: int, user: CurrentUser) -> InventoryEntry:
    """Der offene Eintritt zum Ändern. Zuerst die Reihe, damit der gelesene Stand gilt."""
    lock_changes(db)
    row = _load(db, entry_id, user)
    if row.state != ENTRY_OPEN:
        raise _conflict(f"Der Eintritt ist schon {STATES[row.state]}.")
    return row


def _not_sending(db: Session, entry: InventoryEntry) -> None:
    """Solange eine Mail unterwegs ist, gilt der Eintritt, für den sie gebaut wurde."""
    db.refresh(entry, with_for_update=True)
    if sending(entry, now_utc()):
        raise _conflict("Gerade geht eine Mail zu diesem Eintritt hinaus. Versuch es gleich noch.")


def _position(db: Session, position_id: int) -> InventoryPosition:
    row = db.get(
        InventoryPosition, position_id, with_for_update={"key_share": True}, populate_existing=True
    )
    if row is None:
        raise _conflict("Die Stelle gibt es nicht mehr.")
    return row


def _free_position(
    db: Session, position_id: int, name: str, entry_id: int | None = None
) -> InventoryPosition:
    row = _position(db, position_id)
    if row.id in reserved(db, except_id=entry_id):
        raise _conflict(f"Auf die Stelle {row.number} wartet schon ein anderer Eintritt.")
    problem = position_problem(row, name)
    if problem:
        raise _conflict(problem)
    return row


def _not_the_holder(position: InventoryPosition, name: str) -> None:
    """Steht dort nur ein Name und ist es derselbe, ist es keine Nachfolge."""
    if not position.person_oid and same_person(position.person_text, name):
        raise _conflict(
            f"An der Stelle {position.number} steht schon dieser Name. Wähl „Freie Stelle“."
        )


def _held_position(db: Session, position_id: int, name: str) -> InventoryPosition:
    """Besetzte Stelle für eine Nachfolge."""
    row = _position(db, position_id)
    if row.id in reserved(db):
        raise _conflict(f"Für die Stelle {row.number} gibt es schon einen offenen Eintritt.")
    holder = holder_name(row)
    if not holder:
        raise _conflict(f"Die Stelle {row.number} ist inzwischen frei. Wähl „Freie Stelle“.")
    _not_the_holder(row, name)
    return row


def _put_name(db: Session, user: CurrentUser, position: InventoryPosition, name: str) -> None:
    """Nur der Name an der Stelle, bis es das Konto gibt (leer: Stelle wieder frei)."""
    before = position_state(db, position)
    position.person_text = name
    record_changes(db, user, position, before, "Eintritt")


def _release(db: Session, user: CurrentUser, entry: InventoryEntry) -> None:
    """Nimmt den Namen wieder von der Stelle, wenn dort noch dieser steht."""
    if entry.position_id is None:
        return
    position = _position(db, entry.position_id)
    if not position.person_oid and same_person(position.person_text, full_name(entry)):
        _put_name(db, user, position, "")


def _new_position(
    db: Session, request: Request, user: CurrentUser, body: NewPositionIn
) -> InventoryPosition:
    # Hält die Abteilung fest, damit sie nicht gleichzeitig gelöscht wird
    _department(db, body.department_id)
    row = InventoryPosition(
        number=next_number(db, "stelle", InventoryPosition),
        name=body.name,
        department_id=body.department_id,
    )
    db.add(row)
    db.flush()
    add_staff_event(db, user, "Stelle angelegt mit einem Eintritt", position_id=row.id)
    _audit(db, request, user, "stelle_angelegt", "stelle", row.id, {"nummer": row.number})
    return row


def _check_duplicate(db: Session, name: str) -> None:
    for row in db.scalars(select(InventoryEntry).where(InventoryEntry.state == ENTRY_OPEN)):
        if same_person(full_name(row), name):
            raise _conflict(
                "Für diesen Namen gibt es schon einen offenen Eintritt. Ist es eine andere "
                "Person, klick noch einmal auf „Anlegen“."
            )


def _chosen_steps(template: InventoryEntryTemplate, skip: list[str]) -> list[TemplateStep]:
    steps = [TemplateStep.model_validate(step) for step in template.steps]
    dropped = set(skip)
    if any(step.kind in MUST for step in steps if step.id in dropped):
        raise _invalid("Das Konto und die Stelle gehören zu jedem Eintritt.")
    return [step for step in steps if step.id not in dropped]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_entry(
    request: Request, body: EntryCreateIn, user: Decider, access: AccessDep, db: DbDep
) -> EntryOut:
    lock_changes(db)
    template = db.get(InventoryEntryTemplate, body.template_id)
    if template is None:
        raise _conflict("Diese Vorlage gibt es nicht mehr.")
    steps = _chosen_steps(template, body.skip)
    # Inzwischen gelöschte Kontingente: Die Aufgabe bleibt, abgehakt wird sie von Hand
    quotas = quota_infos(db, [step.quota_id for step in steps if step.quota_id is not None])
    if not body.confirm_duplicate:
        _check_duplicate(db, body.name)
    if body.new_position is not None:
        position = _new_position(db, request, user, body.new_position)
    elif body.leave_on is not None:
        position = _held_position(db, body.position_id or 0, body.name)
    else:
        position = _free_position(db, body.position_id or 0, body.name)
    replaces = holder_name(position) if body.leave_on is not None else ""
    if body.leave_on is None:
        _put_name(db, user, position, body.name)
    entry = InventoryEntry(
        succession=body.leave_on is not None,
        replaces_name=replaces,
        replaces_oid=position.person_oid if body.leave_on is not None else None,
        leave_on=body.leave_on,
        first_name=body.first_name,
        last_name=body.last_name,
        first_day=body.first_day,
        position_id=position.id,
        lead_oid=body.lead.oid if body.lead else None,
        lead_name=body.lead.name if body.lead else "",
        template_name=template.name,
        mail=template.mail,
        created_at=now_utc(),
        created_by_id=user.user_id,
        tasks=[
            InventoryEntryTask(
                kind=step.kind,
                title=step.title,
                area=step.area,
                days=step.days,
                needs_account=step.needs_account,
                step=step.id,
                quota_id=step.quota_id if step.quota_id in quotas else None,
                sort=index,
            )
            for index, step in enumerate(steps)
        ],
    )
    if body.leave_on is not None:
        entry.tasks.append(
            InventoryEntryTask(
                kind=TAKEOVER,
                title=TAKEOVER_TITLE,
                area="bestand",
                due_on=body.leave_on,
                needs_account=True,
                sort=len(steps),
            )
        )
        add_staff_event(db, user, "Nachfolge angelegt", position_id=position.id)
    db.add(entry)
    db.flush()
    log(db, entry, user, f"Angelegt mit der Vorlage „{template.name}“")
    if body.ticket_number is not None:
        link_ticket(db, access, "eintritt", entry, body.ticket_number, user, actor_name(db, user))
    _audit(
        db,
        request,
        user,
        "eintritt_angelegt",
        "eintritt",
        entry.id,
        {
            "stelle": position.number,
            "neue_stelle": body.new_position is not None,
            "nachfolge": body.leave_on is not None,
            "ticket": body.ticket_number,
        },
    )
    db.commit()
    return entry_out(db, entry, user)


def _german(day: date) -> str:
    return f"{day.day}.{day.month}.{day.year}"


def _change_place(
    db: Session, user: CurrentUser, entry: InventoryEntry, body: EntryChangeIn
) -> str:
    """Name und Stelle ändern, solange es kein Konto gibt. Liefert den Text für den Verlauf."""
    renamed = (body.first_name, body.last_name) != (entry.first_name, entry.last_name)
    moved = body.position_id != entry.position_id
    if not renamed and not moved:
        return ""
    if entry.person_oid is not None:
        raise _conflict("Name und Stelle stehen fest, sobald das Konto bestätigt ist.")
    if entry.succession:
        if moved:
            raise _conflict(
                "Bei einer Nachfolge steht die Stelle fest. Sag den Eintritt ab und leg ihn neu an."
            )
        if entry.position_id is not None:
            _not_the_holder(_position(db, entry.position_id), body.name)
        entry.first_name, entry.last_name = body.first_name, body.last_name
        return "Name"
    _release(db, user, entry)
    position = _free_position(db, body.position_id, body.name, entry.id)
    _put_name(db, user, position, body.name)
    entry.first_name, entry.last_name = body.first_name, body.last_name
    entry.position_id = position.id
    # Ohne Nummer: Den Verlauf lesen auch Rollen, die keine Stellen sehen
    return " und ".join([*(["Name"] if renamed else []), *(["Stelle"] if moved else [])])


def _change_leave(entry: InventoryEntry, leave_on: date | None) -> str:
    """Letzter Tag der bisherigen Person; die Frist für den Wechsel zieht mit.

    Liefert den Text für den Verlauf; ihn lesen nur Rollen, die auch die Stelle sehen.
    """
    if not entry.succession or leave_on is None or leave_on == entry.leave_on:
        return ""
    if problem := leave_problem(leave_on):
        raise _invalid(problem)
    before, entry.leave_on = entry.leave_on, leave_on
    for task in entry.tasks:
        if task.kind == TAKEOVER:
            task.due_on = leave_on
    return f"Übergabe bis {_german(leave_on)}" + (f" statt {_german(before)}" if before else "")


@router.put("/{entry_id}")
def change_entry(
    request: Request, entry_id: ObjectId, body: EntryChangeIn, user: Decider, db: DbDep
) -> EntryOut:
    """Offene Fristen aus der Vorlage rücken mit dem ersten Tag mit."""
    entry = _editable(db, entry_id, user)
    _not_sending(db, entry)
    changes = [_change_place(db, user, entry, body)]
    if body.first_day != entry.first_day:
        if problem := first_day_problem(body.first_day):
            raise _invalid(problem)
        changes.append(
            f"erster Tag vom {_german(entry.first_day)} auf den {_german(body.first_day)}"
        )
        entry.first_day = body.first_day
    handover = _change_leave(entry, body.leave_on)
    lead = (body.lead.oid, body.lead.name) if body.lead else (None, "")
    if lead != (entry.lead_oid, entry.lead_name):
        changes.append(f"Führungskraft jetzt {lead[1] or 'keine'}")
        entry.lead_oid, entry.lead_name = lead
        # Die neue Führungskraft weiß noch von nichts
        forget_lead(entry)
    changes = [text for text in changes if text]
    if changes:
        log(db, entry, user, f"Geändert: {'; '.join(changes)}")
    if handover:
        log(db, entry, user, f"Geändert: {handover}", "bestand")
    if changes or handover:
        _audit(db, request, user, "eintritt_geaendert", "eintritt", entry.id)
        db.commit()
    return entry_out(db, entry, user)


@router.post("/{entry_id}/cancel")
def cancel_entry(request: Request, entry_id: ObjectId, user: Decider, db: DbDep) -> EntryOut:
    """Die Person kommt doch nicht.

    Mit bestätigtem Konto bleibt sie an der Stelle: Sobald jemand das Konto in Entra deaktiviert,
    räumt der Austritt Stelle, Geräte und Lizenz auf. Bei einer Nachfolge bleibt die bisherige
    Person an der Stelle.
    """
    entry = _editable(db, entry_id, user)
    _not_sending(db, entry)
    shift = _succession(entry)
    if shift and not shift.taken_over:
        # An der Stelle steht noch die bisherige Person; sie bekäme sonst diese Geräte
        if entry.person_oid is not None:
            _no_open_issue(db, entry.person_oid)
    elif entry.person_oid is None:
        _release(db, user, entry)
    entry.state = ENTRY_CANCELLED
    entry.closed_at = now_utc()
    log(db, entry, user, "Abgesagt")
    notify_done(db, "eintritt", entry, "ist abgesagt.")
    _audit(db, request, user, "eintritt_abgesagt", "eintritt", entry.id)
    db.commit()
    return entry_out(db, entry, user)


# --- Konto --------------------------------------------------------------------------------


def _account_free(db: Session, entry: InventoryEntry, oid: str) -> None:
    """Steht das Konto schon woanders, ist es vermutlich eine andere Person mit dem Namen."""
    other = db.scalar(
        select(InventoryPosition.number).where(
            InventoryPosition.person_oid == oid, InventoryPosition.id != entry.position_id
        )
    )
    if other is not None:
        raise _conflict(
            f"Dieses Konto steht schon auf der Stelle {other}. Vermutlich ist es eine andere "
            "Person mit gleichem Namen. Sonst nimm es dort zuerst heraus."
        )
    twin = select(InventoryEntry.id).where(
        InventoryEntry.person_oid == oid,
        InventoryEntry.state == ENTRY_OPEN,
        InventoryEntry.id != entry.id,
    )
    if db.scalar(twin.limit(1)) is not None:
        raise _conflict("Dieses Konto gehört schon zu einem anderen offenen Eintritt.")


@router.post("/{entry_id}/account")
def confirm_account(
    request: Request,
    entry_id: ObjectId,
    body: AccountIn,
    user: AccountEditor,
    db: DbDep,
    lookup: Lookup,
) -> EntryOut:
    """Übernimmt das Konto, nachdem jemand bestätigt hat, dass es die richtige Person ist."""
    _load(db, entry_id, user)
    db.rollback()  # während der Abfrage in Entra nichts festhalten
    try:
        person = lookup(body.oid.lower())
    except PeopleError as exc:
        raise HTTPException(
            status_code=503, detail=f"Das Konto lässt sich in Entra nicht nachschlagen: {exc}"
        ) from exc
    if person is None:
        raise _invalid("Dieses Konto gibt es in Entra nicht.")
    if not person.enabled:
        raise _conflict(
            "Das Konto ist in Entra deaktiviert. Aktiviere es zuerst, sonst entsteht daraus ein "
            "Austritt."
        )
    entry = _editable(db, entry_id, user)
    if entry.person_oid is not None:
        raise _conflict("Das Konto ist schon bestätigt.")
    if entry.position_id is None:
        raise _conflict("Die Stelle gibt es nicht mehr. Wähl zuerst eine andere.")
    _account_free(db, entry, person.oid)
    position = _position(db, entry.position_id)
    if entry.succession and (
        person.oid == entry.replaces_oid
        or (position.person_oid == person.oid and position.person_name == entry.replaces_name)
    ):
        raise _conflict(
            "Das ist das Konto der bisherigen Person an dieser Stelle. Such das der neuen."
        )
    if position.person_oid != person.oid and not entry.succession:
        problem = position_problem(position, full_name(entry))
        if problem:
            raise _conflict(problem)
        before = position_state(db, position)
        position.person_oid = person.oid
        position.person_name = person.name or person.upn
        position.person_upn = person.upn
        position.person_text = ""
        record_changes(db, user, position, before, "Eintritt")
    entry.person_oid, entry.person_upn = person.oid, person.upn
    for task in entry.tasks:
        if task.done_at is None and task.kind in MUST:
            finish(db, entry, task, user if task.kind == ACCOUNT else None)
    settle(db, entry)
    recognise(db, entry)
    _audit(
        db,
        request,
        user,
        "eintritt_konto",
        "eintritt",
        entry.id,
        {"stelle": position.number, "person": person.oid},
    )
    db.commit()
    return entry_out(db, entry, user)


def _no_open_issue(db: Session, oid: str) -> None:
    """Eine offene Ausgabe ginge sonst weiter an die falsche Person."""
    number = db.scalar(
        select(InventoryIssue.number)
        .where(
            InventoryIssue.person_oid == oid,
            InventoryIssue.state.in_(ACTIVE_STATES),
        )
        .limit(1)
    )
    if number is not None:
        raise _conflict(f"Für dieses Konto läuft die Ausgabe {number}. Brich sie zuerst ab.")


def _still_free(db: Session, entry: InventoryEntry) -> None:
    """Vor dem Wiederöffnen: Je Stelle gibt es höchstens einen offenen Eintritt."""
    if entry.state == ENTRY_DONE and entry.position_id in reserved(db, except_id=entry.id):
        raise _conflict("Auf diese Stelle wartet inzwischen ein anderer Eintritt.")


def _no_longer_shared(db: Session, entry: InventoryEntry) -> None:
    """Die Stelle ist schon übergeben: Es bleibt ein gewöhnlicher Eintritt an ihr."""
    if entry.succession:
        entry.succession, entry.leave_on = False, None
        entry.replaces_oid, entry.replaces_name = None, ""
        for task in [row for row in entry.tasks if row.kind == TAKEOVER]:
            entry.tasks.remove(task)
        db.flush()


@router.post("/{entry_id}/account/undo")
def undo_account(request: Request, entry_id: ObjectId, user: AccountEditor, db: DbDep) -> EntryOut:
    """Falsches Konto bestätigt: An der Stelle steht wieder nur der Name.

    Was am Konto hängt, ist wieder offen: Lizenz und Zugänge hat bisher die falsche Person.
    """
    lock_changes(db)
    entry = _load(db, entry_id, user)
    if entry.state == ENTRY_CANCELLED:
        raise _conflict("Der Eintritt ist schon abgesagt.")
    if entry.person_oid is None:
        raise _conflict("Es ist kein Konto bestätigt.")
    _not_sending(db, entry)
    _still_free(db, entry)
    if entry.succession:
        _no_open_issue(db, entry.person_oid)
        if entry.person_oid in owners(db):
            raise _conflict(
                "Dieses Konto hat schon Geräte bekommen. Nimm sie zuerst von der Stelle."
            )
    if entry.position_id is not None:
        position = _position(db, entry.position_id)
        if position.person_oid == entry.person_oid:
            _no_open_issue(db, entry.person_oid)
            if devices_of(db, [position]):
                raise _conflict(
                    "An der Stelle hängen schon Geräte dieser Person. Ändere zuerst die Person "
                    "auf der Seite der Stelle, dort entscheidest du über die Geräte."
                )
            before = position_state(db, position)
            position.person_oid = None
            position.person_name = position.person_upn = ""
            position.person_text = full_name(entry)
            record_changes(db, user, position, before, "Eintritt")
            _no_longer_shared(db, entry)
    for title in listed_titles(db, entry):
        # Nicht selbst entfernen: Die Person kann dort schon vorher zu Recht gestanden haben
        log(db, entry, user, f"Falsches Konto steht noch auf der Nutzerliste: {title}", "software")
    entry.person_oid, entry.person_upn = None, ""
    forget_mail(db, entry)
    for task in entry.tasks:
        if task.kind in MUST or task.needs_account:
            if task.done_at is not None and task.kind not in MUST:
                log(db, entry, user, f"Wieder offen, falsches Konto: {task.title}", task.area)
            task.done_at, task.done_by, task.done_by_id = None, "", None
            task.reopened = False
    log(db, entry, user, "Bestätigtes Konto wieder gelöst", "lizenz")
    settle(db, entry)
    _audit(db, request, user, "eintritt_konto_geloest", "eintritt", entry.id)
    db.commit()
    return entry_out(db, entry, user)


# --- Nachfolge ----------------------------------------------------------------------------


@router.post("/{entry_id}/takeover")
def take_over(
    request: Request, entry_id: ObjectId, body: TakeoverIn, user: StockEditor, db: DbDep
) -> EntryOut:
    """„Stelle übergeben“: Die neue Person steht jetzt an der Stelle, die bisherige nicht mehr.

    Je Gerät der bisherigen Person ist zu entscheiden, wie bei jedem Personenwechsel.
    """
    entry = _editable(db, entry_id, user)
    task = next((row for row in entry.tasks if row.kind == TAKEOVER and row.done_at is None), None)
    if not entry.succession or task is None:
        raise _conflict("Hier gibt es keine Stelle zu übergeben.")
    if entry.person_oid is None:
        raise _conflict("Diese Aufgabe wartet auf das Konto in Entra.")
    if entry.position_id is None:
        raise _conflict("Die Stelle gibt es nicht mehr.")
    if _inactive(db, entry.person_oid):
        raise _conflict(
            f"Das Konto von {full_name(entry)} ist in Entra deaktiviert oder gelöscht. Aktiviere "
            "es wieder und warte den nächsten Abgleich ab, oder sag den Eintritt ab."
        )
    position = _position(db, entry.position_id)
    shown = (body.person_oid.lower() if body.person_oid else None, body.holder.strip())
    if shown != (position.person_oid, holder_name(position)):
        raise _conflict("Die Stelle ist inzwischen anders besetzt. Lade die Seite neu.")
    before = position_state(db, position)
    name = full_name(entry)
    done = change_person(db, user, position, entry.person_oid, name, body.devices)
    position.person_oid = entry.person_oid
    position.person_name, position.person_upn = name, entry.person_upn
    position.person_text = ""
    record_changes(db, user, position, before, "Nachfolge")
    finish(db, entry, task, user)
    settle(db, entry)
    _audit(
        db,
        request,
        user,
        "eintritt_stelle_uebergeben",
        "eintritt",
        entry.id,
        {"stelle": position.number, "geraete": done},
    )
    db.commit()
    return entry_out(db, entry, user)


# --- Aufgaben -----------------------------------------------------------------------------


@router.post("/{entry_id}/tasks", status_code=status.HTTP_201_CREATED)
def add_task(
    request: Request, entry_id: ObjectId, body: EntryTaskIn, user: Decider, db: DbDep
) -> EntryOut:
    """Eine Aufgabe nur für diese Person; die Vorlage ändert sich nicht."""
    entry = _editable(db, entry_id, user)
    if len(entry.tasks) >= TASKS_MAX:
        raise _conflict(f"Mehr als {TASKS_MAX} Aufgaben geht nicht.")
    entry.tasks.append(
        InventoryEntryTask(
            kind=CUSTOM,
            title=body.title,
            area=body.area,
            due_on=body.due_on,
            sort=max((task.sort for task in entry.tasks), default=0) + 1,
        )
    )
    log(db, entry, user, f"Aufgabe ergänzt: {body.title}", body.area)
    _audit(db, request, user, "eintritt_aufgabe_neu", "eintritt", entry.id, {"bereich": body.area})
    db.commit()
    return entry_out(db, entry, user)


def _task(entry: InventoryEntry, task_id: int, areas: set[str]) -> InventoryEntryTask:
    """Die Aufgabe, wenn ``areas`` sie einschließen; sonst 404, damit nichts durchsickert."""
    task = next((row for row in entry.tasks if row.id == task_id and row.area in areas), None)
    if task is None:
        raise HTTPException(status_code=404, detail="Diese Aufgabe gibt es nicht mehr.")
    if task.kind in MUST:
        raise _conflict("Das erledigt die Werkbank, sobald jemand das Konto bestätigt.")
    if task.kind == TAKEOVER:
        raise _conflict("Das geht nur mit „Stelle übergeben“.")
    return task


@router.post("/{entry_id}/tasks/{task_id}/done")
def finish_task(
    request: Request, entry_id: ObjectId, task_id: ObjectId, user: Editor, db: DbDep
) -> EntryOut:
    entry = _editable(db, entry_id, user)
    task = _task(entry, task_id, allowed(user, EDIT))
    if task.done_at is not None:
        raise _conflict("Die Aufgabe ist schon erledigt.")
    if waiting(entry, task):
        raise _conflict("Diese Aufgabe wartet auf das Konto in Entra.")
    finish(db, entry, task, user)
    settle(db, entry)
    _audit(
        db, request, user, "eintritt_aufgabe_erledigt", "eintritt", entry.id, {"aufgabe": task.id}
    )
    db.commit()
    return entry_out(db, entry, user)


@router.post("/{entry_id}/tasks/{task_id}/assign")
def assign_software(
    request: Request, entry_id: ObjectId, task_id: ObjectId, user: SoftwareEditor, db: DbDep
) -> EntryOut:
    """Setzt die Person auf die Nutzerliste des Kontingents und hakt die Aufgabe ab."""
    entry = _editable(db, entry_id, user)
    task = _task(entry, task_id, allowed(user, EDIT))
    if task.done_at is not None:
        raise _conflict("Die Aufgabe ist schon erledigt.")
    if entry.person_oid is None:
        raise _conflict("Diese Aufgabe wartet auf das Konto in Entra.")
    quota = quota_infos(db, [task.quota_id or 0]).get(task.quota_id or 0)
    if quota is None:
        raise _conflict("Zu dieser Aufgabe gehört keine Nutzerliste mehr. Hak sie von Hand ab.")
    listed = db.scalar(
        select(SoftwareUser.id).where(
            SoftwareUser.quota_id == quota.id, SoftwareUser.oid == entry.person_oid
        )
    )
    if listed is None:
        person = ListPersonIn(oid=entry.person_oid, name=full_name(entry), upn=entry.person_upn)
        add_to_list(
            db, user, client_ip(request), quota.software_id, quota.id, AddIn(people=[person])
        )
    finish(db, entry, task, user)
    settle(db, entry)
    _audit(
        db, request, user, "eintritt_aufgabe_erledigt", "eintritt", entry.id, {"aufgabe": task.id}
    )
    db.commit()
    return entry_out(db, entry, user)


@router.post("/{entry_id}/tasks/{task_id}/reopen")
def reopen_task(
    request: Request, entry_id: ObjectId, task_id: ObjectId, user: Editor, db: DbDep
) -> EntryOut:
    """Geht auch, wenn der Eintritt schon abgeschlossen ist; er ist dann wieder offen."""
    lock_changes(db)
    entry = _load(db, entry_id, user)
    task = _task(entry, task_id, allowed(user, EDIT))
    if entry.state == ENTRY_CANCELLED:
        raise _conflict("Der Eintritt ist schon abgesagt.")
    if task.done_at is None:
        raise _conflict("Die Aufgabe ist schon offen.")
    _still_free(db, entry)
    task.done_at, task.done_by, task.done_by_id = None, "", None
    task.reopened = True
    log(db, entry, user, f"Wieder geöffnet: {task.title}", task.area)
    settle(db, entry)
    _audit(db, request, user, "eintritt_aufgabe_offen", "eintritt", entry.id, {"aufgabe": task.id})
    db.commit()
    return entry_out(db, entry, user)


@router.post("/{entry_id}/tasks/{task_id}/drop")
def drop_task(
    request: Request, entry_id: ObjectId, task_id: ObjectId, user: Decider, db: DbDep
) -> EntryOut:
    """„Entfällt“: Die Aufgabe ist bei dieser Person nicht nötig."""
    entry = _editable(db, entry_id, user)
    task = _task(entry, task_id, allowed(user, READ))
    if task.done_at is not None:
        raise _conflict("Die Aufgabe ist schon erledigt.")
    log(db, entry, user, f"Entfällt: {task.title}", task.area)
    entry.tasks.remove(task)
    settle(db, entry)
    _audit(db, request, user, "eintritt_aufgabe_entfaellt", "eintritt", entry.id)
    db.commit()
    return entry_out(db, entry, user)
