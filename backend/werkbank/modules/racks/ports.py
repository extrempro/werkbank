"""Anschlüsse eines Geräts oder Modells: Gruppen gleicher Anschlüsse mit Nummern."""

from collections.abc import Callable
from typing import Literal

from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.common import conflict, invalid
from werkbank.modules.racks.models import PORT_KINDS, PORTS_MAX, RackPort, RackPortGroup

GROUPS_MAX = 12
RUN_BEHIND = "Hinter einem Anschluss, der wegfiele, liegt eine Strecke. Lösch sie zuerst."
Side = Literal["vorn", "hinten"]


class PortGroupIn(BaseModel):
    # Vorhandene Gruppe des Geräts; None: neue
    id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    # kupfer, lwl, strom oder eine eigene Art
    kind: str = Field(min_length=1, max_length=30)
    prefix: str = Field(default="", max_length=20)
    count: int = Field(ge=1, le=PORTS_MAX)
    side: Side = "vorn"
    rows: int = Field(default=1, ge=1, le=2)

    @field_validator("kind")
    @classmethod
    def clean_kind(cls, value: str) -> str:
        text = plain_text(value, 30)
        if not text:
            raise ValueError("Bitte die Art der Anschlüsse eintragen.")
        return text.lower() if text.lower() in PORT_KINDS else text

    @field_validator("prefix")
    @classmethod
    def clean_prefix(cls, value: str) -> str:
        return plain_text(value, 20)


def check_groups(groups: list[PortGroupIn]) -> None:
    """Zwei Gruppen mit derselben Bezeichnung ergäben gleich benannte Anschlüsse."""
    seen: set[str] = set()
    for group in groups:
        key = group.prefix.lower()
        if key in seen:
            name = f"„{group.prefix}“" if group.prefix else "ohne Bezeichnung"
            raise invalid(f"Die Bezeichnung {name} gibt es bei den Anschlüssen doppelt.")
        seen.add(key)


def kind_text(kind: str) -> str:
    return PORT_KINDS.get(kind, kind)


def summary(groups: list[tuple[str, str, int]]) -> str:
    """„48-mal Kupfer (RJ45), 4-mal LWL (SFP)“ aus (Art, Bezeichnung, Anzahl)."""
    return ", ".join(
        f"{count}-mal {kind_text(kind)}{f' ({prefix})' if prefix else ''}"
        for kind, prefix, count in groups
    )


class RunRef(BaseModel):
    """Strecke, die hinten am Anschluss aufgelegt ist, mit der Nummer darin."""

    id: int
    name: str
    no: int


class PortOut(BaseModel):
    id: int
    number: int
    name: str
    label: str
    # Anderes Ende des Kabels, z. B. „SW-1, Anschluss 5“; beides füllt nur die Ansicht des Geräts
    connected: str = ""
    run: RunRef | None = None


class PortGroupOut(BaseModel):
    id: int
    kind: str
    kind_text: str
    prefix: str
    side: str
    rows: int
    ports: list[PortOut]


def port_name(prefix: str, number: int) -> str:
    return f"{prefix} {number}" if prefix else str(number)


def groups_of(db: Session, device_id: int) -> list[PortGroupOut]:
    groups = list(
        db.scalars(
            select(RackPortGroup)
            .where(RackPortGroup.device_id == device_id)
            .order_by(RackPortGroup.sort, RackPortGroup.id)
        )
    )
    ports: dict[int, list[RackPort]] = {}
    for port in db.scalars(
        select(RackPort)
        .where(RackPort.group_id.in_([group.id for group in groups]))
        .order_by(RackPort.number)
    ):
        ports.setdefault(port.group_id, []).append(port)
    return [
        PortGroupOut(
            id=group.id,
            kind=group.kind,
            kind_text=kind_text(group.kind),
            prefix=group.prefix,
            side=group.side,
            rows=group.rows,
            ports=[
                PortOut(
                    id=port.id,
                    number=port.number,
                    name=port_name(group.prefix, port.number),
                    label=port.label,
                )
                for port in ports.get(group.id, [])
            ],
        )
        for group in groups
    ]


def text_of(db: Session, device_id: int) -> str:
    counts = (
        select(func.count())
        .where(RackPort.group_id == RackPortGroup.id)
        .correlate(RackPortGroup)
        .scalar_subquery()
    )
    rows = db.execute(
        select(RackPortGroup.kind, RackPortGroup.prefix, counts)
        .where(RackPortGroup.device_id == device_id)
        .order_by(RackPortGroup.sort, RackPortGroup.id)
    ).all()
    return summary([(kind, prefix, int(count or 0)) for kind, prefix, count in rows])


def port_details(db: Session, device_id: int) -> dict[str, str]:
    """Anordnung und Beschriftungen für den Verlauf, wenn sich die Anschlüsse ändern."""
    groups = groups_of(db, device_id)
    values = {
        "Anordnung": ", ".join(
            f"{group.prefix or group.kind_text} {group.side} in "
            f"{'einer Reihe' if group.rows == 1 else f'{group.rows} Reihen'}"
            for group in groups
        )
    }
    for group in groups:
        values.update({f"Anschluss {port.name}": port.label for port in group.ports if port.label})
    return values


def _check_change(group: RackPortGroup, item: PortGroupIn, ports: list[RackPort]) -> None:
    """Was angeschlossen ist, behält seine Art: Kabel verbinden nur Gleiches."""
    used = any(port.cable_id or port.run_id for port in ports)
    if used and group.kind.lower() != item.kind.lower():
        raise conflict("Die Art lässt sich nicht ändern, solange dort Kabel oder Strecken hängen.")


def set_groups(
    db: Session,
    device_id: int,
    wanted: list[PortGroupIn],
    dropped: Callable[[list[int]], None] | None = None,
) -> None:
    """Bringt die Anschlüsse auf den gewünschten Stand. Bleibt eine Gruppe, behalten ihre
    Anschlüsse Kennung und Beschriftung; mehr oder weniger werden es am Ende. `dropped` bekommt
    die Anschlüsse, die gleich wegfallen, um ihre Kabel zu trennen."""
    check_groups(wanted)
    existing = {
        group.id: group
        for group in db.scalars(select(RackPortGroup).where(RackPortGroup.device_id == device_id))
    }
    ports_of: dict[int, list[RackPort]] = {}
    for port in db.scalars(select(RackPort).where(RackPort.group_id.in_(existing))):
        ports_of.setdefault(port.group_id, []).append(port)
    if dropped is not None:
        wanted_count = {item.id: item.count for item in wanted if item.id is not None}
        gone = [
            port
            for group_id, ports in ports_of.items()
            for port in ports
            if port.number > wanted_count.get(group_id, 0)
        ]
        if any(port.run_id is not None for port in gone):
            raise conflict(RUN_BEHIND)
        dropped([port.id for port in gone])
    kept: set[int] = set()
    for sort, item in enumerate(wanted):
        if item.id is None:
            group = RackPortGroup(device_id=device_id, kind=item.kind)
            db.add(group)
        elif item.id in existing and item.id not in kept:
            group = existing[item.id]
            kept.add(item.id)
            _check_change(group, item, ports_of.get(group.id, []))
        else:
            raise invalid("Diese Anschlüsse gehören nicht zum Gerät. Bitte neu laden.")
        group.sort = sort
        group.kind = item.kind
        group.prefix = item.prefix
        group.side = item.side
        group.rows = item.rows
        db.flush()
        ports = {port.number: port for port in ports_of.get(group.id, [])}
        for number, port in ports.items():
            if number > item.count:
                db.delete(port)
        db.add_all(
            RackPort(group_id=group.id, number=number)
            for number in range(1, item.count + 1)
            if number not in ports
        )
    for group_id, group in existing.items():
        if group_id not in kept:
            db.delete(group)
    db.flush()
