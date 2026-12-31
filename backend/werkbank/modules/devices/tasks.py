"""Aufgabe der Gerätezuordnung für die Startseite."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskEntry, TaskItem, counted, first_entries
from werkbank.modules.devices.models import AssociationStatus, DeviceAssociation

APPROVAL_LINK = "/m365/geraete/zuordnung?ansicht=freigabe"


def devices_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    if not user.has_any_role(Role.DEVICES_ASSOCIATION):
        return []
    waiting = db.scalars(
        select(DeviceAssociation)
        .where(DeviceAssociation.status == AssociationStatus.PENDING)
        .order_by(DeviceAssociation.scanned_at, DeviceAssociation.id)
    ).all()
    if not waiting:
        return []
    return [
        TaskItem(
            module="Microsoft 365",
            area="Gerätezuordnung",
            title=counted(len(waiting), "Gerät freigeben", "Geräte freigeben"),
            subtitle="Mit dem Admin-Konto freigeben oder verwerfen",
            link=APPROVAL_LINK,
            count=len(waiting),
            group="dich",
            entries=first_entries(
                TaskEntry(
                    title=f"{row.manufacturer} {row.model} freigeben",
                    link=APPROVAL_LINK,
                    note=f"Seriennummer {row.serial_number}",
                )
                for row in waiting
            ),
        )
    ]
