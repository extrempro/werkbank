"""SSIDs, VLANs am Anschluss und Betrieb eines Access Points, dazu die VLANs aus RADIUS.

Lesen verlangt „Racks & Kabel“ und „FortiGate“, der Abgleich der VLANs zusätzlich „Netz“. Welche
VLANs RADIUS an einer SSID vergibt, hinterlegt von Hand, wer in „Racks & Kabel“ etwas pflegt und
beides sieht: Die Angabe gilt für alle Access Points dieser FortiGate, am RADIUS-Server ändert
sich nichts.
"""

from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID
from werkbank.core.deps import DbDep
from werkbank.core.people import oid_of, user_oids
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.racks.access_point_list import may_check, seats_of
from werkbank.modules.racks.access_point_view import access_points_out
from werkbank.modules.racks.access_point_wlan import (
    Check,
    CheckState,
    Neighbour,
    Present,
    check_all,
    known_ssids,
    ssids_of,
)
from werkbank.modules.racks.common import (
    NETZ_ROLES,
    DbId,
    Reader,
    audit,
    lock_racks,
    maintainer,
    rack_access,
    request_ip,
)
from werkbank.modules.racks.plan_models import ONLINE, PlanSsid
from werkbank.modules.racks.vlan_check_api import Labels
from werkbank.modules.racks.vlan_compare import Vlans

# access_points.py hängt seine Routen an denselben Router: Ein verschachtelter fiele aus der
# Prüfung aller Routen ohne Anmeldung (tests/test_routes_anonymous.py)
router = APIRouter(prefix="/api/racks/access-points")
GONE = "Diesen Access Point gibt es nicht mehr."
# So viele zusätzliche VLANs stehen einzeln da, der Rest als Zahl
MORE_MAX = 12
RADIUS_MAX = 200


def _with_gates(user: Reader) -> CurrentUser:
    if not user.has_any_role(Role.FORTIGATE_READER):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    return user


GateReader = Annotated[CurrentUser, Depends(_with_gates)]


# --- Ausgabe ----------------------------------------------------------------------------------


class VlanOut(BaseModel):
    number: int
    # „30 Geräte“, ohne Eintrag nur die Nummer
    text: str


class RadiusOut(BaseModel):
    # None: noch nicht hinterlegt
    vlans: list[VlanOut] | None
    at: datetime | None
    by: str
    by_oid: str | None


class SsidOut(BaseModel):
    id: int
    ssid: str
    # Name in der FortiGate, wenn er anders lautet
    name: str
    bands: list[str]
    bridge: bool
    # Leer bei Bridge: ohne Kennzeichnung
    vlans: list[VlanOut]
    # Verteilt die Geräte auf mehrere VLANs
    pool: bool
    schedule: str
    # None: RADIUS vergibt hier keine VLANs
    radius: RadiusOut | None


class NeedOut(BaseModel):
    # 0: untagged
    vlan: int
    text: str
    why: list[str]
    present: Present | None


class CheckOut(BaseModel):
    state: CheckState
    reason: str
    needs: list[NeedOut]
    more: list[str]
    more_count: int
    unclear: list[str]
    read_at: datetime | None
    # Anschluss am Switch und sein Gerät
    port: str
    device_id: int | None


class RadioOut(BaseModel):
    band: str
    channel: int
    # Auslastung des Kanals in Prozent
    load: int


class RunOut(BaseModel):
    joined: datetime | None
    restarted: datetime | None
    failure: str
    # Mbit/s
    speed: int | None
    # „sw-1, port5“ laut Access Point; leer: meldet keinen Nachbarn
    neighbour: str
    neighbour_state: Neighbour
    radios: list[RadioOut]


class WlanOut(BaseModel):
    online: bool
    # None: nicht gelesen
    ssids: list[SsidOut] | None
    # None: ohne das Recht „Netz“
    check: CheckOut | None
    run: RunOut
    # Darf hinterlegen, welche VLANs RADIUS vergibt
    can_edit: bool


def _time(value: object) -> datetime | None:
    try:
        return datetime.fromtimestamp(value, UTC) if isinstance(value, int) else None
    except OverflowError, OSError, ValueError:
        return None


def _may_edit(db: Session, user: CurrentUser) -> bool:
    return may_check(user) and rack_access(db, user).any


def _ssid_out(
    row: PlanSsid, bands: list[str], site_id: int | None, labels: Labels | None, oids: Any
) -> SsidOut:
    """`labels` None: Ohne das Recht „Netz“ stehen nur die Nummern aus der FortiGate da"""

    def vlans(numbers: list[int]) -> list[VlanOut]:
        return [
            VlanOut(number=n, text=labels.one(n, site_id) if labels else str(n))
            for n in numbers
            if n
        ]

    return SsidOut(
        id=row.id,
        ssid=row.ssid,
        name=row.name if row.name.casefold() != row.ssid.casefold() else "",
        bands=bands,
        bridge=row.bridge,
        vlans=vlans(row.pool or [row.vlan]) if row.bridge else [],
        pool=bool(row.pool),
        schedule=row.schedule,
        radius=RadiusOut(
            vlans=None if row.radius_vlans is None else vlans(row.radius_vlans),
            at=row.radius_at,
            by=row.radius_by,
            by_oid=oid_of(oids, row.radius_by_id),
        )
        if row.radius and row.bridge
        else None,
    )


def _check_out(check: Check, port: str, device_id: int | None, labels: Labels) -> CheckOut:
    def text(number: int) -> str:
        return labels.one(number or check.untagged or 0, check.site_id)

    return CheckOut(
        state=check.state,
        reason=check.reason,
        needs=[
            NeedOut(
                vlan=need.vlan,
                text=text(need.vlan) if need.vlan or check.untagged else "",
                why=need.why,
                present=need.present,
            )
            for need in check.needs
        ],
        more=[text(number) for number in check.more[:MORE_MAX]],
        more_count=len(check.more),
        unclear=check.unclear,
        read_at=check.read_at,
        port=port,
        device_id=device_id,
    )


def _run_out(data: dict[str, Any], neighbour: Neighbour) -> RunOut:
    lldp = data.get("lldp") or {}
    return RunOut(
        joined=_time(data.get("joined")),
        restarted=_time(data.get("restarted")),
        failure=str(data.get("failure") or ""),
        speed=data.get("speed"),
        neighbour=", ".join(
            filter(None, [lldp.get("switch"), lldp.get("port") or lldp.get("text")])
        ),
        neighbour_state=neighbour,
        radios=[RadioOut(**radio) for radio in data.get("radios") or []],
    )


@router.get("/wlan/{row_id}")
def read_wlan(
    row_id: Annotated[int, Field(ge=-MAX_DB_ID, le=MAX_DB_ID)], user: GateReader, db: DbDep
) -> WlanOut | None:
    """Zu einer Zeile der Liste: Platz oder, mit Minus, Gerät ohne Platz. None: Die FortiGate hat
    zu diesem Gerät noch nichts gemeldet."""
    data = access_points_out(db, user)
    seats = seats_of(db, data)
    if row_id not in seats:
        # Platz ohne Gerät, oder für diese Person nicht zu sehen
        if any(place.id == row_id for place in data.places):
            return None
        raise HTTPException(status_code=404, detail=GONE)
    seat = seats[row_id]
    device = seat.device
    if device.wlan is None or device.fortigate_id is None:
        return None
    vlans = Vlans(db)
    labels = Labels(vlans)
    check = check_all(db, vlans, [seat], now_utc())[device.id]
    ssids = ssids_of(device, known_ssids(db, {device.fortigate_id})[device.fortigate_id])
    bands = {item["name"]: item["bands"] for item in device.wlan.get("ssids") or []}
    oids = user_oids(db, [row.radius_by_id for row in ssids or []])
    shown = may_check(user)
    return WlanOut(
        online=seat.state == ONLINE,
        ssids=None
        if ssids is None
        else [
            _ssid_out(row, bands.get(row.name, []), check.site_id, labels if shown else None, oids)
            for row in sorted(ssids, key=lambda row: (row.ssid.casefold(), row.name))
        ],
        check=_check_out(
            check,
            seat.end.title if seat.end else "",
            seat.end.device_id if seat.end else None,
            labels,
        )
        if shown
        else None,
        run=_run_out(device.wlan, check.neighbour if shown else ""),
        can_edit=_may_edit(db, user),
    )


# --- VLANs aus RADIUS -------------------------------------------------------------------------


class ChoiceOut(VlanOut):
    # Warum es zur Wahl steht, z. B. „hat in der FortiGate einen Namen“
    hint: str


class RadiusChoices(BaseModel):
    ssid: str
    # Name der FortiGate; die Angabe gilt für alle ihre Access Points
    firewall: str
    picked: list[int]
    choices: list[ChoiceOut]


def _radius_ssid(db: Session, user: CurrentUser, ssid_id: int) -> PlanSsid:
    maintainer(db, user)
    if not user.has_any_role(*NETZ_ROLES):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    row = db.get(PlanSsid, ssid_id)
    if row is None or not row.radius or not row.bridge:
        raise HTTPException(
            status_code=404, detail="An dieser SSID vergibt RADIUS keine VLANs (mehr)."
        )
    return row


@router.get("/ssids/{ssid_id}/radius")
def radius_choices(ssid_id: DbId, user: GateReader, db: DbDep) -> RadiusChoices:
    row = _radius_ssid(db, user, ssid_id)
    names: dict[int, str] = {}
    for vlan in sorted(Vlans(db).rows.values(), key=lambda vlan: (vlan.number, vlan.id)):
        # Dieselbe Nummer kann an jedem Standort anders heißen
        own = "" if vlan.name == f"VLAN {vlan.number}" else vlan.name
        old = names.get(vlan.number)
        names[vlan.number] = own if old is None or old == own else "je Standort verschieden"
    stored = row.radius_vlans or []
    numbers = sorted({*names, *row.named, *stored})
    return RadiusChoices(
        ssid=row.ssid,
        firewall=db.get_one(FgDevice, row.fortigate_id).name,
        picked=row.named if row.radius_vlans is None else stored,
        choices=[
            ChoiceOut(
                number=number,
                text=f"{number} {names.get(number, '')}".strip(),
                hint="hat in der FortiGate einen Namen für RADIUS"
                if number in row.named
                else ""
                if number in names
                else "in der Werkbank nicht angelegt",
            )
            for number in numbers
        ],
    )


class RadiusIn(BaseModel):
    # None: wieder „nicht hinterlegt“; leer: RADIUS vergibt hier keins
    vlans: list[Annotated[int, Field(ge=1, le=4094)]] | None = Field(max_length=RADIUS_MAX)

    @field_validator("vlans")
    @classmethod
    def once(cls, value: list[int] | None) -> list[int] | None:
        return None if value is None else sorted(set(value))


@router.put("/ssids/{ssid_id}/radius")
def set_radius(
    request: Request, ssid_id: DbId, body: RadiusIn, user: GateReader, db: DbDep
) -> dict[str, int]:
    _radius_ssid(db, user, ssid_id)
    lock_racks(db)
    db.expire_all()
    row = _radius_ssid(db, user, ssid_id)
    before = row.radius_vlans
    if before != body.vlans:
        row.radius_vlans = body.vlans
        row.radius_at = now_utc() if body.vlans is not None else None
        row.radius_by = user.display_name[:200] if body.vlans is not None else ""
        row.radius_by_id = user.user_id if body.vlans is not None else None
        firewall = db.get_one(FgDevice, row.fortigate_id).name
        details = {"ssid": row.ssid, "firewall": firewall, "vorher": before, "nachher": body.vlans}
        audit(db, user, request_ip(request), "ssid.radius_vlans", "ssid", row.id, details)
        db.commit()
    return {"id": ssid_id}
