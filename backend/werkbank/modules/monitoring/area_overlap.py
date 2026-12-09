"""Prüfung „ohne Überschneidung“, wenn Personen den Umfang ihres Bereichs selbst pflegen
(NetBird mit „Bestätigen“, Zabbix mit „Pflegen“; spec.md 8b).

Geprüft wird nur, was neu dazukommt: Was die Verwaltung schon so eingestellt hat, bleibt
erlaubt. Bereiche mit „Alle Gruppen“ zählen nicht mit (sonst ließe sich nie etwas ergänzen).
"""

from collections.abc import Iterable, Mapping

from werkbank.modules.monitoring.prefixes import matches


def prefixes_overlap(a: str, b: str) -> bool:
    """Zwei Präfixe treffen dieselben (auch künftige) Namen, wenn eines mit dem anderen
    beginnt."""
    x, y = a.casefold(), b.casefold()
    return x.startswith(y) or y.startswith(x)


def group_conflicts(
    *,
    names: Mapping[str, str],
    before: set[str],
    groups: Iterable[str],
    prefixes: Iterable[str],
    old_prefixes: Iterable[str],
    taken: set[str],
    other_prefixes: Iterable[str],
    noun: str,
    nouns: str,
) -> list[str]:
    """Gründe, warum neue Gruppen oder Präfixe einen anderen Bereich treffen.

    ``names``: ID → Name aller Gruppen; ``before``: Gruppen-IDs des Bereichs bisher (direkt und
    über Präfixe); ``taken``: Gruppen-IDs anderer Bereiche; ``other_prefixes``: deren Präfixe.
    """
    old = {p.casefold() for p in old_prefixes}
    others = list(other_prefixes)
    problems: list[str] = []
    for gid in sorted(set(groups) - before, key=lambda g: names.get(g, g).lower()):
        if gid in taken:
            problems.append(
                f"{noun} „{names.get(gid, gid)}“ gehört schon zu einem anderen Bereich."
            )
    for prefix in prefixes:
        if prefix.casefold() in old:
            continue
        hit = sorted(names[gid] for gid in taken if gid in names and matches(names[gid], [prefix]))
        if hit:
            problems.append(
                f"Präfix „{prefix}“ trifft {nouns} anderer Bereiche: {', '.join(hit[:3])}"
                + (f" und {len(hit) - 3} weitere" if len(hit) > 3 else "")
                + "."
            )
        elif any(prefixes_overlap(prefix, p) for p in others):
            problems.append(
                f"Präfix „{prefix}“ überschneidet sich mit dem Präfix eines anderen Bereichs."
            )
    return problems


def prefix_conflicts(
    prefixes: Iterable[str], old_prefixes: Iterable[str], other_prefixes: Iterable[str], label: str
) -> list[str]:
    """Neue Präfixe (ohne Gruppenkatalog, z. B. Policies), die sich mit fremden überschneiden."""
    old = {p.casefold() for p in old_prefixes}
    others = list(other_prefixes)
    return [
        f"{label} „{prefix}“ überschneidet sich mit dem eines anderen Bereichs."
        for prefix in prefixes
        if prefix.casefold() not in old and any(prefixes_overlap(prefix, p) for p in others)
    ]
