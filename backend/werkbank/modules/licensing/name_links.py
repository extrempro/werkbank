"""Gemerkte Zuordnungen von Namen aus der Personalliste zu Personen in Entra.

Wählt jemand in einem Vorgang „Person in Entra nicht eindeutig“ eine Person, merkt sich die
Werkbank den Namen aus der Liste (normalisiert, `importer.name_key`). Beim nächsten Abgleich ist
er dann eindeutig. Die Zuordnungen gelten für Lizenzverwaltung und IT-Bestand und lassen sich in
beiden Abgleichen ansehen und löschen (Lizenz-Verwalter, Bestand-Bearbeiter).
"""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.licensing.api import _audit
from werkbank.modules.licensing.importer import name_key
from werkbank.modules.licensing.models import LicNameLink

router = APIRouter(prefix="/api/licensing/name-links")

# Lizenzverwaltung und IT-Bestand nutzen dieselben Zuordnungen
Manager = Annotated[
    CurrentUser, Depends(require_roles(Role.LICENSE_MANAGER, Role.INVENTORY_EDITOR))
]


def load_links(db: Session) -> dict[str, str]:
    """Schlüssel des Namens → Objekt-ID (für `PeopleIndex`)."""
    return {item.key: item.person_oid for item in db.scalars(select(LicNameLink))}


def remember(db: Session, list_name: str, oid: str, name: str, upn: str, user_name: str) -> bool:
    """Merkt (oder ändert) die Zuordnung eines Namens; ohne Namen passiert nichts."""
    key = name_key(list_name)
    if not key:
        return False
    item = db.scalar(select(LicNameLink).where(LicNameLink.key == key))
    if item is None:
        item = LicNameLink(key=key)
        db.add(item)
    item.list_name = list_name[:200]
    item.person_oid = oid.lower()
    item.person_name = name[:200]
    item.person_upn = upn[:200]
    item.created_by = user_name[:200]
    return True


class NameLinkOut(BaseModel):
    id: int
    list_name: str
    person_oid: str
    person_name: str
    person_upn: str
    created_at: datetime
    created_by: str


@router.get("")
def list_links(user: Manager, db: DbDep) -> list[NameLinkOut]:
    items = db.scalars(select(LicNameLink).order_by(LicNameLink.list_name, LicNameLink.id))
    return [
        NameLinkOut(
            id=item.id,
            list_name=item.list_name,
            person_oid=item.person_oid,
            person_name=item.person_name,
            person_upn=item.person_upn,
            created_at=item.created_at,
            created_by=item.created_by,
        )
        for item in items
    ]


@router.delete("/{link_id}")
def delete_link(
    request: Request, link_id: Annotated[int, Path(ge=1, le=MAX_DB_ID)], user: Manager, db: DbDep
) -> dict[str, bool]:
    item = db.get(LicNameLink, link_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Diese Zuordnung gibt es nicht.")
    db.delete(item)
    _audit(db, request, user, "zuordnung_geloescht", "zuordnung", link_id)
    db.commit()
    return {"deleted": True}
