"""Aktiv oder passiv: Hat ein Gerät eigene Technik?

Passive Geräte haben weder Firmware noch Wartung noch IP-Adressen. Meist ergibt es sich aus der
Art. Eine Steckdosenleiste ist aktiv, sobald sie einen Netzwerkanschluss hat; nur bei „Sonstiges“
wählt es die Person (Spalte `passive`, bei allen anderen Arten ohne Bedeutung).
"""

from collections.abc import Collection
from typing import Literal

from sqlalchemy import ColumnElement, and_, or_, select
from sqlalchemy.orm import Session

from werkbank.modules.racks.models import KINDS, RackDevice, RackPortGroup

# Leiten nur weiter, tragen oder decken ab
PASSIVE = frozenset({"patchfeld", "kassettenrahmen", "kabelfuehrung", "fachboden", "blende"})
# Aktiv, sobald ein Netzwerkanschluss da ist
BY_PORT = "leiste"
# Hier wählt es die Person
CHOICE = "sonstiges"
POWER = "strom"
# Eigene Anschlussarten (z. B. „C13“, „USB“) zählen nicht: Sie können auch Steckdosen sein
NETWORK = ("kupfer", "lwl")
ACTIVITY_TEXT = {True: "aktiv", False: "passiv"}
NO_ADDRESS_TEXT = (
    "Passive Geräte wie Patchfelder haben keine IP-Adressen. Eine Steckdosenleiste ist aktiv, "
    "sobald sie einen Netzwerkanschluss hat."
)

# Woraus es sich bei einer Art ergibt: fest, aus den Anschlüssen oder aus der Wahl der Person
Rule = Literal["aktiv", "passiv", "anschluss", "wahl"]


def rule_of(kind: str) -> Rule:
    if kind in PASSIVE:
        return "passiv"
    if kind == BY_PORT:
        return "anschluss"
    return "wahl" if kind == CHOICE else "aktiv"


def is_active(kind: str, *, passive: bool, network: bool) -> bool:
    """`passive`: gewählt bei „Sonstiges“; `network`: hat einen Netzwerkanschluss"""
    rule = rule_of(kind)
    if rule == "anschluss":
        return network
    return not passive if rule == "wahl" else rule == "aktiv"


def _network_port() -> ColumnElement[bool]:
    return (
        select(RackPortGroup.id)
        .where(RackPortGroup.device_id == RackDevice.id, RackPortGroup.kind.in_(NETWORK))
        .correlate(RackDevice)
        .exists()
    )


def is_passive() -> ColumnElement[bool]:
    """Dieselbe Regel wie `is_active` als Bedingung für Abfragen auf `RackDevice`"""
    return or_(
        RackDevice.kind.in_(PASSIVE),
        and_(RackDevice.kind == BY_PORT, ~_network_port()),
        and_(RackDevice.kind == CHOICE, RackDevice.passive),
    )


def passive_ids(db: Session, ids: Collection[int]) -> set[int]:
    return set(db.scalars(select(RackDevice.id).where(RackDevice.id.in_(ids), is_passive())))


def panel_media(db: Session, ids: Collection[int]) -> dict[int, list[str]]:
    """Je Patchfeld, ob es Kupfer, LWL oder beides führt; ohne solche Anschlüsse fehlt es"""
    rows = db.execute(
        select(RackPortGroup.device_id, RackPortGroup.kind)
        .join(RackDevice, RackDevice.id == RackPortGroup.device_id)
        .where(
            RackDevice.id.in_(ids),
            RackDevice.kind == "patchfeld",
            RackPortGroup.kind.in_(NETWORK),
        )
        .distinct()
        .order_by(RackPortGroup.device_id, RackPortGroup.kind)
    )
    media: dict[int, list[str]] = {}
    for device_id, kind in rows:
        media.setdefault(device_id, []).append(kind)
    return media


def device_active(db: Session, device_id: int) -> bool:
    return not passive_ids(db, [device_id])


def has_network(db: Session, device_id: int) -> bool:
    return bool(db.scalar(select(_network_port()).where(RackDevice.id == device_id)))


def kind_label(kind: str, passive: bool) -> str:
    """Art für Verlauf und Vorschau; passiv steht nur dabei, wo es gewählt ist"""
    text = KINDS.get(kind, kind)
    return f"{text} (passiv)" if kind == CHOICE and passive else text
