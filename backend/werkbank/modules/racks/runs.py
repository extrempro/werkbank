"""Feste Leitungen: fest verlegt zwischen zwei Patchfeldern, einmal eingetragen.

Eine feste Leitung belegt an beiden Patchfeldern gleich viele Anschlüsse nacheinander; der erste
gehört zum ersten, der zweite zum zweiten. Danach steckt man nur noch vorn. Pflegen darf sie,
wer mindestens eins der beiden Patchfelder pflegt.

Bis 0.413 hießen sie „Strecken“; Adressen der Schnittstelle, Schlüssel im Audit-Log und die
Kennung der Liste beim Import heißen weiter so.
"""

from collections.abc import Collection
from dataclasses import asdict
from datetime import date, datetime
from typing import Literal, Self

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

from werkbank.config import Settings
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.people import oid_of, user_oids
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.network.service import plain_text
from werkbank.modules.network.sites import SiteRef, site_refs
from werkbank.modules.racks import run_tests
from werkbank.modules.racks.cables import PATCH, PortRef, cable_ends, port_refs
from werkbank.modules.racks.common import (
    CABLES,
    FOREIGN,
    RACK_ROLES,
    DbId,
    Reader,
    RoomRef,
    area_ids,
    audit,
    conflict,
    device_rooms,
    invalid,
    lock_racks,
    log,
    maintainer,
    none_own,
    rack_access,
    request_ip,
)
from werkbank.modules.racks.fiber import LWL, Fiber, check_fiber, fiber_text
from werkbank.modules.racks.models import (
    PORTS_MAX,
    Rack,
    RackDevice,
    RackPort,
    RackPortGroup,
    RackRun,
)
from werkbank.modules.racks.places import seat_text
from werkbank.modules.racks.plan_models import PlanPlace
from werkbank.modules.racks.ports import kind_text, plug_name
from werkbank.modules.racks.reach import Reach, best_of, run_reaches
from werkbank.modules.racks.room_names import room_title

router = APIRouter(prefix="/api/racks/strecken")
NAME_TAKEN = "Eine feste Leitung mit diesem Namen gibt es schon."
# Wie in bulk_api.py: im Hintergrund länger auf die Reihe warten
BULK_WAIT_SECONDS = 30
END_COLUMNS = ("Standort", "Raum", "Patchfeld", "Platz", "Stecker")


# --- Lesen ------------------------------------------------------------------------------------


class RunEnd(BaseModel):
    device_id: int
    device: str
    place: str
    room: RoomRef | None
    # Steckerform der belegten Anschlüsse, z. B. „LC“; leer: am Patchfeld nicht angegeben
    plug: str


class RunOut(BaseModel):
    id: int
    name: str
    kind: str
    kind_text: str
    # Fasertyp bei LWL; leer: nicht angegeben
    fiber: str
    count: int
    # Zahl der Prüfprotokolle, Nummern mit Protokoll und Nummern, deren jüngstes Mängel nennt
    tests: int
    tested: int
    faults: int
    tested_on: date | None
    # Höchste Geschwindigkeit in Gbit/s, die voraussichtlich geht, und wie viele Nummern sie
    # schaffen (reach.py); leer: nicht beurteilbar
    reach: int | None
    reach_count: int
    # Nummern, an denen auf mindestens einer Seite ein Kabel steckt
    used: int
    a: RunEnd
    b: RunEnd
    # Bereiche der beiden Patchfelder
    areas: list[int]
    can_edit: bool
    created_at: datetime
    updated_at: datetime
    updated_by: str
    updated_by_oid: str | None


class RunsOut(BaseModel):
    runs: list[RunOut]
    can_create: bool


def room_of(device: RackDevice, rack: Rack | None, rooms: dict[int, RoomRef]) -> RoomRef | None:
    return rooms.get((rack.room_id if rack else device.room_id) or 0)


def seat_of(device: RackDevice, rack: Rack | None, rooms: dict[int, RoomRef]) -> str:
    if rack is not None:
        return seat_text(rack.name, device.unit, device.side, device.edge, facing=False)
    room = room_of(device, None, rooms)
    return f"{room_title(room.name)}, ohne Rack" if room else "nicht eingebaut"


def _plugs(db: Session, run_ids: Collection[int]) -> dict[tuple[int, int], str]:
    """Steckerform je fester Leitung und Patchfeld; mehrere, wenn es dort verschiedene sind"""
    found: dict[tuple[int, int], list[str]] = {}
    for run_id, device_id, kind, plug in db.execute(
        select(RackPort.run_id, RackPortGroup.device_id, RackPortGroup.kind, RackPortGroup.plug)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .where(RackPort.run_id.in_(run_ids))
        .distinct()
        .order_by(RackPortGroup.plug)
    ):
        if run_id is not None and (text := plug_name(kind, plug)):
            found.setdefault((run_id, device_id), []).append(text)
    return {key: ", ".join(dict.fromkeys(plugs)) for key, plugs in found.items()}


def _mine(access: NetAccess, devices: Collection[RackDevice]) -> bool:
    return any(access.may_edit(device.area_id) for device in devices)


def run_ids_in(db: Session, room_id: int) -> set[int]:
    """Feste Leitungen, die in diesem Raum enden"""
    here = (
        select(RackDevice.id)
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .where(func.coalesce(Rack.room_id, RackDevice.room_id) == room_id)
    )
    ends = or_(RackRun.a_device_id.in_(here), RackRun.b_device_id.in_(here))
    return set(db.scalars(select(RackRun.id).where(ends)))


def list_of(db: Session, user: CurrentUser, ids: Collection[int] | None = None) -> list[RunOut]:
    query = select(RackRun).order_by(func.lower(RackRun.name))
    if ids is not None:
        query = query.where(RackRun.id.in_(ids))
    runs = list(db.scalars(query))
    if not runs:
        return []
    access = rack_access(db, user)
    rooms = device_rooms(db)
    device_ids = {device_id for run in runs for device_id in (run.a_device_id, run.b_device_id)}
    found = {
        device.id: (device, rack)
        for device, rack in db.execute(
            select(RackDevice, Rack)
            .outerjoin(Rack, Rack.id == RackDevice.rack_id)
            .where(RackDevice.id.in_(device_ids))
        ).all()
    }
    used = {
        run_id: int(count)
        for run_id, count in db.execute(
            select(RackPort.run_id, func.count(RackPort.run_no.distinct()))
            .where(RackPort.run_id.in_([run.id for run in runs]), RackPort.cable_id.is_not(None))
            .group_by(RackPort.run_id)
        ).all()
    }
    plugs = _plugs(db, [run.id for run in runs])
    tested = run_tests.tested_of(db, runs)
    best = {run_id: best_of(found) for run_id, found in run_reaches(db, runs).items()}
    oids = user_oids(db, [run.updated_by_id for run in runs])

    def end(run_id: int, device_id: int) -> RunEnd:
        device, rack = found[device_id]
        return RunEnd(
            device_id=device.id,
            device=device.name,
            place=seat_of(device, rack, rooms),
            room=room_of(device, rack, rooms),
            plug=plugs.get((run_id, device_id), ""),
        )

    return [
        RunOut(
            id=run.id,
            name=run.name,
            kind=run.kind,
            kind_text=kind_text(run.kind),
            fiber=run.fiber,
            **asdict(tested[run.id]),
            reach=best.get(run.id, (None, 0))[0],
            reach_count=best.get(run.id, (None, 0))[1],
            count=run.count,
            used=used.get(run.id, 0),
            a=end(run.id, run.a_device_id),
            b=end(run.id, run.b_device_id),
            areas=area_ids(found[key][0] for key in (run.a_device_id, run.b_device_id)),
            can_edit=_mine(access, [found[run.a_device_id][0], found[run.b_device_id][0]]),
            created_at=run.created_at,
            updated_at=run.updated_at,
            updated_by=run.updated_by,
            updated_by_oid=oid_of(oids, run.updated_by_id),
        )
        for run in runs
        # Zwischen den Abfragen entstandene Geräte zeigt der nächste Abruf
        if run.a_device_id in found and run.b_device_id in found
    ]


@router.get("")
def list_runs(user: Reader, db: DbDep) -> RunsOut:
    return RunsOut(runs=list_of(db, user), can_create=rack_access(db, user).any)


class RunPort(BaseModel):
    port_id: int
    name: str
    label: str
    # Was vorn steckt, z. B. „SW-1, SFP 1“; leer: frei
    connected: str


class RunLine(BaseModel):
    no: int
    a: RunPort | None
    b: RunPort | None


class RunDetailOut(BaseModel):
    run: RunOut
    lines: list[RunLine]
    # Neueste zuerst
    tests: list[run_tests.RunTestOut]
    # Standorte der beiden Enden mit Farbe; einer, wenn es derselbe ist
    sites: list[SiteRef]
    # Was jede Nummer voraussichtlich überträgt, ab Nr. 1; nur bei LWL
    reaches: list[Reach]


# Vor „/{run_id}“, sonst hielte FastAPI das Wort für eine Kennung
class PanelOut(BaseModel):
    id: int
    name: str
    place: str
    room: str
    site: str
    # Anschlüsse, hinter denen noch keine feste Leitung liegt
    free: int
    can_edit: bool


@router.get("/patchfelder")
def list_panels(user: Reader, db: DbDep) -> list[PanelOut]:
    """Eingebaute Patchfelder mit freien Anschlüssen für eine neue feste Leitung."""
    access = maintainer(db, user)
    rooms = device_rooms(db)
    line = aliased(RackPort)
    rows = db.execute(
        select(RackDevice, Rack, func.count(RackPort.id))
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .join(RackPortGroup, RackPortGroup.device_id == RackDevice.id)
        .join(RackPort, RackPort.group_id == RackPortGroup.id)
        .where(
            RackDevice.kind == PATCH,
            RackPort.run_id.is_(None),
            RackPort.id.not_in(select(PlanPlace.port_id).where(PlanPlace.port_id.is_not(None))),
            RackPort.id.not_in(select(line.panel_port_id).where(line.panel_port_id.is_not(None))),
        )
        .group_by(RackDevice.id, Rack.id)
        .order_by(func.lower(RackDevice.name))
    ).all()
    return [
        PanelOut(
            id=device.id,
            name=device.name,
            place=seat_of(device, rack, rooms),
            room=room.name,
            site=room.site,
            free=int(free),
            can_edit=access.may_edit(device.area_id),
        )
        for device, rack, free in rows
        if (room := room_of(device, rack, rooms)) is not None
    ]


@router.get("/{run_id}")
def read_run(run_id: DbId, user: Reader, db: DbDep) -> RunDetailOut:
    found = list_of(db, user, [run_id])
    if not found:
        raise HTTPException(status_code=404, detail="Diese feste Leitung gibt es nicht mehr.")
    run = found[0]
    refs = port_refs(db, RackPort.run_id == run_id)
    ends = cable_ends(db, {ref.cable_id for ref in refs if ref.cable_id is not None})
    sides: dict[tuple[int, int], RunPort] = {}
    for ref in refs:
        other = next((end for end in ends.get(ref.cable_id or 0, []) if end.id != ref.id), None)
        sides[ref.device_id, ref.run_no or 0] = RunPort(
            port_id=ref.id,
            name=ref.name,
            label=ref.label,
            connected=other.title if other else "",
        )
    site_ids = {end.room.site_id for end in (run.a, run.b) if end.room}
    return RunDetailOut(
        run=run,
        lines=[
            RunLine(
                no=no,
                a=sides.get((run.a.device_id, no)),
                b=sides.get((run.b.device_id, no)),
            )
            for no in range(1, run.count + 1)
        ],
        tests=run_tests.tests_of(db, run_id),
        sites=[site for site in site_refs(db) if site.id in site_ids],
        reaches=run_reaches(db, db.scalars(select(RackRun).where(RackRun.id == run_id)).all()).get(
            run_id, []
        ),
    )


# --- Anlegen, umbenennen, löschen -------------------------------------------------------------


class RunName(BaseModel):
    name: str = Field(min_length=1, max_length=40)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, 40)
        if not text:
            raise ValueError("Bitte einen Namen eintragen.")
        return text


class RunEdit(RunName):
    # null: bleibt, wie er ist
    fiber: Fiber | None = None


class RunIn(RunName):
    # Nur bei LWL
    fiber: Fiber = ""
    # Erster Anschluss auf jeder Seite; weiter geht es der Reihe nach
    a_port_id: DbId
    b_port_id: DbId
    count: int = Field(ge=1, le=PORTS_MAX)


def _device_of(db: Session, port_id: int) -> RackDevice:
    device = db.scalars(
        select(RackDevice)
        .join(RackPortGroup, RackPortGroup.device_id == RackDevice.id)
        .join(RackPort, RackPort.group_id == RackPortGroup.id)
        .where(RackPort.id == port_id)
        .execution_options(populate_existing=True)
    ).first()
    if device is None:
        raise HTTPException(status_code=404, detail="Diesen Anschluss gibt es nicht mehr.")
    return device


def _slice(db: Session, device: RackDevice, port_id: int, count: int) -> list[PortRef]:
    """`count` Anschlüsse ab dem ersten, alle gleicher Art und hinten noch frei."""
    if device.kind != PATCH:
        raise conflict(
            f"{device.name} ist kein Patchfeld. Feste Leitungen enden nur an Patchfeldern."
        )
    if device.rack_id is None and device.room_id is None:
        raise conflict(
            f"{device.name} ist nicht eingebaut. Bau es zuerst in ein Rack ein oder gib seinen "
            "Raum an."
        )
    refs = port_refs(db, RackDevice.id == device.id)
    start = next(index for index, ref in enumerate(refs) if ref.id == port_id)
    chosen = refs[start : start + count]
    free = 0
    for ref in chosen:
        used = any((ref.run_id, ref.plan_place_id, ref.line_port_id))
        if used or ref.kind.lower() != chosen[0].kind.lower():
            break
        free += 1
    if free < count:
        raise conflict(
            f"Bei {device.name} {'ist' if free == 1 else 'sind'} ab Anschluss {chosen[0].name} "
            f"nur {free} passende Anschlüsse nacheinander frei."
        )
    return chosen


def _flush(db: Session) -> None:
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise conflict(NAME_TAKEN) from None


def _text(run: RackRun, far: RackDevice) -> str:
    return f"{run.count}-mal {kind_text(run.kind)} nach {far.name}"


def _log_run(
    db: Session,
    user: CurrentUser,
    run: RackRun,
    devices: tuple[RackDevice, RackDevice],
    old: str | None,
    new: str | None,
) -> None:
    """Verlauf an beiden Patchfeldern; `old` und `new` sind der Name der Leitung, None: keine."""
    for device, far in (devices, devices[::-1]):
        before = {} if old is None else {"Feste Leitung": f"{old}, {_text(run, far)}"}
        after = {} if new is None else {"Feste Leitung": f"{new}, {_text(run, far)}"}
        log(db, user, device, before, after, CABLES)


def _audit(
    db: Session,
    request: Request,
    user: CurrentUser,
    action: str,
    run: RackRun,
    devices: tuple[RackDevice, RackDevice],
    **more: str,
) -> None:
    details = {
        "name": run.name,
        "art": run.kind,
        "anzahl": run.count,
        "enden": [device.name for device in devices],
        **more,
    }
    ip = request_ip(request)
    audit(db, user, ip, f"rack_strecke.{action}", "rack_strecke", run.id, details)


@router.post("")
def create_run(request: Request, body: RunIn, user: Reader, db: DbDep) -> dict[str, int]:
    def checked() -> tuple[RackDevice, RackDevice]:
        access = maintainer(db, user)
        devices = (_device_of(db, body.a_port_id), _device_of(db, body.b_port_id))
        if not _mine(access, devices):
            raise none_own("Patchfelder")
        return devices

    # Vor und nach dem Warten: Bereich und Anschlüsse können sich inzwischen geändert haben
    checked()
    lock_racks(db)
    a_device, b_device = checked()
    if a_device.id == b_device.id:
        raise invalid("Eine feste Leitung braucht zwei verschiedene Patchfelder.")
    a_ports = _slice(db, a_device, body.a_port_id, body.count)
    b_ports = _slice(db, b_device, body.b_port_id, body.count)
    if a_ports[0].kind.lower() != b_ports[0].kind.lower():
        raise conflict(
            f"Die Arten passen nicht zusammen: {kind_text(a_ports[0].kind)} und "
            f"{kind_text(b_ports[0].kind)}."
        )
    check_fiber(a_ports[0].kind, body.fiber)
    run = RackRun(
        name=body.name,
        kind=a_ports[0].kind,
        fiber=body.fiber,
        count=body.count,
        a_device_id=a_device.id,
        b_device_id=b_device.id,
        updated_by=user.display_name[:200],
        updated_by_id=user.user_id,
    )
    db.add(run)
    _flush(db)
    for ports in (a_ports, b_ports):
        for no, ref in enumerate(ports, start=1):
            db.execute(
                update(RackPort).where(RackPort.id == ref.id).values(run_id=run.id, run_no=no)
            )
    devices = (a_device, b_device)
    _log_run(db, user, run, devices, None, run.name)
    _audit(db, request, user, "angelegt", run, devices)
    db.commit()
    return {"id": run.id}


def _devices(db: Session, run: RackRun) -> tuple[RackDevice, RackDevice]:
    return (
        db.get_one(RackDevice, run.a_device_id, populate_existing=True),
        db.get_one(RackDevice, run.b_device_id, populate_existing=True),
    )


def own_run(
    db: Session, user: CurrentUser, run_id: int
) -> tuple[RackRun, tuple[RackDevice, RackDevice]]:
    def checked(row: RackRun | None) -> tuple[RackRun, tuple[RackDevice, RackDevice]]:
        if row is None:
            raise HTTPException(status_code=404, detail="Diese feste Leitung gibt es nicht mehr.")
        devices = _devices(db, row)
        if not _mine(rack_access(db, user), devices):
            raise none_own("Patchfelder")
        return row, devices

    checked(db.get(RackRun, run_id))
    lock_racks(db)
    return checked(db.get(RackRun, run_id, with_for_update=True, populate_existing=True))


@router.put("/{run_id}")
def update_run(
    request: Request, run_id: DbId, body: RunEdit, user: Reader, db: DbDep
) -> dict[str, int]:
    """Ändert Namen und Fasertyp"""
    run, devices = own_run(db, user, run_id)
    if body.fiber is not None and body.fiber != run.fiber:
        before = _set_fiber(db, user, run, devices, body.fiber)
        now = fiber_text(run.fiber)
        _audit(db, request, user, "geaendert", run, devices, fasertyp=now, fasertyp_vorher=before)
    before = run.name
    if before != body.name:
        run.name = body.name
        run.updated_by = user.display_name[:200]
        run.updated_by_id = user.user_id
        _flush(db)
        _log_run(db, user, run, devices, before, run.name)
        _audit(db, request, user, "geaendert", run, devices, vorher=before)
    db.commit()
    return {"id": run.id}


def _set_fiber(
    db: Session,
    user: CurrentUser,
    run: RackRun,
    devices: tuple[RackDevice, RackDevice],
    fiber: str,
) -> str:
    """Setzt den Fasertyp, mit Verlauf an beiden Patchfeldern; liefert den alten als Text"""
    check_fiber(run.kind, fiber)
    before, run.fiber = fiber_text(run.fiber), fiber
    run.updated_by = user.display_name[:200]
    run.updated_by_id = user.user_id
    key = f"Fasertyp von {run.name}"
    for device in devices:
        log(db, user, device, {key: before}, {key: fiber_text(fiber)}, CABLES)
    return before


def _remove(db: Session, user: CurrentUser, run: RackRun) -> None:
    """Nimmt die Leitung hinten von den Patchfeldern; Kabel vorn bleiben stecken."""
    _log_run(db, user, run, _devices(db, run), run.name, None)
    db.execute(update(RackPort).where(RackPort.run_id == run.id).values(run_id=None, run_no=None))
    db.delete(run)


@router.delete("/{run_id}")
def delete_run(
    request: Request, run_id: DbId, user: Reader, db: DbDep, settings: SettingsDep
) -> dict[str, bool]:
    run, devices = own_run(db, user, run_id)
    _audit(db, request, user, "geloescht", run, devices)
    files = run_tests.file_keys(db, [run.id])
    _remove(db, user, run)
    db.commit()
    run_tests.remove_files(settings, files)
    return {"deleted": True}


# --- Mehrere ändern --------------------------------------------------------------------------


class RunBulk(BaseModel):
    ids: list[DbId] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["loeschen", "faser"]
    # Pflicht bei „faser“; leer nimmt den Typ weg
    fiber: Fiber | None = None

    @model_validator(mode="after")
    def needs_fiber(self) -> Self:
        if self.action == "faser" and self.fiber is None:
            raise ValueError("Der Fasertyp fehlt.")
        return self


def _plan(db: Session, user: CurrentUser, body: RunBulk) -> tuple[Plan, list[RunOut]]:
    maintainer(db, user)
    runs = list_of(db, user, set(body.ids))
    plan = Plan(delete=body.action == "loeschen")
    known = {run.id for run in runs}
    for item_id in dict.fromkeys(body.ids):
        if item_id not in known:
            plan.add_blocked(item_id, "gibt es nicht mehr")
    for run in runs:
        if not run.can_edit:
            plan.add_blocked(run.id, FOREIGN)
        elif body.action == "faser":
            if run.kind.lower() != LWL:
                plan.add_blocked(run.id, "ist kein LWL")
            elif run.fiber == (body.fiber or ""):
                plan.same.append(run.id)
            else:
                before, after = fiber_text(run.fiber), fiber_text(body.fiber or "")
                plan.add_change(run.id, run.name, before or "ohne", after or "ohne")
        else:
            ends = f"{run.a.device} und {run.b.device}, {run.used} von {run.count} belegt"
            plan.add_change(run.id, run.name, ends, "gelöscht")
    return plan, runs


@router.post("/bulk/preview")
def run_bulk_preview(body: RunBulk, user: Reader, db: DbDep) -> BulkPreview:
    plan, _ = _plan(db, user, body)
    preview = plan.preview(len(set(body.ids)))
    if plan.change and body.action == "loeschen":
        preview.warning = (
            "Wege über diese festen Leitungen enden danach am Patchfeld. "
            "Ihre Prüfprotokolle werden mit gelöscht."
        )
    return preview


@router.post("/bulk/apply")
def run_bulk_apply(
    request: Request, body: RunBulk, user: Reader, db: DbDep, settings: SettingsDep
) -> BulkResult:
    maintainer(db, user)
    lock_racks(db)
    plan, _ = _plan(db, user, body)
    return run_bulk(db, settings, "racks.strecke", user, body, request_ip(request), plan)


@register_bulk(
    "racks.strecke",
    RunBulk,
    ("feste Leitung", "feste Leitungen"),
    "/bestand/racks/kabel?reiter=fest",
    RACK_ROLES,
)
def _apply_runs(
    db: Session, settings: Settings, user: CurrentUser, body: RunBulk, ip: str | None
) -> BulkResult:
    lock_racks(db, BULK_WAIT_SECONDS)
    # Rechte je Eintrag jetzt prüfen, auch wenn die Aktion erst später im Hintergrund läuft
    plan, runs = _plan(db, user, body)
    chosen = set(plan.change)
    if body.action == "faser":
        _apply_fiber(db, user, body.fiber or "", ip, [run.id for run in runs if run.id in chosen])
        return plan.result()
    files = run_tests.file_keys(db, chosen)
    lines = []
    for run in runs:
        if run.id in chosen:
            lines.append(f"{run.id}: {run.name} ({run.a.device} und {run.b.device})")
            _remove(db, user, db.get_one(RackRun, run.id, populate_existing=True))
    for start in range(0, max(len(lines), 1), 200):
        details = {"anzahl": len(lines), "liste": lines[start : start + 200]}
        action = "rack_strecke.mehrfach_loeschen"
        audit(db, user, ip, action, "rack_strecke", "mehrere", details)
    db.commit()
    run_tests.remove_files(settings, files)
    return plan.result()


def _apply_fiber(
    db: Session, user: CurrentUser, fiber: str, ip: str | None, ids: list[int]
) -> None:
    names = []
    for run_id in ids:
        run = db.get_one(RackRun, run_id, populate_existing=True)
        _set_fiber(db, user, run, _devices(db, run), fiber)
        names.append(f"{run.id}: {run.name}")
    for start in range(0, max(len(names), 1), 200):
        details = {
            "fasertyp": fiber_text(fiber),
            "anzahl": len(names),
            "liste": names[start : start + 200],
        }
        action = "rack_strecke.mehrfach_geaendert"
        audit(db, user, ip, action, "rack_strecke", "mehrere", details)
    db.commit()


# --- Excel ------------------------------------------------------------------------------------


class ExportIn(BaseModel):
    # None: alle
    ids: list[DbId] | None = Field(default=None, max_length=MAX_IDS)


@router.post("/export")
def export_runs(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    runs = list_of(db, user, set(body.ids) if body.ids is not None else None)
    rows: list[list[Cell]] = [
        [
            "Feste Leitung",
            "Art",
            "Fasertyp",
            "Anzahl",
            "Belegt",
            *(f"{side}: {part}" for side in ("Von", "Nach") for part in END_COLUMNS),
            "Zuletzt geprüft am",
            "Nummern geprüft",
            "Nummern mit Mängeln",
            "Schafft voraussichtlich bis (Gbit/s)",
            "Nummern mit dieser Geschwindigkeit",
        ]
    ]
    for run in runs:
        row: list[Cell] = [
            run.name,
            run.kind_text,
            fiber_text(run.fiber) or None,
            run.count,
            run.used,
        ]
        for end in (run.a, run.b):
            row += [
                end.room.site if end.room else None,
                end.room.name if end.room else None,
                end.device,
                end.place,
                end.plug or None,
            ]
        row += [run.tested_on, run.tested, run.faults, run.reach, run.reach_count or None]
        rows.append(row)
    ip = request_ip(request)
    audit(
        db, user, ip, "rack_strecken.exportiert", "rack_strecke", "mehrere", {"anzahl": len(runs)}
    )
    db.commit()
    return download([Sheet(name="Feste Leitungen", rows=rows)], "feste-leitungen.xlsx")
