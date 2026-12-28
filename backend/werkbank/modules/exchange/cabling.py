"""Listen des Bereichs „Racks & Kabel“: Anschlüsse, Kabel und Strecken."""

import re
from collections.abc import Collection, Hashable
from dataclasses import dataclass
from typing import cast

from sqlalchemy import select

from werkbank.modules.exchange.racks import (
    DEVICES,
    MODELS,
    PORT_TEXT,
    RACKS,
    RackTable,
    _where,
    port_kind,
)
from werkbank.modules.exchange.tables import (
    Column,
    Context,
    Item,
    RowError,
    Scope,
    Table,
    Values,
    choice,
    key_for,
    line,
    merged,
    number,
)
from werkbank.modules.racks import cables, devices, runs
from werkbank.modules.racks.cables import PortRef, by_cable, port_refs
from werkbank.modules.racks.models import (
    PORTS_MAX,
    SIDES,
    RackCable,
    RackDevice,
    RackPort,
    RackPortGroup,
    RackRun,
)
from werkbank.modules.racks.ports import PortGroupIn, PortGroupOut, groups_of, port_name
from werkbank.modules.racks.supply import FLOWS, POWER, Flow

ONLY_POWER = "„Stromrichtung“ gibt es nur an Stromanschlüssen."
POE = {"liefert": "liefert", "braucht": "braucht"}

# --- Anschlüsse -------------------------------------------------------------------------------


def split_port(name: str) -> tuple[str, int]:
    """„SFP 1“ → („SFP“, 1); „5“ → („“, 5)"""
    found = re.search(r"[0-9]{1,3}$", name)
    if found is None or not 1 <= int(found[0]) <= PORTS_MAX:
        raise RowError(f"„{name[:40]}“ ist kein Anschluss. So geht es: 5 oder SFP 1.")
    prefix = name[: found.start()].strip()
    number_text = found[0]
    return "" if prefix.casefold() == "anschluss" else line(prefix, 20, "Die Bezeichnung"), int(
        number_text
    )


def port_key(device: str, port: str) -> tuple[str, str]:
    return device.lower(), port.lower()


def _port_index(ctx: Context) -> dict[tuple[str, str], PortRef]:
    """Alle Anschlüsse nach Gerät und Name, für Kabel und Strecken"""
    found = ctx.cache.get("anschluesse")
    if found is None:
        found = {port_key(ref.device, ref.name): ref for ref in port_refs(ctx.db)}
        ctx.cache["anschluesse"] = found
    return cast("dict[tuple[str, str], PortRef]", found)


def find_port(ctx: Context, device: str, port: str) -> PortRef:
    device_id = ctx.find(DEVICES, device.lower())
    if device_id is None:
        raise RowError(f"Das Gerät „{device[:80]}“ gibt es nicht.")
    # Der Name kann sich in diesem Import geändert haben
    name = ctx.db.get_one(RackDevice, device_id).name
    ref = _port_index(ctx).get(port_key(name, port_name(*split_port(port))))
    if ref is None:
        raise RowError(f"„{name}“ hat keinen Anschluss „{port[:40]}“.")
    if row := ctx.written.get((PORTS.key, ref.id)):
        ctx.needs.add(row)
    return ref


class Ports(RackTable):
    key = "anschluesse"
    title = "Anschlüsse"
    prefix = "P"
    columns = (
        Column("Gerät", "Name", required=True),
        Column(
            "Anschluss", "Nummer oder Bezeichnung mit Nummer, z. B. 5 oder SFP 1", required=True
        ),
        Column(
            "Art", "Kupfer, LWL, Strom oder eine eigene; nur bei neuen Anschlüssen", keep_empty=True
        ),
        Column("Seite", "vorn oder hinten; nur bei neuen Anschlüssen", keep_empty=True),
        Column("Beschriftung", "z. B. Uplink"),
        Column("PoE", "liefert oder braucht"),
        Column("PoE-Standard", "af, at oder bt"),
        Column(
            "Stromrichtung",
            "Eingang oder Ausgang; gilt für alle Anschlüsse mit derselben Bezeichnung",
            keep_empty=True,
        ),
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        query = (
            select(
                RackPort.id,
                RackDevice.name,
                RackPortGroup.prefix,
                RackPort.number,
                RackPortGroup.kind,
                RackPortGroup.side,
                RackPort.label,
                RackPort.poe,
                RackPort.poe_standard,
                RackPortGroup.flow,
            )
            .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
            .join(RackDevice, RackDevice.id == RackPortGroup.device_id)
            .order_by(
                RackDevice.name,
                RackDevice.id,
                RackPortGroup.sort,
                RackPortGroup.id,
                RackPort.number,
            )
        )
        return {
            port_id: {
                "Gerät": device,
                "Anschluss": port_name(prefix, no),
                "Art": PORT_TEXT.get(kind, kind),
                "Seite": SIDES[side],
                "Beschriftung": label,
                "PoE": poe,
                "PoE-Standard": standard,
                "Stromrichtung": FLOWS.get(flow, ""),
            }
            for port_id, device, prefix, no, kind, side, label, poe, standard, flow in (
                ctx.db.execute(_where(query, RackPort.id, ids)).all()
            )
        }

    def in_scope(self, ctx: Context, scope: Scope) -> set[int] | None:
        inside = DEVICES.in_scope(ctx, scope)
        if inside is None:
            return None
        return set(
            ctx.db.scalars(
                select(RackPort.id)
                .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
                .where(RackPortGroup.device_id.in_(inside))
            )
        )

    def key_of(self, values: Values) -> Hashable:
        return port_key(values["Gerät"], values["Anschluss"])

    def title_of(self, values: Values) -> str:
        return f"{values['Gerät']}, {values['Anschluss']}"

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == "Gerät":
            device_id = ctx.find(DEVICES, line(text, 80, column).lower())
            if device_id is None:
                raise RowError(f"Das Gerät „{text[:80]}“ gibt es nicht.")
            return ctx.db.get_one(RackDevice, device_id).name
        if column == "Anschluss":
            return port_name(*split_port(line(text, 40, column)))
        if column == "Art":
            kind = port_kind(text)
            return PORT_TEXT.get(kind, kind)
        if column == "Seite":
            return choice(text, SIDES, column)
        if column == "PoE":
            return "" if text.casefold() in ("", "nein") else choice(text, POE, column)
        if column == "PoE-Standard":
            return choice(text, {"af": "af", "at": "at", "bt": "bt"}, column) if text else ""
        if column == "Stromrichtung":
            return choice(text, FLOWS, column) if text else ""
        return line(text, 80, column)

    def prepare(self, ctx: Context, item: Item) -> None:
        if item.values.get("Stromrichtung") and merged(item).get("Art", "") not in (
            "",
            PORT_TEXT[POWER],
        ):
            raise RowError(ONLY_POWER)
        if item.before is None:
            return
        for column in ("Gerät", "Anschluss", "Art", "Seite"):
            if item.values.get(column, item.before[column]).lower() != item.before[column].lower():
                raise RowError(
                    f"„{column}“ lässt sich bei einem vorhandenen Anschluss nicht über den Import "
                    "ändern. Das geht am Gerät unter „Anschlüsse ändern“."
                )
            item.values.pop(column, None)
        if "PoE" in item.values and not item.values["PoE"]:
            item.values["PoE-Standard"] = ""

    def bundle(self, item: Item) -> Hashable | None:
        return merged(item)["Gerät"].lower()

    def save(self, ctx: Context, items: list[Item]) -> list[int]:
        """Alle Zeilen eines Geräts zusammen: ein Eintrag im Verlauf statt einer je Anschluss"""
        rows = [(item, merged(item)) for item in items]
        device_id = ctx.find(DEVICES, rows[0][1]["Gerät"].lower()) or 0
        new = [values for item, values in rows if item.id is None]
        labels = {
            values["Anschluss"]: devices.LabelIn.model_validate(
                {
                    "label": values.get("Beschriftung", ""),
                    "poe": values.get("PoE", ""),
                    "poe_standard": values.get("PoE-Standard", ""),
                }
            )
            for _, values in rows
        }
        # Nur, was in der Datei steht: Die übrigen Anschlüsse der Gruppe ziehen mit
        flows = {
            values["Anschluss"]: flow
            for item, values in rows
            if (flow := item.values.get("Stromrichtung"))
        }
        groups = _grown(ctx, device_id, new) if new or flows else None
        if groups:
            _set_flows(groups, flows, groups_of(ctx.db, device_id))
        devices.import_ports(ctx.db, ctx.request, ctx.user, device_id, groups, labels)
        by_name = {
            port.name.lower(): port.id
            for group in groups_of(ctx.db, device_id)
            for port in group.ports
        }
        return [by_name[values["Anschluss"].lower()] for _, values in rows]


PORTS = Ports()


def _set_flows(
    groups: list[PortGroupIn], flows: dict[str, str], existing: list[PortGroupOut]
) -> None:
    """Eingang oder Ausgang gilt je Gruppe, nicht je Anschluss. Eine vorhandene Angabe dreht sich
    nur, wenn alle Zeilen der Gruppe das sagen; sonst widerspräche die Datei sich selbst."""
    by_prefix: dict[str, str] = {}
    for name, flow in flows.items():
        prefix, _ = split_port(name)
        if by_prefix.setdefault(prefix.lower(), flow) != flow:
            raise RowError(
                f"„{prefix or name}“ kann nicht Eingang und Ausgang zugleich sein. Gib beiden eine "
                "eigene Bezeichnung."
            )
    for old in existing:
        new = by_prefix.get(old.prefix.lower())
        if new is None or old.flow in ("", key_for(new, FLOWS)):
            continue
        if left := [port.name for port in old.ports if port.name not in flows]:
            raise RowError(
                f"Die Stromrichtung gilt für alle Anschlüsse von „{old.prefix or old.kind_text}“. "
                f"Trag „{new}“ auch bei {left[0]} ein oder ändere es am Gerät."
            )
    for group in groups:
        if found := by_prefix.get(group.prefix.lower()):
            if group.kind != POWER:
                raise RowError(ONLY_POWER)
            group.flow = cast("Flow", key_for(found, FLOWS))


def _grown(ctx: Context, device_id: int, new: list[Values]) -> list[PortGroupIn]:
    """Die Gruppen des Geräts, verlängert um die neuen Anschlüsse; Lücken gibt es nicht"""
    groups = {
        group.prefix.lower(): PortGroupIn.model_validate(
            {
                "id": group.id,
                "kind": group.kind,
                "prefix": group.prefix,
                "count": len(group.ports),
                "side": group.side,
                "rows": group.rows,
            }
        )
        for group in groups_of(ctx.db, device_id)
    }
    for values, prefix, no in sorted(
        ((values, *split_port(values["Anschluss"])) for values in new), key=lambda row: row[2]
    ):
        group = groups.get(prefix.lower())
        kind = port_kind(values["Art"]) if values.get("Art") else ""
        name = values["Anschluss"]
        if no != (group.count if group else 0) + 1:
            raise RowError(
                f"Vor dem neuen Anschluss „{name}“ fehlen welche. Nummern haben keine Lücken."
            )
        if group is None:
            if not kind:
                raise RowError(f"Beim neuen Anschluss „{name}“ fehlt die Art.")
            side = values.get("Seite") or "vorn"
            groups[prefix.lower()] = PortGroupIn.model_validate(
                {"kind": kind, "prefix": prefix, "count": 1, "side": side}
            )
            continue
        if (kind and kind.lower() != group.kind.lower()) or values.get(
            "Seite", group.side
        ) != group.side:
            raise RowError(
                f"„{name}“ passt nicht zu den vorhandenen: "
                "gleiche Bezeichnung, andere Art oder Seite."
            )
        group.count += 1
    return list(groups.values())


# --- Kabel ------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Ends:
    """Zwei Enden einer Verbindung und die Spalten, in denen sie stehen"""

    a: tuple[str, str]
    b: tuple[str, str]


CABLE_ENDS = Ends(("Von Gerät", "Von Anschluss"), ("Nach Gerät", "Nach Anschluss"))
RUN_ENDS = Ends(("Von Patchfeld", "Von Anschluss"), ("Nach Patchfeld", "Nach Anschluss"))


def _resolve_ends(ctx: Context, item: Item, ends: Ends) -> None:
    """Schreibt Gerät und Anschluss so, wie sie heißen"""
    values = merged(item)
    for device, port in (ends.a, ends.b):
        if device in item.values or port in item.values:
            ref = find_port(ctx, values[device], values[port])
            item.values[device], item.values[port] = ref.device, ref.name


def _same_ends(item: Item, ends: Ends) -> bool:
    """Liegt der Eintrag schon zwischen diesen Enden? Die Richtung zählt nicht."""
    before, after = item.before or {}, merged(item)
    old = [tuple(before[column] for column in pair) for pair in (ends.a, ends.b)]
    new = [tuple(after[column] for column in pair) for pair in (ends.a, ends.b)]
    for pair in (ends.a, ends.b):
        for column in pair:
            item.values.pop(column, None)
    return new in (old, old[::-1])


class Cables(RackTable):
    key = "kabel"
    title = "Kabel"
    prefix = "K"
    columns = (
        Column("Von Gerät", "Name", required=True),
        Column("Von Anschluss", "z. B. 5 oder SFP 1", required=True),
        Column("Nach Gerät", "im selben Raum", required=True),
        Column("Nach Anschluss", "", required=True),
        Column("Bezeichnung", "Was auf dem Kabel steht"),
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        where = RackPort.cable_id.is_not(None) if ids is None else RackPort.cable_id.in_(ids)
        found = by_cable(port_refs(ctx.db, where))
        labels = {
            row.id: row.label
            for row in ctx.db.scalars(_where(select(RackCable), RackCable.id, ids))
        }
        return {
            cable_id: {
                "Von Gerät": refs[0].device,
                "Von Anschluss": refs[0].name,
                "Nach Gerät": refs[1].device,
                "Nach Anschluss": refs[1].name,
                "Bezeichnung": labels.get(cable_id, ""),
            }
            for cable_id, refs in found.items()
            if len(refs) == 2
        }

    def in_scope(self, ctx: Context, scope: Scope) -> set[int] | None:
        inside = DEVICES.in_scope(ctx, scope)
        if inside is None:
            return None
        refs = port_refs(ctx.db, RackPort.cable_id.is_not(None))
        return {ref.cable_id for ref in refs if ref.cable_id and ref.device_id in inside}

    def key_of(self, values: Values) -> Hashable:
        return frozenset(
            port_key(values[device], values[port]) for device, port in (CABLE_ENDS.a, CABLE_ENDS.b)
        )

    def title_of(self, values: Values) -> str:
        return (
            f"{values['Von Gerät']}, {values['Von Anschluss']} zu "
            f"{values['Nach Gerät']}, {values['Nach Anschluss']}"
        )

    def clean(self, ctx: Context, column: str, text: str) -> str:
        return line(
            text, 40 if column in ("Bezeichnung", "Von Anschluss", "Nach Anschluss") else 80, column
        )

    def prepare(self, ctx: Context, item: Item) -> None:
        _resolve_ends(ctx, item, CABLE_ENDS)
        if item.before is not None and not _same_ends(item, CABLE_ENDS):
            raise RowError(
                "Dieses Kabel steckt an anderen Anschlüssen. "
                "Zum Umstecken trenn es zuerst am Gerät."
            )

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        label = values.get("Bezeichnung", "")
        if item.id is not None:
            body = cables.CableIn(label=label)
            return cables.rename_cable(ctx.request, item.id, body, ctx.user, ctx.db)["id"]
        ends = [
            find_port(ctx, values[device], values[port]).id
            for device, port in (CABLE_ENDS.a, CABLE_ENDS.b)
        ]
        connect = cables.ConnectIn(port_id=ends[0], other_id=ends[1], label=label)
        return cables.connect(ctx.request, connect, ctx.user, ctx.db)["id"]


# --- Strecken ---------------------------------------------------------------------------------


class Runs(RackTable):
    key = "strecken"
    title = "Strecken"
    prefix = "S"
    columns = (
        Column("Strecke", "Name, einmalig", required=True),
        Column("Von Patchfeld", "Name des Geräts", required=True),
        Column("Von Anschluss", "der erste, weiter der Reihe nach", required=True),
        Column("Nach Patchfeld", "", required=True),
        Column("Nach Anschluss", "der erste", required=True),
        Column("Anzahl", "Wie viele Anschlüsse nacheinander", required=True),
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        first: dict[tuple[int, int], PortRef] = {
            (ref.run_id or 0, ref.device_id): ref for ref in port_refs(ctx.db, RackPort.run_no == 1)
        }
        out: dict[int, Values] = {}
        for run in ctx.db.scalars(_where(select(RackRun).order_by(RackRun.name), RackRun.id, ids)):
            a, b = (first.get((run.id, device)) for device in (run.a_device_id, run.b_device_id))
            if a is None or b is None:
                continue
            out[run.id] = {
                "Strecke": run.name,
                "Von Patchfeld": a.device,
                "Von Anschluss": a.name,
                "Nach Patchfeld": b.device,
                "Nach Anschluss": b.name,
                "Anzahl": str(run.count),
            }
        return out

    def in_scope(self, ctx: Context, scope: Scope) -> set[int] | None:
        inside = DEVICES.in_scope(ctx, scope)
        if inside is None:
            return None
        return {
            run.id
            for run in ctx.db.scalars(select(RackRun))
            if run.a_device_id in inside or run.b_device_id in inside
        }

    def key_of(self, values: Values) -> Hashable:
        return values["Strecke"].lower()

    def title_of(self, values: Values) -> str:
        return values["Strecke"]

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == "Anzahl":
            return number(text, 1, PORTS_MAX, column)
        return line(text, 80 if column.endswith("Patchfeld") else 40, column)

    def prepare(self, ctx: Context, item: Item) -> None:
        _resolve_ends(ctx, item, RUN_ENDS)
        if item.before is None:
            return
        count = item.values.pop("Anzahl", item.before["Anzahl"])
        if not _same_ends(item, RUN_ENDS) or count != item.before["Anzahl"]:
            raise RowError(
                "Bei einer vorhandenen Strecke ändert der Import nur den Namen. Zum Umlegen lösch "
                "sie zuerst."
            )

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        if item.id is not None:
            name = runs.RunName(name=values["Strecke"])
            return runs.rename_run(ctx.request, item.id, name, ctx.user, ctx.db)["id"]
        a, b = (
            find_port(ctx, values[device], values[port]).id
            for device, port in (RUN_ENDS.a, RUN_ENDS.b)
        )
        body = runs.RunIn(
            name=values["Strecke"], a_port_id=a, b_port_id=b, count=int(values["Anzahl"])
        )
        return runs.create_run(ctx.request, body, ctx.user, ctx.db)["id"]


RACK_TABLES: tuple[Table, ...] = (MODELS, RACKS, DEVICES, PORTS, Cables(), Runs())
