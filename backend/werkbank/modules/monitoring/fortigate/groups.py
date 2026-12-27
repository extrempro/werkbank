"""Sequence Groups: zu welcher Gruppe eine Policy gehört.

FortiOS speichert nur das Label (`global-label`) an einzelnen Policies. Eine Policy ohne Label
gehört zur Gruppe der Policy davor; Policies vor dem ersten Label gehören zu keiner Gruppe.
"""

from collections.abc import Iterable, Mapping
from typing import Any


def label_text(policy: Mapping[str, Any]) -> str:
    """Label ohne die Policy-ID, die manche FortiManager-Versionen anhängen („Internet(21)“)."""
    label = str(policy.get("label") or "").strip()
    return label.removesuffix(f"({policy.get('id')})").strip()


def policy_groups(policies: Iterable[Mapping[str, Any]]) -> list[str]:
    """Gruppe je Policy in der Reihenfolge des Geräts; „“ vor dem ersten Label.

    Bewusst nicht zusammengefasst: Dieselbe Bezeichnung kann auf einem Gerät mehrfach stehen.
    """
    out: list[str] = []
    current = ""
    for policy in policies:
        current = label_text(policy) or current
        out.append(current)
    return out


def policy_sections(groups: Iterable[str]) -> list[dict[str, Any]]:
    """Abschnitte aufeinanderfolgender Policies derselben Gruppe mit erster und letzter Position."""
    out: list[dict[str, Any]] = []
    for position, name in enumerate(groups, start=1):
        if out and out[-1]["name"] == name:
            out[-1]["last"] = position
        else:
            out.append({"name": name, "first": position, "last": position})
    return out
