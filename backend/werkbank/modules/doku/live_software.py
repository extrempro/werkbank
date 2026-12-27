"""Live-Baustein „Softwarekarte“ (spec.md 8f, D3).

Nur mit einem Recht für „Software“, wie die Seite der Software. Heraus gehen nur die Angaben, die
der Baustein zeigt: keine Personen aus den Nutzerlisten, keine Kosten, keine Kundennummer, kein
Verweis in den Passwort-Tresor und keine Notiz.
"""

from typing import Any

from sqlalchemy import func, select

from werkbank.core.sessions import now_utc
from werkbank.modules.budget.models import BudgetPartner
from werkbank.modules.doku.refs import SEP, LiveOut, Rights, days_text, int_or_none
from werkbank.modules.software.api import budget_out, contacts_out, quotas_of
from werkbank.modules.software.counting import assigned_counts, by_number
from werkbank.modules.software.models import (
    STATUS_RETIRED,
    Software,
    SoftwareComponent,
    SoftwareGroup,
)

KIND = "softwarekarte"


def _roles(rights: Rights, software_id: int) -> list[dict[str, Any]]:
    """Zuständige je Rolle, in der Reihenfolge der Seite; frühere Kontakte fehlen."""
    roles: dict[str, list[dict[str, Any]]] = {}
    for contact in contacts_out(rights.db, [software_id]).get(software_id, []):
        external = contact.kind == "extern"
        if external and not contact.active:
            continue
        roles.setdefault(contact.role, []).append(
            {
                "name": contact.name,
                "oid": contact.oid,
                "external": external,
                "vacant": contact.vacant,
                "phone": contact.phone if external else "",
            }
        )
    return [{"role": role, "people": people} for role, people in roles.items()]


def _contract(rights: Rights, row: Software) -> dict[str, Any] | None:
    today = now_utc().date()
    contract = budget_out(rights.db, row, today).contract
    if contract is None:
        return None
    deadline = contract.notice_deadline
    days = (deadline - today).days if deadline else None
    return {
        "title": contract.title,
        "ends_on": contract.cancelled_to or contract.term_end or contract.ends_on,
        "cancelled": contract.cancelled_to is not None,
        "notice_deadline": deadline,
        "days": days,
        "days_text": "" if days is None else "verstrichen" if days < 0 else days_text(days),
    }


def _quotas(rights: Rights, software_id: int) -> list[dict[str, Any]]:
    quotas = quotas_of(rights.db, software_id)
    counts, numbers = assigned_counts(rights.db, quotas), by_number(rights.db, quotas)
    return [
        {
            "id": quota.id,
            "name": quota.name,
            "model": quota.model,
            "quantity": quota.quantity,
            # Als Zahl geführt und noch nicht eingetragen: unbekannt statt 0
            "assigned": None
            if quota.id in numbers and quota.used is None
            else counts.get(quota.id, 0),
            "valid_until": quota.valid_until,
        }
        for quota in quotas
    ]


def _groups(rights: Rights, software_id: int, quotas: list[dict[str, Any]]) -> list[dict[str, Any]]:
    names = {quota["id"]: quota["name"] for quota in quotas} if len(quotas) > 1 else {}
    return [
        {
            "oid": group.group_oid,
            "name": group.name,
            "purpose": group.purpose,
            "quota": names.get(group.quota_id, ""),
            "members": group.member_count,
            "synced_at": group.synced_at,
            "failed": bool(group.sync_error),
        }
        for group in rights.db.scalars(
            select(SoftwareGroup)
            .where(SoftwareGroup.software_id == software_id)
            .order_by(SoftwareGroup.purpose, func.lower(SoftwareGroup.name), SoftwareGroup.id)
        )
    ]


def live_software(rights: Rights, attrs: dict[str, Any]) -> LiveOut:
    db = rights.db
    software_id = int_or_none(attrs.get("software"))
    row = db.get(Software, software_id) if software_id else None
    if row is None:
        return LiveOut(KIND, True, note="Diese Software gibt es nicht mehr.")
    partner = db.get(BudgetPartner, row.partner_id) if row.partner_id else None
    components = (
        db.scalar(
            select(func.count())
            .select_from(SoftwareComponent)
            .where(
                SoftwareComponent.software_id == row.id,
                SoftwareComponent.removed_at.is_(None),
                SoftwareComponent.active.is_(True),
            )
        )
        if row.is_package
        else None
    )
    quotas = _quotas(rights, row.id)
    return LiveOut(
        KIND,
        True,
        row.name,
        software={
            "kind": row.kind,
            # Zahl der Bestandteile bei einem Paket, sonst None
            "components": components,
            "description": row.description,
            "status": row.status,
            "retired_on": row.retired_on,
            "version": row.version,
            "partner": partner.name if partner else "",
            "roles": _roles(rights, row.id),
            "contract": _contract(rights, row),
            "quotas": quotas,
            "groups": _groups(rights, row.id, quotas),
        },
        total=1,
        href=f"/bestand/software/{row.id}",
    )


def software_choices(rights: Rights) -> list[dict[str, Any]]:
    """Software für die Einstellungen; ohne Recht leer."""
    if not rights.allowed(KIND):
        return []
    return [
        {"id": i, "name": f"{name}{SEP}außer Betrieb" if status == STATUS_RETIRED else name}
        for i, name, status in rights.db.execute(
            select(Software.id, Software.name, Software.status).order_by(func.lower(Software.name))
        )
    ]
