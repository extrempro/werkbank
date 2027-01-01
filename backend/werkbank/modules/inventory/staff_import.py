"""Abgleich des gemeinsamen Stellenplans mit der Personalliste.

Ein Abgleich für IT-Bestand und Lizenzverwaltung (Rollen Bestand.Editor oder
Lizenzen.Verwaltung). Spalten: Bezeichnung der Kostenstelle, Vorname, Vorsatzwort, Nachname,
Beschäftigungsgruppe. Personen mit aktivem Konto in Entra besetzen ihre Stelle; Personen ohne
(passendes oder aktives) Konto stehen als Name auf der Stelle, Zeilen ohne Namen sind freie
Stellen. Ablauf ohne gespeicherte Datei: 1. lesen, 2. Kostenstellen den Abteilungen zuordnen
(umbenennen, entspricht, neu anlegen), 3. Vorschau mit Entscheidungen (Person wählen, Wechsel),
4. übernehmen.

Entschieden:
- Kostenstelle ohne passende Abteilung: neu anlegen; sitzen die Personen heute (fast) alle in einer
  Abteilung, schlägt die Werkbank vor, diese umzubenennen.
- Bezeichnung einer neuen Stelle: Beschäftigungsgruppe, sonst die Kostenstelle. Bestehende
  Bezeichnungen werden nie überschrieben, nur als Hinweis gezeigt.
- Sitzt eine Person auf einer Stelle einer anderen Abteilung, ist das ein Wechsel ohne Vorauswahl:
  Stelle anpassen, auf eine freie Stelle umsetzen, neue Stelle anlegen oder so lassen. Verlässt
  die Person dabei ihre Stelle (auch bei „Person entfernen“), ist je Gerät dort zu wählen:
  zurückgeben, bleibt an der Stelle oder geht mit. Ohne Wahl wird nichts übernommen.
- Stellen, die nicht in der Liste stehen (mit Konto, Name als Text oder frei), zeigt die Vorschau
  vollständig. Vorgabe „lassen“; wählbar sind „Person entfernen“ (Stelle wird frei), „löschen“
  (nur ohne Hardware, Arbeitsplatz, Ausgabe und Pakete) und „nicht in der Liste erwartet“
  (z. B. Funktionskonten, Externe; erscheinen danach nicht mehr). Ohne Entscheidung bleibt alles.
- Übernehmen setzt `listed_at` aller Stellen der Liste auf denselben Zeitpunkt; so zeigen beide
  Bereiche „nicht in der letzten Personalliste“.
- Ohne Konto: Gibt es schon eine Stelle mit demselben Namen (als Text), bleibt sie; sonst wird
  eine freie Stelle mit passender Abteilung und Bezeichnung genutzt oder eine neue angelegt.
  Ohne Namen genauso, nur ohne Namen auf der Stelle.
"""

from collections import Counter, defaultdict
from collections.abc import Collection
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.uploads import receive_file
from werkbank.modules.inventory.api import _audit, single_line
from werkbank.modules.inventory.departments import alias_key, lock_departments, new_department
from werkbank.modules.inventory.duplicates import (
    create_reviews,
    duplicate_numbers,
    person_key,
    position_key,
    similar_keys,
)
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryDepartmentAlias,
    InventoryPosition,
    InventoryPositionReview,
)
from werkbank.modules.inventory.person_change import (
    ALONG,
    BACK,
    STAYS,
    DeviceChoices,
    LeavingDevice,
    PositionDevices,
    change_person,
    devices_of,
    lock_changes,
)
from werkbank.modules.inventory.personnel_list import usage
from werkbank.modules.inventory.staff import _hardware_counts, add_staff_event, next_number
from werkbank.modules.inventory.successions import running
from werkbank.modules.licensing.entra import DirectoryError, LicenseDirectory, get_directory
from werkbank.modules.licensing.importer import (
    MATCH_AMBIGUOUS,
    MATCH_DISABLED,
    MATCH_EMPTY,
    MATCH_SIMILAR,
    MATCH_UNIQUE,
    Candidate,
    ImportRow,
    PeopleIndex,
    map_rows,
    normalize,
)
from werkbank.modules.licensing.name_links import load_links, remember
from werkbank.modules.licensing.personnel_file import (
    FILE_MAX_BYTES,
    check_file_type,
    parse_personnel_file,
)

router = APIRouter(prefix="/api/inventory/staff-import")

DirectoryDep = Annotated[LicenseDirectory, Depends(get_directory)]
# Beide Bereiche pflegen den gemeinsamen Stellenplan
Editor = Annotated[CurrentUser, Depends(require_roles(Role.INVENTORY_EDITOR, Role.LICENSE_MANAGER))]
Role_ = Literal["cost_center", "given_name", "name_prefix", "surname", "staff_group", "ignore"]

# Ab diesem Anteil der Personen einer Kostenstelle in derselben Abteilung: Umbenennen vorschlagen
RENAME_SHARE = 0.6
# Und mindestens so viele Personen (eine allein kann auch gewechselt haben)
RENAME_MIN = 2
DEPARTMENT_MAX = 80
TITLE_MAX = 120
FALLBACK_TITLE = "Stelle"

# Kostenstellen
CC_MATCH: Literal["passt"] = "passt"
CC_ALIAS: Literal["gemerkt"] = "gemerkt"
CC_NEW: Literal["neu"] = "neu"
DEPT_RENAME: Literal["umbenennen"] = "umbenennen"
DEPT_MAP: Literal["entspricht"] = "entspricht"
DEPT_CREATE: Literal["anlegen"] = "anlegen"

# Ergebnis je Zeile
ACT_CREATE = "anlegen"
ACT_FILL = "besetzen"
ACT_SAME = "unveraendert"
ACT_MOVE = "wechsel"
ACT_CHOOSE = "auswahl"
ACT_SKIP = "weglassen"

# Entscheidungen bei einem Wechsel
MOVE_ADAPT = "anpassen"
MOVE_TO_FREE = "umsetzen"
MOVE_NEW = "neu"
MOVE_KEEP = "lassen"


# --- 1. Lesen ---------------------------------------------------------------------------------


class ColumnOut(BaseModel):
    header: str
    role: str


class SheetOut(BaseModel):
    name: str
    columns: list[ColumnOut]
    rows: list[list[str]]


class ReadOut(BaseModel):
    sheets: list[SheetOut]


@router.post("/read")
async def read_file(request: Request, user: Editor, db: DbDep) -> ReadOut:
    """Liest alle sichtbaren Blätter. Der Inhalt der Anfrage ist die Datei; sie wird nicht
    gespeichert."""

    def save(_: None, data: bytes) -> ReadOut:
        tables = parse_personnel_file(data)
        result = [
            SheetOut(
                name=table.name,
                columns=[
                    ColumnOut(header=header, role=role)
                    for header, role in zip(table.headers, roles, strict=True)
                ],
                rows=table.rows,
            )
            for table, roles in tables
        ]
        _audit(db, request, user, "personalliste_gelesen", "import", 0, {"blaetter": len(result)})
        db.commit()
        return ReadOut(sheets=result)

    return await receive_file(
        request,
        db,
        user,
        load=lambda: check_file_type(request),
        save=save,
        max_bytes=FILE_MAX_BYTES,
    )


# --- Eingaben für Kostenstellen, Vorschau und Übernehmen ----------------------------------------


class SheetIn(BaseModel):
    name: str = Field(max_length=120)
    roles: list[Role_] = Field(max_length=100)
    headers: list[str] = Field(max_length=100)
    rows: list[list[str]] = Field(max_length=3000)

    @field_validator("rows")
    @classmethod
    def short_cells(cls, rows: list[list[str]]) -> list[list[str]]:
        for row in rows:
            if len(row) > 100 or any(len(cell) > 200 for cell in row):
                raise ValueError("Zeile zu lang")
        return [[single_line(cell) for cell in row] for row in rows]


class DepartmentChoice(BaseModel):
    cost_center: str = Field(min_length=1, max_length=200)
    action: Literal["umbenennen", "entspricht", "anlegen"]
    department_id: int | None = Field(default=None, ge=1)


class PersonChoice(BaseModel):
    row_id: str = Field(max_length=140)
    # Objekt-ID der gewählten Person; None: Zeile weglassen
    oid: str | None = Field(default=None, max_length=36)


class MoveChoice(BaseModel):
    row_id: str = Field(max_length=140)
    action: Literal["anpassen", "umsetzen", "neu", "lassen"]
    # anpassen: welche Stelle der Person; umsetzen: welche freie Stelle
    position_id: int | None = Field(default=None, ge=1)


# Stellen, die nicht in der Liste stehen
EXTRA_KEEP = "lassen"
EXTRA_FREE = "frei"
EXTRA_DELETE = "loeschen"
EXTRA_OUTSIDE = "erwartet"


class ExtraChoice(BaseModel):
    position_id: int = Field(ge=1)
    action: Literal["lassen", "frei", "loeschen", "erwartet"]


class PlanIn(BaseModel):
    sheets: list[SheetIn] = Field(min_length=1, max_length=20)
    departments: list[DepartmentChoice] = Field(default_factory=list, max_length=500)
    people: list[PersonChoice] = Field(default_factory=list, max_length=3000)
    moves: list[MoveChoice] = Field(default_factory=list, max_length=3000)
    # Entscheidungen zu Stellen, die nicht in der Liste stehen (ohne Eintrag: lassen)
    extras: list[ExtraChoice] = Field(default_factory=list, max_length=5000)
    # Was mit den Geräten passiert, wenn eine Person ihre Stelle verlässt (`person_change`)
    devices: DeviceChoices = []


def _rows(body: PlanIn) -> list[ImportRow]:
    rows: list[ImportRow] = []
    for sheet in body.sheets:
        rows.extend(map_rows(sheet.name, list(sheet.roles), sheet.rows))
    return rows


def _row_id(row: ImportRow) -> str:
    return f"{row.sheet}:{row.line}"


def _index(db: Session, directory: LicenseDirectory) -> tuple[PeopleIndex, str]:
    try:
        return PeopleIndex(directory.users(), load_links(db)), ""
    except DirectoryError as exc:
        return PeopleIndex([]), f"Personen aus Entra ließen sich nicht lesen: {exc}"


# --- 2. Kostenstellen -------------------------------------------------------------------------


class SuggestionOut(BaseModel):
    action: Literal["umbenennen", "entspricht"]
    department_id: int
    department_name: str
    # So viele der gefundenen Personen sitzen heute in dieser Abteilung; beide 0: Vorschlag nur,
    # weil die Abteilung wie die gekürzte Kostenstelle heißt
    count: int
    total: int


class CostCenterOut(BaseModel):
    cost_center: str
    rows: int
    # passt (gleicher Name), gemerkt (Zuordnung von früher), neu (keine Abteilung)
    status: Literal["passt", "gemerkt", "neu"]
    department_id: int | None
    department_name: str
    suggestion: SuggestionOut | None


class DepartmentOut(BaseModel):
    id: int
    name: str
    positions: int


class CostCentersOut(BaseModel):
    cost_centers: list[CostCenterOut]
    departments: list[DepartmentOut]
    people_error: str


def _departments(db: Session) -> dict[int, InventoryDepartment]:
    return {row.id: row for row in db.scalars(select(InventoryDepartment))}


def _cost_centers(rows: list[ImportRow]) -> dict[str, tuple[str, int]]:
    """Normalisierte Kostenstelle → (Schreibweise der ersten Zeile, Zahl der Zeilen)."""
    found: dict[str, tuple[str, int]] = {}
    for row in rows:
        key = normalize(row.cost_center)
        if not key:
            continue
        name, count = found.get(key, (row.cost_center, 0))
        found[key] = (name, count + 1)
    return found


def _known(db: Session) -> tuple[dict[str, int], dict[str, int]]:
    """Abteilungen nach normalisiertem Namen und gemerkte Kostenstellen → Abteilung."""
    by_name = {normalize(row.name): row.id for row in db.scalars(select(InventoryDepartment))}
    aliases = {row.key: row.department_id for row in db.scalars(select(InventoryDepartmentAlias))}
    return by_name, aliases


def _shortened(
    centers: dict[str, tuple[str, int]], by_name: dict[str, int], aliases: dict[str, int]
) -> dict[str, int]:
    """Lange Kostenstelle → Abteilung, die genau wie ihr gekürzter Name heißt.

    So hießen früher angelegte, ohne dass es gemerkt wurde. Gleich beginnen kann auch eine andere,
    darum nur ein Vorschlag, und nur, wenn sonst keine Kostenstelle in Frage kommt.
    """
    found: dict[int, list[str]] = defaultdict(list)
    for key, (name, _) in centers.items():
        if len(name) > DEPARTMENT_MAX:
            dept_id = by_name.get(normalize(name[:DEPARTMENT_MAX]))
            if dept_id is not None:
                found[dept_id].append(key)
    taken = set(aliases.values()) | {by_name[key] for key in centers if key in by_name}
    return {
        keys[0]: dept_id
        for dept_id, keys in found.items()
        if len(keys) == 1 and dept_id not in taken
    }


class _Names:
    """Vergibt Namen für Abteilungen: höchstens 80 Zeichen, gleiche werden gezählt."""

    def __init__(self, taken: set[str]) -> None:
        self.taken = taken
        # Letzte Zahl je Anfang, sonst zählte jede Kostenstelle wieder von vorn
        self.last: dict[str, int] = {}

    def give(self, name: str, own: str | None = None) -> str:
        """`own`: bisheriger Name derselben Abteilung, den sie behalten darf."""
        short = name
        if len(name) > DEPARTMENT_MAX:
            start = name[:DEPARTMENT_MAX].rstrip()
            short, number = start, self.last.get(start, 1)
            while normalize(short) in self.taken and normalize(short) != own:
                number += 1
                suffix = f" ({number})"
                short = name[: DEPARTMENT_MAX - len(suffix)].rstrip() + suffix
            self.last[start] = number
        self.taken.add(normalize(short))
        return short


@router.post("/cost-centers")
def cost_centers(body: PlanIn, user: Editor, db: DbDep, directory: DirectoryDep) -> CostCentersOut:
    """Kostenstellen der Liste mit passender Abteilung oder Vorschlag."""
    rows = _rows(body)
    index, people_error = _index(db, directory)
    departments = _departments(db)
    centers = _cost_centers(rows)
    by_name, aliases = _known(db)
    shortened = _shortened(centers, by_name, aliases)
    positions = list(db.scalars(select(InventoryPosition)))
    by_oid: dict[str, list[InventoryPosition]] = defaultdict(list)
    for position in positions:
        if position.person_oid:
            by_oid[position.person_oid.lower()].append(position)
    # Wo sitzen die eindeutig gefundenen Personen je Kostenstelle heute?
    where: dict[str, Counter[int]] = defaultdict(Counter)
    found: Counter[str] = Counter()
    for row in rows:
        key = normalize(row.cost_center)
        if not key:
            continue
        match = index.match(row.given_name, row.surname, row.name_prefix)
        if match.category != MATCH_UNIQUE or match.person is None:
            continue
        found[key] += 1
        for position in by_oid.get(match.person.oid.lower(), [])[:1]:
            if position.department_id is not None:
                where[key][position.department_id] += 1
    result: list[CostCenterOut] = []
    for key, (name, count) in sorted(centers.items(), key=lambda item: item[1][0]):
        if key in by_name:
            dept = departments[by_name[key]]
            result.append(
                CostCenterOut(
                    cost_center=name,
                    rows=count,
                    status=CC_MATCH,
                    department_id=dept.id,
                    department_name=dept.name,
                    suggestion=None,
                )
            )
            continue
        if alias_key(key) in aliases:
            dept = departments[aliases[alias_key(key)]]
            result.append(
                CostCenterOut(
                    cost_center=name,
                    rows=count,
                    status=CC_ALIAS,
                    department_id=dept.id,
                    department_name=dept.name,
                    suggestion=None,
                )
            )
            continue
        suggestion = None
        if where[key]:
            dept_id, hits = where[key].most_common(1)[0]
            total = found[key]
            seat = departments.get(dept_id)
            if seat is not None and hits >= RENAME_MIN and hits / total >= RENAME_SHARE:
                # Steht der alte Name selbst noch in der Liste, wäre Umbenennen falsch; ist er
                # nur die gekürzte Kostenstelle, gibt es nichts umzubenennen
                action: Literal["umbenennen", "entspricht"] = (
                    DEPT_MAP
                    if normalize(seat.name) in centers or shortened.get(key) == seat.id
                    else DEPT_RENAME
                )
                suggestion = SuggestionOut(
                    action=action,
                    department_id=seat.id,
                    department_name=seat.name,
                    count=hits,
                    total=total,
                )
        if suggestion is None and key in shortened:
            seat = departments[shortened[key]]
            suggestion = SuggestionOut(
                action=DEPT_MAP,
                department_id=seat.id,
                department_name=seat.name,
                count=0,
                total=0,
            )
        result.append(
            CostCenterOut(
                cost_center=name,
                rows=count,
                status=CC_NEW,
                department_id=None,
                department_name="",
                suggestion=suggestion,
            )
        )
    counts = Counter(p.department_id for p in positions if p.department_id is not None)
    return CostCentersOut(
        cost_centers=result,
        departments=[
            DepartmentOut(id=dept.id, name=dept.name, positions=counts.get(dept.id, 0))
            for dept in sorted(departments.values(), key=lambda item: item.name.lower())
        ],
        people_error=people_error,
    )


# --- 3. Plan ----------------------------------------------------------------------------------


@dataclass
class Target:
    """Abteilung, die eine Kostenstelle nach den Entscheidungen bekommt."""

    key: str
    list_name: str
    action: str  # passt, gemerkt, umbenennen, entspricht, anlegen
    department_id: int | None
    name: str


@dataclass
class PlanRow:
    row: ImportRow
    match: str
    person: Candidate | None = None
    candidates: list[Candidate] = field(default_factory=list)
    chosen: bool = False
    action: str = ACT_SKIP
    note: str = ""
    hints: list[str] = field(default_factory=list)
    title: str = ""
    target: Target | None = None
    # Stellen der Person heute, freie Stellen zum Umsetzen, Stelle, die besetzt/angepasst wird
    current: list[InventoryPosition] = field(default_factory=list)
    free: list[InventoryPosition] = field(default_factory=list)
    position: InventoryPosition | None = None
    move: MoveChoice | None = None
    # Übernimmt die Stelle erst noch, dort steht die bisherige Person
    successor: bool = False
    # Ohne Konto in Entra: Name als Text auf der Stelle (leer bei einer freien Stelle)
    no_account: bool = False
    text: str = ""


@dataclass
class Plan:
    rows: list[PlanRow]
    targets: dict[str, Target]
    # Stellen, die nicht in der Liste stehen (ohne „nicht in der Liste erwartet“)
    extra: list[InventoryPosition]
    # Stellen, die absichtlich nicht in der Liste stehen
    expected: int = 0
    # Stellen, die die Liste abdeckt
    covered: set[int] = field(default_factory=set)


def _targets(db: Session, body: PlanIn, rows: list[ImportRow]) -> dict[str, Target]:
    departments = _departments(db)
    centers = _cost_centers(rows)
    by_name, aliases = _known(db)
    choices = {normalize(item.cost_center): item for item in body.departments}
    renamed: set[int] = set()
    targets: dict[str, Target] = {}
    # Vergebene Namen: auch die der Liste, sonst nähme ein gekürzter einen davon weg
    used = Counter(normalize(dept.name) for dept in departments.values())
    names = _Names(set(used) | set(centers))
    for key, (name, _) in centers.items():
        choice = choices.get(key)
        if choice is None and key in by_name:
            dept = departments[by_name[key]]
            targets[key] = Target(key, name, CC_MATCH, dept.id, dept.name)
            continue
        if choice is None and alias_key(key) in aliases:
            dept = departments[aliases[alias_key(key)]]
            targets[key] = Target(key, name, CC_ALIAS, dept.id, dept.name)
            continue
        if choice is None or choice.action == DEPT_CREATE:
            if key in by_name:
                # Abteilung gibt es schon: nichts anzulegen
                dept = departments[by_name[key]]
                targets[key] = Target(key, name, CC_MATCH, dept.id, dept.name)
            else:
                new_name = names.give(name)
                targets[key] = Target(key, name, DEPT_CREATE, None, new_name)
            continue
        chosen = departments.get(choice.department_id or 0)
        if chosen is None:
            raise HTTPException(
                status_code=422, detail=f"Für „{name}“ fehlt eine vorhandene Abteilung."
            )
        if choice.action == DEPT_RENAME:
            if chosen.id in renamed:
                raise HTTPException(
                    status_code=422,
                    detail=f"„{chosen.name}“ kann nur einmal umbenannt werden.",
                )
            other = by_name.get(key)
            if other is not None and other != chosen.id:
                raise HTTPException(
                    status_code=422,
                    detail=f"Eine Abteilung „{name}“ gibt es schon. Wähle „Entspricht“.",
                )
            renamed.add(chosen.id)
            # Den eigenen Namen darf sie behalten, wenn er nur ihr gehört
            own = normalize(chosen.name)
            new_name = names.give(name, own if used[own] == 1 and own not in centers else None)
            targets[key] = Target(key, name, DEPT_RENAME, chosen.id, new_name)
        else:
            targets[key] = Target(key, name, DEPT_MAP, chosen.id, chosen.name)
    # Umbenannte Abteilungen heißen danach anders: Namen der übrigen Ziele nachziehen
    for target in targets.values():
        if target.action in (CC_MATCH, CC_ALIAS, DEPT_MAP) and target.department_id in renamed:
            target.name = next(
                item.name
                for item in targets.values()
                if item.action == DEPT_RENAME and item.department_id == target.department_id
            )
    return targets


def _same_department(position: InventoryPosition, target: Target | None) -> bool:
    if target is None:
        # Ohne Kostenstelle in der Liste gibt es nichts zu vergleichen
        return True
    return target.department_id is not None and position.department_id == target.department_id


def make_plan(db: Session, body: PlanIn, index: PeopleIndex) -> Plan:
    rows = _rows(body)
    targets = _targets(db, body, rows)
    positions = list(db.scalars(select(InventoryPosition).order_by(InventoryPosition.number)))
    by_oid: dict[str, list[InventoryPosition]] = defaultdict(list)
    by_text: dict[str, list[InventoryPosition]] = defaultdict(list)
    by_account_name: dict[str, list[InventoryPosition]] = defaultdict(list)
    free: list[InventoryPosition] = []

    def text_key(name: str) -> str:
        return person_key(name) or normalize(name)

    for position in positions:
        if position.person_oid:
            by_oid[position.person_oid.lower()].append(position)
            # Für Zeilen ohne passendes Konto: dieselbe Person steht schon mit Konto auf der Stelle
            if position_key(position):
                by_account_name[position_key(position)].append(position)
        elif position.person_text.strip():
            # Ohne Reihenfolge: „Muster, Max“ = „Max Muster“
            by_text[position_key(position) or normalize(position.person_text)].append(position)
        else:
            free.append(position)
    # Nachfolge in der Übergabezeit: Ihre Stelle gibt es schon, dort steht nur noch jemand anderes
    spots = {position.id: position for position in positions}
    coming = [(entry, spots[entry.position_id]) for entry in running(db) if entry.position_id]
    coming_oids = {entry.person_oid: spot for entry, spot in coming if entry.person_oid}
    coming_names = {text_key(f"{entry.first_name} {entry.last_name}"): s for entry, s in coming}

    def succeeds(plan: PlanRow, spot: InventoryPosition) -> None:
        plan.action, plan.position, plan.successor = ACT_SAME, spot, True
        plan.hints.append(f"Übernimmt die Stelle {spot.number}, die Übergabe läuft noch.")

    people = {item.row_id: item for item in body.people}
    moves = {item.row_id: item for item in body.moves}
    seen: set[str] = set()
    claimed: set[int] = set()
    result: list[PlanRow] = []

    def free_match(plan: PlanRow) -> InventoryPosition | None:
        target_id = plan.target.department_id if plan.target else None
        for item in free:
            if (
                item.id not in claimed
                and target_id is not None
                and item.department_id == target_id
                and normalize(item.name) == normalize(plan.title)
            ):
                claimed.add(item.id)
                return item
        return None

    def without_account(plan: PlanRow, note: str) -> None:
        """Zeile ohne (aktives) Konto: Stelle mit dem Namen als Text, sonst frei."""
        plan.person = None
        plan.no_account = True
        plan.text = plan.row.name.strip()[:200] if plan.match != MATCH_EMPTY else ""
        plan.note = note
        if plan.text and text_key(plan.text) in coming_names:
            succeeds(plan, coming_names[text_key(plan.text)])
            return
        if plan.text:
            # Steht die Person mit Konto auf einer Stelle (Name in Entra anders geschrieben oder
            # das Konto nicht eindeutig): diese Stelle, keine neue
            account = [
                p
                for p in by_account_name.get(person_key(plan.text), [])
                if p.id not in claimed and p.person_oid
            ]
            if not account:
                # Ähnlicher Name (weiterer Vorname, Doppelname): nur bei genau einem Treffer
                account = [
                    p
                    for key, found in by_account_name.items()
                    if similar_keys(key, person_key(plan.text))
                    for p in found
                    if p.id not in claimed and p.person_oid
                ]
            if len(account) == 1:
                claimed.add(account[0].id)
                plan.action, plan.position = ACT_SAME, account[0]
                plan.hints.append(
                    f"Steht mit Konto auf der Stelle ({account[0].person_name}); "
                    "es entsteht keine zweite Stelle."
                )
                return
            same = next(
                (p for p in by_text.get(text_key(plan.text), []) if p.id not in claimed), None
            )
            if same is not None:
                claimed.add(same.id)
                plan.action, plan.position = ACT_SAME, same
                if not _same_department(same, plan.target) and plan.target:
                    plan.hints.append(
                        f"Abteilung in der Liste: „{plan.target.name}“ (Stelle bleibt, wo sie ist)."
                    )
                return
        spot = free_match(plan)
        if spot is not None:
            # Ohne Namen ist eine passende freie Stelle schon „die“ Stelle der Zeile
            plan.action = ACT_FILL if plan.text else ACT_SAME
            plan.position = spot
        else:
            plan.action = ACT_CREATE

    def disabled(plan: PlanRow, person: Candidate | None) -> None:
        """Deaktiviertes Konto: Steht die Person schon auf einer Stelle, bleibt die Stelle."""
        oid = person.oid.lower() if person else ""
        current = [p for p in by_oid.get(oid, []) if p.id not in claimed] if oid else []
        if current:
            seen.add(oid)
            claimed.add(current[0].id)
            plan.person = None
            plan.action, plan.position = ACT_SAME, current[0]
            plan.note = "Konto in Entra deaktiviert; die Stelle bleibt, wie sie ist."
            disabled_oids.add(oid)
            return
        without_account(plan, "Konto in Entra deaktiviert: Name ohne Konto.")

    disabled_oids: set[str] = set()
    for row in rows:
        row_id = _row_id(row)
        found = index.match(row.given_name, row.surname, row.name_prefix)
        plan = PlanRow(row=row, match=found.category, candidates=found.candidates)
        plan.target = targets.get(normalize(row.cost_center))
        plan.title = (row.staff_group or row.cost_center or FALLBACK_TITLE)[:TITLE_MAX]
        result.append(plan)
        if found.category == MATCH_EMPTY:
            without_account(plan, "Ohne Namen (freie Stelle).")
            continue
        if found.category == MATCH_DISABLED:
            disabled(plan, found.person)
            continue
        if found.category in (MATCH_SIMILAR, MATCH_AMBIGUOUS):
            choice = people.get(row_id)
            if choice is None:
                plan.action = ACT_CHOOSE
                continue
            picked = next(
                (
                    item
                    for item in found.candidates
                    if choice.oid and item.oid == choice.oid.lower()
                ),
                None,
            )
            if picked is None:
                without_account(plan, "Keine der vorgeschlagenen Personen: Name ohne Konto.")
                continue
            plan.person, plan.chosen = picked, True
        elif found.category == MATCH_UNIQUE and found.person is not None:
            plan.person = found.person
        else:
            without_account(plan, "Kein Konto in Entra gefunden: Name ohne Konto.")
            continue
        person = plan.person
        if not person.enabled:
            disabled(plan, person)
            continue
        oid = person.oid.lower()
        if oid in seen:
            plan.person = None
            plan.note = "Person steht mehrmals in der Liste; nur die erste Zeile zählt."
            continue
        seen.add(oid)
        plan.current = by_oid.get(oid, [])
        if not plan.current and oid in coming_oids:
            succeeds(plan, coming_oids[oid])
            continue
        same = next((p for p in plan.current if _same_department(p, plan.target)), None)
        if same is not None:
            plan.action = ACT_SAME
            plan.position = same
            if normalize(same.name) != normalize(plan.title):
                plan.hints.append(
                    f"Bezeichnung in der Liste: „{plan.title}“ (bleibt „{same.name}“)."
                )
            continue
        # Freie Stellen mit passender Abteilung und Bezeichnung
        target_id = plan.target.department_id if plan.target else None
        plan.free = [
            p
            for p in free
            if p.id not in claimed
            and target_id is not None
            and p.department_id == target_id
            and normalize(p.name) == normalize(plan.title)
        ]
        if not plan.current:
            if text_key(row.name) in coming_names:
                # Das Konto ist im Eintritt noch nicht bestätigt
                succeeds(plan, coming_names[text_key(row.name)])
                continue
            # Steht die Person heute nur als Name auf einer Stelle, ist das ihre Stelle
            named = next(
                (p for p in by_text.get(text_key(row.name), []) if p.id not in claimed), None
            )
            if named is not None:
                plan.action = ACT_FILL
                plan.position = named
                claimed.add(named.id)
                plan.hints.append("Steht bisher als Name ohne Konto auf der Stelle.")
            elif plan.free:
                plan.action = ACT_FILL
                plan.position = plan.free[0]
                claimed.add(plan.free[0].id)
            else:
                plan.action = ACT_CREATE
            continue
        # Wechsel: bewusst entscheiden, keine Vorauswahl
        plan.action = ACT_MOVE
        move = moves.get(row_id)
        if move is None:
            continue
        if move.action == MOVE_ADAPT:
            pick = next((p for p in plan.current if p.id == move.position_id), None)
            if pick is None and len(plan.current) == 1:
                pick = plan.current[0]
            if pick is None:
                continue
            plan.position = pick
        elif move.action == MOVE_TO_FREE:
            pick = next((p for p in plan.free if p.id == move.position_id), None)
            if pick is None:
                continue
            plan.position = pick
            claimed.add(pick.id)
        plan.move = move
    listed = {plan.person.oid.lower() for plan in result if plan.person} | disabled_oids
    # Noch nicht entschiedene Vorschläge zählen nicht als „fehlt in der Liste“
    listed |= {
        other.oid.lower()
        for plan in result
        if plan.action == ACT_CHOOSE
        for other in plan.candidates
    }
    # Was die Liste abdeckt: Stellen der Zeilen, bisherige Stellen bei einem Wechsel, Stellen von
    # Personen in der Liste (auch deaktiviert oder noch zu entscheiden)
    covered = set(claimed)
    for plan in result:
        # Die Nachfolge deckt nur sich selbst ab: Fehlt die bisherige Person, soll das auffallen
        if plan.position is not None and not plan.successor:
            covered.add(plan.position.id)
        covered |= {p.id for p in plan.current}
    covered |= {p.id for p in positions if p.person_oid and p.person_oid.lower() in listed}
    rest = [p for p in positions if p.id not in covered]
    extra = [p for p in rest if not p.outside_list]
    return Plan(
        rows=result,
        targets=targets,
        extra=extra,
        expected=len(rest) - len(extra),
        covered=covered,
    )


# --- Vorschau ---------------------------------------------------------------------------------


class CandidateOut(BaseModel):
    oid: str
    name: str
    upn: str
    enabled: bool
    reason: str


class PositionRef(BaseModel):
    id: int
    number: str
    name: str
    department: str
    person_name: str
    hardware: int
    person_oid: str = ""
    # Geräte, über die beim Umsetzen oder Entfernen der Person zu entscheiden ist
    devices: list[LeavingDevice] = []


class PreviewRowOut(BaseModel):
    id: str
    sheet: str
    line: int
    name: str
    cost_center: str
    staff_group: str
    title: str
    department: str
    department_new: bool
    match: str
    person: CandidateOut | None
    candidates: list[CandidateOut]
    chosen: bool
    # anlegen, besetzen, unveraendert, wechsel, auswahl, weglassen
    action: str
    # Ohne Konto in Entra: Name als Text (leer: freie Stelle)
    no_account: bool
    text: str
    note: str
    hints: list[str]
    position: PositionRef | None
    current: list[PositionRef]
    free: list[PositionRef]
    # Entscheidung beim Wechsel (None: noch offen)
    move: str | None
    move_position_id: int | None


class DepartmentChangeOut(BaseModel):
    cost_center: str
    action: str
    department_id: int | None
    name: str
    old_name: str


class ExtraOut(PositionRef):
    # konto (Person aus Entra), name (Name ohne Konto) oder frei
    kind: str
    workplaces: int
    packages: int
    # Warum „löschen“ nicht geht (leer: geht)
    blocker: str
    # Vermutlich dieselbe Person wie auf diesen Stellen (Nummern): besser zusammenführen
    duplicate_of: list[str] = []


class PreviewOut(BaseModel):
    rows: list[PreviewRowOut]
    departments: list[DepartmentChangeOut]
    # Stellen, die nicht in der Liste stehen
    extra: list[ExtraOut]
    # Stellen, die absichtlich nicht in der Liste stehen (nur die Zahl)
    expected: int
    # Offene Vorgänge „Zusammenführung prüfen“ (Dubletten zuerst klären)
    reviews_open: int
    counts: dict[str, int]
    people_error: str


def _candidate(item: Candidate) -> CandidateOut:
    return CandidateOut(
        oid=item.oid, name=item.name, upn=item.upn, enabled=item.enabled, reason=item.reason
    )


def _ref(
    position: InventoryPosition,
    names: dict[int, str],
    hardware: dict[int, int],
    devices: dict[int, PositionDevices] | None = None,
) -> PositionRef:
    leaving = (devices or {}).get(position.id)
    return PositionRef(
        id=position.id,
        number=position.number,
        name=position.name,
        department=names.get(position.department_id or 0, ""),
        person_name=position.person_name,
        hardware=hardware.get(position.id, 0),
        person_oid=position.person_oid or "",
        devices=leaving.devices if leaving else [],
    )


@router.post("/preview")
def preview(body: PlanIn, user: Editor, db: DbDep, directory: DirectoryDep) -> PreviewOut:
    """Was der Abgleich mit diesen Entscheidungen bewirken würde, ohne etwas zu ändern."""
    index, people_error = _index(db, directory)
    plan = make_plan(db, body, index)
    names = {dept.id: dept.name for dept in _departments(db).values()}
    hardware = _hardware_counts(db, "position_id")
    # Geräte nur dort, wo die Person die Stelle verlassen kann
    movable = [p for item in plan.rows if item.action == ACT_MOVE for p in item.current]
    devices = {entry.id: entry for entry in devices_of(db, [*movable, *plan.extra])}
    counts: Counter[str] = Counter()
    rows: list[PreviewRowOut] = []
    for item in plan.rows:
        counts[item.action] += 1
        if item.action == ACT_MOVE and item.move is None:
            counts["wechsel_offen"] += 1
        target = item.target
        rows.append(
            PreviewRowOut(
                id=_row_id(item.row),
                sheet=item.row.sheet,
                line=item.row.line,
                name=item.row.name,
                cost_center=item.row.cost_center,
                staff_group=item.row.staff_group,
                title=item.title,
                department=target.name if target else "",
                department_new=bool(target and target.action == DEPT_CREATE),
                match=item.match,
                person=_candidate(item.person) if item.person else None,
                candidates=[_candidate(other) for other in item.candidates],
                chosen=item.chosen,
                action=item.action,
                no_account=item.no_account,
                text=item.text,
                note=item.note,
                hints=item.hints,
                position=_ref(item.position, names, hardware) if item.position else None,
                current=[_ref(p, names, hardware, devices) for p in item.current],
                free=[_ref(p, names, hardware) for p in item.free],
                move=item.move.action if item.move else None,
                move_position_id=item.position.id if item.move and item.position else None,
            )
        )
    changes = [
        DepartmentChangeOut(
            cost_center=target.list_name,
            action=target.action,
            department_id=target.department_id,
            name=target.name,
            old_name=names.get(target.department_id or 0, ""),
        )
        for target in sorted(plan.targets.values(), key=lambda item: item.list_name.lower())
    ]
    used = usage(db, {p.id for p in plan.extra})
    twins = duplicate_numbers(db) if plan.extra else {}
    extra = [
        ExtraOut(
            **_ref(p, names, hardware, devices).model_dump(),
            kind="konto" if p.person_oid else "name" if p.person_text.strip() else "frei",
            workplaces=used[p.id].workplaces,
            packages=used[p.id].packages,
            blocker=used[p.id].blocker,
            duplicate_of=twins.get(p.id, []),
        )
        for p in plan.extra
    ]
    if extra:
        counts["nicht_in_liste"] = len(extra)
    return PreviewOut(
        rows=rows,
        departments=changes,
        extra=extra,
        expected=plan.expected,
        reviews_open=_open_reviews(db),
        counts=dict(counts),
        people_error=people_error,
    )


def _open_reviews(db: Session) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(InventoryPositionReview)
            .where(InventoryPositionReview.status == "offen")
        )
        or 0
    )


# --- 4. Übernehmen ----------------------------------------------------------------------------


class ApplyOut(BaseModel):
    created: int
    filled: int
    adapted: int
    moved: int
    unchanged: int
    skipped: int
    departments_created: int
    departments_renamed: int
    # Geräte an verlassenen Stellen: in eine Rückgabe, geblieben, mitgegangen
    devices_back: int = 0
    devices_kept: int = 0
    devices_moved: int = 0
    # Stellen, die nicht in der Liste stehen: Person entfernt, gelöscht, als erwartet markiert
    freed: int = 0
    deleted: int = 0
    marked: int = 0
    # Neue Vorgänge „Doppelte Stelle“
    duplicates: int = 0


def _new_position(
    db: Session,
    user: CurrentUser,
    item: PlanRow,
    department_id: int | None,
    person: Candidate | None,
) -> InventoryPosition:
    row = InventoryPosition(
        number=next_number(db, "stelle", InventoryPosition),
        name=item.title,
        department_id=department_id,
        staff_group=item.row.staff_group[:120],
        person_oid=person.oid.lower() if person else None,
        person_name=person.name[:200] if person else "",
        person_upn=person.upn[:200] if person else "",
        person_text="" if person else item.text,
    )
    db.add(row)
    db.flush()
    add_staff_event(db, user, "Aus der Personalliste angelegt", position_id=row.id)
    if person:
        add_staff_event(db, user, f"Besetzt durch {person.name}", position_id=row.id)
    elif item.text:
        add_staff_event(db, user, f"Name ohne Konto: {item.text}", position_id=row.id)
    return row


def _occupy(db: Session, user: CurrentUser, row: InventoryPosition, item: PlanRow) -> None:
    person = item.person
    if not row.staff_group:
        row.staff_group = item.row.staff_group[:120]
    if person is None:
        row.person_text = item.text
        add_staff_event(
            db, user, f"Aus der Personalliste: Name ohne Konto {item.text}", position_id=row.id
        )
        return
    row.person_oid = person.oid.lower()
    row.person_name = person.name[:200]
    row.person_upn = person.upn[:200]
    row.person_text = ""
    add_staff_event(
        db, user, f"Aus der Personalliste besetzt durch {person.name}", position_id=row.id
    )


def _leave(
    db: Session,
    user: CurrentUser,
    row: InventoryPosition,
    body: PlanIn,
    done: ApplyOut,
    target: InventoryPosition | None = None,
    leaving: Collection[int] = (),
) -> None:
    """Entscheidungen zu den Geräten der Person, bevor sie die Stelle verlässt."""
    counts = change_person(db, user, row, None, "", body.devices, target=target, leaving=leaving)
    done.devices_back += counts.get(BACK, 0)
    done.devices_kept += counts.get(STAYS, 0)
    done.devices_moved += counts.get(ALONG, 0)


def _vacate(db: Session, user: CurrentUser, row: InventoryPosition, to_number: str) -> None:
    add_staff_event(
        db, user, f"Person umgesetzt nach {to_number} (Personalliste)", position_id=row.id
    )
    row.person_oid = None
    row.person_name = ""
    row.person_upn = ""


@router.post("/apply")
def apply(
    request: Request, body: PlanIn, user: Editor, db: DbDep, directory: DirectoryDep
) -> ApplyOut:
    """Rechnet den Plan mit den Entscheidungen noch einmal und führt ihn aus."""
    index, people_error = _index(db, directory)
    if people_error:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=people_error)
    # Vor dem Plan: Danach ändert kein anderer Personenwechsel mehr, was hier entschieden ist
    lock_changes(db)
    plan = make_plan(db, body, index)
    if any(item.action == ACT_MOVE and item.move is None for item in plan.rows):
        raise HTTPException(
            status_code=422, detail="Entscheide zuerst bei jedem Wechsel, was passieren soll."
        )
    # Erst die Vorgänge der zu löschenden Stellen sperren und aufräumen, dann Stellen ändern:
    # dieselbe Reihenfolge wie beim Entscheiden (erst Vorgänge, dann Stellen), sonst Verklemmen
    from werkbank.modules.inventory.position_reviews import forget_positions

    extra_choices = {item.position_id: item.action for item in body.extras}
    forget_positions(
        db,
        sorted(p.id for p in plan.extra if extra_choices.get(p.id) == EXTRA_DELETE),
        user.display_name,
    )
    done = ApplyOut(
        created=0,
        filled=0,
        adapted=0,
        moved=0,
        unchanged=0,
        skipped=0,
        departments_created=0,
        departments_renamed=0,
    )
    lock_departments(db)
    departments = _departments(db)
    # Kostenstellen: umbenennen, merken, anlegen
    for target in plan.targets.values():
        if target.action == DEPT_RENAME and target.department_id is not None:
            dept = departments[target.department_id]
            if dept.name != target.name:
                _audit(
                    db,
                    request,
                    user,
                    "abteilung_umbenannt",
                    "abteilung",
                    dept.id,
                    {"quelle": "personalliste"},
                )
                dept.name = target.name
                done.departments_renamed += 1
            _forget_alias(db, target.key)
        elif target.action == DEPT_MAP:
            _remember_alias(db, user, target)
        elif target.action == DEPT_CREATE:
            dept = new_department(db, target.name)
            target.department_id = dept.id
            done.departments_created += 1
            _forget_alias(db, target.key)
        # Gekürzt: Ohne Merken fände der nächste Abgleich die Abteilung nicht wieder
        if target.action in (DEPT_CREATE, DEPT_RENAME) and normalize(target.name) != target.key:
            _remember_alias(db, user, target)
    db.flush()
    listed = set(plan.covered)
    for item in plan.rows:
        person = item.person
        target_id = item.target.department_id if item.target else None
        if person is not None and item.chosen:
            remember(db, item.row.name, person.oid, person.name, person.upn, user.display_name)
        if item.action in (ACT_SKIP, ACT_CHOOSE) or (person is None and not item.no_account):
            done.skipped += 1
            continue
        if item.action == ACT_SAME:
            if item.position is not None and not item.position.staff_group:
                item.position.staff_group = item.row.staff_group[:120]
            done.unchanged += 1
        elif item.action == ACT_CREATE:
            listed.add(_new_position(db, user, item, target_id, person).id)
            done.created += 1
        elif item.action == ACT_FILL and item.position is not None:
            _occupy(db, user, item.position, item)
            done.filled += 1
        elif item.action == ACT_MOVE and item.move is not None:
            move = item.move.action
            if move == MOVE_KEEP:
                done.unchanged += 1
            elif move == MOVE_ADAPT and item.position is not None:
                old = departments.get(item.position.department_id or 0)
                item.position.department_id = target_id
                new_name = item.target.name if item.target else ""
                add_staff_event(
                    db,
                    user,
                    "Aus der Personalliste: Abteilung "
                    f"{old.name if old else 'keine'} → {new_name or 'keine'}",
                    position_id=item.position.id,
                )
                done.adapted += 1
            elif move in (MOVE_TO_FREE, MOVE_NEW):
                if move == MOVE_TO_FREE and item.position is not None:
                    new_row = item.position
                    _occupy(db, user, new_row, item)
                else:
                    new_row = _new_position(db, user, item, target_id, person)
                listed.add(new_row.id)
                for old_row in item.current:
                    _leave(db, user, old_row, body, done, new_row)
                    _vacate(db, user, old_row, new_row.number)
                    # Jetzt frei: steht so nicht in der Liste
                    listed.discard(old_row.id)
                done.moved += 1
    _extras(db, request, user, plan, body, done)
    now = datetime.now(UTC)
    for position in db.scalars(select(InventoryPosition).where(InventoryPosition.id.in_(listed))):
        position.listed_at = now
    # Danach doppelte Stellen suchen: neue Funde stehen unter „Zusammenführung prüfen“
    done.duplicates = create_reviews(db)
    _audit(
        db,
        request,
        user,
        "personalliste_uebernommen",
        "import",
        0,
        {
            "angelegt": done.created,
            "besetzt": done.filled,
            "angepasst": done.adapted,
            "umgesetzt": done.moved,
            "unveraendert": done.unchanged,
            "weggelassen": done.skipped,
            "abteilungen_neu": done.departments_created,
            "abteilungen_umbenannt": done.departments_renamed,
            "person_entfernt": done.freed,
            "geloescht": done.deleted,
            "erwartet": done.marked,
            "geraete_rueckgabe": done.devices_back,
            "geraete_bleiben": done.devices_kept,
            "geraete_mitgegangen": done.devices_moved,
        },
    )
    db.commit()
    return done


def _extras(
    db: Session, request: Request, user: CurrentUser, plan: Plan, body: PlanIn, done: ApplyOut
) -> None:
    """Entscheidungen zu Stellen, die nicht in der Liste stehen. Ohne Entscheidung: lassen."""
    choices = {item.position_id: item.action for item in body.extras}
    chosen = [p for p in plan.extra if choices.get(p.id, EXTRA_KEEP) != EXTRA_KEEP]
    used = usage(db, {p.id for p in chosen if choices[p.id] == EXTRA_DELETE})
    blocked = [p for p in chosen if choices[p.id] == EXTRA_DELETE and used[p.id].blocker]
    if blocked:
        first = blocked[0]
        raise HTTPException(
            status_code=409,
            detail=f"{first.number} lässt sich nicht löschen: {used[first.id].blocker}. "
            "Wähle „Person entfernen“ oder „lassen“.",
        )
    leaving = {p.id for p in chosen if choices[p.id] in (EXTRA_FREE, EXTRA_DELETE)}
    for position in chosen:
        action = choices[position.id]
        if action == EXTRA_FREE:
            if not position.person_oid and not position.person_text.strip():
                continue
            _leave(db, user, position, body, done, leaving=leaving)
            add_staff_event(
                db,
                user,
                "Aus der Personalliste: Person entfernt "
                f"({position.person_name or position.person_text}, nicht in der Liste)",
                position_id=position.id,
            )
            position.person_oid = None
            position.person_name = ""
            position.person_upn = ""
            position.person_text = ""
            done.freed += 1
        elif action == EXTRA_DELETE:
            _audit(
                db,
                request,
                user,
                "stelle_geloescht",
                "stelle",
                position.id,
                {"nummer": position.number, "quelle": "personalliste"},
            )
            # aus den Vorgängen genommen hat sie schon apply() vor allen Änderungen
            db.delete(position)
            done.deleted += 1
        elif action == EXTRA_OUTSIDE:
            position.outside_list = True
            add_staff_event(
                db,
                user,
                "Steht nicht in der Personalliste (erwartet)",
                position_id=position.id,
            )
            done.marked += 1
    db.flush()


def _remember_alias(db: Session, user: CurrentUser, target: Target) -> None:
    if target.department_id is None:
        return
    db.flush()
    key = alias_key(target.key)
    alias = db.scalar(select(InventoryDepartmentAlias).where(InventoryDepartmentAlias.key == key))
    if alias is None:
        alias = InventoryDepartmentAlias(key=key)
        db.add(alias)
    alias.list_name = target.list_name[:200]
    alias.department_id = target.department_id
    alias.created_by = user.display_name[:200]


def _forget_alias(db: Session, key: str) -> None:
    alias = db.scalar(
        select(InventoryDepartmentAlias).where(InventoryDepartmentAlias.key == alias_key(key))
    )
    if alias is not None:
        db.delete(alias)
