"""DNS-Einträge aus NetBox mit denen der Werkbank vergleichen: Was fehlt, was weicht ab?

Ein Eintrag ist derselbe, wenn Zone, Name, Typ und Wert gleich sind; die Schreibweise
zählt nicht. Steht unter demselben Namen und Typ hier etwas, das NetBox nicht kennt, weicht der neue
Wert davon ab. Das entscheidet eine Person.
"""

import re
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field

from sqlalchemy import select

from werkbank.modules.exchange.tables import Context
from werkbank.modules.monitoring.compare import normalize_value
from werkbank.modules.network.models import NetRecord, NetZone
from werkbank.modules.network.service import zone_name
from werkbank.modules.network.zonefile import relative_name

Row = dict[str, str]
# Zone, Name, Typ
Place = tuple[str, str, str]
# Hier steht unter einem Namen meist nur einer: Der andere Wert ersetzt ihn. Bei den übrigen, etwa
# TXT und MX, kommt er dazu, sonst ginge ein fremder Eintrag verloren
REPLACED = {"A", "AAAA", "CNAME", "PTR"}


def same_value(value: str) -> str:
    return " ".join(value.split())


def value_key(kind: str, value: str, zone: str) -> str:
    """Zwei Schreibweisen desselben Werts sind gleich, etwa „web“ und „web.example.com.“"""
    try:
        return same_value(normalize_value(kind, value, zone)[0])
    except ValueError:
        return same_value(value)


def zone_of(row: Row) -> str:
    """Andere Ansichten stehen als „[Ansicht] Zone“ in der Spalte"""
    return re.sub(r"^\[[^\]]*\] ", "", row["zone"]).rstrip(".")


def _place(row: Row) -> Place:
    zone = zone_name(zone_of(row)) or ""
    return zone, relative_name(row["name"] or "@", zone), row["type"].upper()


def coming_names(rows: Iterable[Row]) -> dict[str, set[str]]:
    """Voller Name → Adressen aus den Einträgen; „“: ein Alias"""
    out: dict[str, set[str]] = defaultdict(set)
    for row in rows:
        zone, name, kind = _place(row)
        if kind in ("A", "AAAA", "CNAME"):
            full = zone if name == "@" else f"{name}.{zone}"
            out[full].add("" if kind == "CNAME" else row["value"].casefold())
    return out


@dataclass
class Match:
    """Je Zeile: was sie in der Werkbank schon gibt"""

    # Kennung des Eintrags, den sie ändert
    idents: dict[int, str] = field(default_factory=dict)
    # Schreibweise hier, wenn der Wert dasselbe heißt
    values: dict[int, str] = field(default_factory=dict)
    # Hinweis, was hier schon steht
    doubts: dict[int, str] = field(default_factory=dict)


def _written_here(row: Row, records: list[NetRecord]) -> str:
    wanted = same_value(row["value"])
    exact = [record.value for record in records if same_value(record.value) == wanted]
    return exact[0] if exact else records[0].value


def _beside_alias(kind: str, records: list[NetRecord]) -> str:
    """Neben einem CNAME darf unter demselben Namen nichts anderes stehen"""
    kinds = {record.type for record in records if record.active and record.type != kind}
    if not kinds or not (kind == "CNAME" or "CNAME" in kinds):
        return ""
    other = "CNAME" if kind != "CNAME" else ", ".join(sorted(kinds))
    return (
        f"In der Werkbank gibt es unter diesem Namen schon {other}. Neben einem CNAME darf nichts "
        "anderes stehen: Nimm danach den Eintrag heraus, der nicht mehr gilt."
    )


def compare_records(ctx: Context, rows: list[tuple[int, Row]]) -> Match:
    there: dict[Place, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    by_line = dict(rows)
    for line, row in rows:
        place = _place(row)
        there[place][value_key(place[2], row["value"], place[0])].append(line)
    here: dict[Place, dict[str, list[NetRecord]]] = defaultdict(lambda: defaultdict(list))
    names: dict[tuple[str, str], list[NetRecord]] = defaultdict(list)
    zones = {place[0] for place in there}
    query = select(NetRecord, NetZone.name).join(NetZone, NetZone.id == NetRecord.zone_id)
    query = query.where(NetZone.name.in_(zones)).order_by(NetRecord.id)
    for record, zone in ctx.db.execute(query):
        name = record.name.lower()
        here[zone, name, record.type][value_key(record.type, record.value, zone)].append(record)
        names[zone, name].append(record)
    out = Match()
    for place, values in there.items():
        known = here[place]
        for key in values.keys() & known.keys():
            for line in values[key]:
                out.values[line] = _written_here(by_line[line], known[key])
        new = [lines[0] for key, lines in values.items() if key not in known]
        others = [records[0] for key, records in known.items() if key not in values]
        if len(new) == len(others) == 1 and place[2] in REPLACED:
            out.idents[new[0]] = f"D-{others[0].id}"
            continue
        if new and others:
            shown = ", ".join(record.value[:80] for record in others[:3])
            more = f" und {len(others) - 3} weitere" if len(others) > 3 else ""
            text = (
                f"In der Werkbank steht dort {shown}{more}, in NetBox nicht. Gewählt kommt dieser "
                "Wert dazu, vorhandene bleiben."
            )
            out.doubts.update(dict.fromkeys(new, text))
            continue
        for line in new:
            idle = by_line[line].get("active", "").casefold() in ("false", "nein")
            if not idle and (text := _beside_alias(place[2], names[place[:2]])):
                out.doubts[line] = text
    return out
