"""Anschlüsse der Modelle aus den Vorlagen der Gerätetypen in NetBox.

Gezählt und benannt wird wie bei den Geräten (`_ports`), damit ein Gerät, das jemand nach dem
Modell anlegt, dieselben Anschlüsse hat wie ein geholtes.
"""

import re
from collections import defaultdict
from typing import Any

from pydantic import ValidationError

from werkbank.modules.exchange.netbox import (
    FLOW_OF,
    PLUG_LISTS,
    Row,
    Source,
    _plug,
    _poe,
    _port_kind,
    _ports,
    _side,
)
from werkbank.modules.exchange.racks import groups_text, port_kind
from werkbank.modules.racks import poe
from werkbank.modules.racks.models import PORTS_MAX


def template_texts(rows: dict[str, list[Row]]) -> tuple[dict[str, str], set[str]]:
    """Nummer des Gerätetyps → Anschlüsse wie in der Spalte „Anschlüsse“ der Modelle; dazu die
    Typen, deren Anschlüsse nicht in eine Vorlage passen. `rows`: Liste → Zeilen wie aus dem
    Export, statt des Geräts steht der Typ darin."""
    sources = [
        Source(name=kind, kind=kind, columns=set(), rows=list(enumerate(found)))
        for kind, found in rows.items()
    ]
    names = _ports(sources)
    seen: set[tuple[str, str, str]] = set()
    groups: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    powered: dict[tuple[str, str], dict[tuple[str, str], set[int]]] = defaultdict(
        lambda: defaultdict(set)
    )
    flows: dict[tuple[str, str], set[str]] = defaultdict(set)
    plugs: dict[tuple[str, str], set[str]] = defaultdict(set)
    spread = {row["device"] for row in rows.get("outlets", [])}
    for source in sources:
        for _, row in source.rows:
            kind = _port_kind(source.kind, row["type"])
            key = source.kind, row["device"].casefold(), row["name"]
            if not kind or key in seen:
                continue
            seen.add(key)
            port = names[key]
            # Diese Zeichen trennen in der Spalte die Gruppen
            prefix = " ".join(re.sub(r"[();\[\]]", " ", port.prefix).split())
            group = groups[row["device"]].setdefault(
                port.prefix, {"kind": kind, "prefix": prefix, "side": _side(source.kind)}
            )
            if source.kind in FLOW_OF:
                flows[row["device"], port.prefix].add(FLOW_OF[source.kind])
            if source.kind in PLUG_LISTS:
                plugs[row["device"], port.prefix].add(_plug(source.kind, row["type"]))
            group["count"] = max(group.get("count", 0), port.number)
            if (spec := _poe(row, kind))[0]:
                powered[row["device"], port.prefix][spec].add(port.number)
    out, unfit = {}, set()
    for device, found in groups.items():
        if any(group["count"] > PORTS_MAX for group in found.values()):
            unfit.add(device)
            continue
        for prefix, group in found.items():
            roles = powered[device, prefix]
            # Je Gruppe kennt die Vorlage nur eine Angabe
            if len(roles) == 1:
                (role, standard), numbers = next(iter(roles.items()))
                group["poe"] = {
                    "role": role,
                    "standard": standard,
                    "ports": poe.ports_text(numbers),
                }
            if device in spread and len(way := flows[device, prefix]) == 1:
                group["flow"] = next(iter(way)).lower()
            if len(forms := plugs[device, prefix]) == 1 and (form := next(iter(forms))):
                group["plug"] = form
        items = [{**group, "kind": port_kind(group["kind"])} for group in found.values()]
        try:
            out[device] = groups_text(items)
        except ValidationError:
            unfit.add(device)
    return out, unfit
