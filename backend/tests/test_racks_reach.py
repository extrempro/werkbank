"""Racks & Kabel: was eine feste LWL-Leitung voraussichtlich überträgt (reine Rechnung)."""

from datetime import date

import pytest

from werkbank.modules.racks.fiber import FIBERS
from werkbank.modules.racks.reach import (
    LIMITS,
    SPEEDS,
    WEAKEST,
    Measure,
    Reach,
    Stretch,
    meters_text,
    reach_of,
)

MULTI = (850, 1300)
SINGLE = (1310, 1550)
DAY = date(2026, 5, 4)


def stretch(
    fiber: str, length: float | None, loss: float | None, passed: bool = True, name: str = "S1"
) -> Stretch:
    waves = SINGLE if fiber.startswith("os") else MULTI
    return Stretch(name, fiber, Measure(length, waves, (loss, 0.1), passed, DAY))


def states(reach: Reach) -> list[str]:
    return [level.state for level in reach.levels]


def test_every_fiber_has_limits() -> None:
    assert set(LIMITS) == set(FIBERS) == set(WEAKEST)


def test_singlemode_uses_lr() -> None:
    reach = reach_of([stretch("os2", 500, 0.4)])
    assert states(reach) == ["ja"] * 5 and reach.top == 100 and reach.stop == ""
    assert [level.module for level in reach.levels][1:3] == ["10GBASE-LR", "25GBASE-LR"]
    assert not any(level.special for level in reach.levels)
    assert reach.meters == 510


def test_multimode_uses_sr_and_stops_at_25() -> None:
    """40 und 100 Gbit/s gehen über ein Paar nur mit besonderen Modulen und zählen nicht mit"""
    reach = reach_of([stretch("om4", 60, 0.3)])
    assert states(reach) == ["ja"] * 5
    assert reach.top == 25
    assert [level.module for level in reach.levels][1:3] == ["10GBASE-SR", "25GBASE-SR"]
    assert [level.speed for level in reach.levels if level.special] == [40, 100]


def test_too_long_and_too_much_loss() -> None:
    reach = reach_of([stretch("om3", 129, 0.3)])
    assert states(reach) == ["ja", "ja", "nein", "nein", "nein"]
    assert (reach.top, reach.stop) == (10, "laenge")
    assert reach.levels[2].why == "Zu lang: 139 m, erlaubt sind 70 m"
    reach = reach_of([stretch("om4", 50, 3.0)])
    assert states(reach)[:2] == ["knapp", "nein"]
    assert (reach.top, reach.stop) == (None, "daempfung")


def test_plugs_make_it_uncertain() -> None:
    """Erlaubt sind 1,9 dB: genau erreicht geht noch, darüber ist es unsicher"""
    assert reach_of([stretch("om4", 50, 0.4)]).top == 25
    reach = reach_of([stretch("om4", 50, 0.41)])
    assert reach.levels[2].state == "knapp" and reach.top == 10
    assert reach_of([stretch("om4", 50, 0.4)], plugs=4).levels[2].state == "knapp"


def test_old_fiber() -> None:
    reach = reach_of([stretch("om1", 20, 0.3)])
    assert states(reach) == ["ja", "ja", "nein", "nein", "nein"] and reach.top == 10
    assert reach.stop == "laenge"
    assert reach.levels[2].why == "Über ein Paar OM1 nicht vorgesehen"


def test_faults_never_promise_anything() -> None:
    for fiber in LIMITS:
        reach = reach_of([stretch(fiber, 10, 0.1, passed=False)])
        assert "ja" not in states(reach) and reach.top is None and reach.failed
        assert reach.stop == "maengel"


@pytest.mark.parametrize(
    ("stretches", "extra", "text"),
    [
        ([], [], "keine feste LWL-Leitung"),
        ([Stretch("S1", "om4", None)], [], "keine Messwerte"),
        ([Stretch("S1", "", Measure(5, MULTI, (0.1, 0.1), True, DAY))], [], "fehlt der Fasertyp"),
        (
            [Stretch("S1", "os2", Measure(5, MULTI, (0.1, 0.1), True, DAY))],
            [],
            "passt das Protokoll",
        ),
        (
            [Stretch("S1", "om4", Measure(5, SINGLE, (0.1, 0.1), True, DAY))],
            [],
            "passt das Protokoll",
        ),
        ([stretch("om4", None, 0.1)], [], "bei 850 nm"),
        ([stretch("os2", 5, None)], [], "bei 1310 nm"),
        ([stretch("os2", 5, 0.1)], ["om4"], "treffen sich"),
    ],
)
def test_nothing_to_say(stretches: list[Stretch], extra: list[str], text: str) -> None:
    reach = reach_of(stretches, extra=extra)
    assert text in reach.open and states(reach) == ["offen"] * len(SPEEDS) and reach.top is None


def test_whole_way() -> None:
    """Längen und Dämpfung zählen zusammen, der schwächste Fasertyp gilt für alles"""
    way = [stretch("om4", 40, 0.1), stretch("om4", 15, 0.1, name="S2")]
    assert reach_of(way, plugs=2).top == 25
    reach = reach_of(way, plugs=2, extra=["om3", ""])
    assert reach.fiber == "om3" and reach.top == 25 and reach.meters == 65
    assert reach_of([*way, stretch("om3", 10, 0.1, name="S3")]).top == 10


def test_meters_text() -> None:
    assert [meters_text(n) for n in (70, 4000, 1510)] == ["70 m", "4 km", "1,5 km"]
