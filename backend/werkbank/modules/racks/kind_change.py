"""Ein vorhandenes Gerät bekommt eine andere Art: was dagegen spricht und was dabei wegfällt.

Dieselben Regeln gelten für ein einzelnes Gerät (devices.py) und die Mehrfachbearbeitung
(bulk_api.py).
"""

from dataclasses import dataclass

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.modules.network.device_links import has_addresses
from werkbank.modules.racks.activity import CHOICE, device_active, has_network, is_active
from werkbank.modules.racks.cables import patch_problem
from werkbank.modules.racks.cassette_link import has_cassettes
from werkbank.modules.racks.models import (
    FRAME,
    KINDS,
    RACK_ONLY,
    UPRIGHT,
    RackDevice,
    RackPort,
    RackPortGroup,
)
from werkbank.modules.racks.port_vlans import WITH_VLANS, clear_vlans, vlan_details
from werkbank.modules.racks.ports import PATCH, drop_supply
from werkbank.modules.racks.vlan_models import RackVlanPort, RackVlanSource


@dataclass(frozen=True)
class Problem:
    # Ganzer Satz für ein einzelnes Gerät
    text: str
    # Grund in der Vorschau vieler Geräte
    short: str


STILL_LINKED = Problem(
    "Passive Geräte haben keine IP-Adressen. Löse sie zuerst vom Gerät.",
    "hat noch IP-Adressen, löse sie zuerst",
)


def chosen_passive(row: RackDevice, kind: str, wanted: bool | None) -> bool:
    """Wahl „passiv“, die danach am Gerät steht. None (vor dem Update geöffnete Seite, Datei ohne
    die Spalte): bleibt, solange die Art „Sonstiges“ bleibt."""
    if kind != CHOICE:
        return False
    if wanted is None:
        return row.kind == CHOICE and row.passive
    return wanted


def _frame_problem(db: Session, row: RackDevice, kind: str) -> Problem | None:
    """Kassetten gibt es nur im Rahmen, Anschlüsse nur außerhalb"""
    if row.kind == FRAME and has_cassettes(db, row.id):
        return Problem(
            "Im Rahmen sitzen noch Kassetten. Nimm sie zuerst heraus.",
            "im Rahmen sitzen noch Kassetten",
        )
    ports = select(RackPortGroup.id).where(RackPortGroup.device_id == row.id).limit(1)
    if kind == FRAME and db.scalar(ports) is not None:
        return Problem(
            "Ein Kassettenrahmen hat keine Anschlüsse. Entfern sie zuerst unter „Anschlüsse "
            "ändern“.",
            "hat Anschlüsse, die gibt es am Kassettenrahmen nicht",
        )
    return None


def kind_problem(
    db: Session, row: RackDevice, kind: str, passive: bool, network: bool | None = None
) -> Problem | None:
    """Was zuerst zu tun ist, bevor das Gerät diese Art bekommt. `network`: ob es danach einen
    Netzwerkanschluss hat; None: wie jetzt."""
    if kind != row.kind:
        if row.stack_id is not None:
            return Problem(
                "Das Gerät gehört zu einem Stack. Nimm es dort zuerst heraus.",
                "gehört zu einem Stack",
            )
        if problem := _frame_problem(db, row, kind):
            return problem
        if row.room_id is not None and kind in RACK_ONLY:
            return Problem(
                f"{KINDS[kind]} gibt es nur im Rack. Bau das Gerät zuerst ein.",
                "steht ohne Rack im Raum, das geht mit dieser Art nicht",
            )
        if found := patch_problem(db, row.id):
            return Problem(*found)
        if row.edge and kind != UPRIGHT:
            return Problem(
                "Seitlich lassen sich nur Steckdosenleisten einbauen.",
                "sitzt seitlich im Rack, dort gehen nur Steckdosenleisten",
            )
    elif passive == row.passive:
        return None
    if network is None:
        network = has_network(db, row.id)
    active = is_active(kind, passive=passive, network=network)
    return STILL_LINKED if not active and has_addresses(db, row) else None


def loses_ports(db: Session, row: RackDevice, network: bool) -> Problem | None:
    """Fällt der letzte Netzwerkanschluss einer Steckdosenleiste weg, wird sie passiv."""
    after = is_active(row.kind, passive=row.passive, network=network)
    if after or not device_active(db, row.id) or not has_addresses(db, row):
        return None
    return Problem(
        "Ohne Netzwerkanschluss ist die Steckdosenleiste passiv und hat keine IP-Adressen. "
        "Löse sie zuerst vom Gerät.",
        STILL_LINKED.short,
    )


def change_kind(db: Session, row: RackDevice, kind: str, passive: bool) -> dict[str, str]:
    """Setzt die Art; `kind_problem` hat der Aufrufer geprüft. Zurück kommt, was an VLANs
    wegfällt, für die Seite „vorher“ im Verlauf."""
    gone: dict[str, str] = {}
    if kind != row.kind:
        if kind == PATCH:
            drop_supply(db, row.id)
        if row.kind == WITH_VLANS:
            gone = vlan_details(db, row.id)
            if gone:
                clear_vlans(db, row.id)
            # Die Quelle ist damit wieder frei für einen anderen Switch
            db.execute(delete(RackVlanSource).where(RackVlanSource.device_id == row.id))
            row.vlans_auto, row.vlans_source, row.vlans_seen_at = False, "", None
            groups = select(RackPortGroup.id).where(RackPortGroup.device_id == row.id)
            ports = select(RackPort.id).where(RackPort.group_id.in_(groups))
            db.execute(delete(RackVlanPort).where(RackVlanPort.port_id.in_(ports)))
    row.kind, row.passive = kind, passive
    return gone
