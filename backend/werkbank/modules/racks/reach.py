"""Was eine LWL-Leitung voraussichtlich überträgt: geschätzt aus Messwerten, Fasertyp und
Grenzwerten.

Gerechnet wird immer mit einem Faserpaar. Das ersetzt keine Abnahme, darum heißt das beste Ergebnis
„voraussichtlich“. Die Werkbank kennt die Module in den Geräten nicht; sie nennt das übliche zur
Faser: SR an Multimode, LR an Singlemode. 40 und 100 Gbit/s brauchen an Multimode entweder acht
Fasern oder ein besonderes Modul; sie zählen darum nicht für „schafft bis“ (`special`).

Grenzwerte: Fiber Optic Tech Consortium (tiafotc.org), Fluke Networks, Cisco (100G BiDi) und IDEAL
Networks; weichen sie voneinander ab, gilt der strengere.
"""

from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Literal, Protocol

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.racks.fiber import LWL, fiber_text
from werkbank.modules.racks.models import RackRun, RackRunTest
from werkbank.modules.racks.run_tests import NEWEST, FiberReading, Readings

SPEEDS = (1, 10, 25, 40, 100)
# Steckverbindung am Patchfeld, höchstens nach TIA-568
PLUG_DB = 0.75
# Für die Patchkabel an beiden Enden zusammen
PATCH_M = 10
# Schwächste zuerst: Treffen sich mehrere, zählt die schwächste
WEAKEST = ("om1", "om2", "om3", "om4", "om5", "os1", "os2")
# Wellenlänge der Module in nm: von, bis
SINGLE_WAVES = (1290, 1330)
MULTI_WAVES = (840, 870)

# ja: voraussichtlich; knapp: unsicher; nein: nicht vorgesehen; offen: nicht beurteilbar
State = Literal["ja", "knapp", "nein", "offen"]
Stop = Literal["", "laenge", "daempfung", "maengel"]


@dataclass(frozen=True)
class Limit:
    module: str
    meters: int
    db: float
    special: bool = False


def _single(meters: int) -> dict[int, Limit]:
    return {
        1: Limit("1000BASE-LX", min(meters, 5000), 4.5),
        10: Limit("10GBASE-LR", meters, 6.0),
        25: Limit("25GBASE-LR", meters, 6.3),
        40: Limit("40GBASE-LR4", meters, 6.7),
        100: Limit("100GBASE-LR4", meters, 6.3),
    }


def _bidi(at_40: tuple[int, float], at_100: tuple[int, float]) -> dict[int, Limit]:
    return {
        40: Limit("40G BiDi", *at_40, special=True),
        100: Limit("100G BiDi (SR1.2)", *at_100, special=True),
    }


_SX = Limit("1000BASE-SX", 550, 3.56)
LIMITS: dict[str, dict[int, Limit]] = {
    "os2": _single(10_000),
    "os1": _single(4000),
    "om5": {
        1: _SX,
        10: Limit("10GBASE-SR", 400, 2.9),
        25: Limit("25GBASE-SR", 100, 1.9),
        **_bidi((150, 1.9), (150, 1.9)),
    },
    "om4": {
        1: _SX,
        10: Limit("10GBASE-SR", 400, 2.9),
        25: Limit("25GBASE-SR", 100, 1.9),
        **_bidi((150, 1.9), (100, 1.8)),
    },
    "om3": {
        1: _SX,
        10: Limit("10GBASE-SR", 300, 2.6),
        25: Limit("25GBASE-SR", 70, 1.8),
        **_bidi((100, 1.9), (70, 1.7)),
    },
    "om2": {1: _SX, 10: Limit("10GBASE-SR", 82, 2.3)},
    "om1": {1: Limit("1000BASE-SX", 275, 2.6), 10: Limit("10GBASE-SR", 33, 2.4)},
}


@dataclass(frozen=True)
class Measure:
    """Ein Faserpaar laut jüngstem Protokoll, je Wert die schlechtere Faser"""

    length: float | None
    waves: tuple[int, ...]
    loss: tuple[float | None, ...]
    passed: bool
    measured_on: date


@dataclass(frozen=True)
class Stretch:
    """Ein Stück feste Leitung auf dem Weg; `measure` leer: das jüngste Protokoll nennt keine
    Werte oder es gibt keins"""

    name: str
    fiber: str
    measure: Measure | None


class Level(BaseModel):
    speed: int
    state: State
    # Übliches Modul zur Faser; leer: über ein Paar nicht vorgesehen oder Fasertyp unbekannt
    module: str
    # Nur mit besonderen Modulen, zählt nicht für `top`
    special: bool
    limit_m: int | None
    limit_db: float | None
    why: str


class Reach(BaseModel):
    levels: list[Level]
    # Höchste Geschwindigkeit, bis zu der mit üblichen Modulen alles voraussichtlich geht
    top: int | None
    # Warum sich nichts sagen lässt; leer: beurteilt
    open: str
    # Woran die nächste Stufe scheitert
    stop: Stop
    # Gerechnete Länge samt Patchkabeln und gemessene Dämpfung
    meters: float
    measured: float
    plugs: int
    # Schwächster Fasertyp auf dem Weg
    fiber: str
    failed: bool
    # Tage der gerechneten Messungen
    days: list[date]


# --- Rechnen ----------------------------------------------------------------------------------


def _decimal(value: float, places: int) -> str:
    return f"{value:.{places}f}".replace(".", ",")


def meters_text(meters: float) -> str:
    if meters >= 1000:
        return f"{_decimal(meters / 1000, 1 if meters % 1000 else 0)} km"
    return f"{_decimal(meters, 0)} m"


def _db(value: float) -> str:
    return f"{_decimal(value, 2)} dB"


def _is_single(fiber: str) -> bool:
    return fiber.startswith("os")


def _loss(fiber: str, measure: Measure) -> float | None:
    low, high = SINGLE_WAVES if _is_single(fiber) else MULTI_WAVES
    for wave, loss in zip(measure.waves, measure.loss, strict=False):
        if low <= wave <= high:
            return loss
    return None


def _fits(fiber: str, measure: Measure) -> bool:
    """Passt das Protokoll zum Fasertyp? 1300 nm misst man an Multimode, 1310 an Singlemode,
    darum entscheidet, ob 850 nm dabei ist."""
    low, high = MULTI_WAVES
    multi = any(low <= wave <= high for wave in measure.waves)
    return not measure.waves or multi != _is_single(fiber)


def _open_reason(stretches: Sequence[Stretch], fibers: Collection[str]) -> str:
    if not stretches:
        return "Auf diesem Weg liegt keine feste LWL-Leitung."
    if len({_is_single(fiber) for fiber in fibers}) > 1:
        return "Single- und Multimode treffen sich auf diesem Weg. Das muss zuerst stimmen."
    for stretch in stretches:
        name, fiber, measure = stretch.name, stretch.fiber, stretch.measure
        if measure is None:
            return f"Zu {name} gibt es keine Messwerte."
        if not fiber:
            return f"An {name} fehlt der Fasertyp."
        if not _fits(fiber, measure):
            return f"An {name} passt das Protokoll nicht zum Fasertyp {fiber_text(fiber)}."
        if measure.length is None or _loss(fiber, measure) is None:
            wave = 1310 if _is_single(fiber) else 850
            return f"Zu {name} fehlt Länge oder Dämpfung bei {wave} nm."
    return ""


@dataclass(frozen=True)
class _Path:
    """Der ganze Weg, zusammengezählt"""

    fiber: str
    meters: float
    measured: float
    total: float
    failed: bool

    def judge(self, limit: Limit | None) -> tuple[State, Stop, str]:
        if limit is None:
            return "nein", "laenge", f"Über ein Paar {self.fiber.upper()} nicht vorgesehen"
        allowed_m, allowed_db = meters_text(limit.meters), _db(limit.db)
        if self.meters > limit.meters:
            text = f"Zu lang: {meters_text(self.meters)}, erlaubt sind {allowed_m}"
            return "nein", "laenge", text
        # Erst die Messung selbst: Darüber hilft auch ein guter Stecker nicht
        if self.measured > limit.db:
            text = f"Zu viel Dämpfung: schon gemessen {_db(self.measured)}, erlaubt sind"
            return "nein", "daempfung", f"{text} {allowed_db}"
        if self.failed:
            return "knapp", "maengel", "Messung mit Mängeln, erst beheben und neu messen"
        # Kleiner Zuschlag gegen Rundungsfehler beim Zusammenzählen
        if self.total > limit.db + 1e-9:
            text = f"Mit Steckern bis {_db(self.total)}, erlaubt sind {allowed_db}"
            return "knapp", "daempfung", text
        text = f"{meters_text(self.meters)} von {allowed_m}, mit Steckern bis"
        return "ja", "", f"{text} {_db(self.total)} von {allowed_db}"


def _level(speed: int, limit: Limit | None, state: State, why: str) -> Level:
    return Level(
        speed=speed,
        state=state,
        module=limit.module if limit else "",
        special=limit.special if limit else False,
        limit_m=limit.meters if limit else None,
        limit_db=limit.db if limit else None,
        why=why,
    )


def reach_of(stretches: Sequence[Stretch], plugs: int = 2, extra: Iterable[str] = ()) -> Reach:
    """`plugs`: Patchfelder auf dem Weg, je eine Steckverbindung; `extra`: Fasertypen der
    Patchkabel"""
    fibers = {fiber for fiber in (*(s.fiber for s in stretches), *extra) if fiber}
    reason = _open_reason(stretches, fibers)
    fiber = next((key for key in WEAKEST if key in fibers), "")
    known = [(s.fiber, s.measure) for s in stretches if s.measure is not None]
    # Aus der Rückstreuung können kleine negative Werte kommen; sie machen nichts besser
    measured = sum(max(_loss(key, measure) or 0, 0) for key, measure in known)
    path = _Path(
        fiber=fiber,
        meters=sum(measure.length or 0 for _, measure in known) + PATCH_M,
        measured=measured,
        total=measured + plugs * PLUG_DB,
        failed=any(not measure.passed for _, measure in known),
    )
    levels: list[Level] = []
    top: int | None = None
    stop: Stop = ""
    for speed in SPEEDS:
        limit = LIMITS.get(fiber, {}).get(speed)
        if reason:
            levels.append(_level(speed, limit, "offen", reason))
            continue
        state, why_not, why = path.judge(limit)
        levels.append(_level(speed, limit, state, why))
        if limit is not None and limit.special:
            continue
        stop = stop or why_not
        if not stop:
            top = speed
    return Reach(
        levels=levels,
        top=top,
        open=reason,
        stop=stop,
        meters=path.meters,
        measured=measured,
        plugs=plugs,
        fiber=fiber,
        failed=path.failed,
        days=sorted({measure.measured_on for _, measure in known}),
    )


# --- Messwerte lesen --------------------------------------------------------------------------


class _Test(Protocol):
    @property
    def passed(self) -> bool: ...
    @property
    def faults(self) -> list[int]: ...


def _worst(values: Iterable[float | None]) -> float | None:
    """Der schlechtere Wert; fehlt einer, ist das Paar nicht beurteilbar"""
    found = list(values)
    known = [value for value in found if value is not None]
    return max(known) if known and len(known) == len(found) else None


def _pair(waves: list[int], fibers: list[FiberReading], passed: bool, day: date) -> Measure | None:
    # Eine einzelne Faser sagt über das Paar nichts
    if len(fibers) < 2:
        return None
    return Measure(
        length=_worst(fiber.length for fiber in fibers),
        waves=tuple(waves),
        loss=tuple(
            _worst(fiber.loss[at] if at < len(fiber.loss) else None for fiber in fibers)
            for at in range(len(waves))
        ),
        passed=passed and all(fiber.passed is not False for fiber in fibers),
        measured_on=day,
    )


def _passed(test: _Test, no: int) -> bool:
    """Wie in `tested_of` (run_tests.py)"""
    return test.passed or (bool(test.faults) and no not in test.faults)


def measures_of(db: Session, runs: Collection[RackRun]) -> dict[int, dict[int, Measure | None]]:
    """Je fester Leitung und Nummer das jüngste Protokoll; Nummern ohne Protokoll fehlen"""
    counts = {run.id: run.count for run in runs}
    out: dict[int, dict[int, Measure | None]] = {run_id: {} for run_id in counts}
    query = (
        select(
            RackRunTest.run_id,
            RackRunTest.measured_on,
            RackRunTest.passed,
            RackRunTest.numbers,
            RackRunTest.faults,
            RackRunTest.readings,
        )
        .where(RackRunTest.run_id.in_(counts))
        .order_by(*NEWEST)
    )
    for row in db.execute(query):
        found = out[row.run_id]
        numbers = [no for no in row.numbers or range(1, counts[row.run_id] + 1) if no not in found]
        # Von einem neueren Protokoll verdeckt: Die Messwerte braucht dann niemand
        if not numbers:
            continue
        readings = Readings.model_validate(row.readings) if row.readings else None
        by_no: dict[int, list[FiberReading]] = {}
        for fiber in readings.fibers if readings else []:
            by_no.setdefault(fiber.no, []).append(fiber)
        waves = readings.waves if readings else []
        for no in numbers:
            found[no] = _pair(waves, by_no.get(no, []), _passed(row, no), row.measured_on)
    return out


def run_reaches(db: Session, runs: Collection[RackRun]) -> dict[int, list[Reach]]:
    """Je fester LWL-Leitung eine Einschätzung je Nummer; andere Arten fehlen"""
    light = [run for run in runs if run.kind.lower() == LWL]
    measures = measures_of(db, light)
    return {
        run.id: [
            reach_of([Stretch(f"{run.name}, Nr. {no}", run.fiber, measures[run.id].get(no))])
            for no in range(1, run.count + 1)
        ]
        for run in light
    }


def best_of(reaches: Iterable[Reach]) -> tuple[int | None, int]:
    """Höchste Geschwindigkeit einer festen Leitung und wie viele Nummern sie schaffen"""
    tops = [reach.top for reach in reaches if reach.top is not None]
    best = max(tops, default=None)
    return best, tops.count(best) if best is not None else 0


def way_reach(
    db: Session, passed: Sequence[tuple[int, int]], plugs: int, fibers: Iterable[str]
) -> Reach:
    """Ein ganzer Weg. `passed`: Kennung und Nummer jeder festen Leitung darauf; `fibers`:
    Fasertypen der Patchkabel"""
    ids = {run_id for run_id, _ in passed}
    runs = {run.id: run for run in db.scalars(select(RackRun).where(RackRun.id.in_(ids)))}
    measures = measures_of(db, runs.values())
    stretches = [
        Stretch(f"{run.name}, Nr. {no}", run.fiber, measures[run_id].get(no))
        for run_id, no in passed
        if (run := runs.get(run_id)) is not None
    ]
    return reach_of(stretches, plugs, fibers)
