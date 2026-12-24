"""IT-Tools, ACL-Simulator: Prüfung eines Szenarios auf dem Server (Regeln wie im Browser)."""

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from werkbank.modules.tools.acl_schema import MAX_NODES, ScenarioError, validate_scenario

EXAMPLE: dict[str, Any] = json.loads(
    (Path(__file__).parent / "fixtures" / "acl_beispiel.json").read_text(encoding="utf-8")
)


def example() -> dict[str, Any]:
    return copy.deepcopy(EXAMPLE)


def node(scenario: dict[str, Any], node_id: str) -> dict[str, Any]:
    nodes: list[dict[str, Any]] = scenario["nodes"]
    return next(entry for entry in nodes if entry["id"] == node_id)


def errors(scenario: Any) -> list[str]:
    with pytest.raises(ScenarioError) as caught:
        validate_scenario(scenario)
    return caught.value.errors


def test_example_is_valid_and_round_trips() -> None:
    assert validate_scenario(example()) == EXAMPLE


def test_unknown_fields_and_version_are_rejected() -> None:
    assert errors({**example(), "extra": 1})
    assert errors({**example(), "schema": 2})
    broken = example()
    broken["settings"]["umask"] = "abc"
    assert errors(broken)


def test_references_and_tree_are_checked() -> None:
    unknown = example()
    node(unknown, "n-angebote")["aces"][0]["principal"] = "niemand"
    assert "unbekannt" in errors(unknown)[0]

    twin = example()
    twin["nodes"].append({**copy.deepcopy(node(twin, "n-technik")), "id": "n-technik-2"})
    assert "schon" in errors(twin)[0]

    cycle = example()
    node(cycle, "n-ablage")["parent"] = "n-archiv"
    assert errors(cycle)

    in_file = example()
    node(in_file, "n-technik")["parent"] = "n-angebot-a"
    assert errors(in_file)

    mask = example()
    node(mask, "n-einkauf")["linux"]["access"]["mask"] = None
    assert "Maske" in errors(mask)[0]

    rights = example()
    node(rights, "n-ablage")["aces"][0]["rights"] = ["fly"]
    assert errors(rights)

    file_default = example()
    node(file_default, "n-angebot-a")["linux"]["default"] = node(file_default, "n-einkauf")[
        "linux"
    ]["default"]
    assert "Default-ACL" in errors(file_default)[0]


def test_limits_are_checked() -> None:
    many = example()
    template = node(many, "n-technik")
    many["nodes"] += [
        {**copy.deepcopy(template), "id": f"x{i}", "name": f"x{i}", "parent": "n-technik"}
        for i in range(MAX_NODES)
    ]
    assert errors(many)

    big = example()
    big["name"] = "x" * 100
    big["principals"][0]["name"] = "y" * 121
    assert errors(big)

    huge = example()
    huge["name"] = "Groß"
    huge["nodes"][0]["name"] = "x" * 120
    huge["padding"] = "x" * 1_000_001
    assert errors(huge) == ["Das Szenario ist größer als 1 MB."]


def test_non_json_is_rejected() -> None:
    assert errors({"a": {1, 2}}) == ["Das Szenario ist kein gültiges JSON."]
    assert errors("Text")
