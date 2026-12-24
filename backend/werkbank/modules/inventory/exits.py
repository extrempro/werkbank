"""Austritt: ein Vorgang je Person, sobald Entra ihr Konto deaktiviert oder löscht.

Er fasst zusammen, was in den Bereichen an der Person hängt: Stelle, Geräte, Lizenz, Kontingent
und Software. Jeder Bereich erledigt seinen Teil dort, wo er immer arbeitet, oder direkt im
Austritt. Was noch offen ist, steht deshalb nirgends doppelt, sondern wird aus dem Bestand
gelesen (`evaluate`); gespeichert wird nur, wer welchen Teil wann erledigt hat.

Angelegt und geschlossen werden Austritte allein vom Abgleich mit Entra (`entra_sync.py`), denn
nur er fragt das Konto wirklich ab. Personen, die nur in einem Kontingent oder einer Nutzerliste
stehen, meldet `candidates` dorthin.
"""

from collections.abc import Collection
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import (
    InventoryExit,
    InventoryExitPart,
    InventoryLoan,
    InventoryPersonState,
    InventoryPosition,
    InventoryReturn,
)
from werkbank.modules.licensing.models import (
    LicAccount,
    LicGroupMember,
    LicPackage,
    LicQuota,
    LicQuotaMember,
)
from werkbank.modules.software.models import Software, SoftwareQuota, SoftwareUser

EXIT_OPEN = "offen"
EXIT_DONE = "abgeschlossen"
EXIT_NONE = "kein_austritt"
EXIT_BACK = "wieder_aktiv"

POSITION = "stelle"
DEVICES = "geraete"
LICENSE = "lizenz"
QUOTA = "kontingent"
SOFTWARE = "software"
PART_KINDS = (POSITION, DEVICES, LICENSE, QUOTA, SOFTWARE)

DISABLED = "deaktiviert"
DELETED = "geloescht"
# Wie der Verlauf der Nutzerlisten: Danach ist der Austritt vergessen
KEEP_CLOSED = timedelta(days=365)


@dataclass
class Found:
    """Was gerade an einer Person hängt."""

    positions: list[InventoryPosition] = field(default_factory=list)
    # Es gibt eine offene Rückgabe
    returning: bool = False
    packages: list[str] = field(default_factory=list)
    quotas: list[LicQuota] = field(default_factory=list)
    software: list[tuple[Software, SoftwareQuota]] = field(default_factory=list)

    @property
    def placed(self) -> bool:
        return bool(self.positions or self.returning or self.quotas)

    def kinds(self) -> set[str]:
        """Teile, zu denen es etwas gibt."""
        there = {
            POSITION: bool(self.positions),
            DEVICES: self.returning,
            LICENSE: bool(self.packages),
            QUOTA: bool(self.quotas),
            SOFTWARE: bool(self.software),
        }
        return {kind for kind, value in there.items() if value}


def find(db: Session, oids: Collection[str]) -> dict[str, Found]:
    """Je Person, was in den Bereichen gerade an ihr hängt."""
    result = {oid: Found() for oid in oids}
    if not result:
        return result
    for position in db.scalars(
        select(InventoryPosition)
        .where(InventoryPosition.person_oid.in_(result))
        .order_by(InventoryPosition.number, InventoryPosition.id)
        .execution_options(populate_existing=True)
    ):
        result[position.person_oid or ""].positions.append(position)
    for oid in db.scalars(
        select(InventoryReturn.person_oid).where(
            InventoryReturn.person_oid.in_(result), InventoryReturn.state == "offen"
        )
    ):
        result[oid].returning = True
    for oid, name in db.execute(
        select(LicGroupMember.oid, LicPackage.name)
        .join(LicPackage, LicPackage.id == LicGroupMember.package_id)
        .where(LicGroupMember.oid.in_(result))
        .order_by(LicPackage.name)
    ).all():
        result[oid].packages.append(name)
    for oid, quota in db.execute(
        select(LicQuotaMember.person_oid, LicQuota)
        .join(LicQuota, LicQuota.id == LicQuotaMember.quota_id)
        .where(LicQuotaMember.person_oid.in_(result))
        .order_by(LicQuota.name, LicQuota.id)
    ).all():
        result[oid].quotas.append(quota)
    for oid, software, software_quota in db.execute(
        select(SoftwareUser.oid, Software, SoftwareQuota)
        .join(SoftwareQuota, SoftwareQuota.id == SoftwareUser.quota_id)
        .join(Software, Software.id == SoftwareQuota.software_id)
        .where(SoftwareUser.oid.in_(result))
        .order_by(func.lower(Software.name), SoftwareQuota.id)
    ).all():
        result[oid].software.append((software, software_quota))
    return result


def kept_positions(row: InventoryExit) -> set[int]:
    return {item for part in row.parts if part.kind == POSITION for item in part.kept}


def evaluate(row: InventoryExit, found: Found | None) -> dict[str, bool]:
    """Teile des Austritts in fester Reihenfolge: erledigt oder nicht.

    Läuft der Austritt noch, zählt der Bestand; sonst, was beim Schließen festgehalten wurde.
    """
    stored = {part.kind: part.done_at is not None for part in row.parts}
    if found is None or row.over or row.state == EXIT_NONE:
        return {kind: stored[kind] for kind in PART_KINDS if kind in stored}
    there = found.kinds()
    if POSITION in there and {item.id for item in found.positions} <= kept_positions(row):
        there.discard(POSITION)
    return {kind: kind not in there for kind in PART_KINDS if kind in stored or kind in there}


def state_of(row: InventoryExit, parts: dict[str, bool]) -> str:
    """Stand für die Anzeige: Sind alle Teile erledigt, ist er abgeschlossen (und umgekehrt)."""
    if row.over or row.state == EXIT_NONE:
        return row.state
    return EXIT_DONE if all(parts.values()) else EXIT_OPEN


def settle(row: InventoryExit, found: Found, now: datetime, who: str = "") -> None:
    """Hält fest, was erledigt ist. ``who``: wer es war; leer, wenn es der Abgleich erkannt hat."""
    if row.over or row.state == EXIT_NONE:
        return
    parts = evaluate(row, found)
    stored = {part.kind: part for part in row.parts}
    for kind, done in parts.items():
        part = stored.get(kind)
        if part is None:
            part = InventoryExitPart(kind=kind, done_by="", kept=[])
            row.parts.append(part)
        if done and part.done_at is None:
            part.done_at, part.done_by = now, who[:200]
        elif not done and part.done_at is not None:
            part.done_at, part.done_by = None, ""
    state = state_of(row, parts)
    if state != row.state:
        row.state = state
        row.closed_at = now if state == EXIT_DONE else None
        row.closed_by = who[:200] if state == EXIT_DONE else ""


def running(db: Session, oid: str) -> InventoryExit | None:
    """Austritt des laufenden Zeitraums, auch wenn er abgeschlossen ist (höchstens einer)."""
    return db.scalars(
        select(InventoryExit)
        .where(InventoryExit.person_oid == oid, InventoryExit.over.is_(False))
        .execution_options(populate_existing=True)
    ).first()


def open_oids(db: Session) -> set[str]:
    """Personen im Austritt: Einzelne Meldungen zu ihnen entfallen in der Lizenzverwaltung."""
    return set(db.scalars(select(InventoryExit.person_oid).where(InventoryExit.state == EXIT_OPEN)))


def candidates(db: Session) -> dict[str, str]:
    """Personen außerhalb des Stellenplans, die der Abgleich mit abfragen soll (ID → Name).

    Wer in einem Kontingent oder einer Nutzerliste steht und laut den eigenen Abgleichen dort
    deaktiviert oder gelöscht ist, und wer schon einen laufenden Austritt hat, an dem etwas hängt.
    """
    rows = db.scalars(select(InventoryExit).where(InventoryExit.over.is_(False))).all()
    found = find(db, {row.person_oid for row in rows})
    result = {
        row.person_oid: row.person_name
        for row in rows
        if row.state != EXIT_DONE or not all(evaluate(row, found[row.person_oid]).values())
    }
    classified = set(db.scalars(select(LicAccount.oid).where(LicAccount.kind_id.is_not(None))))
    in_quota = (
        select(LicQuotaMember.person_oid, LicQuotaMember.person_name)
        .outerjoin(LicAccount, LicAccount.oid == LicQuotaMember.person_oid)
        .where(
            or_(
                LicQuotaMember.missing_since.is_not(None),
                # Wer kein Mitglied ist (z. B. Gast), steht nicht in lic_accounts: nachsehen,
                # ob das Konto noch aktiv ist
                LicAccount.id.is_(None),
                LicAccount.enabled.is_(False),
            )
        )
    )
    for oid, name in db.execute(in_quota).all():
        result.setdefault(oid, name)
    for oid, name in db.execute(
        select(SoftwareUser.oid, SoftwareUser.name).where(
            SoftwareUser.entra_state.not_in(("aktiv", "gast"))
        )
    ).all():
        # Eingeordnete Konten (z. B. Dienstkonten) gehören keiner Person, die gehen kann
        if oid not in classified:
            result.setdefault(oid, name)
    return result


def account_inactive(
    db: Session, oid: str, name: str, upn: str, reason: str, since: datetime, now: datetime
) -> bool:
    """Aus dem Abgleich: Austritt anlegen oder nachführen; True, wenn einer neu entstand."""
    from werkbank.modules.inventory.entra_sync import left_as_is
    from werkbank.modules.inventory.issues import ensure_exit_return
    from werkbank.modules.inventory.person_change import lock_changes

    lock_changes(db)
    row = running(db, oid)
    if row is not None:
        gone = reason == DELETED and row.reason != DELETED
        row.person_name, row.person_upn, row.reason = name[:200], upn[:200], reason
        if row.state == EXIT_NONE:
            if not gone:
                return False
            # Eine längere Abwesenheit galt für das deaktivierte Konto, nicht für ein gelöschtes
            row.state, row.note, row.closed_at, row.closed_by = EXIT_OPEN, "", None, ""
        if gone:
            # Dasselbe gilt für Stellen, die „vorerst so“ bleiben sollten
            for part in row.parts:
                part.kept = []
        ensure_exit_return(db, oid, name, row.since)
        settle(row, find(db, [oid])[oid], now)
        return False
    ensure_exit_return(db, oid, name, since)
    found = find(db, [oid])[oid]
    kept = left_as_is(db, oid, since) & {item.id for item in found.positions}
    row = InventoryExit(
        person_oid=oid,
        person_name=name[:200],
        person_upn=upn[:200],
        reason=reason,
        since=since,
        state=EXIT_OPEN,
        over=False,
        parts=[InventoryExitPart(kind=POSITION, done_by="", kept=sorted(kept))] if kept else [],
    )
    if not (found.placed or found.software) or all(evaluate(row, found).values()):
        return False
    settle(row, found, now)
    db.add(row)
    db.flush()
    return True


def account_active(db: Session, oid: str, now: datetime) -> None:
    """Aus dem Abgleich: Das Konto ist wieder aktiv, der Austritt schließt sich."""
    from werkbank.modules.inventory.issues import drop_exit_return
    from werkbank.modules.inventory.person_change import lock_changes

    lock_changes(db)
    row = running(db, oid)
    if row is None:
        return
    if row.state != EXIT_DONE:
        row.state, row.closed_at, row.closed_by = EXIT_BACK, now, ""
        drop_exit_return(db, oid)
    row.over = True


def forget_old(db: Session, now: datetime) -> None:
    """Geschlossene Austritte nach 12 Monaten löschen, samt dem Kontostand der Person.

    Hängt noch etwas an der Person (z. B. eine Stelle, die vorerst besetzt bleibt), bleibt er.
    """
    closed = db.scalars(
        select(InventoryExit).where(InventoryExit.closed_at < now - KEEP_CLOSED)
    ).all()
    there = {
        oid for oid, found in find(db, {row.person_oid for row in closed}).items() if found.kinds()
    }
    there.update(
        db.scalars(select(InventoryLoan.person_oid).where(InventoryLoan.returned_on.is_(None)))
    )
    old = [row for row in closed if row.over or row.person_oid not in there]
    for row in old:
        db.delete(row)
    gone = {row.person_oid for row in old} - there
    if gone:
        db.execute(delete(InventoryPersonState).where(InventoryPersonState.oid.in_(gone)))
