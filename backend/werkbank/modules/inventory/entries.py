"""Eintritte: was die IT für eine neue Person zu erledigen hat (Gegenstück zu ``exits.py``).

Jeder Eintritt bekommt beim Anlegen die Aufgaben einer Vorlage. Ein Bereich (Lizenzverwaltung,
IT-Bestand, Software) erledigt je Aufgabe seinen Teil. Das Konto legt die IT in Entra an; die
Werkbank übernimmt es erst, wenn jemand bestätigt, dass es die richtige Person ist. Bis dahin
steht an der Stelle nur der Name.
"""

from collections.abc import Iterable
from datetime import date, datetime, timedelta
from typing import Literal, get_args

from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.validation import plain_line
from werkbank.modules.inventory.duplicates import person_key
from werkbank.modules.inventory.loans import LOCAL_TZ
from werkbank.modules.inventory.models import (
    InventoryEntry,
    InventoryEntryEvent,
    InventoryEntryTask,
    InventoryPosition,
    InventoryTicketLink,
)
from werkbank.modules.inventory.person_change import lock_changes
from werkbank.modules.inventory.ticket_links import notify_done

ENTRY_OPEN = "offen"
ENTRY_DONE = "abgeschlossen"
ENTRY_CANCELLED = "abgesagt"
# Geschlossene Eintritte löscht die Werkbank nach dieser Zeit, wie bei Austritten
KEEP_CLOSED = timedelta(days=365)

Area = Literal["lizenz", "bestand", "software"]
AREAS: tuple[Area, ...] = get_args(Area)
Kind = Literal["konto", "stelle", "lizenz", "geraete", "software", "eigen"]
ACCOUNT: Kind = "konto"
POSITION: Kind = "stelle"
CUSTOM: Kind = "eigen"
SOFTWARE: Kind = "software"
# Nur bei einer Nachfolge, nie in einer Vorlage: Jemand übergibt die Stelle
TAKEOVER = "wechsel"
TAKEOVER_TITLE = "Stelle übergeben"
# Feste Aufgaben: Titel, Bereich und ob sie das Konto brauchen, stehen fest
FIXED: dict[str, tuple[str, Area, bool]] = {
    "konto": ("Konto in Entra anlegen", "lizenz", False),
    "stelle": ("Konto mit der Stelle verbinden", "bestand", True),
    "lizenz": ("In die Lizenzgruppe aufnehmen", "lizenz", True),
    "geraete": ("Geräte ausgeben", "bestand", True),
}
# In jeder Vorlage; die Werkbank hakt beide ab, sobald jemand das Konto bestätigt
MUST = (ACCOUNT, POSITION)
DAYS_MAX = 60
STEPS_MAX = 40


class TemplateStep(BaseModel):
    """Eine Aufgabe in einer Vorlage."""

    id: str = Field(pattern=r"^[a-z0-9-]{1,40}$")
    kind: Kind
    title: str = Field(min_length=1, max_length=120)
    area: Area
    # Arbeitstage vor dem ersten Tag
    days: int = Field(ge=0, le=DAYS_MAX)
    needs_account: bool = False
    # Nur bei „software“: das Kontingent; den Titel setzt der Server
    quota_id: int | None = Field(default=None, ge=1, le=2_147_483_647)

    @field_validator("title")
    @classmethod
    def plain(cls, value: str) -> str:
        return plain_line(value, required=True)

    @model_validator(mode="after")
    def fixed_parts(self) -> TemplateStep:
        if self.kind in FIXED:
            self.title, self.area, self.needs_account = FIXED[self.kind]
        if self.kind == SOFTWARE:
            self.area, self.needs_account = "software", True
        else:
            self.quota_id = None
        return self


def step_problem(steps: list[TemplateStep]) -> str:
    """Was an den Aufgaben einer Vorlage nicht stimmt (leer: alles in Ordnung)."""
    kinds = [step.kind for step in steps if step.kind in FIXED]
    quotas = [step.quota_id for step in steps if step.quota_id is not None]
    if len(set(kinds)) != len(kinds) or len({step.id for step in steps}) != len(steps):
        return "Jede feste Aufgabe geht nur einmal."
    if len(set(quotas)) != len(quotas):
        return "Jede Software geht nur einmal."
    if not set(MUST) <= set(kinds):
        return "„Konto in Entra anlegen“ und „Konto mit der Stelle verbinden“ gehören immer dazu."
    account = next(step for step in steps if step.kind == ACCOUNT)
    early = [step.title for step in steps if step.needs_account and step.days > account.days]
    if early:
        return f"Vor dem Konto fällig, das geht nicht: {', '.join(early)}."
    return ""


# --- Fristen ----------------------------------------------------------------------------------


def workdays_before(day: date, count: int) -> date:
    """Der Tag ``count`` Arbeitstage (Montag bis Freitag, ohne Feiertage) vor ``day``."""
    while count > 0:
        day -= timedelta(days=1)
        if day.weekday() < 5:
            count -= 1
    return day


def local_day(moment: datetime) -> date:
    return moment.astimezone(LOCAL_TZ).date()


def due_of(entry: InventoryEntry, task: InventoryEntryTask) -> date:
    """Frist einer Aufgabe, nie vor dem Anlegen: Kommt der Bescheid spät, ist sie sofort fällig."""
    due = task.due_on or workdays_before(entry.first_day, task.days)
    return max(due, local_day(entry.created_at))


# --- Stand ------------------------------------------------------------------------------------


def full_name(entry: InventoryEntry) -> str:
    return f"{entry.first_name} {entry.last_name}"


def open_tasks(entry: InventoryEntry) -> list[InventoryEntryTask]:
    if entry.state == ENTRY_CANCELLED:
        return []
    return [task for task in entry.tasks if task.done_at is None]


def waiting(entry: InventoryEntry, task: InventoryEntryTask) -> bool:
    """Kann noch niemand erledigen, weil das Konto fehlt."""
    return task.needs_account and entry.person_oid is None


def ready_tasks(entry: InventoryEntry, areas: Iterable[str]) -> list[InventoryEntryTask]:
    """Offene Aufgaben dieser Bereiche, die jetzt jemand erledigen kann."""
    wanted = set(areas)
    return [task for task in open_tasks(entry) if task.area in wanted and not waiting(entry, task)]


def log(
    db: Session, entry: InventoryEntry, user: CurrentUser | None, text: str, area: str = ""
) -> None:
    db.add(
        InventoryEntryEvent(
            entry_id=entry.id,
            occurred_at=now_utc(),
            user_id=user.user_id if user else None,
            user_name=user.display_name[:200] if user else "",
            area=area,
            text=text[:400],
        )
    )


def finish(
    db: Session, entry: InventoryEntry, task: InventoryEntryTask, user: CurrentUser | None
) -> None:
    """Hakt eine Aufgabe ab; ``user`` None: Die Werkbank hat es selbst erledigt."""
    task.done_at = now_utc()
    task.done_by = user.display_name[:200] if user else ""
    task.done_by_id = user.user_id if user else None
    log(db, entry, user, f"Erledigt: {task.title}", task.area)


def settle(db: Session, entry: InventoryEntry) -> None:
    """Nach jeder Änderung an den Aufgaben: abgeschlossen, sobald nichts mehr offen ist."""
    if entry.state == ENTRY_CANCELLED:
        return
    state = ENTRY_OPEN if open_tasks(entry) else ENTRY_DONE
    if state == entry.state:
        return
    if state == ENTRY_OPEN:
        notify_done(db, "eintritt", entry, "ist wieder offen.")
    entry.state = state
    entry.closed_at = now_utc() if state == ENTRY_DONE else None
    if state == ENTRY_DONE:
        log(db, entry, None, "Alle Aufgaben erledigt, abgeschlossen")
        notify_done(db, "eintritt", entry, "ist abgeschlossen.")


# --- Stelle -----------------------------------------------------------------------------------


def same_person(one: str, other: str) -> bool:
    """Derselbe Name, auch in anderer Reihenfolge („Beispiel, Ina“ aus der Personalliste)."""
    if one.strip().casefold() == other.strip().casefold():
        return True
    return bool(person_key(one)) and person_key(one) == person_key(other)


def reserved(db: Session, *, except_id: int | None = None) -> set[int]:
    """Stellen, auf die schon ein offener Eintritt wartet."""
    query = select(InventoryEntry.position_id).where(
        InventoryEntry.state == ENTRY_OPEN, InventoryEntry.position_id.is_not(None)
    )
    if except_id is not None:
        query = query.where(InventoryEntry.id != except_id)
    return {row for row in db.scalars(query) if row is not None}


def position_problem(position: InventoryPosition, name: str) -> str:
    """Warum die Person nicht auf diese Stelle kann (leer: es geht)."""
    if position.person_oid:
        return (
            f"Die Stelle {position.number} ist noch besetzt. Wähl eine freie, oder warte, "
            "bis sie frei ist."
        )
    if position.person_text.strip() and not same_person(position.person_text, name):
        return f"Auf der Stelle {position.number} steht schon ein anderer Name."
    return ""


def holder_name(position: InventoryPosition) -> str:
    """Wer an der Stelle steht, auch ohne Konto (leer: frei)."""
    if position.person_oid:
        return position.person_name or position.person_upn or "Person ohne Namen"
    return position.person_text.strip()


def forget_old_entries(db: Session, now: datetime) -> None:
    """Geschlossene Eintritte nach 12 Monaten löschen, samt Aufgaben und Verlauf."""
    # Sonst öffnet jemand im selben Moment eine Aufgabe eines Eintritts, den es gleich nicht gibt
    lock_changes(db)
    old = select(InventoryEntry.id).where(InventoryEntry.closed_at < now - KEEP_CLOSED)
    db.execute(
        delete(InventoryTicketLink).where(
            InventoryTicketLink.kind == "eintritt", InventoryTicketLink.object_id.in_(old)
        )
    )
    db.execute(
        delete(InventoryEntry)
        .where(InventoryEntry.closed_at < now - KEEP_CLOSED)
        .execution_options(synchronize_session=False)
    )
