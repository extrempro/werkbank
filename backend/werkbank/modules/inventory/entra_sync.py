"""Abgleich der Personen im IT-Bestand mit Entra, jede Stunde.

Geprüft werden die Personen, die eine Stelle besetzen oder einen offenen Verleih haben, dazu die
aus Kontingenten und Nutzerlisten, deren Konto dort als inaktiv auffällt (`exits.candidates`).
- Konto aktiv: Name und Anmeldename werden nachgezogen (mit Verlaufseintrag); war die Person
  vorher inaktiv, schließt sich ihr Austritt von selbst.
- Konto deaktiviert oder gelöscht: ein Austritt je Person und Zeitraum der Inaktivität, mit der
  Rückgabe ihrer Geräte (`exits.py`).
Lässt sich Entra nicht erreichen, ändert der Lauf nichts.
"""

import logging
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.exits import (
    DELETED,
    DISABLED,
    account_active,
    account_inactive,
    candidates,
    forget_old,
)
from werkbank.modules.inventory.models import (
    InventoryCase,
    InventoryEvent,
    InventoryLoan,
    InventoryLoanItem,
    InventoryPersonState,
    InventoryPosition,
)
from werkbank.modules.inventory.people import (
    PeopleError,
    Person,
    PersonLookup,
    graph_person_lookup,
)
from werkbank.modules.inventory.person_change import lock_changes
from werkbank.modules.inventory.successions import by_account, owners
from werkbank.modules.inventory.sync import (
    CASE_PERSON,
    OPEN_STATES,
    STATE_DONE,
    _event,
)

logger = logging.getLogger(__name__)

ENTRA_SYNC = "bestand.entra"
ENTRA_SYNC_INTERVAL = timedelta(hours=1)
PEOPLE_MAX = 2000
STATE_ACTIVE = "aktiv"
STATE_DISABLED = DISABLED
STATE_DELETED = DELETED
REASON_LABELS = {
    STATE_DISABLED: "in Entra deaktiviert",
    STATE_DELETED: "in Entra nicht mehr vorhanden",
}


def _staff_event(db: Session, position_id: int, text: str) -> None:
    db.add(
        InventoryEvent(
            position_id=position_id, user_id=None, occurred_at=now_utc(), text=text[:400]
        )
    )


def _open_loans(db: Session, oid: str | None = None) -> list[InventoryLoan]:
    query = select(InventoryLoan).where(InventoryLoan.returned_on.is_(None))
    if oid is not None:
        query = query.where(InventoryLoan.person_oid == oid)
    return list(
        db.scalars(query.order_by(InventoryLoan.id).execution_options(populate_existing=True)).all()
    )


def _positions_of(db: Session, oid: str) -> list[InventoryPosition]:
    return list(
        db.scalars(
            select(InventoryPosition)
            .where(InventoryPosition.person_oid == oid)
            .order_by(InventoryPosition.id)
            .execution_options(populate_existing=True)
        ).all()
    )


def left_as_is(db: Session, oid: str, since: datetime) -> set[int]:
    """Stellen, die ein früherer Vorgang „Person nicht mehr aktiv“ so gelassen hat."""
    facts = db.scalars(
        select(InventoryCase.facts).where(
            InventoryCase.kind == CASE_PERSON,
            InventoryCase.facts["person_oid"].astext == oid,
            InventoryCase.decision == "lassen",
            InventoryCase.created_at >= since,
        )
    )
    ids = (item.get("position_id") for item in facts)
    return {item for item in ids if isinstance(item, int)}


def _close_old_cases(db: Session) -> None:
    """Bis 0.317 gab es je Stelle und Verleih einen Vorgang; offene gehen im Austritt auf."""
    for case in db.scalars(
        select(InventoryCase).where(
            InventoryCase.kind == CASE_PERSON, InventoryCase.status.in_(OPEN_STATES)
        )
    ):
        case.decision = "austritt"
        case.status = STATE_DONE
        case.closed_at = now_utc()
        _event(
            db, "Erledigt: Wer nicht mehr aktiv ist, steht jetzt unter „Austritte“", case_id=case.id
        )


def _sync_names(
    db: Session,
    person: Person,
    positions: list[InventoryPosition],
    loans: list[InventoryLoan],
) -> int:
    """Name und Anmeldename aus Entra übernehmen; liefert die Zahl der Änderungen."""
    changed = 0
    name = person.name or person.upn
    for position in positions:
        if (position.person_name, position.person_upn) == (name, person.upn):
            continue
        _staff_event(
            db,
            position.id,
            f"Angaben aus Entra: {position.person_name} ({position.person_upn or 'ohne'}) → "
            f"{name} ({person.upn or 'ohne'})",
        )
        position.person_name = name[:200]
        position.person_upn = person.upn[:200]
        changed += 1
    for loan in loans:
        if (loan.person_name, loan.person_upn, loan.person_mail) == (
            name,
            person.upn,
            person.mail,
        ):
            continue
        if (loan.person_name, loan.person_upn) != (name, person.upn):
            for item in db.scalars(
                select(InventoryLoanItem).where(
                    InventoryLoanItem.loan_id == loan.id, InventoryLoanItem.returned_on.is_(None)
                )
            ).all():
                _event(
                    db,
                    f"Verleih {loan.number}: Angaben aus Entra: {loan.person_name} → {name}",
                    hardware_id=item.hardware_id,
                )
        loan.person_name = name[:200]
        loan.person_upn = person.upn[:200]
        loan.person_mail = person.mail[:200]
        changed += 1
    return changed


def run_entra_sync(
    db: Session, lookup: PersonLookup, now: datetime | None = None
) -> tuple[int, int]:
    """Ein Lauf; liefert (geänderte Angaben, neue Austritte). Bei Fehlern in Entra: nichts."""
    now = now or now_utc()
    placed = db.scalars(
        select(InventoryPosition.person_oid).where(InventoryPosition.person_oid.is_not(None))
    )
    extra = candidates(db)
    lending = {loan.person_oid for loan in _open_loans(db)}
    # Nachfolge in der Übergabezeit: An der Stelle steht noch jemand anderes
    extra.update(owners(db))
    everyone = sorted({oid for oid in placed if oid} | lending | set(extra) | set(by_account(db)))
    oids = everyone[:PEOPLE_MAX]
    if len(everyone) > len(oids):
        logger.warning("Abgleich mit Entra prüft nur %d von %d Personen", len(oids), len(everyone))

    found: dict[str, Person | None] = {}
    try:
        for oid in oids:
            found[oid] = lookup(oid)
    except PeopleError as exc:
        logger.warning("Abgleich mit Entra abgebrochen: %s", exc)
        return 0, 0

    changed = created = 0
    for oid in oids:
        person = found[oid]
        # Zuerst die Reihe, dann der frische Stand: Die Abfragen in Entra dauern, inzwischen
        # kann die Stelle anders besetzt sein
        lock_changes(db)
        own_positions = _positions_of(db, oid)
        own_loans = _open_loans(db, oid)
        state = db.get(InventoryPersonState, oid)
        if state is None:
            first = (own_positions[0].person_name if own_positions else "") or (
                own_loans[0].person_name if own_loans else extra.get(oid, "")
            )
            state = InventoryPersonState(oid=oid, name=first[:200], upn="", state=STATE_ACTIVE)
            db.add(state)
        state.checked_at = now
        if person is not None and person.enabled:
            changed += _sync_names(db, person, own_positions, own_loans)
            state.name = (person.name or person.upn)[:200]
            state.upn = person.upn[:200]
            account_active(db, oid, now)
            state.state = STATE_ACTIVE
            state.inactive_since = None
        else:
            new_state = STATE_DELETED if person is None else STATE_DISABLED
            if person is not None:
                state.name = (person.name or person.upn or state.name)[:200]
                state.upn = person.upn[:200]
            if state.state == STATE_ACTIVE or state.inactive_since is None:
                state.inactive_since = now
            state.state = new_state
            db.flush()
            if account_inactive(
                db, oid, state.name, state.upn, new_state, state.inactive_since, now
            ):
                created += 1
                for position in own_positions:
                    _staff_event(db, position.id, f"{state.name} ist {REASON_LABELS[new_state]}")
        db.commit()
    _close_old_cases(db)
    forget_old(db, now)
    db.commit()
    return changed, created


def entra_sync_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    try:
        lookup = graph_person_lookup(settings)
    except PeopleError:
        # Entra nicht eingerichtet: nichts zu tun
        return
    run_entra_sync(db, lookup)
