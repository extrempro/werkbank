"""Suche im Modul IT-Budget: Budgetposten, Verträge, Rechnungen, Partner und Konten; für Budget-
Bearbeiter und -Verwaltung auch Ansprechpartner nach Name, E-Mail und Funktion."""

from urllib.parse import quote

from sqlalchemy import String, func, select
from sqlalchemy.orm import aliased

from werkbank.core.roles import Role
from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.budget.models import (
    BudgetAccount,
    BudgetContact,
    BudgetContract,
    BudgetInvoice,
    BudgetInvoiceLine,
    BudgetItem,
    BudgetPartner,
)
from werkbank.modules.budget.numbers import item_number

MODULE = "IT-Budget"


def budget_search(ctx: SearchContext) -> list[SearchHit]:
    """Nur für Budget-Rollen. Jede Art hat ihre eigene Grenze."""
    if not ctx.user.has_any_role(Role.BUDGET_READER, Role.BUDGET_EDITOR, Role.BUDGET_MANAGER):
        return []
    hits = [
        *_item_hits(ctx),
        *_contract_hits(ctx),
        *_invoice_hits(ctx),
        *_partner_hits(ctx),
        *_account_hits(ctx),
    ]
    if ctx.user.has_any_role(Role.BUDGET_EDITOR, Role.BUDGET_MANAGER):
        hits += _contact_hits(ctx)
    return hits


def _item_hits(ctx: SearchContext) -> list[SearchHit]:
    """Budgetposten, deren Nummer, Name, Hinweis oder Tags alle Wörter enthalten."""
    rows = ctx.db.execute(
        select(BudgetItem, BudgetAccount)
        .join(BudgetAccount, BudgetAccount.id == BudgetItem.account_id)
        .order_by(BudgetItem.active.desc(), BudgetItem.name, BudgetItem.id)
    ).all()
    hits: list[SearchHit] = []
    for item, account in rows:
        number = item_number(item.number_year, item.number_seq)
        if not ctx.found((number, item.name, item.note, *item.tags)):
            continue
        parts = [number, f"{account.number} {account.name}"]
        if item.tags:
            parts.append("Tags: " + ", ".join(item.tags))
        if not item.active:
            parts.append("stillgelegt")
        hits.append(
            SearchHit(
                module=MODULE,
                kind="Budgetposten",
                title=item.name,
                subtitle=" · ".join(parts),
                # Die Seite Budgetposten öffnet den Posten über seine Nummer.
                link=f"/budget/posten?suche={quote(number, safe='')}",
            )
        )
    return sorted(hits, key=lambda hit: ctx.rank(hit.title))


def _contract_hits(ctx: SearchContext) -> list[SearchHit]:
    """Verträge nach Titel, Vertragsnummer, Notiz, Partner und Rechnungssteller."""
    invoicer = aliased(BudgetPartner)
    rows = ctx.db.execute(
        select(BudgetContract, BudgetPartner.name)
        .join(BudgetPartner, BudgetPartner.id == BudgetContract.partner_id)
        .outerjoin(invoicer, invoicer.id == BudgetContract.invoicer_id)
        .where(
            ctx.where(
                BudgetContract.title,
                BudgetContract.number,
                BudgetContract.note,
                BudgetPartner.name,
                invoicer.name,
            )
        )
        .order_by(
            ctx.order(BudgetContract.title), func.lower(BudgetContract.title), BudgetContract.id
        )
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Vertrag",
            title=contract.title,
            subtitle=f"{partner} · Nr. {contract.number}" if contract.number else partner,
            link=f"/budget/vertraege/{contract.id}",
        )
        for contract, partner in rows
    ]


def _invoice_hits(ctx: SearchContext) -> list[SearchHit]:
    """Rechnungen nach interner und externer Nummer, Rechnungssteller und Text der Positionen."""
    lines = (
        select(
            func.coalesce(
                func.string_agg(
                    func.concat_ws(" ", BudgetInvoiceLine.description, BudgetItem.name), " "
                ),
                "",
                type_=String,
            )
        )
        .select_from(BudgetInvoiceLine)
        .join(BudgetItem, BudgetItem.id == BudgetInvoiceLine.item_id)
        .where(BudgetInvoiceLine.invoice_id == BudgetInvoice.id)
        .scalar_subquery()
    )
    rows = ctx.db.execute(
        select(BudgetInvoice, BudgetPartner.name)
        .join(BudgetPartner, BudgetPartner.id == BudgetInvoice.invoicer_id)
        .where(
            ctx.where(
                BudgetInvoice.internal_number, BudgetInvoice.number, BudgetPartner.name, lines
            )
        )
        .order_by(
            ctx.order(BudgetInvoice.internal_number),
            ctx.order(BudgetInvoice.number),
            BudgetInvoice.invoice_date.desc(),
            BudgetInvoice.id.desc(),
        )
        .limit(FETCH_PER_KIND)
    ).all()
    hits = []
    for invoice, partner in rows:
        parts = [f"vom {invoice.invoice_date:%d.%m.%Y}"]
        if invoice.internal_number and invoice.number:
            parts.append(f"extern {invoice.number}")
        if invoice.status != "gebucht":
            parts.append("zu prüfen")
        hits.append(
            SearchHit(
                module=MODULE,
                kind="Rechnung",
                title=f"{invoice.label} · {partner}" if invoice.label else partner,
                subtitle=" · ".join(parts),
                link=f"/budget/rechnungen/{invoice.id}",
            )
        )
    return hits


def _partner_hits(ctx: SearchContext) -> list[SearchHit]:
    """Partner nach Name, Kundennummer und Notiz."""
    rows = ctx.db.scalars(
        select(BudgetPartner)
        .where(ctx.where(BudgetPartner.name, BudgetPartner.customer_number, BudgetPartner.note))
        .order_by(ctx.order(BudgetPartner.name), func.lower(BudgetPartner.name), BudgetPartner.id)
        .limit(FETCH_PER_KIND)
    )
    return [
        SearchHit(
            module=MODULE,
            kind="Partner",
            title=row.name,
            subtitle=f"Kundennummer {row.customer_number}" if row.customer_number else None,
            link=f"/budget/partner/{row.id}",
        )
        for row in rows
    ]


def _account_hits(ctx: SearchContext) -> list[SearchHit]:
    """Konten nach Nummer und Name."""
    rows = ctx.db.scalars(
        select(BudgetAccount)
        .where(ctx.where(BudgetAccount.number, BudgetAccount.name))
        .order_by(ctx.order(BudgetAccount.number), ctx.order(BudgetAccount.name))
        .order_by(BudgetAccount.number, BudgetAccount.id)
        .limit(FETCH_PER_KIND)
    )
    return [
        SearchHit(
            module=MODULE,
            kind="Konto",
            title=f"{row.number} {row.name}",
            link=f"/budget/konten?auswahl={row.id}",
        )
        for row in rows
    ]


def _contact_hits(ctx: SearchContext) -> list[SearchHit]:
    """Ansprechpartner (personenbezogen, daher nicht für Leser); führt zum Partner."""
    rows = ctx.db.execute(
        select(BudgetContact, BudgetPartner)
        .join(BudgetPartner, BudgetPartner.id == BudgetContact.partner_id)
        .order_by(BudgetContact.active.desc(), BudgetContact.name, BudgetContact.id)
    ).all()
    hits: list[SearchHit] = []
    for contact, partner in rows:
        if not ctx.found((contact.name, contact.email, contact.function)):
            continue
        parts = [partner.name]
        if contact.function:
            parts.append(contact.function)
        if not contact.active:
            parts.append("früher")
        hits.append(
            SearchHit(
                module=MODULE,
                kind="Ansprechpartner",
                title=contact.name,
                subtitle=" · ".join(parts),
                link=f"/budget/partner/{partner.id}",
            )
        )
    return sorted(hits, key=lambda hit: ctx.rank(hit.title))
