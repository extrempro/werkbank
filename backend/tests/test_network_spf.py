"""Fremde SPF-Einträge zu einem Eintrag der Zone: Rechte, Grenzen, keine internen Namen."""

from collections.abc import Iterator
from pathlib import Path
from time import monotonic, sleep

import pytest
from sqlalchemy import delete
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, login_as, make_app
from tests.test_monitoring import question, response
from werkbank.core.app_settings import NETZ_DNS_KEY, set_setting
from werkbank.core.models import AppSetting
from werkbank.modules.network import spf
from werkbank.modules.network.models import NetRecord, NetZone
from werkbank.modules.tools.api import get_fetcher
from werkbank.modules.tools.net import Fetched, NetError


@pytest.fixture(autouse=True)
def fresh_cache() -> None:
    spf.clear_cache()


class Dns:
    """Antwortet aus einer Tabelle und merkt sich, wonach gefragt wurde."""

    def __init__(self, texts: dict[str, str], broken: tuple[str, ...] = ()) -> None:
        self.texts, self.broken = texts, broken
        self.asked: list[str] = []

    def __call__(
        self, method: str, url: str, body: bytes | None, headers: object, timeout: float, size: int
    ) -> Fetched:
        assert body and url == "https://cloudflare-dns.com/dns-query"
        name, qtype = question(body)
        assert qtype == "TXT"
        self.asked.append(name)
        if name in self.broken:
            raise NetError("antwortet nicht")
        text = self.texts.get(name)
        answers = [(name, "TXT", 60, text)] if text else []
        return Fetched(200, {}, response(name, qtype, answers, rcode=0 if text else 3))


def test_targets_follow_the_rules() -> None:
    text = "v=spf1 +include:A.example.net. ?include:a.example.net include:%{i}.example.net"
    assert spf.targets(text) == ["a.example.net"]
    assert spf.targets("v=spf1 redirect=b.example.net") == ["b.example.net"]
    # Neben „all“ gilt redirect nicht
    assert spf.targets("v=spf1 redirect=b.example.net -all") == []
    # Was hinter „all“ steht, gilt nicht
    assert spf.targets("v=spf1 include:a.example.net -all include:b.example.net") == [
        "a.example.net"
    ]
    assert spf.targets("v=spf1 include:http://x/ include:a..b include:") == []


def test_collect_nested_own_internal_and_broken() -> None:
    dns = Dns(
        {"a.example.net": "v=spf1 include:b.example.net -all", "b.example.net": "v=spf1 -all"},
        broken=("kaputt.example.net",),
    )
    text = (
        "v=spf1 include:a.example.net include:eigen.example.com include:kaputt.example.net "
        "include:leer.example.net include:mail.intern.example -all"
    )
    own = {"eigen.example.com": ["v=spf1 ip4:192.0.2.1 -all"]}
    out = spf.collect(dns, "cloudflare", text, own, ["intern.example"])
    assert out == {
        "a.example.net": ["v=spf1 include:b.example.net -all"],
        "eigen.example.com": ["v=spf1 ip4:192.0.2.1 -all"],
        "kaputt.example.net": None,
        "leer.example.net": [],
        "mail.intern.example": None,
        "b.example.net": ["v=spf1 -all"],
    }
    assert sorted(dns.asked) == [
        "a.example.net",
        "b.example.net",
        "kaputt.example.net",
        "leer.example.net",
    ]


def test_collect_ends_with_loops_and_long_chains() -> None:
    loop = Dns(
        {
            "a.example.net": "v=spf1 include:b.example.net",
            "b.example.net": "v=spf1 include:a.example.net",
        }
    )
    assert len(spf.collect(loop, "cloudflare", "v=spf1 include:a.example.net", {}, [])) == 2
    assert len(loop.asked) == 2
    chain = Dns({f"n{i}.example.net": f"v=spf1 include:n{i + 1}.example.net" for i in range(60)})
    assert len(spf.collect(chain, "cloudflare", "v=spf1 include:n0.example.net", {}, [])) == 20
    wide = "v=spf1 " + " ".join(f"include:w{i}.example.net" for i in range(300))
    broad = Dns({})
    assert len(spf.collect(broad, "cloudflare", wide, {}, [])) == 20
    assert len(broad.asked) == 20


def test_collect_starts_no_new_level_after_the_time(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(spf, "BUDGET_SECONDS", -1.0)
    dns = Dns({})
    assert spf.collect(dns, "cloudflare", "v=spf1 include:a.example.net", {}, []) == {}
    assert dns.asked == []


def test_names_without_public_meaning_stay_inside() -> None:
    names = ("srv1", "srv1.local", "x.internal", "192.0.2.1", "a.home.arpa", "b.corp")
    dns = Dns({})
    text = "v=spf1 " + " ".join(f"include:{name}" for name in names)
    assert set(spf.collect(dns, "cloudflare", text, {}, []).values()) == {None}
    assert dns.asked == []


def test_slow_answers_do_not_hold_the_request(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(spf, "BUDGET_SECONDS", 0.2)
    timeouts: list[float] = []

    def slow(*args: object) -> Fetched:
        timeouts.append(float(str(args[4])))
        sleep(1)
        raise NetError("zu spät")

    start = monotonic()
    text = "v=spf1 " + " ".join(f"include:w{i}.example.net" for i in range(20))
    out = spf.collect(slow, "cloudflare", text, {}, [])
    assert monotonic() - start < 0.8
    assert len(out) == 20 and set(out.values()) == {None}
    assert max(timeouts) <= spf.ASK_SECONDS


def test_only_a_few_requests_at_once() -> None:
    taken = [spf._slots.acquire(blocking=False) for _ in range(spf.SLOTS)]
    try:
        assert all(taken)
        dns = Dns({})
        assert spf.collect(dns, "cloudflare", "v=spf1 include:a.example.net", {}, []) == {}
        assert dns.asked == []
    finally:
        for _ in taken:
            spf._slots.release()
    assert spf.collect(dns, "cloudflare", "v=spf1 include:a.example.net", {}, []) != {}


def test_answers_are_kept_for_a_while() -> None:
    dns = Dns({"a.example.net": "v=spf1 -all"})
    for _ in range(3):
        spf.collect(dns, "cloudflare", "v=spf1 include:a.example.net", {}, [])
    assert dns.asked == ["a.example.net"]


@pytest.fixture
def db(migrated_db: None, db_session: Session) -> Iterator[Session]:
    for model in (NetRecord, NetZone):
        db_session.execute(delete(model))
    db_session.execute(delete(AppSetting).where(AppSetting.key == NETZ_DNS_KEY))
    db_session.commit()
    yield db_session


def add(
    db: Session, zone: NetZone, name: str, value: str, type_: str = "TXT", active: bool = True
) -> int:
    record = NetRecord(
        zone_id=zone.id,
        name=name,
        type=type_,
        value=value,
        ttl=None,
        active=active,
        checked=True,
        note="",
    )
    db.add(record)
    db.flush()
    return record.id


def add_zone(db: Session, name: str, kind: str) -> NetZone:
    zone = NetZone(name=name, kind=kind, check=kind, provider="", note="")
    db.add(zone)
    db.flush()
    return zone


@pytest.mark.db
def test_api_rights_and_answers(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    public, internal = (
        add_zone(db, "example.com", "oeffentlich"),
        add_zone(db, "intern.example", "intern"),
    )
    spf_id = add(
        db,
        public,
        "@",
        "v=spf1 include:a.example.net include:_spf.example.com include:x.intern.example -all",
    )
    add(db, public, "_spf", "v=spf1 ip4:192.0.2.1 -all")
    add(db, public, "a", "v=spf1 -all", active=False)
    a_id = add(db, public, "www", "192.0.2.1", "A")
    intern_id = add(db, internal, "@", "v=spf1 include:a.example.net -all")
    db.commit()
    dns = Dns({"a.example.net": "v=spf1 ip4:198.51.100.1 -all"})
    app = make_app(settings)
    app.dependency_overrides[get_fetcher] = lambda: dns
    client = client_for(app)
    url = f"/api/netz/records/{spf_id}/spf"
    assert client.get(url).status_code == 401
    login_as(client, ["Tools.User"], oid="spf-ohne-recht")
    assert client.get(url).status_code == 403
    login_as(client, ["Netz.Reader"], oid="spf-leser")
    # Abgleich ausgeschaltet: keine Frage ins Internet
    assert client.get(url).json() == {"available": False, "texts": {}}
    assert dns.asked == []
    set_setting(db, NETZ_DNS_KEY, {"enabled": True}, None)
    db.commit()
    data = client.get(url).json()
    assert data == {
        "available": True,
        "texts": {
            "a.example.net": ["v=spf1 ip4:198.51.100.1 -all"],
            "_spf.example.com": ["v=spf1 ip4:192.0.2.1 -all"],
            "x.intern.example": None,
        },
    }
    assert dns.asked == ["a.example.net"]
    assert client.get(f"/api/netz/records/{intern_id}/spf").json()["available"] is False
    public.check = "keine"
    db.commit()
    assert client.get(url).json() == {"available": False, "texts": {}}
    assert client.get(f"/api/netz/records/{a_id}/spf").status_code == 422
    assert client.get("/api/netz/records/999999/spf").status_code == 404
    assert dns.asked == ["a.example.net"]


@pytest.mark.db
def test_api_limits_requests_per_person(
    db: Session, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("werkbank.modules.network.api.SPF_PER_MINUTE", 1)
    settings = settings_with_key(tmp_path)
    record = add(db, add_zone(db, "example.com", "oeffentlich"), "@", "v=spf1 -all")
    set_setting(db, NETZ_DNS_KEY, {"enabled": True}, None)
    db.commit()
    app = make_app(settings)
    app.dependency_overrides[get_fetcher] = lambda: Dns({})
    client = client_for(app)
    login_as(client, ["Netz.Reader"], oid="spf-viel")
    assert client.get(f"/api/netz/records/{record}/spf").status_code == 200
    assert client.get(f"/api/netz/records/{record}/spf").status_code == 429
