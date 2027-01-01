"""Prüfprotokolle fester Leitungen hochladen, ändern, löschen und ansehen.

Wie die Nachweise der Software (software/evidence_api.py): Die Datei ist der Inhalt der Anfrage,
die Angaben stehen URL-kodiert als JSON im Kopf `X-Protokoll`. Die Art wird am Inhalt erkannt.
Ansehen darf, wer „Racks & Kabel“ lesen darf; pflegen, wer eins der beiden Patchfelder pflegt.
"""

import json
from dataclasses import asdict
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any, Literal
from urllib.parse import quote, unquote

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.sessions import CurrentUser
from werkbank.core.uploads import receive_file, still_allowed
from werkbank.modules.network.service import plain_text
from werkbank.modules.projects.evidence import (
    JPEG,
    PDF,
    PNG,
    clean_name,
    detect_type,
    evidence_path,
    remove_evidence,
    store_evidence,
)
from werkbank.modules.racks.common import DbId, Reader, audit, invalid, request_ip
from werkbank.modules.racks.models import RackRun, RackRunTest
from werkbank.modules.racks.poe import PORTS_TEXT, parse_ports, ports_text
from werkbank.modules.racks.report import Report, pair_start
from werkbank.modules.racks.report_read import ReportBusyError, read_pdf
from werkbank.modules.racks.run_tests import FiberReading, FiberValues, Readings, tests_dir
from werkbank.modules.racks.runs import own_run

router = APIRouter(prefix="/api/racks/strecken/{run_id}/protokolle")
FILE_MAX_MB = 20
TESTS_MAX = 200
HEADER_MAX = 8000
GONE = "Dieses Prüfprotokoll gibt es nicht mehr."


class Assignment(BaseModel):
    """Welche Fasern des Protokolls zu welchen Nummern der Leitung gehören"""

    # Fasern, z. B. „1-24“
    fibers: str = Field(min_length=1, max_length=PORTS_TEXT)
    # Nummer der Leitung für die erste Faser
    first: int = Field(default=1, ge=1, le=10_000)
    per_number: Literal[1, 2] = 2


class ReportOut(BaseModel):
    """Was im Protokoll steht, zum Prüfen vor dem Hochladen"""

    device: str
    measured_on: date | None
    measured_by: str
    waves: list[int]
    fibers: list[FiberValues]
    note: str


class TestIn(BaseModel):
    measured_on: date
    measured_by: str = Field(default="", max_length=200)
    passed: bool
    # Nummern, z. B. „1-4, 7“; leer: die ganze Leitung
    numbers: str = Field(default="", max_length=PORTS_TEXT)
    note: str = Field(default="", max_length=500)
    # Nur beim Hochladen: Messwerte aus dem PDF übernehmen. Gelesen werden sie auf dem Server
    assignment: Assignment | None = None

    @field_validator("measured_by")
    @classmethod
    def clean_by(cls, value: str) -> str:
        return plain_text(value, 200)

    @field_validator("note")
    @classmethod
    def clean_note(cls, value: str) -> str:
        return plain_text(value, 500)

    @field_validator("measured_on")
    @classmethod
    def plausible(cls, value: date) -> date:
        # Ein Tag Luft: Der Server rechnet in UTC
        if not date(1990, 1, 1) <= value <= datetime.now(UTC).date() + timedelta(days=1):
            raise ValueError("Das Datum der Messung darf nicht in der Zukunft liegen.")
        return value


def _numbers(run: RackRun, text: str) -> list[int]:
    if not text.strip():
        return []
    try:
        return sorted(parse_ports(text, run.count))
    except ValueError:
        raise invalid(f"Trag Nummern von 1 bis {run.count} ein, z. B. „1-4, 7“.") from None


def _fill(row: RackRunTest, run: RackRun, body: TestIn) -> None:
    row.measured_on = body.measured_on
    row.measured_by = body.measured_by
    row.note = body.note
    if row.readings is None:
        row.passed = body.passed
        row.numbers = _numbers(run, body.numbers)
        return
    # Mit Messwerten stehen die Nummern fest und, wo das Messgerät eins nennt, das Ergebnis
    fibers = Readings.model_validate(row.readings).fibers
    row.numbers = sorted({entry.no for entry in fibers})
    # Wo das Messgerät nichts Eindeutiges sagt, gilt die Wahl der Person
    bad = (False,) if body.passed else (False, None)
    row.faults = sorted({entry.no for entry in fibers if entry.passed in bad})
    row.passed = not row.faults


def _read(db: Session, data: bytes) -> Report | None:
    """Das Lesen kann dauern: vorher die Verbindung zur Datenbank und ihre Sperren zurückgeben"""
    db.close()
    if not data.startswith(b"%PDF-"):
        return None
    try:
        return read_pdf(data)
    except ReportBusyError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Gerade werden andere Prüfprotokolle gelesen. Versuch es gleich noch einmal.",
            headers={"Retry-After": "5"},
        ) from None


def _readings(run: RackRun, report: Report | None, wanted: Assignment) -> Readings:
    """Die gewählten Fasern auf die Nummern der Leitung verteilt. Fehlt eine dazwischen, bleibt ihr
    Platz frei: Sonst rückten alle folgenden auf die falsche Nummer."""
    found = {entry.fiber: entry for entry in report.fibers} if report else {}
    if report is None or not found:
        raise invalid("Aus dieser Datei lassen sich keine Messwerte lesen.")
    try:
        chosen = sorted(parse_ports(wanted.fibers, max(found)))
    except ValueError:
        chosen = []
    if not chosen or not found.keys() >= set(chosen):
        raise invalid(f"Trag Fasern aus dem Protokoll ein, es hat {ports_text(found)}.")
    # Ein Paar beginnt bei einer ungeraden Faser, auch wenn gerade sie fehlt
    start = pair_start(chosen[0]) if wanted.per_number == 2 else chosen[0]

    def no_of(fiber: int) -> int:
        return wanted.first + (fiber - start) // wanted.per_number

    if no_of(chosen[-1]) > run.count:
        raise invalid(f"{run.name} hat nur {run.count} Nummern, das sind zu viele Fasern.")
    return Readings(
        device=report.device,
        waves=report.waves,
        fibers=[FiberReading(no=no_of(fiber), **asdict(found[fiber])) for fiber in chosen],
    )


def _facts(row: RackRunTest) -> dict[str, Any]:
    return {
        "gemessen_am": row.measured_on.isoformat(),
        "bestanden": row.passed,
        "nummern": ports_text(row.numbers) or "alle",
        **({"nummern_mit_maengeln": ports_text(row.faults)} if row.faults else {}),
    }


def _audit(
    db: Session,
    request: Request,
    user: CurrentUser,
    action: str,
    run: RackRun,
    row: RackRunTest,
    **more: Any,
) -> None:
    details = {"strecke": run.name, "protokoll": row.id, **_facts(row), **more}
    ip = request_ip(request)
    audit(db, user, ip, f"rack_protokoll.{action}", "rack_strecke", run.id, details)


def _test(db: Session, run_id: int, test_id: int) -> RackRunTest:
    row = db.get(RackRunTest, test_id, populate_existing=True)
    if row is None or row.run_id != run_id:
        raise HTTPException(status_code=404, detail=GONE)
    return row


@router.post("/lesen")
async def read_report_file(
    request: Request, run_id: DbId, user: Reader, db: DbDep
) -> ReportOut | None:
    """Liest Datum, Firma und Messwerte aus dem PDF und speichert nichts. Leer: nicht lesbar"""

    def save(_run: RackRun, data: bytes) -> ReportOut | None:
        report = _read(db, data)
        if report is None:
            return None
        found = asdict(report)
        return ReportOut(**{**found, "measured_by": plain_text(report.measured_by, 200)})

    return await receive_file(
        request,
        db,
        user,
        load=lambda: own_run(db, user, run_id)[0],
        save=save,
        max_bytes=FILE_MAX_MB * 1024 * 1024,
    )


@router.post("", status_code=status.HTTP_201_CREATED)
async def upload_test(
    request: Request, run_id: DbId, user: Reader, db: DbDep, settings: SettingsDep
) -> dict[str, int]:
    raw = request.headers.get("x-protokoll", "")
    try:
        if not raw or len(raw) > HEADER_MAX:
            raise ValueError
        body = TestIn.model_validate(json.loads(unquote(raw)))
    except (ValueError, ValidationError) as error:
        raise invalid("Die Angaben zum Prüfprotokoll sind unvollständig.") from error
    # Noch kodiert: `clean_name` löst es auf
    filename = request.headers.get("x-dateiname", "")[:1200]

    def load() -> RackRun:
        run, _ = own_run(db, user, run_id)
        _numbers(run, body.numbers)
        found = select(func.count()).select_from(RackRunTest).where(RackRunTest.run_id == run.id)
        if (db.scalar(found) or 0) >= TESTS_MAX:
            raise invalid(f"Eine feste Leitung hat höchstens {TESTS_MAX} Prüfprotokolle.")
        return run

    def save(run: RackRun, data: bytes) -> dict[str, int]:
        content_type = detect_type(data, filename)
        if content_type not in (PDF, PNG, JPEG):
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="Erlaubt sind PDF, PNG und JPG.",
            )
        readings = None
        if body.assignment:
            report = _read(db, data)
            # Das Lesen hat gedauert: Sitzung und Rechte können sich geändert haben
            still_allowed(request, db, user)
            run = load()
            readings = _readings(run, report, body.assignment)
        key = store_evidence(tests_dir(settings), data)
        try:
            row = RackRunTest(
                run_id=run.id,
                filename=clean_name(filename, content_type),
                key=key,
                size=len(data),
                content_type=content_type,
                created_by=user.display_name[:200],
                created_by_id=user.user_id,
                readings=readings.model_dump() if readings else None,
            )
            _fill(row, run, body)
            db.add(row)
            db.flush()
            _audit(db, request, user, "hochgeladen", run, row)
            db.commit()
        except Exception:
            remove_evidence(tests_dir(settings), key)
            raise
        return {"id": row.id}

    return await receive_file(
        request, db, user, load=load, save=save, max_bytes=FILE_MAX_MB * 1024 * 1024
    )


@router.put("/{test_id}")
def update_test(
    request: Request, run_id: DbId, test_id: DbId, body: TestIn, user: Reader, db: DbDep
) -> dict[str, int]:
    run, _ = own_run(db, user, run_id)
    row = _test(db, run.id, test_id)
    before, texts = _facts(row), {"gemessen_von": row.measured_by, "notiz": row.note}
    _fill(row, run, body)
    # Namen und Notizen gehören nicht ins Audit-Log: nur, dass sie sich geändert haben
    now = {"gemessen_von": row.measured_by, "notiz": row.note}
    changed = [key for key, text in now.items() if text != texts[key]]
    if before != _facts(row) or changed:
        more = {"vorher": before, "texte_geaendert": changed}
        _audit(db, request, user, "geaendert", run, row, **more)
        db.commit()
    return {"id": row.id}


@router.delete("/{test_id}")
def delete_test(
    request: Request, run_id: DbId, test_id: DbId, user: Reader, db: DbDep, settings: SettingsDep
) -> dict[str, bool]:
    run, _ = own_run(db, user, run_id)
    row = _test(db, run.id, test_id)
    key = row.key
    _audit(db, request, user, "geloescht", run, row)
    db.delete(row)
    db.commit()
    remove_evidence(tests_dir(settings), key)
    return {"deleted": True}


@router.get("/{test_id}/datei")
def read_file(
    request: Request,
    run_id: DbId,
    test_id: DbId,
    user: Reader,
    db: DbDep,
    settings: SettingsDep,
    view: Annotated[bool, Query()] = False,
) -> Response:
    """Herunterladen; mit `view` im Browser ansehen"""
    row = _test(db, run_id, test_id)
    path = evidence_path(tests_dir(settings), row.key)
    try:
        # Vor dem Audit gelesen: Löscht sie jemand gerade, ist sie nicht „angesehen“
        data = path.read_bytes() if path else None
    except FileNotFoundError:
        data = None
    if data is None:
        raise HTTPException(status_code=404, detail="Die Datei fehlt auf dem Server.")
    shown = "inline" if view else "attachment"
    headers = {
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
        "Content-Disposition": f"{shown}; filename*=utf-8''{quote(row.filename, safe='')}",
    }
    if view:
        # PDF ohne Sandbox, sonst zeigt der Browser seine PDF-Ansicht nicht
        headers["Content-Security-Policy"] = (
            "default-src 'none'; object-src 'self'; frame-ancestors 'none'"
            if row.content_type == PDF
            else "default-src 'none'; sandbox"
        )
    run = db.get_one(RackRun, run_id)
    _audit(db, request, user, "angesehen" if view else "geladen", run, row)
    db.commit()
    kind = row.content_type if view or row.content_type == PDF else "application/octet-stream"
    return Response(data, media_type=kind, headers=headers)
