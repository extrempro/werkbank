"""Messwerte aus dem Text eines LWL-Prüfprotokolls (OTDR) lesen.

Jeder Hersteller hat sein eigenes Blatt. Gelesen wird nur, was eindeutig dasteht: Ein Ergebnis,
das nur als Bild im Protokoll ist, bleibt offen, und nach einer Norm bewertet die Werkbank nichts.
Der Text kommt Seite für Seite aus report_read.py.
"""

import re
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field, replace
from datetime import datetime
from statistics import median

FIBERS_MAX = 600
LENGTH_MAX = 200_000
LOSS_MAX = 100
WAVES_MAX = 8
# Längere Zeilen hat kein Protokoll; die Muster unten bleiben damit schnell
LINE_MAX = 1000
NO_FIBERS = "Die Fasern stehen in diesem Protokoll nicht eindeutig."
SEVERAL = "Das Protokoll enthält mehrere Kabel, die Messwerte sind deshalb nicht übernommen."
BOTH_SIDES = "Gemessen von beiden Seiten, hier steht je Faser der höhere Wert."
REPEATED = "mehrmals gemessen, mit verschiedenem Ergebnis"


class UnclearError(Exception):
    """Eine Messung, von der nicht klar ist, zu welcher Faser sie gehört: dann gilt keine."""


@dataclass(frozen=True)
class Trace:
    """Eine Messung: eine Faser, eine Wellenlänge, von einem Ende aus"""

    cable: str
    fiber: int
    # 0: steht nicht da
    wave: int
    side: str
    at: datetime
    # None: nicht messbar, z. B. bei einer gebrochenen Faser
    length: float | None
    loss: float | None
    # None: steht nicht als Text im Protokoll
    passed: bool | None
    hint: str = ""


@dataclass(frozen=True)
class Fiber:
    fiber: int
    # Meter; None: steht nicht im Protokoll
    length: float | None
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
        date, month, year = (int(part) for part in re.split(r"[./]", day))
        hour, minute, second_of = (int(part) for part in f"{time}:0".split(":")[:3])
        return datetime(year, month, date, hour, minute, second_of)
    except ValueError:
        return None


DAY, TIME = r"\d{1,2}[./]\d{1,2}[./]\d{4}", r"\d{1,2}:\d{2}(?::\d{2})?"
NUM = r"-?\d{1,7}(?:[.,]\d{1,5})?"


# --- EXFO ------------------------------------------------------------------------------------


def _exfo(pages: list[str]) -> Iterator[Trace]:
    """Je Faser und Wellenlänge ein Bericht; die Messwerte stehen auf seiner ersten Seite."""
    last: Trace | None = None
    for page in pages:
        head = re.search(
            r"^OTDR-Bericht \((\d{3,4}) nm[^\n]*?\)\)?[ \t]*([^\n]*)$", page, re.MULTILINE
        )
        if not head:
            if "Faserkennung:" in page or re.search(r"^OTDR-Bericht", page, re.MULTILINE):
                raise UnclearError
            continue
        if "Faserkennung:" in page:
            if last:
                yield last
            last = _exfo_trace(page, int(head[1]), _exfo_result(head[2]))
        elif _exfo_result(head[2]) is False:
            # Ein weiteres Blatt zur selben Messung
            if last is None:
                raise UnclearError
            last = replace(last, passed=False)
    if last:
        yield last


def _exfo_trace(page: str, wave: int, passed: bool | None) -> Trace:
    fiber = re.search(r"Faserkennung: [^\n]*?(\d{1,4})$", page, re.MULTILINE)
    at = _moment(_find(rf"Testdatum: ({DAY})", page), _find(rf"Testzeit: ({TIME})", page) or "0:00")
    if not (fiber and at):
        raise UnclearError
    length = re.search(rf"Span length: ({NUM}) (km|m)\b", page)
    loss = re.search(rf"Span loss: ({NUM}) dB", page)
    return Trace(
        cable=_find(r"Kabelbezeichnung: ([^\n]*?) Faserkennung", page),
        fiber=int(fiber[1]),
        wave=wave,
        side="",
        at=at,
        length=_number(length[1]) * (1000 if length[2] == "km" else 1) if length else None,
        loss=_number(loss[1]) if loss else None,
        passed=passed,
    )


def _exfo_result(text: str) -> bool | None:
    if re.fullmatch(r"Best\.|Bestanden", text.strip()):
        return True
    return False if re.match(r"nicht|fehl|fail", text.strip(), re.IGNORECASE) else None


# --- Fluke LinkWare --------------------------------------------------------------------------

RESULTS = {"ERFOLGREICH": True, "BESTANDEN": True, "FEHLGESCHLAGEN": False}


def _fluke(pages: list[str]) -> Iterator[Trace]:
    """Je Faser eine Seite mit der Tabelle, davor eine mit der Zeichnung und demselben Kopf."""
    # Köpfe, zu denen noch keine Tabelle kam
    heads: dict[tuple[str, int, datetime], Trace] = {}
    measured: set[tuple[str, int, datetime]] = set()
    for page in pages:
        head = re.search(
            r"Kabelkennung: ([^\n]{1,200}?) Testzusammenfassung: (\w+)[^\n]*\n"
            rf"Datum/Uhrzeit: ({DAY}) ({TIME})",
            page,
        )
        if not head:
            if "Testzusammenfassung:" in page:
                raise UnclearError
            continue
        at, name = _moment(head[3], head[4]), _fluke_name(head[1])
        if at is None or name is None:
            raise UnclearError
        side = _find(r"^OTDR (\w+ ?[12]) \w+$", page)
        passed = RESULTS.get(head[2].upper())
        base = Trace(name[0], name[1], 0, side, at, None, None, passed)
        found = _fluke_table(page, base)
        key = (*name, at)
        if found:
            measured.add(key)
            yield from found
        elif key not in heads or passed is False:
            heads[key] = base
    yield from (base for key, base in heads.items() if key not in measured)


def _fluke_table(page: str, base: Trace) -> list[Trace]:
    before, _, table = page.partition("\nMessungen ")
    length = re.search(rf"^Gesamt Länge \(m\) ({NUM})", table, re.MULTILINE)
    waves = re.findall(r"\b(\d{3,4}) nm\b", before.rpartition("\n")[2])[: WAVES_MAX + 1]
    if not table or not waves:
        return []
    # „f“ steht hinter einem durchgefallenen Wert. Mit Grenzwerten stehen doppelt so viele da
    line = _find(r"^Gesamt Dämpfung \(dB\) ([^\n]*)$", table)
    losses = [value for value in line.split() if value.lower() != "f"]
    if len(losses) == 2 * len(waves):
        losses = losses[::2]
    if len(losses) != len(waves):
        losses = [""] * len(waves)
    hint = _fluke_hint(table)
    return [
        replace(
            base,
            wave=int(wave),
            length=_number(length[1]) if length else None,
            loss=_number(value) if re.fullmatch(NUM, value) else None,
            hint=hint,
        )
        for wave, value in zip(waves, losses, strict=True)
    ]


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


def _afl(pages: list[str]) -> Iterator[Trace]:
    """Je Faser und Ende eine Seite, die Wellenlängen nebeneinander. Das Ergebnis ist ein Bild."""
    for page in pages:
        if not re.search(r"^Cable Information:$|^Fiber Number:", page, re.MULTILINE):
            continue
        fiber = re.search(r"^Fiber Number: (\d{1,4})\b", page, re.MULTILINE)
        when = re.search(rf"^Test Date: ({DAY}) ({TIME})", page, re.MULTILINE)
        at = _moment(when[1], when[2]) if when else None
        if not (fiber and at):
            raise UnclearError
        base = Trace(
            cable=_find(r"^Cable ID: ([^\n]*?) End 1:", page),
            fiber=int(fiber[1]),
            wave=0,
            side=_find(r"OTDR Located At: ([^\n]*)$", page),
            at=at,
            length=None,
            loss=None,
            passed=None,
        )
        lengths = re.findall(rf"Link Length: ({NUM}) m\b", page)
        losses = re.findall(rf"Link Loss: ({NUM}|--) ?(?:dB)?", page)
        waves = re.findall(r"^(\d{3,4})nm$", page, re.MULTILINE)
        if not waves or not len(waves) == len(lengths) == len(losses):
            yield base
            continue
        for wave, length, loss in zip(waves, lengths, losses, strict=True):
            value = None if loss == "--" else _number(loss)
            yield replace(base, wave=int(wave), length=_number(length), loss=value)


# --- Zusammenführen --------------------------------------------------------------------------


@dataclass(frozen=True)
class Maker:
    device: str
    mark: str
    traces: Callable[[list[str]], Iterator[Trace]]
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
        and (trace.length is None or 0 < trace.length <= LENGTH_MAX)
        and (trace.loss is None or abs(trace.loss) <= LOSS_MAX)
    )


def pair_start(fiber: int) -> int:
    """Erste Faser des Paars: 1 und 2 gehören zusammen, 3 und 4, …"""
    return fiber - (fiber - 1) % 2


def _result(own: list[Trace], kept: list[Trace], waves: set[int]) -> bool | None:
    """Bestanden nur, wenn jede Messung bestanden und vollständig ist. Widersprechen sich frühere
    und spätere, bleibt es offen: Ob nachgebessert oder nur andersherum gemessen wurde, steht
    nicht da."""
    if any(trace.passed is False for trace in kept):
        return False
    complete = waves == {trace.wave for trace in kept} and all(t.length is not None for t in kept)
    return True if complete and all(trace.passed for trace in own) else None


def _merge(traces: list[Trace]) -> tuple[list[int], list[Fiber], str]:
    """Je Faser eine Zeile. Zählt: bei Wiederholung die jüngste Messung, von beiden Seiten der
    höhere Verlust und bei mehreren Längen die, die am stärksten abweicht (sie soll auffallen)."""
    newest: dict[tuple[int, int, str], datetime] = {}
    for trace in traces:
        key = (trace.fiber, trace.wave, trace.side)
        newest[key] = max(newest.get(key, trace.at), trace.at)
    by_fiber: dict[int, list[Trace]] = {}
    for trace in traces:
        by_fiber.setdefault(trace.fiber, []).append(trace)
    waves = sorted({trace.wave for trace in traces} - {0})
    usual = median([trace.length for trace in traces if trace.length is not None] or [0])
    fibers = []
    for number, own in sorted(by_fiber.items()):
        # Zur selben Zeit: Reihenfolge unklar, dann zählen beide
        kept = [t for t in own if t.at == newest[t.fiber, t.wave, t.side]]
        losses = [[t.loss for t in kept if t.wave == w and t.loss is not None] for w in waves]
        lengths = [trace.length for trace in kept if trace.length is not None]
        passed = _result(own, kept, set(waves))
        hint = next((trace.hint for trace in kept if trace.hint), "")
        if passed is None and any(trace.passed is False for trace in own):
            hint = REPEATED
        fibers.append(
            Fiber(
                fiber=number,
                length=round(max(lengths, key=lambda x: abs(x - usual)), 1) if lengths else None,
                loss=[round(max(values), 2) if values else None for values in losses],
                passed=passed,
                hint=hint,
            )
        )
    notes = [BOTH_SIDES] if len({trace.side for trace in traces}) > 1 else []
    missing = sorted(set(range(pair_start(fibers[0].fiber), fibers[-1].fiber)) - by_fiber.keys())
    if missing:
        many = ", ".join(str(number) for number in missing[:10])
        notes.append(f"Im Protokoll fehlen Fasern: {many}{' …' if len(missing) > 10 else ''}.")
    return waves, fibers, " ".join(notes)


def _date_only(pages: list[str]) -> Report | None:
    for device, mark in DATE_ONLY:
        if any(re.search(mark, page, re.MULTILINE) for page in pages[:3]):
            # Gedruckt wird nach dem Messen, der früheste Zeitpunkt ist also die Messung
            found = re.findall(rf"({DAY}) ({TIME})", "\n".join(pages[:3]))
            moments = [at for at in (_moment(*pair) for pair in found) if at]
            return Report(device, min(moments).date().isoformat() if moments else None)
    return None


def _clean(pages: list[str]) -> list[str]:
    """Zeilen begrenzen und „05/13/2026“ einheitlich als Tag/Monat schreiben. Steht irgendwo im
    Protokoll ein Monat vorn, gilt das für alle seine Daten."""
    pages = ["\n".join(line[:LINE_MAX] for line in page.split("\n")) for page in pages]
    slashed = re.compile(r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b")
    found = [(int(a), int(b)) for page in pages for a, b, _ in slashed.findall(page)]
    if any(b > 12 for _, b in found) and not any(a > 12 for a, _ in found):
        return [slashed.sub(r"\2/\1/\3", page) for page in pages]
    return pages


def read_report(pages: list[str]) -> Report | None:
    """None: kein bekanntes Protokoll"""
    pages = _clean(pages)
    for maker in MAKERS:
        if not any(re.search(maker.mark, page, re.MULTILINE) for page in pages[:3]):
            continue
        company = next(filter(None, (_find(maker.company, page) for page in pages[:3])), "")
        traces: list[Trace] = []
        try:
            for trace in maker.traces(pages):
                traces.append(trace)
            good = bool(traces) and all(_values(trace) for trace in traces)
        except UnclearError:
            good = False
        day = max(trace.at for trace in traces).date().isoformat() if traces else None
        base = Report(maker.device, day, company)
        if (
            not good
            or len({trace.fiber for trace in traces}) > FIBERS_MAX
            or len({trace.wave for trace in traces}) > WAVES_MAX
        ):
            return replace(base, note=NO_FIBERS)
        if len({trace.cable for trace in traces}) > 1:
            return replace(base, note=SEVERAL)
        waves, fibers, note = _merge(traces)
        return replace(base, waves=waves, fibers=fibers, note=note)
    return _date_only(pages)
