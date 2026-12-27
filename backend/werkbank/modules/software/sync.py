"""Abgleich der Software mit Entra: Mitglieder der Gruppen und Stand der Konten in den Listen.

Läuft stündlich im Worker und auf Knopfdruck („Jetzt abgleichen“). Nur lesend: Die Werkbank
schreibt nichts in Entra. Konten der Nutzerlisten, die in Entra fehlen (gelöscht), stehen 30 Tage
als „gelöscht“ in der Liste und fallen danach weg (entschieden); deaktivierte und Gäste bleiben und
zeigen sich als Abweichung. Kontingente, die der Gruppe folgen, übernehmen Zu- und Abgänge
(follow.py).
"""

from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.sessions import now_utc
from werkbank.modules.licensing.entra import (
    DirectoryError,
    GroupRead,
    LicenseDirectory,
    Member,
    graph_directory,
    read_group,
)
from werkbank.modules.software.follow import follow_groups, record
from werkbank.modules.software.models import (
    Software,
    SoftwareDecision,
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
    _store(db, group, read_group(directory, group.group_oid))


def _store(db: Session, group: SoftwareGroup, fetched: GroupRead) -> None:
    group.synced_at = fetched.at
    if fetched.info is None and fetched.error:
        group.sync_error = fetched.error
        return
    if fetched.info is None:
        group.sync_error = GROUP_GONE
        group.member_count = None
        db.execute(delete(SoftwareGroupMember).where(SoftwareGroupMember.group_id == group.id))
        return
    group.name = fetched.info.name or group.name
    if fetched.members is None:
        # Mitglieder vom letzten Mal bleiben stehen
        group.sync_error = fetched.error
        return
    db.execute(delete(SoftwareGroupMember).where(SoftwareGroupMember.group_id == group.id))
    seen: set[str] = set()
    for member in fetched.members:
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


def refresh_users(
    db: Session,
    users: list[SoftwareUser],
    accounts: dict[str, Member],
    now: datetime,
    asked: set[str],
) -> int:
    """Stand der Konten in den Nutzerlisten; liefert die Zahl der entfernten Einträge.

    ``asked``: nach wem gefragt wurde. Wer erst danach dazukam, folgt beim nächsten Mal.
    """
    removed = 0
    for user in users:
        account = accounts.get(user.oid)
        if account is None:
            if user.oid not in asked:
                continue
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
        state = "gast" if account.guest else "aktiv"
        if not account.enabled:
            state = "deaktiviert"
        if state != user.entra_state and user.entra_state in ("gast", "deaktiviert"):
            # „Bewusst so lassen“ galt für den alten Stand; kommt er wieder, wird neu gefragt
            db.execute(
                delete(SoftwareDecision).where(
                    SoftwareDecision.quota_id == user.quota_id,
                    SoftwareDecision.oid == user.oid,
                    SoftwareDecision.kind == user.entra_state,
                )
            )
        user.entra_state = state
        if account.name:
            user.name = account.name[:256]
        if account.upn:
            user.upn = account.upn[:256]
    return removed


def _accounts(directory: LicenseDirectory, listed: set[str]) -> dict[str, Member]:
    """Konten aus Entra; leer, wenn sie sich nicht lesen ließen (dann bleibt der alte Stand)."""
    try:
        accounts = {member.oid.lower(): member for member in directory.users()}
        # Gäste fehlen unter den Mitgliedern, sind aber nicht gelöscht: einzeln nachfragen
        missing = listed - accounts.keys()
        if accounts and missing:
            accounts |= {member.oid.lower(): member for member in directory.lookup(missing)}
    except DirectoryError:
        return {}
    return accounts


def refresh(
    db: Session, directory: LicenseDirectory, software_ids: list[int] | None = None
) -> None:
    """Gruppen und Nutzerlisten der genannten (oder aller) Software neu lesen."""
    # Zwei Läufe (Knopf und stündlicher Abgleich) nacheinander; sperrt keine Zeilen
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext("software-abgleich"))))
    group_query = select(SoftwareGroup.id, SoftwareGroup.group_oid)
    user_query = select(SoftwareUser.oid).distinct()
    if software_ids is not None:
        group_query = group_query.where(SoftwareGroup.software_id.in_(software_ids))
        user_query = user_query.join(
            SoftwareQuota, SoftwareQuota.id == SoftwareUser.quota_id
        ).where(SoftwareQuota.software_id.in_(software_ids))
    # Erst alles aus Entra lesen, dann sperren und ändern
    found = {row_id: read_group(directory, oid) for row_id, oid in db.execute(group_query).tuples()}
    listed = set(db.scalars(user_query))
    accounts = _accounts(directory, listed) if listed or found else {}
    if found:
        # Feste Reihenfolge, damit sich zwei Vorgänge nicht gegenseitig blockieren; inzwischen
        # entfernte Gruppen fehlen hier
        for group in db.scalars(
            select(SoftwareGroup)
            .where(SoftwareGroup.id.in_(found))
            .order_by(SoftwareGroup.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).all():
            _store(db, group, found[group.id])
    follow_groups(db, now_utc(), software_ids)
    if accounts:
        # Leere Antwort trotz Einträgen: lieber nichts ändern als alles als gelöscht markieren
        refresh_users(db, _locked_users(db, software_ids), accounts, now_utc(), listed)


def _locked_users(db: Session, software_ids: list[int] | None) -> list[SoftwareUser]:
    """Einträge der Nutzerlisten, gesperrt; erst die Kontingente, wie bei jeder Änderung."""
    quotas = select(SoftwareQuota.id).order_by(SoftwareQuota.id)
    if software_ids is not None:
        quotas = quotas.where(SoftwareQuota.software_id.in_(software_ids))
    quota_ids = db.scalars(quotas.with_for_update(read=True, key_share=True)).all()
    return list(
        db.scalars(
            select(SoftwareUser)
            .where(SoftwareUser.quota_id.in_(quota_ids))
            .order_by(SoftwareUser.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )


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
    # Spät importiert: Die Eintritte hängen selbst an der Software
    from werkbank.modules.inventory.entry_links import recognise_after

    recognise_after(db)
