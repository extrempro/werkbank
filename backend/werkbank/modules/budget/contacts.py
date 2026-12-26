"""IT-Budget: Ansprechpartner bei Partnern (spec.md, IT-Budget, Partner).

Ein Ansprechpartner ist eine Person oder ein Team (z. B. ein Support-Postfach) mit Funktion,
Zuständigkeiten, Kontaktwegen und Notiz. Höchstens einer je Partner ist Hauptkontakt; er gilt
für alle Verträge, denen kein eigener Ansprechpartner zugeordnet ist.

Personenbezogene Daten: Lesen und Ändern nur für Budget-Bearbeiter und -Verwaltung, nicht für
Leser (z. B. Geschäftsführung). Löschen entfernt den Eintrag endgültig; das Audit hält nur fest,
dass und welche Felder sich geändert haben, nicht die Werte.
"""

import re
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep
from werkbank.modules.budget.api import MODULE, Editor, PartnerId, _single_line, client_ip
from werkbank.modules.budget.models import BudgetContact, BudgetContract, BudgetPartner

router = APIRouter(prefix="/api/budget")

ContactId = Annotated[int, Path(ge=1)]

# Zuständigkeiten, die sich wählen lassen (Schlüssel → Anzeige)
CONTACT_TOPICS: dict[str, str] = {
    "vertrieb": "Vertrieb",
    "support": "Support",
    "rechnungen": "Rechnungen",
    "verlaengerung": "Verlängerung",
    "technik": "Technik",
}
EMAIL = re.compile(r"[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s.]{2,}")
PHONE = re.compile(r"[0-9+()/ .-]{3,40}")
URL = re.compile(r"https://[^\s<>\"']{3,290}")
# Felder, deren Änderung im Audit genannt wird (ohne Werte)
AUDIT_FIELDS = ("name", "function", "topics", "email", "phone", "mobile", "hours", "url", "note")


class ContactOut(BaseModel):
    id: int
    partner_id: int
    name: str
    function: str
    topics: list[str]
    email: str
    phone: str
    mobile: str
    # Wann erreichbar
    hours: str
    url: str
    note: str
    is_primary: bool
    active: bool
    # Verträge, für die dieser Ansprechpartner eingetragen ist
    contract_ids: list[int]


class ContactIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    function: str = Field(default="", max_length=120)
    topics: list[str] = Field(default_factory=list, max_length=len(CONTACT_TOPICS))
    email: str = Field(default="", max_length=254)
    phone: str = Field(default="", max_length=40)
    mobile: str = Field(default="", max_length=40)
    # None: Angabe bleibt (offene Fenster mit älterer Version kennen das Feld nicht)
    hours: str | None = Field(default=None, max_length=80)
    url: str = Field(default="", max_length=300)
    note: str = Field(default="", max_length=500)
    is_primary: bool = False
    active: bool = True
    contract_ids: list[int] = Field(default_factory=list, max_length=200)

    @field_validator("name", "function", "email", "phone", "mobile", "url", "note")
    @classmethod
    def plain(cls, value: str) -> str:
        return _single_line(value)

    @field_validator("hours")
    @classmethod
    def plain_hours(cls, value: str | None) -> str | None:
        return None if value is None else _single_line(value)

    @field_validator("name")
    @classmethod
    def not_empty(cls, value: str) -> str:
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value

    @field_validator("topics")
    @classmethod
    def known_topics(cls, value: list[str]) -> list[str]:
        unknown = [topic for topic in value if topic not in CONTACT_TOPICS]
        if unknown:
            raise ValueError("Unbekannte Zuständigkeit")
        return [topic for topic in CONTACT_TOPICS if topic in value]

    @field_validator("email")
    @classmethod
    def valid_email(cls, value: str) -> str:
        if value and not EMAIL.fullmatch(value):
            raise ValueError("Keine gültige E-Mail-Adresse")
        return value

    @field_validator("phone", "mobile")
    @classmethod
    def valid_phone(cls, value: str) -> str:
        if value and not PHONE.fullmatch(value):
            raise ValueError("Nur Ziffern, Leerzeichen und + ( ) / - .")
        return value

    @field_validator("url")
    @classmethod
    def valid_url(cls, value: str) -> str:
        if value and not URL.fullmatch(value):
            raise ValueError("Nur Adressen, die mit https:// beginnen")
        return value


def _contract_ids(db: Session, contact_ids: list[int]) -> dict[int, list[int]]:
    out: dict[int, list[int]] = {cid: [] for cid in contact_ids}
    if not contact_ids:
        return out
    rows = db.execute(
        select(BudgetContract.contact_id, BudgetContract.id)
        .where(BudgetContract.contact_id.in_(contact_ids))
        .order_by(BudgetContract.id)
    ).all()
    for contact_id, contract_id in rows:
        if contact_id is not None:
            out[contact_id].append(contract_id)
    return out


def contact_out(row: BudgetContact, contract_ids: list[int]) -> ContactOut:
    return ContactOut(
        id=row.id,
        partner_id=row.partner_id,
        name=row.name,
        function=row.function,
        topics=list(row.topics or []),
        email=row.email,
        phone=row.phone,
        mobile=row.mobile,
        hours=row.hours,
        url=row.url,
        note=row.note,
        is_primary=row.is_primary,
        active=row.active,
        contract_ids=contract_ids,
    )


def partner_contacts(db: Session, partner_id: int) -> list[BudgetContact]:
    rows = db.scalars(select(BudgetContact).where(BudgetContact.partner_id == partner_id)).all()
    return sorted(
        rows, key=lambda row: (not row.active, not row.is_primary, row.name.lower(), row.id)
    )


def _partner(db: Session, partner_id: int) -> BudgetPartner:
    row = db.get(BudgetPartner, partner_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    return row


def _contact(db: Session, contact_id: int) -> BudgetContact:
    row = db.get(BudgetContact, contact_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    return row


def _apply(db: Session, row: BudgetContact, body: ContactIn) -> None:
    if body.is_primary and not body.active:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Ein früherer Ansprechpartner kann nicht Hauptkontakt sein.",
        )
    if body.contract_ids:
        allowed = set(
            db.scalars(
                select(BudgetContract.id).where(
                    BudgetContract.id.in_(body.contract_ids),
                    or_(
                        BudgetContract.partner_id == row.partner_id,
                        BudgetContract.invoicer_id == row.partner_id,
                    ),
                )
            ).all()
        )
        if allowed != set(body.contract_ids):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Nur Verträge dieses Partners lassen sich zuordnen.",
            )
    if body.is_primary:
        # Der bisherige Hauptkontakt gibt die Rolle ab
        db.execute(
            update(BudgetContact)
            .where(
                BudgetContact.partner_id == row.partner_id,
                BudgetContact.is_primary.is_(True),
                BudgetContact.id != (row.id or 0),
            )
            .values(is_primary=False)
        )
    row.name = body.name
    row.function = body.function
    row.topics = body.topics
    row.email = body.email
    row.phone = body.phone
    row.mobile = body.mobile
    if body.hours is not None:
        row.hours = body.hours
    row.url = body.url
    row.note = body.note
    row.is_primary = body.is_primary
    row.active = body.active
    db.flush()
    # Vertragszuordnung: genau die gewählten Verträge zeigen auf diesen Ansprechpartner
    db.execute(
        update(BudgetContract)
        .where(BudgetContract.contact_id == row.id, BudgetContract.id.not_in(body.contract_ids))
        .values(contact_id=None)
    )
    if body.contract_ids:
        db.execute(
            update(BudgetContract)
            .where(BudgetContract.id.in_(body.contract_ids))
            .values(contact_id=row.id)
        )


def _snapshot(row: BudgetContact) -> dict[str, object]:
    return {name: getattr(row, name) for name in AUDIT_FIELDS}


@router.get("/partners/{partner_id}/contacts")
def list_contacts(partner_id: PartnerId, user: Editor, db: DbDep) -> list[ContactOut]:
    """Ansprechpartner eines Partners: aktive zuerst, der Hauptkontakt vorn."""
    _partner(db, partner_id)
    rows = partner_contacts(db, partner_id)
    links = _contract_ids(db, [row.id for row in rows])
    return [contact_out(row, links[row.id]) for row in rows]


@router.post("/partners/{partner_id}/contacts", status_code=status.HTTP_201_CREATED)
def create_contact(
    request: Request, partner_id: PartnerId, body: ContactIn, user: Editor, db: DbDep
) -> ContactOut:
    _partner(db, partner_id)
    row = BudgetContact(partner_id=partner_id, name=body.name)
    db.add(row)
    db.flush()
    _apply(db, row, body)
    write_audit(
        db,
        module=MODULE,
        action="budget.ansprechpartner_angelegt",
        user_id=user.user_id,
        object_type="ansprechpartner",
        object_id=str(row.id),
        ip=client_ip(request),
        details={"partner_id": partner_id, "hauptkontakt": body.is_primary},
    )
    db.commit()
    return contact_out(row, _contract_ids(db, [row.id])[row.id])


@router.put("/contacts/{contact_id}")
def update_contact(
    request: Request, contact_id: ContactId, body: ContactIn, user: Editor, db: DbDep
) -> ContactOut:
    row = _contact(db, contact_id)
    before = _snapshot(row)
    _apply(db, row, body)
    after = _snapshot(row)
    write_audit(
        db,
        module=MODULE,
        action="budget.ansprechpartner_geaendert",
        user_id=user.user_id,
        object_type="ansprechpartner",
        object_id=str(row.id),
        ip=client_ip(request),
        details={
            "partner_id": row.partner_id,
            "felder": [name for name in AUDIT_FIELDS if before[name] != after[name]],
            "hauptkontakt": body.is_primary,
            "aktiv": body.active,
        },
    )
    db.commit()
    return contact_out(row, _contract_ids(db, [row.id])[row.id])


@router.delete("/contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_contact(request: Request, contact_id: ContactId, user: Editor, db: DbDep) -> None:
    """Löscht endgültig; Verträge fallen auf den Hauptkontakt zurück. Solange ein IT-Projekt
    den Ansprechpartner nutzt, geht das nicht (dann „früher“ markieren)."""
    row = _contact(db, contact_id)
    from werkbank.modules.projects.models import ProjectContact

    used = len(
        db.scalars(
            select(ProjectContact.project_id).where(ProjectContact.budget_contact_id == row.id)
        ).all()
    )
    if used:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"{row.name} wird in {used} IT-Projekt(en) verwendet. Nimm ihn dort zuerst "
            "heraus oder markiere ihn als früheren Ansprechpartner.",
        )
    from werkbank.modules.software.usage import software_using_contact

    in_software = software_using_contact(db, row.id)
    if in_software:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"{row.name} steht in {in_software} Zuständigkeit(en) (Software oder "
            "Laufwerk). Nimm ihn dort zuerst heraus oder markiere ihn als früheren "
            "Ansprechpartner.",
        )
    partner_id = row.partner_id
    db.execute(
        update(BudgetContract).where(BudgetContract.contact_id == row.id).values(contact_id=None)
    )
    db.delete(row)
    write_audit(
        db,
        module=MODULE,
        action="budget.ansprechpartner_geloescht",
        user_id=user.user_id,
        object_type="ansprechpartner",
        object_id=str(contact_id),
        ip=client_ip(request),
        details={"partner_id": partner_id},
    )
    db.commit()


def move_contacts(db: Session, from_id: int, into_id: int) -> int:
    """Beim Zusammenlegen von Partnern: Ansprechpartner wandern mit, ein Hauptkontakt bleibt."""
    target_has_primary = (
        db.scalars(
            select(BudgetContact.id).where(
                BudgetContact.partner_id == into_id, BudgetContact.is_primary.is_(True)
            )
        ).first()
        is not None
    )
    if target_has_primary:
        db.execute(
            update(BudgetContact)
            .where(BudgetContact.partner_id == from_id)
            .values(is_primary=False)
        )
    result = db.execute(
        update(BudgetContact).where(BudgetContact.partner_id == from_id).values(partner_id=into_id)
    )
    return int(getattr(result, "rowcount", 0) or 0)
