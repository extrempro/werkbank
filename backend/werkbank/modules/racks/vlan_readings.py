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
# VLANs in allen verschiedenen Listen eines Switches zusammen
TAGGED_LIMIT = 200_000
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


def spans(text: object) -> str:
    """„30, 20,100-120“ geprüft und zusammengefasst: „20,30,100-120“. Bleibt ein Text, weil aus
    wenigen Zeichen sonst Tausende Nummern je Anschluss würden."""
    if not isinstance(text, str):
        raise ValueError("Keine Liste von VLANs")
    found: list[tuple[int, int]] = []
    for part in text.replace(" ", "").split(","):
        if not part:
            continue
        match = _SPAN.fullmatch(part)
        if match is None:
            raise ValueError("Keine Liste von VLANs")
        first, last = int(match[1]), int(match[2] or match[1])
        if not 1 <= first <= last <= VLAN_MAX:
            raise ValueError("Keine VLAN-Nummer")
        found.append((first, last))
    merged: list[tuple[int, int]] = []
    for first, last in sorted(found):
        if merged and first <= merged[-1][1] + 1:
            merged[-1] = merged[-1][0], max(last, merged[-1][1])
        else:
            merged.append((first, last))
    return ",".join(str(a) if a == b else f"{a}-{b}" for a, b in merged)


def _size(text: str) -> int:
    """Wie viele VLANs eine zusammengefasste Liste nennt"""
    total = 0
    for part in filter(None, text.split(",")):
        first, _, last = part.partition("-")
        total += int(last or first) - int(first) + 1
    return total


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
    # Gleiche Listen zählen einmal, so werden sie auch gerechnet
    if sum(_size(text) for text in {str(port["tagged"]) for port in ports}) > TAGGED_LIMIT:
        raise ValueError("Zu viele VLANs")
    return {"vlans": vlans, "ports": ports}, raw.get("complete") is True


def _known(db: Session, kind: str) -> dict[str, RackVlanReading]:
    return {
        row.key: row
        for row in db.scalars(select(RackVlanReading).where(RackVlanReading.kind == kind))
    }


def _drop(db: Session, rows: Iterable[RackVlanReading], note: str) -> None:
    """Quellen, die nichts mehr melden: Verknüpfte bleiben mit Hinweis, damit eine Zuordnung von
    Hand eine Störung übersteht."""
    old = {row.id: row for row in rows}
    if not old:
        return
    # Erst sperren, dann nachsehen: Was gerade jemand verknüpft (`hold_reading`), bleibt
    mine = set(
        db.scalars(
            select(RackVlanReading.id)
            .where(RackVlanReading.id.in_(old))
            .order_by(RackVlanReading.id)
            .with_for_update(skip_locked=True)
        )
    )
    linked = set(
        db.scalars(select(RackVlanSource.reading_id).where(RackVlanSource.reading_id.in_(old)))
    )
    for reading_id, row in old.items():
        if reading_id in linked:
            row.note = note
    if gone := mine - linked:
        db.execute(delete(RackVlanReading).where(RackVlanReading.id.in_(gone)))


def hold_reading(db: Session, reading_id: int) -> bool:
    """Hält eine Quelle bis zum Commit fest, damit sie beim Verknüpfen kein Abruf wegräumt.
    False: Es gibt sie nicht mehr."""
    query = select(RackVlanReading.id).where(RackVlanReading.id == reading_id)
    return db.scalar(query.with_for_update(read=True, key_share=True, skip_locked=True)) is not None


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
            read_at = datetime.fromtimestamp(item.clock, UTC)
        except ValueError, OverflowError, OSError:
            # Betrifft nur diesen Host; die übrigen werden trotzdem übernommen
            row.note = "Die gelesenen Daten haben ein unbekanntes Format."
            continue
        row.data, row.complete, row.note = data, complete, ""
        # Eine Uhr, die vorgeht, darf einen alten Stand nicht länger gelten lassen
        row.read_at = min(read_at, now)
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
        row.data = {
            "vlans": item["vlans"],
            "ports": [
                {**port, "tagged": spans(",".join(map(str, port["tagged"])))}
                for port in item["ports"]
            ],
        }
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
