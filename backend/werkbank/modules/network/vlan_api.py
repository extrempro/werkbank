"""IT-Bestand, Netz: Liste der VLANs, anlegen, ändern, löschen und aus der Firewall übernehmen.

Rechte wie bei den Netzen: lesen mit jedem Recht „Netz“, pflegen nach dem Bereich des VLANs, bei
jeder Anfrage und jedem Eintrag neu geprüft. Regeln für Nummern: vlans.py.
"""

from collections import defaultdict
from collections.abc import Iterable
from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.palette import PaletteColor
from werkbank.core.people import oid_of, user_oids
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.network.areas import NetAccess, OwnAreaRef, access_of
from werkbank.modules.network.device_links import lock_devices, may_read_racks
from werkbank.modules.network.ips import (
    BULK_WAIT_SECONDS,
    ItemId,
    _flush,
    _ip,
    _note,
    _sort_key,
    lock_nets,
)
from werkbank.modules.network.models import VLAN_MAX, NetSubnet, NetVlan
from werkbank.modules.network.responsible import Ref, department_names, require_department
from werkbank.modules.network.service import plain_text
from werkbank.modules.network.sites import SiteRef, site_names, site_ref, site_refs
from werkbank.modules.network.subnets import (
    FOREIGN,
    LIST_ROWS_MAX,
    READ_ROLES,
    DbId,
    Placement,
    Reader,
    _audit,
    _audit_many,
    _audit_values,
    _check_area,
    _check_placement,
    _log_subnet,
    _maintainer,
    _need_firewall,
    _refs,
    _touch,
    _values,
)
from werkbank.modules.network.vlans import (
    EVERYWHERE,
    NAME_MAX,
    Numbers,
    check_number,
    far_net,
    free_color,
    interface_vlan,
    place_text,
    same_place,
    touch,
    vlan_text,
)
from werkbank.modules.racks import port_vlans

router = APIRouter(prefix="/api/netz/vlans")
LINK = "/bestand/netz/vlans"
OBJECT = "netz_vlan"


# --- Lesen ------------------------------------------------------------------------------------


class NetRef(BaseModel):
    id: int
    cidr: str
    name: str
    site: str
    site_id: int | None


class VlanOut(BaseModel):
    id: int
    number: int
    name: str
    color: str
    note: str
    # None: überall
    site: Ref | None
    area: Ref | None
    department: DepartmentRef | None
    nets: list[NetRef]
    can_edit: bool
    # Das VLAN steht an Netzen in Bereichen, die die Person nicht pflegt
    foreign_nets: bool
    # Anschlüsse, an denen es einzeln eingetragen ist, an wie vielen Switches, und ob darunter
    # welche an Geräten sind, die die Person nicht pflegt
    ports: int
    switches: int
    foreign_ports: bool
    created_at: datetime
    updated_at: datetime
    updated_by: str
    updated_by_oid: str | None


class VlanDeviceOut(BaseModel):
    """Ein Switch mit diesem VLAN; Anschlüsse als Text, z. B. „1-24, SFP 1“"""

    id: int
    name: str
    untagged: str
    tagged: str
    # Davon über den Uplink: Am Switch steht dort VLAN 1
    uplink: str = ""


class VlanDetailOut(VlanOut):
    # Standort mit Farbe; None: überall
    site_ref: SiteRef | None
    # Leer ohne Recht „Racks & Kabel“, dann ist `can_see_ports` falsch
    devices: list[VlanDeviceOut]
    # Geräte, an denen es über Anschlüsse läuft, die alle VLANs weitergeben
    through: list[VlanDeviceOut]
    can_see_ports: bool


class VlansOut(BaseModel):
    vlans: list[VlanOut]
    areas: list[Ref]
    # Bereiche, in die die Person VLANs legen darf
    own_areas: list[OwnAreaRef]
    sites: list[SiteRef]
    departments: list[DepartmentRef]
    # Darf die Person ein VLAN ohne Bereich anlegen?
    without_area: bool
    can_create: bool
    can_manage: bool
    can_firewall: bool


def _nets(db: Session, ids: Iterable[int] | None = None) -> dict[int, list[NetSubnet]]:
    """VLAN → seine Netze, nach Adresse"""
    query = select(NetSubnet).where(NetSubnet.vlan_id.is_not(None))
    if ids is not None:
        query = query.where(NetSubnet.vlan_id.in_(set(ids)))
    out: dict[int, list[NetSubnet]] = defaultdict(list)
    for row in sorted(db.scalars(query), key=lambda row: _sort_key(row.cidr.split("/")[0])):
        out[row.vlan_id or 0].append(row)
    return out


def _outs(
    db: Session, user: CurrentUser, access: NetAccess, rows: list[NetVlan], sites: dict[int, str]
) -> list[VlanOut]:
    departments = department_refs(db)
    ports = port_vlans.ports_with(db, [row.id for row in rows])
    foreign = port_vlans.foreign_devices(
        db, user, {port.device_id for found in ports.values() for port in found}
    )
    nets = _nets(db, [row.id for row in rows])
    oids = user_oids(db, [row.updated_by_id for row in rows])

    def ref(names: dict[int, str], key: int | None) -> Ref | None:
        return Ref(id=key, name=names[key]) if key is not None and key in names else None

    return [
        VlanOut(
            id=row.id,
            number=row.number,
            name=row.name,
            color=row.color,
            note=row.note,
            site=ref(sites, row.site_id),
            area=ref(access.areas, row.area_id),
            department=departments.get(row.department_id or 0),
            nets=[
                NetRef(
                    id=net.id,
                    cidr=net.cidr,
                    name=net.name,
                    site=sites.get(net.site_id or 0, ""),
                    site_id=net.site_id,
                )
                for net in nets[row.id]
            ],
            can_edit=access.may_edit(row.area_id),
            foreign_nets=any(not access.may_edit(net.area_id) for net in nets[row.id]),
            ports=len(ports[row.id]),
            switches=len({port.device_id for port in ports[row.id]}),
            foreign_ports=any(port.device_id in foreign for port in ports[row.id]),
            created_at=row.created_at,
            updated_at=row.updated_at,
            updated_by=row.updated_by,
            updated_by_oid=oid_of(oids, row.updated_by_id),
        )
        for row in rows
    ]


def _sorted(db: Session, sites: dict[int, str]) -> list[NetVlan]:
    return sorted(
        db.scalars(select(NetVlan)),
        key=lambda row: (row.number, sites.get(row.site_id or 0, "").casefold(), row.id),
    )


@router.get("")
def list_vlans(user: Reader, db: DbDep) -> VlansOut:
    access, sites = access_of(db, user), site_names(db)
    return VlansOut(
        vlans=_outs(db, user, access, _sorted(db, sites), sites),
        areas=_refs(access.areas),
        own_areas=access.own_areas(),
        sites=site_refs(db),
        departments=list(department_refs(db).values()),
        without_area=access.may_place(None),
        can_create=access.any,
        can_manage=access.admin,
        can_firewall=access.any and user.has_any_role(Role.FORTIGATE_READER),
    )


# --- Aus Firewall und Switches ------------------------------------------------------------------


class SuggestionOut(BaseModel):
    number: int
    name: str
    # Wo es steht, z. B. „firewall-01: vlan20“
    sources: list[str]
    # Schon eingetragen: überall bzw. an diesen Standorten
    everywhere: bool
    sites: list[int]


class Suggestions:
    """VLANs anderer Systeme, je Nummer einmal, mit dem, was schon eingetragen ist"""

    def __init__(self, db: Session) -> None:
        self.known: dict[int, list[NetVlan]] = defaultdict(list)
        for row in db.scalars(select(NetVlan)):
            self.known[row.number].append(row)
        self.found: dict[int, SuggestionOut] = {}

    def add(self, number: int, name: str, source: str) -> None:
        row = self.found.setdefault(
            number,
            SuggestionOut(
                number=number,
                name=name or f"VLAN {number}",
                sources=[],
                everywhere=any(row.site_id is None for row in self.known[number]),
                sites=[row.site_id for row in self.known[number] if row.site_id is not None],
            ),
        )
        row.sources.append(source)

    def sorted(self) -> dict[int, SuggestionOut]:
        return dict(sorted(self.found.items()))


def _firewall(db: Session) -> dict[int, SuggestionOut]:
    """VLANs der Interfaces aus dem FortiGate-Abruf, auch solche ohne Adresse"""
    from werkbank.modules.monitoring.fortigate.collector import latest_snapshot
    from werkbank.modules.monitoring.fortigate.models import FgDevice

    out = Suggestions(db)
    for device in db.scalars(
        select(FgDevice).where(FgDevice.enabled.is_(True)).order_by(FgDevice.position, FgDevice.id)
    ):
        snapshot = latest_snapshot(db, device.id)
        data = snapshot.data if snapshot is not None else None
        for item in (data.get("interfaces") or []) if isinstance(data, dict) else []:
            number = interface_vlan(item) if isinstance(item, dict) else None
            if number is None:
                continue
            name = plain_text(item.get("name"), NAME_MAX)
            alias = plain_text(item.get("alias"), NAME_MAX)
            out.add(number, alias or name, f"{device.name}: {alias or name}")
    return out.sorted()


def _switches(db: Session) -> dict[int, SuggestionOut]:
    """VLANs, die verknüpfte Switches gemeldet haben; das ab Werk nur, wenn es einen Namen hat"""
    from werkbank.modules.racks.vlan_compare import DEFAULT_VLAN, read_vlans

    out = Suggestions(db)
    for switch, number, name in read_vlans(db):
        if number != DEFAULT_VLAN:
            out.add(number, plain_text(name, NAME_MAX), switch)
    return out.sorted()


def _need_racks(user: CurrentUser) -> None:
    if not may_read_racks(user):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")


@router.get("/firewall")
def firewall_suggestions(user: Reader, db: DbDep) -> list[SuggestionOut]:
    _maintainer(db, user)
    _need_firewall(user)
    return list(_firewall(db).values())


@router.get("/switches")
def switch_suggestions(user: Reader, db: DbDep) -> list[SuggestionOut]:
    _maintainer(db, user)
    _need_racks(user)
    return list(_switches(db).values())


class FirewallPick(BaseModel):
    number: int = Field(ge=1, le=VLAN_MAX)
    name: str = Field(min_length=1, max_length=NAME_MAX)


class FirewallIn(Placement):
    items: list[FirewallPick] = Field(min_length=1, max_length=LIST_ROWS_MAX)


def _to_ports(db: Session) -> None:
    """Neue VLANs stehen gleich an den Anschlüssen, an denen ihre Nummer schon gelesen ist.
    `lock_nets` hält der Aufrufer."""
    from werkbank.modules.racks.vlan_auto import fill_open

    fill_open(db)


def _apply_picks(
    ip: str | None,
    body: FirewallIn,
    user: CurrentUser,
    db: Session,
    known: dict[int, SuggestionOut],
    source: Literal["firewall", "switches"],
) -> int:
    """Legt die gewählten VLANs an. `lock_nets` hält der Aufrufer, gespeichert ist es erst mit
    seinem `commit`."""
    _check_area(access_of(db, user), body.area_id)
    require_department(db, body.department_id)
    _check_placement(db, body)
    gone = {"firewall": "steht nicht mehr in der Firewall", "switches": "meldet kein Switch mehr"}
    numbers = Numbers(db, user)
    for pick in body.items:
        found = known.get(pick.number)
        if found is None:
            raise HTTPException(status_code=409, detail=f"VLAN {pick.number} {gone[source]}.")
        check_number(db, pick.number, body.site_id)
        name = plain_text(pick.name, NAME_MAX) or found.name
        numbers.get(pick.number, body.site_id, body.area_id, body.department_id, name)
    lines = [f"{row.id}: {vlan_text(row)}" for row in numbers.added]
    _audit_many(db, user, ip, f"netz_vlan.aus_{source}", OBJECT, {}, lines)
    _to_ports(db)
    return len(lines)


def add_switch_vlans(db: Session, user: CurrentUser, ip: str | None, body: FirewallIn) -> int:
    """VLANs anlegen, die verknüpfte Switches melden; mit denselben Rechten wie auf der Seite.
    Sperre und `commit` hat der Aufrufer."""
    _need_racks(user)
    _maintainer(db, user)
    return _apply_picks(ip, body, user, db, _switches(db), "switches")


@router.post("/firewall/apply")
def firewall_apply(request: Request, body: FirewallIn, user: Reader, db: DbDep) -> dict[str, int]:
    _need_firewall(user)
    _maintainer(db, user)
    lock_nets(db)
    count = _apply_picks(_ip(request), body, user, db, _firewall(db), "firewall")
    db.commit()
    return {"count": count}


@router.post("/switches/apply")
def switches_apply(request: Request, body: FirewallIn, user: Reader, db: DbDep) -> dict[str, int]:
    _need_racks(user)
    _maintainer(db, user)
    lock_nets(db)
    count = add_switch_vlans(db, user, _ip(request), body)
    db.commit()
    return {"count": count}


# --- Excel ------------------------------------------------------------------------------------


class ExportIn(BaseModel):
    # None: alle
    ids: list[ItemId] | None = Field(default=None, max_length=MAX_IDS)


@router.post("/export")
def export_vlans(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    wanted = None if body.ids is None else set(body.ids)
    sites = site_names(db)
    found = [row for row in _sorted(db, sites) if wanted is None or row.id in wanted]
    rows: list[list[Cell]] = [
        [
            "VLAN",
            "Name",
            "Standort",
            "Netze",
            "Anschlüsse",
            "Switches",
            "Bereich",
            "Zuständig",
            "Notiz",
        ]
    ]
    for out in _outs(db, user, access_of(db, user), found, sites):
        rows.append(
            [
                out.number,
                out.name,
                out.site.name if out.site else EVERYWHERE,
                ", ".join(net.cidr for net in out.nets) or None,
                out.ports or None,
                out.switches or None,
                out.area.name if out.area else None,
                out.department.name if out.department else None,
                out.note or None,
            ]
        )
    _audit(
        db, user, _ip(request), "netz_vlans.exportiert", OBJECT, "mehrere", {"anzahl": len(found)}
    )
    db.commit()
    return download([Sheet(name="VLANs", rows=rows)], "vlans.xlsx")


# --- Anlegen, ändern, löschen -----------------------------------------------------------------


class VlanIn(Placement):
    """Ohne Standort gilt das VLAN überall."""

    number: int = Field(ge=1, le=VLAN_MAX)
    name: str = Field(min_length=1, max_length=NAME_MAX)
    # Ohne Angabe: beim Anlegen die am seltensten genutzte, beim Ändern bleibt sie
    color: PaletteColor | None = None
    note: str = Field(default="", max_length=2000)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, NAME_MAX)
        if not text:
            raise ValueError("Bitte einen Namen eintragen.")
        return text

    @field_validator("note")
    @classmethod
    def clean_note(cls, value: str) -> str:
        return _note(value, 2000)


def _forbidden() -> HTTPException:
    return HTTPException(status_code=403, detail="Dieses VLAN gehört nicht zu deinen Bereichen.")


def _vlan(db: Session, vlan_id: int, *, lock: bool = False) -> NetVlan:
    row = db.get(NetVlan, vlan_id, with_for_update=lock or None, populate_existing=lock)
    if row is None:
        raise HTTPException(status_code=404, detail="Dieses VLAN gibt es nicht.")
    return row


def _own(db: Session, user: CurrentUser, vlan_id: int) -> tuple[NetVlan, NetAccess]:
    """VLAN zum Ändern: gesperrt und nur, wenn die Person seinen Bereich pflegt"""
    if not access_of(db, user).may_edit(_vlan(db, vlan_id).area_id):
        raise _forbidden()
    lock_nets(db)
    # Nach dem Warten erneut: Bereich und Freigabe können sich geändert haben
    row = _vlan(db, vlan_id, lock=True)
    access = access_of(db, user)
    if not access.may_edit(row.area_id):
        raise _forbidden()
    return row, access


def _facts(db: Session, row: NetVlan) -> dict[str, str]:
    """Werte fürs Audit-Log"""
    areas = access_names(db)
    return {
        "Nummer": str(row.number),
        "Name": row.name,
        "Farbe": row.color,
        "Standort": place_text(db, row.site_id),
        "Bereich": areas.get(row.area_id or 0, ""),
        "Zuständig": department_names(db).get(row.department_id or 0, ""),
        "Notiz": row.note,
    }


def access_names(db: Session) -> dict[int, str]:
    from werkbank.modules.network.models import NetArea

    return {key: name for key, name in db.execute(select(NetArea.id, NetArea.name)).all()}


@router.post("")
def create_vlan(request: Request, body: VlanIn, user: Reader, db: DbDep) -> dict[str, int]:
    _maintainer(db, user)
    lock_nets(db)
    _check_area(access_of(db, user), body.area_id)
    require_department(db, body.department_id)
    _check_placement(db, body)
    check_number(db, body.number, body.site_id)
    row = NetVlan(
        number=body.number,
        name=body.name,
        color=body.color or free_color(db),
        note=body.note,
        site_id=body.site_id,
        area_id=body.area_id,
        department_id=body.department_id,
    )
    touch(row, user)
    db.add(row)
    _flush(db, "Diese Nummer gibt es schon.")
    details = _audit_values(_facts(db, row))
    _audit(db, user, _ip(request), "netz_vlan.angelegt", OBJECT, str(row.id), details)
    _to_ports(db)
    db.commit()
    return {"id": row.id}


@router.get("/{vlan_id}")
def get_vlan(vlan_id: ItemId, user: Reader, db: DbDep) -> VlanDetailOut:
    row = _vlan(db, vlan_id)
    out = _outs(db, user, access_of(db, user), [row], site_names(db))[0]
    racks = may_read_racks(user)
    devices, through = _devices(db, row) if racks else ([], [])
    return VlanDetailOut(
        **out.model_dump(),
        site_ref=site_ref(db, row.site_id),
        devices=devices,
        through=through,
        can_see_ports=racks,
    )


def _devices(db: Session, row: NetVlan) -> tuple[list[VlanDeviceOut], list[VlanDeviceOut]]:
    """Switches, an denen das VLAN einzeln steht, und die, durch die es sonst noch läuft"""
    # Erst hier: Das Modul braucht seinerseits die VLANs
    from werkbank.modules.racks.vlan_uplink import over_uplink

    ports: dict[int, tuple[list[str], list[str]]] = defaultdict(lambda: ([], []))
    found = port_vlans.ports_with(db, [row.id])[row.id]
    for port in found:
        ports[port.device_id][0 if port.untagged else 1].append(port.name)
    behind = over_uplink(db, row.number, {port.device_id for port in found if port.untagged})
    behind_names: dict[int, list[str]] = defaultdict(list)
    for port in found:
        if port.untagged and port.port_id in behind:
            behind_names[port.device_id].append(port.name)
    everything = port_vlans.devices_with_all(db)
    sites = port_vlans.sites_of(db, everything)
    through = {
        device_id: names
        for device_id, names in everything.items()
        if same_place(sites.get(device_id), row.site_id)
    }
    names = port_vlans.names_of(db, {*ports, *through})
    order = sorted(names, key=lambda key: (names[key].casefold(), key))
    text = port_vlans.names_text
    return (
        [
            VlanDeviceOut(
                id=key,
                name=names[key],
                untagged=text(ports[key][0]),
                tagged=text(ports[key][1]),
                uplink=text(behind_names[key]),
            )
            for key in order
            if key in ports
        ],
        [
            VlanDeviceOut(id=key, name=names[key], untagged="", tagged=text(through[key]))
            for key in order
            if key in through
        ],
    )


@router.put("/{vlan_id}")
def update_vlan(
    request: Request, vlan_id: ItemId, body: VlanIn, user: Reader, db: DbDep
) -> dict[str, int]:
    _own(db, user, vlan_id)
    require_department(db, body.department_id)
    return change_vlan(request, vlan_id, body, user, db)


def change_vlan(
    request: Request, vlan_id: int, body: VlanIn, user: CurrentUser, db: Session
) -> dict[str, int]:
    """Auch für den Import: Dort behalten vorhandene VLANs ihre Abteilung, auch keine."""
    row, access = _own(db, user, vlan_id)
    if body.area_id is None or body.area_id != row.area_id:
        _check_area(access, body.area_id)
    _check_placement(db, body)
    check_number(db, body.number, body.site_id, skip=row.id)
    if net := far_net(db, row.id, body.site_id):
        raise HTTPException(
            status_code=409,
            detail=f"Das Netz {net.cidr} mit diesem VLAN liegt an einem anderen Standort: "
            f"{place_text(db, net.site_id)}. Stell das VLAN erst auf „überall“, dann die Netze "
            "um und danach das VLAN auf seinen neuen Standort.",
        )
    # Zieht ein Switch um, bleiben seine VLANs stehen; bearbeiten lassen sie sich trotzdem
    moves = body.site_id != row.site_id
    if moves and (name := port_vlans.far_port(db, row.id, body.site_id)):
        # Namen von Geräten sieht nur, wer Racks lesen darf
        where = f"von „{name}“" if may_read_racks(user) else "eines Switches"
        raise HTTPException(
            status_code=409,
            detail=f"Das VLAN steht an Anschlüssen {where}, und das Gerät steht an einem "
            "anderen Standort. Nimm es dort zuerst von den Anschlüssen.",
        )
    before = _facts(db, row)
    row.number = body.number
    row.name = body.name
    row.color = body.color or row.color
    row.note = body.note
    row.site_id = body.site_id
    row.area_id = body.area_id
    row.department_id = body.department_id
    touch(row, user)
    _flush(db, "Diese Nummer gibt es schon.")
    details = {"vorher": _audit_values(before), "nachher": _audit_values(_facts(db, row))}
    _audit(db, user, _ip(request), "netz_vlan.geaendert", OBJECT, str(row.id), details)
    db.commit()
    return {"id": row.id}


def _remove(db: Session, user: CurrentUser, row: NetVlan, nets: list[NetSubnet]) -> None:
    """Die Netze bleiben, ohne VLAN; das steht auch in ihrem Verlauf"""
    for net in nets:
        before = _values(db, net)
        net.vlan_id = None
        _touch(net, user)
        _log_subnet(db, user, net, before, _values(db, net))
    db.flush()
    db.delete(row)


FOREIGN_NETS = "steht an Netzen, die nicht zu deinen Bereichen gehören"
FOREIGN_PORTS = "steht an Anschlüssen von Geräten, die du nicht pflegst"


def _with_foreign_ports(db: Session, user: CurrentUser, vlan_ids: Iterable[int]) -> set[int]:
    """VLANs daraus, die an Geräten stehen, die die Person nicht pflegt"""
    ports = port_vlans.ports_with(db, list(vlan_ids))
    foreign = port_vlans.foreign_devices(
        db, user, {port.device_id for found in ports.values() for port in found}
    )
    return {
        vlan_id
        for vlan_id, found in ports.items()
        if any(port.device_id in foreign for port in found)
    }


@router.delete("/{vlan_id}")
def delete_vlan(request: Request, vlan_id: ItemId, user: Reader, db: DbDep) -> dict[str, int]:
    row, access = _own(db, user, vlan_id)
    lock_devices(db)
    nets = _nets(db, [row.id])[row.id]
    if any(not access.may_edit(net.area_id) for net in nets):
        raise HTTPException(status_code=409, detail=f"Das VLAN {FOREIGN_NETS}.")
    if _with_foreign_ports(db, user, [row.id]):
        raise HTTPException(status_code=409, detail=f"Das VLAN {FOREIGN_PORTS}.")
    ports = port_vlans.release_vlans(db, user, [row.id])
    details: dict[str, Any] = {
        **_audit_values(_facts(db, row)),
        "netze": len(nets),
        "anschluesse": ports,
    }
    _audit(db, user, _ip(request), "netz_vlan.geloescht", OBJECT, str(row.id), details)
    _remove(db, user, row, nets)
    db.commit()
    return {"netze": len(nets), "anschluesse": ports}


# --- Mehrfachbearbeitung ----------------------------------------------------------------------


class VlanBulk(BaseModel):
    ids: list[ItemId] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["bereich", "standort", "abteilung", "loeschen"]
    # Neuer Bereich, Standort (None: überall) oder neue Abteilung (None: keine)
    value: DbId | None = None


def _bulk_target(db: Session, access: NetAccess, body: VlanBulk, sites: dict[int, str]) -> str:
    """Neuer Wert als Text; prüft, ob es ihn gibt und die Person ihn setzen darf"""
    if body.action == "bereich":
        _check_area(access, body.value)
        return access.areas.get(body.value or 0, "ohne Bereich")
    if body.action == "standort":
        _check_placement(db, Placement(site_id=body.value))
        return sites.get(body.value or 0, EVERYWHERE)
    if body.action == "abteilung":
        require_department(db, body.value)
        return department_names(db).get(body.value or 0, "ohne")
    return ""


class Places:
    """Wo jede Nummer gilt, auch während mehrere VLANs nacheinander umziehen"""

    def __init__(self, rows: Iterable[NetVlan]) -> None:
        self.found: dict[int, dict[int, int | None]] = defaultdict(dict)
        for row in rows:
            self.found[row.number][row.id] = row.site_id

    def move(self, row: NetVlan, site_id: int | None) -> bool:
        others = self.found[row.number]
        if any(key != row.id and same_place(place, site_id) for key, place in others.items()):
            return False
        others[row.id] = site_id
        return True


def _plan(
    db: Session, user: CurrentUser, access: NetAccess, body: VlanBulk
) -> tuple[Plan, list[NetVlan]]:
    sites = site_names(db)
    target = _bulk_target(db, access, body, sites)
    everything = list(db.scalars(select(NetVlan).order_by(NetVlan.id)))
    found = [row for row in everything if row.id in set(body.ids)]
    plan = Plan(delete=body.action == "loeschen")
    known = {row.id for row in found}
    for missing in dict.fromkeys(body.ids):
        if missing not in known:
            plan.add_blocked(missing, "gibt es nicht mehr")
    nets, departments, places = _nets(db, known), department_names(db), Places(everything)
    blocked = _with_foreign_ports(db, user, known) if plan.delete else set[int]()
    ports = port_vlans.ports_with(db, known) if plan.delete else {}
    for row in found:
        used = nets[row.id]
        if not access.may_edit(row.area_id):
            plan.add_blocked(row.id, FOREIGN)
        elif body.action == "loeschen":
            if any(not access.may_edit(net.area_id) for net in used):
                plan.add_blocked(row.id, FOREIGN_NETS)
            elif row.id in blocked:
                plan.add_blocked(row.id, FOREIGN_PORTS)
            else:
                text = "1 Netz" if len(used) == 1 else f"{len(used)} Netze"
                if count := len(ports.get(row.id, [])):
                    text += f", {count} {'Anschluss' if count == 1 else 'Anschlüsse'}"
                plan.add_change(row.id, vlan_text(row), text, "gelöscht")
        else:
            current, before = {
                "bereich": (row.area_id, access.areas.get(row.area_id or 0, "ohne Bereich")),
                "standort": (row.site_id, sites.get(row.site_id or 0, EVERYWHERE)),
                "abteilung": (row.department_id, departments.get(row.department_id or 0, "ohne")),
            }[body.action]
            if current == body.value:
                plan.same.append(row.id)
            elif body.action == "standort" and any(
                not same_place(net.site_id, body.value) for net in used
            ):
                plan.add_blocked(row.id, "hat ein Netz an einem anderen Standort")
            elif body.action == "standort" and port_vlans.far_port(db, row.id, body.value):
                plan.add_blocked(row.id, "steht an einem Gerät an einem anderen Standort")
            elif body.action == "standort" and not places.move(row, body.value):
                plan.add_blocked(row.id, "die Nummer gibt es dort schon")
            else:
                plan.add_change(row.id, vlan_text(row), before, target)
    return plan, found


@router.post("/bulk/preview")
def bulk_preview(body: VlanBulk, user: Reader, db: DbDep) -> BulkPreview:
    plan, _ = _plan(db, user, _maintainer(db, user), body)
    preview = plan.preview(len(set(body.ids)))
    if body.action == "loeschen" and plan.change:
        preview.warning = (
            "Die Netze und Anschlüsse bleiben. Dort sind diese VLANs danach nicht mehr eingetragen."
        )
    return preview


@router.post("/bulk/apply")
def bulk_apply(
    request: Request, body: VlanBulk, user: Reader, db: DbDep, settings: SettingsDep
) -> BulkResult:
    _maintainer(db, user)
    lock_nets(db)
    lock_devices(db)
    plan, _ = _plan(db, user, _maintainer(db, user), body)
    return run_bulk(db, settings, "netz.vlan", user, body, _ip(request), plan)


@register_bulk("netz.vlan", VlanBulk, ("VLAN", "VLANs"), LINK, READ_ROLES)
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: VlanBulk, ip: str | None
) -> BulkResult:
    lock_nets(db, BULK_WAIT_SECONDS)
    lock_devices(db, BULK_WAIT_SECONDS)
    # Rechte je VLAN jetzt prüfen, auch wenn die Aktion erst später im Hintergrund läuft
    plan, found = _plan(db, user, _maintainer(db, user), body)
    chosen = set(plan.change)
    nets = _nets(db, chosen)
    lines: list[str] = []
    if body.action == "loeschen":
        port_vlans.release_vlans(db, user, chosen)
    for row in found:
        if row.id not in chosen:
            continue
        lines.append(f"{row.id}: {vlan_text(row)}, {place_text(db, row.site_id)}")
        if body.action == "loeschen":
            _remove(db, user, row, nets[row.id])
            continue
        if body.action == "bereich":
            row.area_id = body.value
        elif body.action == "standort":
            row.site_id = body.value
        else:
            row.department_id = body.value
        touch(row, user)
        # Nacheinander, wie in `Places` durchgespielt
        db.flush()
    result = plan.result()
    details = {"wert": body.value, "gleich": result.unchanged}
    _audit_many(db, user, ip, f"netz_vlan.mehrfach_{body.action}", OBJECT, details, lines)
    db.commit()
    return result
