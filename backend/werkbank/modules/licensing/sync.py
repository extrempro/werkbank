"""Abgleich der Pakete mit Entra: Gruppe, Lizenz, Dienste und Mitglieder.

Läuft stündlich im Worker und auf Knopfdruck („Aus Entra neu lesen“). Nur lesend. Liest
auch alle Konten des Tenants für „Konten ohne Stelle“.
"""

from datetime import timedelta
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.sessions import now_utc
from werkbank.modules.licensing.accounts import refresh_accounts
from werkbank.modules.licensing.deviations import record_seen
from werkbank.modules.licensing.entra import (
    DirectoryError,
    GroupRead,
    LicenseDirectory,
    SkuPlans,
    graph_directory,
    read_group,
    services_of,
)
from werkbank.modules.licensing.models import LicGroupMember, LicPackage

SYNC_JOB = "lizenzen.abgleich"
SYNC_INTERVAL = timedelta(hours=1)


def packages(db: Session) -> list[LicPackage]:
    return list(db.scalars(select(LicPackage).order_by(LicPackage.sort, LicPackage.name)))


def refresh_package(
    db: Session, row: LicPackage, directory: LicenseDirectory, plans: dict[str, SkuPlans]
) -> None:
    """Liest Name, Lizenz, Dienste und Mitglieder der Gruppe neu."""
    _store(db, row, read_group(directory, row.group_oid), plans)


def _store(db: Session, row: LicPackage, fetched: GroupRead, plans: dict[str, SkuPlans]) -> None:
    info = fetched.info
    if info is None:
        if fetched.error:
            row.fetch_error = fetched.error
            return
        row.fetch_error = "Die Gruppe gibt es in Entra nicht mehr."
        row.fetched_at = fetched.at
        row.members = None
        if row.id is not None:
            db.execute(delete(LicGroupMember).where(LicGroupMember.package_id == row.id))
        return
    row.group_name = info.name or row.group_name
    if info.licenses:
        sku_id, disabled = next(iter(info.licenses.items()))
        row.sku_id = sku_id
        row.services = services_of(plans.get(sku_id), disabled)
        row.fetch_error = (
            "Die Gruppe weist mehrere Lizenzen zu; gezählt wird nur die erste."
            if len(info.licenses) > 1
            else ""
        )
    else:
        row.sku_id = ""
        row.services = []
        row.fetch_error = "Die Gruppe weist keine Lizenz zu."
    row.fetched_at = fetched.at
    if fetched.members is None:
        # Mitglieder vom letzten Mal bleiben stehen; der Abgleich nennt den Stand
        row.fetch_error = fetched.error
        return
    row.members = len(fetched.members)
    db.flush()
    db.execute(delete(LicGroupMember).where(LicGroupMember.package_id == row.id))
    seen: set[str] = set()
    for member in fetched.members:
        oid = member.oid.lower()
        if oid in seen:
            continue
        seen.add(oid)
        db.add(
            LicGroupMember(
                package_id=row.id,
                oid=oid,
                name=member.name[:200],
                upn=member.upn[:200],
                given_name=member.given_name[:100],
                surname=member.surname[:100],
                enabled=member.enabled,
            )
        )


def refresh_packages(db: Session, directory: LicenseDirectory) -> int:
    # Zwei Läufe (Knopf und stündlicher Abgleich) nacheinander; sperrt keine Zeilen
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext("lizenzen-pakete"))))
    groups = {row.id: row.group_oid for row in packages(db)}
    if not groups:
        return 0
    # Erst alles aus Entra lesen, dann sperren und ändern
    readable, plans = True, dict[str, SkuPlans]()
    try:
        plans = directory.sku_plans()
        found = {row_id: read_group(directory, oid) for row_id, oid in groups.items()}
    except DirectoryError as exc:
        readable, error = False, str(exc)[:300]
        found = {row_id: GroupRead(now_utc(), error=error) for row_id, oid in groups.items()}
    rows = db.scalars(
        select(LicPackage)
        .where(LicPackage.id.in_(groups))
        .order_by(LicPackage.id)
        .with_for_update(key_share=True)
        .execution_options(populate_existing=True)
    ).all()
    # Inzwischen gelöschte Pakete fehlen hier
    for row in rows:
        _store(db, row, found[row.id], plans)
    return len(rows) if readable else 0


def sync_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    """Stündlicher Abgleich der Konten und Pakete; ohne Verbindung zu Entra nichts zu tun."""
    try:
        directory = graph_directory(settings)
    except DirectoryError:
        return
    try:
        refresh_accounts(db, directory)
        db.commit()
    except DirectoryError:
        db.rollback()
    if not db.scalar(select(LicPackage.id).limit(1)):
        return
    refresh_packages(db, directory)
    # Abweichungen fortschreiben (seit wann sie bestehen), damit die Glocke nur Neues meldet
    record_seen(db, now_utc())
    db.commit()
    # Spät importiert: Die Eintritte hängen selbst an der Lizenzverwaltung
    from werkbank.modules.inventory.entry_links import recognise_after

    recognise_after(db)
