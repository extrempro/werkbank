"""Konten ohne Stelle: Konten des Tenants ohne Stelle im Stellenplan und ohne Kontingent.

Der stündliche Abgleich liest alle Mitglieder des Tenants (keine Gäste) in `lic_accounts`. Wer
weder auf einer Stelle noch in einem Kontingent steht, landet in der Liste „Konten ohne Stelle“
und wird dort eingeordnet (Art, Grund, zuständig, erneut prüfen am, gewolltes Paket). Die Arten
sind einstellbar; ihre Namensmuster liefern Vorschläge. Auch ihre Lizenz klärt man nur hier: Der
Abgleich meldet zu diesen Konten nichts, und ein gewolltes Paket zählt als geplant.

Glocke: ein neues Konto ohne Stelle (nicht aus dem Ausgangsstand) und eine fällige erneute
Prüfung, je einmal. Aufgabe: offene und fällige Konten.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from fnmatch import fnmatchcase

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.notifications import Event
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.tasks import TaskItem, counted
from werkbank.modules.inventory.exits import open_oids
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.inventory.successions import by_account
from werkbank.modules.licensing.entra import LicenseDirectory, Member
from werkbank.modules.licensing.models import (
    LicAccount,
    LicAccountEvent,
    LicAccountKind,
    LicGroupMember,
    LicPackage,
    LicQuotaMember,
)

# So lange bleibt ein in Entra gelöschtes Konto in einem Kontingent stehen (wie bei Software)
DELETED_KEEP = timedelta(days=30)
ACCOUNTS_LINK = "/m365/lizenzverwaltung/konten"
MODULE_LABEL = "Lizenzverwaltung"
NOTIFY_KIND = "lizenzen.konto_ohne_stelle"
# Wer einordnet: Lizenz-Verwalter und IT-Admins
EDIT_ROLES: tuple[str, ...] = (Role.LICENSE_MANAGER, Role.WERKBANK_ADMIN)
READ_ROLES: tuple[str, ...] = (Role.LICENSE_READER, *EDIT_ROLES)


def refresh_accounts(db: Session, directory: LicenseDirectory) -> int:
    """Liest alle Mitglieder des Tenants neu. Konten, die es nicht mehr gibt, fallen weg.

    Beim ersten Lesen (Tabelle leer) gilt alles als Ausgangsstand. Wirft DirectoryError.
    """
    # Zwei Läufe (Knopf und stündlicher Abgleich) nacheinander: Sonst legen beide dasselbe Konto
    # an, oder der ältere Stand überholt den neueren. Sperrt nur weitere Läufe, keine Zeilen
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext("lizenzen-konten"))))
    members = directory.users()
    if not members:
        # Eine leere Antwort ist eher ein Fehler als ein leerer Tenant: nichts wegwerfen
        return 0
    accounts = {member.oid.lower(): member for member in members}
    # Gäste fehlen unter den Mitgliedern, sind aber nicht gelöscht: einzeln nachfragen. Vor der
    # ersten Änderung, damit während der Anfrage keine Zeile gesperrt ist
    gone_people = {
        oid.lower() for oid in db.scalars(select(LicQuotaMember.person_oid).distinct())
    } - accounts.keys()
    if gone_people:
        found = {member.oid.lower(): member for member in directory.lookup(gone_people)}
        accounts |= found
        gone_people -= found.keys()
    now = now_utc()
    first_run = db.scalar(select(LicAccount.id).limit(1)) is None
    known = {row.oid: row for row in db.scalars(select(LicAccount))}
    seen: set[str] = set()
    for member in members:
        oid = member.oid.lower()
        if oid in seen:
            continue
        seen.add(oid)
        row = known.get(oid)
        if row is None:
            row = LicAccount(oid=oid, first_seen=now, baseline=first_run)
            db.add(row)
        row.name = member.name[:200]
        row.upn = member.upn[:200]
        row.mail = member.mail[:200]
        if row.enabled and not member.enabled and row.license_package_id is not None:
            _recheck_disabled(db, row, now)
        row.enabled = member.enabled
        row.last_seen = now
    gone = [oid for oid in known if oid not in seen]
    if gone:
        db.execute(delete(LicAccount).where(LicAccount.oid.in_(gone)))
    refresh_quota_members(db, accounts, gone_people, now)
    db.flush()
    return len(seen)


def _recheck_disabled(db: Session, row: LicAccount, now: datetime) -> None:
    """Konto mit gewollter Lizenz wurde deaktiviert: heute erneut prüfen, sonst bliebe sie belegt.

    Einmal beim Wechsel; wer das Konto danach neu einordnet, hat entschieden.
    """
    today = now.date()
    if row.recheck_on is None or row.recheck_on > today:
        row.recheck_on = today
    db.add(
        LicAccountEvent(
            account_id=row.id,
            user_name="Abgleich mit Entra",
            text="In Entra deaktiviert, die gewollte Lizenz bitte erneut prüfen",
        )
    )


def refresh_quota_members(
    db: Session, accounts: dict[str, Member], deleted: set[str], now: datetime
) -> int:
    """Name und Anmeldename in den Kontingenten nachziehen; gelöschte Konten nach 30 Tagen raus.

    Gäste bleiben stehen (`is_guest`). Liefert die Zahl der entfernten Einträge.
    """
    removed: dict[int, int] = {}
    # Nur Einträge, die gerade niemand ändert oder entfernt; die übrigen folgen beim nächsten Mal
    entries = db.scalars(
        select(LicQuotaMember).order_by(LicQuotaMember.id).with_for_update(skip_locked=True)
    ).all()
    for entry in entries:
        account = accounts.get(entry.person_oid.lower())
        if account is None:
            if entry.person_oid.lower() not in deleted:
                # Während des Lesens zugeordnet: beim nächsten Mal
                continue
            if entry.missing_since is None:
                entry.missing_since = now
            if now - entry.missing_since >= DELETED_KEEP:
                db.delete(entry)
                removed[entry.quota_id] = removed.get(entry.quota_id, 0) + 1
            continue
        entry.missing_since = None
        entry.is_guest = account.guest
        if account.name:
            entry.person_name = account.name[:200]
        if account.upn:
            entry.person_upn = account.upn[:200]
    for quota_id, count in removed.items():
        write_audit(
            db,
            module="lizenzen",
            action="lizenzen.kontingent_konten_geloescht",
            object_type="kontingent",
            object_id=str(quota_id),
            details={"personen": count},
        )
    return sum(removed.values())


def placed_oids(db: Session) -> set[str]:
    """Objekt-IDs auf einer Stelle, als deren Nachfolge oder in einem Kontingent (klein)."""
    on_position = db.scalars(
        select(func.lower(InventoryPosition.person_oid)).where(
            InventoryPosition.person_oid.is_not(None)
        )
    )
    in_quota = db.scalars(select(func.lower(LicQuotaMember.person_oid)))
    return {oid for oid in [*on_position, *in_quota, *by_account(db)] if oid}


def away_oids(db: Session) -> set[str]:
    """Konten mit Stelle, Kontingent oder offenem Austritt; sie stehen nicht in der Liste."""
    return placed_oids(db) | open_oids(db)


def without_position(db: Session) -> list[LicAccount]:
    """Konten ohne Stelle und ohne Kontingent, nach Name; ohne Personen im Austritt."""
    placed = away_oids(db)
    rows = db.scalars(select(LicAccount).order_by(func.lower(LicAccount.name), LicAccount.oid))
    return [row for row in rows if row.oid not in placed]


def kinds(db: Session) -> list[LicAccountKind]:
    return list(db.scalars(select(LicAccountKind).order_by(LicAccountKind.sort, LicAccountKind.id)))


def _clean_pattern(pattern: str) -> str:
    return pattern.strip().lower()


def suggest(row: LicAccount, all_kinds: Iterable[LicAccountKind]) -> LicAccountKind | None:
    """Erste Art (in der eingestellten Reihenfolge), deren Muster zum Konto passt."""
    local = row.upn.split("@", 1)[0].lower()
    name = row.name.lower()
    for kind in all_kinds:
        for pattern in kind.patterns or []:
            clean = _clean_pattern(pattern)
            if clean and (fnmatchcase(local, clean) or fnmatchcase(name, clean)):
                return kind
    return None


@dataclass(frozen=True)
class GroupState:
    """Stand der Lizenzgruppen laut letztem Abgleich."""

    # Konto → Paketnummern
    by_oid: dict[str, set[int]]
    # Pakete, deren Gruppe gelesen werden konnte
    synced: set[int]
    # Zusatzpakete
    extras: set[int]


def group_state(db: Session) -> GroupState:
    by_oid: dict[str, set[int]] = {}
    for oid, package_id in db.execute(select(LicGroupMember.oid, LicGroupMember.package_id)).all():
        by_oid.setdefault(oid.lower(), set()).add(package_id)
    packs = list(db.scalars(select(LicPackage)))
    return GroupState(
        by_oid=by_oid,
        synced={row.id for row in packs if row.fetched_at is not None and row.members is not None},
        extras={row.id for row in packs if row.kind == "zusatz"},
    )


def license_issue(row: LicAccount, state: GroupState) -> str:
    """Was an der Lizenz eines eingeordneten Kontos nicht passt; leer, wenn alles stimmt.

    ungewollt: in einer Lizenzgruppe, die nicht gewollt ist. fehlt: nicht in der gewollten.
    paket_offen: Lizenz gewollt, aber noch kein Paket gewählt. Ein Zusatzpaket neben dem gewollten
    Paket ist in Ordnung, denn wählbar ist nur eines. Ungelesene Gruppen ergeben kein „fehlt“.
    """
    if row.kind_id is None:
        return ""
    wanted = row.license_package_id
    if row.license_wanted and wanted is None:
        return "paket_offen"
    groups = state.by_oid.get(row.oid, set())
    if wanted is None:
        return "ungewollt" if groups else ""
    if wanted not in groups:
        if groups:
            return "ungewollt"
        return "fehlt" if wanted in state.synced else ""
    return "ungewollt" if groups - {wanted} - state.extras else ""


def status_of(row: LicAccount, today: date, state: GroupState | None) -> str:
    """offen (nicht eingeordnet), faellig (erneut prüfen erreicht), lizenz (Lizenz passt nicht)
    oder eingeordnet. Ohne Stand der Gruppen bleibt die Lizenz außen vor."""
    if row.kind_id is None:
        return "offen"
    if row.recheck_on is not None and row.recheck_on <= today:
        return "faellig"
    return "lizenz" if state is not None and license_issue(row, state) else "eingeordnet"


def today_local() -> date:
    return now_utc().date()


def account_oids(db: Session) -> set[str]:
    """Alle Konten aus dem letzten Abgleich; andere Mitglieder der Gruppen sind z. B. Gäste."""
    return set(db.scalars(select(LicAccount.oid)))


def planned_accounts(db: Session) -> dict[int, int]:
    """Paket → wie viele eingeordnete Konten ohne Stelle es haben sollen."""
    placed = placed_oids(db)
    result: dict[int, int] = {}
    for oid, package_id in db.execute(
        select(LicAccount.oid, LicAccount.license_package_id).where(
            LicAccount.kind_id.is_not(None), LicAccount.license_package_id.is_not(None)
        )
    ).all():
        if oid not in placed and package_id is not None:
            result[package_id] = result.get(package_id, 0) + 1
    return result


def account_states(db: Session) -> dict[int, str]:
    """Konto → Stand, für alle Konten ohne Stelle."""
    today, state = today_local(), group_state(db)
    return {row.id: status_of(row, today, state) for row in without_position(db)}


def accounts_todo(db: Session) -> int:
    """Konten ohne Stelle, die eine Entscheidung brauchen."""
    return sum(1 for state in account_states(db).values() if state != "eingeordnet")


def account_notifications(db: Session, settings: Settings, now: datetime) -> Iterable[Event]:
    """Neues Konto ohne Stelle (nicht Ausgangsstand, noch offen) und fällige erneute Prüfung."""
    if db.scalar(select(LicAccount.id).limit(1)) is None:
        return
    today = now.date()
    for row in without_position(db):
        state = status_of(row, today, None)
        if state == "offen" and not row.baseline:
            yield Event(
                kind=NOTIFY_KIND,
                key=f"neu:{row.oid}",
                title=f"Lizenzen: Neues Konto ohne Stelle: {row.name or row.upn}",
                link=f"{ACCOUNTS_LINK}?auswahl={row.id}",
            )
        elif state == "faellig" and row.recheck_on is not None:
            yield Event(
                kind=NOTIFY_KIND,
                key=f"pruefen:{row.oid}:{row.recheck_on.isoformat()}",
                title=f"Lizenzen: Konto ohne Stelle erneut prüfen: {row.name or row.upn}",
                link=f"{ACCOUNTS_LINK}?auswahl={row.id}",
            )


def account_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Offene und fällige Konten ohne Stelle für alle, die einordnen dürfen."""
    if not user.has_any_role(*EDIT_ROLES):
        return []
    todo = accounts_todo(db)
    if not todo:
        return []
    return [
        TaskItem(
            module="Microsoft 365",
            area=MODULE_LABEL,
            title=counted(todo, "Konto ohne Stelle klären", "Konten ohne Stelle klären"),
            subtitle="Konten in Entra ohne Stelle und ohne Kontingent",
            link=ACCOUNTS_LINK,
            count=todo,
        )
    ]
