"""Kassettenrahmen: Kassetten einsetzen, tauschen, melden, und vorhandene Kabel zuordnen.

Eine Kassette ist ein Patchkabel mit fester Nummer. Gesteckt und getrennt wird sie wie jedes Kabel
(cables.py, `cassette_id`); hier geht es um den Rahmen. Ihn pflegt, wer sein Gerät pflegt. Beim
Zuordnen bekommt ein Kabel eine neue Nummer, darum muss dort auch eins seiner Enden dazugehören.
"""

from collections.abc import Collection
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks import cable_numbers
from werkbank.modules.racks.cables import (
    NOT_MOUNTED,
    FreeDevice,
    PortRef,
    cable_ends,
    can_cut,
    free_devices,
    log_ends,
    port_refs,
)
from werkbank.modules.racks.cassette_link import (
    CassetteOut,
    cassette_out,
    check_seat,
    length_text,
    log_plugged,
)
from werkbank.modules.racks.common import (
    DbId,
    Reader,
    audit,
    conflict,
    invalid,
    log,
    maintainer,
    may_care,
    none_own,
    rack_access,
    request_ip,
    room_refs,
    touch,
)
from werkbank.modules.racks.devices import own_device
from werkbank.modules.racks.models import (
    CABLE_COLORS,
    CASSETTE_CABLES,
    CASSETTE_REACH,
    FRAME,
    KINDS,
    SLOTS,
    Rack,
    RackCable,
    RackCassette,
    RackDevice,
    RackPort,
    RackPortGroup,
)

router = APIRouter(prefix="/api/racks")
Cable = Literal["cat6a-utp", "cat6a-stp", "om4-lc-lc", "om4-lc-sc", "os2-lc-lc", "os2-lc-sc"]
Length = Literal[80, 180, 250]
Color = Literal["blau", "gelb", "gruen", "rot", "weiss", "schwarz", "violett", "grau"]
Slot = Annotated[int, Field(ge=1, le=SLOTS)]
GONE = "Diese Kassette gibt es nicht mehr."


# --- Lesen ------------------------------------------------------------------------------------


class EndOut(BaseModel):
    port_id: int
    device_id: int
    # z. B. „SW-1, Anschluss 5“
    title: str


class PluggedCassette(CassetteOut):
    # Die beiden Anschlüsse; leer: eingezogen
    ends: list[EndOut]
    # Trennen darf, wer eins der beiden Enden pflegt
    can_unplug: bool


class CableChoice(BaseModel):
    key: str
    kind: str
    name: str


class LengthChoice(BaseModel):
    key: int
    name: str
    reach: int


class ColorChoice(BaseModel):
    key: str
    name: str


class FrameView(BaseModel):
    slots: int
    cassettes: list[PluggedCassette]
    cables: list[CableChoice]
    lengths: list[LengthChoice]
    colors: list[ColorChoice]
    # Vorgabe der nächsten Nummern je Art; leer: Die Art hat keine
    numbers: dict[str, str]
    # Lose Kabel in Reichweite des Rahmens (`loose_cables`)
    loose: int
    mounted: bool
    can_edit: bool
    # Verbinden darf, wer überhaupt etwas pflegt; ob ein Ende dazugehört, prüft das Verbinden
    can_connect: bool


def _frame(db: Session, row: RackDevice | None) -> RackDevice:
    if row is None:
        raise HTTPException(status_code=404, detail="Dieses Gerät gibt es nicht.")
    if row.kind != FRAME:
        raise invalid("Kassetten gibt es nur in einem Kassettenrahmen.")
    return row


def _own_frame(db: Session, user: CurrentUser, device_id: int) -> tuple[RackDevice, NetAccess]:
    row, access = own_device(db, user, device_id)
    return _frame(db, row), access


def _of_frame(db: Session, device_id: int) -> list[RackCassette]:
    query = select(RackCassette).where(RackCassette.device_id == device_id)
    return list(db.scalars(query.order_by(RackCassette.slot)))


def _own_cassette(
    db: Session, user: CurrentUser, cassette_id: int
) -> tuple[RackCassette, RackDevice]:
    """Kassette zum Ändern; der Rahmen ist danach gesperrt."""
    found = db.scalar(select(RackCassette.device_id).where(RackCassette.id == cassette_id))
    if found is None:
        raise HTTPException(status_code=404, detail=GONE)
    frame, access = _own_frame(db, user, found)
    row = db.get(RackCassette, cassette_id, populate_existing=True)
    if row is None:
        raise HTTPException(status_code=404, detail=GONE)
    # Mit der Kassette ändert sich die Nummer am Kabel: Das darf, wer das Kabel ändern darf
    ends = cable_ends(db, [row.cable_id]).get(row.cable_id, []) if row.cable_id else []
    if frame.shared and ends and not can_cut(db, access, ends):
        raise none_own("Geräte")
    return row, frame


@router.get("/geraete/{device_id}/kassetten")
def read_frame(device_id: DbId, user: Reader, db: DbDep) -> FrameView:
    frame = _frame(db, db.get(RackDevice, device_id))
    access = rack_access(db, user)
    rows = _of_frame(db, frame.id)
    ends = cable_ends(db, {row.cable_id for row in rows if row.cable_id is not None})
    return FrameView(
        slots=SLOTS,
        cassettes=[
            PluggedCassette(
                **cassette_out(row).model_dump(),
                ends=[
                    EndOut(port_id=ref.id, device_id=ref.device_id, title=ref.title)
                    for ref in ends.get(row.cable_id or 0, [])
                ],
                can_unplug=can_cut(db, access, ends.get(row.cable_id or 0, [])),
            )
            for row in rows
        ],
        cables=[
            CableChoice(key=key, kind=kind, name=name)
            for key, (kind, name) in CASSETTE_CABLES.items()
        ],
        lengths=[
            LengthChoice(key=key, name=length_text(key), reach=reach)
            for key, reach in CASSETTE_REACH.items()
        ],
        colors=[ColorChoice(key=key, name=name) for key, name in CABLE_COLORS.items()],
        numbers={kind: cable_numbers.next_number(db, kind) for kind in ("kupfer", "lwl")},
        loose=len(_loose(db, frame, access)),
        mounted=frame.rack_id is not None,
        can_edit=may_care(access, frame),
        can_connect=access.any,
    )


# --- Einsetzen, ändern, tauschen --------------------------------------------------------------


def _state(row: RackCassette) -> str:
    out = cassette_out(row)
    parts = [out.label or "ohne Nummer", out.cable_text, out.length_text, out.color_text]
    return ", ".join([*parts, *(["defekt"] if out.defect else [])])


def _saved(
    db: Session,
    request: Request,
    user: CurrentUser,
    frame: RackDevice,
    action: str,
    before: dict[str, str],
    after: dict[str, str],
) -> dict[str, int]:
    """Verlauf am Rahmen, Audit-Eintrag und Speichern"""
    touch(frame, user)
    log(db, user, frame, before, after)
    details = {"geraet": frame.name, "vorher": before, "nachher": after}
    ip = request_ip(request)
    audit(db, user, ip, f"rack_kassette.{action}", "rack_geraet", frame.id, details)
    db.commit()
    return {"count": max(len(before), len(after))}


def _clean(value: str) -> str:
    return plain_text(value, 40)


class CassetteIn(BaseModel):
    cable: Cable
    length: Length
    color: Color
    # null: Die Werkbank vergibt die nächste Nummer; leer: ohne Nummer
    label: str | None = Field(default=None, max_length=40)

    @field_validator("label")
    @classmethod
    def clean_label(cls, value: str | None) -> str | None:
        return None if value is None else _clean(value)


class InsertIn(CassetteIn):
    slots: list[Slot] = Field(min_length=1, max_length=SLOTS)


@router.post("/geraete/{device_id}/kassetten")
def insert(
    request: Request, device_id: DbId, body: InsertIn, user: Reader, db: DbDep
) -> dict[str, int]:
    frame, _ = _own_frame(db, user, device_id)
    slots = sorted(set(body.slots))
    if body.label and len(slots) > 1:
        raise invalid("Eine eigene Nummer geht nur bei einer einzelnen Kassette.")
    taken = {row.slot for row in _of_frame(db, frame.id)}.intersection(slots)
    if taken:
        raise conflict(f"Auf Platz {min(taken)} sitzt inzwischen eine Kassette.")
    if body.label:
        cable_numbers.check_number(db, body.label)
    after = {}
    kind = CASSETTE_CABLES[body.cable][0]
    for slot in slots:
        label = cable_numbers.take_number(db, user, kind) if body.label is None else body.label
        row = RackCassette(
            device_id=frame.id,
            slot=slot,
            cable=body.cable,
            length=body.length,
            color=body.color,
            label=label,
            defect=False,
        )
        db.add(row)
        # Die nächste Nummer muss diese schon sehen
        db.flush()
        after[f"Kassette {slot}"] = _state(row)
    return _saved(db, request, user, frame, "eingesetzt", dict.fromkeys(after, ""), after)


def _set_number(db: Session, user: CurrentUser, row: RackCassette, label: str) -> None:
    """Kassette und ihr gestecktes Kabel heißen gleich."""
    cable = db.get(RackCable, row.cable_id) if row.cable_id is not None else None
    old, row.label = row.label, label
    if cable is not None and cable.label != label:
        ends = cable_ends(db, [cable.id]).get(cable.id, [])
        cable.label = label
        log_ends(db, user, [(ends, old, label)])


@router.put("/kassetten/{cassette_id}")
def change(
    request: Request, cassette_id: DbId, body: CassetteIn, user: Reader, db: DbDep
) -> dict[str, int]:
    """Angaben berichtigen, z. B. die Nummer, die schon auf dem Etikett steht"""
    row, frame = _own_cassette(db, user, cassette_id)
    key, before = f"Kassette {row.slot}", _state(row)
    if row.cable_id is not None and CASSETTE_CABLES[body.cable][0] != row.kind:
        raise conflict("Solange die Kassette steckt, bleibt es bei Kupfer oder LWL.")
    label = row.label if body.label is None else body.label
    if label != row.label:
        cable_numbers.check_number(db, label, row.cable_id, row.id)
    row.cable, row.length, row.color = body.cable, body.length, body.color
    _set_number(db, user, row, label)
    if (after := _state(row)) == before:
        return {"count": 0}
    return _saved(db, request, user, frame, "geaendert", {key: before}, {key: after})


class SwapIn(BaseModel):
    # Nummer der Kassette, die weggeht: Zwei zugleich tauschen sonst zweimal
    label: str = Field(max_length=40)


class SwapOut(BaseModel):
    label: str


@router.post("/kassetten/{cassette_id}/tausch")
def swap(request: Request, cassette_id: DbId, body: SwapIn, user: Reader, db: DbDep) -> SwapOut:
    """Neue Kassette gleicher Bauart am selben Platz, mit neuer Nummer. Steckt sie, bleibt die
    Verbindung."""
    row, frame = _own_cassette(db, user, cassette_id)
    if row.label != body.label:
        raise conflict("Die Kassette ist inzwischen getauscht oder umbenannt.")
    key, before = f"Kassette {row.slot}", _state(row)
    label = cable_numbers.take_number(db, user, row.kind)
    row.defect = False
    _set_number(db, user, row, label)
    _saved(db, request, user, frame, "getauscht", {key: before}, {key: _state(row)})
    return SwapOut(label=label)


class DefectIn(BaseModel):
    defect: bool


@router.put("/kassetten/{cassette_id}/defekt")
def report(
    request: Request, cassette_id: DbId, body: DefectIn, user: Reader, db: DbDep
) -> dict[str, int]:
    row, frame = _own_cassette(db, user, cassette_id)
    if row.defect == body.defect:
        return {"count": 0}
    if row.cable_id is not None:
        raise conflict("Die Kassette steckt inzwischen. Trenn sie zuerst oder tausch sie.")
    key, before = f"Kassette {row.slot}", _state(row)
    row.defect = body.defect
    return _saved(db, request, user, frame, "gemeldet", {key: before}, {key: _state(row)})


@router.delete("/kassetten/{cassette_id}")
def remove(request: Request, cassette_id: DbId, user: Reader, db: DbDep) -> dict[str, int]:
    row, frame = _own_cassette(db, user, cassette_id)
    if row.cable_id is not None:
        raise conflict("Die Kassette steckt noch. Trenn zuerst das Kabel.")
    key, before = f"Kassette {row.slot}", _state(row)
    db.delete(row)
    return _saved(db, request, user, frame, "entnommen", {key: before}, {key: ""})


# --- Vorhandene Kabel zuordnen ----------------------------------------------------------------


class LooseCable(BaseModel):
    id: int
    label: str
    kind: str
    ends: list[EndOut]
    # Freie Kassette, die von der Lage her passt; leer: keine
    cassette_id: int | None


def _reaches(row: RackCassette, frame: RackDevice, ends: Collection[PortRef]) -> bool:
    """Reicht sie laut Hersteller? Ohne Höheneinheit (seitlich) lässt es sich nicht sagen."""
    units = [unit for unit in (frame.unit, *(ref.unit for ref in ends)) if unit is not None]
    return max(units, default=0) - min(units, default=0) <= CASSETTE_REACH[row.length]


def _loose(db: Session, frame: RackDevice, access: NetAccess) -> list[list[PortRef]]:
    """Je loses Kabel, dessen beide Enden im Rack des Rahmens stecken, seine Enden. In andere
    Racks reicht eine Kassette nicht; solche Kabel bleiben lose."""
    if frame.rack_id is None:
        return []
    known = select(RackCassette.cable_id).where(RackCassette.cable_id.is_not(None))
    refs = port_refs(
        db,
        Rack.id == frame.rack_id,
        RackPort.cable_id.is_not(None),
        RackPort.cable_id.not_in(known),
        RackPortGroup.kind.in_({kind for kind, _ in CASSETTE_CABLES.values()}),
    )
    pairs: dict[int, list[PortRef]] = {}
    for ref in refs:
        pairs.setdefault(ref.cable_id or 0, []).append(ref)
    return [ends for ends in pairs.values() if len(ends) == 2 and can_cut(db, access, ends)]


@router.get("/geraete/{device_id}/kassetten/kabel")
def loose_cables(device_id: DbId, user: Reader, db: DbDep) -> list[LooseCable]:
    """Lose Kabel im Rack des Rahmens, je mit einem Vorschlag für die Kassette"""
    frame = _frame(db, db.get(RackDevice, device_id))
    pairs = _loose(db, frame, rack_access(db, user))
    free = [row for row in _of_frame(db, frame.id) if row.cable_id is None and not row.defect]
    ids = {ends[0].cable_id for ends in pairs}
    labels = {
        row.id: row.label for row in db.scalars(select(RackCable).where(RackCable.id.in_(ids)))
    }
    out = []
    # Kabel mit kleiner Anschlussnummer zuerst: Sie sitzen am nächsten an den Plätzen links
    for ends in sorted(pairs, key=lambda pair: (min(ref.number for ref in pair), pair[0].id)):
        near = min(ref.number for ref in ends)
        fitting = [row for row in free if row.kind == ends[0].kind and _reaches(row, frame, ends)]
        best = min(fitting, key=lambda row: (abs(row.slot - near), row.slot), default=None)
        if best is not None:
            free.remove(best)
        cable_id = ends[0].cable_id or 0
        out.append(
            LooseCable(
                id=cable_id,
                label=labels.get(cable_id, ""),
                kind=ends[0].kind,
                ends=[
                    EndOut(port_id=ref.id, device_id=ref.device_id, title=ref.title) for ref in ends
                ],
                cassette_id=best.id if best else None,
            )
        )
    return out


class PairIn(BaseModel):
    cassette_id: DbId
    cable_id: DbId


class AssignIn(BaseModel):
    pairs: list[PairIn] = Field(min_length=1, max_length=SLOTS)


@router.post("/geraete/{device_id}/kassetten/zuordnen")
def assign(
    request: Request, device_id: DbId, body: AssignIn, user: Reader, db: DbDep
) -> dict[str, int]:
    """Die Verbindungen bleiben, die Kabel heißen danach wie ihre Kassette."""
    frame, access = _own_frame(db, user, device_id)
    if frame.rack_id is None:
        raise conflict(NOT_MOUNTED)
    if len({pair.cassette_id for pair in body.pairs}) < len(body.pairs):
        raise invalid("Jede Kassette geht nur einmal.")
    if len({pair.cable_id for pair in body.pairs}) < len(body.pairs):
        raise invalid("Jedes Kabel geht nur einmal.")
    loose = {ends[0].cable_id: ends for ends in _loose(db, frame, access)}
    named, plugged = [], {}
    renamed: tuple[dict[str, str], dict[str, str]] = ({}, {})
    for pair in body.pairs:
        ends = loose.get(pair.cable_id)
        cable = db.get(RackCable, pair.cable_id, with_for_update=True, populate_existing=True)
        if ends is None or cable is None:
            raise conflict("Ein Kabel hat sich inzwischen geändert. Öffne das Fenster neu.")
        row, owner = check_seat(db, pair.cassette_id, ends[0].kind, ends[0].room_id)
        if owner.id != frame.id:
            raise invalid("Diese Kassette sitzt in einem anderen Rahmen.")
        # Ohne eigene Nummer bekommt die Kassette die des Kabels
        row.label = row.label or cable.label
        key = f"Kassette {row.slot}"
        renamed[0][key], renamed[1][key] = cable.label, row.label
        named.append((ends, cable.label, row.label))
        cable.label, row.cable_id = row.label, cable.id
        plugged[cable.id] = [ref.title for ref in ends]
        db.flush()
    log_ends(db, user, named)
    log_plugged(db, user, plugged)
    details = {
        "geraet": frame.name,
        "bezeichnung_vorher": renamed[0],
        "bezeichnung_nachher": renamed[1],
    }
    ip = request_ip(request)
    audit(db, user, ip, "rack_kassette.zugeordnet", "rack_geraet", frame.id, details)
    db.commit()
    return {"count": len(body.pairs)}


# --- Von der Kassette aus verbinden -----------------------------------------------------------


@router.get("/kassetten/{cassette_id}/anschluesse")
def first_ends(cassette_id: DbId, user: Reader, db: DbDep) -> list[FreeDevice]:
    """Freie Anschlüsse für das erste Ende, an eigenen Geräten; das zweite kommt danach wie
    immer (`/anschluesse/{id}/freie`)."""
    access = maintainer(db, user)
    row = db.get(RackCassette, cassette_id)
    if row is None:
        raise HTTPException(status_code=404, detail=GONE)
    frame = db.get_one(RackDevice, row.device_id)
    rack = db.get(Rack, frame.rack_id) if frame.rack_id is not None else None
    if rack is None:
        raise conflict(NOT_MOUNTED)
    refs = port_refs(
        db,
        Rack.room_id == rack.room_id,
        RackPort.cable_id.is_(None),
        RackPortGroup.kind == row.kind,
    )
    own = [ref for ref in refs if access.may_edit(ref.area_id)]
    return free_devices(db, own, room_refs(db), rack.room_id)


# --- Export -----------------------------------------------------------------------------------


HEAD = ("Platz", "Nummer", "Art", "Kabel", "Länge", "Farbe", "Zustand", "Ein Ende", "Anderes Ende")


@router.post("/geraete/{device_id}/kassetten/export")
def export_frame(request: Request, device_id: DbId, user: Reader, db: DbDep) -> Response:
    frame = _frame(db, db.get(RackDevice, device_id))
    rows = _of_frame(db, frame.id)
    ends = cable_ends(db, {row.cable_id for row in rows if row.cable_id is not None})
    lines: list[list[Cell]] = [list(HEAD)]
    for row in rows:
        out = cassette_out(row)
        state = "gesteckt" if row.cable_id is not None else "defekt" if row.defect else "frei"
        titles: list[Cell] = [ref.title for ref in ends.get(row.cable_id or 0, [])]
        lines.append(
            [
                row.slot,
                row.label or None,
                "Kupfer" if row.kind == "kupfer" else "LWL",
                out.cable_text,
                out.length_text,
                out.color_text,
                state,
                *(titles or [None, None]),
            ]
        )
    details = {"geraet": frame.name, "anzahl": len(rows)}
    ip = request_ip(request)
    audit(db, user, ip, "rack_kassette.exportiert", "rack_geraet", frame.id, details)
    db.commit()
    return download([Sheet(name=KINDS[FRAME], rows=lines)], "kassetten.xlsx")
