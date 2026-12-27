"""Suche im Modul IT-Budget: Budgetposten nach Nummer, Name, Hinweis und Tag; für Budget-
Bearbeiter und -Verwaltung auch Ansprechpartner nach Name, E-Mail und Funktion."""

from urllib.parse import quote

from sqlalchemy import select

from werkbank.core.roles import Role
from werkbank.core.search import SearchContext, SearchHit
from werkbank.modules.budget.models import (
    BudgetAccount,
    BudgetContact,
    BudgetItem,
    BudgetPartner,
)
from werkbank.modules.budget.numbers import item_number

MODULE = "IT-Budget"


def budget_search(ctx: SearchContext) -> list[SearchHit]:
    """Budgetposten, deren Nummer, Name, Hinweis oder Tags alle Wörter enthalten.

    Nur für Budget-Rollen.
    """
    if not ctx.user.has_any_role(Role.BUDGET_READER, Role.BUDGET_EDITOR, Role.BUDGET_MANAGER):
        return []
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
    hits.sort(key=lambda hit: ctx.rank(hit.title))
    if ctx.user.has_any_role(Role.BUDGET_EDITOR, Role.BUDGET_MANAGER):
        hits.extend(_contact_hits(ctx))
    return hits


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
