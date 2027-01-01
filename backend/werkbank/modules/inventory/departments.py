"""Aussehen der Abteilungen: Farbe und Kürzel (docs/design.md, „Abteilungen anzeigen“).

Beides steht an der Abteilung in den Stammdaten. Ohne Angabe schlägt die Werkbank es vor: die am
seltensten genutzte Farbe und ein Kürzel aus dem Namen, das es noch nicht gibt.
"""

import hashlib
import re
import unicodedata
from collections.abc import Collection, Iterator

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.palette import PaletteColor, least_used
from werkbank.modules.inventory.models import InventoryDepartment

SHORT_MAX = 3
ALIAS_KEY_MAX = 200


class DepartmentRef(BaseModel):
    """Verweis auf eine Abteilung mit allem, was ihre Marke zeigt."""

    id: int
    name: str
    # Schlüssel aus core/palette.py, der Name steht immer daneben
    color: str
    short: str


def alias_key(key: str) -> str:
    """Schlüssel einer gemerkten Kostenstelle aus ihrem normalisierten Namen.

    Überlange enden auf eine Prüfsumme, sonst teilten sich zwei mit gleichem Anfang einen Eintrag.
    """
    if len(key) <= ALIAS_KEY_MAX:
        return key
    digest = hashlib.sha256(key.encode()).hexdigest()[:16]
    return f"{key[: ALIAS_KEY_MAX - 17]} {digest}"


def _candidates(name: str) -> Iterator[str]:
    """Kürzel zum Namen, das naheliegendste zuerst: Anfangsbuchstaben, sonst der Wortanfang."""
    words = [
        unicodedata.normalize("NFKC", word.upper())
        for word in re.split(r"[\W_]+", unicodedata.normalize("NFKC", name))
        if word and word.casefold() not in {"und", "für", "der", "die", "das"}
    ]
    letters = "".join(words) or "A"
    if len(words) > 1:
        yield "".join(word[0] for word in words)[:SHORT_MAX]
    yield letters[:2]
    for letter in letters[1:]:
        yield letters[0] + letter
    yield letters[:SHORT_MAX]
    for number in range(2, 100):
        yield f"{letters[0]}{number}"
    for number in range(100, 1000):
        yield str(number)


def suggest_short(name: str, taken: Collection[str] = ()) -> str:
    """Leer, wenn alles vergeben ist (erst bei vielen hundert ähnlichen Namen)."""
    return next(
        (short for short in _candidates(name) if short.isalnum() and short not in taken), ""
    )


def clean_short(value: str) -> str:
    """Kürzel aus der Eingabe: ein bis drei Buchstaben oder Ziffern, groß."""
    text = unicodedata.normalize("NFKC", unicodedata.normalize("NFKC", value.strip()).upper())
    if not text:
        raise ValueError("Bitte trag ein Kürzel ein.")
    if len(text) > SHORT_MAX or not text.isalnum():
        raise ValueError(f"Höchstens {SHORT_MAX} Buchstaben oder Ziffern")
    return text


def department_ref(row: InventoryDepartment) -> DepartmentRef:
    return DepartmentRef(
        id=row.id, name=row.name, color=row.color, short=row.short or suggest_short(row.name)
    )


def department_refs(db: Session) -> dict[int, DepartmentRef]:
    """Alle Abteilungen, nach Name."""
    rows = db.scalars(
        select(InventoryDepartment).order_by(
            func.lower(InventoryDepartment.name), InventoryDepartment.id
        )
    )
    return {row.id: department_ref(row) for row in rows}


def lock_departments(db: Session) -> None:
    """Reiht gleichzeitige Änderungen auf, sonst kämen Name oder Kürzel zweimal durch.

    Immer vor der Sperre auf eine einzelne Abteilung holen, sonst können sich zwei verklemmen.
    """
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext("inventar:abteilungen"))))


def _check_short(db: Session, short: str, own_id: int | None) -> None:
    query = select(InventoryDepartment.id, InventoryDepartment.name).where(
        InventoryDepartment.short == short
    )
    for other_id, other in db.execute(query):
        if other_id != own_id:
            raise HTTPException(status_code=409, detail=f"Das Kürzel {short} hat schon {other}.")


def new_department(
    db: Session, name: str, color: PaletteColor | None = None, short: str | None = None
) -> InventoryDepartment:
    """Legt die Abteilung an; was fehlt, schlägt die Werkbank vor."""
    lock_departments(db)
    if short is not None:
        _check_short(db, short, None)
    looks = db.execute(select(InventoryDepartment.color, InventoryDepartment.short)).all()
    row = InventoryDepartment(
        name=name,
        color=color or least_used([look.color for look in looks]),
        short=short or suggest_short(name, {look.short for look in looks}),
    )
    db.add(row)
    db.flush()
    return row


def change_look(
    db: Session, row: InventoryDepartment, color: PaletteColor | None, short: str | None
) -> dict[str, object]:
    """Farbe und Kürzel übernehmen (ohne Angabe: unverändert); liefert Einzelheiten fürs Audit.

    Vorher `lock_departments` aufrufen.
    """
    details: dict[str, object] = {}
    if color is not None and color != row.color:
        details |= {"farbe_vorher": row.color, "farbe_nachher": color}
        row.color = color
    if short is not None and short != row.short:
        _check_short(db, short, row.id)
        details |= {"kuerzel_vorher": row.short, "kuerzel_nachher": short}
        row.short = short
    return details
