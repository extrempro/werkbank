"""Gewählte Ansichten je Person: nur eigene, nur kurze Werte unter bekannter Form."""

import pytest
from fastapi.testclient import TestClient

from tests.test_auth import ORIGIN, client_for, login_as, make_app
from werkbank.core.views import VIEWS_MAX

HEADERS = {"Origin": ORIGIN}
BASE = "/api/ansichten"
SORT = "werkbank-racks-ansicht"
LOOK = "werkbank-rack-darstellung"


def person(oid: str) -> TestClient:
    client = client_for(make_app())
    login_as(client, ["Racks.Reader"], oid=oid)
    return client


def save(client: TestClient, werte: object) -> int:
    response = client.put(BASE, json={"werte": werte}, headers=HEADERS)
    return int(response.status_code)


@pytest.mark.db
def test_views_follow_the_account(migrated_db: None) -> None:
    first = person("ansichten-a")
    assert first.get(BASE).json() == {"werte": {}}
    assert save(first, {SORT: "a", LOOK: "schema"}) == 200
    # Nur Übergebenes ändert sich
    changed = first.put(BASE, json={"werte": {SORT: "b"}}, headers=HEADERS)
    assert changed.json() == {"werte": {SORT: "b", LOOK: "schema"}}

    # Dieselbe Person an einem anderen Gerät
    assert person("ansichten-a").get(BASE).json() == changed.json()


@pytest.mark.db
def test_views_are_private(migrated_db: None) -> None:
    owner, other = person("ansichten-b"), person("ansichten-c")
    assert save(owner, {SORT: "a"}) == 200
    assert other.get(BASE).json() == {"werte": {}}
    assert save(other, {SORT: "z"}) == 200
    assert owner.get(BASE).json() == {"werte": {SORT: "a"}}


@pytest.mark.db
def test_views_need_login_and_origin(migrated_db: None) -> None:
    anonymous = client_for(make_app())
    assert anonymous.get(BASE).status_code == 401
    assert save(anonymous, {SORT: "a"}) == 401
    assert person("ansichten-d").put(BASE, json={"werte": {SORT: "a"}}).status_code == 403


@pytest.mark.db
def test_views_reject_other_content(migrated_db: None) -> None:
    client = person("ansichten-e")
    for werte in (
        {},
        {SORT: ""},
        {SORT: "x" * 201},
        {SORT: "a\x00b"},
        {SORT: "a\n"},
        {SORT: "ä"},
        {SORT: None},
        {SORT: {"a": 1}},
        {"andere-ansicht": "a"},
        {"werkbank-Ansicht": "a"},
        {"werkbank-a\n": "a"},
        {"werkbank-" + "x" * 80: "a"},
        {f"werkbank-{n}": "a" for n in range(VIEWS_MAX + 1)},
    ):
        assert save(client, werte) == 422
    assert client.get(BASE).json() == {"werte": {}}


@pytest.mark.db
def test_views_are_limited(migrated_db: None) -> None:
    client = person("ansichten-f")
    assert save(client, {f"werkbank-{n}": "a" for n in range(VIEWS_MAX)}) == 200
    assert save(client, {"werkbank-eine-mehr": "a"}) == 422
    # Bekanntes lässt sich weiter ändern
    assert save(client, {"werkbank-1": "b"}) == 200
    assert len(client.get(BASE).json()["werte"]) == VIEWS_MAX
