"""Listen des Bereichs „Racks & Kabel“: Modelle, Racks und Geräte."""

import re
from collections.abc import Callable, Collection, Hashable, Iterable
from typing import Any, cast

from sqlalchemy import select

from werkbank.core.roles import Role
from werkbank.modules.exchange.tables import (
    Column,
    Context,
    Item,
    RowError,
    Scope,
    Table,
    Values,
    area_id_of,
    choice,
    clean_area,
    day,
    day_value,
    default_choices,
    department_of,
    key_for,
    line,
    merged,
    note,
    number,
    unique,
    units,
    units_value,
    yes_no,
)
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.racks import catalog, devices, racks, stacks
from werkbank.modules.racks.activity import CHOICE
from werkbank.modules.racks.common import (
    RACK_ROLES,
    RoomRef,
    all_rooms,
    he_text,
    rack_access,
    room_refs,
    row_order,
)
from werkbank.modules.racks.model_names import former_names
from werkbank.modules.racks.models import (
    EDGES,
    KINDS,
    PORT_KINDS,
    SIDES,
    STACK_NO_MAX,
    UNITS_MAX,
    UPRIGHT,
    Rack,
    RackDevice,
    RackModel,
    RackStack,
)
from werkbank.modules.racks.poe import PoeIn
from werkbank.modules.racks.ports import PortGroupIn, Side, groups_of, set_groups
from werkbank.modules.racks.roles import role_refs
from werkbank.modules.racks.supply import FLOWS, PLUG_KINDS

NOTE = Column("Notiz")
AREA = Column(
    "Bereich",
    "Name des Bereichs, der den Eintrag pflegt; leer: bleibt, neue nach der Auswahl beim Import",
    keep_empty=True,
)
READERS = tuple(RACK_ROLES)
PORT_TEXT = {"kupfer": "Kupfer", "lwl": "LWL", "stacking": "Stacking", "strom": "Strom"}
ROOM_SEPARATOR = " > "


def _where(query: Any, column: Any, ids: Collection[int] | None) -> Any:
    return query if ids is None else query.where(column.in_(ids))


def access_for(ctx: Context) -> NetAccess:
    """Bereiche der Person, zum Nachschlagen; geprüft wird beim Speichern jeder Zeile"""
    found = ctx.cache.get("bereiche")
    if found is None:
        found = ctx.cache["bereiche"] = rack_access(ctx.db, ctx.user)
    return cast("NetAccess", found)


# --- Räume ------------------------------------------------------------------------------------


def _every_room(ctx: Context) -> dict[int, RoomRef]:
    """Auch die übrigen Räume, in denen Geräte ohne Rack stehen können; von ihnen nur die Nummer"""
    found = ctx.cache.get("alle raeume")
    if found is None:
        found = ctx.cache["alle raeume"] = all_rooms(ctx.db)
    return cast("dict[int, RoomRef]", found)


def _rooms(ctx: Context) -> dict[int, RoomRef]:
    found = ctx.cache.get("raeume")
    if found is None:
        found = ctx.cache["raeume"] = room_refs(ctx.db)
    return cast("dict[int, RoomRef]", found)


def room_path(room: RoomRef) -> str:
    return ROOM_SEPARATOR.join((room.site, room.section, room.floor, room.name))


def _matching(rooms: Iterable[RoomRef], text: str) -> list[RoomRef]:
    """Räume nach ihrem Pfad; es reicht das Ende davon."""
    wanted = [
        part.strip().casefold() for part in text.replace("\u203a", ">").split(">") if part.strip()
    ]
    return [
        room
        for room in rooms
        if wanted
        and [part.casefold() for part in (room.site, room.section, room.floor, room.name)][
            -len(wanted) :
        ]
        == wanted
    ]


def find_room(ctx: Context, text: str) -> RoomRef:
    """Technikraum nach seinem Pfad, wenn er eindeutig ist"""
    found = _matching(_rooms(ctx).values(), text)
    if not found:
        raise RowError(
            f"Den Technikraum „{text[:120]}“ gibt es nicht. Lege ihn zuerst unter „Standorte“ an."
        )
    if len(found) > 1:
        raise RowError(f"Den Technikraum „{text[:120]}“ gibt es mehrmals. Gib auch die Etage an.")
    return found[0]


def _device_room(ctx: Context, text: str, *, sure: bool = True) -> str:
    """Pfad eines Raums, in dem ein Gerät steht. Zwei Räume derselben Etage können hier gleich
    heißen, weil nur ihre Nummer zu sehen ist; das stört erst, wenn das Gerät dorthin soll.
    `sure=False`: Ist nur unter den Technikräumen klar, welcher gemeint ist, bleibt der Text
    stehen, bis feststeht, ob das Gerät in ein Rack kommt."""
    rooms = _every_room(ctx).values()
    found = _matching(rooms, text) or _matching(rooms, re.sub(r"(^|>)\s*Raum\s+", r"\1", text))
    if not found:
        raise RowError(f"Den Raum „{text[:120]}“ gibt es unter „Standorte“ nicht.")
    paths = {room_path(room) for room in found}
    if len(paths) > 1:
        if not sure and len(_matching(_rooms(ctx).values(), text)) == 1:
            return text
        raise RowError(f"Den Raum „{text[:120]}“ gibt es mehrmals. Gib auch die Etage an.")
    return paths.pop()


# --- Modelle ----------------------------------------------------------------------------------

GROUP = re.compile(r"([0-9]{1,3})(?:x|-mal)? ([^(\[]+?) ?(?:\(([^)]*)\))? ?(?:\[([^\]]*)\])?")
PLUG_TEXT = {plug.casefold(): plug for plug in PLUG_KINDS}
OPTION_POE = re.compile(r"(liefert|braucht)(?:\s+(af|at|bt))?(?:\s+an\s+(.+))?")


def groups_text(items: list[dict[str, Any]]) -> str:
    """„24 Kupfer; 4 LWL (SFP) [hinten / 2 Reihen / liefert at an 1-12]“"""
    out = []
    for raw in items:
        group = PortGroupIn(**raw)
        text = f"{group.count} {PORT_TEXT.get(group.kind, group.kind)}"
        if group.prefix:
            text += f" ({group.prefix})"
        options = []
        if group.side != "vorn":
            options.append(SIDES[group.side])
        if group.rows > 1:
            options.append(f"{group.rows} Reihen")
        if group.poe is not None and group.poe.role:
            poe = f"{group.poe.role} {group.poe.standard}".strip()
            options.append(f"{poe} an {group.poe.ports}" if group.poe.ports else poe)
        if group.plug:
            # Bei Strom steht die Richtung damit fest
            options.append(group.plug)
        elif group.flow:
            options.append(FLOWS[group.flow])
        out.append(text + (f" [{' / '.join(options)}]" if options else ""))
    return "; ".join(out)


def _option(text: str, values: dict[str, Any]) -> None:
    if text in SIDES:
        values["side"] = text
    elif found := re.fullmatch(r"([12]) Reihen?", text, re.IGNORECASE):
        values["rows"] = int(found[1])
    elif found := OPTION_POE.fullmatch(text):
        values["poe"] = PoeIn.model_validate(
            {"role": found[1], "standard": found[2] or "", "ports": found[3] or ""}
        )
    elif text.casefold() in FLOWS:
        if "flow" in values:
            raise RowError("Anschlüsse können nicht Eingang und Ausgang zugleich sein.")
        values["flow"] = text.casefold()
    elif plug := PLUG_TEXT.get(text.casefold()):
        if "plug" in values:
            raise RowError("Anschlüsse einer Gruppe haben nur eine Steckerform.")
        values["plug"] = plug
    else:
        raise RowError(
            f"„{text[:40]}“ bei den Anschlüssen kennt die Werkbank nicht. "
            "Möglich: hinten, 2 Reihen, liefert at an 1-12, Eingang, Ausgang, "
            f"{', '.join(PLUG_KINDS)}."
        )


def parse_groups(text: str) -> list[PortGroupIn]:
    out = []
    for part in (line(part, 400, "Eine Gruppe der Anschlüsse") for part in text.split(";")):
        if not part:
            continue
        found = GROUP.fullmatch(part)
        if found is None:
            raise RowError(
                f"„{part[:60]}“ bei den Anschlüssen lässt sich nicht lesen. "
                "So geht es: 24 Kupfer; 4 LWL (SFP); 1 Strom."
            )
        values: dict[str, Any] = {}
        for option in (found[4] or "").split("/"):
            if option.strip():
                _option(option.strip(), values)
        out.append(
            PortGroupIn.model_validate(
                {
                    "kind": port_kind(found[2]),
                    "prefix": found[3] or "",
                    "count": int(found[1]),
                    **values,
                }
            )
        )
    return out


def port_kind(text: str) -> str:
    """Art eines Anschlusses: „Kupfer“, „LWL“, „Strom“ oder eine eigene"""
    clean = line(text, 30, "Die Art")
    for names in (PORT_TEXT, PORT_KINDS):
        for key, title in names.items():
            if clean.casefold() in (key, title.casefold()):
                return key
    return clean


class RackTable(Table):
    """Listen dieses Bereichs: lesen mit jedem Recht, importieren nur, wer etwas pflegt"""

    readers = READERS
    writers = READERS

    def may_import(self, ctx: Context) -> bool:
        return super().may_import(ctx) and rack_access(ctx.db, ctx.user).any


PASSIVE = "Passiv"
PASSIVE_COLUMN = Column(
    PASSIVE,
    "ja oder nein, nur bei der Art „Sonstiges“; sonst ergibt es sich von selbst",
    keep_empty=True,
)


def _passive_text(row: RackModel | RackDevice) -> str:
    return ("ja" if row.passive else "nein") if row.kind == CHOICE else ""


def _prepare_passive(item: Item) -> None:
    """Zur Wahl steht es nur bei „Sonstiges“; dort ist die Vorgabe aktiv."""
    if merged(item).get("Art") == KINDS[CHOICE]:
        if not merged(item).get(PASSIVE):
            item.values[PASSIVE] = "nein"
        return
    if item.values.get(PASSIVE) and item.values[PASSIVE] != (item.before or {}).get(PASSIVE):
        raise RowError(f"„{PASSIVE}“ gibt es nur bei der Art „{KINDS[CHOICE]}“.")
    item.values[PASSIVE] = ""


def current_model(ctx: Context, name: str) -> str:
    """Heutiger Name eines Modells, das unter dem früheren gesucht wird"""
    names = ctx.cache.get("frühere Modelle")
    if names is None:
        names = ctx.cache["frühere Modelle"] = former_names(ctx.db)
    return str(names.get(name.lower(), name))


class Models(RackTable):
    key = "modelle"
    title = "Modelle"
    prefix = "M"
    scoped = False
    columns = (
        Column("Modell", "Name der Vorlage", required=True),
        Column("Art", ", ".join(KINDS.values()), required=True),
        PASSIVE_COLUMN,
        Column("Höhe (HE)", "z. B. 1 oder 1,5", keep_empty=True),
        Column("Halbe Tiefe", "ja oder nein", keep_empty=True),
        Column(
            "Anschlüsse",
            "z. B. 24 Kupfer; 4 LWL (Uplink) [SFP]; 1 Strom. Ohne Steckerform bleibt bei LWL die "
            "vorhandene",
        ),
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        query = _where(select(RackModel).order_by(RackModel.name), RackModel.id, ids)
        return {
            row.id: {
                "Modell": row.name,
                "Art": KINDS.get(row.kind, row.kind),
                PASSIVE: _passive_text(row),
                "Höhe (HE)": he_text(row.units),
                "Halbe Tiefe": "ja" if row.half_depth else "nein",
                "Anschlüsse": groups_text(row.ports),
            }
            for row in ctx.db.scalars(query)
        }

    def key_of(self, values: Values) -> Hashable:
        return values["Modell"].lower()

    def title_of(self, values: Values) -> str:
        return values["Modell"]

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == "Art":
            return choice(text, KINDS, column)
        if column == "Höhe (HE)":
            return units(text, column)
        if column in ("Halbe Tiefe", PASSIVE):
            return yes_no(text, column)
        if column == "Anschlüsse":
            return groups_text([group.model_dump() for group in parse_groups(text)])
        return line(text, 80, column)

    def prepare(self, ctx: Context, item: Item) -> None:
        _prepare_passive(item)

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        current = ctx.db.get(RackModel, item.id) if item.id is not None else None
        if current is not None and "Anschlüsse" not in item.values:
            groups = [PortGroupIn(**raw) for raw in current.ports]
        else:
            groups = parse_groups(values.get("Anschlüsse", ""))
        body = catalog.ModelIn.model_validate(
            {
                "name": values["Modell"],
                "kind": key_for(values["Art"], KINDS),
                "passive": values.get(PASSIVE) == "ja",
                "units": units_value(values.get("Höhe (HE)") or "1"),
                "half_depth": values.get("Halbe Tiefe") == "ja",
                "ports": groups,
                "inventory_model_id": current.inventory_model_id if current else None,
            }
        )
        if item.id is None:
            return catalog.create_model(ctx.request, body, ctx.user, ctx.db)["id"]
        if not ctx.user.has_any_role(Role.RACKS_ADMIN):
            raise RowError("Vorhandene Modelle ändert nur, wer „Racks & Kabel“ verwaltet.")
        return catalog.update_model(ctx.request, item.id, body, ctx.user, ctx.db)["id"]


MODELS = Models()

# --- Racks ------------------------------------------------------------------------------------


class Racks(RackTable):
    key = "racks"
    title = "Racks"
    prefix = "R"
    columns = (
        Column("Rack", "Name", required=True),
        Column(
            "Raum", "Technikraum wie unter „Standorte“, z. B. Gebäude A > EG > 0.01", required=True
        ),
        Column("Höhe (HE)", f"1 bis {UNITS_MAX}", keep_empty=True),
        AREA,
        NOTE,
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        rooms = _rooms(ctx)
        areas = access_for(ctx).areas
        order = {room_id: index for index, room_id in enumerate(rooms)}
        rows = [
            row
            for row in ctx.db.scalars(_where(select(Rack), Rack.id, ids))
            if row.room_id in rooms
        ]
        return {
            row.id: {
                "Rack": row.name,
                "Raum": room_path(rooms[row.room_id]),
                "Höhe (HE)": str(row.units),
                "Bereich": areas.get(row.area_id or 0, ""),
                "Notiz": row.note,
            }
            for row in sorted(rows, key=lambda row: (order[row.room_id], row_order(row)))
        }

    def in_scope(self, ctx: Context, scope: Scope) -> set[int] | None:
        if scope.all:
            return None
        rooms = _rooms(ctx)
        return {
            row.id
            for row in ctx.db.scalars(select(Rack))
            if (scope.area_id is None or row.area_id == scope.area_id)
            and (
                scope.site_id is None
                or (row.room_id in rooms and rooms[row.room_id].site_id == scope.site_id)
            )
        }

    def key_of(self, values: Values) -> Hashable:
        return values["Raum"], values["Rack"].lower()

    def title_of(self, values: Values) -> str:
        return f"{values['Rack']} ({values['Raum'].rsplit(ROOM_SEPARATOR, 1)[-1]})"

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == "Raum":
            return room_path(find_room(ctx, text))
        if column == "Höhe (HE)":
            return number(text, 1, UNITS_MAX, column)
        if column == "Bereich":
            return clean_area(access_for(ctx), text) if text else ""
        return note(text, 1000) if column == "Notiz" else line(text, 40, column)

    def prepare(self, ctx: Context, item: Item) -> None:
        if item.id is None and not item.values.get("Höhe (HE)"):
            raise RowError("Die Höhe des Racks fehlt.")
        default_choices(ctx, access_for(ctx), item)

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        current = ctx.db.get(Rack, item.id) if item.id is not None else None
        keep_room = current is not None and "Raum" not in item.values
        body = racks.RackIn(
            room_id=current.room_id
            if current is not None and keep_room
            else find_room(ctx, values["Raum"]).id,
            name=values["Rack"],
            units=int(values["Höhe (HE)"]),
            note=values.get("Notiz", ""),
            area_id=area_id_of(access_for(ctx), item, current),
            department_id=department_of(ctx, current),
        )
        if item.id is None:
            return racks.create_rack(ctx.request, body, ctx.user, ctx.db)["id"]
        return racks.change_rack(ctx.request, item.id, body, ctx.user, ctx.db)["id"]


RACKS = Racks()

# --- Geräte -----------------------------------------------------------------------------------

EDGE = "Seitlich"
SPOT = "Wo im Raum"
PLACE = ("Rack", "Raum", "Unterste HE", "Seite", EDGE, SPOT)
SIZE = ("Art", PASSIVE, "Höhe (HE)", "Halbe Tiefe")
ROLE = "Rolle"
SHARED = "Gemeinsam genutzt"
STACK = "Stack"
STACK_NUMBER = "Stack-Nummer"
STACK_MASTER = "Stack-Master"
STACK_COLUMNS = (STACK, STACK_NUMBER, STACK_MASTER)


def _stacks(ctx: Context) -> dict[int, str]:
    return {row.id: row.name for row in ctx.db.scalars(select(RackStack))}


def roles_for(ctx: Context) -> dict[int, str]:
    found = ctx.cache.get("rollen")
    if found is None:
        found = ctx.cache["rollen"] = {key: role.name for key, role in role_refs(ctx.db).items()}
    return cast("dict[int, str]", found)


def _role_id(ctx: Context, text: str) -> int | None:
    return unique(roles_for(ctx).items(), text, "Die Rolle") if text else None


def _place_first(before: Values, values: Values) -> bool:
    """Erst umsetzen, dann Art und Größe ändern? Jeder Schritt für sich muss passen."""
    if values[EDGE]:
        # Seitlich passt nur, was schon eine Steckdosenleiste ist
        return False
    if before[EDGE]:
        # Von der Seite muss herunter, was keine Leiste mehr sein soll
        return values["Art"] != KINDS[UPRIGHT]
    # Höher als bisher: Am alten Platz ist dafür vielleicht nichts frei
    return units_value(values["Höhe (HE)"]) > units_value(before["Höhe (HE)"])


class Devices(RackTable):
    key = "geraete"
    title = "Geräte"
    prefix = "G"
    columns = (
        Column("Gerät", "Name, einmalig", required=True),
        Column(
            "Modell",
            "Bei neuen Geräten eins aus „Modelle“: Es bringt Art, Höhe und Anschlüsse mit",
        ),
        Column(ROLE, "Eine vorhandene Rolle, z. B. Core-Switch; leer: keine"),
        Column("Art", ", ".join(KINDS.values()), keep_empty=True),
        PASSIVE_COLUMN,
        Column("Höhe (HE)", "z. B. 1 oder 1,5", keep_empty=True),
        Column("Halbe Tiefe", "ja oder nein", keep_empty=True),
        Column("Rack", "Name; leer: in keinem Rack"),
        Column(
            "Raum",
            "Ohne Rack: Raum, in dem das Gerät steht, z. B. Gebäude A > EG > 0.01. Mit Rack nur "
            "nötig, wenn es dessen Namen mehrmals gibt",
            keep_empty=True,
        ),
        Column("Unterste HE", "von unten gezählt", keep_empty=True),
        Column("Seite", "vorn oder hinten", keep_empty=True),
        Column(
            EDGE,
            "links oder rechts, gesehen von der „Seite“, an der sie sitzt; nur senkrechte "
            "Steckdosenleisten, dann ohne „Unterste HE“",
            keep_empty=True,
        ),
        Column("Seriennummer", "Bei Geräten aus dem IT-Bestand leer: Sie steht dort"),
        Column("Firmware"),
        Column("Wartung bis", "Datum"),
        Column(STACK, "Nur Switches: Name des Stacks, ein neuer entsteht dabei; leer: keiner"),
        Column(STACK_NUMBER, f"Nummer im Stack, 0 bis {STACK_NO_MAX}", keep_empty=True),
        Column(STACK_MASTER, "ja oder nein, höchstens einer je Stack", keep_empty=True),
        Column(
            SHARED,
            "ja oder nein, nur passive Geräte wie Blenden; dann ohne Bereich und Abteilung",
            keep_empty=True,
        ),
        AREA,
        NOTE,
        Column(SPOT, "Nur ohne Rack, z. B. Regal links; bitte keine Namen von Personen"),
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        rooms = _every_room(ctx)
        areas = access_for(ctx).areas
        found = {row.id: row for row in ctx.db.scalars(select(Rack))}
        stack_names = _stacks(ctx)
        roles = roles_for(ctx)
        out: dict[int, Values] = {}
        query = select(RackDevice).order_by(RackDevice.name, RackDevice.id)
        for row in ctx.db.scalars(_where(query, RackDevice.id, ids)):
            rack = found.get(row.rack_id or 0)
            room = rooms.get((rack.room_id if rack else row.room_id) or 0)
            out[row.id] = {
                "Gerät": row.name,
                "Modell": row.model,
                ROLE: roles.get(row.role_id or 0, ""),
                "Art": KINDS.get(row.kind, row.kind),
                PASSIVE: _passive_text(row),
                "Höhe (HE)": he_text(row.units),
                "Halbe Tiefe": "ja" if row.half_depth else "nein",
                "Rack": rack.name if rack else "",
                "Raum": room_path(room) if room else "",
                "Unterste HE": he_text(row.unit) if row.unit is not None else "",
                "Seite": SIDES[row.side],
                EDGE: EDGES.get(row.edge, ""),
                "Seriennummer": row.serial,
                "Firmware": row.firmware,
                "Wartung bis": devices._date_text(row.maintenance_until),
                STACK: stack_names.get(row.stack_id or 0, ""),
                STACK_NUMBER: str(row.stack_no) if row.stack_no is not None else "",
                STACK_MASTER: ("ja" if row.stack_master else "nein") if row.stack_id else "",
                SHARED: "ja" if row.shared else "nein",
                "Bereich": areas.get(row.area_id or 0, ""),
                "Notiz": row.note,
                SPOT: row.spot,
            }
        return out

    def in_scope(self, ctx: Context, scope: Scope) -> set[int] | None:
        if scope.all:
            return None
        inside = RACKS.in_scope(ctx, Scope(site_id=scope.site_id))
        rooms = {key for key, room in _every_room(ctx).items() if room.site_id == scope.site_id}
        return {
            row.id
            for row in ctx.db.scalars(select(RackDevice))
            if (scope.area_id is None or row.area_id == scope.area_id)
            and (inside is None or row.rack_id in inside or row.room_id in rooms)
        }

    def key_of(self, values: Values) -> Hashable:
        return values["Gerät"].lower()

    def title_of(self, values: Values) -> str:
        return values["Gerät"]

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == "Art":
            return choice(text, KINDS, column)
        if column == "Höhe (HE)":
            return units(text, column)
        if column == ROLE:
            role_id = _role_id(ctx, line(text, 80, column))
            return roles_for(ctx)[role_id] if role_id is not None else ""
        if column == "Unterste HE":
            return units(text, column, low=1)
        if column in ("Halbe Tiefe", PASSIVE, SHARED):
            return yes_no(text, column)
        if column == "Raum":
            return _device_room(ctx, text, sure=False)
        if column == "Seite":
            return choice(text, SIDES, column)
        if column == EDGE:
            return choice(text, EDGES, column)
        if column == STACK:
            # Schreibweise wie in der Werkbank, sonst sähe es nach einer Änderung aus
            name = line(text, 80, column)
            here = (own for own in _stacks(ctx).values() if own.lower() == name.lower())
            return next(here, name)
        if column == STACK_NUMBER:
            return number(text, 0, STACK_NO_MAX, column)
        if column == STACK_MASTER:
            return yes_no(text, column)
        if column == "Wartung bis":
            return day(text, column) if text else ""
        if column == "Bereich":
            return clean_area(access_for(ctx), text) if text else ""
        if column == "Notiz":
            return note(text, 4000)
        if column == "Modell":
            # Ein zusammengelegtes Modell heißt in älteren Dateien und in NetBox noch wie früher
            name = line(text, 120, column)
            return current_model(ctx, name)
        return line(text, 40 if column == "Rack" else 80, column)

    def _rack(self, ctx: Context, item: Item) -> int | None:
        """Das Rack der Zeile; ergänzt den Raum, damit die Vorschau ihn zeigt"""
        name = merged(item).get("Rack", "")
        if not name:
            return None
        given = item.values.get("Raum", "")
        if given and len(technical := _matching(_rooms(ctx).values(), given)) == 1:
            given = room_path(technical[0])
        rooms = [given] if given else [room_path(room) for room in _rooms(ctx).values()]
        if not given and item.before and item.before["Rack"].lower() == name.lower():
            # Derselbe Name: Das Gerät bleibt, wo es ist, auch wenn es ihn mehrmals gibt
            rooms = [item.before["Raum"]]
        found = {ctx.find(RACKS, (room, name.lower())): room for room in rooms}
        found.pop(None, None)
        if not found:
            raise RowError(f"Das Rack „{name}“ gibt es {'in diesem Raum ' if given else ''}nicht.")
        if len(found) > 1:
            raise RowError(f"Das Rack „{name}“ gibt es in mehreren Räumen. Gib den Raum an.")
        rack_id = next(iter(found))
        entry = RACKS.load(ctx, [rack_id or 0])[rack_id or 0]
        item.values["Rack"], item.values["Raum"] = entry["Rack"], entry["Raum"]
        return rack_id

    @staticmethod
    def _prepare_stack(item: Item) -> None:
        values = merged(item)
        if not values.get(STACK):
            if item.values.get(STACK_NUMBER) and not (item.before or {}).get(STACK):
                raise RowError("Zur Nummer im Stack fehlt der Stack.")
            item.values[STACK] = item.values[STACK_NUMBER] = item.values[STACK_MASTER] = ""
            return
        if not values.get(STACK_NUMBER):
            raise RowError("Beim Stack fehlt die Nummer des Geräts.")
        if values[STACK] != (item.before or {}).get(STACK):
            # In einem anderen Stack ist es nicht von selbst wieder der Master
            item.values.setdefault(STACK_MASTER, "nein")

    @staticmethod
    def _prepare_seat(item: Item) -> None:
        """In Höheneinheiten oder seitlich: Was die Zeile neu angibt, ersetzt das andere."""
        if item.values.get("Unterste HE") and item.values.get(EDGE):
            raise RowError(f"„Unterste HE“ und „{EDGE}“ gehen nicht zugleich.")
        if item.values.get("Unterste HE"):
            item.values[EDGE] = ""
        elif item.values.get(EDGE):
            item.values["Unterste HE"] = ""
        values = merged(item)
        if not values.get("Unterste HE") and not values.get(EDGE):
            raise RowError("Beim Rack fehlt die unterste Höheneinheit.")

    @staticmethod
    def _prepare_room(ctx: Context, item: Item) -> None:
        """Ohne Rack: im angegebenen Raum, sonst da, wo es schon ohne Rack steht"""
        before = item.before or {}
        stays = before.get("Raum", "") if not before.get("Rack") else ""
        given = item.values.get("Raum")
        room = _device_room(ctx, given) if given else stays
        if not room and item.values.get(SPOT):
            raise RowError(f"Zu „{SPOT}“ fehlt der Raum.")
        item.values["Raum"] = room
        item.values["Unterste HE"] = item.values[EDGE] = ""
        if room != stays:
            # Die Angabe galt für den alten Raum
            item.values.setdefault(SPOT, "")
        elif not room:
            item.values[SPOT] = ""

    @staticmethod
    def _prepare_owner(ctx: Context, item: Item) -> None:
        """Gemeinsam genutzt oder in einem Bereich: Was die Zeile neu angibt, ersetzt das andere"""
        given = item.values.get("Bereich", "")
        if item.values.get(SHARED) == "ja":
            if given:
                raise RowError(f"„Bereich“ und „{SHARED}“ gehen nicht zugleich.")
            item.values["Bereich"] = ""
        elif given and merged(item).get(SHARED) == "ja":
            item.values[SHARED] = "nein"
        if merged(item).get(SHARED) != "ja":
            default_choices(ctx, access_for(ctx), item)

    def prepare(self, ctx: Context, item: Item) -> None:
        if item.id is None:
            self._prepare_owner(ctx, item)
        self._prepare_stack(item)
        if self._rack(ctx, item) is None:
            self._prepare_room(ctx, item)
        else:
            item.values[SPOT] = ""
            self._prepare_seat(item)
        if item.id is not None:
            _prepare_passive(item)
            # Erst jetzt steht fest, ob sich an dem Gerät etwas ändert
            self._prepare_owner(ctx, item)
            return
        model_id = ctx.find(MODELS, item.values.get("Modell", "").lower())
        if model_id is None:
            name = item.values.get("Modell", "")
            raise RowError(
                f"Das Modell „{name}“ gibt es nicht. Leg es zuerst unter „Rack-Modelle“ an."
                if name
                else "Bei einem neuen Gerät fehlt das Modell."
            )
        model = MODELS.load(ctx, [model_id])[model_id]
        item.values["Modell"] = model["Modell"]
        if item.values.setdefault("Art", model["Art"]) != model["Art"]:
            # Andere Art als das Modell: Dessen Wahl gilt dann nicht
            item.values.setdefault(PASSIVE, "")
        for column in SIZE:
            item.values.setdefault(column, model[column])
        _prepare_passive(item)

    def _room_place(self, ctx: Context, item: Item, values: Values) -> devices.RoomPlaceIn | None:
        if not values.get("Raum"):
            return None
        found = [key for key, room in _every_room(ctx).items() if room_path(room) == values["Raum"]]
        current = ctx.db.get(RackDevice, item.id) if item.id is not None else None
        if current is not None and current.room_id in found:
            found = [current.room_id]
        if len(found) != 1:
            raise RowError(
                f"Den Raum „{values['Raum'][:120]}“ gibt es mehrmals. Wähl ihn am Gerät aus."
                if found
                else f"Den Raum „{values['Raum'][:120]}“ gibt es nicht mehr."
            )
        return devices.RoomPlaceIn(room_id=found[0], spot=values.get(SPOT, ""))

    def _place(self, ctx: Context, item: Item, values: Values) -> devices.AnyPlaceIn | None:
        if not values.get("Rack"):
            return self._room_place(ctx, item, values)
        rack_id = ctx.find(RACKS, (values["Raum"], values["Rack"].lower()))
        if rack_id is None:
            return None
        side: Side = "hinten" if values.get("Seite") == "hinten" else "vorn"
        if edge := values.get(EDGE):
            return devices.PlaceIn(
                rack_id=rack_id, side=side, edge="links" if edge == "links" else "rechts"
            )
        return devices.PlaceIn(rack_id=rack_id, unit=units_value(values["Unterste HE"]), side=side)

    def save_one(self, ctx: Context, item: Item) -> int:
        """Nacheinander über dieselben Schritte wie auf der Seite: anlegen bzw. Angaben, Platz,
        Geräteinfos. Jeder läuft nur, wenn sich dort etwas ändert."""
        values = merged(item)
        request, user, db = ctx.request, ctx.user, ctx.db
        shared = values.get(SHARED) == "ja"
        place = self._place(ctx, item, values)
        if item.id is None:
            model_id = ctx.find(MODELS, values["Modell"].lower()) or 0
            model = MODELS.load(ctx, [model_id])[model_id]
            same_size = all(values[column] == model[column] for column in SIZE)
            body = devices.DeviceCreate(
                name=values["Gerät"],
                model_id=model_id,
                area_id=area_id_of(access_for(ctx), item, None),
                department_id=None if shared else department_of(ctx, None),
                shared=shared,
                serial=values.get("Seriennummer", ""),
                role_id=_role_id(ctx, values.get(ROLE, "")),
                place=place if same_size else None,
            )
            device_id = devices.create_device(request, body, user, db)["id"]
            if values["Gerät"].lower() in ctx.own_ports:
                # Die Anschlüsse folgen als eigene Zeilen und heißen vielleicht anders als am Modell
                set_groups(db, device_id, [])
                ctx.emptied[device_id] = model_id
            changed = {"Art"} if not same_size else set()
            moved = not same_size and place is not None
        else:
            device_id = item.id
            changed = set(item.values)
            moved = bool(changed & set(PLACE))
        base = {"Gerät", "Modell", ROLE, *SIZE, SHARED, "Bereich", "Seriennummer"}
        steps: list[Callable[[], object]] = []
        if changed & base:
            steps.append(lambda: self._base(ctx, item, device_id, values))
        if moved:
            move = devices.MoveIn(place=place)
            steps.append(lambda: devices.move_device(request, device_id, move, user, db))
        if _place_first(item.before or values, values):
            steps.reverse()
        if item.values.keys() & set(STACK_COLUMNS) and (values[STACK] or item.before):
            member = stacks.Member(int(values[STACK_NUMBER] or 0), values[STACK_MASTER] == "ja")

            def stack() -> None:
                stacks.import_member(db, request, user, device_id, values[STACK], member)

            # Heraus, bevor es eine andere Art bekommt; hinein erst danach
            steps.insert(len(steps) if values[STACK] else 0, stack)
        for step in steps:
            step()
        if item.values.keys() & {"Firmware", "Wartung bis", "Notiz"} and any(
            values.get(column) or item.before for column in ("Firmware", "Wartung bis", "Notiz")
        ):
            self._info(ctx, device_id, values)
        return device_id

    def _base(self, ctx: Context, item: Item, device_id: int, values: Values) -> dict[str, int]:
        current = ctx.db.get_one(RackDevice, device_id)
        if current.hardware_id is not None and values.get("Seriennummer"):
            raise RowError("Die Seriennummer dieses Geräts steht im IT-Bestand. Ändere sie dort.")
        shared = values.get(SHARED) == "ja"
        body = devices.DeviceIn.model_validate(
            {
                "name": values["Gerät"],
                "area_id": area_id_of(access_for(ctx), item, current),
                "department_id": None if shared else current.department_id,
                "shared": shared,
                "hardware_id": current.hardware_id,
                "role_id": _role_id(ctx, values[ROLE]) if ROLE in item.values else current.role_id,
                "serial": values.get("Seriennummer", ""),
                "kind": key_for(values["Art"], KINDS),
                "passive": values.get(PASSIVE) == "ja",
                "model": values.get("Modell", ""),
                "units": units_value(values["Höhe (HE)"]),
                "half_depth": values["Halbe Tiefe"] == "ja",
            }
        )
        return devices.change_device(ctx.request, device_id, body, ctx.user, ctx.db)

    def _info(self, ctx: Context, device_id: int, values: Values) -> None:
        body = devices.InfoIn(
            firmware=values.get("Firmware", ""),
            maintenance_until=day_value(values.get("Wartung bis", "")),
            note=values.get("Notiz", ""),
        )
        devices.save_info(ctx.request, device_id, body, ctx.user, ctx.db, from_file=True)


DEVICES = Devices()


def restore_ports(ctx: Context) -> None:
    """Neue Geräte, deren eigene Anschlüsse nicht gewählt waren oder nicht gingen, bekommen doch
    die ihres Modells: Ohne alle blieben sie sonst still leer."""
    for device_id, model_id in ctx.emptied.items():
        model = ctx.db.get(RackModel, model_id)
        if model is None or ctx.db.get(RackDevice, device_id) is None:
            continue
        if not groups_of(ctx.db, device_id):
            set_groups(ctx.db, device_id, [PortGroupIn(**raw) for raw in model.ports])
    ctx.db.commit()
