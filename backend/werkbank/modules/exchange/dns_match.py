"""DNS-Einträge aus NetBox mit denen der Werkbank vergleichen: Was fehlt, was weicht ab?

Ein Eintrag ist derselbe, wenn Zone, Name, Typ und Wert gleich sind. Steht unter demselben Namen und
Typ hier etwas, das NetBox nicht kennt, weicht der neue Wert davon ab. Das entscheidet eine Person.
"""

import re
from collections import defaultdict
from collections.abc import Iterable

from sqlalchemy import select

from werkbank.modules.exchange.tables import Context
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


def other_values(
    ctx: Context, rows: list[tuple[int, Row]]
) -> tuple[dict[int, str], dict[int, str]]:
    """Zeile → Kennung des Eintrags, den sie ändert; Zeile → Hinweis, was hier schon steht"""
    there: dict[Place, dict[str, int]] = defaultdict(dict)
    for line, row in rows:
        there[_place(row)].setdefault(same_value(row["value"]), line)
    here: dict[Place, dict[str, NetRecord]] = defaultdict(dict)
    zones = {place[0] for place in there}
    query = select(NetRecord, NetZone.name).join(NetZone, NetZone.id == NetRecord.zone_id)
    for record, zone in ctx.db.execute(query.where(NetZone.name.in_(zones))):
        place = (zone, record.name.lower(), record.type)
        here[place][same_value(record.value)] = record
    idents: dict[int, str] = {}
    doubts: dict[int, str] = {}
    for place, values in there.items():
        new = [line for value, line in values.items() if value not in here[place]]
        others = [record for value, record in here[place].items() if value not in values]
        if not new or not others:
            continue
        if len(new) == len(others) == 1 and place[2] in REPLACED:
            idents[new[0]] = f"D-{others[0].id}"
            continue
        known = ", ".join(record.value[:80] for record in others[:3])
        more = f" und {len(others) - 3} weitere" if len(others) > 3 else ""
        text = (
            f"In der Werkbank steht dort {known}{more}, in NetBox nicht. Gewählt kommt dieser Wert "
            "dazu, vorhandene bleiben."
        )
        doubts.update(dict.fromkeys(new, text))
    return idents, doubts
