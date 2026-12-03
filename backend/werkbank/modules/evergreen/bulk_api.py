"""Evergreen: Einträge mehrfach bearbeiten und als Excel exportieren.

Aktionen wie beim einzelnen Eintrag: abschließen (mit Notiz auf Wunsch), wieder öffnen und
Kategorie setzen (leer: wieder automatisch aus den Diensten). Schon abgeschlossene bzw. offene
Einträge sind „schon so“. Jeder geänderte Eintrag bekommt den Vermerk im Verlauf, das Audit-Log
einen Eintrag je Vorgang. Ab 500 Einträgen läuft die Aktion im Hintergrund.
"""

from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import download, table
from werkbank.modules.evergreen.api import (
    Editor,
    EntryState,
    Reader,
    SoftwareKey,
    _clean,
    entries_query,
)
from werkbank.modules.evergreen.models import EntryStatus, EvEntry, NoteKind
from werkbank.modules.evergreen.service import MODULE, add_note
from werkbank.modules.evergreen.topics import TOPIC_LABELS, effective_topic

router = APIRouter(prefix="/api/evergreen")

STATUS_LABELS = {
    EntryStatus.NEW: "neu",
    EntryStatus.WORKED: "bearbeitet",
    EntryStatus.DONE: "abgeschlossen",
}


class EntryBulk(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["abschliessen", "oeffnen", "kategorie", "notiz", "gelesen"]
    # Kategorie bei „kategorie“; leer: automatisch aus den Diensten
    topic: str | None = Field(default=None, max_length=20)
    # Notiz beim Abschließen oder Öffnen (freiwillig), bei „notiz“ Pflicht
    note: str = Field(default="", max_length=2000)


def _rows(db: Session, ids: list[int]) -> list[EvEntry]:
    rows = list(db.scalars(select(EvEntry).where(EvEntry.id.in_(set(ids))).order_by(EvEntry.id)))
    if len(rows) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Nicht alle gewählten Einträge gibt es noch.")
    return rows


def _topic(entry: EvEntry, manual: str | None) -> str:
    return TOPIC_LABELS[effective_topic(manual, entry.services or [])]


def _plan(db: Session, body: EntryBulk) -> Plan:
    if body.action == "kategorie" and body.topic and body.topic not in TOPIC_LABELS:
        raise HTTPException(status_code=422, detail="Unbekannte Kategorie")
    if body.action == "notiz" and not _clean(body.note):
        raise HTTPException(status_code=422, detail="Notiz fehlt")
    plan = Plan()
    for entry in _rows(db, body.ids):
        title = f"{entry.number} {entry.title}"
        state = STATUS_LABELS.get(EntryStatus(entry.status), entry.status)
        if body.action == "abschliessen":
            if entry.status == EntryStatus.DONE:
                plan.same.append(entry.id)
            else:
                plan.add_change(entry.id, title, state, "abgeschlossen")
        elif body.action == "oeffnen":
            if entry.status != EntryStatus.DONE:
                plan.same.append(entry.id)
            else:
                plan.add_change(entry.id, title, state, "bearbeitet")
        elif body.action == "notiz":
            # Wie beim einzelnen Eintrag: abgeschlossene erst wieder öffnen
            if entry.status == EntryStatus.DONE:
                plan.add_blocked(entry.id, "abgeschlossen, erst wieder öffnen")
            else:
                after = "bearbeitet, mit Notiz" if entry.status == EntryStatus.NEW else "mit Notiz"
                plan.add_change(entry.id, title, state, after)
        elif body.action == "gelesen":
            if entry.status != EntryStatus.NEW:
                plan.same.append(entry.id)
            else:
                plan.add_change(entry.id, title, state, "bearbeitet")
        else:
            manual = body.topic or None
            if entry.topic == manual:
                plan.same.append(entry.id)
            else:
                after = _topic(entry, manual) + ("" if manual else " (automatisch)")
                plan.add_change(entry.id, title, _topic(entry, entry.topic), after)
    return plan


@router.post("/entries/bulk/preview")
def preview(body: EntryBulk, user: Editor, db: DbDep) -> BulkPreview:
    return _plan(db, body).preview(len(set(body.ids)))


@router.post("/entries/bulk/apply")
def apply(
    request: Request, body: EntryBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    ip = request.client.host if request.client else None
    return run_bulk(db, settings, "evergreen.eintraege", user, body, ip, _plan(db, body))


@register_bulk(
    "evergreen.eintraege",
    EntryBulk,
    ("Eintrag", "Einträge"),
    "/evergreen",
    (Role.EVERGREEN_EDITOR,),
)
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: EntryBulk, ip: str | None
) -> BulkResult:
    plan = _plan(db, body)
    chosen = set(plan.change)
    note = _clean(body.note)
    now = now_utc()
    for entry in _rows(db, body.ids):
        if entry.id not in chosen:
            continue
        if body.action == "abschliessen":
            add_note(db, entry, NoteKind.CLOSED, note, user.user_id, now)
            entry.status = EntryStatus.DONE
            entry.closed_at = now
        elif body.action == "oeffnen":
            add_note(db, entry, NoteKind.REOPENED, note, user.user_id)
            entry.status = EntryStatus.WORKED
            entry.closed_at = None
        elif body.action == "notiz":
            add_note(db, entry, NoteKind.NOTE, note, user.user_id, now)
            entry.status = EntryStatus.WORKED
        elif body.action == "gelesen":
            add_note(db, entry, NoteKind.NOTE, "Als gelesen markiert", user.user_id, now)
            entry.status = EntryStatus.WORKED
        else:
            manual = body.topic or None
            text = f"Kategorie: {_topic(entry, entry.topic)} → {_topic(entry, manual)}" + (
                "" if manual else " (automatisch)"
            )
            entry.topic = manual
            add_note(db, entry, NoteKind.TOPIC, text, user.user_id)
    result = plan.result()
    write_audit(
        db,
        module=MODULE,
        action={
            "abschliessen": "eintraege.mehrfach_abgeschlossen",
            "oeffnen": "eintraege.mehrfach_geoeffnet",
            "kategorie": "eintraege.mehrfach_kategorie",
            "notiz": "eintraege.mehrfach_notiz",
            "gelesen": "eintraege.mehrfach_gelesen",
        }[body.action],
        user_id=user.user_id,
        object_type="evergreen_entry",
        object_id="mehrere",
        ip=ip,
        details={
            "eintraege": result.affected,
            "gleich": result.unchanged,
            "uebersprungen": result.skipped,
        },
    )
    db.commit()
    return result


class EntriesExportIn(BaseModel):
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)
    software: SoftwareKey = "m365"
    state: EntryState = "offen"
    q: str = Field(default="", max_length=100)
    hide_info: bool = False


@router.post("/entries/export")
def export_entries(body: EntriesExportIn, user: Reader, db: DbDep) -> Response:
    """Einträge als Excel-Datei: die gewählten oder alle Treffer von Filter und Suche."""
    if body.ids is not None:
        query: Any = select(EvEntry).where(EvEntry.id.in_(set(body.ids)))
    else:
        query, _ = entries_query(body.software, body.state, body.q, body.hide_info)
    rows: list[list[Any]] = [
        [
            "Nummer",
            "Titel",
            "Kategorie",
            "Status",
            "Quelle",
            "Meldung",
            "Dienste",
            "Handlung nötig bis",
            "Angelegt",
            "Abgeschlossen",
        ]
    ]
    for entry in db.scalars(
        query.order_by(EvEntry.created_at.desc(), EvEntry.id.desc()).limit(MAX_IDS)
    ):
        rows.append(
            [
                entry.number,
                entry.title,
                _topic(entry, entry.topic),
                STATUS_LABELS.get(EntryStatus(entry.status), entry.status),
                entry.source,
                entry.source_ref,
                ", ".join(entry.services or []),
                entry.action_required_by,
                entry.created_at,
                entry.closed_at,
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="eintraege.exportiert",
        user_id=user.user_id,
        object_type="evergreen_entry",
        object_id="mehrere",
        details={"zeilen": len(rows) - 1},
    )
    db.commit()
    return download([table("Evergreen", rows)], "evergreen.xlsx")
