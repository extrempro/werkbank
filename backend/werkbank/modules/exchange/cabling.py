"""Listen des Bereichs „Racks & Kabel“: Anschlüsse, Kabel und feste Leitungen."""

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
from werkbank.modules.network.models import VLAN_MAX, NetVlan
from werkbank.modules.network.vlans import same_place
from werkbank.modules.racks import cables, cassette_link, devices, room_lines, runs
from werkbank.modules.racks.cables import PortRef, by_cable, port_refs
from werkbank.modules.racks.common import NETZ_ROLES
from werkbank.modules.racks.fiber import FIBERS, Fiber, fiber_text
from werkbank.modules.racks.models import (
    PORTS_MAX,
    SIDES,
    RackCable,
    RackDevice,
    RackPort,
    RackPortGroup,
    RackPortVlan,
    RackRun,
)
from werkbank.modules.racks.poe import ports_text
from werkbank.modules.racks.port_vlans import (
    ONLY_SWITCH,
    WITH_VLANS,
    PortVlans,
    far_vlans,
    sites_of,
)
from werkbank.modules.racks.ports import PortGroupIn, PortGroupOut, groups_of, port_name
from werkbank.modules.racks.supply import (
    FLOWS,
    PLUG_KINDS,
    POWER,
    Flow,
    Plug,
    flow_of,
    not_at_kind,
)
from werkbank.modules.racks.vlan_auto import end_stray, fed_ports

PLUG = "Steckerform"
ONLY_POWER = "Eine „Stromrichtung“ gibt es nur an Stromanschlüssen."
POE = {"liefert": "liefert", "braucht": "braucht"}

UNTAGGED = "VLAN untagged"
TAGGED = "VLANs tagged"
ALL_VLANS = "alle"
# Ausdrücklich leer; eine leere Zelle aus NetBox ändert nichts
NO_VLAN = "keine"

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
    """Alle Anschlüsse nach Gerät und Name, für Kabel und feste Leitungen"""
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
    if row := ctx.seated.get(device_id):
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
        Column(
            PLUG,
            f"{', '.join(PLUG_KINDS)}; gilt für alle Anschlüsse mit derselben Bezeichnung",
            keep_empty=True,
        ),
        Column(UNTAGGED, "Nummer; nur bei Switches"),
        Column(TAGGED, "Nummern, z. B. 20, 30-32, oder „alle“; nur bei Switches"),
    )

    def hidden(self, ctx: Context) -> set[str]:
        # Leere Spalten löschten die VLANs, wenn jemand mit „Netz“ die Datei einliest
        return set() if _reads_vlans(ctx) else {UNTAGGED, TAGGED}

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        vlans = _vlan_texts(ctx, ids)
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
                RackPortGroup.plug,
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
                PLUG: plug,
                UNTAGGED: vlans.get(port_id, ("", ""))[0],
                TAGGED: vlans.get(port_id, ("", ""))[1],
            }
            for port_id, device, prefix, no, kind, side, label, poe, standard, flow, plug in (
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
        if column == PLUG:
            return choice(text, {plug: plug for plug in PLUG_KINDS}, column) if text else ""
        if column == UNTAGGED:
            return (
                "" if text.casefold() in ("", NO_VLAN) else number(text, 1, VLAN_MAX, column)
            )  # ""
        if column == TAGGED:
            return _tagged_text(text)
        return line(text, 80, column)

    def prepare(self, ctx: Context, item: Item) -> None:
        if not _reads_vlans(ctx):
            # Was jemand nicht sieht, löscht er auch nicht mit einer leeren Spalte
            item.values.pop(UNTAGGED, None)
            item.values.pop(TAGGED, None)
        _check_vlans(ctx, item)
        _replace_far(ctx, item)
        _check_plug(item)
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
        flows, plugs = (
            {
                values["Anschluss"]: text
                for item, values in rows
                if (text := item.values.get(column))
            }
            for column in ("Stromrichtung", PLUG)
        )
        groups = _grown(ctx, device_id, new) if new or flows or plugs else None
        if groups:
            existing = groups_of(ctx.db, device_id)
            _set_flows(groups, flows, existing)
            _set_plugs(groups, plugs, existing)
        changed = [
            (item, values)
            for item, values in rows
            if any(
                key in item.values and item.values[key] != (item.before or {}).get(key, "")
                for key in (UNTAGGED, TAGGED)
            )
        ]
        devices.import_ports(
            ctx.db,
            ctx.request,
            ctx.user,
            device_id,
            groups,
            labels,
            (lambda device: _port_vlans(ctx, device, changed)) if changed else None,
        )
        by_name = {
            port.name.lower(): port.id
            for group in groups_of(ctx.db, device_id)
            for port in group.ports
        }
        return [by_name[values["Anschluss"].lower()] for _, values in rows]


PORTS = Ports()


# --- VLANs an Anschlüssen ---


def _reads_vlans(ctx: Context) -> bool:
    return bool(ctx.user.has_any_role(*NETZ_ROLES))


def _vlan_texts(ctx: Context, ids: Collection[int] | None) -> dict[int, tuple[str, str]]:
    """Anschluss → untagged und tagged als Text; leer ohne Recht „Netz“"""
    if not _reads_vlans(ctx):
        return {}
    tagged: dict[int, set[int]] = {}
    query = select(RackPortVlan.port_id, NetVlan.number).join(
        NetVlan, NetVlan.id == RackPortVlan.vlan_id
    )
    for port_id, no in ctx.db.execute(_where(query, RackPortVlan.port_id, ids)).all():
        tagged.setdefault(port_id, set()).add(no)
    ports = select(RackPort.id, NetVlan.number, RackPort.vlan_all).outerjoin(
        NetVlan, NetVlan.id == RackPort.vlan_id
    )
    return {
        port_id: (
            str(untagged or ""),
            ALL_VLANS if everything else ports_text(tagged.get(port_id, set())),
        )
        for port_id, untagged, everything in ctx.db.execute(_where(ports, RackPort.id, ids)).all()
        if untagged or everything or port_id in tagged
    }


def vlan_numbers(text: str) -> set[int]:
    """Nummern aus „20, 30-32“"""
    out: set[int] = set()
    for part in text.split(",") if text.strip() else []:
        found = re.fullmatch(r"([0-9]{1,4})(?:\s*-\s*([0-9]{1,4}))?", part.strip())
        first = int(found[1]) if found else 0
        last = int(found[2] or found[1]) if found else 0
        if not 1 <= first <= last <= VLAN_MAX:
            raise RowError(
                f"Bei „{TAGGED}“ steht „{part.strip()[:40]}“. So geht es: 20, 30-32 oder „alle“."
            )
        out.update(range(first, last + 1))
    return out


def _tagged_text(text: str) -> str:
    if text.strip().casefold() in (ALL_VLANS, "all"):
        return ALL_VLANS
    if text.strip().casefold() == NO_VLAN:
        return ""
    return ports_text(vlan_numbers(text))


def _replace_far(ctx: Context, item: Item) -> None:
    """Der Switch ist umgezogen, und an seinem Standort gibt es dieselbe Nummer: Steht sie in der
    Datei, ist das VLAN dort gemeint. Sonst sähe die Zeile unverändert aus."""
    if item.id is None or item.before is None:
        return
    if (far := ctx.cache.get("far-vlans")) is None:
        far = ctx.cache["far-vlans"] = far_vlans(ctx.db)
    if item.id not in far:
        return
    site_id, numbers = far[item.id]
    known = _vlans_by_number(ctx)
    wanted = _wanted_numbers(merged(item))
    if any(sum(same_place(at, site_id) for _, at in known.get(no, [])) != 1 for no in wanted):
        return
    for column in (UNTAGGED, TAGGED):
        old = item.before[column]
        if item.values.get(column) == old and numbers & _wanted_numbers({column: old}):
            item.before = {**item.before, column: f"{old} (anderer Standort)"}


def _vlans_by_number(ctx: Context) -> dict[int, list[tuple[int, int | None]]]:
    """Nummer → Kennung und Standort"""
    found = ctx.cache.get("vlans")
    if found is None:
        found = ctx.cache["vlans"] = {}
        for vlan_id, no, site_id in ctx.db.execute(
            select(NetVlan.id, NetVlan.number, NetVlan.site_id).order_by(NetVlan.id)
        ).all():
            found.setdefault(no, []).append((vlan_id, site_id))
    return cast("dict[int, list[tuple[int, int | None]]]", found)


def _wanted_numbers(values: Values) -> set[int]:
    tagged = values.get(TAGGED, "")
    out = set() if tagged == ALL_VLANS else vlan_numbers(tagged)
    return out | ({int(values[UNTAGGED])} if values.get(UNTAGGED) else set())


def _fed(ctx: Context) -> set[int]:
    """Anschlüsse, deren VLANs vom Switch kommen (vlan_auto.py)"""
    if (found := ctx.cache.get("fed-ports")) is None:
        found = ctx.cache["fed-ports"] = {port.port.id for port in fed_ports(ctx.db)}
    return cast(set[int], found)


def _leave_fed(ctx: Context, item: Item) -> None:
    """Aus NetBox bleiben die VLANs solcher Anschlüsse außen vor, in einer eigenen Datei ist ein
    anderer Wert ein Fehler: Beim nächsten Lesen wäre er wieder weg."""
    if item.id not in _fed(ctx):
        return
    texts = [item.values.pop(column, None) for column in (UNTAGGED, TAGGED)]
    before = item.before or {}
    differs = any(
        text is not None and text != before.get(column, "")
        for column, text in zip((UNTAGGED, TAGGED), texts, strict=True)
    )
    if differs and merged(item)["Gerät"].lower() not in ctx.own_ports:
        raise RowError(
            "Die VLANs dieses Anschlusses kommen vom Switch. Halte ihn am Gerät fest, wenn du sie "
            "selbst eintragen willst."
        )


def _check_vlans(ctx: Context, item: Item) -> None:
    _leave_fed(ctx, item)
    values = merged(item)
    if UNTAGGED in item.values and values.get(TAGGED, "") not in ("", ALL_VLANS):
        # Was untagged ankommt, geht nicht zugleich tagged
        rest = vlan_numbers(values[TAGGED]) - _wanted_numbers({UNTAGGED: values[UNTAGGED]})
        item.values[TAGGED] = ports_text(rest)
    elif item.values.get(TAGGED) and item.values[TAGGED] != ALL_VLANS:
        own = _wanted_numbers({UNTAGGED: values.get(UNTAGGED, "")})
        item.values[TAGGED] = ports_text(vlan_numbers(item.values[TAGGED]) - own)
    if not (item.values.get(UNTAGGED) or item.values.get(TAGGED)):
        return
    if values.get("Art") == PORT_TEXT[POWER]:
        raise RowError("An einem Stromanschluss gibt es keine VLANs.")
    # Kommt ein VLAN aus einer eigenen Zeile, gehört sie dazu
    known = _vlans_by_number(ctx)
    for no in _wanted_numbers(item.values):
        for vlan_id, _ in known.get(no, []):
            if row := ctx.written.get(("vlans", vlan_id)):
                ctx.needs.add(row)


def _port_vlans(
    ctx: Context, device: RackDevice, rows: list[tuple[Item, Values]]
) -> dict[str, PortVlans]:
    """Nummern → VLANs, die am Standort des Geräts gelten. Aus NetBox kommt ein Anschluss auch
    ohne ein VLAN, das hier nicht passt; in einer eigenen Datei ist das ein Fehler."""
    lenient = device.name.lower() in ctx.own_ports
    if device.kind != WITH_VLANS:
        if lenient or not any(_has_vlans(values) for _, values in rows):
            return {}
        raise RowError(ONLY_SWITCH)
    site_id = sites_of(ctx.db, [device.id]).get(device.id)
    known = _vlans_by_number(ctx)

    def find(values: Values, no: int) -> list[int]:
        found = [vlan_id for vlan_id, place in known.get(no, []) if same_place(place, site_id)]
        if len(found) != 1 and lenient:
            ctx.without_vlan.add(PORTS.title_of(values))
            return []
        if not found:
            raise RowError(
                f"Das VLAN {no} gibt es am Standort von „{device.name}“ nicht. Leg es zuerst unter "
                "„VLANs“ an."
            )
        if len(found) > 1:
            raise RowError(
                f"Das VLAN {no} gibt es an mehreren Standorten. Bau „{device.name}“ zuerst in ein "
                "Rack ein."
            )
        return found

    out = {}
    for _, values in rows:
        untagged = find(values, int(values[UNTAGGED])) if values.get(UNTAGGED) else []
        numbers = _wanted_numbers({TAGGED: values.get(TAGGED, "")})
        out[values["Anschluss"]] = PortVlans(
            untagged=untagged[0] if untagged else None,
            tagged={vlan_id for no in numbers for vlan_id in find(values, no)},
            everything=values.get(TAGGED) == ALL_VLANS,
        )
    end_stray(ctx.db, [device.id])
    return out


def _has_vlans(values: Values) -> bool:
    return bool(values.get(UNTAGGED) or values.get(TAGGED))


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


def _check_plug(item: Item) -> None:
    """Richtung und Steckerform passen zur Art und zueinander"""
    kind = merged(item).get("Art", "")
    flow, plug = item.values.get("Stromrichtung"), item.values.get(PLUG)
    if flow and kind not in ("", PORT_TEXT[POWER]):
        raise RowError(ONLY_POWER)
    if plug and kind not in ("", PORT_TEXT[PLUG_KINDS[plug]]):
        raise RowError(not_at_kind(plug))
    plug = merged(item).get(PLUG)
    if flow and plug and flow != (fixed := FLOWS.get(flow_of(plug), "")):
        raise RowError(f"{plug} ist immer ein {fixed}." if fixed else ONLY_POWER)


def _set_plugs(
    groups: list[PortGroupIn], plugs: dict[str, str], existing: list[PortGroupOut]
) -> None:
    """Die Steckerform, nach denselben Regeln wie die Richtung, die bei Strom mit ihr feststeht"""
    by_prefix: dict[str, str] = {}
    for name, plug in plugs.items():
        prefix, _ = split_port(name)
        if by_prefix.setdefault(prefix.lower(), plug) != plug:
            raise RowError(
                f"„{prefix or name}“ kann nicht {by_prefix[prefix.lower()]} und {plug} zugleich "
                "sein. Gib beiden eine eigene Bezeichnung."
            )
    for old in existing:
        new = by_prefix.get(old.prefix.lower())
        if new is None or (old.plug in ("", new) and old.flow in ("", flow_of(new))):
            continue
        if left := [port.name for port in old.ports if port.name not in plugs]:
            raise RowError(
                f"Die Steckerform gilt für alle Anschlüsse von „{old.prefix or old.kind_text}“. "
                f"Trag „{new}“ auch bei {left[0]} ein oder ändere es am Gerät."
            )
    for group in groups:
        if found := by_prefix.get(group.prefix.lower()):
            if group.kind != PLUG_KINDS[found]:
                raise RowError(not_at_kind(found))
            fixed = flow_of(found)
            if group.flow and group.flow != fixed:
                raise RowError(f"{found} ist immer ein {FLOWS[fixed]}.")
            group.plug = cast("Plug", found)
            group.flow = fixed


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


FIBER = "Fasertyp"
FIBER_HELP = f"Nur bei LWL: {', '.join(FIBERS.values())}"


def _fiber_key(text: str) -> Fiber:
    return cast("Fiber", key_for(text, FIBERS)) if text else ""


class Cables(RackTable):
    key = "kabel"
    title = "Kabel"
    prefix = "K"
    columns = (
        Column("Von Gerät", "Name", required=True),
        Column("Von Anschluss", "z. B. 5 oder SFP 1", required=True),
        Column(
            "Nach Gerät", "im selben Raum; Geräte ohne Rack auch am selben Standort", required=True
        ),
        Column("Nach Anschluss", "", required=True),
        Column("Bezeichnung", "Was auf dem Kabel steht"),
        Column(FIBER, FIBER_HELP),
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        where = RackPort.cable_id.is_not(None) if ids is None else RackPort.cable_id.in_(ids)
        found = by_cable(port_refs(ctx.db, where))
        rows = {row.id: row for row in ctx.db.scalars(_where(select(RackCable), RackCable.id, ids))}
        # Bei einem Kabel aus einer Kassette steht der Typ an ihr
        boxed = cassette_link.fibers_of(ctx.db, rows)
        return {
            cable_id: {
                "Von Gerät": refs[0].device,
                "Von Anschluss": refs[0].name,
                "Nach Gerät": refs[1].device,
                "Nach Anschluss": refs[1].name,
                "Bezeichnung": rows[cable_id].label,
                FIBER: fiber_text(boxed.get(cable_id, rows[cable_id].fiber)),
            }
            for cable_id, refs in found.items()
            if len(refs) == 2 and cable_id in rows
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
        if column == FIBER:
            return choice(text, FIBERS, column) if text else ""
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

    def not_from_netbox(self, ctx: Context, item: Item) -> None:
        # Der Typ steht an der Kassette; ein anderer in NetBox hielte sonst die ganze Zeile auf
        if FIBER in item.values and item.id and cassette_link.fibers_of(ctx.db, [item.id]):
            del item.values[FIBER]

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        label = values.get("Bezeichnung", "")
        if item.id is not None:
            text = item.values.get(FIBER)
            same = text is None or text == (item.before or {}).get(FIBER)
            fiber = None if text is None or same else _fiber_key(text)
            body = cables.CableIn(label=label, fiber=fiber)
            return cables.set_label(ctx.request, item.id, body, ctx.user, ctx.db, unique=False)[
                "id"
            ]
        ends = [
            find_port(ctx, values[device], values[port]).id
            for device, port in (CABLE_ENDS.a, CABLE_ENDS.b)
        ]
        connect = cables.ConnectIn(port_id=ends[0], other_id=ends[1], label=label)
        connect.fiber = _fiber_key(values.get(FIBER, ""))
        return cables.plug_in(ctx.request, connect, ctx.user, ctx.db, unique=False).id


# --- Leitungen in Räume -----------------------------------------------------------------------

LINE_ENDS = Ends(("Gerät ohne Rack", "Anschluss"), ("Patchfeld", "Anschluss am Patchfeld"))


class Lines(RackTable):
    """Leitung vom Gerät ohne Rack hinten an ein Patchfeld (room_lines.py). Die Kennung ist die des
    Anschlusses am Gerät: Einen eigenen Eintrag hat die Leitung nicht."""

    key = "raumleitungen"
    title = "Leitungen in Räume"
    file = "leitungen-in-raeume"
    prefix = "L"
    columns = (
        Column("Gerät ohne Rack", "Name; es steht in einem Raum", required=True),
        Column("Anschluss", "z. B. 5 oder SFP 1", required=True),
        Column("Patchfeld", "Name, am selben Standort", required=True),
        Column("Anschluss am Patchfeld", "hinten aufgelegt", required=True),
    )

    def _starts(self, ctx: Context, ids: Collection[int] | None) -> list[PortRef]:
        where = [RackPort.id.in_(ids)] if ids is not None else []
        return port_refs(ctx.db, RackPort.panel_port_id.is_not(None), *where)

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        starts = self._starts(ctx, ids)
        ends = {ref.panel_port_id for ref in starts}
        panels = {ref.id: ref for ref in port_refs(ctx.db, RackPort.id.in_(ends))}
        return {
            ref.id: {
                "Gerät ohne Rack": ref.device,
                "Anschluss": ref.name,
                "Patchfeld": panel.device,
                "Anschluss am Patchfeld": panel.name,
            }
            for ref in starts
            if (panel := panels.get(ref.panel_port_id or 0)) is not None
        }

    def in_scope(self, ctx: Context, scope: Scope) -> set[int] | None:
        inside = DEVICES.in_scope(ctx, scope)
        if inside is None:
            return None
        return {ref.id for ref in self._starts(ctx, None) if ref.device_id in inside}

    def key_of(self, values: Values) -> Hashable:
        return port_key(values["Gerät ohne Rack"], values["Anschluss"])

    def title_of(self, values: Values) -> str:
        return (
            f"{values['Gerät ohne Rack']}, {values['Anschluss']} zu "
            f"{values['Patchfeld']}, {values['Anschluss am Patchfeld']}"
        )

    def clean(self, ctx: Context, column: str, text: str) -> str:
        return line(text, 40 if column.startswith("Anschluss") else 80, column)

    def prepare(self, ctx: Context, item: Item) -> None:
        _resolve_ends(ctx, item, LINE_ENDS)
        if item.before is not None and not _same_ends(item, LINE_ENDS):
            raise RowError(
                "An diesem Anschluss liegt schon eine andere Leitung. Lös sie zuerst am Gerät."
            )

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        start, panel = (
            find_port(ctx, values[device], values[port]).id
            for device, port in (LINE_ENDS.a, LINE_ENDS.b)
        )
        body = room_lines.LineIn(port_id=start, panel_port_id=panel)
        return room_lines.lay_line(ctx.request, body, ctx.user, ctx.db)["id"]


# --- Feste Leitungen --------------------------------------------------------------------------


RUN = "Feste Leitung"


class Runs(RackTable):
    key = "strecken"
    title = "Feste Leitungen"
    file = "feste-leitungen"
    prefix = "S"
    columns = (
        Column(RUN, "Name, einmalig", required=True, former="Strecke"),
        Column("Von Patchfeld", "Name des Geräts", required=True),
        Column("Von Anschluss", "der erste, weiter der Reihe nach", required=True),
        Column("Nach Patchfeld", "", required=True),
        Column("Nach Anschluss", "der erste", required=True),
        Column("Anzahl", "Wie viele Anschlüsse nacheinander", required=True),
        Column(FIBER, FIBER_HELP),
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
                RUN: run.name,
                "Von Patchfeld": a.device,
                "Von Anschluss": a.name,
                "Nach Patchfeld": b.device,
                "Nach Anschluss": b.name,
                "Anzahl": str(run.count),
                FIBER: fiber_text(run.fiber),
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
        return values[RUN].lower()

    def title_of(self, values: Values) -> str:
        return values[RUN]

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == FIBER:
            return choice(text, FIBERS, column) if text else ""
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
                "Bei einer vorhandenen festen Leitung ändert der Import nur Namen und "
                "Fasertyp. Zum Umlegen lösch sie zuerst."
            )

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        if item.id is not None:
            fiber = _fiber_key(item.values[FIBER]) if FIBER in item.values else None
            edit = runs.RunEdit(name=values[RUN], fiber=fiber)
            return runs.update_run(ctx.request, item.id, edit, ctx.user, ctx.db)["id"]
        a, b = (
            find_port(ctx, values[device], values[port]).id
            for device, port in (RUN_ENDS.a, RUN_ENDS.b)
        )
        body = runs.RunIn(name=values[RUN], a_port_id=a, b_port_id=b, count=int(values["Anzahl"]))
        body.fiber = _fiber_key(values.get(FIBER, ""))
        return runs.create_run(ctx.request, body, ctx.user, ctx.db)["id"]


RACK_TABLES: tuple[Table, ...] = (MODELS, RACKS, DEVICES, PORTS, Lines(), Cables(), Runs())
