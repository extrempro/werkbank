"""Jahresplanung des IT-Budgets: Plan je Budgetposten berechnen und abweichend planen.

Der Plan eines Postens in einem Geschäftsjahr ergibt sich aus seinem Vertrag (Zahlungen im
Jahr, nach den Anteilen am Vertrag) oder, ohne Vertrag, aus dem Betrag am Posten. Abweichend
geplante Beträge stehen mit Grund in ``budget_plan_values``. Der Plan rechnet sich immer neu;
festgeschrieben wird nichts (der Rahmen ist ein fester Betrag ohne Bewilligung).
"""

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.budget.contracts import cost_end, due_dates, split_cents
from werkbank.modules.budget.models import (
    BudgetContract,
    BudgetContractItem,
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


def load_plan_book(db: Session, years: list[int], start_month: int) -> PlanBook:
    """Plan der Jahre aus der Jahresplanung."""
    book = PlanBook()
    for year in set(years):
        book.computed[year] = {
            line.item.id: line.plan_cents for line in plan_lines(db, year, start_month)
        }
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
    # Abweichend geplant (mit Grund)
    hand_cents: int | None = None
    reason: str = ""

    @property
    def plan_cents(self) -> int:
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
    values = {
        row.item_id: row
        for row in db.scalars(select(BudgetPlanValue).where(BudgetPlanValue.year == year)).all()
    }
    items = [item for item in db.scalars(select(BudgetItem)).all() if item.active]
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
        if value is not None:
            line.hand_cents = value.hand_cents
            line.reason = value.reason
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
