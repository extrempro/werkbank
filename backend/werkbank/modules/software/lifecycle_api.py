"""Lebenszyklus der Software (außer Betrieb, wieder in Betrieb) und Verknüpfung mit Projekten.

Projekte: Art der Verknüpfung Einführung, Ablösung oder Änderung (entschieden). Bei der Software
stehen nur Projekte, die die Person sehen darf. Im Projekt sieht jede Person, die das Projekt
sieht, Namen und Art; Angaben aus dem IT-Bestand nur mit „Software lesen“. Verknüpfen darf die
Projektleitung. Beim Projektabschluss schlägt die Werkbank vor: Einführung → in Betrieb nehmen,
Ablösung → außer Betrieb nehmen (abgelöst durch). Übernehmen darf nur „Software verwalten“; ohne
das Recht liegen die Vorschläge als Aufgabe bei den Personen mit diesem Recht.
"""

from datetime import date, datetime, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.app_settings import warn_days
from werkbank.core.audit import write_audit
from werkbank.core.deps import CurrentUserDep, DbDep, SettingsDep
from werkbank.core.locks import named_lock
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.projects.access import visible_projects
from werkbank.modules.projects.api import project_access, require_manage
from werkbank.modules.projects.models import Project
from werkbank.modules.software.api import SoftwareOut, detail_out, distinct_contacts, quotas_of
from werkbank.modules.software.common import (
    MODULE,
    Manager,
    Reader,
    SoftwareId,
    can_read,
    client_ip,
    conflict,
    load_software,
    not_found,
    unprocessable,
)
from werkbank.modules.software.follow import drop_old_history
from werkbank.modules.software.models import (
    PROJECT_LINKS,
    STATUS_RETIRED,
    Software,
    SoftwareDecision,
    SoftwareEvidence,
    SoftwarePersonChange,
    SoftwareProjectLink,
    SoftwareQuota,
    SoftwareUser,
)
from werkbank.modules.tenant.credentials import days_left, level_for
from werkbank.modules.tenant.models import TenantCredential

router = APIRouter(prefix="/api/software")

# Nach so vielen Monaten außer Betrieb werden die Nutzerlisten geleert (entschieden)
CLEAR_AFTER_MONTHS = 12


def _audit(
    db: Session,
    request: Request,
    user: CurrentUser,
    action: str,
    software_id: int,
    details: dict[str, object] | None = None,
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"software.{action}",
        user_id=user.user_id,
        object_type="software",
        object_id=str(software_id),
        ip=client_ip(request),
        details=details,
    )


def _user_oid(db: Session, user: CurrentUser) -> str:
    from werkbank.core.models import User

    return (db.scalar(select(User.entra_oid).where(User.id == user.user_id)) or "").lower()


# --- Außer Betrieb ------------------------------------------------------------------------


class RetireIn(BaseModel):
    replaced_by_id: int | None = Field(default=None, ge=1)
    retired_on: date | None = None


def retire(
    db: Session, row: Software, user: CurrentUser, replaced_by_id: int | None, day: date | None
) -> None:
    if row.status == STATUS_RETIRED:
        raise conflict("Die Software ist schon außer Betrieb.")
    if replaced_by_id is not None:
        if replaced_by_id == row.id:
            raise unprocessable("Eine Software kann sich nicht selbst ablösen.")
        successor = db.get(Software, replaced_by_id)
        if successor is None:
            raise not_found()
    row.status = STATUS_RETIRED
    row.retired_on = day or now_utc().date()
    row.retired_by_oid = _user_oid(db, user)
    row.retired_by_name = user.display_name[:256]
    row.replaced_by_id = replaced_by_id


@router.post("/{software_id}/retire")
def retire_software(
    request: Request, software_id: SoftwareId, body: RetireIn, user: Manager, db: DbDep
) -> SoftwareOut:
    """Außer Betrieb nehmen: Verknüpfungen bleiben, nicht mehr vorgeschlagen und wählbar."""
    row = load_software(db, software_id)
    retire(db, row, user, body.replaced_by_id, body.retired_on)
    _audit(db, request, user, "ausser_betrieb", row.id, {"abgeloest_durch": body.replaced_by_id})
    db.commit()
    db.refresh(row)
    return detail_out(db, row, user)


@router.post("/{software_id}/reactivate")
def reactivate_software(
    request: Request, software_id: SoftwareId, user: Manager, db: DbDep
) -> SoftwareOut:
    row = load_software(db, software_id)
    if row.status != STATUS_RETIRED:
        raise conflict("Die Software ist nicht außer Betrieb.")
    if row.users_cleared_at is not None:
        raise conflict(
            "Die Nutzerlisten sind schon geleert. Leg die Software bei Bedarf neu an "
            "oder trag die Personen wieder ein."
        )
    row.status = "betrieb"
    row.retired_on = None
    row.retired_by_oid = ""
    row.retired_by_name = ""
    row.replaced_by_id = None
    _audit(db, request, user, "wieder_in_betrieb", row.id)
    db.commit()
    db.refresh(row)
    return detail_out(db, row, user)


# --- Projekte -----------------------------------------------------------------------------


class ProjectLinkIn(BaseModel):
    software_id: int = Field(ge=1)
    kind: Literal[PROJECT_LINKS]  # type: ignore[valid-type]
    replaced_by_id: int | None = Field(default=None, ge=1)


class ProjectSoftwareOut(BaseModel):
    id: int
    software_id: int
    name: str
    kind: str
    status: str
    replaced_by: dict[str, object] | None
    # Nur mit „Software lesen“
    details: dict[str, object] | None


class ProjectModuleOut(BaseModel):
    can_edit: bool
    can_read_software: bool
    items: list[ProjectSoftwareOut]
    choices: list[dict[str, object]]


def _project_details(db: Session, row: Software, user: CurrentUser) -> dict[str, object]:
    out = detail_out(db, row, user)
    contract = out.budget.contract
    return {
        "partner": out.partner.name if out.partner else "",
        "kind": row.kind,
        "quotas": [
            {"name": q.name, "assigned": q.assigned, "quantity": q.quantity} for q in out.quotas
        ],
        "contract": (
            {
                "title": contract.title,
                "term_end": contract.term_end,
                "notice_deadline": contract.notice_deadline,
                "yearly_net_cents": contract.yearly_net_cents,
            }
            if contract
            else None
        ),
        "contacts": [
            {
                "id": c.id,
                "kind": c.kind,
                "name": c.name,
                "oid": c.oid,
                "position": c.position_label,
                "partner": c.partner_name,
                "email": c.email,
            }
            for c in distinct_contacts(out.contacts, 4)
        ],
        "open_tickets": out.counts.open_tickets,
        "groups": out.counts.groups,
    }


def _module_out(db: Session, user: CurrentUser, project: Project, manage: bool) -> ProjectModuleOut:
    readable = can_read(user)
    links = db.scalars(
        select(SoftwareProjectLink)
        .where(SoftwareProjectLink.project_id == project.id)
        .order_by(SoftwareProjectLink.id)
    ).all()
    items = []
    for link in links:
        row = db.get(Software, link.software_id)
        if row is None:
            continue
        successor = db.get(Software, link.replaced_by_id) if link.replaced_by_id else None
        items.append(
            ProjectSoftwareOut(
                id=link.id,
                software_id=row.id,
                name=row.name,
                kind=link.kind,
                status=row.status,
                replaced_by={"id": successor.id, "name": successor.name} if successor else None,
                details=_project_details(db, row, user) if readable else None,
            )
        )
    choices: list[dict[str, object]] = []
    if manage:
        choices = [
            {"id": r.id, "name": r.name, "status": r.status}
            for r in db.scalars(select(Software).order_by(Software.name)).all()
            if r.status != STATUS_RETIRED
        ]
    return ProjectModuleOut(
        can_edit=manage, can_read_software=readable, items=items, choices=choices
    )


def _module_on(project: Project) -> None:
    if "software" not in (project.modules or []):
        raise not_found()


@router.get("/projects/{project_id}")
def project_software(project_id: int, user: CurrentUserDep, db: DbDep) -> ProjectModuleOut:
    project, access = project_access(db, user, project_id)
    _module_on(project)
    return _module_out(db, user, project, access.manage)


@router.post("/projects/{project_id}/links", status_code=status.HTTP_201_CREATED)
def link_project(
    request: Request, project_id: int, body: ProjectLinkIn, user: CurrentUserDep, db: DbDep
) -> ProjectModuleOut:
    project, _ = require_manage(db, user, project_id)
    _module_on(project)
    row = db.get(Software, body.software_id)
    if row is None:
        raise not_found()
    replaced = body.replaced_by_id if body.kind == "abloesung" else None
    if replaced is not None and (replaced == row.id or db.get(Software, replaced) is None):
        raise unprocessable("Bitte wähle eine andere Software als Nachfolger.")
    existing = db.scalar(
        select(SoftwareProjectLink).where(
            SoftwareProjectLink.project_id == project.id,
            SoftwareProjectLink.software_id == row.id,
        )
    )
    if existing is None:
        db.add(
            SoftwareProjectLink(
                project_id=project.id, software_id=row.id, kind=body.kind, replaced_by_id=replaced
            )
        )
    else:
        existing.kind = body.kind
        existing.replaced_by_id = replaced
        existing.proposal_done = False
    _audit(
        db, request, user, "projekt_verknuepft", row.id, {"projekt": project.id, "art": body.kind}
    )
    db.commit()
    return _module_out(db, user, project, True)


@router.delete("/projects/{project_id}/links/{link_id}")
def unlink_project(
    request: Request, project_id: int, link_id: int, user: CurrentUserDep, db: DbDep
) -> ProjectModuleOut:
    project, _ = require_manage(db, user, project_id)
    link = db.get(SoftwareProjectLink, link_id)
    if link is None or link.project_id != project.id:
        raise not_found()
    software_id = link.software_id
    db.delete(link)
    _audit(db, request, user, "projekt_geloest", software_id, {"projekt": project.id})
    db.commit()
    return _module_out(db, user, project, True)


class ProposalOut(BaseModel):
    link_id: int
    software_id: int
    name: str
    # in_betrieb oder ausser_betrieb
    action: str
    replaced_by: dict[str, object] | None
    # Was beim Außer-Betrieb-Nehmen noch offen ist (nur mit „Software lesen“)
    open_points: list[str]


class ProposalsOut(BaseModel):
    can_apply: bool
    items: list[ProposalOut]


def proposals_for(db: Session, project: Project, user: CurrentUser) -> list[ProposalOut]:
    readable = can_read(user)
    items: list[ProposalOut] = []
    for link in db.scalars(
        select(SoftwareProjectLink).where(
            SoftwareProjectLink.project_id == project.id,
            SoftwareProjectLink.proposal_done.is_(False),
        )
    ).all():
        row = db.get(Software, link.software_id)
        if row is None:
            continue
        if link.kind == "einfuehrung" and row.status in ("planung", "einfuehrung"):
            action = "in_betrieb"
        elif link.kind == "abloesung" and row.status != STATUS_RETIRED:
            action = "ausser_betrieb"
        else:
            continue
        successor = db.get(Software, link.replaced_by_id) if link.replaced_by_id else None
        points: list[str] = []
        if action == "ausser_betrieb" and readable:
            points = open_points(db, row, user)
        items.append(
            ProposalOut(
                link_id=link.id,
                software_id=row.id,
                name=row.name,
                action=action,
                replaced_by={"id": successor.id, "name": successor.name} if successor else None,
                open_points=points,
            )
        )
    return items


def open_points(db: Session, row: Software, user: CurrentUser) -> list[str]:
    """Was beim Außer-Betrieb-Nehmen noch offen ist: Vertrag, Konten in Gruppen, Tickets."""
    out = detail_out(db, row, user)
    points: list[str] = []
    contract = out.budget.contract
    if contract and not contract.cancelled_to and (contract.term_end or contract.notice_deadline):
        text = f"Vertrag „{contract.title}“ läuft noch"
        if contract.term_end:
            text += f" bis {contract.term_end.strftime('%d.%m.%Y')}"
        if contract.notice_deadline:
            text += f", Kündigung spätestens {contract.notice_deadline.strftime('%d.%m.%Y')}"
        points.append(text)
    users = sum(q.assigned for q in out.quotas if not q.by_number)
    if users:
        points.append(f"{users} Personen in den Nutzerlisten")
    if out.counts.open_tickets:
        points.append(f"{out.counts.open_tickets} offene Tickets")
    return points


@router.get("/projects/{project_id}/proposals")
def project_proposals(project_id: int, user: CurrentUserDep, db: DbDep) -> ProposalsOut:
    project, _ = project_access(db, user, project_id)
    if "software" not in (project.modules or []):
        return ProposalsOut(can_apply=False, items=[])
    return ProposalsOut(
        can_apply=Role.SOFTWARE_MANAGER in user.roles,
        items=proposals_for(db, project, user),
    )


class ApplyIn(BaseModel):
    # Übernommene Vorschläge (link_id); die übrigen gelten als bewusst nicht übernommen
    accept: list[int] = Field(default_factory=list, max_length=200)
    decline: list[int] = Field(default_factory=list, max_length=200)


@router.post("/projects/{project_id}/proposals")
def apply_proposals(
    request: Request, project_id: int, body: ApplyIn, user: Manager, db: DbDep
) -> ProposalsOut:
    project, _ = project_access(db, user, project_id)
    current = {p.link_id: p for p in proposals_for(db, project, user)}
    for link_id in body.accept:
        proposal = current.get(link_id)
        if proposal is None:
            continue
        row = load_software(db, proposal.software_id)
        replaced = proposal.replaced_by["id"] if proposal.replaced_by else None
        if proposal.action == "in_betrieb":
            row.status = "betrieb"
            _audit(db, request, user, "in_betrieb", row.id, {"projekt": project.id})
        else:
            retire(db, row, user, int(replaced) if isinstance(replaced, int) else None, None)
            _audit(db, request, user, "ausser_betrieb", row.id, {"projekt": project.id})
        link = db.get(SoftwareProjectLink, link_id)
        if link is not None:
            link.proposal_done = True
    for link_id in body.decline:
        if link_id in current:
            link = db.get(SoftwareProjectLink, link_id)
            if link is not None:
                link.proposal_done = True
    db.commit()
    return ProposalsOut(can_apply=True, items=proposals_for(db, project, user))


class SoftwareProjectOut(BaseModel):
    id: int
    project_id: int
    name: str
    status: str
    starts_on: date | None
    ends_on: date | None
    kind: str


@router.get("/{software_id}/projects")
def software_projects(software_id: SoftwareId, user: Reader, db: DbDep) -> list[SoftwareProjectOut]:
    """Projekte der Software; nur die, die die Person sehen darf (entschieden)."""
    row = load_software(db, software_id)
    visible = visible_projects(db, user)
    result = []
    for link, project in db.execute(
        select(SoftwareProjectLink, Project)
        .join(Project, Project.id == SoftwareProjectLink.project_id)
        .where(SoftwareProjectLink.software_id == row.id)
        .order_by(Project.status, Project.name)
    ).all():
        if project.id not in visible:
            continue
        result.append(
            SoftwareProjectOut(
                id=link.id,
                project_id=project.id,
                name=project.name,
                status=project.status,
                starts_on=project.starts_on,
                ends_on=project.ends_on,
                kind=link.kind,
            )
        )
    return result


def users_to_clear(db: Session, today: date) -> list[Software]:
    """Software, die seit 12 Monaten außer Betrieb ist und deren Listen noch nicht geleert sind."""
    rows = db.scalars(
        select(Software).where(
            Software.status == STATUS_RETIRED,
            Software.retired_on.is_not(None),
            Software.users_cleared_at.is_(None),
        )
    ).all()
    due = []
    for row in rows:
        day = row.retired_on
        if day is None:
            continue
        months = (today.year - day.year) * 12 + today.month - day.month
        if months > CLEAR_AFTER_MONTHS or (months == CLEAR_AFTER_MONTHS and today.day >= day.day):
            due.append(row)
    return due


def clear_users(db: Session, row: Software, now: datetime) -> int:
    """Leert die Nutzerlisten einer Software; die Zahl bleibt stehen."""
    quota_ids = [q.id for q in quotas_of(db, row.id)]
    users = db.scalars(select(SoftwareUser).where(SoftwareUser.quota_id.in_(quota_ids))).all()
    for user in users:
        db.delete(user)
    db.execute(delete(SoftwareDecision).where(SoftwareDecision.quota_id.in_(quota_ids)))
    db.execute(delete(SoftwarePersonChange).where(SoftwarePersonChange.quota_id.in_(quota_ids)))
    # Die Zahl bleibt, die Notiz ist Freitext und kann Namen enthalten
    db.execute(update(SoftwareQuota).where(SoftwareQuota.id.in_(quota_ids)).values(used_note=""))
    row.users_cleared_at = now
    row.users_cleared_count = len(users)
    return len(users)


CLEAR_JOB = "software.listen_leeren"
CLEAR_INTERVAL = timedelta(hours=24)


def clear_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    """Leert Nutzerlisten 12 Monate nach „außer Betrieb“ und löscht alten Verlauf."""
    now = now_utc()
    drop_old_history(db, now)
    db.commit()
    for row in users_to_clear(db, now.date()):
        count = clear_users(db, row, now)
        write_audit(
            db,
            module=MODULE,
            action="software.listen_geleert",
            user_id=None,
            object_type="software",
            object_id=str(row.id),
            ip=None,
            details={"personen": count},
        )
        db.commit()


# --- Prüfen vor dem Außer-Betrieb-Nehmen und Löschen ------------------------------------------


class RetireCheckOut(BaseModel):
    open_points: list[str]
    # Löschen geht nur ohne Verknüpfungen; sonst stehen sie hier
    delete_blockers: list[str]


def delete_blockers(db: Session, row: Software, user: CurrentUser) -> list[str]:
    out = detail_out(db, row, user)
    blockers: list[str] = []
    if out.counts.tickets:
        blockers.append(f"{out.counts.tickets} verknüpfte Tickets")
    if out.counts.doku:
        blockers.append(f"{out.counts.doku} Doku-Seiten mit Verweis")
    if out.counts.projects:
        blockers.append(f"{out.counts.projects} verknüpfte Projekte")
    if row.budget_link == "vertrag" and out.budget.contract:
        blockers.append(f"Vertrag „{out.budget.contract.title}“ im IT-Budget")
    elif row.budget_link == "posten" and out.budget.item:
        blockers.append(f"Budgetposten „{out.budget.item.name}“ im IT-Budget")
    return blockers


@router.get("/{software_id}/retire-check")
def retire_check(software_id: SoftwareId, user: Manager, db: DbDep) -> RetireCheckOut:
    row = load_software(db, software_id)
    return RetireCheckOut(
        open_points=open_points(db, row, user), delete_blockers=delete_blockers(db, row, user)
    )


@router.delete("/{software_id}")
def delete_software(
    request: Request, software_id: SoftwareId, user: Manager, db: DbDep, settings: SettingsDep
) -> dict[str, bool]:
    """Löschen nur ohne Verknüpfungen, z. B. nach einem Fehleintrag (entschieden)."""
    from werkbank.modules.projects.evidence import remove_evidence
    from werkbank.modules.software.evidence_api import evidence_dir

    # Laufende Uploads abwarten, sonst bliebe ihre Datei ohne Software liegen
    named_lock(db, f"nachweise-software-{software_id}")
    row = load_software(db, software_id)
    blockers = delete_blockers(db, row, user)
    if blockers:
        raise conflict(
            "Die Software ist noch verknüpft: " + ", ".join(blockers) + ". Nimm sie außer Betrieb."
        )
    keys = list(
        db.scalars(select(SoftwareEvidence.key).where(SoftwareEvidence.software_id == row.id))
    )
    db.delete(row)
    _audit(db, request, user, "geloescht", software_id, {"nachweise": len(keys)})
    db.commit()
    for key in keys:
        remove_evidence(evidence_dir(settings), key)
    return {"deleted": True}


# --- SSO-Zertifikate aus der Tenant-Überwachung --------------------------------------------


class CredentialOut(BaseModel):
    id: int
    owner_name: str
    owner_kind: str
    kind: str
    name: str
    expires_at: datetime | None
    days_left: int | None
    level: str


class CredentialsOut(BaseModel):
    app_id: str
    # Tenant-Überwachung eingerichtet und mit Rechten lesbar
    can_open: bool
    items: list[CredentialOut]


def credentials_for(db: Session, app_id: str) -> list[TenantCredential]:
    if not app_id:
        return []
    return list(
        db.scalars(
            select(TenantCredential)
            .where(
                func.lower(TenantCredential.app_id) == app_id.lower(),
                TenantCredential.active.is_(True),
            )
            .order_by(TenantCredential.expires_at.asc().nulls_last())
        )
    )


@router.get("/{software_id}/credentials")
def software_credentials(software_id: SoftwareId, user: Reader, db: DbDep) -> CredentialsOut:
    """Zertifikate und Secrets der Unternehmens-App, zugeordnet über die App-ID."""
    row = load_software(db, software_id)
    now = now_utc()
    levels = warn_days(db)
    items = []
    for cred in credentials_for(db, row.entra_app_id):
        left = days_left(cred.expires_at, now)
        items.append(
            CredentialOut(
                id=cred.id,
                owner_name=cred.owner_name,
                owner_kind=cred.owner_kind,
                kind=cred.kind,
                name=cred.name or "",
                expires_at=cred.expires_at,
                days_left=left,
                level=level_for(left, levels),
            )
        )
    return CredentialsOut(
        app_id=row.entra_app_id,
        can_open=Role.TENANT_READER in user.roles,
        items=items,
    )
