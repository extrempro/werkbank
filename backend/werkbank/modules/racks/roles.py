"""Rolle eines Rack-Geräts: seine Aufgabe im Netz, z. B. „Core-Switch“ oder „Backup-Server“.

Freiwillig und eine reine Angabe, mit Zugriffsrechten hat sie nichts zu tun. Die Liste gehört zu
den Stammdaten des IT-Bestands und wird dort gepflegt (inventory/api.py).
"""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import InventoryRackRole
from werkbank.modules.inventory.personnel_list import KEEP
from werkbank.modules.racks.common import invalid


def role_names(db: Session) -> dict[int, str]:
    """Alle Rollen, nach Name."""
    return {
        key: name
        for key, name in db.execute(
            select(InventoryRackRole.id, InventoryRackRole.name).order_by(
                func.lower(InventoryRackRole.name), InventoryRackRole.id
            )
        ).all()
    }


def role_name(db: Session, role_id: int | None) -> str:
    row = db.get(InventoryRackRole, role_id) if role_id is not None else None
    return row.name if row else ""


def check_role(db: Session, role_id: int | None) -> None:
    # Festhalten, damit die Rolle nicht gleichzeitig gelöscht wird
    if role_id is not None and db.get(InventoryRackRole, role_id, with_for_update=KEEP) is None:
        raise invalid("Diese Rolle gibt es nicht mehr.")
