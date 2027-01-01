"""Prüfprotokolle fester Leitungen lesen: Messberichte mit Datum und Ergebnis.

Ein Protokoll gilt für die ganze Leitung oder für einzelne Nummern. Je Nummer zählt die jüngste
Messung. Hochladen, ändern und ansehen: run_tests_api.py. Messwerte aus dem PDF: report.py.
"""

from collections.abc import Collection
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path

from pydantic import BaseModel
from sqlalchemy import Row, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.people import oid_of, user_oids
from werkbank.modules.projects.evidence import remove_evidence
from werkbank.modules.racks.models import RackRun, RackRunTest


class FiberValues(BaseModel):
    """Messwerte einer Faser"""

    fiber: int
    # Leer: nicht messbar, z. B. bei einer gebrochenen Faser
    length: float | None
    loss: list[float | None]
    passed: bool | None
    hint: str


class FiberReading(FiberValues):
    # Nummer der festen Leitung, zu der die Faser gehört
    no: int


class Readings(BaseModel):
    """Gelesene Messwerte, den Nummern der festen Leitung zugeordnet"""

    device: str
    waves: list[int]
    fibers: list[FiberReading]


class RunTestOut(BaseModel):
    id: int
    measured_on: date
    measured_by: str
    passed: bool
    # Leer: gilt für die ganze Leitung
    numbers: list[int]
    # Nummern mit Mängeln; leer bei „mit Mängeln“: alle, für die es gilt
    faults: list[int]
    readings: Readings | None
    note: str
    filename: str
    created_at: datetime
    created_by: str
    created_by_oid: str | None


@dataclass(frozen=True)
class Tested:
    """Stand der Prüfung einer festen Leitung"""

    tests: int = 0
    # Nummern mit mindestens einem Protokoll
    tested: int = 0
    # Nummern, deren jüngstes Protokoll Mängel nennt
    faults: int = 0
    tested_on: date | None = None


def tests_dir(settings: Settings) -> Path:
    return settings.rack_documents_dir / "pruefprotokolle"


# Am selben Tag zählt das zuletzt hochgeladene
NEWEST = (RackRunTest.measured_on.desc(), RackRunTest.id.desc())


def _rows(db: Session, run_ids: Collection[int]) -> list[RackRunTest]:
    """Neueste Messung zuerst, am selben Tag die zuletzt hochgeladene"""
    return list(
        db.scalars(select(RackRunTest).where(RackRunTest.run_id.in_(run_ids)).order_by(*NEWEST))
    )


def tested_of(db: Session, runs: Collection[RackRun]) -> dict[int, Tested]:
    # Nur die nötigen Spalten: Die Liste zeigt alle festen Leitungen auf einmal
    query = (
        select(
            RackRunTest.run_id,
            RackRunTest.measured_on,
            RackRunTest.passed,
            RackRunTest.numbers,
            RackRunTest.faults,
        )
        .where(RackRunTest.run_id.in_([run.id for run in runs]))
        .order_by(*NEWEST)
    )
    by_run: dict[int, list[Row[int, date, bool, list[int], list[int]]]] = {}
    for row in db.execute(query):
        by_run.setdefault(row.run_id, []).append(row)
    out = {}
    for run in runs:
        rows = by_run.get(run.id, [])
        latest: dict[int, bool] = {}
        for row in rows:
            for no in row.numbers or range(1, run.count + 1):
                latest.setdefault(no, row.passed or (bool(row.faults) and no not in row.faults))
        out[run.id] = Tested(
            tests=len(rows),
            tested=len(latest),
            faults=sum(not passed for passed in latest.values()),
            tested_on=rows[0].measured_on if rows else None,
        )
    return out


def tests_of(db: Session, run_id: int) -> list[RunTestOut]:
    rows = _rows(db, [run_id])
    oids = user_oids(db, [row.created_by_id for row in rows])
    return [
        RunTestOut(
            id=row.id,
            measured_on=row.measured_on,
            measured_by=row.measured_by,
            passed=row.passed,
            numbers=row.numbers,
            faults=row.faults,
            readings=Readings.model_validate(row.readings) if row.readings else None,
            note=row.note,
            filename=row.filename,
            created_at=row.created_at,
            created_by=row.created_by,
            created_by_oid=oid_of(oids, row.created_by_id),
        )
        for row in rows
    ]


def file_keys(db: Session, run_ids: Collection[int]) -> list[str]:
    """Vor dem Löschen fester Leitungen lesen; die Einträge gehen mit ihnen"""
    return list(db.scalars(select(RackRunTest.key).where(RackRunTest.run_id.in_(run_ids))))


def remove_files(settings: Settings, keys: Collection[str]) -> None:
    """Erst nach dem Speichern: Scheitert es, gäbe es sonst Einträge ohne Datei"""
    for key in keys:
        remove_evidence(tests_dir(settings), key)
