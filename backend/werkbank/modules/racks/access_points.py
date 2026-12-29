"""Access Points auf dem Grundriss: setzen, verschieben, tauschen, löschen.

Pflegen darf, wer den Bereich des Platzes pflegt, wie bei Racks (racks/common.py). Ein Tausch
zwischen zwei Plätzen verlangt beide Bereiche. Die Geräte selbst liest die Werkbank aus der
FortiGate (access_point_sync.py) und schreibt nie dorthin.
"""

from typing import Annotated, Any, Literal, Self

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID, MAX_IDS
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import Sheet, download
from werkbank.modules.inventory.models import InventoryFloor
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.network.ips import _note
from werkbank.modules.network.service import plain_text
from werkbank.modules.network.subnets import INVENTORY_ROLES
from werkbank.modules.racks.access_point_links import (
    AUDIT_TYPE,
    device_text,
    log_place,
    place_values,
)
from werkbank.modules.racks.access_point_list import ListRow, list_rows, may_check, sheet_rows
from werkbank.modules.racks.access_point_view import (
    AccessPointsOut,
    PlaceDetailOut,
    SocketPanel,
    access_points_out,
    fits,
    place_detail,
    sees_new,
    sees_stock,
    sockets_out,
)
from werkbank.modules.racks.access_point_wlan_api import router as wlan_router
from werkbank.modules.racks.cables import port_refs
from werkbank.modules.racks.common import (
    RACK_ROLES,
    DbId,
    Reader,
    audit,
    audit_values,
    check_area,
    conflict,
    forbidden,
    invalid,
    lock_racks,
    maintainer,
    rack_access,
    request_ip,
)
from werkbank.modules.racks.models import RackPort
from werkbank.modules.racks.plan_models import (
    ACCESS_POINT,
    BY_HAND,
    NAME_MAX,
    NOTE_MAX,
    PlanDevice,
    PlanPlace,
)

router = APIRouter(prefix="/api/racks/access-points")
router.include_router(wlan_router)
# Lesen darf, wer Standorte sieht: mit „Racks & Kabel“ oder über den IT-Bestand. Alles andere
# verlangt „Racks & Kabel“ (`Reader`) und den Bereich.
PlanReader = Annotated[CurrentUser, Depends(require_roles(*RACK_ROLES, *INVENTORY_ROLES))]
Percent = Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]

NAME_TAKEN = "Diesen Namen gibt es schon. Bitte einen anderen wählen."
GONE = "Diesen Access Point gibt es nicht mehr."


# --- Lesen ------------------------------------------------------------------------------------


@router.get("")
def list_access_points(user: PlanReader, db: DbDep) -> AccessPointsOut:
    return access_points_out(db, user)


@router.get("/liste")
def list_everywhere(user: Reader, db: DbDep) -> list[ListRow]:
    """Über alle Standorte, mit dem Anschluss am Switch."""
    return list_rows(db, user)


class ExportIn(BaseModel):
    # Wie in der Liste, Geräte ohne Platz mit Minus; None: alle
    ids: list[Annotated[int, Field(ge=-MAX_DB_ID, le=MAX_DB_ID)]] | None = Field(
        default=None, max_length=MAX_IDS
    )


@router.post("/export")
def export_access_points(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    rows = list_rows(db, user)
    if body.ids is not None:
        wanted = set(body.ids)
        rows = [row for row in rows if row.id in wanted]
    sheet = Sheet(
        name="Access Points",
        rows=sheet_rows(rows, user.has_any_role(Role.FORTIGATE_READER), may_check(user)),
    )
    details = {"anzahl": len(rows)}
    audit(db, user, request_ip(request), "access_point.exportiert", AUDIT_TYPE, "mehrere", details)
    db.commit()
    return download([sheet], "access-points.xlsx")


@router.get("/anschluesse")
def list_sockets(floor_id: Annotated[DbId, Query()], user: Reader, db: DbDep) -> list[SocketPanel]:
    """Anschlüsse an Patchfeldern zur Auswahl, die nächsten Patchfelder zuerst."""
    maintainer(db, user)
    return sockets_out(db, floor_id)


@router.get("/{place_id}")
def read_access_point(place_id: DbId, user: PlanReader, db: DbDep) -> PlaceDetailOut:
    row = db.get(PlanPlace, place_id)
    if row is None:
        raise HTTPException(status_code=404, detail=GONE)
    return place_detail(db, user, row)


# --- Eingaben ---------------------------------------------------------------------------------


class DeviceIn(BaseModel):
    """Was am Platz hängt: ein Gerät aus der FortiGate, eins von Hand oder keins."""

    source: Literal["fortigate", "hand", "ohne"]
    # Nur bei „fortigate“; darf auch an einem anderen Platz hängen, dann wechseln beide
    device_id: DbId | None = None
    # Platz, an dem das Gerät laut Oberfläche hängt; leer: noch nicht eingezeichnet
    from_place_id: DbId | None = None
    # Nur bei „hand“, mindestens eins davon
    model: str = Field(default="", max_length=80)
    serial: str = Field(default="", max_length=80)

    @field_validator("model", "serial")
    @classmethod
    def clean(cls, value: str) -> str:
        return plain_text(value, 80)

    @model_validator(mode="after")
    def complete(self) -> Self:
        if self.source == "fortigate" and self.device_id is None:
            raise ValueError("Bitte ein Gerät wählen.")
        if self.source == "hand" and not (self.model or self.serial):
            raise ValueError("Bitte Modell oder Seriennummer eintragen.")
        return self


class PlaceIn(BaseModel):
    name: str = Field(min_length=1, max_length=NAME_MAX)
    area_id: DbId | None = None
    port_id: DbId | None = None
    needs_poe: bool = True
    # None: bleibt, wie sie ist
    note: str | None = Field(default=None, max_length=NOTE_MAX)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, NAME_MAX)
        if not text:
            raise ValueError("Bitte einen Namen eintragen.")
        return text

    @field_validator("note")
    @classmethod
    def clean_note(cls, value: str | None) -> str | None:
        return None if value is None else _note(value, NOTE_MAX)


class PositionIn(BaseModel):
    """Lage in Prozent des ungedrehten Grundrisses"""

    x: Percent
    y: Percent


class PlaceCreate(PlaceIn):
    floor_id: DbId
    # None: Die Etage hat keinen Grundriss
    position: PositionIn | None = None
    device: DeviceIn


# --- Prüfen und Schreiben ---------------------------------------------------------------------


def _own_place(db: Session, user: CurrentUser, place_id: int) -> tuple[PlanPlace, NetAccess]:
    def checked(row: PlanPlace | None) -> tuple[PlanPlace, NetAccess]:
        if row is None:
            raise HTTPException(status_code=404, detail=GONE)
        access = rack_access(db, user)
        if not access.may_edit(row.area_id):
            raise forbidden("Dieser Access Point")
        return row, access

    # Vor und nach dem Warten: Bereich und Freigabe können sich inzwischen geändert haben
    checked(db.get(PlanPlace, place_id))
    lock_racks(db)
    return checked(db.get(PlanPlace, place_id, with_for_update=True, populate_existing=True))


def _check_port(db: Session, row: PlanPlace, port_id: int | None) -> None:
    if port_id is None or port_id == row.port_id:
        return
    found = port_refs(db, RackPort.id == port_id)
    if not found:
        raise invalid("Diesen Anschluss gibt es nicht mehr.")
    ref = found[0]
    if not fits(ref):
        raise invalid("Wähl einen Netzwerkanschluss am Patchfeld, hinter dem keine Strecke liegt.")
    if ref.room_id is None:
        raise invalid("Dieses Patchfeld ist nicht eingebaut. Bau es zuerst in ein Rack ein.")
    if ref.plan_place_id is not None:
        raise conflict(f"An „{ref.title}“ ist schon {ref.plan_place} aufgelegt.")


def _fill(row: PlanPlace, body: PlaceIn, user: CurrentUser) -> None:
    if body.note is not None:
        # Auch bei gleichem Text: Sonst ließe sich die Notiz durch Raten herausfinden
        if not sees_stock(user):
            raise invalid("Die Notiz ändert nur, wer den IT-Bestand lesen darf.")
        row.note = body.note
    row.name = body.name
    row.area_id = body.area_id
    row.port_id = body.port_id
    row.needs_poe = body.needs_poe


def _flush(db: Session) -> None:
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        if "uq_plan_places_name" in str(exc.orig):
            raise conflict(NAME_TAKEN) from None
        raise conflict("Das hat sich gerade geändert. Bitte neu laden.") from None


def _holder(db: Session, device_id: int) -> PlanPlace | None:
    return db.scalars(select(PlanPlace).where(PlanPlace.device_id == device_id)).first()


def _by_hand(db: Session, row: PlanPlace, body: DeviceIn) -> PlanDevice:
    """Neues Gerät von Hand. Kennt die Werkbank die Seriennummer schon, ist es dieses Gerät."""
    known = (
        db.scalars(
            select(PlanDevice).where(func.lower(PlanDevice.serial) == func.lower(body.serial))
        )
        .unique()
        .first()
        if body.serial
        else None
    )
    if known is None:
        device = PlanDevice(source=BY_HAND, model=body.model, serial=body.serial)
        db.add(device)
        _flush(db)
        return device
    holder = _holder(db, known.id)
    if holder is not None and holder.id != row.id:
        raise conflict(f"Das Gerät mit dieser Seriennummer hängt schon bei {holder.name}.")
    if known.source == BY_HAND:
        known.model = body.model
    return known


def _set_device(
    db: Session, user: CurrentUser, access: NetAccess, row: PlanPlace, body: DeviceIn
) -> PlanPlace | None:
    """Hängt das Gerät an den Platz. Zurück kommt der Platz, mit dem getauscht wurde."""
    old_id = row.device_id
    other: PlanPlace | None = None
    if body.source == "ohne":
        new_id = None
    elif body.source == "hand":
        new_id = _by_hand(db, row, body).id
    else:
        device = db.get(PlanDevice, body.device_id, with_for_update=True)
        other = _holder(db, device.id) if device else None
        # Neue Geräte sieht nur die IT; für andere gibt es sie hier nicht
        if device is None or (other is None and not sees_new(user)):
            raise invalid("Dieses Gerät gibt es nicht mehr. Bitte neu laden.")
        if other is not None and other.id != row.id and not access.may_edit(other.area_id):
            raise forbidden(f"{other.name}")
        # Hat jemand das Gerät inzwischen umgehängt, soll es nicht still von dort verschwinden
        if other is not None and other.id not in (row.id, body.from_place_id):
            raise conflict(f"Das Gerät hängt inzwischen bei {other.name}. Bitte neu laden.")
        if other is None and body.from_place_id is not None:
            raise conflict("Das Gerät hängt nicht mehr an diesem Platz. Bitte neu laden.")
        new_id = device.id
    if new_id == old_id:
        return None
    # Erst beide lösen: Ein Gerät hängt nie an zwei Plätzen
    row.device_id = None
    if other is not None:
        other.device_id = None
    db.flush()
    row.device_id = new_id
    if other is not None:
        other.device_id = old_id
    db.flush()
    if other is None:
        _drop_unused(db, old_id)
    return other


def _drop_unused(db: Session, device_id: int | None) -> None:
    """Von Hand eingetragene Geräte gibt es nur an einem Platz; im Verlauf bleiben sie lesbar."""
    device = db.get(PlanDevice, device_id) if device_id is not None else None
    if device is not None and device.source == BY_HAND:
        db.delete(device)
        db.flush()


@router.post("")
def create_access_point(
    request: Request, body: PlaceCreate, user: Reader, db: DbDep
) -> dict[str, int]:
    maintainer(db, user)
    lock_racks(db)
    access = rack_access(db, user)
    check_area(db, access, body.area_id)
    # Festhalten: Die Etage bleibt, solange der Platz entsteht (Gegenstück: locations.py)
    if db.get(InventoryFloor, body.floor_id, with_for_update={"read": True}) is None:
        raise invalid("Diese Etage gibt es nicht mehr.")
    row = PlanPlace(kind=ACCESS_POINT, floor_id=body.floor_id, note="")
    _check_port(db, row, body.port_id)
    if body.position is not None:
        row.x, row.y = round(body.position.x, 2), round(body.position.y, 2)
    _fill(row, body, user)
    db.add(row)
    _flush(db)
    if body.device.source == "fortigate" and _holder(db, body.device.device_id or 0):
        raise conflict("Dieses Gerät ist inzwischen schon eingezeichnet. Bitte neu laden.")
    _set_device(db, user, access, row, body.device)
    values = place_values(db, row)
    log_place(db, user, row, None, values)
    details = audit_values(values)
    audit(db, user, request_ip(request), "access_point.angelegt", AUDIT_TYPE, row.id, details)
    db.commit()
    return {"id": row.id}


def _save(
    db: Session,
    request: Request,
    user: CurrentUser,
    row: PlanPlace,
    before: dict[str, str],
    action: str,
    **more: Any,
) -> dict[str, int]:
    after = place_values(db, row)
    if log_place(db, user, row, before, after):
        details = {"vorher": audit_values(before), "nachher": audit_values(after), **more}
        audit(db, user, request_ip(request), f"access_point.{action}", AUDIT_TYPE, row.id, details)
    db.commit()
    return {"id": row.id}


@router.put("/{place_id}")
def update_access_point(
    request: Request, place_id: DbId, body: PlaceIn, user: Reader, db: DbDep
) -> dict[str, int]:
    row, access = _own_place(db, user, place_id)
    if body.area_id is None or body.area_id != row.area_id:
        check_area(db, access, body.area_id)
    _check_port(db, row, body.port_id)
    before = place_values(db, row)
    _fill(row, body, user)
    _flush(db)
    return _save(db, request, user, row, before, "geaendert")


@router.put("/{place_id}/lage")
def move_access_point(
    request: Request, place_id: DbId, body: PositionIn, user: Reader, db: DbDep
) -> dict[str, int]:
    row, _ = _own_place(db, user, place_id)
    before = place_values(db, row)
    row.x, row.y = round(body.x, 2), round(body.y, 2)
    db.flush()
    return _save(db, request, user, row, before, "verschoben")


@router.put("/{place_id}/geraet")
def swap_device(
    request: Request, place_id: DbId, body: DeviceIn, user: Reader, db: DbDep
) -> dict[str, int]:
    """Gerät tauschen, herausnehmen oder mit einem anderen Platz wechseln. Der Platz bleibt."""
    row, access = _own_place(db, user, place_id)
    before = place_values(db, row)
    old = device_text(db.get(PlanDevice, row.device_id) if row.device_id is not None else None)
    other = _set_device(db, user, access, row, body)
    if other is not None:
        now = device_text(db.get(PlanDevice, row.device_id) if row.device_id is not None else None)
        log_place(db, user, other, {"Gerät": now}, {"Gerät": old})
        details = {"name": other.name, "vorher": now, "nachher": old, "getauscht_mit": row.name}
        ip = request_ip(request)
        audit(db, user, ip, "access_point.getauscht", AUDIT_TYPE, other.id, details)
    more = {"getauscht_mit": other.name} if other else {}
    return _save(db, request, user, row, before, "getauscht", **more)


@router.delete("/{place_id}")
def delete_access_point(
    request: Request, place_id: DbId, user: Reader, db: DbDep
) -> dict[str, bool]:
    """Der Platz geht mit seinem Verlauf. Ein Gerät aus der FortiGate ist danach wieder „noch
    nicht eingezeichnet“, der Eintrag im IT-Bestand bleibt."""
    row, _ = _own_place(db, user, place_id)
    values = audit_values(place_values(db, row))
    audit(db, user, request_ip(request), "access_point.geloescht", AUDIT_TYPE, row.id, values)
    device_id = row.device_id
    db.delete(row)
    db.flush()
    _drop_unused(db, device_id)
    db.commit()
    return {"deleted": True}
