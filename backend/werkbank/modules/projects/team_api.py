"""IT-Projekte: Mitglieder, Module und Ansprechpartner (spec.md, IT-Projekte).

Ansprechpartner extern sind Ansprechpartner von Partnern aus dem IT-Budget; neue legt die
Projektleitung hier an, sie stehen danach auch im IT-Budget. Solange ein Projekt sie nutzt,
lassen sie sich dort nicht löschen.
"""

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, func, select

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, SettingsDep, check_recent_login
from werkbank.modules.budget.contacts import ContactIn
from werkbank.modules.budget.models import BudgetContact, BudgetPartner
from werkbank.modules.inventory.people import PeopleError, PeopleFinder, get_people_finder
from werkbank.modules.projects.access import (
    MEMBER_ROLES,
    OPTIONAL_MODULES,
    RIGHT_MODULES,
    clean_rights,
    load_access,
    manages_any,
)
from werkbank.modules.projects.api import (
    MODULE,
    AccessOut,
    ContactPersonOut,
    ProjectId,
    Reader,
    _single_line,
    access_out,
    client_ip,
    contacts_out,
    require_manage,
)
from werkbank.modules.projects.models import ProjectContact, ProjectMember

router = APIRouter(prefix="/api/projects")

MEMBERS_MAX = 100
CONTACTS_MAX = 50
# Objekt-IDs aus Entra; „test:“ nur bei der Testanmeldung
OID_PATTERN = r"^([0-9a-fA-F-]{36}|test:[A-Za-z0-9._-]{1,80})$"


def _forbidden() -> HTTPException:
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Keine Berechtigung")


# --- Personen und Partner zur Auswahl ---------------------------------------------------


class PersonOut(BaseModel):
    oid: str
    name: str
    upn: str
    department: str


@router.get("/people")
def search_people(
    user: Reader,
    db: DbDep,
    finder: Annotated[PeopleFinder, Depends(get_people_finder)],
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[PersonOut]:
    """Personen aus Entra für Mitglieder und interne Ansprechpartner."""
    if not manages_any(db, user):
        raise _forbidden()
    try:
        people = finder(q)
    except PeopleError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Die Suche in Entra ist gerade nicht möglich. {exc}",
        ) from exc
    return [
        PersonOut(oid=p.oid.lower(), name=p.name, upn=p.upn, department=p.department)
        for p in people
    ]


class PartnerContactChoice(BaseModel):
    id: int
    name: str
    function: str
    is_primary: bool


class PartnerChoice(BaseModel):
    id: int
    name: str
    contacts: list[PartnerContactChoice]


@router.get("/partners")
def list_partners(user: Reader, db: DbDep) -> list[PartnerChoice]:
    """Partner aus dem IT-Budget mit ihren aktiven Ansprechpartnern, zur Auswahl im Projekt."""
    if not manages_any(db, user):
        raise _forbidden()
    partners = db.scalars(
        select(BudgetPartner)
        .where(BudgetPartner.active.is_(True))
        .order_by(func.lower(BudgetPartner.name))
    ).all()
    contacts: dict[int, list[BudgetContact]] = {}
    for contact in db.scalars(
        select(BudgetContact)
        .where(BudgetContact.active.is_(True))
        .order_by(BudgetContact.is_primary.desc(), func.lower(BudgetContact.name))
    ).all():
        contacts.setdefault(contact.partner_id, []).append(contact)
    return [
        PartnerChoice(
            id=partner.id,
            name=partner.name,
            contacts=[
                PartnerContactChoice(
                    id=c.id, name=c.name, function=c.function, is_primary=c.is_primary
                )
                for c in contacts.get(partner.id, [])
            ],
        )
        for partner in partners
    ]


# --- Mitglieder, Module, Sichtbarkeit -------------------------------------------------


Right = Literal["none", "read", "write"]


class MemberIn(BaseModel):
    oid: str = Field(pattern=OID_PATTERN)
    name: str = Field(default="", max_length=256)
    role: Literal["leitung", "mitarbeit", "lesen"]
    rights: dict[str, Right] = Field(default_factory=dict)

    @field_validator("name")
    @classmethod
    def plain(cls, value: str) -> str:
        return _single_line(value)

    @field_validator("rights")
    @classmethod
    def known_modules(cls, value: dict[str, Right]) -> dict[str, Right]:
        if any(module not in RIGHT_MODULES for module in value):
            raise ValueError("Unbekanntes Modul")
        return value


class TeamIn(BaseModel):
    members_only: bool
    modules: list[str] = Field(max_length=len(OPTIONAL_MODULES))
    members: list[MemberIn] = Field(max_length=MEMBERS_MAX)

    @field_validator("modules")
    @classmethod
    def known(cls, value: list[str]) -> list[str]:
        if any(module not in OPTIONAL_MODULES for module in value):
            raise ValueError("Unbekanntes Modul")
        return [module for module in OPTIONAL_MODULES if module in value]

    @model_validator(mode="after")
    def unique_and_led(self) -> TeamIn:
        oids = [member.oid.lower() for member in self.members]
        if len(oids) != len(set(oids)):
            raise ValueError("Jede Person nur einmal")
        if self.members_only and not any(m.role == "leitung" for m in self.members):
            raise ValueError(
                "Ein Projekt nur für Mitglieder braucht mindestens eine Projektleitung"
            )
        return self


class MemberOut(BaseModel):
    oid: str
    name: str
    role: str
    # Wirksame Rechte je Modul (Leitung: alles)
    rights: dict[str, str]


class TeamOut(BaseModel):
    members_only: bool
    modules: list[str]
    members: list[MemberOut]
    access: AccessOut


def _members(db: DbDep, project_id: int) -> list[ProjectMember]:
    rows = db.scalars(select(ProjectMember).where(ProjectMember.project_id == project_id)).all()
    order = {role: index for index, role in enumerate(MEMBER_ROLES)}
    return sorted(rows, key=lambda m: (order.get(m.role, 9), m.name.lower(), m.oid))


def _team_out(db: DbDep, user: Reader, project_id: int) -> TeamOut:
    row, access = require_manage(db, user, project_id)
    return TeamOut(
        members_only=row.members_only,
        modules=list(row.modules or []),
        members=[
            MemberOut(
                oid=m.oid, name=m.name, role=m.role, rights=dict(clean_rights(m.role, m.rights))
            )
            for m in _members(db, project_id)
        ],
        access=access_out(access),
    )


@router.get("/{project_id}/team")
def read_team(project_id: ProjectId, user: Reader, db: DbDep) -> TeamOut:
    return _team_out(db, user, project_id)


def _rights_of(members: list[tuple[str, str, dict[str, str] | None]]) -> dict[str, object]:
    """Wer im Projekt was darf, zum Vergleichen (Rolle und wirksame Rechte je Person)."""
    return {oid.lower(): (role, clean_rights(role, rights)) for oid, role, rights in members}


@router.put("/{project_id}/team")
def save_team(
    request: Request,
    project_id: ProjectId,
    body: TeamIn,
    user: Reader,
    db: DbDep,
    settings: SettingsDep,
) -> TeamOut:
    """Mitglieder, Module und Sichtbarkeit; nur Projektleitung und Projekte-Verwaltung.

    Ändern sich Mitglieder, ihre Rechte oder „nur für Mitglieder“, braucht es eine frische
    Anmeldung wie bei Ticket-Bereichen und Doku-Arbeitsbereichen (asvs-l2.md, E9). Module ein-
    und ausschalten geht ohne."""
    row, _ = require_manage(db, user, project_id)
    current = _rights_of([(m.oid, m.role, m.rights) for m in _members(db, project_id)])
    wanted = _rights_of([(m.oid, m.role, dict(m.rights)) for m in body.members])
    if current != wanted or row.members_only != body.members_only:
        check_recent_login(user, settings)
    before = {
        "nur_mitglieder": row.members_only,
        "module": list(row.modules or []),
        "mitglieder": len(_members(db, project_id)),
    }
    row.members_only = body.members_only
    row.modules = list(body.modules)
    db.execute(delete(ProjectMember).where(ProjectMember.project_id == row.id))
    db.flush()
    for member in body.members:
        rights = {} if member.role == "leitung" else dict(member.rights)
        db.add(
            ProjectMember(
                project_id=row.id,
                oid=member.oid.lower(),
                name=member.name,
                role=member.role,
                rights=rights,
            )
        )
    db.flush()
    # Wer sich selbst die Leitung nimmt, darf danach nicht mehr verwalten: dann abbrechen.
    if not load_access(db, user, row).manage:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Danach dürftest du das Projekt nicht mehr verwalten. "
            "Behalte die Projektleitung oder übergib sie an jemand anderen und lass dich drin.",
        )
    write_audit(
        db,
        module=MODULE,
        action="projekte.mitglieder_geaendert",
        user_id=user.user_id,
        object_type="projekt",
        object_id=str(row.id),
        ip=client_ip(request),
        details={
            "vorher": before,
            "nachher": {
                "nur_mitglieder": row.members_only,
                "module": list(row.modules),
                "mitglieder": len(body.members),
            },
        },
    )
    db.commit()
    return _team_out(db, user, project_id)


# --- Ansprechpartner ------------------------------------------------------------------


class NewContactIn(ContactIn):
    """Neuer Ansprechpartner im IT-Budget; ohne partner_id mit neuem Partner."""

    partner_id: int | None = Field(default=None, ge=1)
    partner_name: str = Field(default="", max_length=160)

    @field_validator("partner_name")
    @classmethod
    def plain_partner(cls, value: str) -> str:
        return _single_line(value)


class ContactAddIn(BaseModel):
    kind: Literal["intern", "extern"]
    role: str = Field(default="", max_length=120)
    # Intern
    oid: str | None = Field(default=None, pattern=OID_PATTERN)
    name: str = Field(default="", max_length=160)
    # Extern: vorhandene Ansprechpartner oder ein neuer
    budget_contact_ids: list[int] = Field(default_factory=list, max_length=CONTACTS_MAX)
    new_contact: NewContactIn | None = None

    @field_validator("role", "name")
    @classmethod
    def plain(cls, value: str) -> str:
        return _single_line(value)

    @model_validator(mode="after")
    def complete(self) -> ContactAddIn:
        if self.kind == "intern" and (not self.oid or not self.name):
            raise ValueError("Bitte wähle eine Person aus.")
        if self.kind == "extern" and not self.budget_contact_ids and self.new_contact is None:
            raise ValueError("Bitte wähle mindestens einen Ansprechpartner.")
        return self


class ContactRoleIn(BaseModel):
    role: str = Field(default="", max_length=120)

    @field_validator("role")
    @classmethod
    def plain(cls, value: str) -> str:
        return _single_line(value)


def _contact_audit(
    db: DbDep, request: Request, user: Reader, action: str, project_id: int, details: dict[str, Any]
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"projekte.{action}",
        user_id=user.user_id,
        object_type="projekt",
        object_id=str(project_id),
        ip=client_ip(request),
        details=details,
    )


def _new_budget_contact(db: DbDep, request: Request, user: Reader, body: NewContactIn) -> int:
    partner: BudgetPartner | None
    if body.partner_id is not None:
        partner = db.get(BudgetPartner, body.partner_id)
        if partner is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    else:
        if not body.partner_name:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Bitte wähle einen Partner oder gib einen neuen Namen ein.",
            )
        partner = db.scalars(
            select(BudgetPartner).where(func.lower(BudgetPartner.name) == body.partner_name.lower())
        ).first()
        if partner is None:
            partner = BudgetPartner(
                name=body.partner_name,
                is_contract_partner=False,
                is_invoicer=False,
                note="Aus IT-Projekten angelegt",
            )
            db.add(partner)
            db.flush()
            write_audit(
                db,
                module="budget",
                action="budget.partner_angelegt",
                user_id=user.user_id,
                object_type="partner",
                object_id=str(partner.id),
                ip=client_ip(request),
                details={"name": partner.name, "aus": "projekte"},
            )
    contact = BudgetContact(
        partner_id=partner.id,
        name=body.name,
        function=body.function,
        topics=list(body.topics),
        email=body.email,
        phone=body.phone,
        mobile=body.mobile,
        url=body.url,
        note=body.note,
        is_primary=False,
        active=True,
    )
    db.add(contact)
    db.flush()
    write_audit(
        db,
        module="budget",
        action="budget.ansprechpartner_angelegt",
        user_id=user.user_id,
        object_type="ansprechpartner",
        object_id=str(contact.id),
        ip=client_ip(request),
        details={"partner_id": partner.id, "aus": "projekte"},
    )
    return contact.id


@router.post("/{project_id}/contacts", status_code=status.HTTP_201_CREATED)
def add_contacts(
    request: Request, project_id: ProjectId, body: ContactAddIn, user: Reader, db: DbDep
) -> list[ContactPersonOut]:
    row, _ = require_manage(db, user, project_id)
    existing = db.scalars(select(ProjectContact).where(ProjectContact.project_id == row.id)).all()
    position = max((c.position for c in existing), default=-1) + 1
    added = 0
    if body.kind == "intern":
        oid = (body.oid or "").lower()
        if any(c.oid == oid for c in existing):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail="Die Person steht schon in der Liste."
            )
        db.add(
            ProjectContact(
                project_id=row.id,
                position=position,
                kind="intern",
                oid=oid,
                name=body.name,
                role=body.role,
            )
        )
        added = 1
    else:
        ids = list(dict.fromkeys(body.budget_contact_ids))
        found = set(db.scalars(select(BudgetContact.id).where(BudgetContact.id.in_(ids))).all())
        if len(found) != len(ids):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
        if body.new_contact is not None:
            ids.append(_new_budget_contact(db, request, user, body.new_contact))
        taken = {c.budget_contact_id for c in existing}
        for contact_id in ids:
            if contact_id in taken:
                continue
            db.add(
                ProjectContact(
                    project_id=row.id,
                    position=position,
                    kind="extern",
                    budget_contact_id=contact_id,
                    role=body.role,
                )
            )
            position += 1
            added += 1
    if len(existing) + added > CONTACTS_MAX:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Ein Projekt hat höchstens {CONTACTS_MAX} Ansprechpartner.",
        )
    _contact_audit(
        db,
        request,
        user,
        "ansprechpartner_hinzugefuegt",
        row.id,
        {"art": body.kind, "anzahl": added},
    )
    db.commit()
    return contacts_out(db, row.id)


def _project_contact(db: DbDep, project_id: int, contact_id: int) -> ProjectContact:
    contact = db.get(ProjectContact, contact_id)
    if contact is None or contact.project_id != project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    return contact


@router.put("/{project_id}/contacts/{contact_id}")
def update_contact(
    request: Request,
    project_id: ProjectId,
    contact_id: ProjectId,
    body: ContactRoleIn,
    user: Reader,
    db: DbDep,
) -> list[ContactPersonOut]:
    row, _ = require_manage(db, user, project_id)
    contact = _project_contact(db, row.id, contact_id)
    contact.role = body.role
    _contact_audit(db, request, user, "ansprechpartner_geaendert", row.id, {"art": contact.kind})
    db.commit()
    return contacts_out(db, row.id)


@router.delete("/{project_id}/contacts/{contact_id}")
def remove_contact(
    request: Request, project_id: ProjectId, contact_id: ProjectId, user: Reader, db: DbDep
) -> list[ContactPersonOut]:
    """Nimmt den Ansprechpartner aus dem Projekt; im IT-Budget bleibt er."""
    row, _ = require_manage(db, user, project_id)
    contact = _project_contact(db, row.id, contact_id)
    kind = contact.kind
    db.delete(contact)
    _contact_audit(db, request, user, "ansprechpartner_entfernt", row.id, {"art": kind})
    db.commit()
    return contacts_out(db, row.id)
