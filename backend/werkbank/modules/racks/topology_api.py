"""Netzplan und seine Liste als Schnittstelle. Nur lesen, mit jedem Recht „Racks & Kabel“.

VLANs stehen nur mit „Netz“ dabei. Namen unbekannter Geräte kommen aus dem IT-Monitoring; ohne
das Recht dort bleibt nur, dass an einem Anschluss eins steckt.
"""

from typing import Annotated

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, Field

from werkbank.core.bulk import MAX_DB_ID, MAX_IDS
from werkbank.core.deps import DbDep
from werkbank.core.sessions import now_utc
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.racks.common import Reader, audit, rack_access, request_ip
from werkbank.modules.racks.found_devices import may_see_found, open_count
from werkbank.modules.racks.models import KINDS
from werkbank.modules.racks.topology import LinkOut, TopologyOut, UnitOut, topology

router = APIRouter(prefix="/api/racks/topologie")
# Stacks tragen ihre Nummer mit Minus
UnitId = Annotated[int, Field(ge=-MAX_DB_ID, le=MAX_DB_ID)]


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


def _over(unit: UnitOut, link: LinkOut, names: dict[int, str]) -> str:
    """„core-01 (Anschluss 49, dort 1/1/3)“, von diesem Gerät aus gesehen"""
    down = link.b == unit.id
    ports = [
        f"Anschluss {(plug.b if down else plug.a) or '?'}"
        f", dort {(plug.a if down else plug.b) or '?'}"
        for plug in link.plugs
    ]
    return f"{names[link.a if down else link.b]} ({'; '.join(ports)})"


def sheet_rows(data: TopologyOut, units: list[UnitOut]) -> list[list[Cell]]:
    names = {unit.id: unit.name for unit in data.units}
    links = {link.id: link for link in data.links}
    head = ["Gerät", "Art", "Modell", "Standort", "Abschnitt", "Etage", "Raum"]
    head += ["Hängt an", "Weitere Leitung", "Access Points", "Weitere Rack-Geräte", "Endgeräte"]
    out: list[list[Cell]] = [[*head, "Fällt es aus, ohne Netz"]]
    for unit in units:
        up = [_over(unit, links[number], names) for number in unit.up]
        room = unit.room
        out.append(
            [
                unit.name,
                f"Stack, {unit.members} Switches" if unit.members else KINDS[unit.kind],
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
                ", ".join(names[other] for other in unit.lost) or None,
            ]
        )
    return out
