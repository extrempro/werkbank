"""NetBird-Bereiche: Zuordnung der Objekte, Filter auf allen Seiten, Peers fremder Bereiche nur
mit Namen, Bestätigen je Bereich, Benachrichtigungen, Pflege durch den System-Admin.

Alle Antworten von NetBird sind erfundene Beispieldaten (sample.py)."""

import copy
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, login_as, make_app
from tests.test_netbird import CHECKER, CONFIG, configure_watch, fetched
from tests.test_netbird import db as netbird_db  # noqa: F401  (Fixture)
from werkbank.config import Settings
from werkbank.core.app_settings import NETBIRD_KEY, set_setting
from werkbank.core.models import AuditLog, User
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.netbird import collector, sample, watch
from werkbank.modules.monitoring.netbird.areas import build_scope, watch_of, watched_by_areas
from werkbank.modules.monitoring.netbird.client import NetBirdClient
from werkbank.modules.monitoring.netbird.config import stored
from werkbank.modules.monitoring.netbird.models import NbArea, NbAreaGrant, NbChange
from werkbank.modules.monitoring.netbird.normalize import fetch
from werkbank.modules.monitoring.netbird.notifications import netbird_notifications

BASE = "/api/monitoring/netbird"
IT = {"id": "g-it", "name": "grp-beispiel-it"}
VERTRIEB = {"id": "g-vertrieb", "name": "grp-beispiel-vertrieb"}
ROUTER = {"id": "g-router", "name": "grp-beispiel-router"}


@pytest.fixture
def db(netbird_db: Session) -> Iterator[Session]:  # noqa: F811
    def clean() -> None:
        netbird_db.execute(delete(NbAreaGrant))
        netbird_db.execute(delete(NbArea))
        netbird_db.commit()

    clean()
    yield netbird_db
    netbird_db.rollback()
    clean()


def area(db: Session, name: str, groups: list[dict[str, str]], **extra: Any) -> NbArea:
    row = NbArea(name=name, groups=groups, **extra)
    db.add(row)
    db.commit()
    return row


def person(client: TestClient, db: Session, oid: str, roles: list[str]) -> User:
    login_as(client, roles, oid=oid)
    user = db.scalar(select(User).where(User.entra_oid == f"test:{oid}"))
    assert user is not None
    return user


def grant(db: Session, area_id: int, user: User, role: str = "lesen", others: bool = False) -> None:
    db.add(NbAreaGrant(area_id=area_id, user_id=user.id, role=role, others=others))
    db.commit()


def setup(db: Session, tmp_path: Path) -> Settings:
    """Zwei Stände: der zweite bringt Änderungen an Gruppen und Policies."""
    settings = settings_with_key(tmp_path)
    configure_watch(db, settings)
    collector.collect(db, settings, transport=sample.sample_transport, checker=CHECKER)
    collector.collect(db, settings, transport=sample.changed_transport, checker=CHECKER)
    return settings


def test_build_scope_follows_groups() -> None:
    data = fetched()
    it = build_scope(data, [NbArea(id=1, name="IT", groups=[IT])])
    assert it.peers == {"p-07"} and it.networks == set()
    assert {"pol-it", "pol-dev", "pol-test"} <= it.policies and "pol-server" not in it.policies
    assert it.has_subject("peer:p-07") and not it.has_subject("peer:p-19")
    assert not it.has_subject("setupkey:k-1") and not it.has_subject("scim")

    router = build_scope(data, [NbArea(id=2, name="Router", groups=[ROUTER])])
    assert router.peers == {"p-router-01", "p-router-02"}
    assert router.networks == {"n-a", "n-b", "n-s"} and "pol-dev" in router.policies
    # Dienst, dessen Ziel in einem Netz des Bereichs liegt
    changed = copy.deepcopy(data)
    changed["services"][0]["targets"][0]["host"] = "10.0.0.5"
    assert build_scope(changed, [NbArea(id=2, name="Router", groups=[ROUTER])]).services == {
        changed["services"][0]["id"]
    }
    # Der erste Teil einer Adresse ist kein Kurzname
    changed["peers"] = [
        {**peer, "ip": "192.0.2.1"} if peer["id"] == "p-07" else peer for peer in data["peers"]
    ]
    changed["services"][0]["targets"][0]["host"] = "192.0.2.99"
    assert not build_scope(changed, [NbArea(id=1, name="IT", groups=[IT])]).services
    changed["services"][0]["targets"][0]["host"] = "192.0.2.1"
    assert build_scope(changed, [NbArea(id=1, name="IT", groups=[IT])]).services
    assert build_scope(data, [NbArea(id=3, name="Alle", groups=[], all_groups=True)]).everything


@pytest.mark.db
def test_legacy_without_areas(db: Session, tmp_path: Path) -> None:
    settings = setup(db, tmp_path)
    client = client_for(make_app(settings))
    login_as(client, ["NetBird.Reader"], oid="nbb-legacy")
    assert client.get(f"{BASE}/peers").json()["total"] == 6
    me = client.get(f"{BASE}/areas/me").json()
    assert me["legacy"] is True and me["areas"] == []
    assert client.get(f"{BASE}/changes").json()["can_confirm"] is False


@pytest.mark.db
def test_pages_filter_by_area(db: Session, tmp_path: Path) -> None:
    settings = setup(db, tmp_path)
    it = area(db, "IT", [IT])
    sales = area(db, "Vertrieb", [VERTRIEB])
    client = client_for(make_app(settings))
    user = person(client, db, "nbb-it", ["NetBird.Reader"])
    grant(db, it.id, user)

    overview = client.get(f"{BASE}/overview").json()
    assert overview["peers"] == 1 and overview["chart"] == [] and overview["scoped"] is True
    assert overview["can_refresh"] is False
    peers = client.get(f"{BASE}/peers").json()
    assert [r["name"] for r in peers["rows"]] == ["nb-peer-07"]
    assert peers["names_only"] is False and peers["can_export"] is False
    assert [g["id"] for g in peers["groups"]] == ["g-it"]
    assert client.get(f"{BASE}/peers/p-07").status_code == 200
    assert client.get(f"{BASE}/peers/p-19").status_code == 404
    networks = client.get(f"{BASE}/networks").json()
    assert networks["components"] is None and networks["networks"] == []
    policies = client.get(f"{BASE}/policies").json()
    assert {"pol-it", "pol-dev"} <= {p["id"] for p in policies["policies"]}
    assert "pol-server" not in {p["id"] for p in policies["policies"]}
    assert policies["setup_keys"] == [] and policies["setup_keys_available"] is False
    changes = client.get(f"{BASE}/changes").json()
    assert {c["object_id"] for c in changes["items"]} == {"pol-dev"}
    assert changes["can_confirm"] is False
    # Fremder Bereich ohne Freigabe: 403, unbekannter Bereich: 404
    assert client.get(f"{BASE}/peers", params={"bereich": str(sales.id)}).status_code == 403
    assert client.get(f"{BASE}/peers", params={"bereich": "999999"}).status_code == 404
    assert client.get(f"{BASE}/peers", params={"bereich": "x"}).status_code == 422
    # Änderungen außerhalb: nicht sichtbar
    server = db.scalar(select(NbChange).where(NbChange.object_id == "pol-server"))
    assert server is not None
    assert client.get(f"{BASE}/changes/{server.id}").status_code == 404
    # Export und Abruf auch für System-Admins der Werkbank nur mit Sicht auf alles
    login_as(client, ["NetBird.Reader", "Werkbank.Admin"], oid="nbb-it")
    assert client.get(f"{BASE}/peers.xlsx").status_code == 403
    assert client.post(f"{BASE}/refresh", headers=HEADERS).status_code == 403


@pytest.mark.db
def test_others_names_only_and_confirm_per_area(db: Session, tmp_path: Path) -> None:
    settings = setup(db, tmp_path)
    it = area(db, "IT", [IT])
    sales = area(db, "Vertrieb", [VERTRIEB])
    client = client_for(make_app(settings))
    viewer = person(client, db, "nbb-viewer", ["NetBird.Reader"])
    grant(db, it.id, viewer, others=True)
    me = client.get(f"{BASE}/areas/me").json()
    assert [(a["name"], a["own"]) for a in me["areas"]] == [("IT", True), ("Vertrieb", False)]
    foreign = client.get(f"{BASE}/peers", params={"bereich": str(sales.id)}).json()
    assert foreign["names_only"] is True and foreign["foreign"] is True
    assert foreign["rows"] == [{"name": "nb-peer-19"}, {"name": "nb-peer-23"}]
    assert client.get(f"{BASE}/peers/p-19").status_code == 404
    # Änderungen fremder Bereiche: lesen ja, bestätigen nein
    server = db.scalar(select(NbChange).where(NbChange.object_id == "pol-server"))
    assert server is not None
    detail = client.get(f"{BASE}/changes/{server.id}").json()
    assert detail["can_confirm"] is False
    data = client.get(f"{BASE}/changes", params={"bereich": str(sales.id)}).json()
    assert {"pol-server", "g-vertrieb"} <= {c["object_id"] for c in data["items"]}
    assert data["can_confirm"] is False

    approver = person(client, db, "nbb-approver", ["NetBird.Reader"])
    grant(db, it.id, approver, role="bestaetigen")
    mine = client.get(f"{BASE}/changes").json()
    assert mine["can_confirm"] is True and mine["confirmable_count"] == 1
    # Aufgabe einzeln: nur die Änderung im eigenen Bereich
    (task,) = [t for t in client.get("/api/tasks").json()["tasks"] if t["area"] == "NetBird"]
    assert [entry["link"] for entry in task["entries"]] == [
        f"/monitoring/netbird/gruppen?auswahl={change['id']}"
        for change in mine["items"]
        if change["object_id"] == "pol-dev"
    ]
    response = client.post(f"{BASE}/changes/{server.id}/confirm", json={}, headers=HEADERS)
    assert response.status_code == 404  # nicht im eigenen Bereich
    result = client.post(f"{BASE}/changes/confirm-all", headers=HEADERS).json()
    assert result == {"confirmed": 1}  # nur pol-dev
    db.refresh(server)
    assert server.status == "offen"
    tasks = client.get("/api/tasks").json()["tasks"]
    assert not any("in NetBird bestätigen" in t["title"] for t in tasks)


@pytest.mark.db
def test_admin_manages_areas(db: Session, tmp_path: Path) -> None:
    settings = setup(db, tmp_path)
    client = client_for(make_app(settings))
    reader = person(client, db, "nbb-reader", ["NetBird.Reader"])
    assert client.get(f"{BASE}/areas").status_code == 403
    person(client, db, "nbb-admin", ["NetBird.Reader", "NetBird.Approver", "NetBird.Admin"])
    overview = client.get(f"{BASE}/areas").json()
    assert "g-all" not in {g["id"] for g in overview["groups"]}
    body = {
        "name": "IT",
        "groups": [{"id": "g-it"}],
        "grants": [{"user_id": str(reader.id), "role": "bestaetigen", "others": True}],
    }
    created = client.post(f"{BASE}/areas", json=body, headers=HEADERS)
    assert created.status_code == 201, created.text
    it = next(a for a in created.json()["areas"] if a["name"] == "IT")
    assert it["peers"] == 1 and it["grants"][0]["role_label"] == "Bestätigen"
    assert client.post(f"{BASE}/areas", json=body, headers=HEADERS).status_code == 409
    with_all = {**body, "name": "X", "groups": [{"id": "g-all"}]}
    assert client.post(f"{BASE}/areas", json=with_all, headers=HEADERS).status_code == 422
    empty = {**body, "name": "Y", "groups": []}
    assert client.post(f"{BASE}/areas", json=empty, headers=HEADERS).status_code == 422
    # Gruppen ohne Bereich: Hinweis und Aufgabe
    assert {g["id"] for g in client.get(f"{BASE}/areas").json()["unassigned"]} >= {"g-vertrieb"}
    tasks = client.get("/api/tasks").json()["tasks"]
    assert any(t["title"].startswith("NetBird-Gruppe") for t in tasks)
    # System-Admin sieht alles
    assert client.get(f"{BASE}/peers").json()["total"] == 6
    assert client.get(f"{BASE}/peers", params={"bereich": str(it["id"])}).json()["total"] == 1
    removed = client.delete(f"{BASE}/areas/{it['id']}", headers=HEADERS)
    assert removed.status_code == 200 and removed.json()["areas"] == []


@pytest.mark.db
def test_notifications_follow_areas(db: Session, tmp_path: Path) -> None:
    settings = setup(db, tmp_path)
    it = area(db, "IT", [IT])
    sales = area(db, "Vertrieb", [VERTRIEB])
    client = client_for(make_app(settings))
    it_reader = person(client, db, "nbb-n-it-reader", ["NetBird.Reader"])
    it_approver = person(client, db, "nbb-n-it-approver", ["NetBird.Reader"])
    sales_approver = person(client, db, "nbb-n-sales", ["NetBird.Reader"])
    admin = person(client, db, "nbb-n-admin", ["NetBird.Reader", "NetBird.Admin"])
    grant(db, it.id, it_reader)
    grant(db, it.id, it_approver, role="bestaetigen")
    grant(db, sales.id, sales_approver, role="bestaetigen")
    # Der einzige Hinweis zu nb-peer-07 ist der Ablauf der Anmeldung (Vorgabe: nicht melden)
    data = dict(stored(db))
    data["watch"] = {**(data.get("watch") or {}), "login_expiry": True}
    set_setting(db, NETBIRD_KEY, data, None)
    db.commit()
    events = list(netbird_notifications(db, settings, now_utc()))
    changes = {e.link: e for e in events if e.kind == "monitoring.netbird_aenderung"}
    by_object = {
        c.object_id: c for c in db.scalars(select(NbChange).where(NbChange.status == "offen"))
    }
    dev = changes[f"/monitoring/netbird/gruppen?auswahl={by_object['pol-dev'].id}"]
    # Andere System-Admins aus früheren Tests können dazukommen
    assert dev.user_ids is not None
    assert {it_approver.id, admin.id} <= dev.user_ids
    assert not {it_reader.id, sales_approver.id} & dev.user_ids
    server = changes[f"/monitoring/netbird/gruppen?auswahl={by_object['pol-server'].id}"]
    assert server.user_ids is not None
    assert {sales_approver.id, admin.id} <= server.user_ids
    assert not {it_reader.id, it_approver.id} & server.user_ids
    peer_hints = [
        e
        for e in events
        # Nur Hinweise zum Peer nb-peer-07; „07“ allein trifft auch Datumsangaben
        if e.kind.startswith("monitoring.netbird_h") and "nb-peer-07" in e.title
    ]
    assert peer_hints
    for event in peer_hints:
        assert event.user_ids is not None
        assert {it_reader.id, it_approver.id, admin.id} <= event.user_ids
        assert sales_approver.id not in event.user_ids


# --- Präfixe (0.250.0) ---------------------------------------------------------------------------


def test_prefixes_select_groups_and_changes() -> None:
    data = fetched()
    sales = build_scope(data, [NbArea(id=1, name="V", groups=[], prefixes=["GRP-Beispiel-Vert"])])
    assert sales.groups == {"g-vertrieb"} and sales.peers == {"p-19", "p-23"}
    both = build_scope(
        data, [NbArea(id=2, name="IT+R", groups=[IT], prefixes=["grp-beispiel-rout"])]
    )
    assert both.groups == {"g-it", "g-router"}
    assert both.peers == {"p-07", "p-router-01", "p-router-02"}
    # „All“ zählt nie, auch nicht mit passendem Präfix
    assert build_scope(data, [NbArea(id=3, name="A", groups=[], prefixes=["A"])]).groups == set()
    # Gelöschte Gruppe mit passendem Namen gehört weiter dazu
    gone = NbChange(kind="group", object_id="g-weg", object_name="grp-beispiel-vertrieb-alt")
    assert sales.has_change(gone)
    assert not both.has_change(gone)


def test_watch_follows_areas() -> None:
    it = NbArea(id=1, name="IT", groups=[IT], prefixes=["grp-beispiel-vert"])
    everything = NbArea(id=2, name="Alle", all_groups=True, groups=[], prefixes=[])
    prefixes, ids, policy_prefixes = watched_by_areas([it, everything])
    assert prefixes == ("grp-beispiel-vert",) and ids == frozenset({"g-it"})
    assert policy_prefixes == ()
    settings = watch.WatchSettings(group_prefixes=prefixes, group_ids=ids)
    assert settings.watches("g-it", "grp-beispiel-it")
    assert settings.watches("g-neu", "GRP-Beispiel-Vertrieb-Nord")
    assert not settings.watches("g-router", "grp-beispiel-router")
    assert not settings.watches("g-all", "All")
    old = fetched()
    new = fetch(NetBirdClient(CONFIG, sample.changed_transport)).data
    drafts = {(d.object_id, d.action) for d in watch.detect(old, new, settings)}
    # Vertrieb über das Präfix, das neue Labor gehört keinem Bereich
    assert ("g-vertrieb", "mitglieder") in drafts and ("g-labor", "angelegt") not in drafts
    # Nur „Alle Gruppen“: nichts wird zusätzlich überwacht (entschieden)
    assert watched_by_areas([everything]) == ((), frozenset(), ())


@pytest.mark.db
def test_watch_of_uses_areas(db: Session, tmp_path: Path) -> None:
    setup(db, tmp_path)
    # Ohne Bereiche bleiben die gespeicherten Präfixe (Beispieldaten)
    assert watch_of(db).group_prefixes == ("grp-beispiel-",)
    area(db, "Labor", [], prefixes=["grp-beispiel-lab"])
    current = watch_of(db)
    assert current.group_prefixes == ("grp-beispiel-lab",) and current.group_ids == frozenset()


@pytest.mark.db
def test_admin_area_with_prefixes(db: Session, tmp_path: Path) -> None:
    settings = setup(db, tmp_path)
    client = client_for(make_app(settings))
    person(client, db, "nbb-p-admin", ["NetBird.Reader", "NetBird.Approver", "NetBird.Admin"])
    body: dict[str, Any] = {
        "name": "Vertrieb und IT",
        "groups": [{"id": "g-it"}],
        "prefixes": [" grp-beispiel-vert ", "GRP-BEISPIEL-VERT", ""],
        "grants": [],
    }
    created = client.post(f"{BASE}/areas", json=body, headers=HEADERS)
    assert created.status_code == 201, created.text
    row = next(a for a in created.json()["areas"] if a["name"] == "Vertrieb und IT")
    assert row["prefixes"] == ["grp-beispiel-vert"]
    assert [g["name"] for g in row["prefix_groups"]] == ["grp-beispiel-vertrieb"]
    assert [g["id"] for g in row["groups"]] == ["g-it"] and row["peers"] == 3
    groups = {g["id"]: g["areas"] for g in created.json()["groups"]}
    assert groups["g-vertrieb"] == [row["id"]]
    only_prefix = {**body, "name": "Nur Präfix", "groups": [], "prefixes": ["grp-beispiel-s"]}
    assert client.post(f"{BASE}/areas", json=only_prefix, headers=HEADERS).status_code == 201
    too_many = {**body, "name": "Viele", "prefixes": [f"p{i}" for i in range(21)]}
    assert client.post(f"{BASE}/areas", json=too_many, headers=HEADERS).status_code == 422
    nothing = {**body, "name": "Leer", "groups": [], "prefixes": [" "]}
    assert client.post(f"{BASE}/areas", json=nothing, headers=HEADERS).status_code == 422


# --- Policies über die Bereiche (0.254.0) --------------------------------------------------------


def test_policy_prefixes_in_scope_and_watch() -> None:
    data = fetched()
    names = {str(p["id"]): str(p["name"]) for p in data["policies"]}
    hit = next(pid for pid, name in names.items() if name.startswith("pol-beispiel-"))
    area = NbArea(id=7, name="Policies", groups=[], prefixes=[], policy_prefixes=["POL-Beispiel-"])
    scope = build_scope(data, [area])
    assert hit in scope.policies and scope.groups == set()
    gone = NbChange(kind="policy", object_id="weg", object_name="pol-beispiel-alt", fields=[])
    assert scope.has_change(gone)
    assert not build_scope(data, [NbArea(id=8, name="X", groups=[IT])]).has_change(gone)
    # „Alle Gruppen“ mit Policy-Präfix: die Präfixe zählen für die Überwachung
    everything = NbArea(id=9, name="Alle", all_groups=True, groups=[], policy_prefixes=["pol-x"])
    assert watched_by_areas([everything]) == ((), frozenset(), ("pol-x",))


@pytest.mark.db
def test_watch_of_takes_policies_from_areas(db: Session, tmp_path: Path) -> None:
    setup(db, tmp_path)
    area(db, "Policies", [], policy_prefixes=["pol-beispiel-"])
    current = watch_of(db)
    assert current.policy_prefixes == ("pol-beispiel-",)
    assert current.by_prefix is True and current.by_group is True
    policies = watch.watched_policies(fetched(), current)
    assert policies and all(
        str(p.get("name")).startswith("pol-beispiel-") for p in policies.values()
    )


@pytest.mark.db
def test_admin_area_with_policy_prefixes(db: Session, tmp_path: Path) -> None:
    settings = setup(db, tmp_path)
    client = client_for(make_app(settings))
    person(client, db, "nbb-pp-admin", ["NetBird.Reader", "NetBird.Approver", "NetBird.Admin"])
    body: dict[str, Any] = {
        "name": "Nur Policies",
        "groups": [],
        "prefixes": [],
        "policy_prefixes": [" pol-beispiel- ", "POL-BEISPIEL-"],
        "grants": [],
    }
    created = client.post(f"{BASE}/areas", json=body, headers=HEADERS)
    assert created.status_code == 201, created.text
    data = created.json()
    row = next(a for a in data["areas"] if a["name"] == "Nur Policies")
    assert row["policy_prefixes"] == ["pol-beispiel-"]
    assert row["prefix_policies"] and all(
        p["name"].startswith("pol-beispiel-") for p in row["prefix_policies"]
    )
    assert {p["id"] for p in data["policies"]} >= {p["id"] for p in row["prefix_policies"]}


# --- Umfang pflegen mit „Bestätigen“ (0.258.0) ---------------------------------------------------


def test_confirmers_maintain_scope_without_overlap(db: Session, tmp_path: Path) -> None:
    settings = setup(db, tmp_path)
    it = area(db, "IT", [IT], policy_prefixes=["pol-beispiel-it"])
    sales = area(
        db,
        "Vertrieb",
        [VERTRIEB],
        prefixes=["grp-beispiel-v"],
        policy_prefixes=["pol-beispiel-server"],
    )
    everything = area(db, "Alles", [], all_groups=True)
    client = client_for(make_app(settings))
    reader = person(client, db, "nbs-reader", ["NetBird.Reader"])
    grant(db, it.id, reader)
    assert client.get(f"{BASE}/areas/{it.id}/scope").status_code == 403
    assert client.get(f"{BASE}/areas/{sales.id}/scope").status_code == 404

    approver = person(client, db, "nbs-approver", ["NetBird.Reader"])
    grant(db, it.id, approver, role="bestaetigen")
    grant(db, everything.id, approver, role="bestaetigen")
    scope = client.get(f"{BASE}/areas/{it.id}/scope").json()
    taken = {g["id"]: g["taken"] for g in scope["catalog"]}
    # „Alle Gruppen“ zählt bei der Überschneidung nicht mit
    assert taken["g-vertrieb"] is True and taken["g-router"] is False and taken["g-it"] is False
    assert "Vertrieb" not in str(scope)  # keine Namen fremder Bereiche

    def put(**body: Any) -> Any:
        data = {"groups": [IT], "prefixes": [], "policy_prefixes": ["pol-beispiel-it"], **body}
        return client.put(f"{BASE}/areas/{it.id}/scope", json=data, headers=HEADERS)

    ok = put(groups=[IT, ROUTER], policy_prefixes=["pol-beispiel-it", "pol-beispiel-dev"])
    assert ok.status_code == 200, ok.text
    assert [g["id"] for g in ok.json()["groups"]] == ["g-it", "g-router"]
    assert ok.json()["policy_prefixes"] == ["pol-beispiel-it", "pol-beispiel-dev"]

    taken_group = put(groups=[IT, VERTRIEB])
    assert taken_group.status_code == 422
    assert "„grp-beispiel-vertrieb“ gehört schon zu einem anderen Bereich" in taken_group.text
    hits = put(prefixes=["grp-beispiel"])
    assert hits.status_code == 422 and "trifft Gruppen anderer Bereiche" in hits.text
    future = put(prefixes=["grp-beispiel-vx"])  # trifft heute nichts, aber künftige Gruppen
    assert future.status_code == 422 and "überschneidet sich" in future.text
    policy = put(policy_prefixes=["pol-beispiel-s"])
    assert policy.status_code == 422 and "Policy-Präfix" in policy.text
    assert put(groups=[], policy_prefixes=[]).status_code == 422

    # Was die Verwaltung schon so eingestellt hat, bleibt beim Speichern erlaubt
    db.refresh(it)
    it.prefixes = ["grp-beispiel-"]
    db.commit()
    kept = put(groups=[IT, ROUTER], prefixes=["grp-beispiel-"])
    assert kept.status_code == 200, kept.text

    # Bereich mit „Alle Gruppen“ ändert nur die Verwaltung
    assert (
        client.put(
            f"{BASE}/areas/{everything.id}/scope",
            json={"groups": [IT]},
            headers=HEADERS,
        ).status_code
        == 409
    )
    audit = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "netbird.bereich_umfang_geaendert")
        .order_by(AuditLog.id)
    ).all()
    assert len(audit) == 2 and (audit[-1].details or {})["praefixe"] == ["grp-beispiel-"]
