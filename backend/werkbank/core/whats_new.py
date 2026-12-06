"""„Was ist neu“: Fenster mit den Highlights eines großen Release nach der Anmeldung.

Welche Version Highlights hat, steht in der Oberfläche (release-notes.ts). Der Server merkt sich
je Person nur, welche Version sie gesehen hat und wie oft sie „Später“ gewählt hat: Dann kommt das
Fenster bei der nächsten Anmeldung wieder, nach dem dritten „Später“ nicht mehr. Die Verwaltung
schaltet die Release Notes je Person aus (Berechtigungen); dann gibt es kein Fenster.
"""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, Field

from werkbank.core.deps import CurrentUserDep, DbDep
from werkbank.core.models import User
from werkbank.core.sessions import now_utc

router = APIRouter(prefix="/api/whats-new")

LATER_MAX = 3
VERSION = r"^\d{1,4}\.\d{1,4}\.\d{1,4}$"
Version = Annotated[str, Query(pattern=VERSION, max_length=20)]


class StateOut(BaseModel):
    enabled: bool
    show: bool


class VersionIn(BaseModel):
    version: str = Field(pattern=VERSION, max_length=20)


def _user(db: DbDep, user: CurrentUserDep) -> User:
    row = db.get(User, user.user_id)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Nicht gefunden")
    return row


def should_show(row: User, version: str) -> bool:
    if not row.release_notes or row.whats_new_seen in (version, "*"):
        return False
    if row.whats_new_later_at is None:
        return True
    # Nach „Später“ erst bei der nächsten Anmeldung wieder
    return row.last_login_at is not None and row.last_login_at > row.whats_new_later_at


@router.get("")
def state(version: Version, user: CurrentUserDep, db: DbDep) -> StateOut:
    row = _user(db, user)
    return StateOut(enabled=row.release_notes, show=should_show(row, version))


@router.post("/seen")
def seen(body: VersionIn, user: CurrentUserDep, db: DbDep) -> StateOut:
    row = _user(db, user)
    row.whats_new_seen = body.version
    row.whats_new_later = 0
    row.whats_new_later_at = None
    db.commit()
    return StateOut(enabled=row.release_notes, show=False)


@router.post("/later")
def later(body: VersionIn, user: CurrentUserDep, db: DbDep) -> StateOut:
    row = _user(db, user)
    row.whats_new_later += 1
    row.whats_new_later_at = now_utc()
    if row.whats_new_later >= LATER_MAX:
        # Dreimal „Später“: Das Fenster kommt für diese Version nicht wieder
        row.whats_new_seen = body.version
        row.whats_new_later = 0
        row.whats_new_later_at = None
    db.commit()
    return StateOut(enabled=row.release_notes, show=False)
