"""Abgleich der Pakete mit Entra: Gruppe, Lizenz, Dienste und Mitglieder.

Läuft stündlich im Worker und auf Knopfdruck („Aus Entra neu lesen“). Nur lesend. Liest
auch alle Konten des Tenants für „Konten ohne Stelle“.
"""

from datetime import timedelta
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.sessions import now_utc
from werkbank.modules.licensing.accounts import refresh_accounts
from werkbank.modules.licensing.deviations import record_seen
from werkbank.modules.licensing.entra import (
    DirectoryError,
    LicenseDirectory,
    SkuPlans,
    graph_directory,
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
    now = now_utc()
    try:
        info = directory.group(row.group_oid)
    except DirectoryError as exc:
        row.fetch_error = str(exc)[:300]
        return
    if info is None:
        row.fetch_error = "Die Gruppe gibt es in Entra nicht mehr."
        row.fetched_at = now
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
    try:
        members = directory.members(row.group_oid)
    except DirectoryError as exc:
        # Mitglieder vom letzten Mal bleiben stehen; der Abgleich nennt den Stand
        row.fetch_error = f"Mitglieder nicht lesbar: {exc}"[:300]
        row.fetched_at = now
        return
    row.members = len(members)
    db.flush()
    # Liest gleichzeitig jemand anders dieselbe Gruppe, erst dessen Mitglieder abwarten
    db.execute(select(LicPackage.id).where(LicPackage.id == row.id).with_for_update(key_share=True))
    db.execute(delete(LicGroupMember).where(LicGroupMember.package_id == row.id))
    seen: set[str] = set()
    for member in members:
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
    row.fetched_at = now


def refresh_packages(db: Session, directory: LicenseDirectory) -> int:
    rows = packages(db)
    if not rows:
        return 0
    try:
        plans = directory.sku_plans()
    except DirectoryError as exc:
        for row in rows:
            row.fetch_error = str(exc)[:300]
        return 0
    for row in rows:
        refresh_package(db, row, directory, plans)
    return len(rows)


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
