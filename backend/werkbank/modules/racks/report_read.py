"""Prüfprotokolle (PDF) in einem eigenen Prozess mit Grenzen für Zeit und Speicher lesen.

Fremde Dateien gelten als feindlich. Der Prozess (``report_read_child.py``) bekommt die Datei über
die Standardeingabe, keine Umgebung, kann beim Lesen keine Datei und keine Verbindung öffnen und
antwortet mit JSON.
"""

import json
import logging
import subprocess
import sys
from dataclasses import asdict
from pathlib import Path
from threading import BoundedSemaphore

from werkbank.modules.racks.report import Fiber, Report

log = logging.getLogger(__name__)

HERE = Path(__file__).parent
# Rechenzeit; 192 Seiten brauchen deutlich unter einer Sekunde
CPU_SECONDS = 6
# Uhrzeit, großzügig für einen ausgelasteten Rechner
WALL_SECONDS = 15
MEMORY_BYTES = 384 * 1024 * 1024
PAGES_MAX = 1500
# Mehr Text hat kein Messbericht
TEXT_MAX = 8_000_000
OUTPUT_MAX = 1_000_000
# Der Web-Dienst hat 1 GB für alles: eine Datei nach der anderen
_TURN = BoundedSemaphore(1)
# Wer wartet, belegt einen Arbeitsfaden des Dienstes: nur kurz, dann lieber „gleich noch einmal“
TURN_SECONDS = 2


class ReportBusyError(Exception):
    """Gerade werden schon andere Protokolle gelesen."""


def read_pdf(data: bytes) -> Report | None:
    """None: kein bekanntes oder kein lesbares Protokoll"""
    if not _TURN.acquire(timeout=TURN_SECONDS):
        raise ReportBusyError
    try:
        # Feste Argumente, keine Shell, leere Umgebung
        done = subprocess.run(  # noqa: S603
            [
                sys.executable,
                "-I",
                str(HERE / "report_read_child.py"),
                *(str(limit) for limit in (CPU_SECONDS, MEMORY_BYTES, PAGES_MAX, TEXT_MAX)),
            ],
            input=data,
            env={},
            capture_output=True,
            timeout=WALL_SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired:
        log.warning("Prüfprotokoll nicht gelesen: Zeit abgelaufen")
        return None
    finally:
        _TURN.release()
    if done.returncode != 0 or len(done.stdout) > OUTPUT_MAX:
        log.warning("Prüfprotokoll nicht gelesen (Code %s)", done.returncode)
        return None
    found = json.loads(done.stdout)
    if found is None:
        return None
    return Report(**{**found, "fibers": [Fiber(**fiber) for fiber in found["fibers"]]})


def pack(report: Report | None) -> bytes:
    return json.dumps(asdict(report) if report else None).encode()
