"""Alter der Geräte und ob die Nutzungsdauer ihrer Art um ist."""

import re
from datetime import date
from typing import Any

from werkbank.modules.inventory.models import InventoryHardware

_BUILT = re.compile(r"^(\d{4})-KW(\d{1,2})$")


def built_date(value: Any) -> date | None:
    """Baujahr aus dem Custom Field der Monitore („2024-KW12“) als Montag dieser Woche."""
    if not isinstance(value, str):
        return None
    match = _BUILT.match(value.strip())
    if not match:
        return None
    try:
        return date.fromisocalendar(int(match[1]), int(match[2]), 1)
    except ValueError:
        return None


def start_of(row: InventoryHardware) -> date | None:
    """Ab wann das Alter zählt: Anschaffung, sonst Baujahr aus NinjaOne."""
    return row.purchased_on or built_date((row.ninja_facts or {}).get("built"))


def add_years(start: date, years: int) -> date:
    try:
        return start.replace(year=start.year + years)
    except ValueError:  # 29. Februar
        return start.replace(year=start.year + years, day=28)


def is_due(row: InventoryHardware, lifetime_years: int | None, today: date) -> bool:
    """Hat das Gerät die Nutzungsdauer erreicht? Ohne Dauer oder Datum: nein."""
    start = start_of(row)
    return bool(lifetime_years and start and add_years(start, lifetime_years) <= today)
