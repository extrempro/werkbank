"""FortiGate-Regelwerk: Prüfung der Policies gegen eigene Vorgaben (ohne Datenbank).

Vorgaben, Namen und Netze sind erfunden.
"""

import copy
from datetime import date
from typing import Any

import pytest
from pydantic import ValidationError

from werkbank.modules.monitoring.fortigate.rulebook import Rulebook
from werkbank.modules.monitoring.fortigate.rulecheck import (
    DeviceCheck,
    check_device,
    comment_fields,
    parse_date,
    parse_name,
    rule_digest,
    suggestion,
)

TODAY = date(2026, 12, 27)

BOOK: dict[str, Any] = {
    "naming": {"sources": ["ANY", "CLT", "SRV", "DMZ", "LB"], "suffixes": ["CertOnly"]},
    "prefixes": {
        "host": "H_",
        "network": "N_",
        "range": "R_",
        "fqdn": "W_",
        "address_group": "G_",
        "service": "S_",
        "service_group": "SG_",
    },
    "description": {
        "required": ["Zweck", "Owner", "Review", "Ablauf"],
        "review_field": "Review",
        "expiry_field": "Ablauf",
        "profile_reason_field": "UTM",
        "transit_field": "Feinregel",
    },
    "templates": [
        {
            "name": "Rand",
            "groups": [
                {"name": "10_SPERREN", "kind": "verbot", "any_allowed": True},
                {
                    "name": "20_GRUNDDIENSTE",
                    "any_allowed": True,
                    "loopback_allowed": True,
                },
                {"name": "30_NACH-INNEN", "kind": "durchleitung", "nat_allowed": False},
                {"name": "40_GEMISCHT", "kind": "gemischt"},
                {"name": "50_INTERNET", "profiles": ["ssl", "ips"]},
                {"name": "90_ABSCHLUSS", "kind": "verbot", "any_allowed": True, "closing": True},
            ],
            "forbidden": [{"source": "GAST", "target": "TUNNEL"}],
        }
    ],
}
COMMENT = "Zweck: Fachanwendung\nOwner: Team Netz\nReview: 2027-03-02\nAblauf: permanent"
CONFIG: dict[str, Any] = {
    "zones": [
        {"name": "INNEN", "interfaces": ["vlan10"]},
        {"name": "GAST", "interfaces": ["vlan99"]},
    ],
    "sdwan_zones": {"AUSSEN": ["wan1", "wan2"], "TUNNEL": ["ipsec-b"]},
    "interfaces": [
        {"name": "vlan10", "type": "vlan"},
        {"name": "vlan99", "type": "vlan"},
        {"name": "wan1", "type": "physical"},
        {"name": "ipsec-b", "type": "tunnel"},
        {"name": "lo0", "type": "loopback"},
    ],
    "addresses": [
        {"name": "all", "type": "ipmask", "value": "0.0.0.0/0"},
        {"name": "N_Clients", "type": "ipmask", "value": "10.0.1.0/24"},
        {"name": "H_Web", "type": "ipmask", "value": "10.0.2.5/32"},
        {"name": "web01", "type": "ipmask", "value": "10.0.2.6/32"},
        {"name": "Land", "type": "geography", "value": "DE"},
    ],
    "address_groups": [{"name": "G_Internet", "members": ["H_Web"]}],
    "services": [
        {"name": "ALL", "protocol": "IP", "category": "General"},
        {"name": "HTTPS", "tcp": "443", "category": "Web Access"},
        {"name": "S_HTTPS", "tcp": "443"},
    ],
    "service_groups": [{"name": "SG_Web", "members": ["S_HTTPS"]}],
    "schedules": [{"name": "Test-Ende", "start": "", "end": "23:59 2027/01/15"}],
}


def policy(pid: int, name: str, **extra: Any) -> dict[str, Any]:
    return {
        "id": pid,
        "name": name,
        "status": True,
        "srcintf": ["INNEN"],
        "dstintf": ["AUSSEN"],
        "srcaddr": ["N_Clients"],
        "dstaddr": ["G_Internet"],
        "service": ["SG_Web"],
        "action": "accept",
        "nat": False,
        "schedule": "always",
        "log": "all",
        "profiles": {"ssl": "Standard", "ips": "Standard"},
        "comments": COMMENT,
        "label": "",
        **extra,
    }


def closing(**extra: Any) -> dict[str, Any]:
    return policy(
        99,
        "90_ANY-ANY_Rest_DENY",
        srcintf=["any"],
        dstintf=["any"],
        srcaddr=["all"],
        dstaddr=["all"],
        service=["ALL"],
        action="deny",
        label="90_ABSCHLUSS",
        **extra,
    )


def run(
    *policies: dict[str, Any], book: dict[str, Any] | None = None, **config: Any
) -> DeviceCheck:
    rules = Rulebook.model_validate(book or BOOK)
    return check_device(
        {**CONFIG, **config, "policies": policies}, rules.templates[0], rules, TODAY
    )


def issues(item: dict[str, Any], **kwargs: Any) -> list[tuple[str, str]]:
    """Punkte einer Policy vor einer sauberen Abschlussregel."""
    found = run(item, closing(), **kwargs)
    assert found.issues == [] and found.policies[-1].issues == []
    return [(issue.code, issue.actual) for issue in found.policies[0].issues]


def good(**extra: Any) -> dict[str, Any]:
    return policy(**{"pid": 5, "name": "50_CLT-INET_Web", "label": "50_INTERNET", **extra})


def test_clean_policy_has_no_issues() -> None:
    assert issues(good()) == []


@pytest.mark.parametrize(
    ("change", "code", "actual"),
    [
        ({"label": ""}, "gruppe", "ohne Gruppe"),
        ({"label": "77_X"}, "gruppe", "Gruppe „77_X“ gibt es in der Vorlage nicht"),
        ({"srcintf": ["vlan10"]}, "zone", "Quelle: Interface vlan10"),
        ({"dstaddr": ["all"]}, "offen", "Ziel offen"),
        ({"dstaddr": ["all"], "service": ["ALL"]}, "offen", "Ziel und Dienst offen"),
        ({"srcintf": ["any"]}, "offen", "Quell-Interface offen"),
        ({"dstaddr": ["web01"], "service": ["HTTPS"]}, "objekte", "web01, HTTPS"),
        ({"name": "Webzugriff"}, "name", "Webzugriff"),
        ({"name": ""}, "name", "ohne Namen"),
        ({"name": "50_CLT-INET_Web_DENY"}, "name", "50_CLT-INET_Web_DENY erlaubt Verkehr"),
        ({"comments": ""}, "beschreibung", "kein Kommentar"),
        ({"comments": COMMENT.replace("Team Netz", "")}, "beschreibung", "es fehlt: Owner"),
        (
            {"comments": COMMENT.replace("2027-03-02", "bald")},
            "beschreibung",
            "Review: „bald“ ist kein Datum",
        ),
        ({"log": "utm"}, "protokoll", "nur Sicherheitsereignisse"),
        ({"log": "disable"}, "protokoll", "aus"),
        ({"profiles": {"ssl": "no-inspection", "ips": "x"}}, "profile", "es fehlt: SSL-Prüfung"),
        ({"profiles": {}}, "profile", "es fehlt: SSL-Prüfung, IPS"),
        (
            {"comments": COMMENT.replace("2027-03-02", "2026-12-26")},
            "review",
            "fällig seit 26.12.2026",
        ),
    ],
)
def test_single_issue(change: dict[str, Any], code: str, actual: str) -> None:
    assert issues(good(**change)) == [(code, actual)]


def test_name_number_must_match_group() -> None:
    assert issues(good(name="40_CLT-INET_Web")) == [
        ("gruppe", "liegt in 50_INTERNET, der Name beginnt mit 40")
    ]


def test_exceptions_from_rules() -> None:
    # Review heute ist noch nicht überfällig
    assert issues(good(comments=COMMENT.replace("2027-03-02", "27.12.2026"))) == []
    # Fehlende Profile mit Grund, Profilgruppe
    assert issues(good(profiles={}, comments=COMMENT + "\nUTM: keine, Prüfung innen")) == []
    assert issues(good(profiles={"group": "Standard"})) == []
    # Ziel „all“ zählt nicht bei Internet-Diensten, Land-Objekte haben kein Präfix
    assert issues(good(dstaddr=[], internet_service=["Beispiel-Dienst"])) == []
    assert issues(good(dstaddr=["Land"])) == []
    # Loopback nur in der Gruppe, die es erlaubt; dort auch „all“
    base = policy(2, "20_LB-SRV_Pruefung", label="20_GRUNDDIENSTE", srcintf=["lo0"])
    assert issues({**base, "dstaddr": ["all"], "profiles": {}}) == []
    assert ("zone", "Quelle: Interface lo0") in issues(good(srcintf=["lo0"]))
    # Ausgeschaltete Policies zählen nicht
    found = run(good(status=False, name="egal"), closing())
    assert [item.policy_id for item in found.policies] == [99]


def test_builtin_services_can_be_allowed() -> None:
    book = copy.deepcopy(BOOK)
    book["prefixes"]["builtin_services_allowed"] = True
    assert issues(good(service=["HTTPS"]), book=book) == []


def test_transit_and_nat() -> None:
    transit = policy(3, "30_DMZ-SRV_Transit", label="30_NACH-INNEN", log="utm", profiles={})
    assert issues(transit) == [("beschreibung", "es fehlt: Feinregel")]
    transit["comments"] += "\nFeinregel: innen"
    assert issues(transit) == []
    assert issues({**transit, "nat": True}) == [("nat", "NAT ist an")]
    assert issues({**transit, "log": "disable"}) == [("protokoll", "aus")]
    # Gemischte Gruppe: nur mit dem Zusatz „Transit“ gilt die gröbere Vorgabe
    mixed = {**transit, "label": "40_GEMISCHT", "name": "40_DMZ-SRV_Transit"}
    assert issues(mixed) == []
    assert issues({**mixed, "name": "40_DMZ-SRV_Web"}) == [
        ("protokoll", "nur Sicherheitsereignisse")
    ]


def test_temporary_policy() -> None:
    name = "TMP_50_CLT-INET_Test"
    dated = COMMENT.replace("permanent", "2027-01-15")
    assert issues(good(name=name, comments=dated, schedule="Test-Ende")) == []
    assert issues(good(name=name, comments=dated)) == [
        ("befristung", "Zeitplan „always“ ohne Ende")
    ]
    # Auch ohne Präfix: Ein Ablaufdatum braucht einen Zeitplan
    assert issues(good(comments=dated, schedule="werktags")) == [
        ("befristung", "Zeitplan „werktags“ ohne Ende")
    ]
    # Darf der Abruf die Zeitpläne nicht lesen, bleibt nur „always“ sicher falsch
    assert issues(good(comments=dated, schedule="werktags"), schedules=None) == []
    assert issues(good(name=name, schedule="Test-Ende")) == [
        ("befristung", "temporär, aber ohne Ablaufdatum")
    ]
    past = COMMENT.replace("permanent", "2026-12-01")
    assert issues(good(name=name, comments=past, schedule="Test-Ende")) == [
        ("befristung", "abgelaufen am 01.12.2026")
    ]


def test_forbidden_paths_also_via_interface() -> None:
    assert issues(good(srcintf=["GAST"], dstintf=["TUNNEL"])) == [("wege", "erlaubt GAST → TUNNEL")]
    found = issues(good(srcintf=["vlan99"], dstintf=["ipsec-b"]))
    assert ("wege", "erlaubt GAST → TUNNEL") in found
    deny = good(name="50_CLT-INET_Web_DENY", srcintf=["GAST"], dstintf=["TUNNEL"], action="deny")
    assert issues(deny) == []


def test_order_of_groups() -> None:
    first = policy(1, "50_CLT-INET_A", label="50_INTERNET")
    second = policy(2, "20_CLT-SRV_B", label="20_GRUNDDIENSTE", profiles={})
    third = policy(3, "20_CLT-SRV_C", profiles={})
    found = run(first, second, third, closing())
    assert [[i.actual for i in item.issues] for item in found.policies] == [
        [],
        ["20_GRUNDDIENSTE steht nach 50_INTERNET"],
        [],
        [],
    ]


def test_closing_rule() -> None:
    assert run(good()).issues[0].actual == "die letzte Policy ist „50_CLT-INET_Web“"
    assert run().issues[0].actual == "keine Policy"
    # Nur ein Punkt, obwohl auch „Protokoll“ passen würde
    silent = run(good(), closing(log="disable"))
    assert silent.issues == []
    assert silent.policies[-1].codes == ["abschluss"]
    # Eingeschränkte Abschlussregel verbietet nicht alles
    assert run(good(), closing(schedule="werktags")).issues
    assert run(good(), closing(srcaddr_negate=True)).issues


def test_disabled_rules_stay_silent() -> None:
    book = {**BOOK, "disabled": ["name", "beschreibung", "abschluss", "gruppe"]}
    found = run(policy(5, "egal", label="77_X", comments=""), book=book)
    assert found.issues == [] and found.policies[0].issues == []


def test_parsing() -> None:
    names = ["Zweck", "Owner", "UTM"]
    assert comment_fields("Zweck: A; Owner: B, UTM: keine, weil: x", names) == {
        "Zweck": "A",
        "Owner": "B",
        "UTM": "keine, weil: x",
    }
    assert comment_fields("zweck : https://example.com/a\nOwner:", names) == {
        "Zweck": "https://example.com/a",
        "Owner": "",
    }
    assert comment_fields("Zweckbau: nein", names) == {}
    assert parse_date("2026-02-30") is None
    assert parse_date("2026-02-03 AB") == date(2026, 2, 3)
    assert parse_date("3.2.2026") == date(2026, 2, 3)
    assert parse_date("20260203") is None
    naming = Rulebook.model_validate(BOOK).naming
    assert parse_name("TMP_50_CLT-INET_Test", naming)[0] is not None
    assert "Kürzel" in parse_name("50_XYZ-INET_Test", naming)[1]
    assert "Zusatz" in parse_name("50_CLT-INET_Test_Foo", naming)[1]
    assert "35 Zeichen" in parse_name("50_CLT-INET_" + "a" * 30, naming)[1]
    assert "Umlaute" in parse_name("50_CLT-INET_Büro", naming)[1]


def test_suggestion_only_sure_values() -> None:
    book = Rulebook.model_validate(BOOK)
    item = run(
        good(
            srcintf=["vlan10"],
            log="utm",
            comments='Alter "Text"\\ mit Freigabe',
        ),
        closing(),
    ).policies[0]
    text = suggestion(item, CONFIG, book)
    assert text.startswith("config firewall policy\n    edit 5\n")
    assert 'set srcintf "INNEN"' in text and "set logtraffic all" in text
    # Vorhandener Text bleibt und ist maskiert, Fehlendes muss die Person ergänzen
    assert 'set comments "Zweck: Alter \\"Text\\"\\\\ mit Freigabe\nOwner: <ergänzen>' in text
    # Ein Name wird nie geraten
    assert suggestion(run(good(name="egal"), closing()).policies[0], CONFIG, book) == ""
    long = run(good(comments="x" * 1010), closing()).policies[0]
    assert "set comments" not in suggestion(long, CONFIG, book)


def test_digest_ignores_group_and_unknown_fields() -> None:
    base = good()
    assert rule_digest(base) == rule_digest({**base, "label": "x", "spaeter": 1})
    assert rule_digest(base) != rule_digest({**base, "log": "utm"})


def test_rulebook_is_strict() -> None:
    for change in (
        {"unbekannt": 1},
        {"format": "anderes"},
        {"disabled": ["gibtsnicht"]},
        {"naming": {"sources": ["A B"]}},
        {"prefixes": {"host": "H("}},
        {"templates": [{"name": "A", "groups": []}]},
        {"templates": [{"name": "A", "groups": [{"name": "x"}, {"name": "X"}]}]},
        {"templates": [{"name": "A\n", "groups": [{"name": "x\x00"}]}]},
    ):
        with pytest.raises(ValidationError):
            Rulebook.model_validate({**BOOK, **change})


@pytest.mark.parametrize("text", ["Rev\u0131ew: 2027-01-01", "REV\u0130EW: 2027-01-01"])
def test_comment_fields_with_turkish_i(text: str) -> None:
    fields = comment_fields(text, ["Zweck", "Review"])
    assert set(fields) <= {"Review"}


@pytest.mark.parametrize("char", ["\x7f", "\x9b", "\x1b", "\x08", "\u202e", "\u200b", "\u2028"])
def test_suggestion_never_contains_hidden_characters(char: str) -> None:
    """Angriff: Steuerzeichen im Kommentar sollen beim Einfügen in die Konsole nichts auslösen."""
    book = Rulebook.model_validate(BOOK)
    item = good(comments=f"Zweck: Test{char}")
    for change in ({}, {"name": f"egal{char}"}, {"srcintf": [f"port1{char}"]}):
        text = suggestion(run({**item, **change}, closing()).policies[0], CONFIG, book)
        assert char not in text


def test_names_reject_hidden_characters() -> None:
    for char in ("\u200b", "\u202e", "\x7f"):
        with pytest.raises(ValidationError):
            Rulebook.model_validate({"templates": [{"name": f"Rand{char}"}]})
