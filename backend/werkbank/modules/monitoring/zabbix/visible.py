"""Welche Hosts andere Module einer Person nennen dürfen (z. B. Netzwerk, Infrastruktur)."""

from fastapi import HTTPException
from sqlalchemy.orm import Session

from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.monitoring.zabbix.areas import ROLE_READ, Scope, scope_for


def visible_hosts(db: Session, user: CurrentUser) -> Scope | None:
    """Die Hosts der eigenen Monitoring-Bereiche; None: keine. Freigaben zählen nur zusammen mit
    dem Recht, wie im IT-Monitoring selbst; „andere einsehen“ gilt nur dort."""
    if not user.has_any_role(Role.MONITORING_READER):
        return None
    try:
        return scope_for(db, user, "", ROLE_READ)
    except HTTPException:
        # Kein Bereich freigegeben
        return None
