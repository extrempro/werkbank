"""Jahresplanung des IT-Budgets: Plan je Budgetposten berechnen, abweichend planen, festschreiben.

Der Plan eines Postens in einem Geschäftsjahr ergibt sich aus seinem Vertrag (Zahlungen im
Jahr, nach den Anteilen am Vertrag) oder, ohne Vertrag, aus dem Betrag am Posten. Abweichend
geplante Beträge stehen mit Grund in ``budget_plan_values``. Mit dem Festschreiben (Rahmen
bewilligt) wird der Plan jedes Postens als feste Zahl gespeichert; danach gilt er überall als
Plan des Jahrs und folgt keiner Änderung an Verträgen oder Posten mehr.
"""

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.budget.contracts import cost_end, due_dates, split_cents
from werkbank.modules.budget.models import (
    BudgetContract,
    BudgetContractItem,
    BudgetFrame,
    BudgetItem,
    BudgetPlanValue,
)
from werkbank.modules.budget.plan import (
    PLAN_FIX,
    PLAN_PLANNED,
    PlanBook,
    expected_in,
    plan_type_in,
    runs_in,
)
from werkbank.modules.budget.settings import fiscal_year_range
from werkbank.modules.budget.statistics import contract_weights

# Gründe, warum sich ein Plan nicht berechnen lässt
PROBLEM_CONTRACT_AMOUNT = "Vertrag ohne Betrag"
PROBLEM_CONTRACT_NO_PAYMENT = "Vertrag hat im Geschäftsjahr keine Zahlung"
PROBLEM_ITEM_AMOUNT = "Posten ohne Betrag"
PROBLEM_AFTER_FREEZE = "Nach dem Festschreiben dazugekommen, ohne Plan in diesem Jahr"


def load_plan_book(db: Session, years: list[int], start_month: int) -> PlanBook:
    """Plan der Jahre: festgeschrieben, wo der Rahmen bewilligt ist, sonst aus der Jahresplanung."""
    frozen_years = set(
        db.scalars(
            select(BudgetFrame.year).where(
                BudgetFrame.approved_at.is_not(None), BudgetFrame.year.in_(years)
            )
        ).all()
    )
    book = PlanBook(frozen={year: {} for year in frozen_years})
    for year in set(years) - frozen_years:
        book.computed[year] = {
            line.item.id: line.plan_cents for line in plan_lines(db, year, start_month)
        }
    if not frozen_years:
        return book
    for row in db.scalars(
        select(BudgetPlanValue).where(
            BudgetPlanValue.year.in_(frozen_years), BudgetPlanValue.frozen_cents.is_not(None)
        )
    ).all():
        book.frozen[row.year][row.item_id] = row.frozen_cents or 0
        if row.frozen_kind is not None:
            book.frozen_kinds.setdefault(row.year, {})[row.item_id] = row.frozen_kind
    return book


@dataclass
class PlanLine:
    """Ein Budgetposten in der Jahresplanung."""

    item: BudgetItem
    # fix oder geplant (in diesem Jahr)
    kind: str
    # Berechneter Plan und wie er zustande kommt
    calc_cents: int
    source: str
    payments: int | None = None
    payment_cents: int | None = None
    share_bp: int | None = None
    contract_id: int | None = None
    contract_title: str | None = None
    ends_in_year: bool = False
    problem: str | None = None
    # Abweichend geplant (mit Grund) und festgeschrieben
    hand_cents: int | None = None
    reason: str = ""
    frozen_cents: int | None = None
    # Das Jahr ist festgeschrieben: ohne festen Wert gibt es keinen Plan
    frozen_year: bool = False

    @property
    def plan_cents(self) -> int:
        if self.frozen_cents is not None:
            return self.frozen_cents
        if self.frozen_year:
            return 0
        if self.hand_cents is not None:
            return self.hand_cents
        return self.calc_cents


SOURCE_CONTRACT = "vertrag"
SOURCE_ITEM = "posten"


def plan_lines(db: Session, year: int, start_month: int) -> list[PlanLine]:
    """Alle aktiven Posten mit Plan im Geschäftsjahr: Fixkosten und geplant zusätzlich.

    Fixkosten mit Vertrag rechnen sich aus dessen Zahlungen im Jahr (nach Anteilen), alles
    andere aus dem Betrag am Posten.
    """
    first, last = fiscal_year_range(year, start_month)
    frozen_year = (
        db.scalar(select(BudgetFrame.approved_at).where(BudgetFrame.year == year)) is not None
    )
    values = {
        row.item_id: row
        for row in db.scalars(select(BudgetPlanValue).where(BudgetPlanValue.year == year)).all()
    }
    all_items = db.scalars(select(BudgetItem)).all()
    # Im festgeschriebenen Jahr bleiben Posten mit festem Plan stehen, auch stillgelegte
    items = [
        item
        for item in all_items
        if item.active
        or (frozen_year and item.id in values and values[item.id].frozen_cents is not None)
    ]
    by_id = {item.id: item for item in items}
    links: dict[int, list[tuple[BudgetItem, int | None]]] = {}
    contract_of: dict[int, int] = {}
    for entry in db.scalars(select(BudgetContractItem)).all():
        item = by_id.get(entry.item_id)
        if item is None:
            continue
        links.setdefault(entry.contract_id, []).append((item, entry.share_bp))
        contract_of[entry.item_id] = entry.contract_id
    contracts = {row.id: row for row in db.scalars(select(BudgetContract)).all()}
    lines: list[PlanLine] = []
    for item in items:
        value = values.get(item.id)
        fixed = frozen_year and value is not None and value.frozen_cents is not None
        if fixed and value is not None and value.frozen_kind is not None:
            kind = value.frozen_kind
        else:
            if not runs_in(item, year):
                continue
            kind = plan_type_in(item, year)
        if kind not in (PLAN_FIX, PLAN_PLANNED):
            continue
        contract_id = contract_of.get(item.id)
        contract = contracts.get(contract_id) if contract_id is not None else None
        # Fixkosten rechnen sich aus dem Vertrag; geplant zusätzlich bleibt beim Betrag am Posten
        if contract is not None and kind == PLAN_FIX:
            line = _contract_line(item, kind, contract, links[contract.id], year, first, last)
        else:
            amount = expected_in(item, year) or 0
            line = PlanLine(
                item=item,
                kind=kind,
                calc_cents=amount,
                source=SOURCE_ITEM,
                problem=PROBLEM_ITEM_AMOUNT if amount == 0 else None,
            )
        line.frozen_year = frozen_year
        if value is not None:
            line.hand_cents = value.hand_cents
            line.reason = value.reason
            line.frozen_cents = value.frozen_cents if frozen_year else None
        if frozen_year and line.frozen_cents is None:
            line.problem = PROBLEM_AFTER_FREEZE
        lines.append(line)
    return lines


def _contract_line(
    item: BudgetItem,
    kind: str,
    contract: BudgetContract,
    links: list[tuple[BudgetItem, int | None]],
    year: int,
    first: object,
    last: object,
) -> PlanLine:
    days = due_dates(contract, first, last)  # type: ignore[arg-type]
    total = contract.amount_cents * len(days)
    weights = contract_weights(links, year)
    share = split_cents(10_000, weights).get(item.id, 0) if len(weights) > 1 else None
    part = split_cents(total, weights).get(item.id, 0) if weights else total
    end = cost_end(contract)
    problem: str | None = None
    if contract.amount_cents == 0:
        problem = PROBLEM_CONTRACT_AMOUNT
    elif not days:
        problem = PROBLEM_CONTRACT_NO_PAYMENT
    return PlanLine(
        item=item,
        kind=kind,
        calc_cents=part,
        source=SOURCE_CONTRACT,
        payments=len(days),
        payment_cents=contract.amount_cents,
        share_bp=share,
        contract_id=contract.id,
        contract_title=contract.title,
        ends_in_year=end is not None and first <= end < last,  # type: ignore[operator]
        problem=problem,
    )
