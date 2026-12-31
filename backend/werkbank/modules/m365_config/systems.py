"""Abruf der M365-Konfiguration für „Stand der Systeme“ auf der Startseite."""

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.systems import SystemItem
from werkbank.modules.m365_config.models import CfgSnapshot, SnapshotStatus

NAME = "M365-Konfiguration"
LINK = "/m365"


def m365_config_systems(db: Session, user: CurrentUser, settings: Settings) -> list[SystemItem]:
    """Ob der letzte beendete Abruf geklappt hat. Offene Änderungen stehen in den Aufgaben."""
    if not user.has_any_role(Role.CONFIG_READER, Role.CONFIG_REVIEWER):
        return []
    last = db.scalars(
        select(CfgSnapshot)
        .where(CfgSnapshot.status != SnapshotStatus.RUNNING)
        .order_by(CfgSnapshot.id.desc())
        .limit(1)
    ).first()
    if not settings.collector_configured or last is None:
        return []
    at = last.finished_at or last.started_at
    if last.status == SnapshotStatus.FAILED:
        return [SystemItem(NAME, LINK, "todo", "Abruf fehlgeschlagen", at=at)]
    if last.status == SnapshotStatus.PARTIAL:
        return [SystemItem(NAME, LINK, "todo", "Abruf unvollständig", at=at)]
    if now_utc() - at > timedelta(hours=3 * settings.collector_interval_hours):
        return [SystemItem(NAME, LINK, "todo", "Stand veraltet", at=at)]
    return [SystemItem(NAME, LINK, at=at)]
