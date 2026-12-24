"""Wer führt eine Lizenzgruppe aus Entra? Paket in der Lizenzverwaltung, Kontingent einer Software.

Dieselbe Gruppe kann in beiden Bereichen stehen. Dann gibt es zwei Listen und zwei Abgleiche.
Verboten ist das nicht, beide Seiten warnen aber; Microsoft-Lizenzen führt M365 (entschieden).
Namen des anderen Bereichs sieht nur, wer ihn lesen darf.
"""

from collections.abc import Iterable

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.licensing.models import LicPackage
from werkbank.modules.software.models import Software, SoftwareGroup

LICENSE_ROLES = (Role.LICENSE_READER, Role.LICENSE_MANAGER)
SOFTWARE_ROLES = (Role.SOFTWARE_READER, Role.SOFTWARE_MANAGER)


def packages_of_groups(db: Session, oids: Iterable[str], user: CurrentUser) -> dict[str, str]:
    """Gruppe (klein geschrieben) → Name des Pakets; ohne Leserecht ein leerer Name."""
    visible = any(role in user.roles for role in LICENSE_ROLES)
    rows = db.execute(
        select(func.lower(LicPackage.group_oid), LicPackage.name).where(
            func.lower(LicPackage.group_oid).in_({oid.lower() for oid in oids})
        )
    ).all()
    return {oid: name if visible else "" for oid, name in rows}


def software_of_groups(db: Session, oids: Iterable[str], user: CurrentUser) -> dict[str, list[str]]:
    """Gruppe → Software mit dieser Lizenzgruppe; ohne Leserecht ein leerer Name."""
    visible = any(role in user.roles for role in SOFTWARE_ROLES)
    rows = db.execute(
        select(func.lower(SoftwareGroup.group_oid), Software.name)
        .join(Software, Software.id == SoftwareGroup.software_id)
        .where(
            SoftwareGroup.purpose == "lizenz",
            func.lower(SoftwareGroup.group_oid).in_({oid.lower() for oid in oids}),
        )
        .distinct()
        .order_by(Software.name)
    ).all()
    found: dict[str, list[str]] = {}
    for oid, name in rows:
        found.setdefault(oid, []).append(name)
    return found if visible else {oid: [""] for oid in found}
