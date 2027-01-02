"""Kassetten und ihre Kabel: Welche Kassette ist welches Kabel, und was ist gerade frei?

Eine Kassette ist kein Halt im Weg, sondern das Kabel selbst. Darum hat sie keinen Anschluss, und
hier steht nur, was Kabel (cables.py) und Kabelnummern darüber wissen müssen. Kassetten einsetzen,
tauschen und zuordnen: cassettes.py.
"""

from collections.abc import Collection, Iterable, Mapping

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.sessions import CurrentUser
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.racks.common import CABLES, conflict, log, may_care
from werkbank.modules.racks.models import (
    CABLE_COLORS,
    CASSETTE_CABLES,
    CASSETTE_REACH,
    Rack,
    RackCassette,
    RackDevice,
)
from werkbank.modules.racks.places import seat_text


class CassetteRef(BaseModel):
    """Kassette, aus der ein Kabel kommt"""

    id: int
    device_id: int
    device: str
    slot: int


class CassetteOut(BaseModel):
    id: int
    slot: int
    label: str
    # kupfer oder lwl
    kind: str
    cable: str
    cable_text: str
    # In Zentimetern
    length: int
    length_text: str
    # So viele Höheneinheiten weit reicht sie laut Hersteller
    reach: int
    color: str
    color_text: str
    defect: bool
    # Leer: eingezogen
    cable_id: int | None


class FrameOut(BaseModel):
    """Rahmen mit allen Kassetten, auch den belegten: So sieht man ihn vor sich."""

    id: int
    name: str
    rack_id: int
    unit: float | None
    place: str
    cassettes: list[CassetteOut]


def fiber_in(cable: str) -> str:
    """Der Schlüssel eines LWL-Kabels fängt mit dem Fasertyp an: „om4-lc-lc“"""
    return cable.split("-")[0] if CASSETTE_CABLES[cable][0] == "lwl" else ""


def length_text(length: int) -> str:
    return f"{length / 100:.1f} m".replace(".", ",")


def cassette_out(row: RackCassette) -> CassetteOut:
    kind, text = CASSETTE_CABLES[row.cable]
    return CassetteOut(
        id=row.id,
        slot=row.slot,
        label=row.label,
        kind=kind,
        cable=row.cable,
        cable_text=text,
        length=row.length,
        length_text=length_text(row.length),
        reach=CASSETTE_REACH[row.length],
        color=row.color,
        color_text=CABLE_COLORS[row.color],
        defect=row.defect,
        cable_id=row.cable_id,
    )


def refs_of(db: Session, cable_ids: Collection[int]) -> dict[int, CassetteRef]:
    """Je Kabel die Kassette, zu der es gehört; lose Kabel fehlen."""
    if not cable_ids:
        return {}
    rows = db.execute(
        select(RackCassette, RackDevice.name)
        .join(RackDevice, RackDevice.id == RackCassette.device_id)
        .where(RackCassette.cable_id.in_(cable_ids))
    ).all()
    return {
        row.cable_id: CassetteRef(id=row.id, device_id=row.device_id, device=name, slot=row.slot)
        for row, name in rows
        if row.cable_id is not None
    }


def fibers_of(db: Session, cable_ids: Collection[int]) -> dict[int, str]:
    """Je Kabel aus einer Kassette ihr Fasertyp, leer bei Kupfer; lose Kabel fehlen."""
    rows = db.execute(
        select(RackCassette.cable_id, RackCassette.cable).where(
            RackCassette.cable_id.in_(cable_ids)
        )
    ).all()
    return {cable_id: fiber_in(cable) for cable_id, cable in rows if cable_id is not None}


def may_rename(db: Session, access: NetAccess, cable_id: int) -> bool:
    return all(may_care(access, frame) for frame in frames_of(db, [cable_id]).values())


def frames_of(db: Session, cable_ids: Collection[int]) -> dict[int, RackDevice]:
    """Je Kabel aus einer Kassette der Rahmen: Die Nummer gehört zur Kassette, ändern darf sie nur,
    wer den Rahmen pflegt."""
    rows = db.execute(
        select(RackCassette.cable_id, RackDevice)
        .join(RackDevice, RackDevice.id == RackCassette.device_id)
        .where(RackCassette.cable_id.in_(cable_ids))
    ).all()
    return {cable_id: frame for cable_id, frame in rows if cable_id is not None}


def rename(db: Session, user: CurrentUser, cable_id: int, label: str) -> None:
    """Kabel umbenannt: Seine Kassette heißt genauso, auch nach dem Trennen, mit Verlauf am
    Rahmen."""
    found = db.execute(
        select(RackCassette, RackDevice)
        .join(RackDevice, RackDevice.id == RackCassette.device_id)
        .where(RackCassette.cable_id == cable_id)
    ).first()
    if found is None:
        return
    row, frame = found
    key = f"Nummer von Kassette {row.slot}"
    before, row.label = row.label, label
    log(db, user, frame, {key: before}, {key: label}, CABLES)


def ref_text(ref: CassetteRef | None) -> str:
    return f"{ref.device}, Kassette {ref.slot}" if ref else ""


def frame_rooms(db: Session, cable_ids: Collection[int]) -> dict[int, tuple[int, int | None]]:
    """Je Kabel aus einer Kassette: der Rahmen und der Raum, in dem er sitzt"""
    rows = db.execute(
        select(RackCassette.cable_id, RackCassette.device_id, Rack.room_id)
        .join(RackDevice, RackDevice.id == RackCassette.device_id)
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .where(RackCassette.cable_id.in_(cable_ids))
    ).all()
    return {cable_id: (device_id, room_id) for cable_id, device_id, room_id in rows if cable_id}


def plugged_in(db: Session, device_ids: Collection[int]) -> dict[int, list[int]]:
    """Je Rahmen die Kabel, die aus ihm kommen"""
    out: dict[int, list[int]] = {}
    for device_id, cable_id in db.execute(
        select(RackCassette.device_id, RackCassette.cable_id).where(
            RackCassette.device_id.in_(device_ids), RackCassette.cable_id.is_not(None)
        )
    ).all():
        out.setdefault(device_id, []).append(cable_id or 0)
    return out


def has_cassettes(db: Session, device_id: int) -> bool:
    query = select(RackCassette.id).where(RackCassette.device_id == device_id).limit(1)
    return db.scalar(query) is not None


def frames_in(db: Session, room_id: int) -> list[FrameOut]:
    rows = db.execute(
        select(RackCassette, RackDevice, Rack)
        .join(RackDevice, RackDevice.id == RackCassette.device_id)
        .join(Rack, Rack.id == RackDevice.rack_id)
        .where(Rack.room_id == room_id)
        .order_by(func.lower(RackDevice.name), RackCassette.slot)
    ).all()
    frames: dict[int, FrameOut] = {}
    for row, device, rack in rows:
        frame = frames.setdefault(
            device.id,
            FrameOut(
                id=device.id,
                name=device.name,
                rack_id=rack.id,
                unit=device.unit,
                place=seat_text(rack.name, device.unit, device.side, device.edge, facing=False),
                cassettes=[],
            ),
        )
        frame.cassettes.append(cassette_out(row))
    return list(frames.values())


def usable(cassette: CassetteOut, kind: str) -> bool:
    return cassette.kind == kind.lower() and cassette.cable_id is None and not cassette.defect


def frames_for(db: Session, kind: str, room_id: int) -> list[FrameOut]:
    """Rahmen des Raums, in denen eine passende Kassette frei ist"""
    return [
        frame
        for frame in frames_in(db, room_id)
        if any(usable(cassette, kind) for cassette in frame.cassettes)
    ]


def check_seat(
    db: Session, cassette_id: int, kind: str, room_id: int | None
) -> tuple[RackCassette, RackDevice]:
    """Lässt sich mit dieser Kassette ein Kabel dieser Art in diesem Raum stecken?"""
    found = db.execute(
        select(RackCassette, RackDevice, Rack.room_id)
        .join(RackDevice, RackDevice.id == RackCassette.device_id)
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .where(RackCassette.id == cassette_id)
        .execution_options(populate_existing=True)
    ).first()
    if found is None:
        raise conflict("Diese Kassette gibt es nicht mehr.")
    cassette, frame, frame_room = found
    name = f"Kassette {cassette.slot} in „{frame.name}“"
    if cassette.cable_id is not None:
        raise conflict(f"{name} ist inzwischen belegt.")
    if cassette.defect:
        raise conflict(f"{name} ist als defekt gemeldet.")
    if cassette.kind != kind.lower():
        raise conflict(f"{name} passt nicht zu dieser Art von Anschluss.")
    if frame_room is None or frame_room != room_id:
        raise conflict(f"{name} sitzt nicht im selben Raum.")
    return cassette, frame


def by_label(db: Session, label: str, kind: str, room_id: int | None) -> RackCassette | None:
    """Beim Einlesen: Steht auf dem Kabel die Nummer einer freien Kassette, ist es ihres."""
    if not label or room_id is None:
        return None
    rows = db.scalars(
        select(RackCassette)
        .join(RackDevice, RackDevice.id == RackCassette.device_id)
        .join(Rack, Rack.id == RackDevice.rack_id)
        .where(
            Rack.room_id == room_id,
            func.lower(RackCassette.label) == label.lower(),
            RackCassette.cable_id.is_(None),
            RackCassette.defect.is_(False),
        )
    )
    fitting = [row for row in rows if row.kind == kind.lower()]
    return fitting[0] if len(fitting) == 1 else None


def log_plugged(
    db: Session,
    user: CurrentUser,
    ends: Mapping[int, Iterable[str]],
    *,
    gone: bool = False,
) -> None:
    """Verlauf am Rahmen, solange Kassette und Kabel zusammengehören. `ends`: je Kabel seine
    beiden Anschlüsse; `gone`: Es wird gleich getrennt."""
    values: dict[int, tuple[dict[str, str], dict[str, str]]] = {}
    query = select(RackCassette).where(RackCassette.cable_id.in_(ends.keys()))
    for row in db.scalars(query.order_by(RackCassette.slot)):
        before, after = values.setdefault(row.device_id, ({}, {}))
        text = " nach ".join(sorted(ends[row.cable_id or 0]))
        (before if gone else after)[f"Kabel aus Kassette {row.slot}"] = text
    for device in db.scalars(select(RackDevice).where(RackDevice.id.in_(values))):
        log(db, user, device, *values[device.id], CABLES)
