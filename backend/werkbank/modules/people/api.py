"""Profil einer Person (design.md „Personen anzeigen“).

Klick auf einen Namen in der Werkbank öffnet `/personen/<objekt-id>`. Die Angaben aus Entra
(Name, Abteilung, Funktion, E-Mail, Telefon) sehen alle angemeldeten Personen, wie im
Adressbuch. Was die Person in einzelnen Modulen betrifft (Ticket-Bereiche, Vitrine), liefern
die Module selbst mit ihren eigenen Rechten.
"""

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, status
from pydantic import BaseModel
from sqlalchemy import func, select

from werkbank.core.avatar import avatar_etags, avatar_url
from werkbank.core.deps import CurrentUserDep, DbDep
from werkbank.core.models import User
from werkbank.modules.inventory.people import PeopleError, PersonLookup, get_person_lookup

router = APIRouter(prefix="/api/personen")
log = logging.getLogger(__name__)

OidPath = Annotated[str, Path(pattern=r"^[0-9A-Za-z:._-]{1,64}$")]


class ProfileOut(BaseModel):
    oid: str
    name: str
    upn: str
    mail: str
    department: str
    job_title: str
    phone: str
    # None: unbekannt (Entra nicht erreichbar)
    enabled: bool | None
    # Angaben aus Entra geladen?
    from_entra: bool
    # Schon einmal an der Werkbank angemeldet?
    werkbank_user: bool
    avatar_url: str | None
    me: bool


@router.get("/{oid}")
def profile(
    oid: OidPath,
    user: CurrentUserDep,
    db: DbDep,
    lookup: Annotated[PersonLookup, Depends(get_person_lookup)],
) -> ProfileOut:
    oid = oid.lower()
    known = db.scalar(select(User).where(func.lower(User.entra_oid) == oid))
    person = None
    try:
        person = lookup(oid)
    except PeopleError as exc:
        log.info("Profil ohne Entra: %s", exc)
    if person is None and known is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    etag = avatar_etags(db, [known.id]).get(known.id) if known else None
    return ProfileOut(
        oid=oid,
        name=person.name if person else (known.display_name if known else ""),
        upn=person.upn if person else "",
        mail=(person.mail if person else "") or (known.email or "" if known else ""),
        department=person.department if person else "",
        job_title=person.job_title if person else "",
        phone=person.phone if person else "",
        enabled=person.enabled if person else None,
        from_entra=person is not None,
        werkbank_user=known is not None,
        avatar_url=avatar_url(known.id, etag) if known else None,
        me=known is not None and known.id == user.user_id,
    )
