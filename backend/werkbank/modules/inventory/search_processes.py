"""Suche in den Abläufen des IT-Bestands: Verleih, Ausgabe, Rückgabe, Eintritte und Austritte."""

from collections.abc import Iterable
from typing import Any

from sqlalchemy import String, func, select

from werkbank.core.roles import Role
from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.inventory.entries_api import visible_entries
from werkbank.modules.inventory.exits_api import visible_exits
from werkbank.modules.inventory.models import (
    InventoryHardware,
    InventoryIssue,
    InventoryIssueItem,
    InventoryLoan,
    InventoryLoanItem,
    InventoryReturn,
    InventoryReturnItem,
)

MODULE = "IT-Bestand"
ISSUE_STATES = {
    "vorbereitung": "in Vorbereitung",
    "bereit": "bereit",
    "uebergeben": "übergeben",
    "abgebrochen": "abgebrochen",
}
PROCESS_STATES = {
    "offen": "offen",
    "abgeschlossen": "abgeschlossen",
    "abgesagt": "abgesagt",
    "entfallen": "entfallen",
    "kein_austritt": "kein Austritt",
    "wieder_aktiv": "wieder aktiv",
}


def processes_search(ctx: SearchContext) -> list[SearchHit]:
    """Jeder Teil mit den Rechten seiner Seite: Eintritte und Austritte sehen auch
    Lizenzverwaltung und Software, soweit ihr Bereich darin vorkommt."""
    hits: list[SearchHit] = []
    if ctx.user.has_any_role(Role.INVENTORY_READER, Role.INVENTORY_EDITOR):
        hits += [*_issues(ctx), *_returns(ctx), *_loans(ctx)]
    return [*hits, *_entries(ctx), *_exits(ctx)]


def _devices(link: Any, item: Any) -> Any:
    """Name, Hostname, Seriennummer und Inventurnummer aller Geräte eines Vorgangs als ein Text."""
    text = func.concat_ws(
        " ",
        InventoryHardware.name,
        InventoryHardware.hostname,
        InventoryHardware.serial,
        InventoryHardware.inventory_no,
        type_=String,
    )
    return (
        select(func.coalesce(func.string_agg(text, " "), "", type_=String))
        .select_from(item)
        .join(InventoryHardware, InventoryHardware.id == item.hardware_id)
        .where(link)
        .scalar_subquery()
    )


def _hit(kind: str, title: str, state: str, link: str) -> SearchHit:
    return SearchHit(module=MODULE, kind=kind, title=title, subtitle=state or None, link=link)


def _issues(ctx: SearchContext) -> list[SearchHit]:
    row = InventoryIssue
    devices = _devices(InventoryIssueItem.issue_id == row.id, InventoryIssueItem)
    found = ctx.db.scalars(
        select(row)
        .where(ctx.where(row.number, row.person_name, row.person_upn, devices))
        .order_by(ctx.order(row.number), ctx.order(row.person_name), row.id.desc())
        .limit(FETCH_PER_KIND)
    )
    return [
        _hit(
            "Ausgabe",
            f"{item.number} · {item.person_name}",
            ISSUE_STATES.get(item.state, item.state),
            f"/bestand/ausgaben/{item.id}",
        )
        for item in found
    ]


def _returns(ctx: SearchContext) -> list[SearchHit]:
    row = InventoryReturn
    devices = _devices(InventoryReturnItem.return_id == row.id, InventoryReturnItem)
    found = ctx.db.scalars(
        select(row)
        .where(ctx.where(row.number, row.person_name, devices))
        .order_by(ctx.order(row.number), ctx.order(row.person_name), row.id.desc())
        .limit(FETCH_PER_KIND)
    )
    return [
        _hit(
            "Rückgabe",
            f"{item.number} · {item.person_name}",
            PROCESS_STATES.get(item.state, item.state),
            f"/bestand/rueckgaben/{item.id}",
        )
        for item in found
    ]


def _loans(ctx: SearchContext) -> list[SearchHit]:
    row = InventoryLoan
    devices = _devices(InventoryLoanItem.loan_id == row.id, InventoryLoanItem)
    found = ctx.db.scalars(
        select(row)
        .where(ctx.where(row.number, row.person_name, row.person_upn, row.note, devices))
        .order_by(ctx.order(row.number), ctx.order(row.person_name), row.id.desc())
        .limit(FETCH_PER_KIND)
    )
    return [
        _hit(
            "Verleih",
            f"{item.number} · {item.person_name}",
            f"zurück am {item.returned_on:%d.%m.%Y}"
            if item.returned_on
            else f"fällig am {item.due_on:%d.%m.%Y}",
            f"/bestand/verleih/{item.id}",
        )
        for item in found
    ]


def _best(ctx: SearchContext, rows: Iterable[tuple[str, SearchHit]]) -> list[SearchHit]:
    """Treffer nach dem Namen der Person geordnet, bis zur Grenze."""
    ordered = sorted(rows, key=lambda row: ctx.rank(row[0]))
    return [hit for _, hit in ordered[:FETCH_PER_KIND]]


def _entries(ctx: SearchContext) -> list[SearchHit]:
    rows = []
    for entry in visible_entries(ctx.db, ctx.user):
        name = f"{entry.first_name} {entry.last_name}"
        if ctx.found((name, entry.person_upn, entry.lead_name, entry.template_name, entry.number)):
            state = PROCESS_STATES.get(entry.state, entry.state)
            text = f"{entry.number} · erster Tag {entry.first_day:%d.%m.%Y} · {state}"
            link = f"/bestand/eintritte?auswahl={entry.id}"
            rows.append((name, _hit("Eintritt", name, text, link)))
    return _best(ctx, rows)


def _exits(ctx: SearchContext) -> list[SearchHit]:
    return _best(
        ctx,
        (
            (
                row.person_name,
                _hit(
                    "Austritt",
                    row.person_name or row.person_upn or "ohne Namen",
                    PROCESS_STATES.get(row.state, row.state),
                    f"/bestand/austritte?auswahl={row.id}",
                ),
            )
            for row in visible_exits(ctx.db, ctx.user)
            if ctx.found((row.person_name, row.person_upn))
        ),
    )
