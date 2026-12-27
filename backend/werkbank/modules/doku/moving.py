"""Seiten verschieben: Platz im Seitenbaum und was sich dabei an den Rechten ändert (spec.md 8f)."""

import hashlib
import json
import uuid
from typing import Literal

from fastapi import HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.modules.doku.access import (
    LEVEL,
    DokuAccess,
    RightsResolver,
    can_edit,
    forbidden,
    not_found,
    space_pages,
    tree_order,
    visible_page,
)
from werkbank.modules.doku.models import (
    ROLE_EDIT,
    ROLE_MANAGE,
    ROLE_NONE,
    ROLE_READ,
    DokuPage,
    DokuPageRight,
    DokuSpaceMember,
)
from werkbank.modules.doku.service import subtree

# Rechte am neuen Platz: übernehmen, bisherige als eigene Rechte behalten, oder die beim
# Verschieben behaltenen wieder ablegen (nur zum Rückgängigmachen, ohne Folgen für Personen)
RightsChoice = Literal["neu", "behalten", "zuruecknehmen"]


class Place(BaseModel):
    """Platz im Seitenbaum, wie ihn eine Person sieht: Seite darüber und Seite danach."""

    parent_id: uuid.UUID | None = None
    # Vor diese Seite einsortieren; None: ans Ende
    before_id: uuid.UUID | None = None


class MoveIn(Place):
    # Platz, an dem die Person die Seite gesehen hat; stimmt er nicht mehr, wird nichts verschoben
    seen: Place | None = None
    # Pflicht, wenn sich Rechte von Personen ändern
    rights: RightsChoice | None = None
    # Prüfsumme der Änderungen, denen die Person zugestimmt hat (aus der Vorschau). Weicht sie ab,
    # wird nichts verschoben, damit niemand unbemerkt Rechte bekommt oder verliert
    check: str | None = Field(default=None, max_length=64)


class RightChange(BaseModel):
    oid: str
    name: str
    before: str
    after: str


class MovePreview(BaseModel):
    changes: list[RightChange] = Field(default_factory=list)
    # Unterseiten, für die dasselbe gilt (ohne die mit eigenen Rechten)
    subpages: int = 0
    # Gehört bei „neu“ in die Anfrage
    check: str | None = None


def conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


def checksum(changes: list[RightChange]) -> str:
    entries = sorted([change.oid, change.before, change.after] for change in changes)
    return hashlib.sha256(json.dumps(entries).encode()).hexdigest()


def lock_pages(db: Session, space_id: int) -> None:
    """Seiten in fester Reihenfolge sperren, nach `lock_space`.

    Das automatische Ablegen von Versionen ändert mehrere Seiten ohne Sperre des Arbeitsbereichs;
    ohne feste Reihenfolge könnten sich beide gegenseitig aufhalten.
    """
    db.execute(
        select(DokuPage.id)
        .where(DokuPage.space_id == space_id, DokuPage.deleted_at.is_(None))
        .order_by(DokuPage.id)
        .with_for_update(key_share=True)
    )


class SeenTree:
    """Der Seitenbaum eines Arbeitsbereichs, wie ihn die Person sieht (wie `GET /tree`)."""

    def __init__(self, db: Session, access: DokuAccess, space_id: int) -> None:
        pages = space_pages(db, space_id)
        self.resolver = RightsResolver(db, access, pages)
        shown = [p for p in pages if LEVEL[self.resolver.role(p)] >= LEVEL[ROLE_READ]]
        self.pages = sorted(shown, key=tree_order)
        self.ids = {p.id for p in shown}

    def parent_id(self, page: DokuPage) -> uuid.UUID | None:
        return page.parent_id if page.parent_id in self.ids else None

    def children(self, parent_id: uuid.UUID | None) -> list[DokuPage]:
        return [p for p in self.pages if self.parent_id(p) == parent_id]

    def place(self, page: DokuPage) -> Place:
        parent_id = self.parent_id(page)
        siblings = [p.id for p in self.children(parent_id)]
        after = siblings[siblings.index(page.id) + 1 :]
        return Place(parent_id=parent_id, before_id=after[0] if after else None)

    def way_back(self, access: DokuAccess, page: DokuPage) -> Place | None:
        """Bisheriger Platz, wenn die Person die Seite selbst dorthin zurückschieben darf."""
        if page.parent_id is None:
            allowed = can_edit(access.space_role(page.space_id))
        else:
            parent = self.resolver.by_id.get(page.parent_id)
            allowed = parent is not None and can_edit(self.resolver.role(parent))
        return self.place(page) if allowed else None


def check_target(
    db: Session, access: DokuAccess, page: DokuPage, parent_id: uuid.UUID | None
) -> DokuPage | None:
    """Darf die Seite dorthin? Zurück kommt die Seite darüber, None heißt oben."""
    if parent_id is None:
        if not can_edit(access.space_role(page.space_id)):
            raise forbidden("Oben im Arbeitsbereich darfst du keine Seiten ablegen.")
        return None
    parent, _ = visible_page(db, access, parent_id, write=True)
    if parent.space_id != page.space_id:
        raise not_found()
    if parent.id in {p.id for p in subtree(db, page)}:
        raise conflict("Eine Seite lässt sich nicht unter sich selbst schieben.")
    return parent


def _people(db: Session, space_id: int, source: DokuPage | None) -> dict[str, tuple[str, str]]:
    """Objekt-ID → Name und Recht an Seiten, deren Rechte von `source` kommen (None: Bereich)."""
    people = {
        m.oid: (m.name, ROLE_EDIT if m.role == ROLE_MANAGE else m.role)
        for m in db.scalars(select(DokuSpaceMember).where(DokuSpaceMember.space_id == space_id))
    }
    if source is not None:
        for right in db.scalars(select(DokuPageRight).where(DokuPageRight.page_id == source.id)):
            known = people.get(right.oid)
            people[right.oid] = (right.name or (known[0] if known else ""), right.role)
    return people


def right_changes(
    db: Session, space_id: int, old: DokuPage | None, new: DokuPage | None
) -> list[RightChange]:
    """Personen, deren Recht sich ändert, wenn die Rechte von `new` statt von `old` kommen."""
    if (old.id if old else None) == (new.id if new else None):
        return []
    before, after = _people(db, space_id, old), _people(db, space_id, new)
    changes = []
    for oid in before.keys() | after.keys():
        old_name, old_role = before.get(oid, ("", ROLE_NONE))
        new_name, new_role = after.get(oid, ("", ROLE_NONE))
        if old_role != new_role:
            name = new_name or old_name or "Unbekannte Person"
            changes.append(RightChange(oid=oid, name=name, before=old_role, after=new_role))
    return sorted(changes, key=lambda change: (change.name.lower(), change.oid))


def preview_move(
    db: Session, access: DokuAccess, page: DokuPage, parent_id: uuid.UUID | None
) -> MovePreview:
    """Was sich an den Rechten ändert. Eigene Rechte wandern mit, dann bleibt alles, wie es ist."""
    parent = check_target(db, access, page, parent_id)
    if page.own_rights:
        return MovePreview()
    resolver = RightsResolver(db, access, space_pages(db, page.space_id))
    old = resolver.rights_source(page)
    new = resolver.rights_source(parent) if parent is not None else None
    changes = right_changes(db, page.space_id, old, new)
    if not changes:
        return MovePreview()
    same = [p for p in subtree(db, page) if resolver.rights_source(p) == old]
    return MovePreview(changes=changes, subpages=len(same) - 1, check=checksum(changes))


def apply_rights(
    db: Session,
    access: DokuAccess,
    page: DokuPage,
    parent: DokuPage | None,
    body: MoveIn,
) -> tuple[RightsChoice | None, str | None]:
    """Rechte für den neuen Platz setzen, vor dem Umhängen.

    Zurück kommt, was geändert wurde, und bei „neu“ die Prüfsumme für den Weg zurück. Ohne
    Auswahl geht es nur weiter, wenn sich für niemanden etwas ändert.
    """
    choice = body.rights
    resolver = RightsResolver(db, access, space_pages(db, page.space_id))
    old = resolver.rights_source(page)
    new = resolver.rights_source(parent) if parent is not None else None
    if page.own_rights:
        if choice != "zuruecknehmen":
            return None, None
        if right_changes(db, page.space_id, page, new):
            raise conflict("Die Rechte wurden inzwischen geändert. Die Seite bleibt, wo sie ist.")
        db.execute(delete(DokuPageRight).where(DokuPageRight.page_id == page.id))
        page.own_rights = False
        return "zuruecknehmen", None
    changes = right_changes(db, page.space_id, old, new)
    if not changes:
        return None, None
    if choice == "neu":
        if body.check is not None and body.check != checksum(changes):
            raise conflict(
                "Die Rechte wurden inzwischen geändert. Die Seite bleibt, wo sie ist. Versuch es "
                "noch einmal."
            )
        return "neu", checksum(right_changes(db, page.space_id, new, old))
    if choice != "behalten":
        raise conflict(
            "Am neuen Platz gelten andere Rechte. Lade die Werkbank neu und verschiebe die Seite "
            "noch einmal."
        )
    _copy_rights(db, access, old, page)
    return "behalten", None


def _copy_rights(db: Session, access: DokuAccess, old: DokuPage | None, page: DokuPage) -> None:
    """Bisherige Rechte als eigene Rechte der Seite; ohne Einträge gilt der Arbeitsbereich."""
    # Reste aus einer Zeit mit eigenen Rechten zählen nicht
    db.execute(delete(DokuPageRight).where(DokuPageRight.page_id == page.id))
    page.own_rights = True
    if old is None:
        return
    for right in list(db.scalars(select(DokuPageRight).where(DokuPageRight.page_id == old.id))):
        db.add(
            DokuPageRight(
                page_id=page.id,
                oid=right.oid,
                name=right.name,
                role=right.role,
                changed_by_name=access.name,
                changed_by_oid=access.oid,
            )
        )


def keep_rights_on_restore(db: Session, access: DokuAccess, page: DokuPage) -> DokuPage | None:
    """Vor dem Wiederherstellen: Kommt die Seite nach oben, weil die Seite darüber im Papierkorb
    liegt, behält sie deren Rechte als eigene. Zurück kommt die Seite, von der sie stammen.

    Sonst gälte der Arbeitsbereich, und Personen ohne Zugriff sähen die Seite."""
    parent = db.get(DokuPage, page.parent_id) if page.parent_id else None
    if page.own_rights or parent is None or parent.deleted_at is None:
        return None
    source: DokuPage | None = parent
    seen: set[uuid.UUID] = set()
    while source is not None and not source.own_rights:
        if source.id in seen:
            return None
        seen.add(source.id)
        source = db.get(DokuPage, source.parent_id) if source.parent_id else None
    if source is not None:
        _copy_rights(db, access, source, page)
    return source


def reorder(db: Session, tree: SeenTree, page: DokuPage, place: Place) -> None:
    """Seite einhängen und die Geschwister neu nummerieren.

    Oben im Arbeitsbereich stehen für die Person auch Seiten, deren Seite darüber sie nicht
    sieht. Vor einer solchen kann nichts liegen; dann zählt die nächste, die wirklich oben steht.
    """
    siblings = [
        p
        for p in space_pages(db, page.space_id)
        if p.parent_id == place.parent_id and p.id != page.id
    ]
    siblings.sort(key=tree_order)
    index = len(siblings)
    if place.before_id is not None:
        seen = [p.id for p in tree.children(place.parent_id) if p.id != page.id]
        if place.before_id not in seen:
            raise conflict("Der Seitenbaum hat sich inzwischen geändert. Versuch es noch einmal.")
        after = seen[seen.index(place.before_id) :]
        order = [p.id for p in siblings]
        index = next((order.index(entry) for entry in after if entry in order), index)
    siblings.insert(index, page)
    for position, entry in enumerate(siblings, start=1):
        entry.position = position
    page.parent_id = place.parent_id
    db.flush()
