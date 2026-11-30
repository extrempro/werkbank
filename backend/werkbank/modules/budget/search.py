"""Suche im Modul IT-Budget: Budgetposten nach Nummer, Name, Hinweis und Tag; für Budget-
Bearbeiter und -Verwaltung auch Ansprechpartner nach Name, E-Mail und Funktion."""

from urllib.parse import quote

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.roles import Role
from werkbank.core.search import SearchHit
from werkbank.core.sessions import CurrentUser
from werkbank.modules.budget.models import (
    BudgetAccount,
    BudgetContact,
    BudgetItem,
    BudgetPartner,
)
from werkbank.modules.budget.numbers import item_number

MODULE = "IT-Budget"
MAX_ITEMS = 8
MAX_CONTACTS = 5


def budget_search(db: Session, user: CurrentUser, query: str) -> list[SearchHit]:
    """Budgetposten, deren Nummer, Name, Hinweis oder Tag den Suchtext enthält.

    Nur für Budget-Rollen.
    """
    if not user.has_any_role(Role.BUDGET_READER, Role.BUDGET_EDITOR, Role.BUDGET_MANAGER):
        return []
    needle = query.casefold()
    rows = db.execute(
        select(BudgetItem, BudgetAccount)
        .join(BudgetAccount, BudgetAccount.id == BudgetItem.account_id)
        .order_by(BudgetItem.active.desc(), BudgetItem.name, BudgetItem.id)
    ).all()
    hits: list[SearchHit] = []
    for item, account in rows:
        number = item_number(item.number_year, item.number_seq)
        tags = [tag for tag in item.tags if needle in tag.casefold()]
        if (
            not tags
            and needle not in number.casefold()
            and needle not in item.name.casefold()
            and needle not in item.note.casefold()
        ):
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
        if len(hits) == MAX_ITEMS:
            break
    if user.has_any_role(Role.BUDGET_EDITOR, Role.BUDGET_MANAGER):
        hits.extend(_contact_hits(db, needle))
    return hits


def _contact_hits(db: Session, needle: str) -> list[SearchHit]:
    """Ansprechpartner (personenbezogen, daher nicht für Leser); führt zum Partner."""
    rows = db.execute(
        select(BudgetContact, BudgetPartner)
        .join(BudgetPartner, BudgetPartner.id == BudgetContact.partner_id)
        .order_by(BudgetContact.active.desc(), BudgetContact.name, BudgetContact.id)
    ).all()
    hits: list[SearchHit] = []
    for contact, partner in rows:
        if not any(
            needle in value.casefold() for value in (contact.name, contact.email, contact.function)
        ):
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
        if len(hits) == MAX_CONTACTS:
            break
    return hits
