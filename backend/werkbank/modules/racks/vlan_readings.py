"""Übernimmt, was Zabbix und die FortiGates zu den VLANs der Switches melden.

Ein neuer Stand ersetzt nur den vorigen gelesenen; am Eingetragenen ändert er nichts. Meldet eine
Quelle nichts oder etwas Unlesbares, bleibt der alte Stand mit seiner Zeit stehen und gilt nach
einem Tag nicht mehr (`state_of`).
"""

import json
import logging
import re
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.modules.monitoring.zabbix.client import VlanItem
from werkbank.modules.monitoring.zabbix.models import ZbxHost
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.vlan_models import (
    FORTIGATE,
    ZABBIX,
    RackVlanReading,
    RackVlanSource,
)

logger = logging.getLogger(__name__)

# Älter gilt nicht mehr als aktuell; Zabbix liest alle sechs Stunden
FRESH_FOR = timedelta(hours=24)
PORTS_LIMIT = 5_000
VLAN_MAX = 4094
FORMAT = 1
_SPAN = re.compile(r"([0-9]{1,4})(?:-([0-9]{1,4}))?")

State = Literal["aktuell", "unvollstaendig", "veraltet", "keine_daten"]


def state_of(row: RackVlanReading, now: datetime) -> State:
    if row.read_at is None:
        return "keine_daten"
    if now - row.read_at > FRESH_FOR:
        return "veraltet"
    return "aktuell" if row.complete else "unvollstaendig"


# --- Zabbix -----------------------------------------------------------------------------------


def _number(value: object) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= VLAN_MAX:
        raise ValueError("Keine VLAN-Nummer")
    return value


def spans(text: object) -> list[int]:
    """„20,30,100-120“ als Nummern"""
    if not isinstance(text, str):
        raise ValueError("Keine Liste von VLANs")
    out: set[int] = set()
    for part in text.replace(" ", "").split(","):
        if not part:
            continue
        match = _SPAN.fullmatch(part)
        if match is None:
            raise ValueError("Keine Liste von VLANs")
        first, last = int(match[1]), int(match[2] or match[1])
        if not 1 <= first <= last <= VLAN_MAX:
            raise ValueError("Keine VLAN-Nummer")
        out.update(range(first, last + 1))
    return sorted(out)


def _dicts(value: object, limit: int) -> list[dict[str, Any]]:
    if (
        not isinstance(value, list)
        or len(value) > limit
        or not all(isinstance(item, dict) for item in value)
    ):
        raise ValueError("Unerwartete Liste")
    return value


def parse_value(text: str) -> tuple[dict[str, Any], bool]:
    """Wert des Items → Stand und ob er vollständig ist. ValueError bei allem Unerwarteten: Halb
    verstanden wäre schlimmer als gar nicht."""
    try:
        raw = json.loads(text)
    except RecursionError as error:
        raise ValueError("Zu tief verschachtelt") from error
    if not isinstance(raw, dict) or raw.get("v") != FORMAT:
        raise ValueError("Unbekanntes Format")
    vlans = [
        [_number(item.get("id")), plain_text(item.get("name"), 80)]
        for item in _dicts(raw.get("vlans"), VLAN_MAX)
        if item.get("id") is not None
    ]
    ports = []
    for item in _dicts(raw.get("ports"), PORTS_LIMIT):
        name = plain_text(item.get("port"), 80)
        if not name:
            continue
        ports.append(
            {
                "port": name,
                "untagged": _number(item.get("untagged")),
                "tagged": spans(item.get("tagged") or ""),
                "all": False,
                "lag": plain_text(item.get("lag"), 80),
                "skip": "",
            }
        )
    return {"vlans": vlans, "ports": ports}, raw.get("complete") is True


def _known(db: Session, kind: str) -> dict[str, RackVlanReading]:
    return {
        row.key: row
        for row in db.scalars(select(RackVlanReading).where(RackVlanReading.kind == kind))
    }


def _drop(db: Session, rows: Iterable[RackVlanReading], note: str) -> None:
    """Quellen, die nichts mehr melden: Verknüpfte bleiben mit Hinweis, damit eine Zuordnung von
    Hand eine Störung übersteht."""
    linked = set(
        db.scalars(select(RackVlanSource.reading_id).where(RackVlanSource.reading_id.is_not(None)))
    )
    gone = []
    for row in rows:
        if row.id in linked:
            row.note = note
        else:
            gone.append(row.id)
    if gone:
        db.execute(delete(RackVlanReading).where(RackVlanReading.id.in_(gone)))


def store_items(db: Session, items: list[VlanItem], now: datetime) -> int:
    """Stand aus Zabbix; läuft in der Transaktion der Abfrage"""
    hosts = {row.hostid: row for row in db.scalars(select(ZbxHost))}
    known = _known(db, ZABBIX)
    seen: set[str] = set()
    for item in items:
        host = hosts.get(item.hostid)
        if host is None or item.hostid in seen:
            continue
        seen.add(item.hostid)
        row = known.get(item.hostid)
        if row is None:
            row = RackVlanReading(kind=ZABBIX, key=item.hostid)
            db.add(row)
        row.name, row.serial = host.name, host.serial
        if item.broken:
            row.note = "Zabbix kann die VLANs dieses Switches gerade nicht lesen."
            continue
        if not item.value or not item.clock:
            row.note = "Zabbix hat für diesen Switch keine aktuellen Daten."
            continue
        try:
            data, complete = parse_value(item.value)
        except ValueError:
            row.note = "Die gelesenen Daten haben ein unbekanntes Format."
            continue
        row.data, row.complete, row.note = data, complete, ""
        # Eine Uhr, die vorgeht, darf einen alten Stand nicht länger gelten lassen
        row.read_at = min(datetime.fromtimestamp(item.clock, UTC), now)
    _drop(
        db,
        [row for key, row in known.items() if key not in seen],
        "Zabbix liest die VLANs dieses Switches nicht mehr.",
    )
    db.flush()
    return len(seen)


# --- FortiGate --------------------------------------------------------------------------------


def _apply_switches(db: Session, gate_id: int, found: list[dict[str, Any]], now: datetime) -> None:
    known = _known(db, FORTIGATE)
    seen = set()
    for item in found:
        serial = str(item["serial"])
        row = known.get(serial)
        if row is None:
            row = known[serial] = RackVlanReading(kind=FORTIGATE, key=serial)
            db.add(row)
        elif (
            row.fortigate_id not in (None, gate_id)
            and row.read_at is not None
            and now - row.read_at <= FRESH_FOR
        ):
            # Meldet schon eine andere FortiGate, hier steht nur ein alter Eintrag
            continue
        seen.add(serial)
        row.fortigate_id = gate_id
        row.name, row.serial = str(item.get("name") or ""), serial
        row.data = {"vlans": item["vlans"], "ports": item["ports"]}
        row.complete, row.note, row.read_at = True, "", now
    _drop(
        db,
        [
            row
            for key, row in known.items()
            if key not in seen and row.fortigate_id in (None, gate_id) and row.id is not None
        ],
        "Die FortiGate verwaltet diesen Switch nicht mehr.",
    )


def store_switches(
    db: Session, gate_id: int, found: list[dict[str, Any]] | None, now: datetime
) -> None:
    """In eigener Transaktion nach dem Abruf: Ein Fehler hier darf ihn nicht ungültig machen.
    `found` None: nicht gelesen, dann bleibt der alte Stand und veraltet von selbst."""
    if found is None:
        return
    try:
        _apply_switches(db, gate_id, found, now)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("FortiGate %s: VLANs der Switches ließen sich nicht übernehmen", gate_id)
