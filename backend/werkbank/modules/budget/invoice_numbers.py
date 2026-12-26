"""Interne und externe Rechnungsnummern: Schema, Pflicht, Doppelte.

Die interne Nummer vergibt die Buchhaltung. Sie ist Pflicht, eindeutig und folgt, wenn eins
eingestellt ist, einem Schema (Vorsatz, Jahr, laufende Nummer). Das Jahr darin wird bewusst nicht
mit dem Rechnungsdatum verglichen. Die externe Nummer steht auf dem Beleg und ist freiwillig.
Unveränderte Nummern älterer Rechnungen bleiben gültig, auch wenn sie nicht zum Schema passen.
"""

import re
from dataclasses import dataclass
from datetime import date
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.app_settings import get_setting
from werkbank.modules.budget.models import BudgetInvoice, BudgetPartner

FORMAT_KEY = "budget.invoice_number"
SEPARATORS = ("-", ".", "/", "")
YEAR_DIGITS = (0, 2, 4)
DIGITS_MIN = 3
DIGITS_MAX = 8
PREFIX_MAX = 10
EXAMPLE_COUNT = 131

# Sperre beim Speichern, damit zwei gleichzeitige Rechnungen nicht dieselbe Nummer bekommen.
# Eine eindeutige Spalte geht nicht: Ältere Rechnungen haben keine oder doppelte Nummern.
_LOCK_KEY = 0x42500002


@dataclass(frozen=True)
class NumberFormat:
    """Schema der internen Nummer, z. B. RE-27-00131."""

    prefix: str
    separator: str
    # Stellen des Jahrs: 0 (ohne), 2 oder 4
    year_digits: int
    # Stellen der laufenden Nummer, mit führenden Nullen
    digits: int

    def build(self, year: str, count: int) -> str:
        parts = [self.prefix, year if self.year_digits else "", f"{count:0{self.digits}d}"]
        return self.separator.join(part for part in parts if part)

    def example(self, today: date) -> str:
        return self.build(str(today.year)[-self.year_digits :], EXAMPLE_COUNT)

    def normalize(self, text: str) -> str | None:
        """Die Nummer in der Schreibweise des Schemas; None, wenn sie nicht passt."""
        parts = [
            re.escape(self.prefix),
            f"[0-9]{{{self.year_digits}}}" if self.year_digits else "",
            f"[0-9]{{{self.digits}}}",
        ]
        pattern = re.escape(self.separator).join(part for part in parts if part)
        if re.fullmatch(pattern, text, re.IGNORECASE) is None:
            return None
        return self.prefix + text[len(self.prefix) :]

    def suggest(self, text: str) -> str | None:
        """Was wohl gemeint war, z. B. „re 27 129“ → „RE-27-00129“; None, wenn das unklar ist."""
        rest = text.strip()
        if rest.casefold().startswith(self.prefix.casefold()):
            rest = rest[len(self.prefix) :]
        groups = re.findall(r"[0-9]+", rest)
        if len(groups) == 1 and self.year_digits:
            joined = groups[0]
            if len(joined) != self.year_digits + self.digits:
                return None
            groups = [joined[: self.year_digits], joined[self.year_digits :]]
        if len(groups) != (2 if self.year_digits else 1):
            return None
        count = groups[-1].lstrip("0") or "0"
        year = groups[0] if self.year_digits else ""
        if len(count) > self.digits or (self.year_digits and len(year) not in (2, 4)):
            return None
        if self.year_digits and len(year) != self.year_digits:
            year = f"20{year}" if self.year_digits == 4 else year[-2:]
        return self.build(year, int(count))


def load_number_format(db: Session) -> NumberFormat | None:
    """Das eingestellte Schema; None ohne Schema oder bei unbrauchbaren Werten."""
    data: Any = get_setting(db, FORMAT_KEY)
    if not isinstance(data, dict):
        return None
    prefix, separator = data.get("prefix"), data.get("separator")
    year_digits, digits = data.get("year_digits"), data.get("digits")
    if (
        not isinstance(prefix, str)
        or len(prefix) > PREFIX_MAX
        or separator not in SEPARATORS
        or year_digits not in YEAR_DIGITS
        or not isinstance(digits, int)
        or not DIGITS_MIN <= digits <= DIGITS_MAX
    ):
        return None
    return NumberFormat(prefix, separator, year_digits, digits)


@dataclass(frozen=True)
class NumberCheck:
    # Die Nummer, wie sie gespeichert wird
    value: str
    # Warum sie nicht geht; None: geht
    problem: str | None = None
    # Passende Schreibweise zum Übernehmen
    suggestion: str | None = None


def lock_numbers(db: Session) -> None:
    """Vor Prüfung und Speichern aufrufen; gilt bis zum Ende der Transaktion."""
    db.execute(select(func.pg_advisory_xact_lock(_LOCK_KEY)))


def _euro(cents: int) -> str:
    return f"{cents / 100:,.2f} €".replace(",", "X").replace(".", ",").replace("X", ".")


def _partner_name(db: Session, partner_id: int) -> str:
    partner = db.get(BudgetPartner, partner_id)
    return partner.name if partner else "unbekannt"


def check_internal(
    db: Session,
    number_format: NumberFormat | None,
    text: str,
    today: date,
    own: BudgetInvoice | None = None,
) -> NumberCheck:
    """Prüft die interne Nummer: vorhanden, passend zum Schema und noch frei."""
    if not text:
        return NumberCheck(text, "Trag die interne Rechnungsnummer ein.")
    if own is not None and text == own.internal_number:
        return NumberCheck(text)
    value = number_format.normalize(text) if number_format else text
    if number_format and value is None:
        return NumberCheck(
            text,
            f"Passt nicht zum Schema. So sieht sie aus: {number_format.example(today)}",
            number_format.suggest(text),
        )
    value = value or text
    query = select(BudgetInvoice).where(func.lower(BudgetInvoice.internal_number) == value.lower())
    if own is not None:
        query = query.where(BudgetInvoice.id != own.id)
    with db.no_autoflush:
        taken = db.scalars(query.limit(1)).first()
    if taken is not None:
        return NumberCheck(
            value,
            f"Die interne Nummer {value} ist schon vergeben: "
            f"{_partner_name(db, taken.invoicer_id)}, {taken.invoice_date:%d.%m.%Y}, "
            f"{_euro(taken.gross_cents)}.",
        )
    return NumberCheck(value)


def external_problem(
    db: Session, invoicer_id: int, text: str, own: BudgetInvoice | None = None
) -> str | None:
    """Dieselbe externe Nummer beim selben Rechnungssteller gibt es nur einmal."""
    if not text:
        return None
    if own is not None and (own.invoicer_id, own.number.lower()) == (invoicer_id, text.lower()):
        return None
    query = select(BudgetInvoice).where(
        BudgetInvoice.invoicer_id == invoicer_id, func.lower(BudgetInvoice.number) == text.lower()
    )
    if own is not None:
        query = query.where(BudgetInvoice.id != own.id)
    with db.no_autoflush:
        taken = db.scalars(query.limit(1)).first()
    if taken is None:
        return None
    where = f" (intern {taken.internal_number})" if taken.internal_number else ""
    return f"Die Rechnung {text} von {_partner_name(db, invoicer_id)} gibt es schon{where}."


def similar_invoice(
    db: Session,
    invoicer_id: int,
    invoice_date: date,
    gross_cents: int,
    own_id: int | None = None,
) -> str | None:
    """Hinweis auf eine vielleicht doppelte Rechnung, wenn die externe Nummer fehlt."""
    query = select(BudgetInvoice).where(
        BudgetInvoice.invoicer_id == invoicer_id,
        BudgetInvoice.invoice_date == invoice_date,
        BudgetInvoice.gross_cents == gross_cents,
    )
    if own_id is not None:
        query = query.where(BudgetInvoice.id != own_id)
    found = db.scalars(query.order_by(BudgetInvoice.id).limit(1)).first()
    if found is None:
        return None
    return (
        f"Vielleicht doppelt: Rechnung {found.label} hat denselben Rechnungssteller, "
        "dasselbe Datum und denselben Betrag."
    )
