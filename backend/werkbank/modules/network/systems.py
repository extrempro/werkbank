"""DNS-Abgleich für „Stand der Systeme“ auf der Startseite."""

from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.systems import SystemItem
from werkbank.modules.monitoring.dns_check import DNS_CHECK_INTERVAL, STATUS_FAILED
from werkbank.modules.network.check_api import dns_summary

NAME = "DNS-Abgleich"
LINK = "/bestand/netz/abgleich"


def dns_systems(db: Session, user: CurrentUser, settings: Settings) -> list[SystemItem]:
    """Abweichungen und Stand des letzten Abgleichs, für alle, die das Netz lesen dürfen."""
    if not user.has_any_role(Role.NETZ_READER, Role.NETZ_EDITOR):
        return []
    summary = dns_summary(user, db)
    if not summary.enabled or summary.result_at is None:
        return []
    at = summary.result_at
    if summary.last_status == STATUS_FAILED:
        return [SystemItem(NAME, LINK, "todo", "Abgleich fehlgeschlagen", at=at)]
    count = summary.deviations
    if count:
        text = "1 Abweichung" if count == 1 else f"{count} Abweichungen"
        return [SystemItem(NAME, LINK, "todo", text, at=at)]
    if now_utc() - at > 3 * DNS_CHECK_INTERVAL:
        return [SystemItem(NAME, LINK, "todo", "Stand veraltet", at=at)]
    return [SystemItem(NAME, LINK, at=at)]
