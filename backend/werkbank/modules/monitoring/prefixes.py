"""Präfixe für Gruppen in Bereichen (NetBird-Gruppen, Zabbix-Hostgruppen).

Eine Gruppe passt, wenn ihr Name mit einem der Präfixe beginnt; Groß- und Kleinschreibung
zählen nicht. Präfixe gelten auch für Gruppen, die erst später angelegt werden.
"""

from collections.abc import Iterable

from fastapi import HTTPException, status

PREFIX_MAX = 20
PREFIX_LEN = 100


def clean_prefixes(values: Iterable[str]) -> list[str]:
    """Leere und doppelte Präfixe weg (ohne Groß-/Kleinschreibung); 422 bei zu vielen."""
    out: list[str] = []
    for value in values:
        prefix = " ".join(str(value).split())
        if prefix and prefix.casefold() not in {p.casefold() for p in out}:
            out.append(prefix)
    if len(out) > PREFIX_MAX or any(len(p) > PREFIX_LEN for p in out):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"Höchstens {PREFIX_MAX} Präfixe mit je bis zu {PREFIX_LEN} Zeichen.",
        )
    return out


def stored_prefixes(value: object) -> tuple[str, ...]:
    """Präfixe aus der Datenbank (JSON-Liste), Fremdes wird übergangen."""
    if not isinstance(value, list):
        return ()
    return tuple(str(item) for item in value if isinstance(item, str) and item.strip())


def matches(name: str, prefixes: Iterable[str]) -> bool:
    lowered = name.casefold()
    return any(lowered.startswith(prefix.casefold()) for prefix in prefixes if prefix)
