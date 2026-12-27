"""Suche in Microsoft 365: gekaufte Lizenzen und ablaufende Zugangsdaten von Anwendungen."""

from sqlalchemy import case, func, select

from werkbank.core.roles import Role
from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.tenant.models import TenantCredential, TenantLicense
from werkbank.modules.tenant.names import license_name

MODULE = "Microsoft 365"


def tenant_search(ctx: SearchContext) -> list[SearchHit]:
    hits: list[SearchHit] = []
    if ctx.user.has_any_role(Role.LICENSE_READER, Role.LICENSE_MANAGER):
        hits += _licenses(ctx)
    if ctx.user.has_any_role(Role.TENANT_READER):
        hits += _credentials(ctx)
    return hits


def _licenses(ctx: SearchContext) -> list[SearchHit]:
    """Lizenzen nach lesbarem und technischem Namen."""
    rows = [
        (license_name(row.part_number), row)
        for row in ctx.db.scalars(select(TenantLicense).where(TenantLicense.active.is_(True)))
    ]
    found = [(name, row) for name, row in rows if ctx.found((name, row.part_number))]
    found.sort(key=lambda entry: (ctx.rank(entry[0]), entry[0].casefold(), entry[1].id))
    return [
        SearchHit(
            module=MODULE,
            kind="Gekaufte Lizenz",
            title=name,
            subtitle=f"{row.consumed} von {row.total} vergeben",
            link=f"/m365/lizenzen/{row.id}",
        )
        for name, row in found[:FETCH_PER_KIND]
    ]


def _credentials(ctx: SearchContext) -> list[SearchHit]:
    """Secrets und Zertifikate nach Anwendung und Bezeichnung; geheime Werte gibt es hier nicht."""
    kind = case((TenantCredential.kind == "secret", "Secret"), else_="Zertifikat")
    rows = ctx.db.execute(
        select(TenantCredential, kind)
        .where(
            TenantCredential.active.is_(True),
            ctx.where(TenantCredential.owner_name, TenantCredential.name, kind),
        )
        .order_by(ctx.order(TenantCredential.owner_name))
        .order_by(func.lower(TenantCredential.owner_name), TenantCredential.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Zugangsdaten",
            title=row.owner_name,
            subtitle=" · ".join(
                part
                for part in (
                    label,
                    row.name or "",
                    f"läuft ab am {row.expires_at:%d.%m.%Y}" if row.expires_at else "",
                )
                if part
            ),
            link="/m365/zugangsdaten",
        )
        for row, label in rows
    ]
