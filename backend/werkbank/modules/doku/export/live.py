"""Live-Bausteine als Tabelle mit Datum für den Export. Die Daten sind dieselben wie auf der
Seite, mit den Rechten der Person, die exportiert (refs.py)."""

from collections.abc import Callable
from datetime import date
from typing import Any

from werkbank.modules.doku.refs import LiveOut
from werkbank.modules.racks.places import edge_text

Rows = list[list[str]]


def _day(value: object) -> str:
    if isinstance(value, str) and value:
        value = date.fromisoformat(value[:10])
    return value.strftime("%d.%m.%Y") if isinstance(value, date) else ""


def _units(unit: float, units: float) -> str:
    """Höheneinheiten „12“ oder „12 bis 13“; halbe mit Komma."""
    last = unit + units - 1
    text = f"{unit:g}" if units <= 1 else f"{unit:g}\u2013{last:g}"
    return text.replace(".", ",")


def _pairs(*pairs: tuple[str, object]) -> Rows:
    return [[label, str(value)] for label, value in pairs if value not in (None, "")]


def _project(data: LiveOut) -> tuple[list[str], Rows]:
    project = data.project or {}
    rows = _pairs(
        ("Status", project["status"]),
        ("Aufgaben erledigt", f"{project['done']} von {project['total']}"),
        ("Nächste Besprechung", _day(project["meeting"])),
    )
    for task in project["tasks"]:
        due = f", fällig {_day(task['due'])}" if task["due"] else ""
        rows.append(["Offen", f"{task['text']}{due}"])
    return ["Angabe", "Stand"], rows


def _device(data: LiveOut) -> tuple[list[str], Rows]:
    device = data.device or {}
    place = device["place"]
    where = ""
    if place:
        seat = edge_text(place["side"], place["edge"]) if place["edge"] else f"HE {place['unit']}"
        rack = f", {place['rack']}, {seat}" if place["rack"] else ""
        where = f"{place['path']} \u203a {place['room']}{rack}"
    stack = device["stack"]
    return ["Angabe", "Stand"], _pairs(
        ("Standort", where),
        ("Verwaltungsadresse", device["address"]),
        ("Stack", f"{stack['name']}, Nummer {stack['number']}" if stack else ""),
        ("Modell", device["model"]),
        ("Firmware", device["firmware"]),
        ("Wartung bis", _day(device["maintenance_until"])),
        ("Zuständig", device["responsible"]),
    )


def _rack(data: LiveOut) -> tuple[list[str], Rows]:
    rack = data.rack or {}
    return ["HE", "Gerät", "Art", "Seite"], [
        [
            _units(d["unit"], d["units"]),
            d["name"],
            d["kind_text"],
            d["side"] or "",
        ]
        for d in rack["devices"]
    ] + [
        [
            "seitlich",
            d["name"],
            d["kind_text"],
            f"{d['side']} {d['edge']} (von {d['side']} gesehen)",
        ]
        for d in rack["upright"]
    ]


def _software(data: LiveOut) -> tuple[list[str], Rows]:
    software = data.software or {}
    contract = software["contract"]
    rows = _pairs(
        ("Zweck", software["description"]),
        ("Hersteller", software["partner"]),
        ("Version", software["version"]),
    )
    for role in software["roles"]:
        names = [p["name"] or "unbesetzt" for p in role["people"]]
        rows.append([role["role"], ", ".join(names)])
    if contract:
        rows += _pairs(
            ("Vertrag", contract["title"]),
            ("Vertrag endet", _day(contract["ends_on"])),
            ("Kündigen bis", _day(contract["notice_deadline"])),
        )
    for quota in software["quotas"]:
        used = "unbekannt" if quota["assigned"] is None else quota["assigned"]
        rows.append(
            [f"Lizenzen {quota['name']}", f"{used} von {quota['quantity'] or 'unbegrenzt'}"]
        )
    for group in software["groups"]:
        rows.append(["Entra-Gruppe", group["name"]])
    return ["Angabe", "Stand"], rows


def _contacts(data: LiveOut) -> tuple[list[str], Rows]:
    return ["Aufgabe", "Name", "Mail", "Telefon"], [
        [
            row["number"],
            " · ".join(v for v in (row["who"], row["title"]) if v),
            row.get("email") or "",
            row.get("phone") or "",
        ]
        for row in data.rows or []
    ]


_HEADS = {
    "tickets": ["Nummer", "Betreff", "Status", "Zuständig"],
    "geraete": ["Nummer", "Gerät", "Art", "Standort"],
    "vertraege": ["Kündigen bis", "Vertrag", "Frist", "Partner"],
    "dns": ["Name", "Wert", "Stand", "Typ"],
    "netz": ["Adresse", "Name", "Zweck"],
}
_SPECIAL: dict[str, Callable[[LiveOut], tuple[list[str], Rows]]] = {
    "projekt": _project,
    "geraet": _device,
    "rack": _rack,
    "softwarekarte": _software,
}


def live_block(
    data: LiveOut,
    label: str,
    stand: str,
    table: Callable[[list[list[dict[str, Any]]]], dict[str, Any]],
) -> dict[str, Any]:
    """Block `live`: Überschrift, Stand und Tabelle; ohne Daten nur der Hinweis des Bausteins."""
    details = {
        "projekt": data.project,
        "geraet": data.device,
        "rack": data.rack,
        "softwarekarte": data.software,
    }
    head: list[str] = []
    rows: Rows = []
    if data.kind in details:
        if details[data.kind] is not None:
            head, rows = _SPECIAL[data.kind](data)
    elif data.rows and data.kind == "zustaendigkeiten":
        head, rows = _contacts(data)
    elif data.rows:
        head = _HEADS[data.kind]
        keys = ("number", "title", "status", "who")[: len(head)]
        rows = [[str(row.get(key) or "") for key in keys] for row in data.rows]
    note = data.note
    if data.rows and data.total > len(data.rows):
        note = f"{len(data.rows)} von {data.total} Einträgen"
    elif not rows and not note:
        note = "Keine Einträge"

    def cell(text: str, is_head: bool) -> dict[str, Any]:
        blocks = [{"t": "p", "runs": [{"x": text}] if text else []}]
        return {"head": is_head, "colspan": 1, "rowspan": 1, "blocks": blocks}

    return {
        "t": "live",
        "title": f"{label}: {data.title}" if data.title else label,
        "stand": stand,
        "note": note,
        "table": table([[cell(x, i == 0) for x in row] for i, row in enumerate([head, *rows])])
        if rows
        else None,
    }
