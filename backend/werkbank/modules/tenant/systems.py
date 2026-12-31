"""Dienststatus von Microsoft 365 für „Stand der Systeme“ auf der Startseite."""

from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.systems import Outage, SystemItem
from werkbank.modules.tenant.api import is_open
from werkbank.modules.tenant.health import SERVICES
from werkbank.modules.tenant.models import TenantServiceHealth, TenantServiceIssue
from werkbank.modules.tenant.notifications import HEALTH_LINK

NAME = "Microsoft-365-Dienste"


def tenant_systems(db: Session, user: CurrentUser, settings: Settings) -> list[SystemItem]:
    """Offene Störungen; Hinweise nur als Zusatz, davon gibt es bei Microsoft fast immer welche.
    Dieselben Rollen wie die Seite „Dienststatus“."""
    if not user.has_any_role(Role.TENANT_READER, Role.LICENSE_MANAGER):
        return []
    at = db.scalar(select(func.max(TenantServiceHealth.fetched_at)))
    if not (settings.tenant_health_enabled and settings.collector_configured) or at is None:
        return []
    rows = db.scalars(
        select(TenantServiceIssue)
        .where(TenantServiceIssue.resolved.is_(False), TenantServiceIssue.service_id.in_(SERVICES))
        .order_by(TenantServiceIssue.start_at.desc().nulls_last(), TenantServiceIssue.issue_id)
    )
    running = [row for row in rows if is_open(row)]
    incidents = [row for row in running if row.classification == "incident"]
    if incidents:
        names = sorted({SERVICES[row.service_id] for row in incidents})
        count = len(incidents)
        return [
            SystemItem(
                name=NAME,
                link=HEALTH_LINK,
                state="bad",
                text="1 Störung" if count == 1 else f"{count} Störungen",
                note=", ".join(names),
                at=at,
                outages=tuple(
                    Outage(
                        title=f"Störung bei {SERVICES[row.service_id]}: {row.title}",
                        link=f"{HEALTH_LINK}#{row.issue_id}",
                        since=row.start_at,
                    )
                    for row in incidents
                ),
            )
        ]
    # Drei ausgefallene Abrufe: „in Ordnung“ wäre geraten
    if now_utc() - at > timedelta(minutes=3 * settings.tenant_health_interval_minutes):
        return [SystemItem(NAME, HEALTH_LINK, "todo", "Stand veraltet", at=at)]
    hints = len(running)
    note = None if not hints else ("1 Hinweis" if hints == 1 else f"{hints} Hinweise")
    return [SystemItem(NAME, HEALTH_LINK, note=note, at=at)]
