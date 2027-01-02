"""Netzplan und seine Liste als Schnittstelle, lesbar mit jedem Recht „Racks & Kabel“.

VLANs stehen nur mit „Netz“ dabei. Namen unbekannter Geräte kommen aus dem IT-Monitoring; ohne
das Recht dort bleibt nur, dass an einem Anschluss eins steckt.
"""

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, Field

from werkbank.core.bulk import MAX_IDS
from werkbank.core.deps import DbDep
from werkbank.core.sessions import now_utc
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.racks.common import Reader, audit, rack_access, request_ip
from werkbank.modules.racks.found_devices import may_see_found, open_count
from werkbank.modules.racks.models import KINDS
from werkbank.modules.racks.topology import LinkOut, TopologyOut, UnitOut, topology
from werkbank.modules.racks.topology_decide import UnitId
from werkbank.modules.racks.tunnels import TunnelOut

router = APIRouter(prefix="/api/racks/topologie")


class PlanOut(TopologyOut):
    # Switches und Firewalls aus dem IT-Monitoring ohne Rack-Gerät; 0, wer sie nicht anlegen darf
    missing: int


@router.get("")
def read_topology(user: Reader, db: DbDep) -> PlanOut:
    data = topology(db, user, now_utc())
    missing = open_count(db) if rack_access(db, user).any and may_see_found(user) else 0
    return PlanOut(**data.__dict__, missing=missing)


class ExportIn(BaseModel):
    # None: alle
    ids: list[UnitId] | None = Field(default=None, max_length=MAX_IDS)


@router.post("/export")
def export_topology(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    data = topology(db, user, now_utc())
    wanted = None if body.ids is None else set(body.ids)
    units = [unit for unit in data.units if wanted is None or unit.id in wanted]
    sheet = Sheet(name="Netzplan", rows=sheet_rows(data, units))
    details = {"anzahl": len(units)}
    audit(db, user, request_ip(request), "netzplan.exportiert", "netzplan", "mehrere", details)
    db.commit()
    return download([sheet], "netzplan.xlsx")


# Mehr Namen passen nicht sicher in eine Zelle (Excel: 32.767 Zeichen)
LOST_MAX = 100


def _over(unit: UnitOut, link: LinkOut, names: dict[int, str]) -> str:
    """„core-01 (Anschluss 49, dort 1/1/3)“, von diesem Gerät aus gesehen"""
    down = link.b == unit.id
    ports = [
        f"Anschluss {(plug.b if down else plug.a) or '?'}"
        f", dort {(plug.a if down else plug.b) or '?'}"
        for plug in link.plugs
    ]
    return f"{names[link.a if down else link.b]} ({'; '.join(ports)})"


def _way(link: TunnelOut) -> str:
    return {
        "internet": "über Internet",
        "eigen": f"über {link.way_name or 'eigene Leitung'}",
        "": "",
    }[link.way]


def _internet(unit: UnitOut) -> str | None:
    """„DSL (wan1), wan2“; ohne eigenen Ausgang „kein eigener Ausgang“"""
    if unit.exits is None:
        return "angenommen" if unit.kind == "firewall" and unit.depth == 0 else None
    names = [f"{one.alias} ({one.interface})" if one.alias else one.interface for one in unit.exits]
    return ", ".join(names) or "kein eigener Ausgang"


def _vpn(data: TopologyOut, names: dict[int, str]) -> dict[int, list[str]]:
    """Je Firewall: „fw-2 (über Internet, Tunnel hq)“"""
    out: dict[int, list[str]] = {}
    for link in data.tunnels:
        for unit, other, own in ((link.a, link.b, link.names_a), (link.b, link.a, link.names_b)):
            notes = [_way(link), f"Tunnel {', '.join(own)}" if own else ""]
            note = ", ".join(filter(None, notes))
            out.setdefault(unit, []).append(f"{names[other]} ({note})" if note else names[other])
    return out


def _kind(unit: UnitOut) -> str:
    if unit.ha:
        shown = [member for member in unit.ha.members if member.unit_id == unit.id]
        return (
            "Firewall im HA-Verbund" if len(shown) == 1 else f"HA-Verbund, {len(shown)} Firewalls"
        )
    return f"Stack, {unit.members} Switches" if unit.members else KINDS[unit.kind]


def _lost(unit: UnitOut, names: dict[int, str]) -> str | None:
    """Im HA-Verbund erst, was ohne ein Mitglied fehlt, dann, was ohne den ganzen Verbund fehlt"""

    def text(lost: list[int]) -> str:
        found = [names[other] for other in lost[:LOST_MAX]]
        more = len(lost) - len(found)
        return ", ".join([*found, *([f"+ {more} weitere"] if more else [])])

    if unit.ha is None:
        return text(unit.lost) or None
    parts = [
        f"nur {member.name}: {text(member.lost)}"
        for member in unit.ha.members
        if member.unit_id == unit.id and member.lost
    ]
    parts += [f"ganzer Verbund: {text(unit.ha.lost)}"] if unit.ha.lost else []
    return "; ".join(parts) or None


def sheet_rows(data: TopologyOut, units: list[UnitOut]) -> list[list[Cell]]:
    names = {unit.id: unit.name for unit in data.units}
    links = {link.id: link for link in data.links}
    head = ["Gerät", "Art", "Modell", "Standort", "Abschnitt", "Etage", "Raum"]
    head += ["Hängt an", "Weitere Leitung", "Access Points", "Weitere Infrastruktur", "Endgeräte"]
    # Ohne Leserecht für die FortiGates fehlt die Spalte nicht, sie bleibt leer
    vpn = _vpn(data, names | {unit.id: unit.ha.name for unit in data.units if unit.ha})
    out: list[list[Cell]] = [[*head, "Fällt es aus, ohne Netz", "Internet", "VPN zu"]]
    for unit in units:
        up = [_over(unit, links[number], names) for number in unit.up]
        room = unit.room
        out.append(
            [
                unit.name,
                _kind(unit),
                unit.model or None,
                room.site if room else None,
                room.section if room else None,
                room.floor if room else None,
                room.name if room else None,
                up[0] if up else None,
                "; ".join(up[1:]) or None,
                unit.access_points,
                unit.devices,
                unit.end_devices,
                _lost(unit, names),
                _internet(unit),
                "; ".join(vpn.get(unit.ha.unit_id if unit.ha else unit.id, [])) or None,
            ]
        )
    return out
