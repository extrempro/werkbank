"""Benachrichtigungen des Bereichs IT-Bestand (nur Hinweis mit Link, keine Gerätedaten)."""

from collections.abc import Iterable
from datetime import datetime, timedelta

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.notifications import Event
from werkbank.modules.inventory.entries import (
    ENTRY_CANCELLED,
    ENTRY_OPEN,
    due_of,
    local_day,
    open_tasks,
    ready_tasks,
    workdays_before,
)
from werkbank.modules.inventory.entries_api import EDIT as ENTRY_EDIT
from werkbank.modules.inventory.entry_mails import FAILED, RUNNING, STUCK_AFTER, UNCLEAR
from werkbank.modules.inventory.exits import EXIT_OPEN
from werkbank.modules.inventory.exits_api import EDIT
from werkbank.modules.inventory.models import (
    InventoryCase,
    InventoryEntry,
    InventoryExit,
    InventorySyncRun,
)
from werkbank.modules.inventory.sync import OPEN_STATES, STATUS_FAILED

CASES_LINK = "/bestand/vorgaenge"
EXITS_LINK = "/bestand/austritte"
ENTRIES_LINK = "/bestand/eintritte"
# Vorgänge, die jünger sind, meldet die Glocke
NEW_CASE_DAYS = 2


def _entry_events(entry: InventoryEntry, now: datetime) -> Iterable[Event]:
    """Eintritt: neu, morgen erster Tag, Aufgabe überfällig, kein Konto am ersten Tag.

    Ohne Namen; je Bereich, damit nur Bescheid bekommt, wer etwas zu erledigen hat.
    """
    today = local_day(now)
    link = f"{ENTRIES_LINK}?auswahl={entry.id}"
    if entry.created_at >= now - timedelta(days=NEW_CASE_DAYS):
        yield Event(
            kind="bestand.eintritt_neu",
            key=str(entry.id),
            title="Neuer Eintritt: Dein Bereich hat Aufgaben",
            link=link,
            roles=tuple(
                sorted({role for task in open_tasks(entry) for role in ENTRY_EDIT[task.area]})
            ),
            exclude=frozenset({entry.created_by_id} if entry.created_by_id else ()),
        )
    # Der Tag gehört in den Schlüssel: Verschiebt sich der erste Tag, meldet sie sich neu
    day = entry.first_day.isoformat()
    for area, roles in ENTRY_EDIT.items():
        ready = ready_tasks(entry, {area})
        if ready and workdays_before(entry.first_day, 1) == today:
            yield Event(
                kind="bestand.eintritt_frist",
                key=f"{entry.id}:{area}:morgen:{day}",
                title="Nächster Arbeitstag ist ein erster Tag, dein Bereich hat noch etwas offen",
                link=link,
                roles=roles,
            )
        late = [due_of(entry, task) for task in ready if due_of(entry, task) < today]
        if late:
            yield Event(
                kind="bestand.eintritt_frist",
                key=f"{entry.id}:{area}:spaet:{max(late).isoformat()}",
                title="Eintritt: Eine Aufgabe deines Bereichs ist überfällig",
                link=link,
                roles=roles,
            )
    if entry.person_oid is None and entry.first_day <= today:
        yield Event(
            kind="bestand.eintritt_frist",
            key=f"{entry.id}:ohne-konto:{day}",
            title="Eintritt: Der erste Tag ist da, aber noch kein Konto bestätigt",
            link=link,
            roles=ENTRY_EDIT["lizenz"],
        )


def inventory_notifications(db: Session, settings: Settings, now: datetime) -> Iterable[Event]:
    """Neue Vorgänge, Eintritte, Austritte und ein fehlgeschlagener Abgleich mit NinjaOne."""
    for case in db.scalars(
        select(InventoryCase).where(
            InventoryCase.status.in_(OPEN_STATES),
            InventoryCase.created_at >= now - timedelta(days=NEW_CASE_DAYS),
        )
    ):
        yield Event(
            kind="bestand.vorgang_neu",
            key=str(case.id),
            title=f"Neuer Vorgang {case.number} im IT-Bestand",
            link=f"{CASES_LINK}/{case.id}",
        )
    for row in db.scalars(select(InventoryExit).where(InventoryExit.state == EXIT_OPEN)):
        yield Event(
            kind="bestand.austritt_neu",
            key=str(row.id),
            title="Neuer Austritt: Ein Konto ist deaktiviert oder gelöscht",
            link=f"{EXITS_LINK}?auswahl={row.id}",
            roles=tuple(sorted({role for part in row.parts for role in EDIT[part.kind]})),
        )
    # Auch abgeschlossene: Die Mail geht erst am ersten Tag
    failed = select(InventoryEntry).where(
        or_(
            InventoryEntry.mail_state == UNCLEAR,
            and_(InventoryEntry.mail_state == FAILED, InventoryEntry.mail_tries >= 2),
            # Mitten im Versand ausgefallen
            and_(InventoryEntry.mail_state == RUNNING, InventoryEntry.mail_at <= now - STUCK_AFTER),
        ),
        InventoryEntry.state != ENTRY_CANCELLED,
    )
    for entry in db.scalars(failed):
        yield Event(
            kind="bestand.eintritt_mail",
            key=f"{entry.id}:mail:{entry.first_day.isoformat()}",
            title="Eintritt: Die Mail am ersten Tag ging nicht hinaus",
            link=f"{ENTRIES_LINK}?auswahl={entry.id}",
        )
    for entry in db.scalars(select(InventoryEntry).where(InventoryEntry.state == ENTRY_OPEN)):
        yield from _entry_events(entry, now)
    last = db.scalars(
        select(InventorySyncRun).order_by(InventorySyncRun.started_at.desc()).limit(1)
    ).first()
    if last is not None and last.status == STATUS_FAILED:
        yield Event(
            kind="bestand.abgleich_fehlgeschlagen",
            key=str(last.id),
            title="Abgleich mit NinjaOne ist fehlgeschlagen",
            link=CASES_LINK,
        )
