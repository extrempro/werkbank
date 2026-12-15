"""IT-Bestand: Garantie aus der Lenovo Support-API (Client, Abruf, Ansicht, Liste, Verwaltung)."""

import contextlib
from collections.abc import Iterator, Sequence
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, cast
from urllib.parse import parse_qs

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, admin, settings_with_key
from tests.test_m365_api import client_for
from werkbank.core.app_settings import NINJA_KEY, encrypt_secret, set_setting
from werkbank.core.models import AppSetting, AuditLog
from werkbank.modules.inventory.lenovo import (
    USER_AGENT,
    LenovoError,
    WarrantyResult,
    fetch_with,
    mtm_from_product,
    parse_response,
    products_with,
    valid_serial,
)
from werkbank.modules.inventory.lenovo_sync import (
    LENOVO_KEY,
    get_lenovo_fetcher,
    get_lenovo_product_fetcher,
    run_lenovo,
)
from werkbank.modules.inventory.models import (
    InventoryEvent,
    InventoryHardware,
    InventoryKind,
    InventoryMaker,
    InventoryModel,
    InventoryWarranty,
)
from werkbank.modules.inventory.psref import PsrefResult, Spec
from werkbank.modules.inventory.psref_sync import get_psref_fetcher, mtm_for

BASE = "/api/inventory"
CLIENT_ID = "client-id-nur-fuer-tests"


def answer(serial: str, product: str = "", **extra: Any) -> dict[str, Any]:
    return {
        "Serial": serial,
        "Product": product,
        "InWarranty": True,
        "Purchased": "2025-03-15T00:00:00Z",
        "Shipped": "2025-03-12T00:00:00Z",
        "Country": "Germany",
        "Warranty": [
            {
                "ID": "1",
                "Name": "1Y Depot",
                "Type": "BASE",
                "Start": "2025-03-15",
                "End": "2026-03-14",
            },
            {
                "ID": "2",
                "Name": "3Y Onsite NBD",
                "Type": "EXTENDED",
                "Start": "2025-03-15",
                "End": "2028-03-14",
            },
        ],
        **extra,
    }


# --- ohne Datenbank -------------------------------------------------------------------


def test_parse_response_and_product_id() -> None:
    results = parse_response(
        [
            answer("PF4XAMPL", "LAPTOPS/THINKPAD/T-SERIES/21ML/21ML0034GE/PF4XAMPL"),
            {"Serial": "LEER0001", "ErrorCode": 100},
            {"Serial": "DOPP0001", "ErrorCode": "101"},
            {"Product": "ohne Seriennummer"},
            "kein Objekt",
        ]
    )
    assert [item.serial for item in results] == ["PF4XAMPL", "LEER0001", "DOPP0001"]
    first = results[0]
    assert (first.mtm, first.ends_on, first.purchased, first.in_warranty) == (
        "21ML0034GE",
        date(2028, 3, 14),
        date(2025, 3, 15),
        True,
    )
    assert [(entry.kind, entry.name) for entry in first.entries] == [
        ("Basis", "1Y Depot"),
        ("Erweiterung", "3Y Onsite NBD"),
    ]
    assert (results[1].code, results[2].code) == ("100", "101")
    # Ein einzelnes Objekt statt einer Liste
    assert parse_response(answer("PF4XAMPL"))[0].serial == "PF4XAMPL"
    # Produkt-ID ohne Maschinentyp-Modell oder kaputte Daten
    assert mtm_from_product("MONITORS/THINKVISION/T24I") == ""
    # Eine Seriennummer mit zehn Zeichen ist kein MTM, auch nicht ohne Angabe der Seriennummer
    assert mtm_from_product("MONITORS/THINKVISION/T24I-2L/62B0/V9AB12CD34") == ""
    assert mtm_from_product("X/62B0/62B0MAR2EU/62B0MAR2EV", "62B0MAR2EV") == "62B0MAR2EU"
    assert mtm_from_product("X/21ML/62B0MAR2EU") == ""
    # Lenovo schreibt oft nur den Modellteil (sechs Zeichen) nach dem Maschinentyp
    beispiel = "MONITORS-AND-PROJECTORS/LCD-MONITORS/BEISPIEL-MONITOR-24/1A2B/C3D4EF/PF0TEST1"
    assert mtm_from_product(beispiel, "PF0TEST1") == "1A2BC3D4EF"
    assert mtm_from_product(beispiel.lower() + "/", "pf0test1") == "1A2BC3D4EF"
    # … aber nur mit bekannter Seriennummer am Ende: sonst könnte es die Seriennummer sein
    assert mtm_from_product(beispiel) == ""
    assert mtm_from_product("X/Y/1A2B/AB12CD") == ""
    assert mtm_from_product("X/Y/1A2B/AB12CD", "AB12CD") == ""
    assert mtm_from_product("X/Y/1A2B/AB12CD/", "AB12CD") == ""
    assert mtm_from_product("X/Y/1A2B/AB12CD/AB12CD", "AB12CD") == ""
    assert mtm_from_product("X/1A2/C3D4EF/PF0TEST1", "PF0TEST1") == ""
    # Nur ASCII: keine Umdeutung über Großschreibung (Ligatur, punktloses i)
    assert mtm_from_product("X/Y/1A\ufb00/C3D4EF/PF0TEST1", "PF0TEST1") == ""
    assert mtm_from_product("X/Y/1A2B/C3D4E\u0131/PF0TEST1", "PF0TEST1") == ""
    # Gelesen wird nur, was gespeichert wird (gekürzt auf 200 Zeichen)
    assert mtm_from_product("A" * 300 + "/1A2B/1A2BC3D4EF") == ""
    assert mtm_from_product(None) == ""
    broken = parse_response(
        [{"Serial": "X1234", "Warranty": [{"End": "kein Datum"}, "x"], "Purchased": "0001-01-01"}]
    )[0]
    assert broken.ends_on is None and broken.purchased is None


def test_valid_serial() -> None:
    assert valid_serial("PF4XAMPL") and valid_serial("PF4XAMPL.21ML")
    for bad in ("", "AB", "PF4,XAMPL", "PF4 XAMPL", "PF4XAMPL&x=1", "../x", "a" * 41):
        assert not valid_serial(bad), bad


def test_fetch_with_mock_transport() -> None:
    seen: list[httpx.Request] = []

    def reply(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.headers.get("ClientID") == "falsch":
            return httpx.Response(401)
        serials = parse_qs(request.content.decode())["Serial"][0].split(",")
        if serials == ["KAPUTT01"]:
            return httpx.Response(200, text="<html>")
        if serials == ["UMLEITEN"]:
            return httpx.Response(302, headers={"Location": "https://example.com/"})
        return httpx.Response(200, json=[answer(serial) for serial in serials])

    with httpx.Client(transport=httpx.MockTransport(reply), follow_redirects=False) as http:
        found = fetch_with(http, CLIENT_ID, ["PF4XAMPL", "bad,one", "PF5XAMPL"])
        assert [item.serial for item in found] == ["PF4XAMPL", "PF5XAMPL"]
        with pytest.raises(LenovoError, match="lehnt die Client-ID"):
            fetch_with(http, "falsch", ["PF4XAMPL"])
        with pytest.raises(LenovoError, match="kein JSON"):
            fetch_with(http, CLIENT_ID, ["KAPUTT01"])
        # Weiterleitungen werden nicht verfolgt; die Antwort ist kein JSON
        with pytest.raises(LenovoError):
            fetch_with(http, CLIENT_ID, ["UMLEITEN"])
        assert fetch_with(http, CLIENT_ID, ["x,y"]) == []
        # Client-ID nur aus sichtbarem ASCII; sonst gar keine Anfrage
        with pytest.raises(LenovoError, match="Zeichen"):
            fetch_with(http, "abc\u2028", ["PF4XAMPL"])
        with pytest.raises(LenovoError, match="Höchstens"):
            fetch_with(http, CLIENT_ID, [f"SN{index:06d}" for index in range(51)])
    first = seen[0]
    assert str(first.url) == "https://supportapi.lenovo.com/v2.5/warranty"
    assert first.method == "POST"
    assert first.headers["ClientID"] == CLIENT_ID
    assert first.headers["User-Agent"] == USER_AGENT
    # Nur gültige Seriennummern, sonst nichts
    assert parse_qs(first.content.decode()) == {"Serial": ["PF4XAMPL,PF5XAMPL"]}
    assert len(seen) == 4


def test_products_with_mock_transport() -> None:
    seen: list[httpx.Request] = []

    def reply(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        serials = request.url.params.get_list("Serial")
        if serials == ["VERBOTEN"]:
            return httpx.Response(403)
        if serials == ["EINZELN1"]:
            return httpx.Response(200, json={"ID": "MONITORS/T24I-2L/62B0/62B0MAR2EU"})
        if serials == ["EINZELN2"]:
            # Eine ID eines anderen Geräts: nicht zuordnen
            return httpx.Response(200, json=[{"ID": "MONITORS/62B0/62B0MAR2EU/ZZOTHER1"}])
        if serials == ["DOPPELT1"]:
            return httpx.Response(
                200,
                json=[
                    {"ID": "X/1111/1111111111/DOPPELT1"},
                    {"ID": "X/2222/2222222222/DOPPELT1"},
                ],
            )
        return httpx.Response(
            200,
            json=[
                {"ID": f"MONITORS/THINKVISION/T24I-2L/62B0/62B0MAR2EU/{serial}"}
                for serial in reversed(serials)
            ]
            + [{"ID": "FREMD/0000/0000AAAAAA/ANDERS99"}, "kein Objekt"],
        )

    with httpx.Client(transport=httpx.MockTransport(reply), follow_redirects=False) as http:
        found = products_with(http, CLIENT_ID, ["VNA00001", "bad,one", "vna00002"])
        assert found == {
            "VNA00001": "MONITORS/THINKVISION/T24I-2L/62B0/62B0MAR2EU/VNA00001",
            "VNA00002": "MONITORS/THINKVISION/T24I-2L/62B0/62B0MAR2EU/vna00002",
        }
        # Eine Seriennummer, ein Ergebnis ohne Seriennummer in der ID
        assert products_with(http, CLIENT_ID, ["EINZELN1"]) == {
            "EINZELN1": "MONITORS/T24I-2L/62B0/62B0MAR2EU"
        }
        assert products_with(http, CLIENT_ID, ["EINZELN2"]) == {}
        assert products_with(http, CLIENT_ID, ["DOPPELT1"]) == {}
        with pytest.raises(LenovoError, match="lehnt die Client-ID"):
            products_with(http, CLIENT_ID, ["VERBOTEN"])
        assert products_with(http, CLIENT_ID, ["x,y"]) == {}
    first = seen[0]
    assert (first.method, first.url.path) == ("GET", "/v2.5/Product")
    assert first.url.params.get_list("Serial") == ["VNA00001", "vna00002"]
    assert first.headers["ClientID"] == CLIENT_ID


def test_unreadable_answer_is_an_error() -> None:
    def reply(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=[{"Serial": "ABCD1234", "Warranty": 5, "Contract": True}])

    with httpx.Client(transport=httpx.MockTransport(reply)) as http:
        [item] = fetch_with(http, CLIENT_ID, ["ABCD1234"])
    assert item.entries == ()

    def deep(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text="[" * 100_000 + "]" * 100_000)

    # Sehr tief verschachtelt: je nach Python-Build lesbar (dann ohne Treffer) oder ein
    # Abruffehler, aber nie ein unbehandelter Absturz.
    with (
        httpx.Client(transport=httpx.MockTransport(deep)) as http,
        contextlib.suppress(LenovoError),
    ):
        assert fetch_with(http, CLIENT_ID, ["ABCD1234"]) == []


# --- mit Datenbank --------------------------------------------------------------------


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean_up() -> None:
        db_session.execute(delete(InventoryHardware))
        db_session.execute(delete(InventoryMaker))
        db_session.execute(delete(AppSetting).where(AppSetting.key.in_([LENOVO_KEY, NINJA_KEY])))
        db_session.commit()

    clean_up()
    yield db_session
    db_session.rollback()
    clean_up()


def hardware(
    db: Session, kind: str, maker: str, model: str, serial: str, **values: Any
) -> InventoryHardware:
    maker_row = db.scalars(select(InventoryMaker).where(InventoryMaker.name == maker)).first()
    if maker_row is None:
        maker_row = InventoryMaker(name=maker)
        db.add(maker_row)
        db.flush()
    model_row = db.scalars(
        select(InventoryModel).where(
            InventoryModel.maker_id == maker_row.id, InventoryModel.name == model
        )
    ).first()
    if model_row is None:
        model_row = InventoryModel(maker_id=maker_row.id, name=model)
        db.add(model_row)
        db.flush()
    kind_id = db.scalars(select(InventoryKind.id).where(InventoryKind.name == kind)).one()
    row = InventoryHardware(
        kind_id=kind_id, name=serial, serial=serial, model_id=model_row.id, **values
    )
    db.add(row)
    db.commit()
    return row


def enable(db: Session, tmp_path: Path) -> Any:
    settings = settings_with_key(tmp_path)
    set_setting(
        db,
        LENOVO_KEY,
        {"enabled": True, "client_id_encrypted": encrypt_secret(settings, CLIENT_ID)},
        None,
    )
    db.commit()
    return settings


class FakeProducts:
    def __init__(self) -> None:
        self.calls: list[list[str]] = []
        self.fail = False

    def __call__(self, client_id: str, serials: Sequence[str]) -> dict[str, str]:
        assert client_id == CLIENT_ID
        self.calls.append(list(serials))
        if self.fail:
            raise LenovoError("Lenovo lehnt die Client-ID für diese Abfrage ab.")
        found = {
            serial.upper(): f"MONITORS/THINKVISION/T24I-2L/62B0/62B0MAR2EU/{serial}"
            for serial in serials
            if serial.startswith("VN")
        }
        # Kurzform: nach dem Maschinentyp nur der Modellteil
        found.update(
            {
                serial.upper(): f"MONITORS/LCD-MONITORS/BEISPIEL-24/1A2B/C3D4EF/{serial}"
                for serial in serials
                if serial.startswith("VS")
            }
        )
        return found


class FakeFetcher:
    def __init__(self) -> None:
        self.calls: list[list[str]] = []
        self.fail = False

    def __call__(self, client_id: str, serials: Sequence[str]) -> list[WarrantyResult]:
        assert client_id == CLIENT_ID
        self.calls.append(list(serials))
        if self.fail:
            raise LenovoError("Lenovo nicht erreichbar: ConnectError")
        out: list[WarrantyResult] = []
        for serial in serials:
            if serial == "DOPP0001":
                out.append(WarrantyResult(serial=serial, code="101"))
            elif serial == "LEER0001":
                out.append(WarrantyResult(serial=serial, code="100"))
            elif serial.startswith("VN"):
                # Garantie liefert bei Monitoren nur den Katalog ohne Modell
                out += parse_response(answer(serial, "MONITORS/THINKVISION/T24I-2L/62B0"))
            elif serial.startswith("V5"):
                out += parse_response(
                    answer(serial, "MONITORS/THINKVISION/T24I-30/63CF/63CFMAT3EU")
                )
            else:
                out += parse_response(answer(serial))
        return out


@pytest.mark.db
def test_run_lenovo_stores_warranty_purchase_date_and_monitor_mtm(
    db: Session, tmp_path: Path
) -> None:
    laptop = hardware(db, "Notebook", "Lenovo", "21ML0034GE", "PF4XAMPL")
    bought = hardware(
        db, "Notebook", "Lenovo", "21ML0034GE", "PF5XAMPL", purchased_on=date(2025, 1, 2)
    )
    monitor = hardware(db, "Monitor", "Lenovo", "T24i-30", "V5XAMPL1")
    twice = hardware(db, "Notebook", "Lenovo", "21ML0034GE", "DOPP0001")
    unknown = hardware(db, "Notebook", "Lenovo", "21ML0034GE", "LEER0001")
    hardware(db, "Notebook", "Hersteller A", "Modell X", "FREMD001")
    hardware(db, "Notebook", "Lenovo", "21ML0034GE", "ALT00001", status="ausgemustert")
    fake = FakeFetcher()
    products = FakeProducts()

    # Ausgeschaltet: nichts
    assert run_lenovo(db, settings_with_key(tmp_path), fake, pause=0) == {}
    settings = enable(db, tmp_path)
    counts = run_lenovo(db, settings, fake, pause=0, product_fetcher=products)
    assert counts == {"ok": 4, "nicht_gefunden": 1}
    # Nur aktive Lenovo-Geräte; die mehrdeutige Seriennummer mit Maschinentyp erneut
    assert sorted(fake.calls[0]) == sorted(
        ["PF4XAMPL", "PF5XAMPL", "V5XAMPL1", "DOPP0001", "LEER0001"]
    )
    assert fake.calls[1] == ["DOPP0001.21ML"]

    db.expire_all()
    entry = db.get(InventoryWarranty, laptop.id)
    assert entry is not None and entry.status == "ok" and entry.ends_on == date(2028, 3, 14)
    assert entry.entries and len(entry.entries) == 2
    # Kaufdatum nur, wenn es fehlte; mit Eintrag im Verlauf
    assert db.get(InventoryHardware, laptop.id).purchased_on == date(2025, 3, 15)  # type: ignore[union-attr]
    assert db.get(InventoryHardware, bought.id).purchased_on == date(2025, 1, 2)  # type: ignore[union-attr]
    events = db.scalars(
        select(InventoryEvent.text).where(InventoryEvent.hardware_id == laptop.id)
    ).all()
    assert "Kaufdatum 15.03.2025 von Lenovo übernommen" in events
    assert db.get(InventoryWarranty, twice.id).status == "ok"  # type: ignore[union-attr]
    assert db.get(InventoryWarranty, unknown.id).status == "nicht_gefunden"  # type: ignore[union-attr]
    # Monitor: MTM am Modell, PSREF fragt es ab
    model = db.get(InventoryModel, monitor.model_id)
    assert model is not None and model.psref_mtm == "63CFMAT3EU"
    assert mtm_for(db, model) == "63CFMAT3EU"
    # MTM schon aus der Garantie: keine Produktabfrage
    assert products.calls == []

    # Gleich danach nichts fällig
    fake.calls.clear()
    assert run_lenovo(db, settings, fake, pause=0, product_fetcher=products) == {}
    assert fake.calls == []

    # Fehler: Grund steht am Gerät, frühere Daten bleiben, morgen erneut
    stored = db.get(InventoryWarranty, laptop.id)
    assert stored is not None
    stored.checked_at = datetime.now(UTC) - timedelta(days=8)
    db.commit()
    fake.fail = True
    assert run_lenovo(db, settings, fake, pause=0, product_fetcher=products) == {}
    db.expire_all()
    stored = db.get(InventoryWarranty, laptop.id)
    assert stored is not None and stored.status == "ok" and stored.ends_on == date(2028, 3, 14)
    assert stored.error == "Lenovo nicht erreichbar: ConnectError"
    assert stored.checked_at < datetime.now(UTC) - timedelta(days=5)

    # Gibt es keine Daten mehr, verschwinden die alten Angaben (Liste, Filter, Export)
    fake.fail = False

    def gone(client_id: str, serials: Sequence[str]) -> list[WarrantyResult]:
        return [WarrantyResult(serial=serial, code="100") for serial in serials]

    stored.checked_at = datetime.now(UTC) - timedelta(days=8)
    db.commit()
    assert run_lenovo(db, settings, gone, pause=0, product_fetcher=products) == {
        "nicht_gefunden": 1
    }
    db.expire_all()
    stored = db.get(InventoryWarranty, laptop.id)
    assert stored is not None and stored.status == "nicht_gefunden"
    assert (stored.ends_on, stored.entries, stored.in_warranty) == (None, [], None)


@pytest.mark.db
def test_monitor_mtm_from_product_query(db: Session, tmp_path: Path) -> None:
    monitor = hardware(db, "Monitor", "Lenovo", "T24i-2L", "VNA00001")
    other = hardware(db, "Monitor", "Lenovo", "T24mv-30", "VNB00002")
    settings = enable(db, tmp_path)
    fake, products = FakeFetcher(), FakeProducts()
    assert run_lenovo(db, settings, fake, pause=0, product_fetcher=products) == {"ok": 2}
    assert products.calls == [["VNA00001", "VNB00002"]]
    db.expire_all()
    entry = db.get(InventoryWarranty, monitor.id)
    assert entry is not None
    assert (entry.mtm, entry.mtm_error) == ("62B0MAR2EU", "")
    assert entry.product == "MONITORS/THINKVISION/T24I-2L/62B0/62B0MAR2EU/VNA00001"
    model = db.get(InventoryModel, monitor.model_id)
    assert model is not None and model.psref_mtm == "62B0MAR2EU"

    # Lehnt Lenovo die Produktabfrage ab: Garantie bleibt, Grund steht am Gerät
    third = hardware(db, "Monitor", "Lenovo", "E24-28", "VNC00003")
    products.fail = True
    assert run_lenovo(db, settings, fake, pause=0, product_fetcher=products) == {"ok": 1}
    db.expire_all()
    failed = db.get(InventoryWarranty, third.id)
    assert failed is not None and failed.status == "ok" and failed.ends_on is not None
    assert failed.mtm == "" and failed.mtm_error.startswith("Produktabfrage: Lenovo lehnt")
    assert failed.product == "MONITORS/THINKVISION/T24I-2L/62B0"
    assert db.get(InventoryWarranty, other.id).mtm == "62B0MAR2EU"  # type: ignore[union-attr]


@pytest.mark.db
def test_monitor_mtm_from_short_product_id(db: Session, tmp_path: Path) -> None:
    """Lenovo nennt nach dem Maschinentyp nur den Modellteil: beides zusammen ist das MTM."""
    monitor = hardware(db, "Monitor", "Lenovo", "Beispiel 24", "VS000001")
    settings = enable(db, tmp_path)
    fake, products = FakeFetcher(), FakeProducts()
    assert run_lenovo(db, settings, fake, pause=0, product_fetcher=products) == {"ok": 1}
    db.expire_all()
    entry = db.get(InventoryWarranty, monitor.id)
    assert entry is not None and (entry.mtm, entry.mtm_error) == ("1A2BC3D4EF", "")
    model = db.get(InventoryModel, monitor.model_id)
    assert model is not None and model.psref_mtm == "1A2BC3D4EF"


@pytest.mark.db
def test_psref_button_asks_lenovo_for_the_monitor_mtm(db: Session, tmp_path: Path) -> None:
    monitor = hardware(db, "Monitor", "Lenovo", "T24i-2L", "VNA00001")
    settings = enable(db, tmp_path)
    set_setting(db, NINJA_KEY, {"enabled": False, "psref_enabled": True}, None)
    db.commit()
    asked: list[str] = []

    def psref(mtm: str) -> PsrefResult:
        asked.append(mtm)
        return PsrefResult(
            name="ThinkVision T24i-2L",
            url="https://psref.lenovo.com/Detail/X?M=62B0MAR2EU",
            specs=(Spec("Panel", "IPS"),),
        )

    fake, products = FakeFetcher(), FakeProducts()
    editor = client_for(
        ["Bestand.Editor"], "psref-monitor", settings_key_file=settings.settings_key_file
    )
    overrides = cast(FastAPI, editor.app).dependency_overrides
    overrides[get_lenovo_fetcher] = lambda: fake
    overrides[get_lenovo_product_fetcher] = lambda: products
    overrides[get_psref_fetcher] = lambda: psref
    done = editor.post(f"{BASE}/hardware/{monitor.id}/psref", headers=HEADERS)
    assert done.status_code == 200, done.text
    assert asked == ["62B0MAR2EU"]
    assert done.json()["psref"]["name"] == "ThinkVision T24i-2L"
    assert done.json()["warranty"]["mtm"] == "62B0MAR2EU"
    audit = db.scalars(
        select(AuditLog).where(
            AuditLog.action == "bestand.lenovo_abgerufen", AuditLog.object_id == str(monitor.id)
        )
    ).first()
    assert audit is not None and audit.details == {"ergebnis": "ok", "anlass": "psref"}

    # Kein MTM bei Lenovo: 409 mit Verweis auf die Garantie, die Garantie ist gespeichert
    other = hardware(db, "Monitor", "Lenovo", "E24-28", "VNX00009")
    products.fail = True
    refused = editor.post(f"{BASE}/hardware/{other.id}/psref", headers=HEADERS)
    assert refused.status_code == 409
    assert "kein Maschinentyp-Modell geliefert" in refused.json()["detail"]
    db.expire_all()
    assert db.get(InventoryWarranty, other.id).mtm_error  # type: ignore[union-attr]
    failed_audit = db.scalars(
        select(AuditLog).where(
            AuditLog.action == "bestand.lenovo_abgerufen", AuditLog.object_id == str(other.id)
        )
    ).first()
    assert failed_audit is not None
    assert (failed_audit.details or {}).get("anlass") == "psref"
    # Gleich noch einmal: erst nach einer Minute
    again = editor.post(f"{BASE}/hardware/{other.id}/psref", headers=HEADERS)
    assert again.status_code == 429
    assert "bei Lenovo abgefragt" in again.json()["detail"]


@pytest.mark.db
def test_warranty_in_view_list_export_and_refresh(db: Session, tmp_path: Path) -> None:
    laptop = hardware(db, "Notebook", "Lenovo", "21ML0034GE", "PF4XAMPL")
    soon = hardware(db, "Notebook", "Lenovo", "21ML0034GE", "PF6XAMPL")
    hardware(db, "Notebook", "Hersteller A", "Modell X", "FREMD001")
    today = datetime.now(UTC).date()
    db.add(
        InventoryWarranty(
            hardware_id=soon.id,
            status="ok",
            ends_on=today + timedelta(days=20),
            entries=[],
            checked_at=datetime.now(UTC),
        )
    )
    db.commit()
    settings = enable(db, tmp_path)
    fake = FakeFetcher()
    values = {"settings_key_file": settings.settings_key_file}
    editor = client_for(["Bestand.Editor"], "garantie-bearbeiter", **values)
    reader = client_for(["Bestand.Reader"], "garantie-leser", **values)
    for client in (editor, reader):
        cast(FastAPI, client.app).dependency_overrides[get_lenovo_fetcher] = lambda: fake

    assert reader.get(f"{BASE}/hardware/{laptop.id}").json()["warranty"] is None
    url = f"{BASE}/hardware/{laptop.id}/lenovo"
    assert reader.post(url, headers=HEADERS).status_code == 403
    done = editor.post(url, headers=HEADERS)
    assert done.status_code == 200, done.text
    warranty = done.json()["warranty"]
    assert warranty["status"] == "ok" and warranty["ends_on"] == "2028-03-14"
    assert [entry["type"] for entry in warranty["entries"]] == ["Erweiterung", "Basis"]
    assert done.json()["warranty_end"] == "2028-03-14"
    # Gleich noch einmal: erst nach einer Minute
    again = editor.post(url, headers=HEADERS)
    assert again.status_code == 429
    assert len(fake.calls) == 1
    # Auch nach einem Fehler nur einmal je Minute
    fake.fail = True
    failing = f"{BASE}/hardware/{soon.id}/lenovo"
    assert editor.post(failing, headers=HEADERS).json()["warranty"]["error"]
    assert editor.post(failing, headers=HEADERS).status_code == 429
    fake.fail = False
    audit = db.scalars(
        select(AuditLog).where(
            AuditLog.action == "bestand.lenovo_abgerufen", AuditLog.object_id == str(laptop.id)
        )
    ).first()
    assert audit is not None and audit.details == {"ergebnis": "ok"}
    other = db.scalars(
        select(InventoryHardware).where(InventoryHardware.serial == "FREMD001")
    ).one()
    assert editor.post(f"{BASE}/hardware/{other.id}/lenovo", headers=HEADERS).status_code == 409

    # Liste: Filter und Sortierung nach dem Ende der Garantie
    listed = reader.get(f"{BASE}/hardware", params={"warranty": "bald"}).json()
    assert [item["serial"] for item in listed["items"]] == ["PF6XAMPL"]
    running = reader.get(
        f"{BASE}/hardware", params={"warranty": "laeuft", "sort": "garantie-auf"}
    ).json()
    assert [item["serial"] for item in running["items"]] == ["PF6XAMPL", "PF4XAMPL"]
    assert reader.get(f"{BASE}/hardware", params={"warranty": "x"}).status_code == 422
    exported = reader.post(f"{BASE}/hardware/export", json={"warranty": "bald"}, headers=HEADERS)
    assert exported.status_code == 200, exported.text

    # Ausgeschaltet: 409
    set_setting(db, LENOVO_KEY, {"enabled": False}, None)
    db.commit()
    assert editor.post(url, headers=HEADERS).status_code == 409


@pytest.mark.db
def test_admin_lenovo(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    client = admin(settings)
    fake = FakeFetcher()
    cast(FastAPI, client.app).dependency_overrides[get_lenovo_fetcher] = lambda: fake
    url = "/api/admin/settings/lenovo"
    first = client.get(url).json()
    assert (first["enabled"], first["client_id_set"]) == (False, False)
    assert first["stats"]["devices"] == 0
    assert client.put(url, json={"enabled": True}, headers=HEADERS).status_code == 422
    assert (
        client.put(
            url, json={"enabled": True, "client_id": "mit leerzeichen"}, headers=HEADERS
        ).status_code
        == 422
    )
    for bad in ({"enabled": "yes"}, {"enabled": False, "client_id": "abcä"}):
        assert client.put(url, json=bad, headers=HEADERS).status_code == 422, bad
    saved = client.put(url, json={"enabled": True, "client_id": CLIENT_ID}, headers=HEADERS)
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["client_id_set"] is True and CLIENT_ID not in saved.text
    stored = db.scalars(select(AppSetting).where(AppSetting.key == LENOVO_KEY)).one()
    assert CLIENT_ID not in str(stored.value)
    # Prüfen: ohne Gerät mit einer erfundenen Seriennummer, mit Gerät an diesem
    tested = client.post(f"{url}/test", headers=HEADERS)
    assert tested.status_code == 200, tested.text
    assert tested.json() == {"serial_checked": False, "status": "ok"}
    hardware(db, "Notebook", "Lenovo", "21ML0034GE", "PF4XAMPL")
    assert client.post(f"{url}/test", headers=HEADERS).json()["serial_checked"] is True
    assert fake.calls[-1] == ["PF4XAMPL"]
    fake.fail = True
    assert client.post(f"{url}/test", headers=HEADERS).status_code == 502
    # Behalten, dann löschen
    kept = client.put(url, json={"enabled": False}, headers=HEADERS).json()
    assert kept["client_id_set"] is True
    removed = client.put(url, json={"enabled": False, "client_id": ""}, headers=HEADERS).json()
    assert removed["client_id_set"] is False
    # Nur Admins
    reader = client_for(["Bestand.Editor"], "lenovo-kein-admin")
    assert reader.get(url).status_code == 403
