"""Anschlüsse eines Geräts oder Modells: Gruppen gleicher Anschlüsse mit Nummern."""

import re
from collections.abc import Callable, Collection
from typing import Any, Literal, Self

from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks import poe as power
from werkbank.modules.racks.common import conflict, invalid
from werkbank.modules.racks.models import (
    FRAME,
    PORT_KINDS,
    PORTS_MAX,
    RackDevice,
    RackPort,
    RackPortGroup,
)
from werkbank.modules.racks.plan_models import PlanPlace
from werkbank.modules.racks.supply import (
    FLOWS,
    PLUG_KINDS,
    POWER,
    Flow,
    Plug,
    flow_of,
    not_at_kind,
)

GROUPS_MAX = 12
RUN_BEHIND = "Hinter einem Anschluss, der wegfiele, liegt eine feste Leitung. Lösch sie zuerst."
Side = Literal["vorn", "hinten"]
PATCH = "patchfeld"
NOT_AT_FRAME = (
    "Ein Kassettenrahmen hat keine Anschlüsse. Setz stattdessen auf seiner Seite Kassetten ein."
)
NOT_AT_PATCH = "Ein Patchfeld liefert kein PoE. Trag es am Switch oder Injektor ein."


class PortGroupIn(BaseModel):
    # Vorhandene Gruppe des Geräts; None: neue
    id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    # kupfer, lwl, strom oder eine eigene Art
    kind: str = Field(min_length=1, max_length=30)
    prefix: str = Field(default="", max_length=20)
    count: int = Field(ge=1, le=PORTS_MAX)
    side: Side = "vorn"
    rows: int = Field(default=1, ge=1, le=2)
    # None: bei Vorlagen und neuen Gruppen kein PoE, bei vorhandenen bleibt es, wie es ist
    poe: power.PoeIn | None = None
    # Eingang oder Ausgang bei Strom; None: bei neuen keine Angabe, bei vorhandenen bleibt sie
    flow: Flow | None = None
    # Steckerform bei Strom und LWL; None: bei neuen keine Angabe, bei vorhandenen bleibt sie
    plug: Plug | None = None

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

    @model_validator(mode="after")
    def check_poe(self) -> Self:
        if self.poe is not None and self.poe.role:
            if not power.can_have(self.kind):
                raise ValueError("PoE gibt es nur an Netzwerkanschlüssen.")
            numbers = power.parse_ports(self.poe.ports, self.count)
            self.poe.ports = "" if len(numbers) == self.count else power.ports_text(numbers)
        return self

    @model_validator(mode="after")
    def check_flow(self) -> Self:
        if self.flow and self.kind != POWER:
            raise ValueError("Eingang und Ausgang gibt es nur an Stromanschlüssen.")
        if self.plug:
            if self.kind != PLUG_KINDS[self.plug]:
                raise ValueError(not_at_kind(self.plug))
            fixed = flow_of(self.plug)
            if self.flow and self.flow != fixed:
                raise ValueError(f"{self.plug} ist immer ein {FLOWS[fixed]}.")
            self.flow = fixed
        return self

    def poe_at(self, number: int) -> tuple[str, str]:
        """Rolle und Standard eines Anschlusses nach dieser Angabe"""
        spec = self.poe
        if spec is None or number not in power.parse_ports(spec.ports, self.count):
            return "", ""
        return spec.role, spec.standard


def check_groups(groups: list[PortGroupIn], device_kind: str) -> None:
    """Zwei Gruppen mit derselben Bezeichnung ergäben gleich benannte Anschlüsse."""
    if device_kind == FRAME and groups:
        raise invalid(NOT_AT_FRAME)
    if device_kind == PATCH and any(g.poe and g.poe.role == power.GIVES for g in groups):
        raise invalid(NOT_AT_PATCH)
    seen: set[str] = set()
    for group in groups:
        key = group.prefix.lower()
        if key in seen:
            name = f"„{group.prefix}“" if group.prefix else "ohne Bezeichnung"
            raise invalid(f"Die Bezeichnung {name} gibt es bei den Anschlüssen doppelt.")
        seen.add(key)


def plug_text(prefix: str, flow: str, plug: str) -> str:
    """Steckerform, sonst Richtung. Die Form sagt die Richtung schon mit; steht sie als Wort in der
    Bezeichnung, muss sie nicht noch einmal da stehen („SFP“ in „QSFP“ zählt nicht)."""
    if plug:
        named = re.search(rf"(?<![a-z0-9]){plug}(?![a-z0-9])", prefix, re.IGNORECASE)
        return "" if named else plug
    return FLOWS.get(flow, "")


def plug_name(kind: str, plug: str) -> str:
    """Steckerform zum Lesen. Kupfer hat keine Auswahl (plugs.ts); leer: nicht angegeben"""
    return "RJ45" if kind == "kupfer" else plug


def kind_text(kind: str) -> str:
    return PORT_KINDS.get(kind, kind)


def summary(groups: list[tuple[str, str, int, str]]) -> str:
    """„48-mal Kupfer (RJ45), 4-mal LWL (SFP)“ aus (Art, Bezeichnung, Anzahl, Zusatz)."""
    return ", ".join(
        f"{count}-mal {kind_text(kind)}"
        f"{f' ({prefix})' if prefix else ''}{f' [{text}]' if text else ''}"
        for kind, prefix, count, text in groups
    )


def model_summary(items: list[dict[str, Any]]) -> str:
    """Anschlüsse einer Vorlage in Worten"""
    out = []
    for item in items:
        group = PortGroupIn(**item)
        text = power.summary([(n, *group.poe_at(n)) for n in range(1, group.count + 1)])
        text = text or plug_text(group.prefix, group.flow or "", group.plug or "")
        out.append((group.kind, group.prefix, group.count, text))
    return summary(out)


class RunRef(BaseModel):
    """Feste Leitung, die hinten am Anschluss aufgelegt ist, mit der Nummer darin."""

    id: int
    name: str
    no: int


class PortOut(BaseModel):
    id: int
    number: int
    name: str
    label: str
    poe: str = ""
    poe_standard: str = ""
    # Ab hier nur in der Ansicht des Geräts; anderes Ende des Kabels, z. B. „SW-1, Anschluss 5“
    connected: str = ""
    run: RunRef | None = None
    # Name des Access Points, dessen Dose hinten aufgelegt ist
    access_point: str = ""
    # Gerät in einem Raum, dessen Leitung hinten aufgelegt ist, z. B. „SW-9, Anschluss 8“
    line: str = ""
    # Am Gerät ohne Rack: `connected` ist eine Leitung zum Patchfeld, kein Kabel
    lined: bool = False
    # Kennungen der VLANs; nur mit Recht „Netz“ (port_vlans.py)
    vlan: int | None = None
    tagged: list[int] = []
    vlan_all: bool = False
    # Am Switch gelesen, aber noch nicht angelegt: nur die Nummern
    open_vlan: int | None = None
    open_tagged: list[int] = []


class PortGroupOut(BaseModel):
    id: int
    kind: str
    kind_text: str
    prefix: str
    side: str
    rows: int
    flow: str = ""
    plug: str = ""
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
            flow=group.flow,
            plug=group.plug,
            ports=[
                PortOut(
                    id=port.id,
                    number=port.number,
                    name=port_name(group.prefix, port.number),
                    label=port.label,
                    poe=port.poe,
                    poe_standard=port.poe_standard,
                )
                for port in ports.get(group.id, [])
            ],
        )
        for group in groups
    ]


def text_of(db: Session, device_id: int) -> str:
    return summary(
        [
            (
                group.kind,
                group.prefix,
                len(group.ports),
                power.summary([(port.number, port.poe, port.poe_standard) for port in group.ports])
                or plug_text(group.prefix, group.flow, group.plug),
            )
            for group in groups_of(db, device_id)
        ]
    )


def drop_supply(db: Session, device_id: int) -> None:
    """Wird ein Gerät zum Patchfeld, liefert es kein PoE mehr."""
    groups = select(RackPortGroup.id).where(RackPortGroup.device_id == device_id)
    db.execute(
        update(RackPort)
        .where(RackPort.group_id.in_(groups), RackPort.poe == power.GIVES)
        .values(poe="", poe_standard="")
    )


def gives_supply(db: Session, device_ids: Collection[int]) -> bool:
    """Liefert ein Anschluss dieser Geräte PoE?"""
    ports = (
        select(RackPort.id)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .where(RackPortGroup.device_id.in_(device_ids), RackPort.poe == power.GIVES)
    )
    return db.scalar(ports.limit(1)) is not None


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
        # Eigene Zeile: Bei vielen Gruppen ist „Anschlüsse“ im Verlauf gekürzt
        ports = [(port.number, port.poe, port.poe_standard) for port in group.ports]
        if text := power.summary(ports):
            values[f"PoE an {group.prefix or group.kind_text}"] = text
        if group.plug:
            values[f"Steckerform an {group.prefix or group.kind_text}"] = group.plug
        values.update({f"Anschluss {port.name}": port.label for port in group.ports if port.label})
    return values


def _check_change(
    db: Session, group: RackPortGroup, item: PortGroupIn, ports: list[RackPort]
) -> None:
    """Was angeschlossen ist, behält seine Art: Kabel verbinden nur Gleiches."""
    if group.kind.lower() == item.kind.lower():
        return
    on_plan = select(PlanPlace.name).where(PlanPlace.port_id.in_([port.id for port in ports]))
    if name := db.scalars(on_plan.order_by(PlanPlace.name)).first():
        raise conflict(f"Die Art lässt sich nicht ändern, solange dort {name} hängt.")
    ids = [port.id for port in ports]
    lines = select(RackPort.id).where(RackPort.panel_port_id.in_(ids)).limit(1)
    if (
        any(port.cable_id or port.run_id or port.panel_port_id for port in ports)
        or db.scalar(lines) is not None
    ):
        raise conflict(
            "Die Art lässt sich nicht ändern, solange dort Kabel oder feste Leitungen hängen."
        )


def _set_plug(group: RackPortGroup, item: PortGroupIn) -> None:
    """Richtung und Steckerform. Fehlt die Form (vor dem Update geöffnete Seite, Datei ohne die
    Spalte), bleibt sie, solange Art und Richtung noch dazu passen."""
    flow = item.flow if item.flow is not None else group.flow or ""
    plug = item.plug if item.plug is not None else group.plug or ""
    if item.kind != POWER:
        flow = ""
    if plug and (item.kind != PLUG_KINDS[plug] or (item.plug is None and flow != flow_of(plug))):
        plug = ""
    group.flow, group.plug = flow_of(plug) if plug else flow, plug


def set_groups(
    db: Session,
    device_id: int,
    wanted: list[PortGroupIn],
    dropped: Callable[[list[int]], None] | None = None,
) -> None:
    """Bringt die Anschlüsse auf den gewünschten Stand. Bleibt eine Gruppe, behalten ihre
    Anschlüsse Kennung und Beschriftung; mehr oder weniger werden es am Ende. `dropped` bekommt
    die Anschlüsse, die gleich wegfallen, um ihre Kabel zu trennen."""
    check_groups(wanted, db.get_one(RackDevice, device_id).kind)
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
            _check_change(db, group, item, ports_of.get(group.id, []))
        else:
            raise invalid("Diese Anschlüsse gehören nicht zum Gerät. Bitte neu laden.")
        group.sort = sort
        group.kind = item.kind
        group.prefix = item.prefix
        group.side = item.side
        group.rows = item.rows
        _set_plug(group, item)
        db.flush()
        ports = {port.number: port for port in ports_of.get(group.id, [])}
        for number, port in ports.items():
            if number > item.count:
                db.delete(port)
            elif item.poe is not None:
                port.poe, port.poe_standard = item.poe_at(number)
            elif not power.can_have(group.kind):
                port.poe, port.poe_standard = "", ""
        for number in range(1, item.count + 1):
            if number not in ports:
                role, standard = item.poe_at(number)
                db.add(RackPort(group_id=group.id, number=number, poe=role, poe_standard=standard))
    for group_id, group in existing.items():
        if group_id not in kept:
            db.delete(group)
    db.flush()
