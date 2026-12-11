"""Doppelte Stellen im gemeinsamen Stellenplan finden.

Zwei Stellen gelten als vermutlich doppelt, wenn sie dieselbe Person nennen: dasselbe Konto in
Entra oder denselben Namen. Namen werden ohne Reihenfolge, Komma, Vorsatzwörter und Titel
verglichen („Muster, Max“ = „Max Muster“ = „Dr. Max von Muster“), egal ob sie aus Entra (Anzeige-
name) oder als Text auf der Stelle stehen. So fallen auch zwei verschiedene Konten mit gleichem
Namen auf (z. B. ein altes und ein neues Konto); welches bleibt, entscheidet ein Mensch beim
Zusammenführen.

Jede Gruppe wird ein Vorgang „doppelt“ unter „Zusammenführung prüfen“. Eine Gruppe, die ein
Vorgang (offen oder „bewusst so lassen“) schon ganz enthält, entsteht nicht noch einmal.
"""

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import InventoryPosition, InventoryPositionReview
from werkbank.modules.licensing.importer import PARTICLES, normalize

KIND_DUPLICATE = "doppelt"
# Gleiches Konto, Konto und Name ohne Konto, zwei Namen ohne Konto, verschiedene Konten
REASON_ACCOUNT = "konto"
REASON_MIXED = "konto_und_name"
REASON_TEXT = "name"
REASON_ACCOUNTS = "verschiedene_konten"
TITLES = {"dr", "prof", "dipl", "ing", "med", "phil", "rer", "nat", "mag", "ba", "ma", "msc"}


def person_key(name: str) -> str:
    """Name als Schlüssel ohne Reihenfolge: „Muster, Dr. Max“ → „max muster“."""
    words = [
        word
        for word in normalize(name).split()
        if word not in PARTICLES and word not in TITLES and len(word) > 1
    ]
    return " ".join(sorted(words)) if len(words) >= 2 else ""


def position_key(position: InventoryPosition) -> str:
    """Schlüssel der Person auf der Stelle (Anzeigename aus Entra oder Name ohne Konto)."""
    if position.person_oid:
        return person_key(position.person_name)
    return person_key(position.person_text)


@dataclass
class Group:
    positions: list[InventoryPosition]
    reason: str
    person: str


def find_groups(db: Session) -> list[Group]:
    """Gruppen von Stellen, die vermutlich dieselbe Person meinen (mindestens zwei)."""
    positions = list(
        db.scalars(
            select(InventoryPosition)
            .where(
                (InventoryPosition.person_oid.is_not(None)) | (InventoryPosition.person_text != "")
            )
            .order_by(InventoryPosition.number)
        )
    )
    parent = {p.id: p.id for p in positions}

    def root(item: int) -> int:
        while parent[item] != item:
            parent[item] = parent[parent[item]]
            item = parent[item]
        return item

    def join(one: int, other: int) -> None:
        parent[root(one)] = root(other)

    seen: dict[str, int] = {}
    for position in positions:
        keys = [f"oid:{position.person_oid.lower()}"] if position.person_oid else []
        name = position_key(position)
        if name:
            keys.append(f"name:{name}")
        for key in keys:
            if key in seen:
                join(position.id, seen[key])
            else:
                seen[key] = position.id
    members: dict[int, list[InventoryPosition]] = {}
    for position in positions:
        members.setdefault(root(position.id), []).append(position)
    groups: list[Group] = []
    for items in members.values():
        if len(items) < 2:
            continue
        oids = {p.person_oid.lower() for p in items if p.person_oid}
        texts = [p for p in items if not p.person_oid]
        if len(oids) > 1:
            reason = REASON_ACCOUNTS
        elif oids and texts:
            reason = REASON_MIXED
        elif oids:
            reason = REASON_ACCOUNT
        else:
            reason = REASON_TEXT
        named = next((p for p in items if p.person_oid), items[0])
        groups.append(Group(items, reason, named.person_name or named.person_text))
    return groups


def create_reviews(db: Session) -> int:
    """Legt für neue Gruppen Vorgänge an und liefert ihre Zahl (ohne commit)."""
    known = [
        set(row.position_ids or [])
        for row in db.scalars(
            select(InventoryPositionReview).where(
                InventoryPositionReview.status.in_(("offen", "gelassen"))
            )
        )
    ]
    created = 0
    for group in find_groups(db):
        ids = {p.id for p in group.positions}
        if any(ids <= other for other in known):
            continue
        db.add(
            InventoryPositionReview(
                kind=KIND_DUPLICATE,
                position_ids=sorted(ids),
                department_id=group.positions[0].department_id,
                detail={"person": group.person[:200], "grund": group.reason},
            )
        )
        known.append(ids)
        created += 1
    db.flush()
    return created


def duplicate_numbers(db: Session) -> dict[int, list[str]]:
    """Je Stelle die Nummern der Stellen, mit denen sie vermutlich doppelt ist."""
    result: dict[int, list[str]] = {}
    for group in find_groups(db):
        for position in group.positions:
            result[position.id] = [p.number for p in group.positions if p.id != position.id]
    return result
