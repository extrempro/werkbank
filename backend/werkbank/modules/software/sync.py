"""Abgleich der Software mit Entra: Mitglieder der Gruppen und Stand der Konten in den Listen.

Läuft stündlich im Worker und auf Knopfdruck („Jetzt abgleichen“). Nur lesend: Die Werkbank
schreibt nichts in Entra. Konten der Nutzerlisten, die in Entra fehlen (gelöscht), stehen 30 Tage
als „gelöscht“ in der Liste und fallen danach weg (entschieden); deaktivierte und Gäste bleiben und
zeigen sich als Abweichung. Kontingente, die der Gruppe folgen, übernehmen Zu- und Abgänge
(follow.py).
"""

from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.sessions import now_utc
from werkbank.modules.licensing.entra import (
    DirectoryError,
    LicenseDirectory,
    Member,
    graph_directory,
)
from werkbank.modules.software.follow import follow_groups, record
from werkbank.modules.software.models import (
    Software,
    SoftwareGroup,
    SoftwareGroupMember,
    SoftwareQuota,
    SoftwareUser,
)

GROUP_GONE = "Die Gruppe gibt es in Entra nicht mehr."
SYNC_JOB = "software.abgleich"
SYNC_INTERVAL = timedelta(hours=1)
# So lange bleibt ein in Entra gelöschtes Konto in der Nutzerliste stehen
DELETED_KEEP = timedelta(days=30)


def refresh_group(db: Session, group: SoftwareGroup, directory: LicenseDirectory) -> None:
    """Liest Name und direkte Mitglieder einer Gruppe neu."""
    now = now_utc()
    try:
        info = directory.group(group.group_oid)
    except DirectoryError as exc:
        group.sync_error = str(exc)[:300]
        group.synced_at = now
        return
    if info is None:
        group.sync_error = GROUP_GONE
        group.synced_at = now
        group.member_count = None
        db.execute(delete(SoftwareGroupMember).where(SoftwareGroupMember.group_id == group.id))
        return
    group.name = info.name or group.name
    try:
        members = directory.members(group.group_oid)
    except DirectoryError as exc:
        # Mitglieder vom letzten Mal bleiben stehen
        group.sync_error = f"Mitglieder nicht lesbar: {exc}"[:300]
        group.synced_at = now
        return
    db.execute(delete(SoftwareGroupMember).where(SoftwareGroupMember.group_id == group.id))
    seen: set[str] = set()
    for member in members:
        oid = member.oid.lower()
        if oid in seen:
            continue
        seen.add(oid)
        db.add(
            SoftwareGroupMember(
                group_id=group.id,
                oid=oid,
                name=member.name[:256],
                upn=member.upn[:256],
                enabled=member.enabled,
            )
        )
    group.member_count = len(seen)
    group.sync_error = ""
    group.synced_at = now


def refresh_users(
    db: Session, users: list[SoftwareUser], accounts: dict[str, Member], now: datetime
) -> int:
    """Stand der Konten in den Nutzerlisten; liefert die Zahl der entfernten Einträge."""
    removed = 0
    for user in users:
        account = accounts.get(user.oid)
        if account is None:
            if user.missing_since is None:
                user.missing_since = now
            user.entra_state = "geloescht"
            if now - user.missing_since >= DELETED_KEEP:
                record(
                    db,
                    user.quota_id,
                    user,
                    "abgang",
                    "entra",
                    now,
                )
                db.delete(user)
                removed += 1
            continue
        user.missing_since = None
        if not account.enabled:
            user.entra_state = "deaktiviert"
        else:
            user.entra_state = "gast" if account.guest else "aktiv"
        if account.name:
            user.name = account.name[:256]
        if account.upn:
            user.upn = account.upn[:256]
    return removed


def refresh(
    db: Session, directory: LicenseDirectory, software_ids: list[int] | None = None
) -> None:
    """Gruppen und Nutzerlisten der genannten (oder aller) Software neu lesen."""
    group_query = select(SoftwareGroup)
    user_query = select(SoftwareUser)
    if software_ids is not None:
        group_query = group_query.where(SoftwareGroup.software_id.in_(software_ids))
        user_query = user_query.join(
            SoftwareQuota, SoftwareQuota.id == SoftwareUser.quota_id
        ).where(SoftwareQuota.software_id.in_(software_ids))
    # Feste Reihenfolge, damit sich zwei Vorgänge nicht gegenseitig blockieren
    for group in db.scalars(group_query.order_by(SoftwareGroup.id)).all():
        refresh_group(db, group, directory)
    follow_groups(db, now_utc(), software_ids)
    users = list(db.scalars(user_query).all())
    if users:
        try:
            accounts = {member.oid.lower(): member for member in directory.users()}
            # Gäste fehlen unter den Mitgliedern, sind aber nicht gelöscht: einzeln nachfragen
            missing = {user.oid for user in users} - accounts.keys()
            if accounts and missing:
                accounts |= {member.oid.lower(): member for member in directory.lookup(missing)}
        except DirectoryError:
            # Ohne Liste der Konten bleibt der Stand vom letzten Mal
            return
        if accounts:
            # Leere Antwort trotz Einträgen: lieber nichts ändern als alles als gelöscht markieren
            refresh_users(db, users, accounts, now_utc())


def sync_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    """Stündlicher Abgleich; ohne Software oder ohne Verbindung zu Entra nichts zu tun."""
    if not db.scalar(select(Software.id).limit(1)):
        return
    try:
        directory = graph_directory(settings)
    except DirectoryError:
        return
    refresh(db, directory)
    db.commit()
