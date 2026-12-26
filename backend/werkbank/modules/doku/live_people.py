"""Mail und Telefon interner Ansprechpartner im Live-Baustein „Ansprechpartner“ (spec.md 8f).

Die Angaben kommen aus Entra, wie auf der Profilseite, die alle angemeldeten Personen sehen.
Der Baustein lädt bei jeder lesenden Person jede Minute neu; deshalb merkt sich der Server die
Angaben kurz im Arbeitsspeicher und fragt je Aufruf nur wenige Personen neu ab. Antwortet Entra
nicht, zeigt der Baustein die Namen ohne Kontaktangaben, statt zu warten.
"""

import logging
import time
from collections.abc import Iterable
from dataclasses import dataclass
from threading import Lock

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.models import User
from werkbank.modules.inventory.people import PeopleError, PersonLookup

log = logging.getLogger(__name__)

# So lange gelten Angaben aus Entra
KEEP_SECONDS = 15 * 60
# So lange nach einem Fehler nicht erneut fragen
PAUSE_SECONDS = 60
# Höchstens so viele Personen je Aufruf neu abfragen; der Rest folgt beim nächsten Laden
LOOKUPS_PER_CALL = 8
CACHE_MAX = 2000


@dataclass(frozen=True)
class ContactInfo:
    email: str = ""
    phone: str = ""


class ContactCache:
    """Kontaktangaben je Objekt-ID, nur im Arbeitsspeicher."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._known: dict[str, tuple[float, ContactInfo]] = {}
        self._pause_until = 0.0

    def clear(self) -> None:
        with self._lock:
            self._known.clear()
            self._pause_until = 0.0

    def get(self, oids: Iterable[str], lookup: PersonLookup) -> dict[str, ContactInfo]:
        wanted = list(dict.fromkeys(oids))
        now = time.monotonic()
        with self._lock:
            found = {
                oid: self._known[oid][1]
                for oid in wanted
                if oid in self._known and self._known[oid][0] > now
            }
            paused = self._pause_until > now
        missing = [oid for oid in wanted if oid not in found]
        if paused:
            return found
        for oid in missing[:LOOKUPS_PER_CALL]:
            try:
                person = lookup(oid)
            except PeopleError as exc:
                log.info("Ansprechpartner ohne Angaben aus Entra: %s", exc)
                with self._lock:
                    self._pause_until = time.monotonic() + PAUSE_SECONDS
                break
            info = ContactInfo(person.mail, person.phone) if person else ContactInfo()
            found[oid] = info
            with self._lock:
                if len(self._known) >= CACHE_MAX:
                    self._known.clear()
                self._known[oid] = (time.monotonic() + KEEP_SECONDS, info)
        return found


CONTACTS = ContactCache()


def contact_infos(db: Session, oids: Iterable[str], lookup: PersonLookup) -> dict[str, ContactInfo]:
    """Mail und Telefon je Objekt-ID; ohne Mail aus Entra gilt die des Werkbank-Kontos (wie im
    Profil)."""
    wanted = {oid.lower() for oid in oids if oid}
    if not wanted:
        return {}
    result = CONTACTS.get(sorted(wanted), lookup)
    without = [oid for oid in wanted if not result.get(oid, ContactInfo()).email]
    if without:
        for oid, email in db.execute(
            select(func.lower(User.entra_oid), User.email).where(
                func.lower(User.entra_oid).in_(without)
            )
        ):
            if email:
                result[oid] = ContactInfo(email, result.get(oid, ContactInfo()).phone)
    return result
