"""Was außer Geräten und Arbeitsplätzen an einer Stelle hängt: Zuständigkeiten, Software, Verleih.

Zuständigkeiten hängen an der Stelle selbst. Software und Verleih gehören der Person; die Stelle
zeigt sie nur, damit alles an einem Ort zu sehen ist, und ein Personenwechsel weist auf die
Software-Zugänge hin. Geändert wird hier nichts.
"""

from collections.abc import Collection, Iterable
from datetime import date

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.inventory.exits import EXIT_NONE
from werkbank.modules.inventory.hardware_usage import local_day
from werkbank.modules.inventory.models import (
    InventoryExit,
    InventoryHardware,
    InventoryLoan,
    InventoryLoanItem,
    InventoryPosition,
)
from werkbank.modules.responsibilities.models import (
    Drive,
    Responsibility,
    ResponsibilityRole,
    Subject,
    Team,
)
from werkbank.modules.software.models import STATUS_RETIRED, Software, SoftwareQuota, SoftwareUser

# Wie READ_ROLES in licensing/accounts.py
ACCOUNT_ROLES = (Role.LICENSE_READER, Role.LICENSE_MANAGER, Role.WERKBANK_ADMIN)
SETTING_ROLES = (Role.CONFIG_READER, Role.CONFIG_REVIEWER)
SOFTWARE_ROLES = (Role.SOFTWARE_READER, Role.SOFTWARE_MANAGER)


class DutyOut(BaseModel):
    """Ein Gegenstand, für den die Stelle zuständig ist, mit allen ihren Rollen daran."""

    key: str
    # software, laufwerk, team, konto oder einstellung
    kind: str
    name: str
    link: str
    roles: list[str]


class SoftwareUseOut(BaseModel):
    """Ein Eintrag der Person in einer Nutzerliste."""

    id: int
    name: str
    quota_id: int
    quota_name: str
    # Folgt der Gruppe: Die Liste ändert sich nur über Entra
    follows: bool


class LentOut(BaseModel):
    id: int
    number: str
    # Erster Tag; liegt er in der Zukunft, ist der Verleih nur geplant
    start_on: date
    planned: bool
    due_on: date
    overdue: bool
    # Noch nicht zurückgegebene Geräte
    devices: list[str]


class PositionLinksOut(BaseModel):
    duties: list[DutyOut]
    software: list[SoftwareUseOut]
    # Ohne Leserecht auf Software: nur, dass es Einträge gibt
    software_hidden: bool
    loans: list[LentOut]


class PersonSoftware(BaseModel):
    """Software-Zugänge der Person, die eine Stelle verlässt."""

    person_oid: str
    person_name: str
    software: list[SoftwareUseOut]
    hidden: bool


def duties_of(db: Session, position_id: int) -> list[DutyOut]:
    rows = db.execute(
        select(
            Subject,
            func.coalesce(Software.name, Drive.name, Team.name),
            ResponsibilityRole.name,
        )
        .join(Responsibility, Responsibility.subject_id == Subject.id)
        .join(ResponsibilityRole, ResponsibilityRole.id == Responsibility.role_id)
        .outerjoin(Software, Software.id == Subject.software_id)
        .outerjoin(Drive, Drive.id == Subject.drive_id)
        .outerjoin(Team, Team.id == Subject.team_id)
        .where(Responsibility.inventory_position_id == position_id)
        .order_by(ResponsibilityRole.position, ResponsibilityRole.id)
    ).all()
    found: dict[int, DutyOut] = {}
    for subject, name, role in rows:
        duty = found.setdefault(
            subject.id,
            DutyOut(
                key=f"gegenstand-{subject.id}",
                kind=subject.kind,
                name=name or "",
                link=f"/bestand/zustaendigkeiten?auswahl={subject.id}",
                roles=[],
            ),
        )
        duty.roles.append(role)
    return sorted(found.values(), key=lambda duty: (duty.name.casefold(), duty.key))


def account_link(account_id: int) -> str:
    return f"/m365/lizenzverwaltung/konten?auswahl={account_id}"


def setting_link(setting_id: int) -> str:
    return f"/m365/einstellungen/{setting_id}"


def entry_duties(db: Session, user: CurrentUser, position_id: int) -> list[DutyOut]:
    """Konten ohne Stelle und M365-Einstellungen, jeweils nur mit deren Leserecht."""
    # Spät importiert: hängt selbst an den Stellen
    from werkbank.modules.responsibilities.positions import entries_of

    accounts, settings = entries_of(db, position_id)
    result = []
    if user.has_any_role(*ACCOUNT_ROLES):
        result += [
            DutyOut(
                key=f"konto-{row.id}",
                kind="konto",
                name=row.name or row.upn,
                link=account_link(row.id),
                roles=["zuständig"],
            )
            for row in accounts
        ]
    if user.has_any_role(*SETTING_ROLES):
        result += [
            DutyOut(
                key=f"einstellung-{row.id}",
                kind="einstellung",
                name=row.path,
                link=setting_link(row.id),
                roles=["verantwortlich"],
            )
            for row in settings
        ]
    return result


def _with_software(db: Session, oids: Collection[str]) -> set[str]:
    """Wer überhaupt auf einer Nutzerliste steht, ohne zu lesen, auf welcher."""
    if not oids:
        return set()
    return {
        oid.lower()
        for oid in db.scalars(
            select(SoftwareUser.oid)
            .join(SoftwareQuota, SoftwareQuota.id == SoftwareUser.quota_id)
            .join(Software, Software.id == SoftwareQuota.software_id)
            .where(
                SoftwareUser.oid.in_({*oids, *(oid.lower() for oid in oids)}),
                Software.status != STATUS_RETIRED,
            )
            .distinct()
        )
    }


def _software_of(db: Session, oids: Collection[str]) -> dict[str, list[SoftwareUseOut]]:
    """Nutzerlisten je Person, ohne Software außer Betrieb."""
    found: dict[str, list[SoftwareUseOut]] = {}
    if not oids:
        return found
    for oid, software_id, name, quota_id, quota_name, leader in db.execute(
        select(
            SoftwareUser.oid,
            Software.id,
            Software.name,
            SoftwareQuota.id,
            SoftwareQuota.name,
            SoftwareQuota.leader,
        )
        .join(SoftwareQuota, SoftwareQuota.id == SoftwareUser.quota_id)
        .join(Software, Software.id == SoftwareQuota.software_id)
        .where(
            SoftwareUser.oid.in_({*oids, *(oid.lower() for oid in oids)}),
            Software.status != STATUS_RETIRED,
        )
        .order_by(func.lower(Software.name), SoftwareQuota.position, SoftwareQuota.id)
    ):
        found.setdefault(oid.lower(), []).append(
            SoftwareUseOut(
                id=software_id,
                name=name,
                quota_id=quota_id,
                quota_name=quota_name,
                follows=leader == "gruppe",
            )
        )
    return found


def _loans_of(db: Session, oid: str) -> list[LentOut]:
    today = local_day(now_utc())
    found: dict[int, LentOut] = {}
    for loan, device in db.execute(
        select(InventoryLoan, InventoryHardware)
        .join(InventoryLoanItem, InventoryLoanItem.loan_id == InventoryLoan.id)
        .join(InventoryHardware, InventoryHardware.id == InventoryLoanItem.hardware_id)
        .where(
            func.lower(InventoryLoan.person_oid) == oid.lower(),
            InventoryLoan.returned_on.is_(None),
            InventoryLoanItem.returned_on.is_(None),
        )
        .order_by(InventoryLoan.due_on, InventoryLoan.id, InventoryLoanItem.id)
    ).all():
        lent = found.setdefault(
            loan.id,
            LentOut(
                id=loan.id,
                number=loan.number,
                start_on=loan.issued_on,
                planned=loan.issued_on > today,
                due_on=loan.due_on,
                overdue=loan.due_on < today,
                devices=[],
            ),
        )
        lent.devices.append(device.label)
    return list(found.values())


def position_links(db: Session, user: CurrentUser, position: InventoryPosition) -> PositionLinksOut:
    """Für die Seite der Stelle; wer sie liest, darf Zuständigkeiten und Verleih ohnehin sehen."""
    oid = (position.person_oid or "").lower()
    oids = [oid] if oid else []
    visible = user.has_any_role(*SOFTWARE_ROLES)
    return PositionLinksOut(
        duties=duties_of(db, position.id) + entry_duties(db, user, position.id),
        software=_software_of(db, oids).get(oid, []) if visible else [],
        software_hidden=not visible and bool(_with_software(db, oids)),
        loans=_loans_of(db, oid) if oid else [],
    )


def leaving_software(
    db: Session, user: CurrentUser, positions: Iterable[InventoryPosition]
) -> list[PersonSoftware]:
    """Software-Zugänge der Personen an diesen Stellen, für den Hinweis beim Wechsel.

    Läuft für die Person ein Austritt, klärt der die Zugänge; dann braucht es keinen Hinweis.
    """
    people = {
        row.person_oid.lower(): row.person_name for row in positions if row.person_oid is not None
    }
    visible = user.has_any_role(*SOFTWARE_ROLES)
    software = _software_of(db, people) if visible else {}
    found = set(software) if visible else _with_software(db, people)
    exits = {
        oid.lower()
        for oid in db.scalars(
            select(InventoryExit.person_oid).where(
                func.lower(InventoryExit.person_oid).in_(found),
                InventoryExit.over.is_(False),
                # „Kein Austritt“: Um die Zugänge kümmert sich dort niemand
                InventoryExit.state != EXIT_NONE,
            )
        )
    }
    return [
        PersonSoftware(
            person_oid=oid,
            person_name=name,
            software=software.get(oid, []),
            hidden=not visible,
        )
        for oid, name in people.items()
        if oid in found and oid not in exits
    ]
