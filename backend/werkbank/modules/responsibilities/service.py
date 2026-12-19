"""Gemeinsame Bausteine der Zuständigkeiten: Rechte, Gegenstände, Personen, Hinweise.

Auch der Bereich Software nutzt sie: Die Ansprechpartner einer Software sind ihre
Zuständigkeiten.
"""

from collections.abc import Iterable
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.budget.models import BudgetContact, BudgetPartner
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.responsibilities.models import (
    Responsibility,
    ResponsibilityRole,
    Subject,
)

MODULE = "zustaendigkeiten"
# Sehen: wer IT-Bestand oder Software lesen darf
READ_ROLES: tuple[str, ...] = (
    Role.INVENTORY_READER,
    Role.INVENTORY_EDITOR,
    Role.SOFTWARE_READER,
    Role.SOFTWARE_MANAGER,
)
# Pflegen: je Art, wer dort bearbeiten bzw. verwalten darf
EDIT_ROLES: dict[str, tuple[str, ...]] = {
    "software": (Role.SOFTWARE_MANAGER,),
    "laufwerk": (Role.INVENTORY_EDITOR,),
    "team": (Role.INVENTORY_EDITOR,),
}
ROLE_EDIT_ROLES: tuple[str, ...] = (Role.INVENTORY_EDITOR, Role.SOFTWARE_MANAGER)
KIND_LABELS: dict[str, str] = {"software": "Software", "laufwerk": "Laufwerk", "team": "Team"}
# Höchstzahl Personen je Gegenstand
PEOPLE_MAX = 40
# Den Link in den Stellenplan sieht nur, wer den IT-Bestand lesen darf
POSITION_ROLES: tuple[str, ...] = (Role.INVENTORY_READER, Role.INVENTORY_EDITOR)
POSITIONS_PATH = "/bestand/stellen"


def can_open_positions(user: CurrentUser) -> bool:
    return user.has_any_role(*POSITION_ROLES)


def can_read(user: CurrentUser) -> bool:
    return user.has_any_role(*READ_ROLES)


def can_edit_kind(user: CurrentUser, kind: str) -> bool:
    return user.has_any_role(*EDIT_ROLES.get(kind, ()))


def can_edit_roles(user: CurrentUser) -> bool:
    return user.has_any_role(*ROLE_EDIT_ROLES)


def role_fits(role: ResponsibilityRole, kind: str) -> bool:
    if kind == "software":
        return role.for_software
    if kind == "team":
        return role.for_team
    return role.for_drive


def role_required(role: ResponsibilityRole, kind: str) -> bool:
    if kind == "software":
        return role.required_software
    if kind == "team":
        return role.required_team
    return role.required_drive


def subject_for_software(db: Session, software_id: int) -> Subject:
    """Der Gegenstand einer Software; fehlt er (ältere Daten), wird er angelegt."""
    row = db.scalar(select(Subject).where(Subject.software_id == software_id))
    if row is None:
        row = Subject(kind="software", software_id=software_id)
        db.add(row)
        db.flush()
    return row


@dataclass
class Person:
    """Eine Zuständigkeit mit Rolle; bei Externen der Ansprechpartner aus dem IT-Budget, bei
    Stellen die Stelle (die Person ist, wer die Stelle gerade besetzt)."""

    row: Responsibility
    role: ResponsibilityRole
    contact: BudgetContact | None
    partner_name: str
    stelle: InventoryPosition | None = None

    @property
    def oid(self) -> str | None:
        if self.stelle is not None:
            return self.stelle.person_oid.lower() if self.stelle.person_oid else None
        return self.row.oid

    @property
    def name(self) -> str:
        if self.stelle is not None:
            return self.stelle.person_name or self.stelle.person_text
        return self.contact.name if self.contact else self.row.name

    @property
    def vacant(self) -> bool:
        """Stelle ohne Person (weder Konto noch Name)."""
        return self.stelle is not None and not self.name

    @property
    def position_label(self) -> str:
        return f"{self.stelle.number} {self.stelle.name}" if self.stelle is not None else ""


def people_for(db: Session, subject_ids: Iterable[int]) -> dict[int, list[Person]]:
    """Zuständige je Gegenstand, sortiert nach Rolle (Reihenfolge der Rollen) und Eintrag."""
    ids = set(subject_ids)
    if not ids:
        return {}
    rows = db.execute(
        select(Responsibility, ResponsibilityRole)
        .join(ResponsibilityRole, ResponsibilityRole.id == Responsibility.role_id)
        .where(Responsibility.subject_id.in_(ids))
        .order_by(
            ResponsibilityRole.position,
            ResponsibilityRole.id,
            Responsibility.position,
            Responsibility.id,
        )
    ).all()
    contact_ids = {row.budget_contact_id for row, _ in rows if row.budget_contact_id}
    contacts = (
        {
            c.id: c
            for c in db.scalars(select(BudgetContact).where(BudgetContact.id.in_(contact_ids)))
        }
        if contact_ids
        else {}
    )
    position_ids = {row.inventory_position_id for row, _ in rows if row.inventory_position_id}
    positions = (
        {
            p.id: p
            for p in db.scalars(
                select(InventoryPosition).where(InventoryPosition.id.in_(position_ids))
            )
        }
        if position_ids
        else {}
    )
    partner_ids = {c.partner_id for c in contacts.values()}
    partners = (
        dict(
            db.execute(
                select(BudgetPartner.id, BudgetPartner.name).where(
                    BudgetPartner.id.in_(partner_ids)
                )
            ).all()
        )
        if partner_ids
        else {}
    )
    result: dict[int, list[Person]] = {}
    for row, role in rows:
        contact = contacts.get(row.budget_contact_id) if row.budget_contact_id else None
        result.setdefault(row.subject_id, []).append(
            Person(
                row=row,
                role=role,
                contact=contact,
                partner_name=partners.get(contact.partner_id, "") if contact else "",
                stelle=positions.get(row.inventory_position_id)
                if row.inventory_position_id
                else None,
            )
        )
    return result


def all_roles(db: Session) -> list[ResponsibilityRole]:
    return list(
        db.scalars(
            select(ResponsibilityRole).order_by(
                ResponsibilityRole.position, func.lower(ResponsibilityRole.name)
            )
        )
    )


def hints(kind: str, people: list[Person], roles: list[ResponsibilityRole]) -> list[str]:
    """Hinweise zu einem Gegenstand: fehlende Pflichtrollen (eine unbesetzte Stelle zählt nicht),
    unbesetzte Stellen und Personen, denen beim Umzug keine Stelle zuzuordnen war."""
    present = {person.role.id for person in people if not person.vacant}
    result = [
        f"fehlt: {role.name}"
        for role in roles
        if role_required(role, kind) and role.id not in present
    ]
    seen: set[str] = set()
    for person in people:
        text = ""
        if person.vacant:
            text = f"Stelle unbesetzt: {person.position_label}"
        elif person.row.kind == "intern" and person.row.needs_position:
            text = f"Stelle zuordnen: {person.name}"
        if text and text not in seen:
            seen.add(text)
            result.append(text)
    return result


def position_usage(db: Session, position_ids: Iterable[int]) -> dict[int, int]:
    """Wie oft Stellen in Zuständigkeiten eingetragen sind (für Lösch-Sperren).

    Sperrt die Stellen bis zum Ende der Transaktion: Ein gleichzeitiges Eintragen wartet und
    scheitert dann sauber (409), statt dass das Löschen an der Datenbank scheitert."""
    ids = set(position_ids)
    if not ids:
        return {}
    db.execute(
        select(InventoryPosition.id)
        .where(InventoryPosition.id.in_(ids))
        .order_by(InventoryPosition.id)
        .with_for_update()
    )
    return {
        position_id: int(count)
        for position_id, count in db.execute(
            select(Responsibility.inventory_position_id, func.count())
            .where(Responsibility.inventory_position_id.in_(ids))
            .group_by(Responsibility.inventory_position_id)
        ).all()
        if position_id is not None
    }


def move_position(db: Session, from_id: int, to_id: int) -> None:
    """Beim Zusammenführen zweier Stellen: Zuständigkeiten wandern mit, Doppelte fallen weg."""
    taken: set[tuple[int, int]] = {
        (subject_id, role_id)
        for subject_id, role_id in db.execute(
            select(Responsibility.subject_id, Responsibility.role_id).where(
                Responsibility.inventory_position_id == to_id
            )
        ).all()
    }
    for row in db.scalars(
        select(Responsibility).where(Responsibility.inventory_position_id == from_id)
    ):
        if (row.subject_id, row.role_id) in taken:
            db.delete(row)
        else:
            row.inventory_position_id = to_id
            taken.add((row.subject_id, row.role_id))


def next_position(db: Session, subject_id: int) -> int:
    current = db.scalar(
        select(func.max(Responsibility.position)).where(Responsibility.subject_id == subject_id)
    )
    return (current if current is not None else -1) + 1


def count_people(db: Session, subject_id: int) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(Responsibility)
            .where(Responsibility.subject_id == subject_id)
        )
        or 0
    )


def usage_by_role(db: Session) -> dict[int, int]:
    return dict(
        db.execute(
            select(Responsibility.role_id, func.count()).group_by(Responsibility.role_id)
        ).all()
    )
