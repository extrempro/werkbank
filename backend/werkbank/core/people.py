"""Personen der Werkbank für die Anzeige (design.md „Personen anzeigen“).

Listen geben neben dem Namen die Objekt-ID aus Entra mit (`…_oid`); die Oberfläche zeigt damit
den Avatar und verlinkt das Profil `/personen/<objekt-id>`.
"""

import uuid
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.models import User


def user_oids(db: Session, ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID, str]:
    """Objekt-ID (klein geschrieben) je Werkbank-Konto."""
    wanted = {value for value in ids if value is not None}
    if not wanted:
        return {}
    rows = db.execute(select(User.id, User.entra_oid).where(User.id.in_(wanted))).all()
    return {row[0]: row[1].lower() for row in rows if row[1]}


def oid_of(oids: dict[uuid.UUID, str], user_id: uuid.UUID | None) -> str | None:
    return oids.get(user_id) if user_id is not None else None
