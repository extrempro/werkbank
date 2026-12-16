"""Erwartete Kosten, Status und Prognose eines Budgetpostens je Geschäftsjahr."""

from dataclasses import dataclass, field
from typing import Literal

from werkbank.modules.budget.models import BudgetItem

ITEM_OPEN = "offen"
ITEM_INVOICED = "rechnung"
ITEM_CLOSED = "abgeschlossen"


def runs_in(item: BudgetItem, year: int) -> bool:
    """Ob der Posten in diesem Geschäftsjahr läuft (Laufzeit ohne Ende: bis auf Weiteres)."""
    return item.start_year <= year and (item.end_year is None or year <= item.end_year)


def expected_in(item: BudgetItem, year: int) -> int | None:
    """Erwartete Kosten im Geschäftsjahr; None, wenn der Posten in dem Jahr nicht läuft."""
    return item.amount_cents if runs_in(item, year) else None


def plan_in(item: BudgetItem, year: int) -> int | None:
    """Geplante Kosten im Geschäftsjahr: wie erwartet, aber Ungeplantes hat keinen Plan."""
    if plan_type_in(item, year) == PLAN_UNPLANNED:
        return None
    return expected_in(item, year)


@dataclass
class YearLines:
    """Was die Rechnungspositionen eines Postens in einem Geschäftsjahr ergeben."""

    # Summe der gebuchten Positionen (brutto)
    actual_cents: int = 0
    # Ob es überhaupt eine Position gibt, gebucht oder nicht
    invoiced: bool = False
    # Ob der Posten abgeschlossen ist (durch eine Position oder von Hand)
    closed: bool = False
    # Wodurch: eine gebuchte Position mit „schließt ab“ bzw. „Abschließen“ am Posten
    closed_by_invoice: bool = False
    closed_by_hand: bool = False


def item_status(item: BudgetItem, year: int, lines: YearLines | None) -> str | None:
    """offen, rechnung (Rechnung liegt vor) oder abgeschlossen; None ohne Laufzeit und Rechnung."""
    if lines is not None and lines.closed:
        return ITEM_CLOSED
    if lines is not None and lines.invoiced:
        return ITEM_INVOICED
    return ITEM_OPEN if runs_in(item, year) else None


def forecast(expected: int | None, actual: int, closed: bool) -> int:
    """Prognose: abgeschlossen das Ist, sonst das Höhere aus erwarteten Kosten und Ist."""
    if closed:
        return actual
    return max(expected or 0, actual)


# Planart eines Budgetpostens
PLAN_FIX = "fix"
PLAN_PLANNED = "geplant"
PLAN_UNPLANNED = "ungeplant"
PLAN_TYPES = (PLAN_FIX, PLAN_PLANNED, PLAN_UNPLANNED)
PlanType = Literal["fix", "geplant", "ungeplant"]
PLAN_LABELS = {
    PLAN_FIX: "Fixkosten",
    PLAN_PLANNED: "Geplant zusätzlich",
    PLAN_UNPLANNED: "Ungeplant",
}


def suggest_plan_type(
    start_year: int, end_year: int | None, has_contract: bool, current_year: int
) -> str:
    """Vorschlag beim Anlegen: Vertrag oder mehrjährig → Fixkosten; für ein künftiges
    Geschäftsjahr → geplant zusätzlich; sonst (im laufenden oder einem vergangenen Jahr
    neu) → ungeplant."""
    if has_contract or end_year is None or end_year > start_year:
        return PLAN_FIX
    if start_year > current_year:
        return PLAN_PLANNED
    return PLAN_UNPLANNED


def plan_type_in(item: BudgetItem, year: int) -> str:
    """Planart in einem Geschäftsjahr: Läuft ein Posten über sein erstes Jahr hinaus weiter,
    gehört er danach zu den Fixkosten, auch wenn er geplant oder ungeplant begonnen hat."""
    if year > item.start_year:
        return PLAN_FIX
    return item.plan_type


@dataclass
class PlanBook:
    """Festgeschriebene Pläne je Geschäftsjahr; für andere Jahre gilt der Plan der Posten."""

    frozen: dict[int, dict[int, int]] = field(default_factory=dict)
    # Planart beim Festschreiben je Jahr und Posten
    frozen_kinds: dict[int, dict[int, str]] = field(default_factory=dict)
    # Plan aus der Jahresplanung (Vertrag, abweichend geplant) für nicht festgeschriebene Jahre
    computed: dict[int, dict[int, int]] = field(default_factory=dict)

    def plan(self, item: BudgetItem, year: int) -> int | None:
        """Plan eines Postens: festgeschrieben, sonst aus der Jahresplanung, sonst wie `plan_in`.

        In einem festgeschriebenen Jahr hat ein Posten, der erst danach dazukam, keinen Plan.
        """
        if year in self.frozen:
            return self.frozen[year].get(item.id)
        planned = self.computed.get(year, {}).get(item.id)
        return planned if planned is not None else plan_in(item, year)

    def basis(self, item: BudgetItem, year: int) -> int | None:
        """Grundlage für „Erwartet“: der Plan, sonst die erwarteten Kosten des Postens."""
        planned = self.plan(item, year)
        return planned if planned is not None else expected_in(item, year)

    def in_frozen(self, item: BudgetItem, year: int) -> bool:
        """Steht der Posten im festgeschriebenen Plan des Jahrs?"""
        return item.id in self.frozen.get(year, {})

    def kind(self, item: BudgetItem, year: int) -> str:
        """Planart im Jahr; im festgeschriebenen Jahr die beim Festschreiben."""
        frozen = self.frozen_kinds.get(year, {}).get(item.id)
        return frozen if frozen is not None else plan_type_in(item, year)
