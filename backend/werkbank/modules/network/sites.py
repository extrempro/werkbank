"""Standorte im Netz: Name, Kurzname und Farbe für die Listen, Prüfung beim Zuordnen."""

from collections import Counter

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import InventoryCity, InventorySite
from werkbank.modules.inventory.personnel_list import KEEP
from werkbank.modules.network.responsible import Ref


class SiteRef(Ref):
    """Ein Standort zur Auswahl. `name` ist „Standort, Stadt“."""

    # Ohne Stadt, solange es den Namen nur einmal gibt
    short: str
    color: str


def site_refs(db: Session) -> list[SiteRef]:
    rows = db.execute(
        select(InventorySite.id, InventorySite.name, InventorySite.color, InventoryCity.name)
        .join(InventoryCity, InventoryCity.id == InventorySite.city_id)
        .order_by(func.lower(InventorySite.name), InventorySite.id)
    ).all()
    seen = Counter(name.casefold() for _, name, _, _ in rows)
    return [
        SiteRef(
            id=site_id,
            name=f"{name}, {city}",
            short=name if seen[name.casefold()] == 1 else f"{name}, {city}",
            color=color,
        )
        for site_id, name, color, city in rows
    ]


def site_ref(db: Session, site_id: int | None) -> SiteRef | None:
    return next((site for site in site_refs(db) if site.id == site_id), None)


def site_names(db: Session) -> dict[int, str]:
    return {site.id: site.name for site in site_refs(db)}


def check_site(db: Session, site_id: int | None) -> None:
    """Hält den Standort fest, damit er nicht gleichzeitig gelöscht wird."""
    if site_id is not None and db.get(InventorySite, site_id, with_for_update=KEEP) is None:
        raise HTTPException(status_code=422, detail="Diesen Standort gibt es nicht.")
