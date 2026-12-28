"""Rollen der Werkbank: interne Bausteine der Berechtigungen (core/permissions.py).

Die Werte entsprechen den früheren App-Rollen in Entra; sie werden bei der Umstellung einmal
übernommen (docs/entra-setup.md).
"""

from enum import StrEnum


class Role(StrEnum):
    """Bekannte App-Rollen."""

    WERKBANK_ADMIN = "Werkbank.Admin"
    CONFIG_READER = "Config.Reader"
    CONFIG_REVIEWER = "Config.Reviewer"
    EVERGREEN_READER = "Evergreen.Reader"
    EVERGREEN_EDITOR = "Evergreen.Editor"
    TOOLS_USER = "Tools.User"
    TENANT_READER = "Tenant.Reader"
    # Lizenz-Verwalter: Lizenzen, Benutzer, Dienststatus, Nutzung und die Lizenzverwaltung
    LICENSE_MANAGER = "Lizenzen.Verwaltung"
    # Lizenz-Leser: Lizenzverwaltung und gekaufte Lizenzen nur lesen
    LICENSE_READER = "Lizenzen.Leser"
    BUDGET_EDITOR = "Budget.Editor"
    BUDGET_MANAGER = "Budget.Manager"
    BUDGET_READER = "Budget.Reader"
    MONITORING_READER = "Monitoring.Reader"
    MONITORING_REPORTS = "Monitoring.Berichte"
    # Stufe „Verwalten“ im IT-Monitoring: alle Monitoring-Bereiche, pflegt die Bereiche
    MONITORING_ADMIN = "Monitoring.Admin"
    FORTIGATE_READER = "FortiGate.Reader"
    FORTIGATE_EDITOR = "FortiGate.Editor"
    NETBIRD_READER = "NetBird.Reader"
    NETBIRD_APPROVER = "NetBird.Approver"
    # Stufe „Verwalten“ in NetBird: alle NetBird-Bereiche, pflegt die Bereiche
    NETBIRD_ADMIN = "NetBird.Admin"
    PROJECTS_READER = "Projekte.Reader"
    PROJECTS_EDITOR = "Projekte.Editor"
    # Projekte-Verwaltung: sieht und verwaltet alle Projekte, auch die nur für Mitglieder
    PROJECTS_ADMIN = "Projekte.Admin"
    INVENTORY_READER = "Bestand.Reader"
    INVENTORY_EDITOR = "Bestand.Editor"
    # Standorte im IT-Bestand (Städte bis Räume samt Grundriss): lesen bzw. verwalten
    LOCATIONS_READER = "Standorte.Reader"
    LOCATIONS_ADMIN = "Standorte.Admin"
    # Software im IT-Bestand: lesen bzw. verwalten (eigene Rechte, unabhängig von der Hardware)
    SOFTWARE_READER = "Software.Reader"
    SOFTWARE_MANAGER = "Software.Manager"
    # Netz im IT-Bestand (DNS-Zonen, öffentliche IPs, interne Netze): lesen, pflegen bzw.
    # verwalten (Bereiche der internen Netze)
    NETZ_READER = "Netz.Reader"
    NETZ_EDITOR = "Netz.Editor"
    NETZ_ADMIN = "Netz.Admin"
    # Racks, Geräte darin und ihre Anschlüsse: lesen, pflegen bzw. alle Bereiche verwalten
    RACKS_READER = "Racks.Reader"
    RACKS_EDITOR = "Racks.Editor"
    RACKS_ADMIN = "Racks.Admin"
    DEVICES_ASSOCIATION = "Geraete.Zuordnung"
    TICKETS_USER = "Tickets.Nutzer"
    TICKETS_MANAGER = "Tickets.Verwaltung"
    DOKU_USER = "Doku.Nutzer"
    DOKU_ADMIN = "Doku.Admin"


KNOWN_ROLES: frozenset[str] = frozenset(role.value for role in Role)


def filter_known_roles(roles: object) -> list[str]:
    """Behält nur bekannte Rollen, sortiert und ohne Doppelte. Unbekanntes wird verworfen."""
    if not isinstance(roles, list):
        return []
    return sorted({r for r in roles if isinstance(r, str) and r in KNOWN_ROLES})
