"""Prüfprotokolle aus PDF-Dateien lesen und den Nummern fester Leitungen zuordnen."""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from urllib.parse import quote

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from tests.report_files import (
    EVENTS,
    HP,
    YOKOGAWA,
    afl,
    exfo,
    exfo_report,
    fluke,
    pdf,
)
from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_racks import READER, _clean
from tests.test_racks_run_tests import PNG, Tests
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog, UserSession
from werkbank.modules.racks import report_read, run_tests_api
from werkbank.modules.racks.models import RackRunTest
from werkbank.modules.racks.report import NO_FIBERS, REPEATED, SEVERAL, Report, read_report
from werkbank.modules.racks.report_read import ReportBusyError, read_pdf


def read(pages: list[str]) -> Report:
    found = read_report(pages)
    assert found is not None
    return found


def test_exfo() -> None:
    found = read(exfo_report(3))
    assert (found.device, found.measured_on) == ("EXFO", "2026-05-12")
    assert found.measured_by == "Messfirma Beispiel" and found.waves == [1310, 1550]
    assert [f.fiber for f in found.fibers] == [1, 2, 3]
    assert found.fibers[0].length == 142 and found.fibers[0].loss == [0.25, 0.25]
    assert all(fiber.passed for fiber in found.fibers)


def test_only_a_clear_result_counts() -> None:
    pages = [exfo(1), exfo(2, result="Nicht best."), exfo(3, result=""), exfo(4, result="Siehe X")]
    assert [f.passed for f in read(pages).fibers] == [True, False, None, None]
    # Eine Wellenlänge durchgefallen: die Faser ist durchgefallen
    assert read([exfo(1), exfo(1, 1550, result="Fehler")]).fibers[0].passed is False


def test_repeated_measurement_replaces_the_first() -> None:
    again = exfo(1, loss="0,300", time="11:00:00")
    for first, passed, hint in (
        (exfo(1, loss="2,500"), True, ""),
        # Nachgebessert oder nur andersherum gemessen? Das entscheidet die Person
        (exfo(1, loss="2,500", result="Nicht best."), None, REPEATED),
    ):
        for pages in ([first, again], [again, first]):
            (fiber,) = read(pages).fibers
            assert (fiber.loss, fiber.passed, fiber.hint) == ([0.3], passed, hint)
    # Zur selben Zeit zählt das schlechtere, egal in welcher Reihenfolge
    worse = exfo(1, loss="2,500", result="Nicht best.")
    for pages in ([exfo(1), worse], [worse, exfo(1)]):
        assert read(pages).fibers[0].passed is False and read(pages).fibers[0].loss == [2.5]


def test_nothing_unreadable_is_dropped_silently() -> None:
    """Gerade gebrochene Fasern haben oft keine Länge: Sie dürfen nicht einfach fehlen."""
    broken = exfo(2, 1550, result="Nicht best.").replace("0,1420 km", "---")
    (good, bad) = read([*exfo_report(1), exfo(2), broken]).fibers
    assert good.passed is True and bad.passed is False
    alone = read([exfo(1), exfo(2, result="Nicht best.").replace("0,1420 km", "---")]).fibers[1]
    assert (alone.length, alone.passed) == (None, False)
    # „Bestanden“ nur mit allen Werten und allen Wellenlängen
    assert read([exfo(1), exfo(2).replace("0,1420 km", "---")]).fibers[1].passed is None
    assert [f.passed for f in read([*exfo_report(1), exfo(2)]).fibers] == [True, None]
    # Das zweite Blatt sagt etwas anderes als das erste
    second = "OTDR-Bericht (1310 nm (9 µm)) Nicht best.\nSeite 2 von 2"
    assert [f.passed for f in read([exfo(1), second, exfo(2)]).fibers] == [False, True]
    for page in (
        exfo(2).replace("F002", "F002 rot"),
        exfo(2).replace("12.05.2026", "31.02.2026"),
        second,
        exfo(2).replace("(1310 nm", "(--- nm"),
    ):
        assert read([page, exfo(1)]).note == NO_FIBERS
    for page in (fluke("Leitung oben"), fluke("VT Faser 2").replace("12/05/2026", "40/05/2026")):
        assert read([fluke("VT Faser 1"), page]).note == NO_FIBERS
    assert read([afl(1), afl(2).replace("Fiber Number: 2", "Fiber Number: --")]).note == NO_FIBERS
    # Fluke ohne Länge oder ohne Tabelle: Die Faser bleibt mit ihrem Ergebnis stehen
    failed = fluke("VT Faser 2", "FEHLGESCHLAGEN")
    drawing = failed.partition("LinkWare")[0]
    for page in (failed.replace("64.20", "N.A."), drawing):
        found = read([fluke("VT Faser 1"), page])
        assert [f.passed for f in found.fibers] == [True, False] and found.waves == [850, 1300]
    # Die Zeichnung vor der Tabelle zählt nicht eigens
    head = fluke("VT Faser 1").partition("LinkWare")[0]
    assert read([head, fluke("VT Faser 1")]).fibers[0].passed is True
    assert read([afl(1), afl(2, length="--")]).fibers[1].length is None


def test_missing_fibers_are_named() -> None:
    assert read([exfo(1), exfo(3)]).note == "Im Protokoll fehlen Fasern: 2."
    assert read([exfo(2), exfo(3)]).note == "Im Protokoll fehlen Fasern: 1."
    assert read([exfo(1), exfo(20)]).note.endswith("10, 11 ….")


def test_dates_and_limits() -> None:
    # Ein Datum mit dem Monat vorn gilt für das ganze Protokoll
    pages = [
        fluke(f"VT Faser {at}").replace("12/05", day) for at, day in ((1, "05/12"), (2, "05/13"))
    ]
    assert read(pages).measured_on == "2026-05-13"
    # Mit Grenzwerten, mit Kennzeichen „f“, mit unklarer Anzahl
    for line, loss in (
        ("0.30 0.75 0.20 0.75", [0.3, 0.2]),
        ("5.10 f 0.20", [5.1, 0.2]),
        ("0.30 0.75 0.20", [None, None]),
    ):
        assert read([fluke("VT 1", loss=line)]).fibers[0].loss == loss
    assert read([exfo(1, wave) for wave in range(1300, 1309)]).note == NO_FIBERS


def test_fluke() -> None:
    overview = "Kabelkennung Übersicht Grenzwert Länge Reserve Datum/Uhrzeit\nVT Faser 01 ..."
    found = read(
        [
            overview,
            fluke("LWL VT Faser 01"),
            fluke("LWL VT FASER 02 defekt", "FEHLGESCHLAGEN", "N.A. 5.10", EVENTS),
        ]
    )
    assert (found.device, found.measured_on, found.measured_by) == (
        "Fluke LinkWare",
        "2026-05-12",
        "",
    )
    assert found.waves == [850, 1300] and found.fibers[0].loss == [0.3, 0.2]
    bad = found.fibers[1]
    assert bad.passed is False and bad.loss == [None, 5.1] and bad.length == 64.2
    assert bad.hint == "4,8 dB Verlust bei 41,3 m"
    # Nur eine Reflexion
    only = "41.30 m Reflexion fehlgeschlagen\nrückstrahlung (db) -30.10 f -35.00"
    page = fluke("LWL-07", "FEHLGESCHLAGEN", events=only)
    assert read([page]).fibers[0].hint == "Reflexion bei 41,3 m"
    # Die Zahl am Ende reicht, ganz ohne Zahl bleibt es beim Datum
    assert read([page]).fibers[0].fiber == 7
    assert read([fluke("Leitung oben")]).note == NO_FIBERS


def test_afl_from_both_sides() -> None:
    pages = [afl(1), afl(2), afl(1, "Raum 2", "61,00", "0,30 0,05"), afl(2, "Raum 2")]
    found = read(pages)
    assert found.device == "AFL/Noyes" and found.measured_by == "Messfirma Beispiel"
    assert "beiden Seiten" in found.note and found.waves == [850, 1300]
    # Der höhere Wert zählt; die abweichende Länge bleibt sichtbar; das Ergebnis ist ein Bild
    assert found.fibers[0].loss == [0.3, 0.12] and found.fibers[0].length == 61
    assert [fiber.passed for fiber in found.fibers] == [None, None]


@pytest.mark.parametrize(("page", "device"), [(YOKOGAWA, "Yokogawa"), (HP, "HP/Agilent")])
def test_only_the_date(page: str, device: str) -> None:
    found = read([page])
    assert (found.device, found.measured_on, found.fibers) == (device, "2026-05-12", [])


def test_what_is_not_clear_is_not_taken() -> None:
    assert read_report([]) is None and read_report(["Rechnung\n12.05.2026 10:00"]) is None
    several = read([exfo(1), exfo(1, cable="LWL 2")])
    assert several.note == SEVERAL and not several.fibers and several.measured_on == "2026-05-12"
    for wrong in (exfo(0), exfo(1, length="0,0000"), exfo(1, length="999999"), exfo(1, loss="900")):
        assert read([wrong]).note == NO_FIBERS
    # Ein Datum, das es nicht gibt
    assert read([exfo(1).replace("12.05.2026", "31.02.2026")]).measured_on is None
    assert read([HP.replace("12.05", "32.13").replace("20.05", "40.05")]).measured_on is None


def test_read_from_pdf() -> None:
    found = read_pdf(pdf(exfo_report(4)))
    assert found == read_report(exfo_report(4)) and found and len(found.fibers) == 4
    assert read_pdf(pdf([fluke("VT Faser 1")])) == read_report([fluke("VT Faser 1")])
    assert read_pdf(pdf(["Hallo"])) is None


def test_broken_files_and_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    good = pdf(exfo_report(4))
    for data in (b"", b"%PDF-1.4", b"%PDF-1.7\n" + b"\xff" * 5000, good[: len(good) // 3]):
        assert read_pdf(data) is None
    for name, value in (
        ("PAGES_MAX", 3),
        ("TEXT_MAX", 100),
        ("OUTPUT_MAX", 50),
        ("MEMORY_BYTES", 20 * 1024 * 1024),
        ("WALL_SECONDS", 0.01),
    ):
        with monkeypatch.context() as patch:
            patch.setattr(report_read, name, value)
            assert read_pdf(good) is None, name
    # Danach ist der Platz wieder frei
    assert read_pdf(good) is not None


def test_one_file_at_a_time(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(report_read, "TURN_SECONDS", 0.01)
    with report_read._TURN, pytest.raises(ReportBusyError):
        read_pdf(b"%PDF-")


# --- An der festen Leitung --------------------------------------------------------------------


@pytest.fixture
def net(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Tests]:
    _clean(db_session)
    settings = settings_with_key(tmp_path)
    settings.rack_documents_dir = tmp_path / "racks"
    found = Tests(db_session, client_for(make_app(settings)))
    found.folder = tmp_path / "racks"
    found.since = db_session.scalar(select(func.max(AuditLog.id))) or 0
    yield found
    _clean(db_session)


def ask(net: Tests, run: int, data: bytes, code: int = 200) -> Any:
    url = f"/api/racks/strecken/{run}/protokolle/lesen"
    response = net.client.post(url, content=data, headers=HEADERS)
    assert response.status_code == code, response.text
    return response.json()


@pytest.mark.db
def test_preview_saves_nothing(net: Tests) -> None:
    run = net.run("S1", 12)
    found = ask(net, run, pdf(exfo_report(2)))
    assert found["device"] == "EXFO" and len(found["fibers"]) == 2
    assert ask(net, run, PNG) is None and ask(net, run, b"%PDF-kaputt") is None
    assert net.count(RackRunTest) == 0 and net.files() == 0
    assert net.client.post(f"/api/racks/strecken/{run}/protokolle/lesen").status_code == 403
    ask(net, 99999, PNG, 404)
    net.login(READER, "protokoll-leser")
    ask(net, run, PNG, 403)


@pytest.mark.db
def test_values_per_number(net: Tests) -> None:
    run = net.run("S1", 12)
    pages = [*exfo_report(3), exfo(4, result="Nicht best.")]
    # Was die Maske als Ergebnis und Nummern schickt, zählt hier nicht
    wanted = {"fibers": "1-4", "first": 5}
    test = net.post(run, pdf(pages), passed=True, numbers="1", assignment=wanted)
    assert net.state(run) == (1, 2, 1, "2026-05-04")
    (row,) = net.send("get", f"/strecken/{run}")["tests"]
    assert row["numbers"] == [5, 6] and row["faults"] == [6] and row["passed"] is False
    assert [(f["fiber"], f["no"]) for f in row["readings"]["fibers"]] == [
        (1, 5),
        (2, 5),
        (3, 6),
        (4, 6),
    ]
    # Ein älteres Protokoll füllt nur die übrigen Nummern
    net.post(run, measured_on="2026-01-01")
    assert net.state(run) == (2, 12, 1, "2026-05-04")
    # Datum und Notiz lassen sich ändern, Ergebnis und Nummern nicht
    body = {"measured_on": "2026-05-12", "passed": True, "numbers": "1", "note": "neu"}
    net.send("put", f"/strecken/{run}/protokolle/{test}", body)
    row = net.send("get", f"/strecken/{run}")["tests"][0]
    assert row["note"] == "neu" and row["numbers"] == [5, 6] and row["faults"] == [6]
    rows = sheet_rows(net.send("post", "/strecken/export", {"ids": [run]}))
    assert rows[1][-2:] == ["12", "1"]


@pytest.mark.db
def test_result_by_hand(net: Tests) -> None:
    """Steht das Ergebnis nicht im Text, gilt die Wahl der Person für alle Nummern."""
    run = net.run("S1", 12)
    wanted = {"fibers": "1-2", "per_number": 1}
    test = net.post(run, pdf([afl(1), afl(2)]), passed=False, assignment=wanted)
    assert net.state(run) == (1, 2, 2, "2026-05-04")
    body = {"measured_on": "2026-05-04", "passed": True}
    net.send("put", f"/strecken/{run}/protokolle/{test}", body)
    assert net.state(run) == (1, 2, 0, "2026-05-04")


@pytest.mark.db
def test_unclear_fibers_need_a_choice(net: Tests) -> None:
    """Neben einer durchgefallenen Faser gilt eine ohne Ergebnis nicht still als bestanden."""
    run = net.run("S1", 12)
    pages = [exfo(1, result="Nicht best."), exfo(2), exfo(3, result=""), exfo(4, result="")]
    test = net.post(run, pdf(pages), passed=False, assignment={"fibers": "1-4"})
    assert net.state(run) == (1, 2, 2, "2026-05-04")
    body = {"measured_on": "2026-05-04", "passed": True}
    net.send("put", f"/strecken/{run}/protokolle/{test}", body)
    assert net.state(run) == (1, 2, 1, "2026-05-04")


@pytest.mark.db
def test_gap_keeps_its_place(net: Tests) -> None:
    run = net.run("S1", 12)
    pages = [exfo(fiber) for fiber in (1001, 1002, 1004, 1005)]
    net.post(run, pdf(pages), assignment={"fibers": "1001-1002, 1004-1005"})
    (row,) = net.send("get", f"/strecken/{run}")["tests"]
    assert [entry["no"] for entry in row["readings"]["fibers"]] == [1, 1, 2, 3]
    # Fehlt die erste, bleiben die Paare trotzdem zusammen
    net.post(run, pdf(pages[1:]), assignment={"fibers": "1002, 1004-1005"})
    row = net.send("get", f"/strecken/{run}")["tests"][0]
    assert [entry["no"] for entry in row["readings"]["fibers"]] == [1, 2, 3]


@pytest.mark.db
def test_signed_out_while_reading(net: Tests, monkeypatch: pytest.MonkeyPatch) -> None:
    run = net.run("S1", 12)
    good = pdf([exfo(1)])

    def signed_out(data: bytes) -> Report | None:
        net.db.execute(delete(UserSession))
        net.db.commit()
        return read_pdf(data)

    monkeypatch.setattr(run_tests_api, "read_pdf", signed_out)
    net.post(run, good, 401, assignment={"fibers": "1"})
    assert net.count(RackRunTest) == 0 and net.files() == 0


@pytest.mark.db
def test_wrong_assignment(net: Tests, monkeypatch: pytest.MonkeyPatch) -> None:
    run = net.run("S1", 2)
    good = pdf(exfo_report(6))
    for wanted in (
        {"fibers": "1-6"},
        {"fibers": "1-4", "first": 2},
        {"fibers": "1-3", "per_number": 1},
        {"fibers": "7"},
        {"fibers": "0"},
        {"fibers": " "},
        {"fibers": "x"},
        {"fibers": "1", "first": 0},
        {"fibers": "1", "per_number": 3},
        {},
    ):
        net.post(run, good, 422, assignment=wanted)
    # Lücken im Protokoll
    net.post(run, pdf([exfo(1), exfo(3)]), 422, assignment={"fibers": "1-3"})
    for other in (PNG, pdf(["Hallo"]), pdf([HP])):
        net.post(run, other, 422, assignment={"fibers": "1"})

    def busy(_data: bytes) -> None:
        raise ReportBusyError

    monkeypatch.setattr(run_tests_api, "read_pdf", busy)
    net.post(run, good, 503, assignment={"fibers": "1"})
    ask(net, run, good, 503)
    assert net.count(RackRunTest) == 0 and net.files() == 0


@pytest.mark.db
def test_audit_names_no_company(net: Tests) -> None:
    run = net.run("S1", 2)
    net.post(run, pdf(exfo_report(4)), measured_by="Messfirma", assignment={"fibers": "1-4"})
    net.db.rollback()
    query = select(AuditLog.details).where(AuditLog.action == "rack_protokoll.hochgeladen")
    entry = net.db.scalars(query.order_by(AuditLog.id.desc())).first()
    assert entry and entry["nummern"] == "1-2"
    assert "Messfirma" not in json.dumps(entry) and quote("Messfirma") not in str(entry)
