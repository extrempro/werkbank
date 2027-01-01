"""Racks & Kabel: Prüfprotokolle an festen Leitungen und der Fasertyp an Leitungen und Kabeln."""

import base64
import json
import os
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from urllib.parse import quote

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, func, inspect, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from tests.conftest import BACKEND_DIR
from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_racks import ADMIN, READER, _clean
from tests.test_racks_cables import Net
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.modules.exchange.cabling import Cables
from werkbank.modules.exchange.tables import Context, Item
from werkbank.modules.racks import run_tests_api
from werkbank.modules.racks.fiber import FIBERS, fibers_text
from werkbank.modules.racks.models import FIBER_KNOWN, FRAME, RackCable, RackRun, RackRunTest

pytestmark = pytest.mark.db
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"
PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 32


class Tests(Net):
    __test__ = False
    folder: Path
    since = 0

    def post(self, run: int, data: bytes = PDF, code: int = 201, **more: Any) -> Any:
        info = {"measured_on": "2026-05-04", "passed": True, **more}
        response = self.client.post(
            f"/api/racks/strecken/{run}/protokolle",
            content=data,
            headers={
                **HEADERS,
                "X-Protokoll": quote(json.dumps(info)),
                "X-Dateiname": quote("Messung Übergabe.pdf"),
            },
        )
        assert response.status_code == code, response.text
        return response.json().get("id")

    def files(self) -> int:
        return len([path for path in self.folder.rglob("*") if path.is_file()])

    def state(self, run: int) -> tuple[int, int, int, str | None]:
        row = self.send("get", f"/strecken/{run}")["run"]
        return row["tests"], row["tested"], row["faults"], row["tested_on"]

    def actions(self, prefix: str) -> list[str]:
        self.db.rollback()
        query = select(AuditLog.action).where(
            AuditLog.action.startswith(prefix), AuditLog.id > self.since
        )
        return list(self.db.scalars(query.order_by(AuditLog.id)))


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


def test_upload_read_change_delete(net: Tests) -> None:
    run = net.run("S1", 12)
    assert net.state(run) == (0, 0, 0, None)
    first = net.post(run, measured_by=" Messfirma ", note="Abnahme")
    assert net.state(run) == (1, 12, 0, "2026-05-04") and net.files() == 1
    # Je Nummer zählt die jüngste Messung, egal in welcher Reihenfolge hochgeladen
    later = net.post(run, PNG, measured_on="2026-06-01", passed=False, numbers="2-3, 7")
    net.post(run, measured_on="2025-01-01", passed=False)
    assert net.state(run) == (3, 12, 3, "2026-06-01")
    detail = net.send("get", f"/strecken/{run}")
    tests = detail["tests"]
    # Beide Enden am selben Standort: einmal genannt
    assert [site["id"] for site in detail["sites"]] == [detail["run"]["a"]["room"]["site_id"]]
    assert [t["measured_on"] for t in tests] == ["2026-06-01", "2026-05-04", "2025-01-01"]
    assert tests[0]["numbers"] == [2, 3, 7] and tests[1]["measured_by"] == "Messfirma"
    assert tests[1]["filename"] == "Messung Übergabe.pdf"
    assert tests[0]["filename"].endswith(".png") and tests[0]["created_by_oid"]
    path = f"/strecken/{run}/protokolle/{later}"
    body = {"measured_on": "2026-06-01", "passed": True, "numbers": "2"}
    net.send("put", path, body)
    assert net.state(run) == (3, 12, 0, "2026-06-01")
    net.send("put", path, {**body, "numbers": "13"}, 422)
    # Im Audit-Log steht, was vorher galt; ohne Änderung kein Eintrag
    net.send("put", path, body)
    net.db.rollback()
    query = select(AuditLog.details).where(AuditLog.action == "rack_protokoll.geaendert")
    entry = net.db.scalars(query.order_by(AuditLog.id.desc())).first()
    assert entry and entry["vorher"]["bestanden"] is False and entry["bestanden"] is True
    # Excel nennt den Stand
    rows = sheet_rows(net.send("post", "/strecken/export", {"ids": [run]}))
    assert "Zuletzt geprüft am" in rows[0] and rows[1][-2:] == ["12", "0"]
    net.send("delete", path)
    net.send("delete", path, None, 404)
    assert net.files() == 2 and net.state(run)[0] == 2
    assert net.send("get", f"/strecken/{run}/protokolle/{first}/datei") == PDF
    assert net.actions("rack_protokoll.") == [
        *["rack_protokoll.hochgeladen"] * 3,
        "rack_protokoll.geaendert",
        "rack_protokoll.geloescht",
        "rack_protokoll.geladen",
    ]


def values(pairs: dict[int, tuple[float, float]], waves: tuple[int, int]) -> dict[str, Any]:
    """Messwerte wie aus dem PDF gelesen: je Nummer zwei Fasern mit Länge und Dämpfung"""
    fibers = [
        {"fiber": at, "no": no, "length": length, "loss": [loss, 0.1], "passed": True, "hint": ""}
        for no, (length, loss) in pairs.items()
        for at in (2 * no - 1, 2 * no)
    ]
    return {"device": "Testgerät", "waves": list(waves), "fibers": fibers}


def test_reach_of_runs_and_ways(net: Tests) -> None:
    run = net.run("S1", 4, fiber="om4")
    row = net.send("get", f"/strecken/{run}")
    assert row["run"]["reach"] is None and "keine Messwerte" in row["reaches"][0]["open"]
    test = net.post(run)
    readings = values({1: (60, 0.2), 2: (60, 0.2), 3: (60, 1.0)}, (850, 1300))
    change = update(RackRunTest).where(RackRunTest.id == test)
    net.db.execute(change.values(readings=readings))
    net.db.commit()
    row = net.send("get", f"/strecken/{run}")
    # Nr. 3 ist schwächer, zu Nr. 4 steht nichts im Protokoll
    assert [reach["top"] for reach in row["reaches"]] == [25, 25, 10, None]
    assert row["reaches"][3]["open"] and row["reaches"][0]["days"] == ["2026-05-04"]
    listed = net.send("get", "/strecken")["runs"][0]
    assert (listed["reach"], listed["reach_count"]) == (25, 2)
    rows = sheet_rows(net.send("post", "/strecken/export", {"ids": [run]}))
    assert rows[0][-2].startswith("Schafft") and rows[1][-2:] == ["25", "2"]
    # Der ganze Weg vom Switch: das Patchkabel zählt mit seinem Fasertyp mit
    sfp, front = net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "1")
    assert net.way(sfp)["reach"] is None
    body = {"port_id": sfp, "other_id": front, "label": "L-1", "fiber": "om3"}
    cable = net.send("post", "/kabel", body)["id"]
    reach = net.way(sfp)["reach"]
    assert (reach["fiber"], reach["plugs"], reach["top"], reach["meters"]) == ("om3", 2, 25, 70)
    net.send("put", f"/kabel/{cable}", {"label": "L-1", "fiber": "os2"})
    assert "treffen sich" in net.way(sfp)["reach"]["open"]
    # Ein neueres Protokoll mit Mängeln verdeckt das alte, nur an seiner Nummer
    net.post(run, measured_on="2026-06-01", passed=False, numbers="1")
    row = net.send("get", f"/strecken/{run}")
    assert [reach["top"] for reach in row["reaches"]] == [None, 25, 10, None]
    net.db.execute(change.values(passed=False, faults=[2]))
    net.db.commit()
    row = net.send("get", f"/strecken/{run}")
    assert row["reaches"][1]["failed"] and not row["reaches"][2]["failed"]


def test_copper_has_no_reach(net: Tests) -> None:
    a, b = (
        net.device(f"PF-K{n}", "patchfeld", place={"rack_id": net.racks[n], "unit": 3})
        for n in (0, 1)
    )
    run = net.run("K1", 1, a_port_id=net.pid(a, "1"), b_port_id=net.pid(b, "1"))
    row = net.send("get", f"/strecken/{run}")
    assert row["reaches"] == [] and row["run"]["reach"] is None
    net.plug(net.pid(net.sw[0], "1"), net.pid(a, "1"))
    assert net.way(net.pid(a, "1"))["reach"] is None


def test_only_some_numbers(net: Tests) -> None:
    run = net.run("S1", 12)
    net.post(run, numbers="1-4")
    assert net.state(run) == (1, 4, 0, "2026-05-04")


def test_file_headers(net: Tests) -> None:
    run = net.run()
    for data, kind, rule in ((PDF, "application/pdf", "object-src"), (PNG, "image/png", "sandbox")):
        url = f"/api/racks/strecken/{run}/protokolle/{net.post(run, data)}/datei"
        seen = net.client.get(f"{url}?view=true")
        assert (
            seen.headers["content-type"] == kind and rule in seen.headers["content-security-policy"]
        )
        assert seen.headers["content-disposition"].startswith("inline")
        assert seen.headers["x-content-type-options"] == "nosniff"
        assert "no-store" in seen.headers["cache-control"]
        assert net.client.get(url).headers["content-disposition"].startswith("attachment")
    # Fehlt die Datei, steht auch nichts im Audit-Log
    for path in net.folder.rglob("*.bin"):
        path.unlink()
    before = len(net.actions("rack_protokoll."))
    assert net.client.get(url).status_code == 404
    assert len(net.actions("rack_protokoll.")) == before


def test_what_is_refused(net: Tests, monkeypatch: pytest.MonkeyPatch) -> None:
    run = net.run("S1", 12)
    for data in (b"<svg onload=alert(1)>", b"<html><script>", b"MZ\x90\0", b"GIF89a\0\0"):
        net.post(run, data, 415)
    net.post(run, b"", 415)
    future = (datetime.now(UTC).date() + timedelta(days=3)).isoformat()
    for wrong in (
        {"measured_on": future},
        {"measured_on": "1899-01-01"},
        {"measured_on": ""},
        {"passed": None},
        {"numbers": "13"},
        {"numbers": "0"},
        {"numbers": "a"},
        {"note": "x" * 501},
    ):
        net.post(run, code=422, **wrong)
    url = f"/api/racks/strecken/{run}/protokolle"
    for raw in ("", "{", "[]", "x" * 9000):
        sent = net.client.post(url, content=PDF, headers={**HEADERS, "X-Protokoll": raw})
        assert sent.status_code == 422
    # Ohne die Prüfung gegen fremde Seiten geht nichts
    assert net.client.post(url, content=PDF).status_code == 403
    monkeypatch.setattr(run_tests_api, "FILE_MAX_MB", 0)
    net.post(run, code=413)
    monkeypatch.undo()
    monkeypatch.setattr(run_tests_api, "TESTS_MAX", 0)
    net.post(run, code=422)
    net.post(99999, code=404)
    assert net.count(RackRunTest) == 0 and net.files() == 0


def test_who_may_what(net: Tests) -> None:
    run = net.run("S1", 2)
    other = net.run("S2", 1, a_port_id=net.pid(net.pf[0], "20"), b_port_id=net.pid(net.pf[1], "20"))
    test = net.post(run)
    path = f"/strecken/{run}/protokolle/{test}"
    body = {"measured_on": "2026-05-04", "passed": True}
    # Nur unter der eigenen Leitung zu finden
    wrong = f"/strecken/{other}/protokolle/{test}"
    net.send("get", f"{wrong}/datei", None, 404)
    net.send("put", wrong, body, 404)
    net.send("delete", wrong, None, 404)
    net.login(READER, "protokoll-leser")
    net.send("get", f"{path}/datei")
    net.post(run, code=403)
    net.send("put", path, body, 403)
    net.send("delete", path, None, 403)
    net.login(["Netz.Reader", "Netz.Editor", "Netz.Admin", "Bestand.Editor"], "protokoll-fremd")
    net.send("get", f"{path}/datei", None, 403)
    net.post(run, code=403)
    net.send("put", path, body, 403)
    net.send("delete", path, None, 403)
    assert net.count(RackRunTest) == 1 and net.files() == 1


def test_foreign_areas(net: Tests) -> None:
    """Ein eigenes Patchfeld reicht, zwei fremde nicht."""
    a, b = net.areas()
    net.login(ADMIN, "rack-chef")
    base = {"kind": "patchfeld", "units": 1, "half_depth": True}
    for device, name in zip(net.pf, ("PF-1", "PF-2"), strict=True):
        net.send("put", f"/geraete/{device}", {**base, "name": name, "area_id": b})
    run = net.run()
    test = net.post(run)
    bulk = {"ids": [run], "action": "faser", "fiber": "os2"}
    net.login(READER, "rack-a")
    net.post(run, code=403)
    net.send("delete", f"/strecken/{run}/protokolle/{test}", None, 403)
    assert net.send("post", "/strecken/bulk/apply", bulk)["skipped"] == 1
    net.login(ADMIN, "rack-chef")
    net.send("put", f"/geraete/{net.pf[0]}", {**base, "name": "PF-1", "area_id": a})
    net.login(READER, "rack-a")
    net.post(run)
    assert net.send("post", "/strecken/bulk/apply", bulk)["affected"] == 1


def test_files_go_with_the_run(net: Tests) -> None:
    late = {"a_port_id": net.pid(net.pf[0], "20"), "b_port_id": net.pid(net.pf[1], "20")}
    one, two = net.run("S1", 2), net.run("S2", 1, **late)
    for run in (one, one, two):
        net.post(run)
    assert net.files() == 3
    net.send("delete", f"/strecken/{one}")
    assert net.files() == 1 and net.count(RackRunTest) == 1
    body = {"ids": [two], "action": "loeschen"}
    assert "Prüfprotokolle" in net.send("post", "/strecken/bulk/preview", body)["warning"]
    net.send("post", "/strecken/bulk/apply", body)
    assert net.files() == 0 and net.count(RackRunTest) == 0


def test_fiber_of_runs(net: Tests) -> None:
    run = net.run("S1", 2, fiber="os2")
    assert net.send("get", f"/strecken/{run}")["run"]["fiber"] == "os2"
    net.send("put", f"/strecken/{run}", {"name": "S1", "fiber": "om9"}, 422)
    # Ohne Angabe bleibt der Typ
    net.send("put", f"/strecken/{run}", {"name": "S2"})
    net.send("put", f"/strecken/{run}", {"name": "S2", "fiber": "om4"})
    row = net.send("get", f"/strecken/{run}")["run"]
    assert (row["name"], row["fiber"]) == ("S2", "om4")
    seen = [
        f"{c['feld']}: {c['vorher']} → {c['nachher']}"
        for item in net.send("get", f"/geraete/{net.pf[1]}/verlauf")
        for c in item["changes"]
        if c["feld"].startswith("Fasertyp")
    ]
    assert seen == ["Fasertyp von S2: Singlemode OS2 → Multimode OM4"]
    # Gesammelt: ändert sich, ist schon so, geht nicht
    copper = [
        net.device(f"PF-K{n}", "patchfeld", place={"rack_id": net.racks[n], "unit": 3})
        for n in (0, 1)
    ]
    ends = {"a_port_id": net.pid(copper[0], "1"), "b_port_id": net.pid(copper[1], "1")}
    net.run("K1", 1, 409, fiber="os2", **ends)
    wire = net.run("K1", 1, **ends)
    net.send("put", f"/strecken/{wire}", {"name": "K1", "fiber": "os2"}, 409)
    late = {"a_port_id": net.pid(net.pf[0], "20"), "b_port_id": net.pid(net.pf[1], "20")}
    plain = net.run("S3", 1, **late)
    body = {"ids": [run, wire, plain], "action": "faser", "fiber": "om4"}
    net.send("post", "/strecken/bulk/preview", {"ids": [run], "action": "faser"}, 422)
    preview = net.send("post", "/strecken/bulk/preview", body)
    assert preview["affected"] == 1 and preview["warning"] == ""
    result = net.send("post", "/strecken/bulk/apply", body)
    assert result["affected"] == 1
    assert net.send("get", f"/strecken/{plain}")["run"]["fiber"] == "om4"
    assert net.actions("rack_strecke.mehrfach") == ["rack_strecke.mehrfach_geaendert"]
    rows = sheet_rows(net.send("post", "/strecken/export", {"ids": [run]}))
    assert "Multimode OM4" in rows[1]
    assert net.count(RackRun) == 3


def test_fiber_of_cables(net: Tests) -> None:
    net.run("S1", 12, fiber="os2")
    sfp, front = net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "3")
    # Vor dem Stecken sagt der Server, was auf dem Weg schon liegt
    assert net.send("get", f"/anschluesse/{sfp}/poe?other={front}")["fibers"] == ["os2"]
    body = {"port_id": sfp, "other_id": front, "label": "L-1", "fiber": "om4"}
    cable = net.send("post", "/kabel", body)["id"]
    way = net.way(sfp)
    assert way["cable"]["fiber"] == "om4"
    assert [stop["via"]["fiber"] for stop in way["stops"] if stop["via"]] == ["om4", "os2"]
    data = net.send("get", "/kabel")
    assert data["cables"][0]["fiber"] == "om4"
    assert [s["via"]["fiber"] for s in data["connections"][0]["stops"] if s["via"]] == [
        "om4",
        "os2",
    ]
    assert "Multimode OM4" in sheet_rows(net.send("post", "/kabel/export", {"ids": None}))[1]
    # Nur die Bezeichnung: Der Typ bleibt
    net.send("put", f"/kabel/{cable}", {"label": "L-2"})
    assert net.way(sfp)["cable"]["fiber"] == "om4"
    net.send("put", f"/kabel/{cable}", {"label": "L-2", "fiber": ""})
    assert net.way(sfp)["cable"]["fiber"] == ""
    copper = {"port_id": net.pid(net.sw[0], "1"), "other_id": net.pid(net.srv, "NIC 1")}
    net.send("post", "/kabel", {**copper, "fiber": "om4"}, 409)
    wire = net.send("post", "/kabel", copper)["id"]
    net.send("put", f"/kabel/{wire}", {"label": "", "fiber": "om4"}, 409)


def test_fiber_in_the_room_and_in_search(net: Tests) -> None:
    """Kabelansicht und 3D färben nach dem Fasertyp, die globale Suche nennt und findet ihn"""
    net.run("S1", 12, fiber="os2")
    sfp, front = net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "3")
    body = {"port_id": sfp, "other_id": front, "label": "L-1", "fiber": "om4"}
    net.send("post", "/kabel", body)
    room = net.rooms["Server"]
    seen = net.send("get", f"/raum/{room}/kabel")
    fibers = {port["id"]: port["fiber"] for port in seen["ports"]}
    assert (fibers[sfp], fibers[front]) == ("om4", "om4")
    assert {fiber for port, fiber in fibers.items() if port not in (sfp, front)} == {""}
    assert {line["fiber"] for line in seen["lines"]} == {"os2"}

    def hits(query: str) -> list[tuple[str, str]]:
        found = net.send("get", f"/api/search?q={query}")["hits"]
        return [
            (hit["title"], hit["subtitle"])
            for hit in found
            if hit["kind"] in ("Patchkabel", "Feste Leitung")
        ]

    cable = ("L-1", "SW-1, SFP 1 nach PF-1, Anschluss 3 · Multimode OM4")
    run = ("S1", "von PF-1 nach PF-2 · Singlemode OS2")
    assert hits("om4") == hits("multimode") == hits("L-1 OM4") == [cable]
    assert hits("singlemode") == [run]
    # Zu kurz für den Fasertyp: sonst stünde bei „om“ jedes Multimode-Kabel da
    assert hits("om") == [] and hits("L-1") == [cable]


def test_fiber_of_a_cassette(net: Tests) -> None:
    """Aus einer Kassette gilt deren Typ; am Kabel lässt er sich nicht ändern."""
    frame = net.device("KR-1", FRAME, place={"rack_id": net.racks[0], "unit": 10})
    box = {"slots": [1], "cable": "om4-lc-lc", "length": 180, "color": "blau"}
    net.send("post", f"/geraete/{frame}/kassetten", box)
    cassette = net.send("get", f"/geraete/{frame}/kassetten")["cassettes"][0]["id"]
    sfp, front = net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "3")
    body = {"port_id": sfp, "other_id": front, "cassette_id": cassette, "fiber": "os2"}
    net.send("post", "/kabel", body)
    way = net.way(sfp)
    assert way["cable"]["fiber"] == "om4" and way["stops"][1]["via"]["fiber"] == "om4"
    assert net.send("get", "/kabel")["cables"][0]["fiber"] == "om4"
    wired = net.send("get", f"/raum/{net.rooms['Server']}/kabel")["ports"]
    assert {port["fiber"] for port in wired if port["cable_id"]} == {"om4"}
    hits = net.send("get", "/api/search?q=multimode")["hits"]
    assert [hit["kind"] for hit in hits] == ["Patchkabel"]
    label = way["cable"]["label"]
    net.send("put", f"/kabel/{way['cable']['id']}", {"label": label, "fiber": "os2"}, 409)
    # Nennt NetBox einen anderen, hält das die neue Bezeichnung nicht auf
    row = Item(id=way["cable"]["id"], values={"Bezeichnung": "B", "Fasertyp": "x"}, before={})
    Cables().not_from_netbox(cast("Context", SimpleNamespace(db=net.db)), row)
    assert row.values == {"Bezeichnung": "B"}
    # Die CSV-Datei nennt den Typ der Kassette; unverändert stört er beim Umbenennen nicht
    head = "Von Gerät;Von Anschluss;Nach Gerät;Nach Anschluss;Bezeichnung;Fasertyp"
    text = f"{head}\nSW-1;SFP 1;PF-1;3;Neu;Multimode OM4\n"
    files = [{"name": "k.csv", "data": base64.b64encode(text.encode()).decode()}]
    rows = net.send("post", "/api/austausch/import/preview", {"files": files})["rows"]
    assert [change["field"] for change in rows[0]["changes"]] == ["Bezeichnung"]
    body = {"files": files, "rows": {rows[0]["key"]: rows[0]["digest"]}}
    net.send("post", "/api/austausch/import/apply", body)
    assert net.way(sfp)["cable"]["label"] == "Neu"
    net.db.rollback()
    assert net.db.scalars(select(RackCable.fiber)).all() == [""]


def test_names_match_the_database() -> None:
    assert fibers_text(["om4", "os2", "", "os2"]) == "Singlemode OS2, Multimode OM4"
    assert all(f"'{key}'" in FIBER_KNOWN for key in FIBERS)


def test_migration_up_and_down(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(cfg, "0218")
        with engine.begin() as conn:
            assert "rack_run_tests" not in inspect(conn).get_table_names()
            conn.execute(text("INSERT INTO rack_cables (label) VALUES ('mig-0219')"))
        command.upgrade(cfg, "head")
        with engine.connect() as conn:
            query = text("SELECT fiber FROM rack_cables WHERE label = 'mig-0219'")
            assert conn.execute(query).scalar_one() == ""
            for key in FIBERS:
                conn.execute(text("UPDATE rack_cables SET fiber = :key"), {"key": key})
            with pytest.raises(IntegrityError):
                conn.execute(text("UPDATE rack_cables SET fiber = 'x'"))
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM rack_cables WHERE label = 'mig-0219'"))
        engine.dispose()


def test_today_is_fine() -> None:
    body = {"measured_on": date.today().isoformat(), "passed": True}
    assert run_tests_api.TestIn.model_validate(body).numbers == ""
