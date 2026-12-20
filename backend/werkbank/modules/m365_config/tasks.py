"""Aufgaben des Moduls M365-Konfiguration für die Startseite."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskItem, counted
from werkbank.modules.m365_config.api import CURRENT_VERSION, DEVIATION
from werkbank.modules.m365_config.models import (
    CfgChange,
    CfgSetting,
    CfgSettingMeta,
    CfgSettingVersion,
    ChangeStatus,
)

MODULE_LABEL = "Microsoft 365"
AREA = "Konfiguration"


def m365_config_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Offene Änderungen und Abweichungen für Reviewer."""
    tasks: list[TaskItem] = []

    if user.has_any_role(Role.CONFIG_REVIEWER):
        open_changes = (
            db.scalar(
                select(func.count())
                .select_from(CfgChange)
                .where(CfgChange.status == ChangeStatus.OPEN)
            )
            or 0
        )
        if open_changes:
            tasks.append(
                TaskItem(
                    module=MODULE_LABEL,
                    area=AREA,
                    title=counted(open_changes, "Änderung bewerten", "Änderungen bewerten"),
                    subtitle="Erkannte Änderungen als gewollt oder ungewollt einordnen",
                    link="/m365/aenderungen",
                    count=open_changes,
                )
            )
        deviations = (
            db.scalar(
                select(func.count())
                .select_from(CfgSetting)
                .join(CfgSettingVersion, CURRENT_VERSION)
                .join(CfgSettingMeta, CfgSettingMeta.setting_id == CfgSetting.id)
                .where(DEVIATION)
            )
            or 0
        )
        if deviations:
            tasks.append(
                TaskItem(
                    module=MODULE_LABEL,
                    area=AREA,
                    title=counted(
                        deviations,
                        "Abweichung vom Soll-Wert prüfen",
                        "Abweichungen vom Soll-Wert prüfen",
                    ),
                    subtitle="Der gelesene Wert entspricht nicht dem festgelegten Soll-Wert",
                    link="/m365/einstellungen?ansicht=abweichung",
                    count=deviations,
                )
            )

    # Ein fehlgeschlagener Abruf ist keine Aufgabe: Glocke (config.abruf_fehlgeschlagen) und
    # Hinweis unter Snapshots (docs/design.md, Abschnitt „Aufgaben“)
    return tasks
