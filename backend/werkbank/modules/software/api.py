"""API des Bereichs Software: Software und Pakete, Bestandteile, Kontingente, IT-Budget,
Ansprechpartner (docs/spec.md, IT-Bestand, Software)."""

from collections.abc import Iterable
from datetime import date, datetime
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.validation import plain_line
from werkbank.modules.budget.contracts import (
    INTERVAL_MONTHS,
    INTERVAL_ONCE,
    notice_deadline,
    term_end,
)
from werkbank.modules.budget.models import (
    BudgetContact,
    BudgetContract,
    BudgetItem,
    BudgetPartner,
)
from werkbank.modules.inventory.people import PeopleError, PeopleFinder, get_people_finder
from werkbank.modules.projects.api import ContactPersonOut
from werkbank.modules.projects.team_api import (
    OID_PATTERN,
    NewContactIn,
    PartnerChoice,
    PartnerContactChoice,
    PersonOut,
)
from werkbank.modules.responsibilities.api import (
    PersonRoleIn,
    _no_race,
    change_role,
    check_role,
    insert_person,
    load_person,
)
from werkbank.modules.responsibilities.models import Responsibility, Subject
from werkbank.modules.responsibilities.service import (
    POSITIONS_PATH,
    can_open_positions,
    people_for,
    subject_for_software,
)
from werkbank.modules.software.common import (
    MODULE,
    ItemId,
    Manager,
    Reader,
    SoftwareId,
    clean_keywords,
    client_ip,
    conflict,
    load_software,
    not_found,
    single_line,
    unprocessable,
)
from werkbank.modules.software.counting import MODEL_PERSON, assigned_counts, by_number
from werkbank.modules.software.follow import actor_of, forget_used, lock_groups
from werkbank.modules.software.models import (
    ACQUISITIONS,
    BUDGET_LINKS,
    KINDS,
    MODELS,
    STATUS_RETIRED,
    Software,
    SoftwareComponent,
    SoftwareEvidence,
    SoftwareGroup,
    SoftwareProjectLink,
    SoftwareQuota,
    SoftwareTicketLink,
    SoftwareUser,
)
from werkbank.modules.software.reconcile import open_counts

router = APIRouter(prefix="/api/software")

COMPONENTS_MAX = 100
QUOTAS_MAX = 50
# Obergrenze je Betrag: 10 Milliarden Euro in Cent (wie im IT-Budget)
AMOUNT_MAX = 1_000_000_000_000
QUANTITY_MAX = 10_000_000
# Ab diesem Anteil gilt ein Kontingent als „fast voll“
NEARLY_FULL_PERCENT = 95
DEFAULT_QUOTA = "Lizenz"
MODEL_LABELS: dict[str, str] = {
    "person": "Pro Person",
    "geraet": "Pro Gerät",
    "gleichzeitig": "Gleichzeitige Nutzung",
    "server": "Pro Server, Kern oder Instanz",
    "unternehmen": "Unternehmenslizenz",
    "verbrauch": "Nach Verbrauch",
    "kostenlos": "Kostenlos oder Open Source",
    "oem": "Mitgeliefert (OEM)",
}


def valid_link(value: str) -> bool:
    """Nur vollständige https-Adressen mit Host, ohne Zugangsdaten und Leerzeichen."""
    if not value:
        return True
    if any(char.isspace() or ord(char) < 32 for char in value):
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


# --- Schemas ------------------------------------------------------------------------------


class SoftwareIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=500)
    kind: Literal[KINDS] = "cloud"  # type: ignore[valid-type]
    version: str = Field(default="", max_length=60)
    status: Literal["planung", "einfuehrung", "betrieb"] = "betrieb"
    partner_id: int | None = Field(default=None, ge=1)
    keywords: list[str] = Field(default_factory=list, max_length=40)
    vault_url: str = Field(default="", max_length=300)
    customer_number: str = Field(default="", max_length=60)
    note: str = Field(default="", max_length=1000)
    entra_app_id: str = Field(default="", pattern=r"^([0-9a-fA-F-]{36})?$")

    @field_validator("name", "description", "version", "customer_number")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)

    @field_validator("note")
    @classmethod
    def note_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("keywords")
    @classmethod
    def words(cls, value: list[str]) -> list[str]:
        return clean_keywords(value)

    @field_validator("vault_url")
    @classmethod
    def link(cls, value: str) -> str:
        value = value.strip()
        if not valid_link(value):
            raise ValueError("Nur eine vollständige https-Adresse.")
        return value

    @field_validator("entra_app_id")
    @classmethod
    def app_id(cls, value: str) -> str:
        return value.lower()


class CreateIn(SoftwareIn):
    is_package: bool = False


class BudgetIn(BaseModel):
    link: Literal[BUDGET_LINKS] | None  # type: ignore[valid-type]
    contract_id: int | None = Field(default=None, ge=1)
    budget_item_id: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def complete(self) -> BudgetIn:
        if self.link == "vertrag" and self.contract_id is None:
            raise ValueError("Bitte wähle einen Vertrag.")
        if self.link == "posten" and self.budget_item_id is None:
            raise ValueError("Bitte wähle einen Budgetposten.")
        return self


class ComponentIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    keywords: list[str] = Field(default_factory=list, max_length=40)
    quota_ids: list[int] = Field(default_factory=list, max_length=QUOTAS_MAX)
    active: bool = True

    @field_validator("name")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)

    @field_validator("keywords")
    @classmethod
    def words(cls, value: list[str]) -> list[str]:
        return clean_keywords(value)


class QuotaIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    model: Literal[MODELS] = "person"  # type: ignore[valid-type]
    acquisition: Literal[ACQUISITIONS] = "abo"  # type: ignore[valid-type]
    quantity: int | None = Field(default=None, ge=0, le=QUANTITY_MAX)
    price_cents: int | None = Field(default=None, ge=0, le=AMOUNT_MAX)
    valid_until: date | None = None
    note: str = Field(default="", max_length=500)

    @field_validator("name", "note")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)


class PartnerOut(BaseModel):
    id: int
    name: str


class ContractOut(BaseModel):
    id: int
    title: str
    number: str
    partner_id: int
    partner_name: str
    interval: str
    # Kosten eines vollen Jahres; None bei einmaliger Zahlung
    yearly_net_cents: int | None
    yearly_gross_cents: int | None
    starts_on: date
    ends_on: date | None
    term_end: date | None
    notice_deadline: date | None
    notice_months: int | None
    renewal_months: int | None
    cancelled_to: date | None


class ItemOut(BaseModel):
    id: int
    number: str
    name: str
    net_cents: int
    amount_cents: int
    active: bool


class BudgetOut(BaseModel):
    link: str | None
    contract: ContractOut | None
    item: ItemOut | None


class ComponentOut(BaseModel):
    id: int
    name: str
    keywords: list[str]
    quota_ids: list[int]
    active: bool
    tickets: int


class QuotaOut(BaseModel):
    id: int
    name: str
    model: str
    acquisition: str
    quantity: int | None
    price_cents: int | None
    # Preis je Lizenz und Jahr, wie er für die Kosten gilt (eigener Preis oder aus dem Vertrag)
    effective_price_cents: int | None
    price_from_contract: bool
    valid_until: date | None
    note: str
    assigned: int
    # Wer die Nutzerliste führt: hand oder gruppe
    leader: str
    # Hängt nicht an Personen: „In Benutzung“ als Zahl statt Liste; None: nicht eingetragen
    by_number: bool
    used: int | None
    used_note: str
    used_at: datetime | None


class SoftwareContactOut(ContactPersonOut):
    """Ein Ansprechpartner der Software: eine Zuständigkeit mit Rolle aus der Liste. Bei einer
    Stelle sind Name und Objekt-ID die der Person, die sie gerade besetzt."""

    role_id: int
    position_id: int | None = None
    position_label: str = ""
    # Link in den Stellenplan nur mit Leserecht im IT-Bestand
    position_link: str | None = None
    vacant: bool = False
    needs_position: bool = False


def distinct_contacts(
    contacts: Iterable[SoftwareContactOut], limit: int
) -> list[SoftwareContactOut]:
    """Wer mehrere Rollen hat, steht in kurzen Listen nur einmal und verdrängt niemanden."""
    found: dict[tuple[str, object], SoftwareContactOut] = {}
    for contact in contacts:
        key = contact.position_id or contact.oid or f"id-{contact.id}"
        found.setdefault((contact.kind, key), contact)
    return list(found.values())[:limit]


class SoftwareSummary(BaseModel):
    id: int
    name: str
    description: str
    kind: str
    status: str
    is_package: bool
    partner_name: str
    components: int
    quotas: int
    # Erste Lizenzzahl zum Anzeigen: Summe über alle Kontingente mit fester Menge
    assigned: int
    quantity: int | None
    model: str | None
    acquisition: str | None
    budget_link: str | None
    budget_title: str
    contract_ends_on: date | None
    notice_deadline: date | None
    groups: int
    group_purposes: list[str]
    mismatches: int
    responsible: list[SoftwareContactOut]
    retired_on: date | None
    created_at: datetime


class CountsOut(BaseModel):
    tickets: int
    open_tickets: int
    doku: int
    projects: int
    evidence: int
    groups: int


class SoftwareContactAddIn(BaseModel):
    kind: Literal["stelle", "intern", "extern"]
    role_id: int = Field(ge=1, le=2_000_000_000)
    # Stelle
    position_id: int | None = Field(default=None, ge=1, le=2_000_000_000, strict=True)
    # Intern
    oid: str | None = Field(default=None, pattern=OID_PATTERN)
    name: str = Field(default="", max_length=160)
    # Extern: vorhandene Ansprechpartner oder ein neuer
    budget_contact_ids: list[Annotated[int, Field(ge=1, le=2_000_000_000)]] = Field(
        default_factory=list, max_length=30
    )
    new_contact: NewContactIn | None = None

    @field_validator("name")
    @classmethod
    def plain(cls, value: str) -> str:
        return plain_line(value)

    @model_validator(mode="after")
    def complete(self) -> SoftwareContactAddIn:
        if self.kind == "intern" and (not self.oid or not self.name):
            raise ValueError("Bitte wähle eine Person aus Entra.")
        if self.kind == "stelle" and self.position_id is None:
            raise ValueError("Bitte wähle eine Stelle.")
        if self.kind == "extern" and not self.budget_contact_ids and self.new_contact is None:
            raise ValueError("Bitte wähle mindestens einen Ansprechpartner.")
        return self


class SoftwareOut(BaseModel):
    id: int
    name: str
    description: str
    kind: str
    version: str
    status: str
    is_package: bool
    partner: PartnerOut | None
    keywords: list[str]
    vault_url: str
    customer_number: str
    note: str
    entra_app_id: str
    budget: BudgetOut
    components: list[ComponentOut]
    quotas: list[QuotaOut]
    contacts: list[SoftwareContactOut]
    counts: CountsOut
    retired_on: date | None
    retired_by_oid: str
    retired_by_name: str
    replaced_by: PartnerOut | None
    users_cleared_at: datetime | None
    users_cleared_count: int | None
    can_manage: bool
    created_at: datetime
    updated_at: datetime


# --- Hilfen -------------------------------------------------------------------------------


def contract_out(db: Session, contract: BudgetContract, today: date) -> ContractOut:
    partner = db.get(BudgetPartner, contract.partner_id)
    months = INTERVAL_MONTHS.get(contract.interval)
    once = contract.interval == INTERVAL_ONCE or months is None
    return ContractOut(
        id=contract.id,
        title=contract.title,
        number=contract.number,
        partner_id=contract.partner_id,
        partner_name=partner.name if partner else "",
        interval=contract.interval,
        yearly_net_cents=None if once else contract.net_cents * (12 // (months or 12)),
        yearly_gross_cents=None if once else contract.amount_cents * (12 // (months or 12)),
        starts_on=contract.starts_on,
        ends_on=contract.ends_on,
        term_end=term_end(contract, today),
        notice_deadline=notice_deadline(contract, today),
        notice_months=contract.notice_months,
        renewal_months=contract.renewal_months,
        cancelled_to=contract.cancelled_to,
    )


def item_number(item: BudgetItem) -> str:
    return f"BP-{item.number_year}-{item.number_seq}"


def item_out(item: BudgetItem) -> ItemOut:
    return ItemOut(
        id=item.id,
        number=item_number(item),
        name=item.name,
        net_cents=item.net_cents,
        amount_cents=item.amount_cents,
        active=item.active,
    )


def budget_out(db: Session, row: Software, today: date) -> BudgetOut:
    contract = db.get(BudgetContract, row.contract_id) if row.contract_id else None
    item = db.get(BudgetItem, row.budget_item_id) if row.budget_item_id else None
    return BudgetOut(
        link=row.budget_link,
        contract=contract_out(db, contract, today) if contract else None,
        item=item_out(item) if item else None,
    )


def quotas_of(db: Session, software_id: int) -> list[SoftwareQuota]:
    return list(
        db.scalars(
            select(SoftwareQuota)
            .where(SoftwareQuota.software_id == software_id)
            .order_by(SoftwareQuota.position, SoftwareQuota.id)
        ).all()
    )


def contract_price(db: Session, row: Software, quotas: list[SoftwareQuota]) -> int | None:
    """Preis je Lizenz und Jahr aus dem Vertrag: nur bei einer einzelnen Software mit Menge."""
    if row.is_package or len(quotas) != 1 or not row.contract_id:
        return None
    quota = quotas[0]
    if not quota.quantity:
        return None
    contract = db.get(BudgetContract, row.contract_id)
    if contract is None:
        return None
    months = INTERVAL_MONTHS.get(contract.interval)
    if months is None:
        return None
    yearly = contract.net_cents * (12 // months)
    return round(yearly / quota.quantity)


def quota_outs(db: Session, row: Software, quotas: list[SoftwareQuota]) -> list[QuotaOut]:
    counts = assigned_counts(db, quotas)
    numbers = by_number(db, quotas)
    from_contract = contract_price(db, row, quotas)
    result = []
    for quota in quotas:
        effective = quota.price_cents
        derived = False
        if effective is None and from_contract is not None:
            effective, derived = from_contract, True
        result.append(
            QuotaOut(
                id=quota.id,
                name=quota.name,
                model=quota.model,
                acquisition=quota.acquisition,
                quantity=quota.quantity,
                price_cents=quota.price_cents,
                effective_price_cents=effective,
                price_from_contract=derived,
                valid_until=quota.valid_until,
                note=quota.note,
                assigned=counts.get(quota.id, 0),
                leader=quota.leader,
                by_number=quota.id in numbers,
                used=quota.used,
                used_note=quota.used_note,
                used_at=quota.used_at,
            )
        )
    return result


def contacts_out(
    db: Session, software_ids: list[int], user: CurrentUser | None = None
) -> dict[int, list[SoftwareContactOut]]:
    """Ansprechpartner je Software: ihre Zuständigkeiten, im Aufbau wie im Projekt."""
    if not software_ids:
        return {}
    subjects = dict(
        db.execute(
            select(Subject.id, Subject.software_id).where(Subject.software_id.in_(software_ids))
        ).all()
    )
    links = user is not None and can_open_positions(user)
    result: dict[int, list[SoftwareContactOut]] = {}
    for subject_id, people in people_for(db, subjects).items():
        software_id = subjects[subject_id]
        for person in people:
            contact = person.contact
            if software_id is None:
                continue
            result.setdefault(software_id, []).append(
                SoftwareContactOut(
                    id=person.row.id,
                    kind=person.row.kind,
                    name=person.name,
                    role=person.role.name,
                    role_id=person.role.id,
                    oid=person.oid,
                    position_id=person.stelle.id if person.stelle else None,
                    position_label=person.position_label,
                    position_link=f"{POSITIONS_PATH}/{person.stelle.id}"
                    if person.stelle and links
                    else None,
                    vacant=person.vacant,
                    needs_position=person.row.kind == "intern" and person.row.needs_position,
                    budget_contact_id=contact.id if contact else None,
                    partner_id=contact.partner_id if contact else None,
                    partner_name=person.partner_name,
                    function=contact.function if contact else "",
                    topics=list(contact.topics) if contact else [],
                    email=contact.email if contact else "",
                    phone=contact.phone if contact else "",
                    mobile=contact.mobile if contact else "",
                    url=contact.url if contact else "",
                    is_primary=contact.is_primary if contact else False,
                    active=contact.active if contact else True,
                    contact="",
                )
            )
    return result


def _ticket_counts(db: Session, software_id: int) -> tuple[int, int]:
    from werkbank.modules.tickets.models import OPEN_STATUSES, Ticket

    total = db.scalar(
        select(func.count())
        .select_from(SoftwareTicketLink)
        .where(SoftwareTicketLink.software_id == software_id)
    )
    open_count = db.scalar(
        select(func.count())
        .select_from(SoftwareTicketLink)
        .join(Ticket, Ticket.id == SoftwareTicketLink.ticket_id)
        .where(SoftwareTicketLink.software_id == software_id, Ticket.status.in_(OPEN_STATUSES))
    )
    return total or 0, open_count or 0


def _count(db: Session, model: type[Any], column: Any, software_id: int) -> int:
    return db.scalar(select(func.count()).select_from(model).where(column == software_id)) or 0


def doku_count(db: Session, software_id: int) -> int:
    """Doku-Seiten, die auf die Software verweisen (ohne Rechteprüfung, nur die Zahl)."""
    from werkbank.modules.doku.refs import referencing_pages

    return len(referencing_pages(db, "software", str(software_id)))


def detail_out(db: Session, row: Software, user: CurrentUser) -> SoftwareOut:
    from werkbank.core.roles import Role

    today = now_utc().date()
    quotas = quotas_of(db, row.id)
    components = db.scalars(
        select(SoftwareComponent)
        .where(SoftwareComponent.software_id == row.id, SoftwareComponent.removed_at.is_(None))
        .order_by(SoftwareComponent.position, func.lower(SoftwareComponent.name))
    ).all()
    component_tickets = dict(
        db.execute(
            select(SoftwareTicketLink.component_id, func.count())
            .where(
                SoftwareTicketLink.software_id == row.id,
                SoftwareTicketLink.component_id.is_not(None),
            )
            .group_by(SoftwareTicketLink.component_id)
        ).all()
    )
    partner = db.get(BudgetPartner, row.partner_id) if row.partner_id else None
    replaced = db.get(Software, row.replaced_by_id) if row.replaced_by_id else None
    tickets, open_tickets = _ticket_counts(db, row.id)
    return SoftwareOut(
        id=row.id,
        name=row.name,
        description=row.description,
        kind=row.kind,
        version=row.version,
        status=row.status,
        is_package=row.is_package,
        partner=PartnerOut(id=partner.id, name=partner.name) if partner else None,
        keywords=list(row.keywords),
        vault_url=row.vault_url,
        customer_number=row.customer_number,
        note=row.note,
        entra_app_id=row.entra_app_id,
        budget=budget_out(db, row, today),
        components=[
            ComponentOut(
                id=c.id,
                name=c.name,
                keywords=list(c.keywords),
                quota_ids=list(c.quota_ids),
                active=c.active,
                tickets=component_tickets.get(c.id, 0),
            )
            for c in components
        ],
        quotas=quota_outs(db, row, quotas),
        contacts=contacts_out(db, [row.id], user).get(row.id, []),
        counts=CountsOut(
            tickets=tickets,
            open_tickets=open_tickets,
            doku=doku_count(db, row.id),
            projects=_count(db, SoftwareProjectLink, SoftwareProjectLink.software_id, row.id),
            evidence=_count(db, SoftwareEvidence, SoftwareEvidence.software_id, row.id),
            groups=_count(db, SoftwareGroup, SoftwareGroup.software_id, row.id),
        ),
        retired_on=row.retired_on,
        retired_by_oid=row.retired_by_oid,
        retired_by_name=row.retired_by_name,
        replaced_by=PartnerOut(id=replaced.id, name=replaced.name) if replaced else None,
        users_cleared_at=row.users_cleared_at,
        users_cleared_count=row.users_cleared_count,
        can_manage=Role.SOFTWARE_MANAGER in user.roles,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _check_partner(db: Session, partner_id: int | None) -> None:
    if partner_id is not None and db.get(BudgetPartner, partner_id) is None:
        raise not_found()


def _unique_name(db: Session, name: str, own_id: int | None = None) -> None:
    query = select(Software.id).where(func.lower(Software.name) == name.lower())
    if own_id is not None:
        query = query.where(Software.id != own_id)
    if db.scalar(query) is not None:
        raise conflict("Eine Software mit diesem Namen gibt es schon.")


# --- Liste und Detail ---------------------------------------------------------------------


@router.get("")
def list_software(user: Reader, db: DbDep) -> list[SoftwareSummary]:
    """Alle Software mit Lizenzstand, Budget, Gruppen und offenen Abweichungen."""
    today = now_utc().date()
    rows = db.scalars(select(Software).order_by(func.lower(Software.name), Software.id)).all()
    ids = [row.id for row in rows]
    quotas: dict[int, list[SoftwareQuota]] = {}
    for quota in db.scalars(
        select(SoftwareQuota)
        .where(SoftwareQuota.software_id.in_(ids))
        .order_by(SoftwareQuota.position, SoftwareQuota.id)
    ).all():
        quotas.setdefault(quota.software_id, []).append(quota)
    counts = assigned_counts(db, [q for qs in quotas.values() for q in qs])
    components = dict(
        db.execute(
            select(SoftwareComponent.software_id, func.count())
            .where(SoftwareComponent.software_id.in_(ids), SoftwareComponent.removed_at.is_(None))
            .group_by(SoftwareComponent.software_id)
        ).all()
    )
    groups: dict[int, list[str]] = {}
    for software_id, purpose in db.execute(
        select(SoftwareGroup.software_id, SoftwareGroup.purpose).where(
            SoftwareGroup.software_id.in_(ids)
        )
    ).all():
        groups.setdefault(software_id, []).append(purpose)
    partners = {
        p.id: p.name
        for p in db.scalars(
            select(BudgetPartner).where(
                BudgetPartner.id.in_({r.partner_id for r in rows if r.partner_id})
            )
        ).all()
    }
    contracts = {
        c.id: c
        for c in db.scalars(
            select(BudgetContract).where(
                BudgetContract.id.in_({r.contract_id for r in rows if r.contract_id})
            )
        ).all()
    }
    items = {
        i.id: i
        for i in db.scalars(
            select(BudgetItem).where(
                BudgetItem.id.in_({r.budget_item_id for r in rows if r.budget_item_id})
            )
        ).all()
    }
    open_mismatches = open_counts(db, ids)
    contacts = contacts_out(db, ids, user)
    result = []
    for row in rows:
        own = quotas.get(row.id, [])
        counted = [q for q in own if q.quantity is not None]
        contract = contracts.get(row.contract_id) if row.contract_id else None
        item = items.get(row.budget_item_id) if row.budget_item_id else None
        title = contract.title if contract else (item.name if item else "")
        result.append(
            SoftwareSummary(
                id=row.id,
                name=row.name,
                description=row.description,
                kind=row.kind,
                status=row.status,
                is_package=row.is_package,
                partner_name=partners.get(row.partner_id, "") if row.partner_id else "",
                components=components.get(row.id, 0),
                quotas=len(own),
                assigned=sum(counts.get(q.id, 0) for q in own),
                quantity=sum(q.quantity or 0 for q in counted) if counted else None,
                model=own[0].model if len(own) == 1 else None,
                acquisition=own[0].acquisition if len(own) == 1 else None,
                budget_link=row.budget_link,
                budget_title=title,
                contract_ends_on=term_end(contract, today) if contract else None,
                notice_deadline=notice_deadline(contract, today) if contract else None,
                groups=len(groups.get(row.id, [])),
                group_purposes=sorted(set(groups.get(row.id, []))),
                mismatches=open_mismatches.get(row.id, 0),
                responsible=distinct_contacts(
                    (c for c in contacts.get(row.id, []) if c.kind != "extern"), 3
                ),
                retired_on=row.retired_on,
                created_at=row.created_at,
            )
        )
    return result


@router.get("/{software_id}")
def get_software(software_id: SoftwareId, user: Reader, db: DbDep) -> SoftwareOut:
    return detail_out(db, load_software(db, software_id), user)


@router.post("", status_code=status.HTTP_201_CREATED)
def create_software(request: Request, body: CreateIn, user: Manager, db: DbDep) -> SoftwareOut:
    _unique_name(db, body.name)
    _check_partner(db, body.partner_id)
    row = Software(
        name=body.name,
        description=body.description,
        kind=body.kind,
        version=body.version,
        status=body.status,
        is_package=body.is_package,
        partner_id=body.partner_id,
        keywords=body.keywords,
        vault_url=body.vault_url,
        customer_number=body.customer_number,
        note=body.note,
        entra_app_id=body.entra_app_id,
        created_by=user.user_id,
    )
    db.add(row)
    db.flush()
    # Jede Software ist ein Gegenstand der Zuständigkeiten
    db.add(Subject(kind="software", software_id=row.id))
    if not body.is_package:
        # Eine einzelne Software hat genau ein Kontingent
        db.add(SoftwareQuota(software_id=row.id, name=DEFAULT_QUOTA))
    _audit(db, request, user, "angelegt", row.id, {"name": row.name, "paket": row.is_package})
    db.commit()
    db.refresh(row)
    return detail_out(db, row, user)


@router.put("/{software_id}")
def update_software(
    request: Request, software_id: SoftwareId, body: SoftwareIn, user: Manager, db: DbDep
) -> SoftwareOut:
    row = load_software(db, software_id)
    _unique_name(db, body.name, row.id)
    _check_partner(db, body.partner_id)
    # Den Status außer Betrieb ändert nur „Wieder in Betrieb nehmen“
    status_value = row.status if row.status == STATUS_RETIRED else body.status
    changed = [
        field
        for field, value in (
            ("name", body.name),
            ("status", status_value),
            ("partner_id", body.partner_id),
            ("keywords", body.keywords),
            ("entra_app_id", body.entra_app_id),
        )
        if getattr(row, field) != value
    ]
    row.name = body.name
    row.description = body.description
    row.kind = body.kind
    row.version = body.version
    row.status = status_value
    row.partner_id = body.partner_id
    row.keywords = body.keywords
    row.vault_url = body.vault_url
    row.customer_number = body.customer_number
    row.note = body.note
    row.entra_app_id = body.entra_app_id
    _audit(db, request, user, "geaendert", row.id, {"felder": changed})
    db.commit()
    db.refresh(row)
    return detail_out(db, row, user)


# --- IT-Budget ----------------------------------------------------------------------------


class BudgetChoicesOut(BaseModel):
    contracts: list[ContractOut]
    items: list[ItemOut]


@router.get("/choices/budget")
def budget_choices(
    user: Manager, db: DbDep, q: Annotated[str, Query(max_length=60)] = ""
) -> BudgetChoicesOut:
    """Verträge und Budgetposten zur Auswahl (Suche über Titel, Nummer und Partner)."""
    today = now_utc().date()
    needle = q.strip().casefold()
    partners = {p.id: p.name for p in db.scalars(select(BudgetPartner)).all()}
    contracts = []
    for contract in db.scalars(
        select(BudgetContract).order_by(func.lower(BudgetContract.title), BudgetContract.id)
    ).all():
        text = f"{contract.title} {contract.number} {partners.get(contract.partner_id, '')}"
        if needle and needle not in text.casefold():
            continue
        contracts.append(contract_out(db, contract, today))
        if len(contracts) == 30:
            break
    items = []
    for item in db.scalars(
        select(BudgetItem)
        .where(BudgetItem.active.is_(True))
        .order_by(func.lower(BudgetItem.name), BudgetItem.id)
    ).all():
        text = f"{item.name} {item_number(item)}"
        if needle and needle not in text.casefold():
            continue
        items.append(item_out(item))
        if len(items) == 30:
            break
    return BudgetChoicesOut(contracts=contracts, items=items)


@router.put("/{software_id}/budget")
def set_budget(
    request: Request, software_id: SoftwareId, body: BudgetIn, user: Manager, db: DbDep
) -> SoftwareOut:
    row = load_software(db, software_id)
    contract_id = body.contract_id if body.link == "vertrag" else None
    item_id = body.budget_item_id if body.link == "posten" else None
    if contract_id is not None and db.get(BudgetContract, contract_id) is None:
        raise not_found()
    if item_id is not None and db.get(BudgetItem, item_id) is None:
        raise not_found()
    row.budget_link = body.link
    row.contract_id = contract_id
    row.budget_item_id = item_id
    _audit(
        db,
        request,
        user,
        "budget_verknuepft",
        row.id,
        {"art": body.link, "vertrag": contract_id, "posten": item_id},
    )
    db.commit()
    db.refresh(row)
    return detail_out(db, row, user)


# --- Bestandteile -------------------------------------------------------------------------


def _check_quota_ids(db: Session, row: Software, quota_ids: list[int]) -> list[int]:
    own = {q.id for q in quotas_of(db, row.id)}
    unique = list(dict.fromkeys(quota_ids))
    if any(quota_id not in own for quota_id in unique):
        raise not_found()
    return unique


def _component(db: Session, software_id: int, component_id: int) -> SoftwareComponent:
    component = db.get(SoftwareComponent, component_id)
    if (
        component is None
        or component.software_id != software_id
        or component.removed_at is not None
    ):
        raise not_found()
    return component


def _component_name_free(db: Session, software_id: int, name: str, own_id: int | None) -> None:
    query = select(SoftwareComponent.id).where(
        SoftwareComponent.software_id == software_id,
        func.lower(SoftwareComponent.name) == name.lower(),
    )
    if own_id is not None:
        query = query.where(SoftwareComponent.id != own_id)
    if db.scalar(query) is not None:
        raise conflict("Einen Bestandteil mit diesem Namen gibt es schon.")


@router.post("/{software_id}/components", status_code=status.HTTP_201_CREATED)
def add_component(
    request: Request, software_id: SoftwareId, body: ComponentIn, user: Manager, db: DbDep
) -> SoftwareOut:
    row = load_software(db, software_id)
    if not row.is_package:
        raise unprocessable("Bestandteile gibt es nur bei Paketen.")
    count = _count(db, SoftwareComponent, SoftwareComponent.software_id, row.id)
    if count >= COMPONENTS_MAX:
        raise unprocessable(f"Ein Paket hat höchstens {COMPONENTS_MAX} Bestandteile.")
    _component_name_free(db, row.id, body.name, None)
    db.add(
        SoftwareComponent(
            software_id=row.id,
            name=body.name,
            keywords=body.keywords,
            quota_ids=_check_quota_ids(db, row, body.quota_ids),
            active=body.active,
            position=count,
        )
    )
    _audit(db, request, user, "bestandteil_angelegt", row.id, {"name": body.name})
    db.commit()
    return detail_out(db, row, user)


@router.put("/{software_id}/components/{component_id}")
def update_component(
    request: Request,
    software_id: SoftwareId,
    component_id: ItemId,
    body: ComponentIn,
    user: Manager,
    db: DbDep,
) -> SoftwareOut:
    row = load_software(db, software_id)
    component = _component(db, row.id, component_id)
    _component_name_free(db, row.id, body.name, component.id)
    component.name = body.name
    component.keywords = body.keywords
    component.quota_ids = _check_quota_ids(db, row, body.quota_ids)
    component.active = body.active
    _audit(db, request, user, "bestandteil_geaendert", row.id, {"name": body.name})
    db.commit()
    return detail_out(db, row, user)


@router.delete("/{software_id}/components/{component_id}")
def remove_component(
    request: Request, software_id: SoftwareId, component_id: ItemId, user: Manager, db: DbDep
) -> SoftwareOut:
    """Entfernt einen Bestandteil; seine Tickets und Doku-Verweise hängen danach am Paket."""
    row = load_software(db, software_id)
    component = _component(db, row.id, component_id)
    name = component.name
    db.execute(
        update(SoftwareTicketLink)
        .where(SoftwareTicketLink.component_id == component.id)
        .values(component_id=None)
    )
    from werkbank.modules.doku.refs import referencing_pages

    if referencing_pages(db, "bestandteil", str(component.id)):
        # Die Doku verweist noch darauf: Der Eintrag bleibt verborgen stehen, seine Verweise
        # zeigen auf das Paket
        component.removed_at = now_utc()
        component.active = False
        component.quota_ids = []
        component.name = f"{name[:90]} (entfernt {component.id})"
    else:
        db.delete(component)
    _audit(db, request, user, "bestandteil_entfernt", row.id, {"name": name})
    db.commit()
    return detail_out(db, row, user)


# --- Kontingente --------------------------------------------------------------------------


def _quota(db: Session, software_id: int, quota_id: int) -> SoftwareQuota:
    """Kontingent zum Ändern oder Entfernen, gesperrt."""
    quota = db.get(SoftwareQuota, quota_id, with_for_update=True, populate_existing=True)
    if quota is None or quota.software_id != software_id:
        raise not_found()
    return quota


def _quota_name_free(db: Session, software_id: int, name: str, own_id: int | None) -> None:
    query = select(SoftwareQuota.id).where(
        SoftwareQuota.software_id == software_id,
        func.lower(SoftwareQuota.name) == name.lower(),
    )
    if own_id is not None:
        query = query.where(SoftwareQuota.id != own_id)
    if db.scalar(query) is not None:
        raise conflict("Ein Kontingent mit diesem Namen gibt es schon.")


def _apply_quota(quota: SoftwareQuota, body: QuotaIn) -> None:
    quota.name = body.name
    quota.model = body.model
    quota.acquisition = body.acquisition
    quota.quantity = body.quantity
    quota.price_cents = body.price_cents
    quota.valid_until = body.valid_until
    quota.note = body.note


@router.post("/{software_id}/quotas", status_code=status.HTTP_201_CREATED)
def add_quota(
    request: Request, software_id: SoftwareId, body: QuotaIn, user: Manager, db: DbDep
) -> SoftwareOut:
    row = load_software(db, software_id)
    existing = quotas_of(db, row.id)
    if not row.is_package and existing:
        raise unprocessable("Eine einzelne Software hat genau ein Kontingent.")
    if len(existing) >= QUOTAS_MAX:
        raise unprocessable(f"Ein Paket hat höchstens {QUOTAS_MAX} Kontingente.")
    _quota_name_free(db, row.id, body.name, None)
    quota = SoftwareQuota(software_id=row.id, position=len(existing))
    _apply_quota(quota, body)
    db.add(quota)
    _audit(db, request, user, "kontingent_angelegt", row.id, {"name": body.name})
    db.commit()
    return detail_out(db, row, user)


@router.put("/{software_id}/quotas/{quota_id}")
def update_quota(
    request: Request,
    software_id: SoftwareId,
    quota_id: ItemId,
    body: QuotaIn,
    user: Manager,
    db: DbDep,
) -> SoftwareOut:
    row = load_software(db, software_id)
    quota = _quota(db, row.id, quota_id)
    _quota_name_free(db, row.id, body.name, quota.id)
    details: dict[str, Any] = {"name": body.name}
    if quota.model != body.model:
        details["modell"] = f"{quota.model} → {body.model}"
    _apply_quota(quota, body)
    if quota.model == MODEL_PERSON:
        # Ab jetzt zählt die Liste; eine alte Zahl darf später nicht wieder gelten
        forget_used(db, quota, now_utc(), actor_of(db, user))
    _audit(db, request, user, "kontingent_geaendert", row.id, details)
    db.commit()
    return detail_out(db, row, user)


@router.delete("/{software_id}/quotas/{quota_id}")
def remove_quota(
    request: Request, software_id: SoftwareId, quota_id: ItemId, user: Manager, db: DbDep
) -> SoftwareOut:
    """Entfernt ein Kontingent eines Pakets samt Nutzerliste; Gruppen bleiben ohne Kontingent."""
    row = load_software(db, software_id)
    if not row.is_package:
        raise unprocessable("Das Kontingent einer einzelnen Software lässt sich nicht entfernen.")
    lock_groups(db, row.id)
    quota = _quota(db, row.id, quota_id)
    users = _count(db, SoftwareUser, SoftwareUser.quota_id, quota.id)
    name = quota.name
    for component in db.scalars(
        select(SoftwareComponent).where(SoftwareComponent.software_id == row.id)
    ).all():
        if quota.id in component.quota_ids:
            component.quota_ids = [q for q in component.quota_ids if q != quota.id]
    db.delete(quota)
    _audit(db, request, user, "kontingent_entfernt", row.id, {"name": name, "nutzer": users})
    db.commit()
    return detail_out(db, row, user)


# --- Ansprechpartner ----------------------------------------------------------------------


@router.get("/choices/partners")
def partner_choices(user: Reader, db: DbDep) -> list[PartnerChoice]:
    """Partner aus dem IT-Budget mit aktiven Ansprechpartnern (Auswahl Hersteller, Kontakte)."""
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


@router.get("/choices/people")
def search_people(
    user: Reader,
    finder: Annotated[PeopleFinder, Depends(get_people_finder)],
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[PersonOut]:
    """Personen aus Entra für interne Ansprechpartner und Nutzerlisten."""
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


def _new_budget_contact(
    db: Session, request: Request, user: CurrentUser, body: NewContactIn
) -> int:
    """Neuer Ansprechpartner (und bei Bedarf Partner) im IT-Budget, angelegt aus der Software."""
    partner: BudgetPartner | None
    if body.partner_id is not None:
        partner = db.get(BudgetPartner, body.partner_id)
        if partner is None:
            raise not_found()
    else:
        if not body.partner_name:
            raise unprocessable("Bitte wähle einen Partner oder gib einen neuen Namen ein.")
        partner = db.scalars(
            select(BudgetPartner).where(func.lower(BudgetPartner.name) == body.partner_name.lower())
        ).first()
        if partner is None:
            partner = BudgetPartner(
                name=body.partner_name,
                is_contract_partner=False,
                is_invoicer=False,
                note="Aus der Software angelegt",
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
                details={"name": partner.name, "aus": "software"},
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
        details={"partner_id": partner.id, "aus": "software"},
    )
    return contact.id


@router.post("/{software_id}/contacts", status_code=status.HTTP_201_CREATED)
def add_contacts(
    request: Request, software_id: SoftwareId, body: SoftwareContactAddIn, user: Manager, db: DbDep
) -> list[SoftwareContactOut]:
    """Trägt Ansprechpartner als Zuständigkeiten der Software ein (Rolle aus der Liste)."""
    row = load_software(db, software_id)
    with _no_race(db):
        return _add_contacts(request, row, body, user, db)


def _add_contacts(
    request: Request, row: Software, body: SoftwareContactAddIn, user: CurrentUser, db: Session
) -> list[SoftwareContactOut]:
    subject = subject_for_software(db, row.id)
    added = 0
    if body.kind == "stelle":
        insert_person(
            db, subject, role_id=body.role_id, kind="stelle", position_id=body.position_id
        )
        added = 1
    elif body.kind == "intern":
        insert_person(
            db, subject, role_id=body.role_id, kind="intern", oid=body.oid, name=body.name
        )
        added = 1
    else:
        ids = list(dict.fromkeys(body.budget_contact_ids))
        found = set(db.scalars(select(BudgetContact.id).where(BudgetContact.id.in_(ids))).all())
        if len(found) != len(ids):
            raise not_found()
        check_role(db, body.role_id, "software", "extern")
        if body.new_contact is not None:
            ids.append(_new_budget_contact(db, request, user, body.new_contact))
        taken = set(
            db.scalars(
                select(Responsibility.budget_contact_id).where(
                    Responsibility.subject_id == subject.id,
                    Responsibility.role_id == body.role_id,
                )
            )
        )
        for contact_id in ids:
            if contact_id in taken:
                continue
            insert_person(
                db, subject, role_id=body.role_id, kind="extern", budget_contact_id=contact_id
            )
            added += 1
    _audit(
        db,
        request,
        user,
        "ansprechpartner_hinzugefuegt",
        row.id,
        {"art": body.kind, "anzahl": added, "rolle": body.role_id},
    )
    db.commit()
    return contacts_out(db, [row.id], user).get(row.id, [])


@router.put("/{software_id}/contacts/{contact_id}")
def update_contact(
    request: Request,
    software_id: SoftwareId,
    contact_id: ItemId,
    body: PersonRoleIn,
    user: Manager,
    db: DbDep,
) -> list[SoftwareContactOut]:
    row = load_software(db, software_id)
    subject = subject_for_software(db, row.id)
    contact = load_person(db, subject, contact_id)
    with _no_race(db):
        change_role(db, subject, contact, body.role_id)
        _audit(
            db,
            request,
            user,
            "ansprechpartner_geaendert",
            row.id,
            {"art": contact.kind, "rolle": body.role_id},
        )
        db.commit()
    return contacts_out(db, [row.id], user).get(row.id, [])


@router.delete("/{software_id}/contacts/{contact_id}")
def remove_contact(
    request: Request, software_id: SoftwareId, contact_id: ItemId, user: Manager, db: DbDep
) -> list[SoftwareContactOut]:
    """Nimmt den Ansprechpartner aus der Software; im IT-Budget bleibt er."""
    row = load_software(db, software_id)
    subject = subject_for_software(db, row.id)
    contact = load_person(db, subject, contact_id)
    kind = contact.kind
    db.delete(contact)
    _audit(db, request, user, "ansprechpartner_entfernt", row.id, {"art": kind})
    db.commit()
    return contacts_out(db, [row.id], user).get(row.id, [])
