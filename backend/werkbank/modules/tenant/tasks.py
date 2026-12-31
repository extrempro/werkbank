"""Aufgaben des Moduls Tenant für die Startseite."""

from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.app_settings import warn_days
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.tasks import TaskEntry, TaskItem, first_entries
from werkbank.modules.tenant.credentials import (
    ATTENTION_LEVELS,
    KIND_CERTIFICATE,
    LEVEL_EXPIRED,
    days_left,
    level_for,
)
from werkbank.modules.tenant.models import TenantCredential

MODULE_LABEL = "Microsoft 365"
CREDENTIALS_LINK = "/m365/zugangsdaten"
# Fristen sind Kalendertage hier, nicht in UTC
LOCAL_TZ = ZoneInfo("Europe/Berlin")


def _entry(row: TenantCredential, level: str) -> TaskEntry:
    kind = "Zertifikat" if row.kind == KIND_CERTIFICATE else "Secret"
    return TaskEntry(
        title=f"{kind} von „{row.owner_name}“ "
        + ("ist abgelaufen" if level == LEVEL_EXPIRED else "läuft ab"),
        link=CREDENTIALS_LINK,
        due=row.expires_at.astimezone(LOCAL_TZ).date() if row.expires_at else None,
        note=row.name,
    )


def tenant_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Ablaufende und abgelaufene Zertifikate und Secrets für Personen mit Tenant.Reader."""
    if not user.has_any_role(Role.TENANT_READER):
        return []
    levels = warn_days(db)
    now = now_utc()
    rows = db.scalars(
        select(TenantCredential)
        .where(TenantCredential.active.is_(True), TenantCredential.expires_at.is_not(None))
        .order_by(TenantCredential.expires_at, TenantCredential.id)
    ).all()
    due = [
        (row, level)
        for row in rows
        if (level := level_for(days_left(row.expires_at, now), levels)) in ATTENTION_LEVELS
    ]
    found = [level for _, level in due]
    expired = sum(1 for level in found if level == LEVEL_EXPIRED)
    expiring = len(found) - expired
    if not expired and not expiring:
        return []
    parts = [
        f"{expired} abgelaufen" if expired else "",
        f"{expiring} {'läuft' if expiring == 1 else 'laufen'} in höchstens {levels[0]} Tagen ab"
        if expiring
        else "",
    ]
    return [
        TaskItem(
            module=MODULE_LABEL,
            area="Zertifikate & Secrets",
            title="Zugangsdaten erneuern",
            subtitle=", ".join(part for part in parts if part)
            + ": erneuern oder, wenn nicht mehr gebraucht, in Entra entfernen",
            link=CREDENTIALS_LINK,
            count=expired + expiring,
            group="frist",
            entries=first_entries(_entry(row, level) for row, level in due),
        )
    ]
