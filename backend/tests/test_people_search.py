"""Personensuche in Entra: Name, Anmeldename und Mailadresse."""

import httpx

from werkbank.modules.inventory.people import GraphPeople


def test_search_looks_at_name_login_and_mail() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(
            200,
            json={
                "value": [
                    {
                        "id": "11111111-2222-3333-4444-555555555555",
                        "displayName": "Erika Beispiel",
                        "userPrincipalName": "e.beispiel@example.com",
                        "mail": "erika.beispiel@example.com",
                        "department": "IT",
                        "accountEnabled": True,
                    }
                ]
            },
        )

    people = GraphPeople(httpx.Client(transport=httpx.MockTransport(handler)), lambda: "t")
    found = people.search('erika.beispiel@"example.com')

    assert [p.mail for p in found] == ["erika.beispiel@example.com"]
    search = seen[0].url.params["$search"]
    term = "erika.beispiel@ example.com"
    assert search == (f'"displayName:{term}" OR "userPrincipalName:{term}" OR "mail:{term}"')
    assert seen[0].headers["ConsistencyLevel"] == "eventual"


def test_search_needs_two_characters() -> None:
    def handler(request: httpx.Request) -> httpx.Response:  # pragma: no cover - darf nicht laufen
        raise AssertionError("Graph darf nicht gefragt werden")

    people = GraphPeople(httpx.Client(transport=httpx.MockTransport(handler)), lambda: "t")
    assert people.search(" e ") == []
