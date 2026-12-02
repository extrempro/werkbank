"""Lizenz einer Stelle im IT-Bestand (für alle, die den IT-Bestand lesen).

Verknüpfung: eine Stelle der Lizenzverwaltung, die von Hand mit der Stelle im IT-Bestand
verknüpft ist, sonst über die Person (Objekt-ID) auf einer Stelle oder in einem Kontingent.
Der Verweis in die Lizenzverwaltung steht nur für den Lizenz-Verwalter in der Antwort.
"""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path
from pydantic import BaseModel
from sqlalchemy import select

from werkbank.core.deps import DbDep
from werkbank.core.roles import Role
from werkbank.modules.inventory.api import Reader
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.licensing.deviations import compute
from werkbank.modules.licensing.entra import ordered_services, service_group
from werkbank.modules.licensing.models import (
    LicGroupMember,
    LicPackage,
    LicPosition,
    LicQuota,
    LicQuotaMember,
)
from werkbank.modules.tenant.models import TenantLicense
from werkbank.modules.tenant.names import license_name

router = APIRouter(prefix="/api/inventory")


class ServiceOut(BaseModel):
    name: str
    on: bool
    # Gruppe für die Anzeige (z. B. „Sicherheit und Verwaltung“)
    group: str = ""


class InventoryLicenseOut(BaseModel):
    # Verknüpft über: „manuell“, „person“ (Stelle) oder „kontingent“; None: keine Verknüpfung
    via: str | None
    # Geplante Pakete und ihre Lizenzen, Basispaket zuerst (mit Komma getrennt)
    planned_package: str | None
    planned_license: str | None
    # Dienste des Basispakets (sonst des ersten geplanten)
    services: list[ServiceOut]
    # Paketgruppen in Entra, in denen die Person ist, und ob ihr Konto aktiv ist
    groups: list[str]
    enabled: bool | None
    fetched_at: datetime | None
    # Planung und Entra passen nicht (Texte aus dem Abgleich)
    hints: list[str]
    # Nur für den Lizenz-Verwalter: wohin der Verweis führt
    manage_path: str | None


@router.get("/positions/{position_id}/license")
def position_license(
    position_id: Annotated[int, Path(ge=1)], user: Reader, db: DbDep
) -> InventoryLicenseOut:
    inv = db.get(InventoryPosition, position_id)
    if inv is None:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    packs = {row.id: row for row in db.scalars(select(LicPackage))}
    lic = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == inv.id).limit(1))
    via: str | None = "manuell" if lic else None
    quota: LicQuota | None = None
    oid = inv.person_oid
    if lic is None and oid:
        lic = db.scalar(
            select(LicPosition)
            .where(LicPosition.person_oid == oid)
            .order_by(LicPosition.id)
            .limit(1)
        )
        via = "person" if lic else None
        if lic is None:
            quota = db.scalar(
                select(LicQuota)
                .join(LicQuotaMember, LicQuotaMember.quota_id == LicQuota.id)
                .where(LicQuotaMember.person_oid == oid)
                .limit(1)
            )
            via = "kontingent" if quota else None
    if lic is not None and lic.person_oid:
        oid = lic.person_oid
    planned_ids = (
        lic.package_ids if lic else ([quota.package_id] if quota and quota.package_id else [])
    )
    planned = sorted(
        (packs[pid] for pid in planned_ids if pid in packs),
        key=lambda item: (item.kind != "basis", item.name.lower()),
    )
    pack = planned[0] if planned else None
    names = {row.sku_id: license_name(row.part_number) for row in db.scalars(select(TenantLicense))}
    members = (
        list(db.scalars(select(LicGroupMember).where(LicGroupMember.oid == oid))) if oid else []
    )
    hints: list[str] = []
    if via is not None or members:
        for item in compute(db):
            if (lic is not None and item.position_id == lic.id) or (oid and item.person_oid == oid):
                text = f"{item.title}: {item.detail}"
                if text not in hints:
                    hints.append(text)
    stamps = [row.fetched_at for row in packs.values() if row.fetched_at]
    manager = user.has_any_role(Role.LICENSE_READER, Role.LICENSE_MANAGER)
    manage_path = None
    if manager:
        if lic is not None:
            manage_path = f"/m365/lizenzverwaltung/stellen?auswahl={lic.id}"
        elif quota is not None:
            manage_path = f"/m365/lizenzverwaltung/kontingente?organisation={quota.org_id}"
        else:
            manage_path = "/m365/lizenzverwaltung/stellen"
    return InventoryLicenseOut(
        via=via,
        planned_package=", ".join(item.name for item in planned) or None,
        planned_license=", ".join(
            dict.fromkeys(names.get(item.sku_id, item.sku_id) for item in planned if item.sku_id)
        )
        or None,
        services=[
            ServiceOut(
                name=str(item.get("name", "")),
                on=bool(item.get("on")),
                group=service_group(str(item.get("name", ""))),
            )
            for item in ordered_services(pack.services if pack else [])
        ],
        groups=sorted(packs[row.package_id].name for row in members if row.package_id in packs),
        enabled=members[0].enabled if members else None,
        fetched_at=min(stamps) if stamps else None,
        hints=hints,
        manage_path=manage_path,
    )
