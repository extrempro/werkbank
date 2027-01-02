"""Gemeinsam genutzte Geräte: passive, für die niemand zuständig ist, z. B. Blenden.

Sie haben weder Bereich noch Abteilung. Ändern darf sie, wer irgendeinen Bereich pflegt
(`may_care` in common.py). Zwei Grenzen schützen, was anderen gehört:

- Steckt noch etwas daran, bleibt alles, was Kabel löst, denen mit „Verwalten“: ausbauen, löschen,
  in einen anderen Raum bringen, Art oder Anschlüsse ändern.
- Ein gemeinsames Gerät zählt an einem Kabel nicht als eigenes Ende (`any_own` in cables.py).
  Zwischen zwei gemeinsamen zählt beim Lösen der ganze Weg (`may_cut`).

Zurück in einen Bereich holt ein Gerät nur, wer verwaltet: Sonst nähme es sich jemand allein.
"""

from collections.abc import Collection

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, aliased

from werkbank.modules.network.areas import NetAccess
from werkbank.modules.network.device_links import has_addresses
from werkbank.modules.racks.activity import CHOICE, PASSIVE
from werkbank.modules.racks.common import check_area, conflict, invalid
from werkbank.modules.racks.models import RackCassette, RackDevice, RackPort, RackPortGroup
from werkbank.modules.racks.plan_models import PlanPlace

SHARED_TEXT = "gemeinsam genutzt"
ONLY_PASSIVE = (
    "Gemeinsam nutzen lassen sich nur passive Geräte wie Blenden, Kabelführungen, Fachböden und "
    "Patchfelder."
)
NOT_OWNED = "Ein gemeinsam genutztes Gerät hat weder Bereich noch zuständige Abteilung."
ONLY_ADMIN = (
    "Ein gemeinsam genutztes Gerät ordnet nur einem Bereich zu, wer „Racks & Kabel“ verwaltet."
)
HAS_ADDRESSES = (
    "An dem Gerät hängen noch IP-Adressen. Löse sie zuerst, dann lässt es sich gemeinsam nutzen."
)
# Gründe in der Vorschau vieler Geräte
SHORT_ONLY_PASSIVE = "geht nur bei passiven Geräten, nicht bei Steckdosenleisten"
SHORT_ONLY_ADMIN = "ist gemeinsam genutzt, das ändert nur, wer verwaltet"
SHORT_NO_DEPARTMENT = "ist gemeinsam genutzt und hat keine Abteilung"
SHORT_HAS_ADDRESSES = "hat noch IP-Adressen"
SHORT_LOCKED = "ist gemeinsam genutzt und es steckt noch etwas, das darf nur, wer verwaltet"


def can_share(kind: str, passive: bool) -> bool:
    """Steckdosenleisten nie: Fällt der Strom aus, muss jemand zuständig sein"""
    return kind in PASSIVE or (kind == CHOICE and passive)


def in_use(db: Session, ids: Collection[int]) -> set[int]:
    """Geräte, an denen etwas hängt: Kabel, feste Leitung, Leitung in einen Raum, Access Point
    oder eine gesteckte Kassette"""
    if not ids:
        return set()
    line = aliased(RackPort)
    ports = (
        select(RackPortGroup.device_id)
        .join(RackPort, RackPort.group_id == RackPortGroup.id)
        .where(
            RackPortGroup.device_id.in_(ids),
            or_(
                RackPort.cable_id.is_not(None),
                RackPort.run_id.is_not(None),
                RackPort.panel_port_id.is_not(None),
                select(line.id).where(line.panel_port_id == RackPort.id).exists(),
                select(PlanPlace.id).where(PlanPlace.port_id == RackPort.id).exists(),
            ),
        )
    )
    cassettes = select(RackCassette.device_id).where(
        RackCassette.device_id.in_(ids), RackCassette.cable_id.is_not(None)
    )
    return {*db.scalars(ports), *db.scalars(cassettes)}


def locked_ids(db: Session, access: NetAccess, rows: Collection[RackDevice]) -> set[int]:
    """Gemeinsame Geräte, an denen noch etwas steckt, was diese Person nicht lösen darf"""
    return in_use(db, [row.id for row in rows if row.shared and not access.may_edit(None)])


def locked_text(name: str) -> str:
    return (
        f"An {name} steckt noch etwas, und das Gerät ist gemeinsam genutzt. Das ändert dann nur, "
        "wer „Racks & Kabel“ verwaltet."
    )


def check_unplugged(db: Session, access: NetAccess, row: RackDevice) -> None:
    """Vor allem, was Verbindungen löst. `lock_racks` hält der Aufrufer."""
    if locked_ids(db, access, [row]):
        raise HTTPException(status_code=403, detail=locked_text(row.name))


def check_owner(
    db: Session,
    access: NetAccess,
    row: RackDevice | None,
    *,
    shared: bool,
    area_id: int | None,
    kind: str,
    passive: bool,
) -> None:
    """Darf das Gerät danach so gehören? `row` None: ein neues"""
    if shared:
        if not can_share(kind, passive):
            raise invalid(ONLY_PASSIVE)
        if row is not None and not row.shared and has_addresses(db, row):
            raise conflict(HAS_ADDRESSES)
        return
    if row is not None and row.shared and not access.may_edit(None):
        raise HTTPException(status_code=403, detail=ONLY_ADMIN)
    if row is None or area_id is None or area_id != row.area_id:
        check_area(db, access, area_id)


def share(row: RackDevice) -> None:
    """Ab jetzt gemeinsam genutzt; eine ältere Stelle geht mit heraus"""
    row.shared = True
    row.area_id = row.department_id = row.position_id = None
