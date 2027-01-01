"""Messwerte aus dem Text eines LWL-Prüfprotokolls (OTDR) lesen.

Jeder Hersteller hat sein eigenes Blatt. Gelesen wird nur, was eindeutig dasteht: Ein Ergebnis,
das nur als Bild im Protokoll ist, bleibt offen, und nach einer Norm bewertet die Werkbank nichts.
Der Text kommt Seite für Seite aus report_read.py.
"""

import re
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import datetime
from statistics import median

FIBERS_MAX = 600
LENGTH_MAX = 200_000
LOSS_MAX = 100
NO_FIBERS = "Die Fasern stehen in diesem Protokoll nicht eindeutig."
SEVERAL = "Das Protokoll enthält mehrere Kabel, die Messwerte sind deshalb nicht übernommen."
BOTH_SIDES = "Gemessen von beiden Seiten, hier steht je Faser der höhere Wert."


@dataclass(frozen=True)
class Trace:
    """Eine Messung: eine Faser, eine Wellenlänge, von einem Ende aus"""

    cable: str
    fiber: int
    wave: int
    side: str
    at: datetime
    length: float
    loss: float | None
    # None: steht nicht als Text im Protokoll
    passed: bool | None
    hint: str = ""


@dataclass(frozen=True)
class Fiber:
    fiber: int
    # Meter
    length: float
    # Dämpfung in dB, je Wellenlänge; None: nicht gemessen
    loss: list[float | None]
    passed: bool | None
    hint: str


@dataclass(frozen=True)
class Report:
    device: str
    measured_on: str | None
    measured_by: str = ""
    waves: list[int] = field(default_factory=list)
    fibers: list[Fiber] = field(default_factory=list)
    note: str = ""


def _number(text: str) -> float:
    return float(text.replace(",", "."))


def _find(pattern: str, page: str) -> str:
    found = re.search(pattern, page, re.MULTILINE)
    return found[1].strip() if found else ""


def _moment(day: str, time: str) -> datetime | None:
    """„30.07.2024“ oder „30/07/2024“, dazu „09:00“ oder „09:00:44“"""
    try:
        first, second, year = (int(part) for part in re.split(r"[./]", day))
        # Steht der Tag hinten, kann der Monat nur vorn stehen
        month, date = (first, second) if second > 12 else (second, first)
        hour, minute, second_of = (int(part) for part in f"{time}:0".split(":")[:3])
        return datetime(year, month, date, hour, minute, second_of)
    except ValueError:
        return None


DAY, TIME = r"\d{1,2}[./]\d{1,2}[./]\d{4}", r"\d{1,2}:\d{2}(?::\d{2})?"
NUM = r"-?\d{1,7}(?:[.,]\d{1,5})?"


# --- EXFO ------------------------------------------------------------------------------------


def _exfo(page: str) -> Iterator[Trace]:
    """Je Faser und Wellenlänge ein Bericht; die Messwerte stehen auf seiner ersten Seite."""
    head = re.search(r"^OTDR-Bericht \((\d{3,4}) nm[^\n]*?\)\)?[ \t]*([^\n]*)$", page, re.MULTILINE)
    length = re.search(rf"Span length: ({NUM}) (km|m)\b", page)
    fiber = re.search(r"Faserkennung: [^\n]*?(\d{1,4})$", page, re.MULTILINE)
    at = _moment(_find(rf"Testdatum: ({DAY})", page), _find(rf"Testzeit: ({TIME})", page) or "0:00")
    if not (head and length and fiber and at):
        return
    loss = re.search(rf"Span loss: ({NUM}) dB", page)
    yield Trace(
        cable=_find(r"Kabelbezeichnung: ([^\n]*?) Faserkennung", page),
        fiber=int(fiber[1]),
        wave=int(head[1]),
        side="",
        at=at,
        length=_number(length[1]) * (1000 if length[2] == "km" else 1),
        loss=_number(loss[1]) if loss else None,
        passed=_exfo_result(head[2]),
    )


def _exfo_result(text: str) -> bool | None:
    if re.fullmatch(r"Best\.|Bestanden", text.strip()):
        return True
    return False if re.match(r"nicht|fehl|fail", text.strip(), re.IGNORECASE) else None


# --- Fluke LinkWare --------------------------------------------------------------------------

RESULTS = {"ERFOLGREICH": True, "BESTANDEN": True, "FEHLGESCHLAGEN": False}


def _fluke(page: str) -> Iterator[Trace]:
    """Je Faser eine Seite mit der Tabelle; die Seite mit der Zeichnung davor zählt nicht."""
    head = re.search(
        r"Kabelkennung: ([^\n]{1,200}?) Testzusammenfassung: (\w+)[^\n]*\n"
        rf"Datum/Uhrzeit: ({DAY}) ({TIME})",
        page,
    )
    table = page.partition("\nMessungen ")
    length = re.search(rf"^Gesamt Länge \(m\) ({NUM})", table[2], re.MULTILINE)
    waves = re.findall(r"\b(\d{3,4}) nm\b", table[0].rpartition("\n")[2])
    if not (head and length and waves):
        return
    at, name = _moment(head[3], head[4]), _fluke_name(head[1])
    if at is None or name is None:
        return
    losses = _find(r"^Gesamt Dämpfung \(dB\) ([^\n]*)$", table[2]).split()
    side = _find(r"^OTDR (\w+ ?[12]) \w+$", page)
    for index, wave in enumerate(waves):
        value = losses[index] if index < len(losses) else ""
        yield Trace(
            cable=name[0],
            fiber=name[1],
            wave=int(wave),
            side=side,
            at=at,
            length=_number(length[1]),
            loss=_number(value) if re.fullmatch(NUM, value) else None,
            passed=RESULTS.get(head[2].upper()),
            hint=_fluke_hint(table[2]),
        )


def _fluke_name(text: str) -> tuple[str, int] | None:
    """Kabel und Faser aus der frei vergebenen Kennung: „… Faser 03“ oder die Zahl am Ende"""
    found = re.search(r"\b(?:Faser|Fiber|Fibre)[ :.#-]*(\d{1,4})\b", text, re.IGNORECASE)
    found = found or re.search(r"(?<!\d)(\d{1,4})$", text)
    return (text[: found.start()].strip(), int(found[1])) if found else None


def _fluke_hint(table: str) -> str:
    """Die schwerste durchgefallene Stelle; hinter ihren Werten steht ein „f“"""
    worst: tuple[float, str] | None = None
    place = ""
    for line in table.splitlines()[:2000]:
        event = re.match(rf"({NUM}) m \w", line)
        if event:
            place = f"{_number(event[1]):.1f} m".replace(".", ",")
        failed = [_number(value) for value in re.findall(rf"({NUM}) f\b", line)]
        if not failed or not place:
            continue
        if line.startswith("Dämpfung (dB)"):
            loss = max(failed)
            found = (loss, f"{loss:.1f} dB Verlust bei ".replace(".", ",") + place)
        else:
            found = (-1.0, f"Reflexion bei {place}")
        if worst is None or found[0] > worst[0]:
            worst = found
    return worst[1] if worst else ""


# --- AFL/Noyes -------------------------------------------------------------------------------


def _afl(page: str) -> Iterator[Trace]:
    """Je Faser und Ende eine Seite, die Wellenlängen nebeneinander. Das Ergebnis ist ein Bild."""
    fiber = re.search(r"^Fiber Number: (\d{1,4})\b", page, re.MULTILINE)
    when = re.search(rf"^Test Date: ({DAY}) ({TIME})", page, re.MULTILINE)
    at = _moment(when[1], when[2]) if when else None
    lengths = re.findall(rf"Link Length: ({NUM}) m\b", page)
    losses = re.findall(rf"Link Loss: ({NUM}|--) ?(?:dB)?", page)
    waves = re.findall(r"^(\d{3,4})nm$", page, re.MULTILINE)
    if not (fiber and at and waves and len(waves) == len(lengths) == len(losses)):
        return
    cable = _find(r"^Cable ID: ([^\n]*?) End 1:", page)
    for wave, length, loss in zip(waves, lengths, losses, strict=True):
        yield Trace(
            cable=cable,
            fiber=int(fiber[1]),
            wave=int(wave),
            side=_find(r"OTDR Located At: ([^\n]*)$", page),
            at=at,
            length=_number(length),
            loss=None if loss == "--" else _number(loss),
            passed=None,
        )


# --- Zusammenführen --------------------------------------------------------------------------


@dataclass(frozen=True)
class Maker:
    device: str
    mark: str
    traces: Callable[[str], Iterator[Trace]]
    company: str


MAKERS = (
    Maker("EXFO", r"^OTDR-Bericht \(\d{3,4} nm", _exfo, r" Firma: ([^\n]*)$"),
    Maker("Fluke LinkWare", r"^LinkWare. PC Version|^Kabelkennung Übersicht", _fluke, r"(?!)"),
    Maker("AFL/Noyes", r"^Cable Information:$", _afl, r" Company Name: ([^\n]*)$"),
)
# Nur das Datum: Ein Ergebnis nennen diese Protokolle nicht, und die Länge enthält die Vorlauffaser
DATE_ONLY = (
    ("Yokogawa", r"^Yokogawa Meters"),
    ("HP/Agilent", r"^HP OTDR-Toolkit$"),
)


def _values(trace: Trace) -> bool:
    return (
        0 < trace.fiber <= 9999
        and 0 < trace.length <= LENGTH_MAX
        and (trace.loss is None or abs(trace.loss) <= LOSS_MAX)
    )


def _merge(traces: list[Trace]) -> tuple[list[int], list[Fiber], str]:
    """Je Faser eine Zeile. Zählt: bei Wiederholung die jüngste Messung, von beiden Seiten der
    höhere Verlust und bei mehreren Längen die, die am stärksten abweicht (sie soll auffallen)."""
    latest: dict[tuple[int, int, str], Trace] = {}
    for trace in sorted(traces, key=lambda entry: entry.at):
        latest[trace.fiber, trace.wave, trace.side] = trace
    kept = list(latest.values())
    waves = sorted({trace.wave for trace in kept})
    usual = median(trace.length for trace in kept)
    fibers = []
    for number in sorted({trace.fiber for trace in kept}):
        own = [trace for trace in kept if trace.fiber == number]
        passed = [trace.passed for trace in own]
        losses = [[t.loss for t in own if t.wave == w and t.loss is not None] for w in waves]
        fibers.append(
            Fiber(
                fiber=number,
                length=round(max((t.length for t in own), key=lambda x: abs(x - usual)), 1),
                loss=[round(max(values), 2) if values else None for values in losses],
                passed=False if False in passed else None if None in passed else True,
                hint=next((trace.hint for trace in own if trace.hint), ""),
            )
        )
    sides = {trace.side for trace in kept}
    return waves, fibers, BOTH_SIDES if len(sides) > 1 else ""


def _date_only(pages: list[str]) -> Report | None:
    for device, mark in DATE_ONLY:
        if any(re.search(mark, page, re.MULTILINE) for page in pages[:3]):
            # Gedruckt wird nach dem Messen, der früheste Zeitpunkt ist also die Messung
            found = re.findall(rf"({DAY}) ({TIME})", "\n".join(pages[:3]))
            moments = [at for at in (_moment(*pair) for pair in found) if at]
            return Report(device, min(moments).date().isoformat() if moments else None)
    return None


def read_report(pages: list[str]) -> Report | None:
    """None: kein bekanntes Protokoll"""
    for maker in MAKERS:
        if not any(re.search(maker.mark, page, re.MULTILINE) for page in pages[:3]):
            continue
        traces = [trace for page in pages for trace in maker.traces(page)]
        company = next(filter(None, (_find(maker.company, page) for page in pages[:3])), "")
        day = max(trace.at for trace in traces).date().isoformat() if traces else None
        base = Report(maker.device, day, company)
        good = bool(traces) and all(_values(trace) for trace in traces)
        if not good or len({trace.fiber for trace in traces}) > FIBERS_MAX:
            return Report(base.device, day, company, note=NO_FIBERS)
        if len({trace.cable for trace in traces}) > 1:
            return Report(base.device, day, company, note=SEVERAL)
        waves, fibers, note = _merge(traces)
        return Report(base.device, day, company, waves, fibers, note)
    return _date_only(pages)
