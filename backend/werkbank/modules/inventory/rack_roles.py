"""Namen und Farben der Rollen für Rack-Geräte, gleich für Stammdaten und „Rack-Modelle“.

Die Liste gilt für alle Bereiche, und Auswahl wie Import gehen nach dem Namen. Darum fallen
unsichtbare Zeichen weg, und Namen, die gleich aussehen, gelten als derselbe. Ähnliche Buchstaben
anderer Schriften bleiben erlaubt.
"""

import unicodedata

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.palette import PaletteColor, least_used
from werkbank.modules.inventory.models import InventoryRackRole

NAME_MAX = 80
# Weit mehr, als man auswählen mag; schützt die gemeinsame Liste vor Massenanlage
ROLES_MAX = 200
# Ohne Breite, für Python aber druckbar: Füllzeichen, Verbinder und Variantenwähler
_INVISIBLE = dict.fromkeys(
    [
        0x034F,
        0x115F,
        0x1160,
        0x17B4,
        0x17B5,
        0x3164,
        0xFFA0,
        *range(0x180B, 0x1810),
        *range(0xFE00, 0xFE10),
        *range(0xE0100, 0xE01F0),
    ]
)


def clean_role_name(value: str) -> str:
    text = unicodedata.normalize("NFC", value).translate(_INVISIBLE)
    text = " ".join("".join(char if char.isprintable() else " " for char in text).split())
    if not any(char.isalnum() for char in text):
        raise ValueError("Bitte einen Namen für die Rolle eintragen.")
    if len(text) > NAME_MAX:
        raise ValueError(f"Höchstens {NAME_MAX} Zeichen")
    return text


def _key(name: str) -> str:
    return unicodedata.normalize("NFKC", unicodedata.normalize("NFKC", name).casefold())


def rack_role_free(db: Session, name: str, own_id: int | None) -> None:
    """Name frei und Platz für eine neue (`own_id` None)? Sonst 409.

    Mindestens so streng wie das Einlesen (exchange/tables.py), dort muss der Name eindeutig sein.
    Die Sperre reiht gleichzeitige Anfragen auf, sonst käme derselbe Name zweimal durch.
    """
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext("inventar:rackrollen"))))
    rows = db.execute(select(InventoryRackRole.id, InventoryRackRole.name)).all()
    if any(role_id != own_id and _key(other) == _key(name) for role_id, other in rows):
        raise HTTPException(status_code=409, detail="Diesen Namen gibt es schon.")
    if own_id is None and len(rows) >= ROLES_MAX:
        raise HTTPException(status_code=409, detail=f"Es gibt schon {ROLES_MAX} Rollen.")


def free_role_color(db: Session) -> PaletteColor:
    """Farbe für eine neue Rolle: die, die am seltensten vorkommt."""
    return least_used(db.scalars(select(InventoryRackRole.color)))


def change_role(row: InventoryRackRole, name: str, color: PaletteColor | None) -> dict[str, object]:
    """Name und Farbe übernehmen (ohne Farbe: unverändert).

    Liefert die Einzelheiten fürs Audit-Log, leer ohne Änderung.
    """
    if name == row.name and color in (None, row.color):
        return {}
    details: dict[str, object] = {"vorher": row.name, "nachher": name}
    if color is not None and color != row.color:
        details |= {"farbe_vorher": row.color, "farbe_nachher": color}
        row.color = color
    row.name = name
    return details
