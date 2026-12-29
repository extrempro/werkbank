"""Standorte der Firewalls ansehen und von Hand wählen (access_point_sites.py).

Verlangt „Racks & Kabel“ mit eigenem Bereich und „FortiGate“, dazu das Recht, neue Access Points
zu sehen: Nur um deren Auswahl geht es hier. An der FortiGate ändert sich nichts.
"""

from collections import Counter
from datetime import datetime
from typing import Annotated

from fastapi import HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.people import oid_of, user_oids
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventorySite
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.network.responsible import Ref
from werkbank.modules.racks.access_point_sites import chosen_sites, detected_sites, site_names
from werkbank.modules.racks.access_point_view import access_points_out, sees_new
from werkbank.modules.racks.access_point_wlan_api import GateReader
from werkbank.modules.racks.access_point_wlan_api import router as router
from werkbank.modules.racks.common import (
    DbId,
    audit,
    invalid,
    lock_racks,
    maintainer,
    request_ip,
)
from werkbank.modules.racks.plan_models import PlanDevice, PlanGateSite

GATES_MAX = 500
SITES_MAX = 500


class GateSites(BaseModel):
    id: int
    name: str
    # Von Hand gewählt; leer: Es gilt, was die Werkbank erkennt
    chosen: list[int]
    detected: list[int]
    # Access Points, die noch keinen Platz haben
    open: int
    at: datetime | None
    by: str
    by_oid: str | None


class GateSitesOut(BaseModel):
    gates: list[GateSites]
    sites: list[Ref]


def _check(db: Session, user: CurrentUser) -> None:
    maintainer(db, user)
    if not sees_new(user):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")


@router.get("/standorte")
def gate_sites(user: GateReader, db: DbDep) -> GateSitesOut:
    _check(db, user)
    chosen, detected = chosen_sites(db), detected_sites(db)
    with_points = set(
        db.scalars(select(PlanDevice.fortigate_id).where(PlanDevice.fortigate_id.is_not(None)))
    )
    new = [device.id for device in access_points_out(db, user).new_devices]
    waiting = Counter(db.scalars(select(PlanDevice.fortigate_id).where(PlanDevice.id.in_(new))))
    oids = user_oids(db, [row.by_id for rows in chosen.values() for row in rows])
    out = []
    for gate_id, name in db.execute(
        select(FgDevice.id, FgDevice.name)
        .where(FgDevice.enabled, FgDevice.id.in_(with_points | chosen.keys()))
        .order_by(FgDevice.position, FgDevice.id)
    ).all():
        rows = chosen.get(gate_id, [])
        last = max(rows, key=lambda row: row.at, default=None)
        out.append(
            GateSites(
                id=gate_id,
                name=name,
                chosen=[row.site_id for row in rows],
                detected=sorted(detected.get(gate_id, ())),
                open=waiting[gate_id],
                at=last.at if last else None,
                by=last.by if last else "",
                by_oid=oid_of(oids, last.by_id) if last else None,
            )
        )
    return GateSitesOut(
        gates=out, sites=[Ref(id=key, name=name) for key, name in site_names(db).items()]
    )


class GateChoice(BaseModel):
    id: DbId
    # leer: wieder von selbst erkennen
    site_ids: list[DbId] = Field(max_length=SITES_MAX)

    @field_validator("site_ids")
    @classmethod
    def once(cls, value: list[int]) -> list[int]:
        return sorted(set(value))


class GateSitesIn(BaseModel):
    gates: Annotated[list[GateChoice], Field(min_length=1, max_length=GATES_MAX)]

    @field_validator("gates")
    @classmethod
    def each_once(cls, value: list[GateChoice]) -> list[GateChoice]:
        if len({choice.id for choice in value}) != len(value):
            raise ValueError("Jede Firewall darf nur einmal vorkommen.")
        return value


@router.put("/standorte")
def set_gate_sites(
    request: Request, body: GateSitesIn, user: GateReader, db: DbDep
) -> dict[str, int]:
    """Ganz oder gar nicht: Stimmt eine Angabe nicht, bleibt alles, wie es war."""
    _check(db, user)
    lock_racks(db)
    db.expire_all()
    _check(db, user)
    gates = {
        row.id: row.name
        for row in db.execute(
            select(FgDevice.id, FgDevice.name)
            .where(FgDevice.id.in_({choice.id for choice in body.gates}))
            .with_for_update(read=True)
        )
    }
    if len(gates) != len(body.gates):
        raise invalid("Eine dieser Firewalls gibt es nicht mehr. Bitte neu laden.")
    wanted = {site_id for choice in body.gates for site_id in choice.site_ids}
    # Festhalten: Die Standorte bleiben, solange gespeichert wird
    known = set(
        db.scalars(
            select(InventorySite.id).where(InventorySite.id.in_(wanted)).with_for_update(read=True)
        )
    )
    if known != wanted:
        raise invalid("Einen dieser Standorte gibt es nicht mehr. Bitte neu laden.")
    before, names, changed = chosen_sites(db), site_names(db), 0
    for choice in body.gates:
        old = sorted(row.site_id for row in before.get(choice.id, []))
        if old == choice.site_ids:
            continue
        db.execute(delete(PlanGateSite).where(PlanGateSite.fortigate_id == choice.id))
        db.add_all(
            PlanGateSite(
                fortigate_id=choice.id,
                site_id=site_id,
                by=user.display_name[:200],
                by_id=user.user_id,
            )
            for site_id in choice.site_ids
        )
        details = {
            "firewall": gates[choice.id],
            "vorher": [names[key] for key in old],
            "nachher": [names[key] for key in choice.site_ids],
        }
        ip = request_ip(request)
        audit(db, user, ip, "access_point.firewall_standorte", "fortigate", choice.id, details)
        changed += 1
    db.commit()
    return {"changed": changed}
