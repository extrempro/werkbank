"""Suche in der Lizenzverwaltung: Pakete, Kontingente, Konten ohne Stelle und Stellen."""

from sqlalchemy import String, func, select

from werkbank.core.roles import Role
from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.inventory.models import InventoryDepartment, InventoryPosition
from werkbank.modules.inventory.search import former_hint
from werkbank.modules.licensing.accounts import READ_ROLES, without_position
from werkbank.modules.licensing.models import LicPackage, LicPosition, LicQuota, LicQuotaMember
from werkbank.modules.responsibilities.positions import PositionRefOut, position_refs

MODULE = "Lizenzverwaltung"
LICENSE_ROLES = (Role.LICENSE_READER, Role.LICENSE_MANAGER)
INVENTORY_ROLES = (Role.INVENTORY_READER, Role.INVENTORY_EDITOR)


def licensing_search(ctx: SearchContext) -> list[SearchHit]:
    """Jeder Teil mit den Rollen seiner Seite. Stellen nur, wenn die Person sie nicht schon als
    Treffer aus dem IT-Bestand bekommt."""
    hits: list[SearchHit] = []
    if ctx.user.has_any_role(*LICENSE_ROLES):
        hits += [*_packages(ctx), *_quotas(ctx)]
        if not ctx.user.has_any_role(*INVENTORY_ROLES):
            hits += _positions(ctx)
    if ctx.user.has_any_role(*READ_ROLES):
        hits += _accounts(ctx)
    return hits


def _packages(ctx: SearchContext) -> list[SearchHit]:
    rows = ctx.db.scalars(
        select(LicPackage)
        .where(ctx.where(LicPackage.name, LicPackage.note, LicPackage.group_name))
        .order_by(ctx.order(LicPackage.name), func.lower(LicPackage.name), LicPackage.id)
        .limit(FETCH_PER_KIND)
    )
    return [
        SearchHit(
            module=MODULE,
            kind="Lizenzpaket",
            title=row.name,
            subtitle=f"Gruppe {row.group_name}" if row.group_name else None,
            link=f"/m365/lizenzverwaltung/pakete?auswahl={row.id}",
        )
        for row in rows
    ]


def _quotas(ctx: SearchContext) -> list[SearchHit]:
    """Kontingente nach Name, Abteilung, Paket, Notiz und zugeordneten Personen."""
    members = (
        select(
            func.coalesce(
                func.string_agg(
                    func.concat_ws(" ", LicQuotaMember.person_name, LicQuotaMember.person_upn), " "
                ),
                "",
                type_=String,
            )
        )
        .where(LicQuotaMember.quota_id == LicQuota.id)
        .scalar_subquery()
    )
    rows = ctx.db.execute(
        select(LicQuota, InventoryDepartment.name)
        .join(InventoryDepartment, InventoryDepartment.id == LicQuota.department_id)
        .outerjoin(LicPackage, LicPackage.id == LicQuota.package_id)
        .where(
            ctx.where(
                LicQuota.name, LicQuota.note, InventoryDepartment.name, LicPackage.name, members
            )
        )
        .order_by(ctx.order(LicQuota.name), func.lower(LicQuota.name), LicQuota.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Kontingent",
            title=quota.name,
            subtitle=department,
            link=f"/m365/lizenzverwaltung/kontingente?auswahl={quota.id}",
        )
        for quota, department in rows
    ]


def _positions(ctx: SearchContext) -> list[SearchHit]:
    rows = ctx.db.execute(
        select(LicPosition.id, InventoryPosition, InventoryDepartment.name)
        .join(InventoryPosition, InventoryPosition.id == LicPosition.inventory_position_id)
        .outerjoin(InventoryDepartment, InventoryDepartment.id == InventoryPosition.department_id)
        .where(
            ctx.where(
                InventoryPosition.number,
                InventoryPosition.former_numbers,
                InventoryPosition.name,
                InventoryPosition.person_name,
                InventoryPosition.person_upn,
                InventoryPosition.person_text,
                InventoryDepartment.name,
            )
        )
        .order_by(ctx.order(InventoryPosition.name), ctx.order(InventoryPosition.person_name))
        .order_by(func.lower(InventoryPosition.name), LicPosition.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Stelle",
            title=f"{position.number} · {position.name}",
            subtitle=" · ".join(
                part
                for part in (
                    position.person_name or position.person_text or "frei",
                    department,
                    former_hint(ctx, position.former_numbers),
                )
                if part
            ),
            link=f"/m365/lizenzverwaltung/stellen?auswahl={license_id}",
        )
        for license_id, position, department in rows
    ]


def _holder(ref: PositionRefOut | None) -> tuple[str, ...]:
    return (ref.label, ref.person) if ref else ()


def _accounts(ctx: SearchContext) -> list[SearchHit]:
    """Nur Konten, die auf der Seite „Konten ohne Stelle“ stehen."""
    accounts = without_position(ctx.db)
    refs = position_refs(ctx.db, [row.responsible_position_id for row in accounts], None)
    rows = [
        row
        for row in accounts
        if ctx.found(
            (
                row.name,
                row.upn,
                row.mail,
                row.reason,
                row.responsible_name,
                *_holder(refs.get(row.responsible_position_id or 0)),
                row.kind.name if row.kind else "",
            )
        )
    ]
    rows.sort(key=lambda row: ctx.rank(row.name))
    return [
        SearchHit(
            module=MODULE,
            kind="Konto ohne Stelle",
            title=row.name or row.upn,
            subtitle=" · ".join(part for part in (row.upn, row.kind and row.kind.name) if part),
            link=f"/m365/lizenzverwaltung/konten?auswahl={row.id}",
        )
        for row in rows[:FETCH_PER_KIND]
    ]
