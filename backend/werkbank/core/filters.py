"""Gespeicherte Filter: je Person und Liste, unter eigenem Namen, bewusst ausgewählt.

Der Server deutet die Werte nicht. Die Liste prüft sie beim Anwenden selbst
(frontend/src/components/SavedFilters.tsx), und was sie zeigt, entscheidet weiter ihre eigene
Rechteprüfung: Ein gespeicherter Filter gibt nichts frei.
"""

import unicodedata
import uuid
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import AfterValidator, BaseModel, BeforeValidator, Field, StringConstraints
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.deps import CurrentUserDep, DbDep
from werkbank.core.models import SavedFilter, User

router = APIRouter(prefix="/api/filter")

# So viele Filter je Person, über alle Listen
FILTERS_MAX = 200


def _printable(text: str) -> str:
    if not text.isprintable():
        raise ValueError("Unzulässige Zeichen")
    return text


ListKey = Annotated[str, StringConstraints(max_length=40, pattern=r"^[a-z]+(-[a-z]+)*$")]
Name = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=60),
    AfterValidator(_printable),
    # Gleich aussehende Namen (ö als ein oder zwei Zeichen) sollen auch als gleich gelten
    BeforeValidator(lambda name: unicodedata.normalize("NFC", name) if type(name) is str else name),
]
FieldKey = Annotated[str, StringConstraints(max_length=20, pattern=r"^[a-z]+$")]
FieldValue = Annotated[str, StringConstraints(max_length=200), AfterValidator(_printable)]
Values = Annotated[dict[FieldKey, FieldValue], Field(min_length=1, max_length=20)]


class FilterOut(BaseModel):
    id: int
    name: str
    werte: dict[str, str]


class FiltersOut(BaseModel):
    filter: list[FilterOut]


class FilterCreate(BaseModel):
    liste: ListKey
    name: Name
    werte: Values


class FilterUpdate(BaseModel):
    """Umbenennen oder neue Werte; was fehlt, bleibt."""

    name: Name | None = None
    werte: Values | None = None


def _own(db: Session, user_id: uuid.UUID) -> list[SavedFilter]:
    """Alle Filter der Person. Sperrt sie: Gleichzeitige Anfragen umgehen sonst Zahl und Namen."""
    db.execute(select(User.id).where(User.id == user_id).with_for_update())
    return list(db.scalars(select(SavedFilter).where(SavedFilter.user_id == user_id)))


def _check_name(own: list[SavedFilter], list_key: str, name: str, but: int | None = None) -> None:
    if any(
        row.list_key == list_key and row.id != but and row.name.casefold() == name.casefold()
        for row in own
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Einen Filter mit diesem Namen hast du hier schon.",
        )


def _find(own: list[SavedFilter], filter_id: int) -> SavedFilter:
    for row in own:
        if row.id == filter_id:
            return row
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND, detail="Diesen Filter gibt es nicht mehr."
    )


def _out(row: SavedFilter) -> FilterOut:
    return FilterOut(id=row.id, name=row.name, werte=row.values)


def _list(db: Session, user_id: uuid.UUID, list_key: str) -> FiltersOut:
    rows = db.scalars(
        select(SavedFilter)
        .where(SavedFilter.user_id == user_id, SavedFilter.list_key == list_key)
        .order_by(SavedFilter.id)
    )
    return FiltersOut(filter=[_out(row) for row in rows])


@router.get("")
def read_filters(liste: Annotated[ListKey, Query()], user: CurrentUserDep, db: DbDep) -> FiltersOut:
    """Eigene Filter einer Liste."""
    return _list(db, user.user_id, liste)


@router.post("", status_code=status.HTTP_201_CREATED)
def create_filter(body: FilterCreate, user: CurrentUserDep, db: DbDep) -> FilterOut:
    own = _own(db, user.user_id)
    _check_name(own, body.liste, body.name)
    if len(own) >= FILTERS_MAX:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Mehr Filter lassen sich nicht speichern. Lösche zuerst einen.",
        )
    row = SavedFilter(user_id=user.user_id, list_key=body.liste, name=body.name, values=body.werte)
    db.add(row)
    db.commit()
    return _out(row)


@router.put("/{filter_id}")
def update_filter(filter_id: int, body: FilterUpdate, user: CurrentUserDep, db: DbDep) -> FilterOut:
    own = _own(db, user.user_id)
    row = _find(own, filter_id)
    if body.name is not None:
        _check_name(own, row.list_key, body.name, but=row.id)
        row.name = body.name
    if body.werte is not None:
        row.values = body.werte
    db.commit()
    return _out(row)


@router.delete("/{filter_id}")
def delete_filter(filter_id: int, user: CurrentUserDep, db: DbDep) -> FiltersOut:
    """Löscht einen eigenen Filter und liefert die übrigen derselben Liste."""
    row = _find(_own(db, user.user_id), filter_id)
    list_key = row.list_key
    db.delete(row)
    db.commit()
    return _list(db, user.user_id, list_key)
