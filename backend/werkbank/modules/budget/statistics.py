"""Statistik des IT-Budgets: Überblick eines Geschäftsjahrs und Vergleich über mehrere Jahre.

Plan sind die erwarteten Kosten der Budgetposten (je Geschäftsjahr, ohne Monat), Ist sind
gebuchte Rechnungspositionen nach Rechnungsdatum. Alle Beträge sind brutto.
"""

from dataclasses import dataclass, field
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.budget.contracts import (
    NOTICE_WARN_DAYS,
    expected_cents,
    is_running,
    item_weights,
    notice_deadline,
    split_cents,
    yearly_cents,
)
from werkbank.modules.budget.models import (
    BudgetContract,
    BudgetContractItem,
    BudgetInvoice,
    BudgetInvoiceLine,
    BudgetItem,
    BudgetPartner,
)
from werkbank.modules.budget.plan import (
    PLAN_FIX,
    PLAN_PLANNED,
    PLAN_TYPES,
    PLAN_UNPLANNED,
    PlanBook,
    YearLines,
    runs_in,
)
from werkbank.modules.budget.settings import fiscal_year_of, fiscal_year_range

BOOKED = "gebucht"
# Verträge, deren Kündigungstermin in so vielen Tagen erreicht ist, zählen als „bald kündbar“;
# dieselbe Frist wie bei Aufgabe, Filter und Kennzeichen am Vertrag.
CONTRACT_SOON_DAYS = NOTICE_WARN_DAYS
# So viele nächste Kündigungstermine zeigt der Überblick.
CONTRACT_NEXT = 3


def same_day_in(day: date, year: int) -> date:
    """Derselbe Tag in einem anderen Kalenderjahr; aus dem 29. Februar wird sonst der 28."""
    try:
        return day.replace(year=year)
    except ValueError:
        return day.replace(year=year, day=28)


def cutoff_for(today: date, current: int, year: int) -> date:
    """Stichtag in einem Geschäftsjahr: derselbe Tag wie heute, um die Jahre verschoben."""
    return same_day_in(today, today.year - (current - year))


def fiscal_month(day: date, start_month: int) -> int:
    """Monat im Geschäftsjahr, 0 für den ersten."""
    return (day.month - start_month) % 12


def elapsed_months(year: int, current: int, today: date, start_month: int) -> int:
    """Angefangene Monate des Geschäftsjahrs: 12 für vergangene, 0 für künftige."""
    if year < current:
        return 12
    if year > current:
        return 0
    return fiscal_month(today, start_month) + 1


@dataclass
class BookedLine:
    item_id: int
    invoicer_id: int
    invoice_date: date
    gross_cents: int


def booked_lines(db: Session, first: date, last: date) -> list[BookedLine]:
    """Gebuchte Rechnungspositionen mit Rechnungsdatum im Zeitraum."""
    rows = db.execute(
        select(
            BudgetInvoiceLine.item_id,
            BudgetInvoice.invoicer_id,
            BudgetInvoice.invoice_date,
            BudgetInvoiceLine.gross_cents,
        )
        .join(BudgetInvoice, BudgetInvoice.id == BudgetInvoiceLine.invoice_id)
        .where(BudgetInvoice.status == BOOKED, BudgetInvoice.invoice_date.between(first, last))
    ).all()
    return [BookedLine(*row) for row in rows]


@dataclass
class AccountYear:
    expected_cents: int = 0
    actual_cents: int = 0
    # Ist bis zum Stichtag; ohne Stichtag gleich dem Ist
    actual_to_date_cents: int = 0


@dataclass
class Comparison:
    """Plan und Ist je Konto und Geschäftsjahr."""

    years: list[int]
    cutoff: date | None
    accounts: dict[int, dict[int, AccountYear]] = field(default_factory=dict)


def compare_accounts(
    db: Session,
    items: list[BudgetItem],
    years: list[int],
    start_month: int,
    today: date,
    current: int,
    with_cutoff: bool,
    book: PlanBook | None = None,
) -> Comparison:
    """Plan und Ist je Konto über die Jahre; mit Stichtag zusätzlich das Ist bis dahin."""
    book = book or PlanBook()
    result = Comparison(years=years, cutoff=today if with_cutoff else None)
    if not years:
        return result
    for item in items:
        for year in years:
            amount = book.plan(item, year)
            if amount is not None:
                entry = result.accounts.setdefault(item.account_id, {}).setdefault(
                    year, AccountYear()
                )
                entry.expected_cents += amount
    account_of = {item.id: item.account_id for item in items}
    first = fiscal_year_range(years[0], start_month)[0]
    last = fiscal_year_range(years[-1], start_month)[1]
    for line in booked_lines(db, first, last):
        account = account_of.get(line.item_id)
        if account is None:
            continue
        year = fiscal_year_of(line.invoice_date, start_month)
        entry = result.accounts.setdefault(account, {}).setdefault(year, AccountYear())
        entry.actual_cents += line.gross_cents
        if not with_cutoff or line.invoice_date <= cutoff_for(today, current, year):
            entry.actual_to_date_cents += line.gross_cents
    return result


@dataclass
class TagYear:
    expected_cents: int = 0
    actual_cents: int = 0
    actual_to_date_cents: int = 0


def tag_years(
    db: Session,
    items: list[BudgetItem],
    years: list[int],
    start_month: int,
    today: date,
    current: int,
    book: PlanBook | None = None,
) -> dict[int, TagYear]:
    """Plan, Ist und Ist bis zum Stichtag der Posten je Geschäftsjahr."""
    book = book or PlanBook()
    out = {year: TagYear() for year in years}
    if not years or not items:
        return out
    for item in items:
        for year in years:
            amount = book.plan(item, year)
            if amount is not None:
                out[year].expected_cents += amount
    ids = {item.id for item in items}
    first = fiscal_year_range(years[0], start_month)[0]
    last = fiscal_year_range(years[-1], start_month)[1]
    for line in booked_lines(db, first, last):
        if line.item_id not in ids:
            continue
        year = fiscal_year_of(line.invoice_date, start_month)
        if year not in out:
            continue
        out[year].actual_cents += line.gross_cents
        if line.invoice_date <= cutoff_for(today, current, year):
            out[year].actual_to_date_cents += line.gross_cents
    return out


@dataclass
class YearSummary:
    expected_cents: int
    actual_cents: int
    # Ist je Monat des Geschäftsjahrs
    months: list[int]
    # Ist je Konto
    accounts_actual: dict[int, int]
    accounts_expected: dict[int, int]
    # Ist je Rechnungssteller
    partners: dict[int, int]


def summarize_year(
    db: Session,
    items: list[BudgetItem],
    year: int,
    start_month: int,
    book: PlanBook | None = None,
) -> YearSummary:
    """Plan, Ist, Ist je Monat, je Konto und je Rechnungssteller eines Geschäftsjahrs."""
    book = book or PlanBook()
    expected = 0
    accounts_expected: dict[int, int] = {}
    for item in items:
        amount = book.plan(item, year)
        if amount is not None:
            expected += amount
            accounts_expected[item.account_id] = accounts_expected.get(item.account_id, 0) + amount
    account_of = {item.id: item.account_id for item in items}
    months = [0] * 12
    accounts_actual: dict[int, int] = {}
    partners: dict[int, int] = {}
    first, last = fiscal_year_range(year, start_month)
    for line in booked_lines(db, first, last):
        months[fiscal_month(line.invoice_date, start_month)] += line.gross_cents
        account = account_of.get(line.item_id)
        if account is not None:
            accounts_actual[account] = accounts_actual.get(account, 0) + line.gross_cents
        partners[line.invoicer_id] = partners.get(line.invoicer_id, 0) + line.gross_cents
    return YearSummary(
        expected_cents=expected,
        actual_cents=sum(months),
        months=months,
        accounts_actual=accounts_actual,
        accounts_expected=accounts_expected,
        partners=partners,
    )


def actual_until(db: Session, year: int, start_month: int, until: date | None) -> int:
    """Ist eines Geschäftsjahrs, auf Wunsch nur bis zu einem Tag."""
    first, last = fiscal_year_range(year, start_month)
    if until is not None:
        last = min(last, until)
    if last < first:
        return 0
    return sum(line.gross_cents for line in booked_lines(db, first, last))


@dataclass
class ContractDeadline:
    contract: BudgetContract
    partner: str
    deadline: date
    yearly_cents: int | None


@dataclass
class ContractSummary:
    yearly_cents: int
    soon: int
    next: list[ContractDeadline]


def summarize_contracts(db: Session, today: date) -> ContractSummary:
    """Wiederkehrende Kosten laufender Verträge und die nächsten Kündigungstermine."""
    names = {row.id: row.name for row in db.scalars(select(BudgetPartner)).all()}
    total = 0
    upcoming: list[ContractDeadline] = []
    for contract in db.scalars(select(BudgetContract)).all():
        if not is_running(contract, today):
            continue
        cost = yearly_cents(contract)
        total += cost or 0
        deadline = notice_deadline(contract, today)
        if deadline is not None and deadline >= today:
            upcoming.append(
                ContractDeadline(contract, names.get(contract.partner_id, ""), deadline, cost)
            )
    upcoming.sort(key=lambda entry: (entry.deadline, entry.contract.title.lower()))
    soon = sum(1 for entry in upcoming if (entry.deadline - today).days <= CONTRACT_SOON_DAYS)
    return ContractSummary(yearly_cents=total, soon=soon, next=upcoming[:CONTRACT_NEXT])


@dataclass
class Projection:
    """Hochrechnung eines Geschäftsjahrs: was sicher kommt, zusätzlich zum gebuchten Ist.

    `pending` sind erfasste, noch nicht gebuchte Rechnungen (zu prüfen); `contracts` die Zahlungen
    laufender Verträge, die nach heute bis zum Ende des Jahrs fällig werden. Beides je Konto;
    Verträge ohne Budgetposten stehen unter `None`. Die Zahlungen eines Vertrags verteilen sich
    nach den Anteilen auf seine Posten, die im Jahr laufen (`contract_split`).
    """

    pending: dict[int, int] = field(default_factory=dict)
    # Rechnungen „zu prüfen“ je Budgetposten
    pending_items: dict[int, int] = field(default_factory=dict)
    contracts: dict[int | None, int] = field(default_factory=dict)
    # Offene Vertragszahlungen je Budgetposten (nach den Anteilen am Vertrag)
    contract_items: dict[int, int] = field(default_factory=dict)

    @property
    def pending_cents(self) -> int:
        return sum(self.pending.values())

    @property
    def contracts_cents(self) -> int:
        return sum(self.contracts.values())


def project_year(
    db: Session, items: list[BudgetItem], year: int, start_month: int, today: date
) -> Projection:
    """Noch zu buchende Rechnungen und offene Vertragszahlungen eines Geschäftsjahrs je Konto."""
    out = Projection()
    first, last = fiscal_year_range(year, start_month)
    account_of = {item.id: item.account_id for item in items}
    rows = db.execute(
        select(BudgetInvoiceLine.item_id, BudgetInvoiceLine.gross_cents)
        .join(BudgetInvoice, BudgetInvoice.id == BudgetInvoiceLine.invoice_id)
        .where(BudgetInvoice.status != BOOKED, BudgetInvoice.invoice_date.between(first, last))
    ).all()
    for item_id, cents in rows:
        account = account_of.get(item_id)
        if account is not None:
            out.pending[account] = out.pending.get(account, 0) + cents
            out.pending_items[item_id] = out.pending_items.get(item_id, 0) + cents
    # Nur, was nach heute noch fällig wird; vergangene Jahre haben keine offenen Zahlungen.
    start = max(first, today + timedelta(days=1))
    if start > last:
        return out
    by_id = {item.id: item for item in items}
    linked: dict[int, list[tuple[BudgetItem, int | None]]] = {}
    for entry in db.scalars(select(BudgetContractItem)).all():
        item = by_id.get(entry.item_id)
        if item is not None:
            linked.setdefault(entry.contract_id, []).append((item, entry.share_bp))
    for contract in db.scalars(select(BudgetContract)).all():
        cents = expected_cents(contract, start, last)
        if not cents:
            continue
        parts = contract_split(cents, linked.get(contract.id, []), year)
        if not parts:
            out.contracts[None] = out.contracts.get(None, 0) + cents
            continue
        for item_id, part in parts.items():
            account = account_of[item_id]
            out.contracts[account] = out.contracts.get(account, 0) + part
            out.contract_items[item_id] = out.contract_items.get(item_id, 0) + part
    return out


def contract_split(
    cents: int, links: list[tuple[BudgetItem, int | None]], year: int
) -> dict[int, int]:
    """Verteilt Zahlungen eines Vertrags im Geschäftsjahr auf seine Posten.

    Zählen die Posten, die im Jahr laufen; läuft keiner, alle. Eigene Anteile gelten, wenn alle
    diese Posten einen haben, sonst die Beträge der Posten. Ohne Posten: leer.
    """
    return split_cents(cents, contract_weights(links, year))


def contract_weights(links: list[tuple[BudgetItem, int | None]], year: int) -> dict[int, int]:
    """Gewichte der Posten eines Vertrags im Geschäftsjahr: nur Posten, die darin laufen
    (läuft keiner, alle); eigene Anteile, wenn alle diese Posten einen haben, sonst Beträge.
    Dieselbe Regel gilt für die Anzeige der Anteile und die Hochrechnung."""
    running = [(item, share) for item, share in links if runs_in(item, year)] or links
    return item_weights([(item.id, share, item.amount_cents) for item, share in running])


@dataclass
class PlanTypeYear:
    """Plan, Ist und Erwartet der Posten einer Planart in einem Geschäftsjahr."""

    plan_cents: int = 0
    actual_cents: int = 0
    expected_cents: int = 0
    items: int = 0


@dataclass
class PlanStatus:
    """Planung und Ist eines Geschäftsjahrs nach Planart.

    Erwartet je Posten: abgeschlossen das Sichere (gebucht + zu prüfen + offene
    Vertragszahlungen), sonst das Höhere aus Plan und Sicherem. Vertragszahlungen sind Teil des
    Plans und zählen so nicht doppelt. Verträge ohne Budgetposten zählen nur in der Summe.
    """

    types: dict[str, PlanTypeYear]
    loose_contracts_cents: int
    expected_items: dict[int, int]

    @property
    def planned_cents(self) -> int:
        """Geplant: Fixkosten und geplant zusätzlich (Ungeplantes hat keinen Plan)."""
        return self.types[PLAN_FIX].plan_cents + self.types[PLAN_PLANNED].plan_cents

    @property
    def expected_cents(self) -> int:
        return sum(entry.expected_cents for entry in self.types.values()) + (
            self.loose_contracts_cents
        )

    @property
    def actual_cents(self) -> int:
        return sum(entry.actual_cents for entry in self.types.values())


def item_expected(plan: int | None, actual: int, pending: int, contract: int, closed: bool) -> int:
    """Erwartete Kosten eines Postens im Geschäftsjahr (siehe PlanStatus)."""
    sure = actual + pending + contract
    return sure if closed else max(plan or 0, sure)


def plan_status(
    items: list[BudgetItem],
    year: int,
    lines: dict[tuple[int, int], YearLines],
    projection: Projection,
    book: PlanBook | None = None,
) -> PlanStatus:
    """Plan, Ist und Erwartet je Planart; Posten zählen, solange sie aktiv im Jahr laufen
    oder im Jahr Rechnungen oder offene Vertragszahlungen haben."""
    book = book or PlanBook()
    types = {kind: PlanTypeYear() for kind in PLAN_TYPES}
    expected_items: dict[int, int] = {}
    for item in items:
        year_lines = lines.get((item.id, year))
        actual = year_lines.actual_cents if year_lines else 0
        pending = projection.pending_items.get(item.id, 0)
        contract = projection.contract_items.get(item.id, 0)
        running = runs_in(item, year)
        frozen = book.in_frozen(item, year)
        active = (
            (running and item.active) or year_lines is not None or pending or contract or frozen
        )
        if not active:
            continue
        visible = item.active or year_lines is not None or frozen
        planned = book.plan(item, year) if visible else None
        basis = book.basis(item, year) if visible else None
        closed = bool(year_lines and year_lines.closed)
        value = item_expected(basis, actual, pending, contract, closed)
        kind = book.kind(item, year)
        kind = kind if kind in types else PLAN_PLANNED
        entry = types[kind]
        if kind != PLAN_UNPLANNED:
            entry.plan_cents += planned or 0
        entry.actual_cents += actual
        entry.expected_cents += value
        entry.items += 1
        expected_items[item.id] = value
    return PlanStatus(
        types=types,
        loose_contracts_cents=projection.contracts.get(None, 0),
        expected_items=expected_items,
    )
