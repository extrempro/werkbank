"""Abgleich der Stellen einer Organisation mit der Personalliste: Plan rechnen und ausführen.

Die Liste gibt den Stand vor. Je Zeile wird die passende Stelle gesucht (dieselbe Person aus
Entra, derselbe Name als Text oder eine freie Stelle mit gleicher Kostenstelle und Bezeichnung).
Eindeutiges wird übernommen; was eine Entscheidung braucht, wird ein Vorgang:

- „person“: Person nicht eindeutig in Entra (mehrdeutig, ähnlich, nicht gefunden, deaktiviert).
  Die Stelle bekommt den Namen vorläufig als Text.
- „bezeichnung“: Beschäftigungsgruppe leer. Eine neue Stelle heißt vorläufig wie die Kostenstelle.
- „nicht_in_liste“: Person auf einer Stelle der Organisation steht nicht in der Liste.

Stellen werden nie gelöscht, Pakete bestehender Stellen nie geändert. Freie Stellen, die nicht in
der Liste vorkommen, bleiben, wie sie sind.
"""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.licensing.importer import (
    MATCH_UNIQUE,
    Candidate,
    ImportRow,
    PeopleIndex,
    normalize,
)
from werkbank.modules.licensing.models import (
    LicCase,
    LicOrg,
    LicPackage,
    LicPosition,
    LicPositionEvent,
)

KIND_PERSON = "person"
KIND_TITLE = "bezeichnung"
KIND_MISSING = "nicht_in_liste"
KINDS = (KIND_PERSON, KIND_TITLE, KIND_MISSING)

# Ergebnis je Zeile
ACTION_CREATE = "anlegen"
ACTION_UPDATE = "aktualisieren"
ACTION_SAME = "unveraendert"
ACTION_SKIP = "weglassen"

NO_TITLE = "Ohne Bezeichnung"


@dataclass
class PlanRow:
    """Was mit einer Zeile der Liste passiert."""

    row: ImportRow
    org_id: int
    match: str
    person: Candidate | None
    candidates: list[Candidate]
    action: str
    position: LicPosition | None = None
    title: str = ""
    # Bezeichnung vorläufig aus der Kostenstelle (Beschäftigungsgruppe leer)
    title_open: bool = False
    changes: list[str] = field(default_factory=list)
    # Vorgänge, die für die Zeile entstehen (Arten)
    cases: list[str] = field(default_factory=list)
    note: str = ""


@dataclass
class Missing:
    """Stelle mit Person, die nicht in der Liste steht."""

    position: LicPosition
    org_id: int


@dataclass
class Plan:
    rows: list[PlanRow]
    missing: list[Missing]
    # Freie Stellen der Organisationen, die die Liste nicht berührt
    untouched_free: int


def _label(position: LicPosition) -> str:
    return position.person_name or position.person_text


def make_plan(
    db: Session,
    index: PeopleIndex,
    sheets: list[tuple[int, list[ImportRow]]],
) -> Plan:
    """Rechnet den Plan für alle Blätter (je Blatt eine vorhandene Organisation)."""
    org_ids = {org_id for org_id, _ in sheets}
    positions = list(
        db.scalars(
            select(LicPosition).where(LicPosition.org_id.in_(org_ids)).order_by(LicPosition.id)
        )
    )
    all_oids = {
        item.person_oid.lower(): item
        for item in db.scalars(select(LicPosition).where(LicPosition.person_oid.is_not(None)))
        if item.person_oid
    }
    orgs = {org.id: org.name for org in db.scalars(select(LicOrg))}
    by_oid: dict[tuple[int, str], list[LicPosition]] = defaultdict(list)
    by_text: dict[tuple[int, str], list[LicPosition]] = defaultdict(list)
    free: dict[tuple[int, str, str], list[LicPosition]] = defaultdict(list)
    for item in positions:
        if item.person_oid:
            by_oid[(item.org_id, item.person_oid.lower())].append(item)
        elif item.person_text.strip():
            by_text[(item.org_id, normalize(item.person_text))].append(item)
        else:
            free[(item.org_id, normalize(item.cost_center), normalize(item.title))].append(item)
    claimed: set[int] = set()
    seen_people: set[str] = set()
    result: list[PlanRow] = []

    def take(candidates: list[LicPosition]) -> LicPosition | None:
        for item in candidates:
            if item.id not in claimed:
                claimed.add(item.id)
                return item
        return None

    for org_id, rows in sheets:
        for row in rows:
            found = index.match(row.given_name, row.surname, row.name_prefix)
            person = found.person if found.category == MATCH_UNIQUE else None
            plan = PlanRow(
                row=row,
                org_id=org_id,
                match=found.category,
                person=person,
                candidates=found.candidates
                or ([found.person] if found.person and not person else []),
                action=ACTION_CREATE,
            )
            # Bezeichnung: Beschäftigungsgruppe, sonst vorläufig die Kostenstelle
            plan.title = row.staff_group or row.cost_center or NO_TITLE
            plan.title_open = not row.staff_group
            key = person.oid.lower() if person else ""
            text_key = normalize(row.name)
            if key and key in seen_people:
                plan.action = ACTION_SKIP
                plan.note = "Person steht mehrmals in der Liste; nur die erste Zeile zählt."
                result.append(plan)
                continue
            if key:
                seen_people.add(key)
                elsewhere = all_oids.get(key)
                if elsewhere is not None and elsewhere.org_id != org_id:
                    plan.action = ACTION_SKIP
                    plan.note = (
                        "Person steht schon auf einer Stelle in "
                        f"„{orgs.get(elsewhere.org_id, 'einer anderen Organisation')}“."
                    )
                    result.append(plan)
                    continue
            existing = None
            if key:
                existing = take(by_oid.get((org_id, key), []))
            if existing is None and not key:
                # Nicht eindeutig, aber eine der vorgeschlagenen Personen wurde schon von Hand
                # mit einer Stelle der Organisation verknüpft (z. B. aus einem Vorgang)
                for other in plan.candidates:
                    existing = take(by_oid.get((org_id, other.oid.lower()), []))
                    if existing is not None:
                        break
            if existing is None and text_key:
                # Name als Text, z. B. aus einem früheren Abgleich ohne Konto in Entra
                existing = take(by_text.get((org_id, text_key), []))
            if existing is None:
                existing = take(
                    free.get((org_id, normalize(row.cost_center), normalize(plan.title)), [])
                )
            plan.position = existing
            if existing is not None:
                plan.changes = _changes(existing, row, person)
                plan.action = ACTION_UPDATE if plan.changes else ACTION_SAME
                # Bei bestehenden Stellen bleibt die Bezeichnung, wenn die Liste keine hat
                plan.title_open = False
                if not row.staff_group:
                    plan.title = existing.title
                linked = bool(existing.person_oid) or person is not None
                if row.name and not linked:
                    plan.cases.append(KIND_PERSON)
            else:
                if plan.title_open:
                    plan.cases.append(KIND_TITLE)
                if row.name and person is None:
                    plan.cases.append(KIND_PERSON)
            result.append(plan)
    missing = [
        Missing(item, item.org_id)
        for item in positions
        if item.id not in claimed and (item.person_oid or item.person_text.strip())
    ]
    untouched_free = sum(
        1
        for item in positions
        if item.id not in claimed and not item.person_oid and not item.person_text.strip()
    )
    return Plan(rows=result, missing=missing, untouched_free=untouched_free)


def _changes(existing: LicPosition, row: ImportRow, person: Candidate | None) -> list[str]:
    changes: list[str] = []
    if row.cost_center and row.cost_center != existing.cost_center:
        changes.append(f"Kostenstelle: {existing.cost_center or '-'} → {row.cost_center}")
    if row.staff_group and row.staff_group != existing.staff_group:
        changes.append(f"Beschäftigungsgruppe: {existing.staff_group or '-'} → {row.staff_group}")
    if row.staff_group and row.staff_group != existing.title:
        changes.append(f"Bezeichnung: {existing.title or '-'} → {row.staff_group}")
    if person is not None and (existing.person_oid or "").lower() != person.oid.lower():
        changes.append(f"Person aus Entra verknüpft: {person.name}")
    elif (
        person is None
        and row.name
        and not existing.person_oid
        and normalize(existing.person_text) != normalize(row.name)
    ):
        changes.append(f"Person: {existing.person_text or 'frei'} → {row.name}")
    return changes


# --- Ausführen --------------------------------------------------------------------------------


@dataclass
class Applied:
    created: int = 0
    updated: int = 0
    unchanged: int = 0
    skipped: int = 0
    cases_new: int = 0
    cases_closed: int = 0


def _event(db: Session, position_id: int, user_name: str, text: str) -> None:
    db.add(LicPositionEvent(position_id=position_id, user_name=user_name, text=text, imported=True))


def candidate_json(item: Candidate) -> dict[str, object]:
    return {
        "oid": item.oid,
        "name": item.name,
        "upn": item.upn,
        "enabled": item.enabled,
        "reason": item.reason,
    }


# Entscheidungen, die auch beim nächsten Abgleich gelten (kein neuer Vorgang)
KEEP_RESOLUTIONS = ("So gelassen", "Ohne Konto in Entra gelassen")


def open_case(db: Session, position_id: int, kind: str, detail: dict[str, object]) -> bool:
    """Legt einen offenen Vorgang an oder aktualisiert den vorhandenen. True: neu angelegt.

    Wurde für die Stelle und dieselbe Person schon „so lassen“ bzw. „ohne Konto lassen“
    entschieden, entsteht kein neuer Vorgang.
    """
    kept = db.scalar(
        select(LicCase.id).where(
            LicCase.position_id == position_id,
            LicCase.kind == kind,
            LicCase.status == "erledigt",
            LicCase.resolution.in_(KEEP_RESOLUTIONS),
            # Gilt nur für dieselbe Person
            LicCase.detail["name"].astext == str(detail.get("name", "")),
        )
    )
    if kept is not None:
        return False
    current = db.scalar(
        select(LicCase).where(
            LicCase.position_id == position_id, LicCase.kind == kind, LicCase.status == "offen"
        )
    )
    if current is not None:
        current.detail = detail
        return False
    db.add(LicCase(position_id=position_id, kind=kind, detail=detail))
    return True


def close_case(case: LicCase, user_name: str, resolution: str) -> None:
    case.status = "erledigt"
    case.closed_at = datetime.now(UTC)
    case.closed_by = user_name
    case.resolution = resolution[:300]


def _close_open(db: Session, position_id: int, kind: str, user_name: str, text: str) -> int:
    closed = 0
    for case in db.scalars(
        select(LicCase).where(
            LicCase.position_id == position_id, LicCase.kind == kind, LicCase.status == "offen"
        )
    ):
        close_case(case, user_name, text)
        closed += 1
    return closed


def execute(
    db: Session, plan: Plan, default_packages: dict[int, int | None], user_name: str
) -> Applied:
    """Führt den Plan aus. `default_packages`: Paket je Organisation für neue Stellen."""
    done = Applied()
    packages = {pack.id: pack for pack in db.scalars(select(LicPackage))}
    stamp = datetime.now(UTC).strftime("%d.%m.%Y")
    for item in plan.rows:
        row = item.row
        if item.action == ACTION_SKIP:
            done.skipped += 1
            continue
        position = item.position
        if position is None:
            position = LicPosition(
                org_id=item.org_id,
                title=item.title[:160],
                staff_group=row.staff_group[:120],
                cost_center=row.cost_center[:120],
            )
            if item.person is not None:
                position.person_oid = item.person.oid.lower()
                position.person_name = item.person.name
                position.person_upn = item.person.upn
            else:
                position.person_text = row.name[:200]
            package_id = default_packages.get(item.org_id)
            if package_id is not None and package_id in packages:
                position.packages = [packages[package_id]]
            db.add(position)
            db.flush()
            _event(db, position.id, user_name, "Aus der Personalliste angelegt")
            done.created += 1
        elif item.action == ACTION_UPDATE:
            if row.cost_center:
                position.cost_center = row.cost_center[:120]
            if row.staff_group:
                position.staff_group = row.staff_group[:120]
                position.title = row.staff_group[:160]
            if item.person is not None:
                position.person_oid = item.person.oid.lower()
                position.person_name = item.person.name
                position.person_upn = item.person.upn
                position.person_text = ""
            elif row.name and not position.person_oid:
                position.person_text = row.name[:200]
            _event(
                db,
                position.id,
                user_name,
                ("Aus der Personalliste aktualisiert: " + "; ".join(item.changes))[:300],
            )
            done.updated += 1
        else:
            done.unchanged += 1
        # Vorgänge der Zeile
        if KIND_PERSON in item.cases:
            detail: dict[str, object] = {
                "name": row.name,
                "match": item.match,
                "candidates": [candidate_json(other) for other in item.candidates],
                "cost_center": row.cost_center,
            }
            done.cases_new += open_case(db, position.id, KIND_PERSON, detail)
        elif position.person_oid:
            done.cases_closed += _close_open(
                db, position.id, KIND_PERSON, user_name, f"Person verknüpft (Abgleich {stamp})"
            )
        if KIND_TITLE in item.cases:
            detail = {
                "name": row.name,
                "cost_center": row.cost_center,
                "provisional_title": position.title,
            }
            done.cases_new += open_case(db, position.id, KIND_TITLE, detail)
        # Steht wieder in der Liste: „nicht in der Liste“ ist erledigt
        done.cases_closed += _close_open(
            db, position.id, KIND_MISSING, user_name, f"Wieder in der Personalliste ({stamp})"
        )
    for missing in plan.missing:
        detail = {
            "name": _label(missing.position),
            "cost_center": missing.position.cost_center,
        }
        done.cases_new += open_case(db, missing.position.id, KIND_MISSING, detail)
    return done
