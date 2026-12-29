"""Übernimmt, welche Nachbarn die Switches melden: über Zabbix (LLDP) und die FortiGates.

Ein neuer Stand ersetzt nur den vorigen gelesenen. Meldet eine Quelle nichts oder etwas
Unlesbares, bleibt der alte Stand mit seiner Zeit stehen und gilt nach einem Tag nicht mehr.
Endgeräte wie Telefone und PCs speichert die Werkbank nicht: Ihre Namen können Personen nennen.
Dasselbe gilt für Nachbarn, die nicht nennen, was sie sind: Oft sind es PCs.
"""

import json
import logging
import re
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.modules.monitoring.zabbix.client import TextItem
from werkbank.modules.monitoring.zabbix.models import ZbxHost
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.neighbor_models import RackNeighborReading
from werkbank.modules.racks.vlan_models import FORTIGATE, ZABBIX
from werkbank.modules.racks.vlan_readings import FRESH_FOR, PORTS_LIMIT, dicts

logger = logging.getLogger(__name__)

FORMAT = 1
NEIGHBORS_LIMIT = 1_000
OMITTED_MAX = 1_000_000
TEXT_LIMIT = 80
# Zabbix schneidet Texte bei 65.535 Zeichen ab; mehr kommt nie von der Vorlage
VALUE_LIMIT = 65_535
# Nur wer Netze verbindet, kann im Netzplan stehen
CARRIES = {"bridge", "router"}
CAPS = ("other", "repeater", "bridge", "wlan", "router", "telephone", "docsis", "station")
_MAC = re.compile(r"[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}")


def _word(value: object) -> str:
    """Text einer Kennung; MAC-Adressen immer gleich geschrieben, sonst fänden sich beide Enden
    nicht. Fehlt sie: leer."""
    if value is None:
        return ""
    if not isinstance(value, str):
        raise ValueError("Kein Text")
    text = plain_text(value, TEXT_LIMIT)
    return text.lower().replace("-", ":") if _MAC.fullmatch(text) else text


def _caps(value: object) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(cap, str) for cap in value):
        raise ValueError("Keine Liste von Fähigkeiten")
    return [cap for cap in CAPS if cap in value]


def _is_end_device(caps: list[str]) -> bool:
    """Telefone, PCs und wer nicht sagt, was er ist. Auch ein PC kann nebenbei Brücke oder Router
    sein, z. B. mit virtuellen Maschinen; er meldet dann zusätzlich „station“."""
    return not caps or "telephone" in caps or "station" in caps


def _sparse(found: dict[str, str], caps: list[str]) -> dict[str, str]:
    """Namen nur von Geräten, die im Netzplan stehen können. Bei Access Points zählt nur, dass sie
    da sind."""
    if "wlan" in caps:
        return {**dict.fromkeys(found, ""), "port": found["port"]}
    return found if CARRIES & set(caps) else {**found, "name": "", "port_desc": ""}


def parse_neighbors(text: str) -> tuple[dict[str, Any], bool]:
    """Wert des Items → Stand und ob er vollständig ist. ValueError bei allem Unerwarteten."""
    if len(text) > VALUE_LIMIT:
        raise ValueError("Zu lang")
    try:
        raw = json.loads(text)
    except RecursionError as error:
        raise ValueError("Zu tief verschachtelt") from error
    if not isinstance(raw, dict) or raw.get("v") != FORMAT or not isinstance(raw.get("self"), dict):
        raise ValueError("Unbekanntes Format")
    omitted = raw.get("omitted", 0)
    if isinstance(omitted, bool) or not isinstance(omitted, int) or not 0 <= omitted <= OMITTED_MAX:
        raise ValueError("Keine Anzahl")
    ports = [
        [name, _word(item.get("id"))]
        for item in dicts(raw.get("ports"), PORTS_LIMIT)
        if (name := _word(item.get("port")))
    ]
    neighbors = []
    for item in dicts(raw.get("neighbors"), NEIGHBORS_LIMIT):
        found = {key: _word(item.get(key)) for key in ("port", "chassis", "port_id", "port_desc")}
        found["name"] = _word(item.get("name"))
        caps = _caps(item.get("caps"))
        # Die Vorlage lässt sie schon weg; hier zählt es unabhängig davon
        if _is_end_device(caps):
            omitted += 1
        # Ohne Kennung und Namen, z. B. wenn die Vorlage eine IP-Adresse weglässt, bleibt immerhin,
        # dass sich an dem Anschluss jemand meldet
        elif found["port"]:
            neighbors.append({**_sparse(found, caps), "caps": caps})
    own = {"chassis": _word(raw["self"].get("chassis")), "name": _word(raw["self"].get("name"))}
    data = {"self": own, "ports": ports, "neighbors": neighbors, "omitted": omitted}
    return data, raw.get("complete") is True


def _known(db: Session, kind: str) -> dict[str, RackNeighborReading]:
    query = select(RackNeighborReading).where(RackNeighborReading.kind == kind)
    return {row.key: row for row in db.scalars(query)}


def _take(row: RackNeighborReading, item: TextItem, now: datetime) -> None:
    if item.broken:
        row.note = "Zabbix kann die Nachbarn dieses Switches gerade nicht lesen."
        return
    if not item.value or not item.clock:
        row.note = "Zabbix hat für diesen Switch keine aktuellen Daten."
        return
    try:
        data, complete = parse_neighbors(item.value)
        read_at = datetime.fromtimestamp(item.clock, UTC)
    except ValueError, OverflowError, OSError:
        # Betrifft nur diesen Host; die übrigen werden trotzdem übernommen
        row.note = "Die gelesenen Daten haben ein unbekanntes Format."
        return
    row.data, row.complete, row.note = data, complete, ""
    # Eine Uhr, die vorgeht, darf einen alten Stand nicht länger gelten lassen
    row.read_at = min(read_at, now)


def _remove(db: Session, rows: list[RackNeighborReading]) -> None:
    """Quellen, die nichts mehr melden. Anders als bei den VLANs hängt an ihnen keine Zuordnung."""
    if rows:
        ids = [row.id for row in rows]
        db.execute(delete(RackNeighborReading).where(RackNeighborReading.id.in_(ids)))


def store_neighbor_items(db: Session, items: list[TextItem], now: datetime) -> int:
    """Stand aus Zabbix; läuft in der Transaktion der Abfrage"""
    hosts = set(db.scalars(select(ZbxHost.hostid)))
    known = _known(db, ZABBIX)
    seen: set[str] = set()
    for item in items:
        if item.hostid not in hosts or item.hostid in seen:
            continue
        seen.add(item.hostid)
        row = known.get(item.hostid)
        if row is None:
            row = RackNeighborReading(kind=ZABBIX, key=item.hostid)
            db.add(row)
        _take(row, item, now)
    _remove(db, [row for key, row in known.items() if key not in seen])
    db.flush()
    return len(seen)


def _apply_switches(db: Session, gate_id: int, found: list[dict[str, Any]], now: datetime) -> None:
    known = _known(db, FORTIGATE)
    seen = set()
    for item in found:
        serial = str(item["serial"])
        row = known.get(serial)
        if row is None:
            row = RackNeighborReading(kind=FORTIGATE, key=serial)
            known[serial] = row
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
        row.data = {
            "self": {"chassis": "", "name": str(item.get("name") or "")},
            "ports": [[port["port"], port["port"]] for port in item["ports"]],
            "neighbors": item["neighbors"],
            "omitted": 0,
        }
        row.complete, row.note, row.read_at = True, "", now
    gone = [
        row
        for key, row in known.items()
        if key not in seen and row.fortigate_id in (None, gate_id) and row.id is not None
    ]
    _remove(db, gone)


def store_switch_neighbors(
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
        logger.exception("FortiGate %s: Nachbarn der Switches nicht übernommen", gate_id)
