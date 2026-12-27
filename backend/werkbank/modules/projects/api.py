"""API des Bereichs IT-Projekte: Projekte, Budget, Aufgaben und Jour Fixe mit PDF-Anhängen."""

from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Path, Request, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.locks import named_lock
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.uploads import receive_file
from werkbank.modules.budget.documents import (
    PDF_TYPE,
    clean_name,
    document_path,
    looks_like_pdf,
    remove_document,
    store_document,
)
from werkbank.modules.budget.models import (
    BudgetAccount,
    BudgetContact,
    BudgetInvoice,
    BudgetInvoiceLine,
    BudgetItem,
    BudgetPartner,
)
from werkbank.modules.budget.plan import YearLines, expected_in, forecast
from werkbank.modules.budget.settings import (
    YEAR_MAX,
    YEAR_MIN,
    fiscal_year_name,
    fiscal_year_of,
    load_settings,
)
from werkbank.modules.projects.access import (
    ProjectAccess,
    load_access,
    user_oid,
    visible_projects,
)
from werkbank.modules.projects.evidence import remove_evidence
from werkbank.modules.projects.models import (
    Project,
    ProjectContact,
    ProjectEvidence,
    ProjectLink,
    ProjectMeeting,
    ProjectMeetingFile,
    ProjectMember,
    ProjectTask,
)

router = APIRouter(prefix="/api/projects")

MODULE = "projekte"
STATUSES = ("geplant", "aktiv", "pausiert", "abgeschlossen")
STATUS_CLOSED = "abgeschlossen"
# Obergrenzen je Projekt und Eintrag
LINKS_MAX = 30
TASKS_MAX = 500
FILES_MAX = 10
BODY_MAX = 50_000
# Obergrenze je Betrag: 10 Milliarden Euro in Cent (wie im IT-Budget)
AMOUNT_MAX = 1_000_000_000_000
# So viele offene Aufgaben zeigt die Übersicht eines Projekts.
OVERVIEW_TASKS = 5
BUDGET_STATUS = "gebucht"

# Eintrittskarte in den Bereich; was jemand in einem Projekt darf, regelt access.py.
Reader = Annotated[
    CurrentUser,
    Depends(require_roles(Role.PROJECTS_READER, Role.PROJECTS_EDITOR, Role.PROJECTS_ADMIN)),
]
# Projekte anlegen
Editor = Annotated[CurrentUser, Depends(require_roles(Role.PROJECTS_EDITOR, Role.PROJECTS_ADMIN))]
# Die Auswahl „Projekt“ am Budgetposten brauchen auch Personen aus dem IT-Budget.
Chooser = Annotated[
    CurrentUser,
    Depends(
        require_roles(
            Role.PROJECTS_READER,
            Role.PROJECTS_EDITOR,
            Role.BUDGET_READER,
            Role.BUDGET_EDITOR,
            Role.BUDGET_MANAGER,
        )
    ),
]
BUDGET_ROLES = (Role.BUDGET_READER, Role.BUDGET_EDITOR, Role.BUDGET_MANAGER)
ProjectId = Annotated[int, Path(ge=1)]
TaskId = Annotated[int, Path(ge=1)]
MeetingId = Annotated[int, Path(ge=1)]
FileId = Annotated[int, Path(ge=1)]


def client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def _single_line(value: str) -> str:
    value = value.strip()
    if any(ord(char) < 32 for char in value):
        raise ValueError("Keine Zeilenumbrüche oder Steuerzeichen")
    return value


def valid_link(value: str) -> bool:
    """Nur vollständige https-Adressen mit Host, ohne Zugangsdaten und Leerzeichen."""
    if not value or any(char.isspace() or ord(char) < 32 for char in value):
        return False
    try:
        parts = urlsplit(value)
    except ValueError:
        return False
    return (
        parts.scheme == "https"
        and bool(parts.hostname)
        and parts.username is None
        and parts.password is None
    )


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")


# --- Schemas ------------------------------------------------------------------------------


class LinkIn(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    url: str = Field(min_length=1, max_length=500)

    @field_validator("label", "url")
    @classmethod
    def plain(cls, value: str) -> str:
        return _single_line(value)

    @field_validator("label")
    @classmethod
    def not_empty(cls, value: str) -> str:
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value

    @field_validator("url")
    @classmethod
    def https_only(cls, value: str) -> str:
        if not valid_link(value):
            raise ValueError("Nur vollständige https-Adressen")
        return value


class LinkOut(BaseModel):
    label: str
    url: str


class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=500)
    status: Literal["geplant", "aktiv", "pausiert", "abgeschlossen"] = "aktiv"
    starts_on: date | None = None
    ends_on: date | None = None
    budget_cents: int | None = Field(default=None, ge=0, le=AMOUNT_MAX)
    budget_approved_on: date | None = None
    budget_note: str = Field(default="", max_length=200)
    links: list[LinkIn] = Field(default_factory=list, max_length=LINKS_MAX)

    @field_validator("name", "description", "budget_note")
    @classmethod
    def plain(cls, value: str) -> str:
        return _single_line(value)

    @field_validator("name")
    @classmethod
    def not_empty(cls, value: str) -> str:
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value

    @model_validator(mode="after")
    def end_after_start(self) -> ProjectIn:
        if self.starts_on and self.ends_on and self.ends_on < self.starts_on:
            raise ValueError("Das Projekt endet vor seinem Beginn")
        return self


class BudgetSums(BaseModel):
    # Veranschlagt im Projekt; None: nicht hinterlegt
    budget_cents: int | None
    # Erwartete Kosten der Posten, für die noch keine gebuchte Rechnung da ist
    planned_cents: int
    # Gebuchte Rechnungspositionen der Posten
    actual_cents: int
    # Veranschlagt minus geplant minus Ist; None ohne veranschlagtes Budget
    remaining_cents: int | None
    items: int


class ProjectSummary(BaseModel):
    id: int
    name: str
    description: str
    status: str
    starts_on: date | None
    ends_on: date | None
    # None: kein Recht auf das Budget im Projekt oder Modul aus
    budget: BudgetSums | None
    # None: kein Recht auf Aufgaben bzw. Jour Fixe
    open_tasks: int | None
    last_meeting_on: date | None
    member_role: str | None


class TaskOut(BaseModel):
    id: int
    text: str
    owner: str
    due_on: date | None
    done: bool
    done_at: datetime | None


class MeetingFileOut(BaseModel):
    id: int
    name: str
    size: int


class MeetingListOut(BaseModel):
    id: int
    held_on: date
    title: str
    files: int
    updated_at: datetime


class MeetingOut(BaseModel):
    id: int
    held_on: date
    title: str
    body: str
    files: list[MeetingFileOut]
    created_at: datetime
    updated_at: datetime


class AccessOut(BaseModel):
    """Was die angemeldete Person in diesem Projekt darf (die Oberfläche blendet danach aus,
    geprüft wird bei jeder Anfrage auf dem Server)."""

    manage: bool
    member_role: str | None
    rights: dict[str, str]


class ContactPersonOut(BaseModel):
    """Ein Ansprechpartner im Projekt. Extern: Angaben aus dem IT-Budget."""

    id: int
    kind: str
    name: str
    role: str
    # Intern: Objekt-ID in Entra (None bei alten Freitext-Einträgen)
    oid: str | None
    # Extern
    budget_contact_id: int | None
    partner_id: int | None
    partner_name: str
    function: str
    topics: list[str]
    email: str
    phone: str
    mobile: str
    url: str
    is_primary: bool
    active: bool
    # Nur alte Freitext-Einträge
    contact: str


class ProjectOut(BaseModel):
    id: int
    name: str
    description: str
    status: str
    starts_on: date | None
    ends_on: date | None
    budget_approved_on: date | None
    budget_note: str
    budget: BudgetSums | None
    contacts: list[ContactPersonOut]
    links: list[LinkOut]
    modules: list[str]
    members_only: bool
    access: AccessOut
    evidence_count: int
    open_tasks: int
    # Die ersten offenen Aufgaben für die Übersicht
    tasks: list[TaskOut]
    last_meeting: MeetingOut | None
    year_label: str


class ChoiceOut(BaseModel):
    id: int
    name: str
    status: str


# --- Budget aus dem IT-Budget --------------------------------------------------------------


@dataclass
class ItemCosts:
    """Was ein Budgetposten über alle Geschäftsjahre zum Projekt beiträgt."""

    planned: int = 0
    actual: int = 0
    # Je Geschäftsjahr: (geplant, Ist)
    years: dict[int, tuple[int, int]] = field(default_factory=dict)


def _item_lines(
    db: Session, item_ids: list[int], start_month: int
) -> dict[tuple[int, int], YearLines]:
    """Rechnungspositionen der Posten je (Posten, Geschäftsjahr), über alle Jahre."""
    by_item: dict[tuple[int, int], YearLines] = {}
    if not item_ids:
        return by_item
    rows = db.execute(
        select(BudgetInvoiceLine, BudgetInvoice.invoice_date, BudgetInvoice.status)
        .join(BudgetInvoice, BudgetInvoice.id == BudgetInvoiceLine.invoice_id)
        .where(BudgetInvoiceLine.item_id.in_(item_ids))
    ).all()
    for line, invoice_date, invoice_status in rows:
        year = fiscal_year_of(invoice_date, start_month)
        entry = by_item.setdefault((line.item_id, year), YearLines())
        entry.invoiced = True
        if invoice_status == BUDGET_STATUS:
            entry.actual_cents += line.gross_cents
            entry.closed = entry.closed or line.closes_item
    return by_item


def item_costs(
    item: BudgetItem, lines: dict[tuple[int, int], YearLines], current_year: int
) -> ItemCosts:
    """Geplant und Ist eines Postens über seine Laufzeit.

    Geplant ist je Geschäftsjahr, was von den erwarteten Kosten noch nicht durch gebuchte
    Rechnungen gedeckt ist (Prognose minus Ist); ein abgeschlossenes Jahr plant nichts mehr.
    Ohne Ende läuft ein Posten bis zum laufenden Geschäftsjahr. Stillgelegte Posten planen
    nichts, ihre gebuchten Rechnungen zählen weiter.
    """
    last = item.end_year if item.end_year is not None else max(current_year, item.start_year)
    years = set(range(item.start_year, last + 1))
    years.update(year for (item_id, year) in lines if item_id == item.id)
    costs = ItemCosts()
    for year in sorted(years):
        year_lines = lines.get((item.id, year))
        actual = year_lines.actual_cents if year_lines else 0
        closed = year_lines.closed if year_lines else False
        expected = expected_in(item, year) if item.active else None
        planned = max(forecast(expected, actual, closed) - actual, 0)
        if planned == 0 and actual == 0:
            continue
        costs.years[year] = (planned, actual)
        costs.planned += planned
        costs.actual += actual
    return costs


def _project_items(db: Session, project_ids: list[int]) -> dict[int, list[BudgetItem]]:
    by_project: dict[int, list[BudgetItem]] = {project_id: [] for project_id in project_ids}
    if not project_ids:
        return by_project
    rows = db.scalars(
        select(BudgetItem)
        .where(BudgetItem.project_id.in_(project_ids))
        .order_by(BudgetItem.name, BudgetItem.id)
    ).all()
    for row in rows:
        if row.project_id is not None:
            by_project[row.project_id].append(row)
    return by_project


def _sums(budget_cents: int | None, costs: list[ItemCosts]) -> BudgetSums:
    planned = sum(entry.planned for entry in costs)
    actual = sum(entry.actual for entry in costs)
    return BudgetSums(
        budget_cents=budget_cents,
        planned_cents=planned,
        actual_cents=actual,
        remaining_cents=budget_cents - planned - actual if budget_cents is not None else None,
        items=len(costs),
    )


def _budget_sums(db: Session, projects: list[Project]) -> dict[int, BudgetSums]:
    start_month = load_settings(db).start_month
    current = fiscal_year_of(now_utc().date(), start_month)
    items = _project_items(db, [project.id for project in projects])
    lines = _item_lines(db, [item.id for rows in items.values() for item in rows], start_month)
    return {
        project.id: _sums(
            project.budget_cents, [item_costs(item, lines, current) for item in items[project.id]]
        )
        for project in projects
    }


# --- Hilfen für Projekte ------------------------------------------------------------------


def _project(db: Session, project_id: int) -> Project:
    row: Project | None = db.get(Project, project_id)
    if row is None:
        raise _not_found()
    return row


def _open_tasks(db: Session, project_ids: list[int]) -> dict[int, int]:
    if not project_ids:
        return {}
    rows = db.execute(
        select(ProjectTask.project_id, func.count())
        .where(ProjectTask.project_id.in_(project_ids), ProjectTask.done.is_(False))
        .group_by(ProjectTask.project_id)
    ).all()
    return {project_id: count for project_id, count in rows}


def _last_meetings(db: Session, project_ids: list[int]) -> dict[int, date]:
    if not project_ids:
        return {}
    rows = db.execute(
        select(ProjectMeeting.project_id, func.max(ProjectMeeting.held_on))
        .where(ProjectMeeting.project_id.in_(project_ids))
        .group_by(ProjectMeeting.project_id)
    ).all()
    return {project_id: held_on for project_id, held_on in rows}


def task_out(row: ProjectTask) -> TaskOut:
    return TaskOut(
        id=row.id,
        text=row.text,
        owner=row.owner,
        due_on=row.due_on,
        done=row.done,
        done_at=row.done_at,
    )


def _meeting_files(db: Session, meeting_id: int) -> list[ProjectMeetingFile]:
    return list(
        db.scalars(
            select(ProjectMeetingFile)
            .where(ProjectMeetingFile.meeting_id == meeting_id)
            .order_by(ProjectMeetingFile.id)
        ).all()
    )


def meeting_out(db: Session, row: ProjectMeeting) -> MeetingOut:
    return MeetingOut(
        id=row.id,
        held_on=row.held_on,
        title=row.title,
        body=row.body,
        files=[
            MeetingFileOut(id=entry.id, name=entry.name, size=entry.size)
            for entry in _meeting_files(db, row.id)
        ],
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _ordered_tasks(db: Session, project_id: int) -> list[ProjectTask]:
    """Offene zuerst (nach Fälligkeit, ohne Datum zuletzt), dann erledigte, jüngste zuerst."""
    rows = db.scalars(select(ProjectTask).where(ProjectTask.project_id == project_id)).all()
    open_rows = sorted(
        (row for row in rows if not row.done),
        key=lambda row: (row.due_on is None, row.due_on or date.max, row.id),
    )
    done_rows = sorted(
        (row for row in rows if row.done),
        key=lambda row: (row.done_at or row.created_at, row.id),
        reverse=True,
    )
    return [*open_rows, *done_rows]


def contacts_out(db: Session, project_id: int) -> list[ContactPersonOut]:
    rows = db.scalars(
        select(ProjectContact)
        .where(ProjectContact.project_id == project_id)
        .order_by(ProjectContact.position, ProjectContact.id)
    ).all()
    contact_ids = [row.budget_contact_id for row in rows if row.budget_contact_id]
    contacts = {
        c.id: c
        for c in db.scalars(select(BudgetContact).where(BudgetContact.id.in_(contact_ids))).all()
    }
    partners = {
        p.id: p.name
        for p in db.scalars(
            select(BudgetPartner).where(
                BudgetPartner.id.in_({c.partner_id for c in contacts.values()})
            )
        ).all()
    }
    out: list[ContactPersonOut] = []
    for row in rows:
        contact = contacts.get(row.budget_contact_id) if row.budget_contact_id else None
        out.append(
            ContactPersonOut(
                id=row.id,
                kind=row.kind,
                name=contact.name if contact else row.name,
                role=row.role,
                oid=row.oid,
                budget_contact_id=contact.id if contact else None,
                partner_id=contact.partner_id if contact else None,
                partner_name=partners.get(contact.partner_id, "") if contact else "",
                function=contact.function if contact else "",
                topics=list(contact.topics) if contact else [],
                email=contact.email if contact else "",
                phone=contact.phone if contact else "",
                mobile=contact.mobile if contact else "",
                url=contact.url if contact else "",
                is_primary=contact.is_primary if contact else False,
                active=contact.active if contact else True,
                contact=row.contact,
            )
        )
    return out


def access_out(access: ProjectAccess) -> AccessOut:
    return AccessOut(
        manage=access.manage, member_role=access.member_role, rights=dict(access.rights)
    )


def project_out(db: Session, row: Project, access: ProjectAccess) -> ProjectOut:
    links = db.scalars(
        select(ProjectLink).where(ProjectLink.project_id == row.id).order_by(ProjectLink.position)
    ).all()
    tasks = (
        [task for task in _ordered_tasks(db, row.id) if not task.done]
        if access.can_read("aufgaben")
        else []
    )
    last = (
        db.scalars(
            select(ProjectMeeting)
            .where(ProjectMeeting.project_id == row.id)
            .order_by(ProjectMeeting.held_on.desc(), ProjectMeeting.id.desc())
            .limit(1)
        ).first()
        if access.can_read("jour_fixe")
        else None
    )
    evidence = (
        db.scalar(
            select(func.count())
            .select_from(ProjectEvidence)
            .where(ProjectEvidence.project_id == row.id)
        )
        or 0
        if access.can_read("nachweise")
        else 0
    )
    return ProjectOut(
        id=row.id,
        name=row.name,
        description=row.description,
        status=row.status,
        starts_on=row.starts_on,
        ends_on=row.ends_on,
        budget_approved_on=row.budget_approved_on,
        budget_note=row.budget_note,
        budget=_budget_sums(db, [row])[row.id] if access.can_read("budget") else None,
        contacts=contacts_out(db, row.id),
        links=[LinkOut(label=link.label, url=link.url) for link in links]
        if "links" in (row.modules or [])
        else [],
        modules=[m for m in row.modules or []],
        members_only=row.members_only,
        access=access_out(access),
        evidence_count=evidence,
        open_tasks=len(tasks),
        tasks=[task_out(task) for task in tasks[:OVERVIEW_TASKS]],
        last_meeting=meeting_out(db, last) if last else None,
        year_label=load_settings(db).year_label,
    )


def project_access(
    db: Session, user: CurrentUser, project_id: int
) -> tuple[Project, ProjectAccess]:
    """Projekt und Rechte; ein Projekt, das die Person nicht sieht, gibt es für sie nicht."""
    row = _project(db, project_id)
    access = load_access(db, user, row)
    if not access.visible:
        raise _not_found()
    return row, access


def _forbidden() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN, detail="Dafür fehlt dir in diesem Projekt das Recht."
    )


def _require(
    db: Session, user: CurrentUser, project_id: int, module: str, write: bool = False
) -> tuple[Project, ProjectAccess]:
    row, access = project_access(db, user, project_id)
    allowed = access.can_write(module) if write else access.can_read(module)
    if not allowed:
        raise _forbidden()
    return row, access


def require_manage(
    db: Session, user: CurrentUser, project_id: int
) -> tuple[Project, ProjectAccess]:
    row, access = project_access(db, user, project_id)
    if not access.manage:
        raise _forbidden()
    return row, access


def _name_taken(db: Session, name: str, own_id: int | None) -> None:
    other = db.scalars(select(Project).where(func.lower(Project.name) == name.lower())).first()
    if other is not None and other.id != own_id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ein Projekt mit diesem Namen gibt es schon.",
        )


def _apply_project(db: Session, row: Project, body: ProjectIn) -> None:
    row.name = body.name
    row.description = body.description
    row.status = body.status
    row.starts_on = body.starts_on
    row.ends_on = body.ends_on
    row.budget_cents = body.budget_cents
    row.budget_approved_on = body.budget_approved_on
    row.budget_note = body.budget_note
    db.flush()
    db.execute(delete(ProjectLink).where(ProjectLink.project_id == row.id))
    for position, link in enumerate(body.links):
        db.add(ProjectLink(project_id=row.id, position=position, label=link.label, url=link.url))
    db.flush()


def _project_details(row: Project) -> dict[str, object]:
    """Was ins Audit-Log kommt: keine Namen von Personen, nur Zahlen."""
    return {
        "name": row.name,
        "status": row.status,
        "starts_on": row.starts_on.isoformat() if row.starts_on else None,
        "ends_on": row.ends_on.isoformat() if row.ends_on else None,
        "budget_cents": row.budget_cents,
    }


def _audit(
    db: Session,
    request: Request,
    user: CurrentUser,
    action: str,
    object_type: str,
    object_id: int,
    details: dict[str, object] | None = None,
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"projekte.{action}",
        user_id=user.user_id,
        object_type=object_type,
        object_id=str(object_id),
        ip=client_ip(request),
        details=details,
    )


# --- Projekte ------------------------------------------------------------------------------


@router.get("")
def list_projects(user: Reader, db: DbDep) -> list[ProjectSummary]:
    """Die Projekte, die die Person sieht, mit Budget, offenen Aufgaben und letztem Jour Fixe
    (jeweils nur mit Recht darauf)."""
    visible = visible_projects(db, user)
    rows = [
        row
        for row in db.scalars(select(Project).order_by(func.lower(Project.name), Project.id)).all()
        if row.id in visible
    ]
    ids = [row.id for row in rows]
    sums = _budget_sums(db, rows)
    open_tasks = _open_tasks(db, ids)
    meetings = _last_meetings(db, ids)
    return [
        ProjectSummary(
            id=row.id,
            name=row.name,
            description=row.description,
            status=row.status,
            starts_on=row.starts_on,
            ends_on=row.ends_on,
            budget=sums[row.id] if visible[row.id].can_read("budget") else None,
            open_tasks=open_tasks.get(row.id, 0) if visible[row.id].can_read("aufgaben") else None,
            last_meeting_on=meetings.get(row.id) if visible[row.id].can_read("jour_fixe") else None,
            member_role=visible[row.id].member_role,
        )
        for row in rows
    ]


@router.get("/choices")
def list_choices(user: Chooser, db: DbDep) -> list[ChoiceOut]:
    """Projekte zur Auswahl am Budgetposten (nur Name und Status).

    Das IT-Budget ordnet Posten allen Projekten zu und sieht deshalb alle Namen. Wer nur Rechte
    in IT-Projekte hat, bekommt die Projekte, die er dort sieht: Ein Projekt nur für Mitglieder
    gibt es für andere nicht, auch nicht dem Namen nach."""
    rows = db.scalars(select(Project).order_by(func.lower(Project.name), Project.id)).all()
    if not user.has_any_role(*BUDGET_ROLES):
        visible = visible_projects(db, user)
        rows = [row for row in rows if row.id in visible]
    return [ChoiceOut(id=row.id, name=row.name, status=row.status) for row in rows]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_project(request: Request, body: ProjectIn, user: Editor, db: DbDep) -> ProjectOut:
    _name_taken(db, body.name, None)
    row = Project(name=body.name)
    db.add(row)
    db.flush()
    _apply_project(db, row, body)
    # Wer anlegt, leitet das Projekt; neue Projekte sehen nur Mitglieder.
    oid = user_oid(db, user)
    if oid:
        db.add(ProjectMember(project_id=row.id, oid=oid, name=user.display_name, role="leitung"))
    _audit(db, request, user, "projekt_angelegt", "projekt", row.id, _project_details(row))
    db.commit()
    db.refresh(row)
    return project_out(db, row, load_access(db, user, row))


@router.get("/{project_id}")
def read_project(project_id: ProjectId, user: Reader, db: DbDep) -> ProjectOut:
    row, access = project_access(db, user, project_id)
    return project_out(db, row, access)


@router.put("/{project_id}")
def update_project(
    request: Request, project_id: ProjectId, body: ProjectIn, user: Reader, db: DbDep
) -> ProjectOut:
    row, access = require_manage(db, user, project_id)
    _name_taken(db, body.name, row.id)
    before = _project_details(row)
    _apply_project(db, row, body)
    _audit(
        db,
        request,
        user,
        "projekt_geaendert",
        "projekt",
        row.id,
        {
            "vorher": before,
            "nachher": _project_details(row),
            "links": len(body.links),
        },
    )
    db.commit()
    db.refresh(row)
    return project_out(db, row, access)


@router.delete("/{project_id}")
def delete_project(
    request: Request, project_id: ProjectId, user: Reader, db: DbDep, settings: SettingsDep
) -> dict[str, bool]:
    """Löscht das Projekt samt Aufgaben, Jour Fixe, Nachweisen und Anhängen. Budgetposten
    bleiben, sie verlieren nur die Zuordnung; Partner und Ansprechpartner im IT-Budget auch."""
    row, _ = require_manage(db, user, project_id)
    # Laufende Uploads abwarten, sonst bliebe ihre Datei ohne Projekt liegen
    named_lock(db, f"jour-fixe-projekt-{project_id}")
    named_lock(db, f"nachweise-projekt-{project_id}")
    evidence_keys = list(
        db.scalars(select(ProjectEvidence.key).where(ProjectEvidence.project_id == row.id)).all()
    )
    keys = list(
        db.scalars(
            select(ProjectMeetingFile.key)
            .join(ProjectMeeting, ProjectMeeting.id == ProjectMeetingFile.meeting_id)
            .where(ProjectMeeting.project_id == row.id)
        ).all()
    )
    released = (
        db.scalar(
            select(func.count()).select_from(BudgetItem).where(BudgetItem.project_id == row.id)
        )
        or 0
    )
    db.execute(update(BudgetItem).where(BudgetItem.project_id == row.id).values(project_id=None))
    name = row.name
    db.delete(row)
    _audit(
        db,
        request,
        user,
        "projekt_geloescht",
        "projekt",
        project_id,
        {
            "name": name,
            "posten_geloest": released,
            "anhaenge": len(keys),
            "nachweise": len(evidence_keys),
        },
    )
    db.commit()
    for key in keys:
        remove_document(settings.project_documents_dir, key)
    for key in evidence_keys:
        remove_evidence(settings.project_documents_dir / "nachweise", key)
    return {"deleted": True}


# --- Budget --------------------------------------------------------------------------------


class BudgetItemOut(BaseModel):
    id: int
    name: str
    account_number: str
    account_name: str
    active: bool
    start_year_name: str
    end_year_name: str | None
    planned_cents: int
    actual_cents: int


class BudgetYearOut(BaseModel):
    year: int
    name: str
    planned_cents: int
    actual_cents: int


class ProjectBudgetOut(BaseModel):
    sums: BudgetSums
    budget_approved_on: date | None
    budget_note: str
    year_label: str
    items: list[BudgetItemOut]
    years: list[BudgetYearOut]


@router.get("/{project_id}/budget")
def read_budget(project_id: ProjectId, user: Reader, db: DbDep) -> ProjectBudgetOut:
    """Die Budgetposten des Projekts mit geplant und Ist, gesamt und je Geschäftsjahr."""
    _require(db, user, project_id, "budget", write=False)
    row = _project(db, project_id)
    settings = load_settings(db)
    current = fiscal_year_of(now_utc().date(), settings.start_month)
    items = _project_items(db, [row.id])[row.id]
    lines = _item_lines(db, [item.id for item in items], settings.start_month)
    accounts = {
        account.id: account
        for account in db.scalars(
            select(BudgetAccount).where(BudgetAccount.id.in_({item.account_id for item in items}))
        ).all()
    }
    costs = [item_costs(item, lines, current) for item in items]
    years: dict[int, tuple[int, int]] = {}
    for entry in costs:
        for year, (planned, actual) in entry.years.items():
            old_planned, old_actual = years.get(year, (0, 0))
            years[year] = (old_planned + planned, old_actual + actual)
    out_items = []
    for item, entry in zip(items, costs, strict=True):
        account = accounts.get(item.account_id)
        out_items.append(
            BudgetItemOut(
                id=item.id,
                name=item.name,
                account_number=account.number if account else "",
                account_name=account.name if account else "",
                active=item.active,
                start_year_name=fiscal_year_name(item.start_year, settings.start_month),
                end_year_name=(
                    fiscal_year_name(item.end_year, settings.start_month)
                    if item.end_year is not None
                    else None
                ),
                planned_cents=entry.planned,
                actual_cents=entry.actual,
            )
        )
    return ProjectBudgetOut(
        sums=_sums(row.budget_cents, costs),
        budget_approved_on=row.budget_approved_on,
        budget_note=row.budget_note,
        year_label=settings.year_label,
        items=out_items,
        years=[
            BudgetYearOut(
                year=year,
                name=fiscal_year_name(year, settings.start_month),
                planned_cents=planned,
                actual_cents=actual,
            )
            for year, (planned, actual) in sorted(years.items())
            if YEAR_MIN <= year <= YEAR_MAX
        ],
    )


# --- Aufgaben ------------------------------------------------------------------------------


class TaskIn(BaseModel):
    text: str = Field(min_length=1, max_length=300)
    owner: str = Field(default="", max_length=120)
    due_on: date | None = None
    done: bool = False

    @field_validator("text", "owner")
    @classmethod
    def plain(cls, value: str) -> str:
        return _single_line(value)

    @field_validator("text")
    @classmethod
    def not_empty(cls, value: str) -> str:
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value


def _task(db: Session, project_id: int, task_id: int) -> ProjectTask:
    row: ProjectTask | None = db.get(ProjectTask, task_id)
    if row is None or row.project_id != project_id:
        raise _not_found()
    return row


def _apply_task(row: ProjectTask, body: TaskIn) -> None:
    row.text = body.text
    row.owner = body.owner
    row.due_on = body.due_on
    if body.done and not row.done:
        row.done_at = now_utc()
    elif not body.done:
        row.done_at = None
    row.done = body.done


@router.get("/{project_id}/tasks")
def list_tasks(project_id: ProjectId, user: Reader, db: DbDep) -> list[TaskOut]:
    _require(db, user, project_id, "aufgaben", write=False)
    _project(db, project_id)
    return [task_out(row) for row in _ordered_tasks(db, project_id)]


@router.post("/{project_id}/tasks", status_code=status.HTTP_201_CREATED)
def create_task(
    request: Request, project_id: ProjectId, body: TaskIn, user: Reader, db: DbDep
) -> TaskOut:
    _require(db, user, project_id, "aufgaben", write=True)
    _project(db, project_id)
    count = db.scalar(
        select(func.count()).select_from(ProjectTask).where(ProjectTask.project_id == project_id)
    )
    if (count or 0) >= TASKS_MAX:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Ein Projekt hat höchstens {TASKS_MAX} Aufgaben.",
        )
    row = ProjectTask(project_id=project_id, done=False)
    _apply_task(row, body)
    db.add(row)
    db.flush()
    _audit(db, request, user, "aufgabe_angelegt", "aufgabe", row.id, {"projekt": project_id})
    db.commit()
    return task_out(row)


@router.put("/{project_id}/tasks/{task_id}")
def update_task(
    request: Request,
    project_id: ProjectId,
    task_id: TaskId,
    body: TaskIn,
    user: Reader,
    db: DbDep,
) -> TaskOut:
    _require(db, user, project_id, "aufgaben", write=True)
    row = _task(db, project_id, task_id)
    _apply_task(row, body)
    _audit(
        db,
        request,
        user,
        "aufgabe_geaendert",
        "aufgabe",
        row.id,
        {"projekt": project_id, "erledigt": row.done},
    )
    db.commit()
    return task_out(row)


@router.delete("/{project_id}/tasks/{task_id}")
def delete_task(
    request: Request, project_id: ProjectId, task_id: TaskId, user: Reader, db: DbDep
) -> dict[str, bool]:
    _require(db, user, project_id, "aufgaben", write=True)
    row = _task(db, project_id, task_id)
    db.delete(row)
    _audit(db, request, user, "aufgabe_geloescht", "aufgabe", task_id, {"projekt": project_id})
    db.commit()
    return {"deleted": True}


# --- Jour Fixe -----------------------------------------------------------------------------


class MeetingIn(BaseModel):
    held_on: date
    title: str = Field(min_length=1, max_length=160)
    body: str = Field(default="", max_length=BODY_MAX)

    @field_validator("title")
    @classmethod
    def plain(cls, value: str) -> str:
        value = _single_line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value

    @field_validator("body")
    @classmethod
    def text_only(cls, value: str) -> str:
        # Zeilenumbrüche und Tabulatoren sind erlaubt, andere Steuerzeichen nicht.
        if any(ord(char) < 32 and char not in "\n\r\t" for char in value):
            raise ValueError("Keine Steuerzeichen")
        return value.replace("\r\n", "\n").replace("\r", "\n")

    @field_validator("held_on")
    @classmethod
    def plausible(cls, value: date) -> date:
        if not YEAR_MIN <= value.year <= YEAR_MAX:
            raise ValueError("Datum außerhalb des erlaubten Bereichs")
        return value


def _meeting(db: Session, project_id: int, meeting_id: int) -> ProjectMeeting:
    row: ProjectMeeting | None = db.get(ProjectMeeting, meeting_id)
    if row is None or row.project_id != project_id:
        raise _not_found()
    return row


@router.get("/{project_id}/meetings")
def list_meetings(project_id: ProjectId, user: Reader, db: DbDep) -> list[MeetingListOut]:
    """Alle Jour-Fixe-Einträge, neueste zuerst (ohne Protokolltext)."""
    _require(db, user, project_id, "jour_fixe", write=False)
    _project(db, project_id)
    rows = db.scalars(
        select(ProjectMeeting)
        .where(ProjectMeeting.project_id == project_id)
        .order_by(ProjectMeeting.held_on.desc(), ProjectMeeting.id.desc())
    ).all()
    counts: dict[int, int] = {}
    if rows:
        for meeting_id, count in db.execute(
            select(ProjectMeetingFile.meeting_id, func.count())
            .where(ProjectMeetingFile.meeting_id.in_([row.id for row in rows]))
            .group_by(ProjectMeetingFile.meeting_id)
        ).all():
            counts[meeting_id] = count
    return [
        MeetingListOut(
            id=row.id,
            held_on=row.held_on,
            title=row.title,
            files=counts.get(row.id, 0),
            updated_at=row.updated_at,
        )
        for row in rows
    ]


@router.get("/{project_id}/meetings/{meeting_id}")
def read_meeting(
    project_id: ProjectId, meeting_id: MeetingId, user: Reader, db: DbDep
) -> MeetingOut:
    _require(db, user, project_id, "jour_fixe", write=False)
    return meeting_out(db, _meeting(db, project_id, meeting_id))


@router.post("/{project_id}/meetings", status_code=status.HTTP_201_CREATED)
def create_meeting(
    request: Request, project_id: ProjectId, body: MeetingIn, user: Reader, db: DbDep
) -> MeetingOut:
    _require(db, user, project_id, "jour_fixe", write=True)
    _project(db, project_id)
    row = ProjectMeeting(
        project_id=project_id,
        held_on=body.held_on,
        title=body.title,
        body=body.body,
        created_by=user.user_id,
        updated_by=user.user_id,
    )
    db.add(row)
    db.flush()
    _audit(
        db,
        request,
        user,
        "jour_fixe_angelegt",
        "jour_fixe",
        row.id,
        {"projekt": project_id, "datum": body.held_on.isoformat()},
    )
    db.commit()
    db.refresh(row)
    return meeting_out(db, row)


@router.put("/{project_id}/meetings/{meeting_id}")
def update_meeting(
    request: Request,
    project_id: ProjectId,
    meeting_id: MeetingId,
    body: MeetingIn,
    user: Reader,
    db: DbDep,
) -> MeetingOut:
    _require(db, user, project_id, "jour_fixe", write=True)
    row = _meeting(db, project_id, meeting_id)
    row.held_on = body.held_on
    row.title = body.title
    row.body = body.body
    row.updated_by = user.user_id
    _audit(
        db,
        request,
        user,
        "jour_fixe_geaendert",
        "jour_fixe",
        row.id,
        {"projekt": project_id, "datum": body.held_on.isoformat()},
    )
    db.commit()
    db.refresh(row)
    return meeting_out(db, row)


@router.delete("/{project_id}/meetings/{meeting_id}")
def delete_meeting(
    request: Request,
    project_id: ProjectId,
    meeting_id: MeetingId,
    user: Reader,
    db: DbDep,
    settings: SettingsDep,
) -> dict[str, bool]:
    _require(db, user, project_id, "jour_fixe", write=True)
    named_lock(db, f"jour-fixe-projekt-{project_id}")
    row = _meeting(db, project_id, meeting_id)
    keys = [entry.key for entry in _meeting_files(db, row.id)]
    db.delete(row)
    _audit(
        db,
        request,
        user,
        "jour_fixe_geloescht",
        "jour_fixe",
        meeting_id,
        {"projekt": project_id, "anhaenge": len(keys)},
    )
    db.commit()
    for key in keys:
        remove_document(settings.project_documents_dir, key)
    return {"deleted": True}


@router.post("/{project_id}/meetings/{meeting_id}/files", status_code=status.HTTP_201_CREATED)
async def upload_file(
    request: Request,
    project_id: ProjectId,
    meeting_id: MeetingId,
    user: Reader,
    db: DbDep,
    settings: SettingsDep,
) -> MeetingOut:
    """Hängt ein PDF an den Eintrag. Der Inhalt der Anfrage ist die Datei selbst,
    der Dateiname steht im Kopf `X-Dateiname`."""

    def load() -> ProjectMeeting:
        # Mit dem Löschen des Eintrags und anderen Uploads nacheinander
        named_lock(db, f"jour-fixe-projekt-{project_id}")
        _require(db, user, project_id, "jour_fixe", write=True)
        row = _meeting(db, project_id, meeting_id)
        if len(_meeting_files(db, row.id)) >= FILES_MAX:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Ein Eintrag hat höchstens {FILES_MAX} Anhänge.",
            )
        if not request.headers.get("content-type", "").lower().startswith(PDF_TYPE):
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Nur PDF-Dateien."
            )
        return row

    def save(row: ProjectMeeting, data: bytes) -> MeetingOut:
        if not looks_like_pdf(data):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Die Datei ist kein PDF."
            )
        key = store_document(settings.project_documents_dir, data)
        entry = ProjectMeetingFile(
            meeting_id=row.id,
            name=clean_name(request.headers.get("x-dateiname", "")),
            key=key,
            size=len(data),
            created_by=user.user_id,
        )
        try:
            db.add(entry)
            db.flush()
            _audit(
                db,
                request,
                user,
                "anhang_hochgeladen",
                "jour_fixe",
                row.id,
                {"projekt": project_id, "name": entry.name, "bytes": entry.size},
            )
            db.commit()
        except Exception:
            remove_document(settings.project_documents_dir, key)
            raise
        return meeting_out(db, row)

    limit = settings.project_document_max_mb * 1024 * 1024
    return await receive_file(request, db, user, load=load, save=save, max_bytes=limit)


def _file(db: Session, project_id: int, meeting_id: int, file_id: int) -> ProjectMeetingFile:
    _meeting(db, project_id, meeting_id)
    entry: ProjectMeetingFile | None = db.get(ProjectMeetingFile, file_id)
    if entry is None or entry.meeting_id != meeting_id:
        raise _not_found()
    return entry


@router.get("/{project_id}/meetings/{meeting_id}/files/{file_id}")
def download_file(
    project_id: ProjectId,
    meeting_id: MeetingId,
    file_id: FileId,
    user: Reader,
    db: DbDep,
    settings: SettingsDep,
) -> FileResponse:
    """Liefert den Anhang als Download, nie zur Anzeige im Browser."""
    _require(db, user, project_id, "jour_fixe", write=False)
    entry = _file(db, project_id, meeting_id, file_id)
    path = document_path(settings.project_documents_dir, entry.key)
    if path is None or not path.is_file():
        raise _not_found()
    return FileResponse(
        path,
        media_type=PDF_TYPE,
        filename=entry.name,
        content_disposition_type="attachment",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"},
    )


@router.delete("/{project_id}/meetings/{meeting_id}/files/{file_id}")
def delete_file(
    request: Request,
    project_id: ProjectId,
    meeting_id: MeetingId,
    file_id: FileId,
    user: Reader,
    db: DbDep,
    settings: SettingsDep,
) -> MeetingOut:
    _require(db, user, project_id, "jour_fixe", write=True)
    entry = _file(db, project_id, meeting_id, file_id)
    key, name = entry.key, entry.name
    db.delete(entry)
    _audit(
        db,
        request,
        user,
        "anhang_entfernt",
        "jour_fixe",
        meeting_id,
        {"projekt": project_id, "name": name},
    )
    db.commit()
    remove_document(settings.project_documents_dir, key)
    return meeting_out(db, _meeting(db, project_id, meeting_id))
