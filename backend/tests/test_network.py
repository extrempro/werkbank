"""IT-Bestand, Netz: DNS-Zonen und Einträge, Zonendateien, Übernahme aus NetBox, DNS-Abgleich
mit Datenbank, Entscheidungen und Rechte."""

from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, admin, settings_with_key
from tests.test_auth import client_for, login_as, make_app
from tests.test_monitoring import NOW, fake_fetch, fake_get
from werkbank.config import Settings
from werkbank.core.app_settings import NETBOX_KEY, NETZ_DNS_KEY, encrypt_secret, set_setting
from werkbank.core.models import AppSetting, AuditLog, Job, JobStatus
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.admin import get_netbox_getter
from werkbank.modules.monitoring.compare import PublicAnswer, suggested_ttl
from werkbank.modules.monitoring.dns_check import (
    DNS_CHECK,
    CheckError,
    DnsCheckConfig,
    Soll,
    load_config,
    load_soll,
    record_run,
    run_check,
)
from werkbank.modules.monitoring.models import MonDnsAccepted, MonDnsRow, MonDnsRun
from werkbank.modules.monitoring.notifications import monitoring_notifications
from werkbank.modules.network.models import NetRecord, NetZone
from werkbank.modules.network.service import absolute_value, relative_record_name, zone_name
from werkbank.modules.network.zonefile import export_zone, parse_zone, relative_name

ZONES_API = "/api/netz/zones"
CHECK_API = "/api/netz/abgleich"
NETBOX_API = "/api/admin/settings/netbox"


# --- ohne Datenbank -------------------------------------------------------------------------


def test_parse_zone_file() -> None:
    text = """$ORIGIN example.com.
$TTL 1h
@ IN SOA ns1.example.com. hostmaster.example.com. ( 2026122201 ; Seriennummer
   3600 600 604800 300 )
  IN NS ns1.example.com.
www 300 IN CNAME web
web IN A 203.0.113.10
@ IN TXT "v=spf1 ; -all" "x"
mail.example.com. IN MX 10 mx.example.org.
fremd.example.org. IN A 192.0.2.1
kaputt IN A 999.1.1.1
x IN HINFO "a" "b"
$INCLUDE andere.zone
"""
    result = parse_zone(text, "example.com")
    got = [(r.name, r.type, r.value, r.ttl) for r in result.records]
    assert got == [
        (
            "@",
            "SOA",
            "ns1.example.com. hostmaster.example.com. 2026122201 3600 600 604800 300",
            None,
        ),
        ("@", "NS", "ns1.example.com.", None),
        ("www", "CNAME", "web", 300),
        ("web", "A", "203.0.113.10", None),
        ("@", "TXT", '"v=spf1 ; -all" "x"', None),
        ("mail", "MX", "10 mx.example.org.", None),
    ]
    assert result.default_ttl == 3600 and result.origin == "example.com"
    assert len(result.errors) == 4
    assert any("liegt nicht in dieser Zone" in error for error in result.errors)
    assert any("HINFO" in error for error in result.errors)
    assert any("$INCLUDE" in error for error in result.errors)
    exported = export_zone(
        "example.com",
        3600,
        [(r.name, r.type, r.value, r.ttl, r.name != "www") for r in result.records],
    )
    assert exported.startswith("$ORIGIN example.com.\n$TTL 3600\n@\tIN\tSOA")
    assert "; nicht aktiv: www\t300\tIN\tCNAME\tweb" in exported
    again = parse_zone(exported, "example.com")
    assert len(again.records) == 5 and not again.errors


def test_names_and_values() -> None:
    assert zone_name(" Example.COM. ") == "example.com"
    assert zone_name("@") is None and zone_name("bad name") is None and zone_name("*.x") is None
    assert relative_name("www.example.com.", "example.com") == "www"
    assert relative_name("example.com.", "example.com") == "@"
    assert relative_name("www", "example.com") == "www"
    assert relative_record_name("mail.example.com", "example.com") == "mail"
    assert relative_record_name("example.org", "example.com") is None
    assert absolute_value("CNAME", "web.example.com") == "web.example.com."
    assert absolute_value("MX", "10 mail.example.com") == "10 mail.example.com."
    assert absolute_value("A", "192.0.2.1") == "192.0.2.1"
    # Zu lange Dateien und zu viele Zeilen brechen nicht
    many = "\n".join(f"h{i} IN A 192.0.2.1" for i in range(30_000))
    assert len(parse_zone(many, "example.com").records) <= 20_000


# --- mit Datenbank --------------------------------------------------------------------------


@pytest.fixture
def db(migrated_db: None, db_session: Session) -> Session:
    for table in (MonDnsRow, MonDnsAccepted, MonDnsRun, NetRecord, NetZone, AppSetting):
        db_session.execute(delete(table))
    db_session.execute(delete(Job).where(Job.type == DNS_CHECK))
    db_session.commit()
    return db_session


def netbox_settings(db: Session, settings: Settings) -> None:
    set_setting(
        db,
        NETBOX_KEY,
        {
            "url": "https://netbox.example.com",
            "token_encrypted": encrypt_secret(settings, "geheimer-token"),
            "view_id": None,
            "ca_pem": None,
        },
        None,
    )
    set_setting(
        db, NETZ_DNS_KEY, {"enabled": True, "resolver": "cloudflare", "compare_ttl": True}, None
    )
    db.commit()


def import_netbox(db: Session, settings: Settings) -> dict[str, Any]:
    """Alle DNS-Zonen über „Aus NetBox holen“ übernehmen; liefert die Vorschau"""
    app = make_app(settings)
    app.dependency_overrides[get_netbox_getter] = lambda: fake_get
    client = client_for(app)
    login_as(client, ["Netz.Editor"], oid="netz-import")

    def post(path: str, body: dict[str, Any]) -> Any:
        response = client.post(f"/api/austausch{path}", json=body, headers=HEADERS)
        assert response.status_code == 200, response.text
        return response.json()

    fetched = post("/netbox/holen", {"art": "alle_netze", "parts": ["dns_zonen"]})
    files = {"files": [{"name": file["name"], "data": file["data"]} for file in fetched["files"]]}
    preview: dict[str, Any] = post("/import/preview", files)
    rows = {row["key"]: row["digest"] for row in preview["rows"] if row["status"] == "neu"}
    if rows:
        post("/import/apply", {**files, "rows": rows})
    return {**preview, "notes": fetched["notes"]}


def run(db: Session, settings: Settings) -> MonDnsRun | None:
    return record_run(db, settings, checker=lambda c, s: run_check(c, s, fetch=fake_fetch))


@pytest.mark.db
def test_netbox_import_then_remove(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    netbox_settings(db, settings)
    client = admin(settings)
    shown = client.get(NETBOX_API).json()
    assert shown["configured"] is True and shown["token_set"] is True
    assert "geheimer-token" not in str(shown)

    preview = import_netbox(db, settings)
    failed = [row["reason"] for row in preview["rows"] if row["status"] == "fehler"]
    assert failed == []
    # Einen Typ, den die Werkbank nicht führt, nennt schon das Holen
    assert any("Diese Typen kennt die Werkbank nicht" in note for note in preview["notes"])
    zones = {zone.name: zone for zone in db.scalars(select(NetZone))}
    assert set(zones) == {"example.com", "168.192.in-addr.arpa", "alt.example.org"}
    assert zones["168.192.in-addr.arpa"].kind == "intern"
    assert zones["168.192.in-addr.arpa"].check == "keine"
    assert zones["alt.example.org"].check == "keine"  # in NetBox nicht aktiv
    assert zones["example.com"].check == "oeffentlich"
    records = list(
        db.scalars(select(NetRecord).where(NetRecord.zone_id == zones["example.com"].id))
    )
    assert len(records) == 6
    alt = next(record for record in records if record.name == "alt")
    assert alt.active is False
    # Zweites Mal: Es bleibt nichts
    assert import_netbox(db, settings)["rows"] == []

    # Anbindung entfernen: Token und Adresse sind weg
    removed = client.delete(NETBOX_API, headers=HEADERS)
    assert removed.status_code == 200 and removed.json()["configured"] is False
    assert db.get(AppSetting, NETBOX_KEY) is None
    assert client.delete(NETBOX_API, headers=HEADERS).status_code == 404
    actions = set(db.scalars(select(AuditLog.action)))
    assert {"austausch.importiert", "einstellungen.netbox_entfernt"} <= actions


@pytest.mark.db
def test_check_reads_zones_from_werkbank(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    netbox_settings(db, settings)
    assert run(db, settings) is None  # noch keine Zone
    import_netbox(db, settings)
    config = load_config(db, settings)
    assert config == DnsCheckConfig(resolver="cloudflare", compare_ttl=True)
    soll = load_soll(db)
    assert {zone["name"] for zone in soll.zones} == {
        "example.com",
        "168.192.in-addr.arpa",
        "alt.example.org",
    }
    first = run(db, settings)
    assert first is not None and first.status == "ok"
    assert first.counts == {"ok": 3, "abweichend": 1, "inaktiv": 1}
    row = db.scalars(select(MonDnsRow).where(MonDnsRow.key == "www.example.com|A")).one()
    assert str(row.data["netbox_url"]).startswith("/bestand/netz/dns/")
    events = list(monitoring_notifications(db, settings, NOW))
    assert [(e.kind, e.title, e.link) for e in events] == [
        (
            "monitoring.dns_abweichung",
            "DNS-Abgleich: eine neue Abweichung",
            "/bestand/netz/abgleich?ansicht=neu",
        )
    ]
    run(db, settings)
    assert list(monitoring_notifications(db, settings, NOW)) == []

    def broken(config: DnsCheckConfig, soll: Soll) -> Any:
        raise CheckError("Resolver nicht erreichbar.")

    failed = record_run(db, settings, checker=broken)
    assert failed is not None and failed.status == "fehlgeschlagen"
    assert [e.kind for e in monitoring_notifications(db, settings, NOW)] == [
        "monitoring.dns_fehlgeschlagen"
    ]
    # Ausgeschaltet: kein Lauf
    set_setting(db, NETZ_DNS_KEY, {"enabled": False}, None)
    db.commit()
    assert run(db, settings) is None


def seeded(db: Session, settings: Settings) -> None:
    netbox_settings(db, settings)
    import_netbox(db, settings)
    run(db, settings)


@pytest.mark.db
def test_check_api_rights_decisions_and_adopt(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    seeded(db, settings)
    client = client_for(make_app(settings))
    login_as(client, ["Monitoring.Reader"], oid="mon-leser")
    assert client.get(CHECK_API).status_code == 403  # das Recht dafür ist jetzt „Netz“
    login_as(client, ["Netz.Reader"], oid="netz-leser")
    data = client.get(CHECK_API).json()
    assert data["enabled"] is True and data["result_run"]["counts"]["abweichend"] == 1
    mail = next(row for row in data["rows"] if row["key"] == "mail.example.com|A")
    assert mail["expected"] == ["192.0.2.5"] and mail["public"] == ["192.0.2.6"]
    assert mail["link"].startswith("/bestand/netz/dns/")
    key = "mail.example.com|A"
    for path, payload in (
        ("accept", {"key": key, "reason": "x"}),
        ("reopen", {"key": key}),
        ("adopt", {"key": key}),
        ("run", {}),
    ):
        assert client.post(f"{CHECK_API}/{path}", json=payload, headers=HEADERS).status_code == 403

    login_as(client, ["Netz.Reader", "Netz.Editor"], oid="netz-pflege")
    body = {"key": key, "reason": "Wird\nbald umgezogen"}
    assert client.post(f"{CHECK_API}/accept", json=body, headers=HEADERS).status_code == 200
    assert client.post(f"{CHECK_API}/accept", json=body, headers=HEADERS).status_code == 409
    assert client.get(f"{CHECK_API}/summary").json()["deviations"] == 1
    assert client.post(f"{CHECK_API}/reopen", json={"key": key}, headers=HEADERS).status_code == 200
    assert client.post(f"{CHECK_API}/reopen", json={"key": key}, headers=HEADERS).status_code == 404

    ok_key = next(row["key"] for row in data["rows"] if row["status"] == "ok")
    assert (
        client.post(f"{CHECK_API}/adopt", json={"key": ok_key}, headers=HEADERS).status_code == 422
    )
    assert (
        client.post(f"{CHECK_API}/adopt", json={"key": "x.y|A"}, headers=HEADERS).status_code == 404
    )
    adopted = client.post(f"{CHECK_API}/adopt", json={"key": key}, headers=HEADERS)
    assert adopted.status_code == 200, adopted.text
    assert adopted.json() == {
        "added": 1,
        "removed": 1,
        "deactivated": 0,
        "rechecked": 0,
        "ttl": None,
        "cname": None,
        "recheck": True,
    }
    # Bis zum neuen Lauf: übernommen, mit neuem Soll, keine Abweichung und nicht noch einmal
    marked = next(row for row in client.get(CHECK_API).json()["rows"] if row["key"] == key)
    assert marked["status"] == "uebernommen" and marked["expected"] == ["192.0.2.6"]
    assert marked["can_adopt"] is False and marked["missing"] == marked["extra"] == []
    assert client.get(f"{CHECK_API}/summary").json()["deviations"] == 1
    for path, payload in (("adopt", {"key": key}), ("accept", {"key": key, "reason": "x"})):
        assert client.post(f"{CHECK_API}/{path}", json=payload, headers=HEADERS).status_code == 422
    values = [
        record.value
        for record in db.scalars(
            select(NetRecord).where(NetRecord.name == "mail", NetRecord.type == "A")
        )
    ]
    assert values == ["192.0.2.6"]
    # Der nächste Abgleich ist vorgezogen
    planned = list(
        db.scalars(select(Job).where(Job.type == DNS_CHECK, Job.status == JobStatus.PLANNED))
    )
    assert len(planned) == 1 and planned[0].scheduled_at <= now_utc() + timedelta(seconds=1)
    assert run(db, settings) is not None
    assert client.get(CHECK_API).json()["result_run"]["counts"].get("abweichend", 0) == 0
    assert "abgleich.oeffentlich_uebernommen" in set(db.scalars(select(AuditLog.action)))


def adopt_setup(
    db: Session, tmp_path: Path, records: list[dict[str, Any]]
) -> tuple[Any, NetZone, Settings]:
    settings = settings_with_key(tmp_path)
    netbox_settings(db, settings)
    zone = NetZone(name="example.com", kind="oeffentlich", check="oeffentlich", default_ttl=3600)
    db.add(zone)
    db.flush()
    db.add_all(NetRecord(zone_id=zone.id, **record) for record in records)
    db.commit()
    client = client_for(make_app(settings))
    login_as(client, ["Netz.Reader", "Netz.Editor"], oid="netz-pflege")
    return client, zone, settings


def check_with(db: Session, settings: Settings, answers: dict[str, PublicAnswer]) -> None:
    """Ein Lauf mit festen Antworten je „Name|Typ“ statt des Resolvers."""
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(
            "werkbank.modules.monitoring.dns_check.resolve",
            lambda _fetch, _resolver, fqdn, kind: answers.get(f"{fqdn}|{kind}", PublicAnswer()),
        )
        assert record_run(db, settings) is not None


def status_of(client: Any, key: str) -> dict[str, Any]:
    rows = client.get(CHECK_API).json()["rows"]
    found: dict[str, Any] = next(row for row in rows if row["key"] == key)
    return found


NS = [f"ns{number}.example.net." for number in (1, 2)]


@pytest.mark.db
@pytest.mark.parametrize("old", [["ns1.example.net", "ns2.example.net."], ["ns1.alt.example."]])
def test_adopt_takes_ttl_and_ends_in_order(db: Session, tmp_path: Path, old: list[str]) -> None:
    client, zone, settings = adopt_setup(
        db, tmp_path, [{"name": "@", "type": "NS", "value": value, "note": "x"} for value in old]
    )
    answers = {"example.com|NS": PublicAnswer(values=NS, ttl=85012)}
    check_with(db, settings, answers)
    row = status_of(client, "example.com|NS")
    assert (row["public_ttl"], row["zone_ttl"], row["suggested_ttl"]) == (85012, 3600, 86400)
    assert row["can_adopt"] is True
    body: dict[str, Any] = {"key": "example.com|NS"}
    for ttl in (3600, -1, 2**31):
        answer = client.post(f"{CHECK_API}/adopt", json={**body, "ttl": ttl}, headers=HEADERS)
        assert answer.status_code == 422
    done = client.post(f"{CHECK_API}/adopt", json={**body, "ttl": 86400}, headers=HEADERS)
    assert done.status_code == 200 and done.json()["ttl"] == 86400
    records = list(db.scalars(select(NetRecord).where(NetRecord.zone_id == zone.id)))
    assert len(records) == 2 and {record.ttl for record in records} == {86400}
    if len(old) == 2:
        # Gleiche Werte bleiben samt Notiz stehen, auch ohne Punkt am Ende geschrieben
        assert done.json()["added"] == done.json()["removed"] == 0
        assert {record.note for record in records} == {"x"}
    check_with(db, settings, answers)
    assert status_of(client, "example.com|NS")["status"] == "ok"


@pytest.mark.db
def test_adopt_switches_check_and_inactive_back_on(db: Session, tmp_path: Path) -> None:
    client, _, settings = adopt_setup(
        db,
        tmp_path,
        [
            {"name": "@", "type": "NS", "value": NS[0]},
            {"name": "@", "type": "NS", "value": NS[1], "checked": False},
            {"name": "www", "type": "A", "value": "192.0.2.1", "active": False, "note": "x"},
        ],
    )
    answers = {
        "example.com|NS": PublicAnswer(values=NS, ttl=300),
        "www.example.com|A": PublicAnswer(values=["192.0.2.1"], ttl=7000),
    }
    check_with(db, settings, answers)
    first = client.post(f"{CHECK_API}/adopt", json={"key": "example.com|NS"}, headers=HEADERS)
    assert first.json()["rechecked"] == 1 and first.json()["added"] == 0
    second = client.post(
        f"{CHECK_API}/adopt", json={"key": "www.example.com|A", "ttl": 7200}, headers=HEADERS
    )
    assert second.json()["added"] == 1 and second.json()["removed"] == 0
    assert db.scalars(select(NetRecord.note).where(NetRecord.name == "www")).all() == ["x"]
    check_with(db, settings, answers)
    assert {row["status"] for row in client.get(CHECK_API).json()["rows"]} == {"ok"}


@pytest.mark.db
def test_adopt_brings_cname_once(db: Session, tmp_path: Path) -> None:
    client, _, settings = adopt_setup(
        db,
        tmp_path,
        [
            {"name": "www", "type": "A", "value": "192.0.2.1"},
            {"name": "www", "type": "AAAA", "value": "2001:db8::1"},
            {"name": "@", "type": "A", "value": "192.0.2.1"},
        ],
    )
    target = PublicAnswer(cname="ziel.example.net")
    answers = {
        "www.example.com|A": target,
        "www.example.com|AAAA": target,
        "example.com|A": target,
        "www.example.com|CNAME": PublicAnswer(values=["ziel.example.net."], ttl=300),
    }
    check_with(db, settings, answers)

    def adopt(key: str) -> Any:
        return client.post(f"{CHECK_API}/adopt", json={"key": key}, headers=HEADERS).json()

    assert adopt("www.example.com|A")["cname"] == "ziel.example.net."
    assert adopt("www.example.com|AAAA")["cname"] is None
    assert adopt("example.com|A")["cname"] is None  # an der Spitze der Zone nicht erlaubt
    cnames = db.scalars(select(NetRecord.value).where(NetRecord.type == "CNAME")).all()
    assert cnames == ["ziel.example.net."]
    check_with(db, settings, answers)
    assert status_of(client, "www.example.com|CNAME")["status"] == "ok"
    assert status_of(client, "www.example.com|A")["status"] == "inaktiv"


@pytest.mark.db
def test_adopt_during_a_run_stays_marked(db: Session, tmp_path: Path) -> None:
    client, _, settings = adopt_setup(
        db, tmp_path, [{"name": "www", "type": "A", "value": "192.0.2.1"}]
    )
    key = "www.example.com|A"
    answers = {key: PublicAnswer(values=["192.0.2.2"], ttl=300)}
    check_with(db, settings, answers)
    config = load_config(db, settings)
    assert config is not None

    def adopted_meanwhile(config: DnsCheckConfig, soll: Soll) -> Any:
        done = client.post(f"{CHECK_API}/adopt", json={"key": key}, headers=HEADERS)
        assert done.status_code == 200
        with pytest.MonkeyPatch.context() as patch:
            patch.setattr(
                "werkbank.modules.monitoring.dns_check.resolve", lambda *_args: answers[key]
            )
            return run_check(config, soll)

    assert record_run(db, settings, checker=adopted_meanwhile) is not None
    assert status_of(client, key)["status"] == "uebernommen"
    check_with(db, settings, answers)
    assert status_of(client, key)["status"] == "ok"


@pytest.mark.db
def test_adopt_ttl_of_older_runs_and_without_a_given_value(db: Session, tmp_path: Path) -> None:
    """Zeilen aus Läufen vor 0.412.0 nennen die TTL nur im Hinweis; eine ältere Oberfläche schickt
    keine TTL mit. Beides lässt sich trotzdem übernehmen."""
    client, _, settings = adopt_setup(
        db, tmp_path, [{"name": "www", "type": "A", "value": "192.0.2.1"}]
    )
    key = "www.example.com|A"
    answers = {key: PublicAnswer(values=["192.0.2.1"], ttl=7001)}
    check_with(db, settings, answers)
    row = db.scalars(select(MonDnsRow).where(MonDnsRow.key == key)).one()
    new = ("public_ttl", "zone_ttl", "cname")
    row.data = {name: value for name, value in row.data.items() if name not in new}
    db.commit()
    shown = status_of(client, key)
    assert shown["can_adopt"] is True and shown["adopt_blocked"] is None
    assert (shown["public_ttl"], shown["zone_ttl"], shown["suggested_ttl"]) == (7001, 3600, 7200)
    done = client.post(f"{CHECK_API}/adopt", json={"key": key}, headers=HEADERS)
    assert done.status_code == 200 and done.json()["ttl"] == 7200
    db.expire_all()  # die Übernahme lief in einer anderen Sitzung
    check_with(db, settings, answers)
    assert status_of(client, key)["status"] == "ok"


@pytest.mark.db
def test_adopt_names_the_reason_when_only_the_second_server_differs(
    db: Session, tmp_path: Path
) -> None:
    client, _, settings = adopt_setup(
        db, tmp_path, [{"name": "www", "type": "A", "value": "192.0.2.1"}]
    )
    key = "www.example.com|A"
    check_with(db, settings, {key: PublicAnswer(values=["192.0.2.1"], ttl=300)})
    row = db.scalars(select(MonDnsRow).where(MonDnsRow.key == key)).one()
    row.status, row.data = "abweichend", {**row.data, "second": []}
    db.commit()
    shown = status_of(client, key)
    assert shown["can_adopt"] is False and "nur der zweite" in shown["adopt_blocked"]
    answer = client.post(f"{CHECK_API}/adopt", json={"key": key}, headers=HEADERS)
    assert answer.status_code == 409 and "nur der zweite" in answer.json()["detail"]


def test_suggested_ttl_keeps_full_minutes_and_rounds_up_the_rest() -> None:
    for kept in (60, 300, 1500, 5400, 86400, 1209600):
        assert suggested_ttl(kept) == kept
    for measured, wanted in ((0, 60), (299, 300), (6912, 7200), (85012, 86400), (999999, 999999)):
        assert suggested_ttl(measured) == wanted


@pytest.mark.db
def test_zones_and_records_crud(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    client = client_for(make_app(settings))
    login_as(client, ["Bestand.Reader"], oid="bestand")
    assert client.get(ZONES_API).status_code == 403
    login_as(client, ["Netz.Reader"], oid="netz-leser")
    assert client.get(ZONES_API).json() == {"zones": [], "can_edit": False, "departments": []}
    assert client.post(ZONES_API, json={"name": "example.com"}, headers=HEADERS).status_code == 403

    login_as(client, ["Netz.Reader", "Netz.Editor"], oid="netz-pflege")
    for bad in ("@", "zwei worte", "*.example.com", "x" * 300):
        assert client.post(ZONES_API, json={"name": bad}, headers=HEADERS).status_code == 422
    created = client.post(
        ZONES_API,
        json={"name": "Example.COM.", "provider": "Anbieter\nA", "default_ttl": 3600},
        headers=HEADERS,
    )
    assert created.status_code == 200, created.text
    zone = created.json()
    assert zone["name"] == "example.com" and zone["provider"] == "Anbieter A"
    assert client.post(ZONES_API, json={"name": "example.com"}, headers=HEADERS).status_code == 409
    # Verträge nur mit Leserecht im Budget
    assert (
        client.put(
            f"{ZONES_API}/{zone['id']}",
            json={"name": "example.com", "contract_id": 1},
            headers=HEADERS,
        ).status_code
        == 403
    )
    assert client.get("/api/netz/choices/contracts").status_code == 403

    records = f"{ZONES_API}/{zone['id']}/records"
    bad_records: list[dict[str, object]] = [
        {"name": "www", "type": "A", "value": "999.1.1.1"},
        {"name": "www", "type": "AAAA", "value": "192.0.2.1"},
        {"name": "www.example.org.", "type": "A", "value": "192.0.2.1"},
        {"name": "www", "type": "HINFO", "value": "a b"},
        {"name": "www", "type": "TXT", "value": "a\u0000b"},
        {"name": "www", "type": "A", "value": "192.0.2.1", "ttl": -1},
    ]
    for bad_record in bad_records:
        response = client.post(records, json=bad_record, headers=HEADERS)
        assert response.status_code == 422, bad_record
    www = client.post(
        records,
        json={"name": "WWW", "type": "a", "value": "192.0.2.1", "ttl": 300},
        headers=HEADERS,
    )
    assert www.status_code == 200, www.text
    assert www.json()["fqdn"] == "www.example.com" and www.json()["status"] == "offen"
    same = {"name": "www", "type": "A", "value": " 192.0.2.1 "}
    assert client.post(records, json=same, headers=HEADERS).status_code == 409
    other = client.post(
        records,
        json={"name": "www", "type": "A", "value": "192.0.2.2", "checked": False},
        headers=HEADERS,
    ).json()
    assert other["status"] == "ohne_pruefung"
    updated = client.put(
        f"/api/netz/records/{other['id']}",
        json={"name": "www", "type": "A", "value": "192.0.2.3", "note": "Ersatz"},
        headers=HEADERS,
    )
    assert updated.status_code == 200 and updated.json()["value"] == "192.0.2.3"
    detail = client.get(f"{ZONES_API}/{zone['id']}").json()
    assert len(detail["records"]) == 2 and detail["can_edit"] is True
    assert detail["can_pick_contract"] is False and "SOA" in detail["checked_types"]
    assert client.delete(f"/api/netz/records/{other['id']}", headers=HEADERS).status_code == 200
    assert client.delete(f"/api/netz/records/{other['id']}", headers=HEADERS).status_code == 404
    assert client.get(f"{ZONES_API}/999999").status_code == 404
    assert client.get(f"{ZONES_API}/99999999999").status_code == 422

    # Mit Budget-Leserecht: Vertrag wählbar, unbekannter Vertrag 422
    login_as(client, ["Netz.Reader", "Netz.Editor", "Budget.Reader"], oid="netz-budget")
    assert client.get("/api/netz/choices/contracts").status_code == 200
    assert (
        client.put(
            f"{ZONES_API}/{zone['id']}",
            json={"name": "example.com", "contract_id": 999999},
            headers=HEADERS,
        ).status_code
        == 422
    )
    deleted = client.delete(f"{ZONES_API}/{zone['id']}", headers=HEADERS)
    assert deleted.status_code == 200 and deleted.json() == {"records": 1}
    assert db.scalars(select(NetRecord)).first() is None
    actions = set(db.scalars(select(AuditLog.action)))
    assert {"zone.angelegt", "eintrag.angelegt", "eintrag.geaendert", "zone.geloescht"} <= actions


@pytest.mark.db
def test_record_search_and_state_per_zone(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    seeded(db, settings)
    client = client_for(make_app(settings))
    search = "/api/netz/records/suche"
    assert client.get(search, params={"q": "mail"}).status_code == 401
    login_as(client, ["Budget.Reader"], oid="ohne-netz")
    assert client.get(search, params={"q": "mail"}).status_code == 403
    login_as(client, ["Netz.Reader"], oid="netz-leser")

    def found(query: str) -> list[tuple[str, str]]:
        response = client.get(search, params={"q": query})
        assert response.status_code == 200, response.text
        return [(hit["fqdn"], hit["type"]) for hit in response.json()["hits"]]

    # Voller Name, Wert und Typ zusammen; Platzhalter der Datenbank sind Text
    assert ("mail.example.com", "A") in found("mail.example.com")
    assert found("192.0.2.5 a mail") == [("mail.example.com", "A")]
    assert found("%%") == [] and found("m") == [] and found("m .") == []
    # Mit Punkt am Ende wie in Zonendateien, der genaue Name steht vorn
    assert found("mail.example.com.")[0] == ("mail.example.com", "A")
    assert found("a " * 50 + "mail") == found("a mail")
    assert client.get(search, params={"q": "x" * 121}).status_code == 422

    zone = next(z for z in client.get(ZONES_API).json()["zones"] if z["name"] == "example.com")
    assert zone["problems"] == 1 and zone["ok"] > 0

    # Die extern verwaltete Subdomain prüft der Abgleich nicht
    def counts(zone: dict[str, Any]) -> tuple[int, ...]:
        return tuple(zone[key] for key in ("records", "ok", "differing", "kept", "inactive"))

    before = counts(zone)
    assert before[0] > sum(before[1:]) and before[2] == 1 and before[4] == 1
    row = db.scalars(select(NetZone).where(NetZone.name == "example.com")).one()
    for number in range(25):
        db.add(NetRecord(zone_id=row.id, name=f"neu{number:02}", type="A", value="192.0.2.77"))
    db.commit()
    # Neue Einträge kennt der letzte Abgleich nicht: Sie gelten nicht als „stimmt“
    zone = next(z for z in client.get(ZONES_API).json()["zones"] if z["name"] == "example.com")
    assert counts(zone) == (before[0] + 25, *before[1:])
    # Ohne Prüfung zählt nichts mehr als Stand
    row.check = "keine"
    db.commit()
    zone = next(z for z in client.get(ZONES_API).json()["zones"] if z["name"] == "example.com")
    assert counts(zone) == (before[0] + 25, 0, 0, 0, 0)
    out = client.get(search, params={"q": "192.0.2.77"}).json()
    assert len(out["hits"]) == 20 and out["more"] is True


@pytest.mark.db
def test_zonefile_export_and_bulk(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    client = client_for(make_app(settings))
    login_as(client, ["Netz.Reader", "Netz.Editor"], oid="netz-pflege")
    zone = client.post(ZONES_API, json={"name": "example.com"}, headers=HEADERS).json()
    base = f"{ZONES_API}/{zone['id']}"
    client.post(
        f"{base}/records", json={"name": "alt", "type": "A", "value": "192.0.2.9"}, headers=HEADERS
    )
    text = "$TTL 600\n@ IN NS ns1.example.net.\nwww IN A 192.0.2.1\nwww IN A 192.0.2.1\nx IN A 1\n"
    preview = client.post(f"{base}/import/preview", json={"text": text}, headers=HEADERS).json()
    assert preview["read"] == 3 and preview["new"] == 2 and preview["same"] == 0
    assert preview["removed"] == 0 and len(preview["errors"]) == 1
    replace = client.post(
        f"{base}/import/preview", json={"text": text, "mode": "ersetzen"}, headers=HEADERS
    ).json()
    assert replace["removed"] == 1 and replace["removed_samples"][0]["name"] == "alt"
    assert db.scalars(select(NetRecord).where(NetRecord.name == "www")).first() is None
    wrong = client.post(
        f"{base}/import/apply",
        json={"text": "$ORIGIN example.org.\nwww IN A 192.0.2.1\n"},
        headers=HEADERS,
    )
    assert wrong.status_code == 422
    applied = client.post(
        f"{base}/import/apply", json={"text": text, "mode": "ersetzen"}, headers=HEADERS
    )
    assert applied.status_code == 200
    names = sorted(record.name for record in db.scalars(select(NetRecord)))
    assert names == ["@", "www"]
    db.expire_all()
    assert db.get(NetZone, zone["id"]).default_ttl == 600  # type: ignore[union-attr]

    exported = client.get(f"{base}/zonefile")
    assert exported.status_code == 200
    assert exported.headers["content-disposition"] == 'attachment; filename="example.com.zone"'
    assert "www\tIN\tA\t192.0.2.1" in exported.text
    excel = client.post(f"{base}/export", json={}, headers=HEADERS)
    assert excel.status_code == 200 and excel.content[:2] == b"PK"

    ids = [record.id for record in db.scalars(select(NetRecord).order_by(NetRecord.id))]
    ttl = {"ids": ids, "action": "ttl", "ttl": 300}
    preview_bulk = client.post("/api/netz/records/bulk/preview", json=ttl, headers=HEADERS).json()
    assert preview_bulk["affected"] == 2 and preview_bulk["samples"][0]["after"] == "300 s"
    done = client.post("/api/netz/records/bulk/apply", json=ttl, headers=HEADERS).json()
    assert done["affected"] == 2
    again = client.post("/api/netz/records/bulk/preview", json=ttl, headers=HEADERS).json()
    assert again["affected"] == 0 and again["groups"][1] == {
        "kind": "gleich",
        "count": 2,
        "reason": "",
    }
    off = {"ids": ids[:1], "action": "pruefung", "on": False}
    assert (
        client.post("/api/netz/records/bulk/apply", json=off, headers=HEADERS).json()["affected"]
        == 1
    )
    gone = {"ids": ids, "action": "loeschen"}
    assert (
        client.post("/api/netz/records/bulk/apply", json=gone, headers=HEADERS).json()["affected"]
        == 2
    )
    assert db.scalars(select(NetRecord)).first() is None
    login_as(client, ["Netz.Reader"], oid="netz-leser")
    assert (
        client.post("/api/netz/records/bulk/preview", json=gone, headers=HEADERS).status_code == 403
    )
    assert (
        client.post(f"{base}/import/preview", json={"text": text}, headers=HEADERS).status_code
        == 403
    )


@pytest.mark.db
def test_netz_dns_settings(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    client = admin(settings)
    base = "/api/admin/settings/netz-dns"
    assert client.get(base).json()["enabled"] is False
    assert (
        client.put(
            base, json={"enabled": True, "resolver": "gibtsnicht"}, headers=HEADERS
        ).status_code
        == 422
    )
    saved = client.put(
        base, json={"enabled": True, "resolver": "quad9", "compare_ttl": False}, headers=HEADERS
    )
    assert saved.status_code == 200
    assert saved.json()["resolver"] == "quad9" and saved.json()["compare_ttl"] is False
    assert load_config(db, settings) == DnsCheckConfig(resolver="quad9", compare_ttl=False)


# --- Angriffstests aus der Nachprüfung 0.302.0 ----------------------------------------------


def test_values_must_survive_the_zonefile() -> None:
    from werkbank.modules.network.zonefile import valid_value

    # „;“, „(“ und „)“ nur in Anführungszeichen, Anführungszeichen geschlossen
    for bad in ('"x (', "a ; b", '"unclosed', "x )", "a\\"):
        assert valid_value("TXT", bad) is not None, bad
    assert valid_value("TXT", '"v=spf1 ; -all" "(x)"') is None
    assert valid_value("TXT", '"a \\" b"') is None
    # Aufbau von MX, SRV, SOA und Namen
    assert valid_value("MX", "not a mx") is not None
    assert valid_value("MX", "10 mail") is None
    assert valid_value("SRV", "10 5 443") is not None
    assert valid_value("SOA", "ns1 host 1 2 3 4") is not None
    assert valid_value("CNAME", "a b") is not None
    # Export lässt Werte weg, die die Datei verändern würden (ältere Daten)
    text = export_zone(
        "example.com",
        None,
        [("a", "TXT", '"x (', None, True), ("b", "A", "192.0.2.1", None, True)],
    )
    assert "x (" not in text and "b\tIN\tA\t192.0.2.1" in text
    again = parse_zone(text, "example.com")
    assert [(r.name, r.type) for r in again.records] == [("b", "A")]


def test_parser_limits_and_odd_ttls() -> None:
    from werkbank.modules.network.zonefile import MAX_LINES

    for text in (
        "www ² IN A 192.0.2.1",
        "www " + "9" * 5000 + " IN A 192.0.2.1",
        "www " + "9" * 5000 + "s IN A 192.0.2.1",
        "$TTL ²",
        "$TTL " + "9" * 5000,
    ):
        result = parse_zone(text, "example.com")  # kein Fehler beim Lesen
        assert result.incomplete is None
    long = "; Kommentar\n" * MAX_LINES + "h0 IN A 192.0.2.1\n"
    result = parse_zone(long, "example.com")
    assert result.incomplete is not None and result.records == []
    huge_type = parse_zone("www IN " + "X" * 100_000 + " a", "example.com")
    assert all(len(error) < 200 for error in huge_type.errors)
    # Bindestrich am Anfang eines Labels, CNAME an der Spitze, zu lange Namen
    assert parse_zone("a.-b IN A 192.0.2.1", "example.com").records == []
    assert parse_zone("@ IN CNAME x", "example.com").records == []
    label = "a" * 63
    assert (
        parse_zone(f"{label}.{label}.{label}.{label} IN A 192.0.2.1", "example.com").records == []
    )
    assert zone_name("a.-b.com") is None


def test_caa_answer_cannot_smuggle_lines() -> None:
    from werkbank.modules.monitoring.dnswire import _rdata, _Reader

    content = b"ca.example\nevil\tIN A 203.0.113.66"
    raw = bytes([0, 5]) + b"issue" + content
    value = _rdata(_Reader(raw), "CAA", len(raw))
    assert "\n" not in value and "\t" not in value
    assert value.startswith('0 issue "ca.example\\010evil\\009')


@pytest.mark.db
def test_adopt_rejects_values_that_would_break_the_zone(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    seeded(db, settings)
    client = client_for(make_app(settings))
    login_as(client, ["Netz.Reader", "Netz.Editor"], oid="netz-pflege")
    latest = db.scalars(select(MonDnsRun).order_by(MonDnsRun.id.desc())).first()
    assert latest is not None
    row = db.scalars(
        select(MonDnsRow).where(MonDnsRow.run_id == latest.id, MonDnsRow.status == "abweichend")
    ).first()
    assert row is not None
    row.data = {**row.data, "netbox": [], "public": ['"x (']}
    row.type = "TXT"
    row.key = row.key.replace("|A", "|TXT")
    db.commit()
    answer = client.post(f"{CHECK_API}/adopt", json={"key": row.key}, headers=HEADERS)
    assert answer.status_code == 422 and "nicht übernehmen" in answer.json()["detail"]
    zone_ids = list(db.scalars(select(NetZone.id)))
    text = "".join(client.get(f"{ZONES_API}/{zone_id}/zonefile").text for zone_id in zone_ids)
    assert "x (" not in text


@pytest.mark.db
def test_zone_rules_contract_audit_and_races(db: Session, tmp_path: Path) -> None:
    from werkbank.modules.budget.models import BudgetContract, BudgetPartner

    settings = settings_with_key(tmp_path)
    client = client_for(make_app(settings))
    partner = BudgetPartner(name="Firma A")
    db.add(partner)
    db.flush()
    contract = BudgetContract(
        title="DNS-Vertrag",
        partner_id=partner.id,
        starts_on=now_utc().date(),
        net_cents=100,
        tax_rate_bp=0,
        amount_cents=100,
        interval="monatlich",
    )
    db.add(contract)
    db.commit()

    # Interne Zonen gehen nie an einen öffentlichen Resolver
    login_as(client, ["Netz.Reader", "Netz.Editor", "Budget.Reader"], oid="netz-budget")
    internal = {"name": "intern.example", "kind": "intern", "check": "oeffentlich"}
    assert client.post(ZONES_API, json=internal, headers=HEADERS).status_code == 422
    zone = client.post(
        ZONES_API, json={"name": "example.com", "contract_id": contract.id}, headers=HEADERS
    ).json()
    assert zone["contract"]["title"] == "DNS-Vertrag"

    # Ohne Budget-Recht: keine Kennung des Vertrags, und lösen geht nicht
    login_as(client, ["Netz.Reader", "Netz.Editor"], oid="netz-pflege")
    shown = client.get(f"{ZONES_API}/{zone['id']}").json()["zone"]["contract"]
    assert shown == {"id": 0, "title": "", "link": None}
    kept = client.put(
        f"{ZONES_API}/{zone['id']}",
        json={"name": "example.com", "contract_id": None, "provider": "Anbieter B"},
        headers=HEADERS,
    )
    assert kept.status_code == 200
    db.expire_all()
    stored = db.get(NetZone, zone["id"])
    assert stored is not None and stored.contract_id == contract.id
    audit = db.scalars(
        select(AuditLog).where(AuditLog.action == "zone.geaendert").order_by(AuditLog.id.desc())
    ).first()
    assert audit is not None and audit.details is not None
    assert audit.details["nachher"]["anbieter"] == "Anbieter B"

    # Umbenennen auf einen Namen, den eine andere Zone gerade bekommt: 409 statt 500
    other = client.post(ZONES_API, json={"name": "example.org"}, headers=HEADERS).json()
    assert (
        client.put(
            f"{ZONES_API}/{other['id']}", json={"name": "example.com"}, headers=HEADERS
        ).status_code
        == 409
    )

    # Mehrfachaktion mit Kennungen, die es nicht gibt: als „geht nicht“ gemeldet
    preview = client.post(
        "/api/netz/records/bulk/preview",
        json={"ids": [2147483647], "action": "loeschen"},
        headers=HEADERS,
    ).json()
    assert {"kind": "nicht_moeglich", "count": 1, "reason": "gibt es nicht mehr"} in preview[
        "groups"
    ]

    # Zonendatei mit zu vielen Zeilen: Ersetzen ist gesperrt
    long = {"text": "; x\n" * 20_001 + "www IN A 192.0.2.1\n", "mode": "ersetzen"}
    base = f"{ZONES_API}/{zone['id']}"
    assert client.post(f"{base}/import/preview", json=long, headers=HEADERS).json()["incomplete"]
    assert client.post(f"{base}/import/apply", json=long, headers=HEADERS).status_code == 422

    # Aufräumen: andere Tests löschen Partner und erwarten keine fremden Verträge
    db.rollback()
    db.execute(delete(NetZone))
    db.execute(delete(BudgetContract).where(BudgetContract.id == contract.id))
    db.execute(delete(BudgetPartner).where(BudgetPartner.id == partner.id))
    db.commit()


@pytest.mark.db
def test_netbox_token_never_follows_a_new_address(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    netbox_settings(db, settings)
    db.commit()
    client = admin(settings)
    moved = client.put(NETBOX_API, json={"url": "https://netbox.example.org"}, headers=HEADERS)
    assert moved.status_code == 422
    with_token = client.put(
        NETBOX_API,
        json={"url": "https://netbox.example.org", "token": "neu"},
        headers=HEADERS,
    )
    assert with_token.status_code == 200 and with_token.json()["token_set"] is True


def test_tokens_stay_linear_with_open_quotes() -> None:
    import time

    from werkbank.modules.network.zonefile import _tokens

    assert _tokens('x "a \\" b" "offen \\" c') == ["x", '"a \\" b"', "offen", "\\", "c"]
    started = time.monotonic()
    parse_zone('www IN TXT "' + '\\"' * 500_000, "example.com")
    assert time.monotonic() - started < 2


# --- Etappe 2: interne Zonen über die internen DNS-Server ----------------------------------


def internal_transport(
    answers: dict[str, dict[tuple[str, str], list[tuple[str, str, int, str]]]],
    down: tuple[str, ...] = (),
) -> Any:
    """Falsche interne Server: je Server Antworten zu (Name, Typ)."""
    from tests.test_monitoring import question, response
    from werkbank.modules.tools.net import NetError

    def send(server: str, query: bytes) -> bytes:
        if server in down:
            raise NetError(f"Der DNS-Server {server} antwortet nicht.")
        name, qtype = question(query)
        found = answers.get(server, {}).get((name, qtype))
        return response(name, qtype, found or [], rcode=0 if found else 3)

    return send


def internal_soll(*records: tuple[str, str, str]) -> Soll:
    return Soll(
        zones=[
            {
                "id": 1,
                "name": "intern.example",
                "default_ttl": 3600,
                "status": "active",
                "source": "intern",
            },
            {
                "id": 2,
                "name": "10.in-addr.arpa",
                "default_ttl": None,
                "status": "active",
                "source": "intern",
            },
        ],
        records=[
            {
                "id": index,
                "zone": {"id": 2 if zone == "10.in-addr.arpa" else 1, "name": zone},
                "name": name,
                "type": "A",
                "value": value,
                "ttl": None,
                "status": "active",
                "link": f"/bestand/netz/dns/1?auswahl={index}",
            }
            for index, (zone, name, value) in enumerate(records, start=1)
        ],
    )


def test_internal_servers_only_internal_addresses() -> None:
    from werkbank.modules.network.internal_dns import _check, query_with_id, server_problem
    from werkbank.modules.tools.net import NetError

    for good in ("10.0.0.10", "192.168.1.2", "100.64.0.5", "fd00::53"):
        assert server_problem(good) is None, good
    for bad in (
        "dc1.example.com",
        "8.8.8.8",
        "127.0.0.1",
        "169.254.1.1",
        "0.0.0.0",  # noqa: S104 (nur geprüfter Text, keine Bindung)
        "::1",
        "224.0.0.1",
        "10.0.0.1:53",
        "",
    ):
        assert server_problem(bad) is not None, bad
    ident, query = query_with_id("dc.intern.example", "A")
    assert query[0:2] == ident
    reply = bytearray(query)
    reply[2] |= 0x80
    assert _check(bytes(reply), query) == bytes(reply)
    wrong_id = bytearray(reply)
    wrong_id[0] ^= 0xFF
    with pytest.raises(NetError):
        _check(bytes(wrong_id), query)
    other = bytearray(reply)
    other[13] = ord("x")
    with pytest.raises(NetError):
        _check(bytes(other), query)
    with pytest.raises(NetError):
        _check(bytes(query), query)  # keine Antwort (QR-Bit fehlt)


def test_internal_servers_fixed_allowlist() -> None:
    """Angriff: Teredo, 6to4, IPv4-mapped, Scope-IDs und Sondernetze gelten nicht als intern."""
    from werkbank.modules.network.internal_dns import normalize, server_problem

    for bad in (
        "2001:0:4136:e378:8000:63bf:3fff:fdd2",  # Teredo
        "2002:808:808::1",  # 6to4 für eine öffentliche Adresse
        "2002:7f00:1::1",  # 6to4 für Loopback
        "::ffff:10.0.0.1",  # IPv4-mapped
        "fd00::1%lo",  # Scope-ID
        "192.0.2.1",  # Dokumentation
        "198.18.0.1",  # Benchmark
        "2001:db8::1",
        "0.1.2.3",
        "1" * 2000,
    ):
        assert server_problem(bad) is not None, bad
    assert normalize("fd00:0::1") == "fd00::1"
    assert normalize(" 10.0.0.1 ") == "10.0.0.1"


def test_internal_transport_deadline_and_stray_packets(monkeypatch: pytest.MonkeyPatch) -> None:
    """Angriff: tröpfelnde TCP-Antwort hält nicht länger als die Frist; fremde UDP-Pakete
    werden verworfen statt die Abfrage abzubrechen."""
    import socket
    import threading
    import time

    from werkbank.modules.network import internal_dns
    from werkbank.modules.tools.net import NetError

    _ident, query = internal_dns.query_with_id("dc.intern.example", "A")
    reply = bytearray(query)
    reply[2] |= 0x80

    # TCP: Länge 64, dann ein Byte je 0,2 s; die Frist von 0,5 s greift
    left, right = socket.socketpair()

    def drip() -> None:
        right.sendall((64).to_bytes(2, "big"))
        for _ in range(10):
            time.sleep(0.2)
            try:
                right.sendall(b"x")
            except OSError:
                return

    threading.Thread(target=drip, daemon=True).start()
    started = time.monotonic()
    with pytest.raises(TimeoutError):
        size = int.from_bytes(internal_dns._read_exact(left, 2, time.monotonic() + 0.5), "big")
        internal_dns._read_exact(left, size, started + 0.5)
    assert time.monotonic() - started < 1.0
    left.close()
    right.close()

    # UDP: erst falsche Kennung, dann die richtige Antwort
    server = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    server.bind(("127.0.0.1", 0))
    port = server.getsockname()[1]

    def answer() -> None:
        _, peer = server.recvfrom(512)
        wrong = bytearray(reply)
        wrong[0] ^= 0xFF
        server.sendto(bytes(wrong), peer)
        server.sendto(bytes(reply), peer)

    threading.Thread(target=answer, daemon=True).start()
    monkeypatch.setattr(internal_dns, "PORT", port)
    got = internal_dns._udp("127.0.0.1", socket.AF_INET, query, time.monotonic() + 2)
    assert got == bytes(reply)
    server.close()
    with pytest.raises(NetError):
        internal_dns.udp_tcp_transport("127.0.0.1", query)  # Loopback bleibt verboten


def test_records_of_child_zone_not_mixed() -> None:
    """Angriff: ein Eintrag der öffentlichen Elternzone, der unter eine interne Unterzone fällt,
    geht weder an den Resolver noch mischt er sich mit dem internen Soll."""
    config = DnsCheckConfig(
        resolver="cloudflare", compare_ttl=False, internal_servers=("10.0.0.10",)
    )
    soll = Soll(
        zones=[
            {
                "id": 1,
                "name": "example.com",
                "default_ttl": 3600,
                "status": "active",
                "source": "oeffentlich",
            },
            {
                "id": 2,
                "name": "corp.example.com",
                "default_ttl": 3600,
                "status": "active",
                "source": "intern",
            },
        ],
        records=[
            {
                "id": 1,
                "zone": {"id": 1, "name": "example.com"},
                "name": "vpn.corp",
                "type": "A",
                "value": "203.0.113.5",
                "ttl": None,
                "status": "active",
                "link": "",
            },
            {
                "id": 2,
                "zone": {"id": 2, "name": "corp.example.com"},
                "name": "vpn",
                "type": "A",
                "value": "10.0.0.5",
                "ttl": None,
                "status": "active",
                "link": "",
            },
        ],
    )

    def never(*args: Any) -> Any:
        raise AssertionError("öffentlicher Resolver gefragt")

    send = internal_transport(
        {
            "10.0.0.10": {
                ("vpn.corp.example.com", "A"): [("vpn.corp.example.com", "A", 3600, "10.0.0.5")]
            }
        }
    )
    rows = run_check(config, soll, fetch=never, transport=send).rows
    assert len(rows) == 1
    assert rows[0].source == "intern" and rows[0].netbox == ["10.0.0.5"]
    assert rows[0].status == "ok"


def test_internal_check_two_servers() -> None:
    config = DnsCheckConfig(
        resolver="cloudflare", compare_ttl=False, internal_servers=("10.0.0.10", "10.0.0.11")
    )
    soll = internal_soll(
        ("intern.example", "dc", "10.0.0.10"),
        ("intern.example", "neu", "10.0.0.20"),
        ("intern.example", "weg", "10.0.0.30"),
    )
    both = {
        ("dc.intern.example", "A"): [("dc.intern.example", "A", 3600, "10.0.0.10")],
        ("neu.intern.example", "A"): [("neu.intern.example", "A", 3600, "10.0.0.20")],
    }
    late = {("dc.intern.example", "A"): both[("dc.intern.example", "A")]}
    send = internal_transport({"10.0.0.10": both, "10.0.0.11": late})
    result = run_check(config, soll, transport=send)
    rows = {row.fqdn: row for row in result.rows}
    assert rows["dc.intern.example"].status == "ok" and rows["dc.intern.example"].source == "intern"
    # Der zweite Server kennt „neu“ noch nicht: Abweichung mit Hinweis und seiner Antwort
    assert rows["neu.intern.example"].status == "abweichend"
    assert rows["neu.intern.example"].second == []
    assert any("unterschiedlich" in note for note in rows["neu.intern.example"].notes)
    assert rows["weg.intern.example"].status == "fehlt"

    # Ein Server fällt aus: verglichen wird mit dem anderen, mit Hinweis
    send = internal_transport({"10.0.0.11": both}, down=("10.0.0.10",))
    rows = {row.fqdn: row for row in run_check(config, soll, transport=send).rows}
    assert rows["dc.intern.example"].status == "ok"
    assert any("10.0.0.10 antwortet nicht" in note for note in rows["dc.intern.example"].notes)

    # Ohne eingetragene Server: Fehler je Zeile, nichts geht an den öffentlichen Resolver
    def never(*args: Any) -> Any:
        raise AssertionError("öffentlicher Resolver gefragt")

    bare = DnsCheckConfig(resolver="cloudflare", compare_ttl=False)
    rows = {row.fqdn: row for row in run_check(bare, soll, fetch=never, transport=send).rows}
    assert rows["dc.intern.example"].status == "fehler"


def test_private_reverse_zone_checked_internally() -> None:
    config = DnsCheckConfig(
        resolver="cloudflare", compare_ttl=False, internal_servers=("10.0.0.10",)
    )
    soll = internal_soll(("10.in-addr.arpa", "10.0.0", "10.0.0.10"))
    soll.records[0]["type"] = "A"
    send = internal_transport({"10.0.0.10": {}})
    result = run_check(config, soll, transport=send)
    assert result.zones == 2 and [row.status for row in result.rows] == ["fehlt"]


@pytest.mark.db
def test_internal_zone_rules_settings_and_test(db: Session, tmp_path: Path) -> None:
    from werkbank.modules.network.admin import get_transport

    settings = settings_with_key(tmp_path)
    client = client_for(make_app(settings))
    login_as(client, ["Netz.Reader", "Netz.Editor"], oid="netz-pflege")
    bad = {"name": "example.com", "kind": "oeffentlich", "check": "intern"}
    assert client.post(ZONES_API, json=bad, headers=HEADERS).status_code == 422
    zone = client.post(
        ZONES_API,
        json={"name": "intern.example", "kind": "intern", "check": "intern"},
        headers=HEADERS,
    )
    assert zone.status_code == 200 and zone.json()["check"] == "intern"
    assert (
        client.put(
            "/api/admin/settings/netz-dns", json={"enabled": True}, headers=HEADERS
        ).status_code
        == 403
    )

    admin_client = admin(settings)
    api = "/api/admin/settings/netz-dns"
    for servers in (
        ["8.8.8.8"],
        ["dc1.example.com"],
        ["10.0.0.1", "10.0.0.1"],
        ["10.0.0.1", "10.0.0.2", "10.0.0.3"],
    ):
        body = {"enabled": True, "internal_servers": servers}
        assert admin_client.put(api, json=body, headers=HEADERS).status_code == 422, servers
    saved = admin_client.put(
        api,
        json={"enabled": True, "internal_servers": ["10.0.0.10", " 10.0.0.11 "]},
        headers=HEADERS,
    )
    assert saved.status_code == 200 and saved.json()["internal_servers"] == [
        "10.0.0.10",
        "10.0.0.11",
    ]

    soa = [
        ("intern.example", "SOA", 3600, "dc1.intern.example hostmaster.intern.example 1 2 3 4 5")
    ]
    admin_client.app.dependency_overrides[get_transport] = lambda: internal_transport(  # type: ignore[attr-defined]
        {"10.0.0.10": {("intern.example", "SOA"): soa}}, down=("10.0.0.11",)
    )
    tested = admin_client.post(f"{api}/test-intern", headers=HEADERS)
    assert tested.status_code == 200, tested.text
    result = {item["server"]: item for item in tested.json()["servers"]}
    assert result["10.0.0.11"]["ok"] is False
    assert "einstellungen.netz_dns_getestet" in set(db.scalars(select(AuditLog.action)))
    db.execute(delete(NetZone))
    db.commit()
