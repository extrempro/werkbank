"""Excel-Export der Listen im IT-Bestand (design.md „Mehrfachbearbeitung und Export“).

Je Liste: alle Treffer von Filter und Suche oder nur die gewählten (``ids``), in der Reihenfolge
der Liste (``sort``, ``group``) und mit ihren Spalten. Jeder Export steht im Audit-Log, nur mit
der Zahl der Zeilen. Die Hardware hat ihren Export in ``bulk_api.py``.
"""

from collections.abc import Callable
from datetime import date, datetime
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS
from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import download, table
from werkbank.modules.inventory.api import MODULE, Editor, Reader
from werkbank.modules.inventory.cases import CaseKind, CaseState, arranged_cases, filtered_cases
from werkbank.modules.inventory.issues import (
    REASONS,
    IssueState,
    ReturnState,
    arranged_issues,
    arranged_returns,
    filtered_issues,
    filtered_returns,
)
from werkbank.modules.inventory.loans import LoanState, arranged_loans, filtered_loans
from werkbank.modules.inventory.position_usage import PositionReason
from werkbank.modules.inventory.renumber import RenumberKey, clash_text, plan_for, titles
from werkbank.modules.inventory.staff import (
    ListFilter,
    NumberRangePreviewIn,
    PositionFilter,
    WorkplaceFilter,
    arranged_positions,
    arranged_workplaces,
    chosen_positions,
    filtered_positions,
    filtered_workplaces,
    position_summaries,
    workplace_summaries,
)
from werkbank.modules.inventory.workplace_usage import KindCount

router = APIRouter(prefix="/api/inventory")

CASE_STATUS = {"neu": "Neu", "arbeit": "In Bearbeitung", "fertig": "Fertig"}
ISSUE_STATES = {
    "vorbereitung": "In Vorbereitung",
    "bereit": "Bereit zur Abholung",
    "uebergeben": "Übergeben",
    "abgebrochen": "Abgebrochen",
}
RETURN_STATES = {"offen": "Offen", "abgeschlossen": "Abgeschlossen", "entfallen": "Entfallen"}
RETURN_REASONS = {"austritt": "Konto in Entra deaktiviert", "manuell": "von Hand gestartet"}
LOAN_STATES = {
    "geplant": "Geplant",
    "offen": "Ausgeliehen",
    "ueberfaellig": "Überfällig",
    "zurueck": "Zurück",
}


class ExportBase(BaseModel):
    # Gewählte Einträge; ohne: alle Treffer von Filter und Suche
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)
    q: str = Field(default="", max_length=100)
    sort: str = Field(default="", max_length=60, pattern=r"^([a-z_]+-(auf|ab))?$")
    group: str = Field(default="", max_length=40, pattern=r"^[a-z_]*$")


class PositionsExportIn(ExportBase):
    # Auch die ausgeblendeten Stellen (ohne Konto, ohne Arbeitsplatz und Hardware)
    hidden: bool = False
    filter: PositionFilter = "alle"
    liste: ListFilter = ""
    reason: PositionReason | Literal[""] = ""
    # Abteilung, 0 = ohne
    department: int | None = Field(default=None, ge=0, le=2_000_000_000)


class WorkplacesExportIn(ExportBase):
    filter: WorkplaceFilter = "alle"
    # Fehlendes Teil aus „Zu klären“
    reason: str = Field(default="", max_length=80)
    # Standort, 0 = ohne
    site: int | None = Field(default=None, ge=0, le=2_000_000_000)
    # Abteilung, 0 = ohne
    department: int | None = Field(default=None, ge=0, le=2_000_000_000)


class CasesExportIn(ExportBase):
    state: CaseState = "offen"
    kind: CaseKind = "alle"


class IssuesExportIn(ExportBase):
    state: IssueState = "laufend"
    ticket: Literal["", "mit", "ohne"] = ""


class LoansExportIn(ExportBase):
    state: LoanState = "offen"
    ticket: Literal["", "mit", "ohne"] = ""


class ReturnsExportIn(ExportBase):
    state: ReturnState = "offen"
    ticket: Literal["", "mit", "ohne"] = ""


def kinds_text(kinds: list[KindCount]) -> str:
    """z. B. „2 x Monitor, Notebook“."""
    return ", ".join(
        part.kind if part.count == 1 else f"{part.count} x {part.kind}" for part in kinds
    )


def _pick[T](rows: list[T], ids: list[int] | None, key: Callable[[T], int]) -> list[T]:
    if ids is None:
        return rows
    wanted = set(ids)
    return [row for row in rows if key(row) in wanted]


def _local(value: datetime | None) -> date | None:
    """Zeitpunkt als Tag (Ortszeit des Servers reicht für die Liste)."""
    return value.astimezone().date() if value else None


def _send(
    db: Session,
    user: CurrentUser,
    *,
    action: str,
    object_type: str,
    sheet: str,
    filename: str,
    rows: list[list[Any]],
) -> Response:
    write_audit(
        db,
        module=MODULE,
        action=action,
        user_id=user.user_id,
        object_type=object_type,
        object_id="mehrere",
        details={"zeilen": len(rows) - 1},
    )
    db.commit()
    return download([table(sheet, rows)], filename)


@router.post("/positions/export")
def export_positions(body: PositionsExportIn, user: Reader, db: DbDep) -> Response:
    """Stellen als Excel-Datei."""
    found = filtered_positions(position_summaries(db), body.q)
    if body.ids is None:
        found = chosen_positions(
            found, body.filter, body.liste, body.reason, body.hidden, body.department
        )
    entries, _ = arranged_positions(found, body.sort, body.group)
    entries = _pick(entries, body.ids, lambda entry: entry.id)
    rows: list[list[Any]] = [
        [
            "Nummer",
            "Stelle",
            "Besetzt durch",
            "Benutzername",
            "Abteilung",
            "Nachfolge",
            "Arbeitsplätze",
            "Ort",
            "Geräte",
            "Hardware direkt an der Stelle",
            "Standorte",
            "Angelegt",
        ]
    ]
    for entry in entries:
        rows.append(
            [
                entry.number,
                entry.name,
                entry.person.name if entry.person else entry.person_text or None,
                entry.person.upn if entry.person else None,
                entry.department,
                entry.successor.name if entry.successor else None,
                ", ".join(seat.number for seat in entry.seats),
                ", ".join(dict.fromkeys(seat.place for seat in entry.seats if seat.place)),
                kinds_text(entry.kinds),
                entry.hardware,
                entry.sites,
                _local(entry.created_at),
            ]
        )
    return _send(
        db,
        user,
        action="bestand.stellen_exportiert",
        object_type="stelle",
        sheet="Stellen",
        filename="stellen.xlsx",
        rows=rows,
    )


@router.post("/workplaces/export")
def export_workplaces(body: WorkplacesExportIn, user: Reader, db: DbDep) -> Response:
    """Arbeitsplätze als Excel-Datei."""
    entries, _ = arranged_workplaces(
        filtered_workplaces(
            workplace_summaries(db), body.filter, body.q, body.reason, body.site, body.department
        ),
        body.sort,
        body.group,
    )
    entries = _pick(entries, body.ids, lambda entry: entry.id)
    rows: list[list[Any]] = [
        [
            "Nummer",
            "Arbeitsplatz",
            "Typ",
            "Zweck",
            "Abteilung",
            "Standort",
            "Ort",
            "Stellen",
            "Hier sitzt",
            "Geräte",
            "Vorlage",
            "Ausstattung",
            "Angelegt",
        ]
    ]
    for entry in entries:
        kind = "Pool" if entry.pool else "geteilt" if entry.shared else "einzeln"
        if entry.complete is None:
            equipment = None
        elif entry.complete:
            equipment = "vollständig"
        else:
            equipment = "fehlt: " + ", ".join(
                part.label if part.count == 1 else f"{part.count} x {part.label}"
                for part in entry.lacking
            )
        rows.append(
            [
                entry.number,
                entry.name,
                kind,
                entry.purpose,
                entry.department,
                entry.site,
                entry.place,
                ", ".join(f"{brief.number} {brief.name}".strip() for brief in entry.positions),
                ", ".join(brief.person_name for brief in entry.positions if brief.person_name),
                kinds_text(entry.kinds),
                entry.kit,
                equipment,
                _local(entry.created_at),
            ]
        )
    return _send(
        db,
        user,
        action="bestand.arbeitsplaetze_exportiert",
        object_type="arbeitsplatz",
        sheet="Arbeitsplätze",
        filename="arbeitsplaetze.xlsx",
        rows=rows,
    )


@router.post("/number-ranges/{key}/renumber/export")
def export_renumbering(
    key: RenumberKey, body: NumberRangePreviewIn, user: Editor, db: DbDep
) -> Response:
    """Alte und neue Nummern als Excel-Datei, z. B. um Schilder zu tauschen."""
    found = plan_for(db, key, body.prefix)
    if found.clashes:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=clash_text(found))
    head = "Stelle" if key == "stelle" else "Ort"
    rows: list[list[Any]] = [["Bisherige Nummer", "Neue Nummer", head]]
    rows += [
        [number, found.changes[number], title]
        for _, number, title in titles(db, key, found.changes)
    ]
    return _send(
        db,
        user,
        action="bestand.nummern_exportiert",
        object_type=key,
        sheet="Nummern",
        filename="neue-nummern.xlsx",
        rows=rows,
    )


@router.post("/cases/export")
def export_cases(body: CasesExportIn, user: Reader, db: DbDep) -> Response:
    """Vorgänge als Excel-Datei."""
    entries, _ = arranged_cases(
        filtered_cases(db, body.state, body.q, body.kind), body.sort, body.group
    )
    entries = _pick(entries, body.ids, lambda entry: entry.id)
    rows: list[list[Any]] = [["Nummer", "Art", "Titel", "Status", "Eingang", "Bearbeitet von"]]
    for entry in entries:
        rows.append(
            [
                entry.number,
                entry.kind_label,
                entry.title,
                CASE_STATUS.get(entry.status, entry.status),
                entry.created_at,
                entry.assignee,
            ]
        )
    return _send(
        db,
        user,
        action="bestand.vorgaenge_exportiert",
        object_type="vorgang",
        sheet="Vorgänge",
        filename="vorgaenge.xlsx",
        rows=rows,
    )


@router.post("/issues/export")
def export_issues(body: IssuesExportIn, user: Reader, db: DbDep) -> Response:
    """Ausgaben als Excel-Datei."""
    entries, _ = arranged_issues(
        filtered_issues(db, body.state, body.q, body.ticket), body.sort, body.group
    )
    entries = _pick(entries, body.ids, lambda entry: entry.id)
    rows: list[list[Any]] = [
        [
            "Nummer",
            "Person",
            "Stelle",
            "Anlass",
            "Status",
            "Geräte",
            "Aufgaben",
            "Erledigt",
            "Angelegt",
            "Übergeben",
            "Tickets",
        ]
    ]
    for entry in entries:
        rows.append(
            [
                entry.number,
                entry.person_name,
                entry.position,
                REASONS.get(entry.reason, entry.reason),
                ISSUE_STATES.get(entry.state, entry.state),
                entry.items,
                entry.tasks,
                entry.tasks_done,
                entry.created_at,
                entry.handed_at,
                ", ".join(entry.tickets),
            ]
        )
    return _send(
        db,
        user,
        action="bestand.ausgaben_exportiert",
        object_type="ausgabe",
        sheet="Ausgaben",
        filename="ausgaben.xlsx",
        rows=rows,
    )


@router.post("/loans/export")
def export_loans(body: LoansExportIn, user: Reader, db: DbDep) -> Response:
    """Verleihe als Excel-Datei."""
    entries, _ = arranged_loans(
        filtered_loans(db, body.state, body.q, body.ticket), body.sort, body.group
    )
    entries = _pick(entries, body.ids, lambda entry: entry.id)
    rows: list[list[Any]] = [
        [
            "Nummer",
            "Person",
            "Ausgegeben",
            "Fällig",
            "Zurück",
            "Status",
            "Geräte",
            "Noch offen",
            "Tickets",
        ]
    ]
    for entry in entries:
        rows.append(
            [
                entry.number,
                entry.person_name,
                entry.issued_on,
                entry.due_on,
                entry.returned_on,
                LOAN_STATES.get(entry.state, entry.state),
                entry.items,
                entry.items_open,
                ", ".join(entry.tickets),
            ]
        )
    return _send(
        db,
        user,
        action="bestand.verleihe_exportiert",
        object_type="verleih",
        sheet="Verleih",
        filename="verleih.xlsx",
        rows=rows,
    )


@router.post("/returns/export")
def export_returns(body: ReturnsExportIn, user: Reader, db: DbDep) -> Response:
    """Rückgaben als Excel-Datei."""
    entries, _ = arranged_returns(
        filtered_returns(db, body.state, body.q, body.ticket), body.sort, body.group
    )
    entries = _pick(entries, body.ids, lambda entry: entry.id)
    rows: list[list[Any]] = [
        [
            "Nummer",
            "Person",
            "Anlass",
            "Status",
            "Geräte",
            "Zurück",
            "Fehlen",
            "Angelegt",
            "Abgeschlossen",
            "Tickets",
        ]
    ]
    for entry in entries:
        rows.append(
            [
                entry.number,
                entry.person_name,
                RETURN_REASONS.get(entry.reason, entry.reason),
                RETURN_STATES.get(entry.state, entry.state),
                entry.items,
                entry.items_back,
                entry.items_missing,
                entry.created_at,
                entry.closed_at,
                ", ".join(entry.tickets),
            ]
        )
    return _send(
        db,
        user,
        action="bestand.rueckgaben_exportiert",
        object_type="rueckgabe",
        sheet="Rückgaben",
        filename="rueckgaben.xlsx",
        rows=rows,
    )
