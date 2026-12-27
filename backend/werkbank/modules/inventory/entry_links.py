"""Eintritte mit den anderen Bereichen verknüpfen: Lizenzgruppen, Nutzerlisten, Ausgabe, Konten.

Was die Werkbank aus ihren eigenen Daten sehen kann, hakt sie selbst ab: die Person ist in der
Gruppe des geplanten Pakets, steht auf der Nutzerliste oder hat ihre Geräte bekommen. In Entra
ändert sie nichts. Konten schlägt sie nur vor, bestätigen muss sie ein Mensch.
"""

import hashlib
import logging
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date

from sqlalchemy import func, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.sessions import now_utc
from werkbank.core.validation import visible_line
from werkbank.modules.inventory.entries import (
    ENTRY_OPEN,
    TAKEOVER,
    finish,
    full_name,
    local_day,
    open_tasks,
    reserved,
    same_person,
    settle,
)
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryEntry,
    InventoryIssue,
    InventoryPosition,
)
from werkbank.modules.inventory.person_change import lock_changes
from werkbank.modules.inventory.personnel_list import last_list_at
from werkbank.modules.licensing.models import (
    LicAccount,
    LicGroupMember,
    LicPosition,
    lic_position_packages,
)
from werkbank.modules.software.api import DEFAULT_QUOTA
from werkbank.modules.software.models import Software, SoftwareGroup, SoftwareQuota, SoftwareUser

logger = logging.getLogger(__name__)

HINTS_MAX = 5
# So lange wartet eine Übergabe höchstens auf einen laufenden Personenwechsel
WAIT_SECONDS = 3
ISSUE_ACTIVE = ("vorbereitung", "bereit")
ISSUE_HANDED = "uebergeben"


# --- Software ---------------------------------------------------------------------------------


@dataclass(frozen=True)
class QuotaInfo:
    id: int
    software_id: int
    software: str
    name: str
    # Die Nutzerliste folgt einer Gruppe in Entra: dort aufnehmen, nicht in der Werkbank
    follows_group: bool
    groups: tuple[str, ...]

    @property
    def title(self) -> str:
        """Titel der Aufgabe; der Name des Kontingents nur, wenn er etwas dazu sagt."""
        plain = {DEFAULT_QUOTA.casefold(), self.software.casefold()}
        extra = "" if self.name.casefold() in plain else f" ({self.name})"
        # Die Seite der Software lässt mehr Zeichen zu als eine Vorlage
        return visible_line(f"{self.software}{extra}")[:105].rstrip() + ": Zugang geben"


def quota_infos(db: Session, ids: Iterable[int] | None = None) -> dict[int, QuotaInfo]:
    """Kontingente mit Personenliste (``ids`` None: alle, die eine Vorlage nutzen kann)."""
    query = (
        select(SoftwareQuota, Software.name)
        .join(Software, Software.id == SoftwareQuota.software_id)
        .where(SoftwareQuota.model == "person", Software.users_cleared_at.is_(None))
        .order_by(Software.name, SoftwareQuota.position, SoftwareQuota.id)
    )
    if ids is not None:
        query = query.where(SoftwareQuota.id.in_(set(ids)))
    rows = db.execute(query).all()
    names: dict[int, list[str]] = {}
    for quota_id, name in db.execute(
        select(SoftwareGroup.quota_id, SoftwareGroup.name)
        .where(
            SoftwareGroup.quota_id.in_([quota.id for quota, _ in rows]),
            SoftwareGroup.purpose == "lizenz",
        )
        .order_by(SoftwareGroup.name)
    ):
        if quota_id is not None:
            names.setdefault(quota_id, []).append(name)
    return {
        quota.id: QuotaInfo(
            id=quota.id,
            software_id=quota.software_id,
            software=software,
            name=quota.name,
            follows_group=quota.leader == "gruppe",
            groups=tuple(names.get(quota.id, [])),
        )
        for quota, software in rows
    }


# --- Von selbst abhaken -----------------------------------------------------------------------


def planned_packages(db: Session, position_id: int | None) -> set[int]:
    if position_id is None:
        return set()
    return set(
        db.scalars(
            select(lic_position_packages.c.package_id)
            .join(LicPosition, LicPosition.id == lic_position_packages.c.position_id)
            .where(LicPosition.inventory_position_id == position_id)
        )
    )


def _licensed(db: Session, entry: InventoryEntry) -> bool:
    """In allen Gruppen der geplanten Pakete. Ohne Plan entscheidet ein Mensch."""
    planned = planned_packages(db, entry.position_id)
    member = set(
        db.scalars(select(LicGroupMember.package_id).where(LicGroupMember.oid == entry.person_oid))
    )
    return bool(planned) and planned <= member


def issues_of(db: Session, entry: InventoryEntry) -> list[InventoryIssue]:
    """Ausgaben an diese Person seit dem Anlegen des Eintritts, neueste zuerst."""
    if entry.person_oid is None:
        return []
    return list(
        db.scalars(
            select(InventoryIssue)
            .where(
                InventoryIssue.person_oid == entry.person_oid,
                InventoryIssue.created_at >= entry.created_at,
                InventoryIssue.state.in_((*ISSUE_ACTIVE, ISSUE_HANDED)),
            )
            .order_by(InventoryIssue.id.desc())
        )
    )


def _equipped(db: Session, entry: InventoryEntry) -> bool:
    states = {issue.state for issue in issues_of(db, entry)}
    return states == {ISSUE_HANDED}


def _listed(db: Session, entry: InventoryEntry) -> set[int]:
    return set(
        db.scalars(select(SoftwareUser.quota_id).where(SoftwareUser.oid == entry.person_oid))
    )


def _placed(db: Session, entry: InventoryEntry) -> bool:
    """Nachfolge: Die Person steht schon an der Stelle, z. B. dort von Hand eingetragen."""
    there = select(InventoryPosition.person_oid).where(InventoryPosition.id == entry.position_id)
    return db.scalar(there) == entry.person_oid


def recognise(db: Session, entry: InventoryEntry) -> bool:
    """Hakt ab, was schon da ist. Aufrufer hält die Reihe (``lock_changes``)."""
    if entry.state != ENTRY_OPEN or entry.person_oid is None:
        return False
    pending = open_tasks(entry)
    kinds = {task.kind for task in pending}
    licensed = "lizenz" in kinds and _licensed(db, entry)
    equipped = "geraete" in kinds and _equipped(db, entry)
    listed = _listed(db, entry) if "software" in kinds else set()
    placed = TAKEOVER in kinds and _placed(db, entry)
    done = [
        task
        for task in pending
        # Von Hand wieder geöffnet: Dann entscheidet auch ein Mensch, wann es erledigt ist
        if not task.reopened
        and (
            (task.kind == "lizenz" and licensed)
            or (task.kind == "geraete" and equipped)
            or (task.kind == TAKEOVER and placed)
            or (task.kind == "software" and task.quota_id in listed)
        )
    ]
    for task in done:
        finish(db, entry, task, None)
        write_audit(
            db,
            module="bestand",
            action="bestand.eintritt_aufgabe_erledigt",
            object_type="eintritt",
            object_id=str(entry.id),
            details={"aufgabe": task.id, "automatisch": True},
        )
    if done:
        settle(db, entry)
    return bool(done)


def recognise_all(db: Session, oid: str | None = None) -> int:
    """Nach einem Abgleich, in einer eigenen Transaktion."""
    query = select(InventoryEntry.id).where(
        InventoryEntry.state == ENTRY_OPEN, InventoryEntry.person_oid.is_not(None)
    )
    if oid is not None:
        query = query.where(InventoryEntry.person_oid == oid)
    if db.scalar(query.limit(1)) is None:
        return 0
    lock_changes(db)
    changed = 0
    for entry_id in db.scalars(query.order_by(InventoryEntry.id)).all():
        try:
            with db.begin_nested():
                entry = db.get(InventoryEntry, entry_id, populate_existing=True)
                changed += entry is not None and recognise(db, entry)
        except SQLAlchemyError:
            # Ein Eintritt, bei dem es klemmt, hält die anderen nicht auf
            logger.exception("Eintritt %s ließ sich nicht abgleichen", entry_id)
    db.commit()
    return changed


def recognise_after(db: Session, oid: str | None = None) -> None:
    """Im Anschluss an etwas, das schon gespeichert ist: Ein Fehler hier darf es nicht verdecken.

    Wartet nur kurz auf die Reihe. Was dabei liegen bleibt, holt der nächste Abgleich nach.
    """
    try:
        db.execute(select(func.set_config("lock_timeout", f"{WAIT_SECONDS}s", True)))
        recognise_all(db, oid)
    except SQLAlchemyError:
        db.rollback()
        logger.exception("Eintritte ließen sich nicht abgleichen")


def listed_titles(db: Session, entry: InventoryEntry) -> list[str]:
    """Software-Aufgaben, auf deren Nutzerliste die Person gerade steht."""
    listed = _listed(db, entry)
    return [task.title for task in entry.tasks if task.quota_id in listed]


def forget_old_marks(db: Session) -> None:
    """„Kein Eintritt nötig“ vergessen, sobald an der Stelle kein Name ohne Konto mehr steht."""
    db.execute(
        update(InventoryPosition)
        .where(InventoryPosition.entry_declined != "", InventoryPosition.person_text == "")
        .values(entry_declined="")
        .execution_options(synchronize_session=False)
    )


# --- Konto vorschlagen ------------------------------------------------------------------------


def account_hints(db: Session, entry: InventoryEntry) -> list[LicAccount]:
    """Aktive Konten mit diesem Namen, die noch auf keiner Stelle stehen (Stand des Abgleichs)."""
    if entry.person_oid is not None or entry.state != ENTRY_OPEN:
        return []
    taken = select(InventoryPosition.person_oid).where(InventoryPosition.person_oid.is_not(None))
    rows = db.scalars(
        select(LicAccount)
        .where(LicAccount.enabled.is_(True), LicAccount.oid.not_in(taken))
        .order_by(LicAccount.name, LicAccount.upn)
    )
    found = [row for row in rows if same_person(row.name, full_name(entry))]
    return found[:HINTS_MAX]


# --- Vor dem ersten Tag -----------------------------------------------------------------------


def before_first_day(db: Session, oid: str) -> date | None:
    """Der erste Tag, wenn er für diese Person noch bevorsteht: Ihr Postfach liest noch niemand."""
    return db.scalar(
        select(InventoryEntry.first_day)
        .where(
            InventoryEntry.person_oid == oid,
            InventoryEntry.state != "abgesagt",
            InventoryEntry.first_day > local_day(now_utc()),
        )
        .order_by(InventoryEntry.first_day)
        .limit(1)
    )


# --- Neu in der Personalliste -----------------------------------------------------------------


def name_mark(name: str) -> str:
    """Prüfsumme des Namens, damit „kein Eintritt nötig“ keinen weiteren Namen speichert."""
    return hashlib.sha256(name.strip(" ").lower().encode()).hexdigest()


@dataclass(frozen=True)
class Reported:
    position: InventoryPosition
    department: str


def reported(db: Session) -> list[Reported]:
    """Namen ohne Konto aus dem letzten Abgleich der Personalliste, für die es nichts gibt."""
    last = last_list_at(db)
    if last is None:
        return []
    rows = db.execute(
        select(InventoryPosition, InventoryDepartment.name)
        .outerjoin(InventoryDepartment, InventoryDepartment.id == InventoryPosition.department_id)
        .where(
            InventoryPosition.listed_at >= last,
            InventoryPosition.person_oid.is_(None),
            InventoryPosition.person_text != "",
        )
        .order_by(InventoryPosition.person_text, InventoryPosition.id)
    )
    taken = reserved(db)
    return [
        Reported(row, department or "")
        for row, department in rows
        if row.id not in taken and row.entry_declined != name_mark(row.person_text)
    ]
