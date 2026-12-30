"""Gespeicherte Filter: nur eigene, je Liste, Namen eindeutig, Eingaben begrenzt."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.test_auth import ORIGIN, client_for, login_as, make_app
from werkbank.core.filters import FILTERS_MAX

HEADERS = {"Origin": ORIGIN}
BASE = "/api/filter"
VALUES = {"suche": "Büro 1", "status": "frei", "art": ""}


def person(oid: str) -> TestClient:
    client = client_for(make_app())
    login_as(client, ["Bestand.Reader"], oid=oid)
    return client


def add(client: TestClient, name: object, liste: object = "hardware", werte: object = None) -> Any:
    body = {"liste": liste, "name": name, "werte": VALUES if werte is None else werte}
    return client.post(BASE, json=body, headers=HEADERS)


def names(client: TestClient, liste: str = "hardware") -> list[str]:
    response = client.get(BASE, params={"liste": liste})
    assert response.status_code == 200
    return [entry["name"] for entry in response.json()["filter"]]


@pytest.mark.db
def test_save_rename_change_delete(migrated_db: None) -> None:
    client = person("filter-a")
    assert names(client) == []
    created = add(client, "  Freie Notebooks ")
    assert created.status_code == 201
    entry = created.json()
    assert entry == {"id": entry["id"], "name": "Freie Notebooks", "werte": VALUES}
    url = f"{BASE}/{entry['id']}"

    renamed = client.put(url, json={"name": "Lager"}, headers=HEADERS)
    assert renamed.json() == {**entry, "name": "Lager"}
    changed = client.put(url, json={"werte": {"status": "alle"}}, headers=HEADERS)
    assert changed.json() == {"id": entry["id"], "name": "Lager", "werte": {"status": "alle"}}

    # Dieselbe Person an einem anderen Gerät
    second = person("filter-a")
    assert second.get(BASE, params={"liste": "hardware"}).json() == {"filter": [changed.json()]}

    add(client, "Bleibt")
    rest = second.delete(url, headers=HEADERS)
    assert [entry["name"] for entry in rest.json()["filter"]] == ["Bleibt"]
    assert names(client) == ["Bleibt"]
    assert client.delete(url, headers=HEADERS).status_code == 404
    assert client.put(url, json={"name": "x"}, headers=HEADERS).status_code == 404


@pytest.mark.db
def test_names_are_unique_per_list(migrated_db: None) -> None:
    client = person("filter-b")
    first = add(client, "Größe").json()
    assert add(client, "GRÖSSE").status_code == 409
    assert add(client, "Gro\u0308ße").status_code == 409
    assert add(client, "Größe", liste="tickets").status_code == 201
    other = add(client, "Andere").json()
    clash = client.put(f"{BASE}/{other['id']}", json={"name": "größe"}, headers=HEADERS)
    assert clash.status_code == 409
    # Der eigene Name in anderer Schreibweise ist kein Doppel
    same = client.put(f"{BASE}/{first['id']}", json={"name": "größe"}, headers=HEADERS)
    assert same.status_code == 200
    assert names(client) == ["größe", "Andere"]
    assert names(client, "tickets") == ["Größe"]


@pytest.mark.db
def test_filters_are_private(migrated_db: None) -> None:
    owner, other = person("filter-c"), person("filter-d")
    url = f"{BASE}/{add(owner, 'Meiner').json()['id']}"
    assert names(other) == []
    assert other.put(url, json={"name": "Deiner"}, headers=HEADERS).status_code == 404
    assert other.delete(url, headers=HEADERS).status_code == 404
    assert add(other, "Meiner").status_code == 201
    assert names(owner) == ["Meiner"]


@pytest.mark.db
def test_filters_need_login_and_origin(migrated_db: None) -> None:
    anonymous = client_for(make_app())
    assert anonymous.get(BASE, params={"liste": "hardware"}).status_code == 401
    assert add(anonymous, "x").status_code == 401
    client = person("filter-e")
    url = f"{BASE}/{add(client, 'Bleibt').json()['id']}"
    body = {"liste": "hardware", "name": "x", "werte": VALUES}
    assert client.post(BASE, json=body).status_code == 403
    assert client.put(url, json={"name": "x"}).status_code == 403
    assert client.delete(url).status_code == 403
    assert names(client) == ["Bleibt"]


@pytest.mark.db
def test_filters_reject_other_content(migrated_db: None) -> None:
    client = person("filter-f")
    for name in ("", "   ", "x" * 61, "a\x00b", "a\nb", "a\u202eb", None, 5):
        assert add(client, name).status_code == 422, name
    for liste in ("", "Hardware", "a b", "a\n", "x" * 41, None):
        assert add(client, "x", liste=liste).status_code == 422, liste
    bad: tuple[object, ...] = (
        {},
        [],
        {"Status": "a"},
        {"a\n": "a"},
        {"x" * 21: "a"},
        {"status": "x" * 201},
        {"status": "a\x00"},
        {"status": None},
        {"status": {"a": "b"}},
        {f"a{chr(97 + n)}": "a" for n in range(21)},
    )
    for werte in bad:
        assert add(client, "x", werte=werte).status_code == 422, werte
    assert client.get(BASE).status_code == 422
    assert client.get(BASE, params={"liste": "A"}).status_code == 422
    assert client.delete(f"{BASE}/{10**30}", headers=HEADERS).status_code == 404
    assert names(client) == []


@pytest.mark.db
def test_filters_are_limited(migrated_db: None) -> None:
    client = person("filter-g")
    for number in range(FILTERS_MAX):
        assert add(client, f"Filter {number}").status_code == 201
    assert add(client, "Einer mehr", liste="tickets").status_code == 422
    assert len(names(client)) == FILTERS_MAX
