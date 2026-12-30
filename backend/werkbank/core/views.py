"""Gewählte Ansichten je Person: Sortierung, Gruppierung und Schalter der Listen und Racks.

Der Server speichert nur, was die Oberfläche als Ansicht kennt (frontend/src/views.ts), als kurzen
Text je Schlüssel, und deutet die Werte nicht: Unbekanntes verwirft die Oberfläche beim Lesen.
Filter, Suchbegriffe und Breiten gehören bewusst nicht dazu.
"""

import re
import uuid
from typing import Annotated

from fastapi import APIRouter, HTTPException, status
from pydantic import AfterValidator, BaseModel, Field, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from werkbank.core.deps import CurrentUserDep, DbDep
from werkbank.core.models import User, UserView

router = APIRouter(prefix="/api/ansichten")

# So viele Schlüssel je Person; die Oberfläche kennt gut 60
VIEWS_MAX = 200
KEY = re.compile(r"werkbank-[a-z0-9]+(?:-[a-z0-9]+)*")


def _known_form(key: str) -> str:
    if not KEY.fullmatch(key):
        raise ValueError("Unbekannte Ansicht")
    return key


Key = Annotated[str, StringConstraints(max_length=80), AfterValidator(_known_form)]
# Kurze Kennungen und JSON der Oberfläche: nur druckbare ASCII-Zeichen
Value = Annotated[str, StringConstraints(max_length=200, pattern=r"^[ -~]+$")]


class ViewsOut(BaseModel):
    werte: dict[str, str]


class ViewsIn(BaseModel):
    werte: dict[Key, Value] = Field(min_length=1, max_length=VIEWS_MAX)


def _views(db: Session, user_id: uuid.UUID) -> ViewsOut:
    rows = db.scalars(select(UserView).where(UserView.user_id == user_id).order_by(UserView.key))
    return ViewsOut(werte={row.key: row.value for row in rows})


@router.get("")
def read_views(user: CurrentUserDep, db: DbDep) -> ViewsOut:
    """Eigene gewählte Ansichten."""
    return _views(db, user.user_id)


@router.put("")
def save_views(body: ViewsIn, user: CurrentUserDep, db: DbDep) -> ViewsOut:
    """Merkt die übergebenen Ansichten; die übrigen bleiben, wie sie sind."""
    # Sperrt die Person: Gleichzeitige Anfragen umgehen sonst die Höchstzahl
    db.execute(select(User.id).where(User.id == user.user_id).with_for_update())
    query = insert(UserView).values(
        [{"user_id": user.user_id, "key": key, "value": text} for key, text in body.werte.items()]
    )
    db.execute(
        query.on_conflict_do_update(
            index_elements=[UserView.user_id, UserView.key], set_={"value": query.excluded.value}
        )
    )
    count = db.scalar(
        select(func.count()).select_from(UserView).where(UserView.user_id == user.user_id)
    )
    if (count or 0) > VIEWS_MAX:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Zu viele Ansichten."
        )
    db.commit()
    return _views(db, user.user_id)
