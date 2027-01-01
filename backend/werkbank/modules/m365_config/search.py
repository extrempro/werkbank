"""Suche im Modul M365-Konfiguration: Einstellungen und erkannte Änderungen."""

from sqlalchemy import select

from werkbank.core.roles import Role
from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.m365_config.models import CfgChange, CfgSetting, CfgSettingMeta

MODULE = "M365-Konfiguration"

KIND_LABELS = {"neu": "Neu", "geaendert": "Geändert", "entfernt": "Entfernt"}


def _title(setting: CfgSetting) -> str:
    if setting.object_name:
        return f"{setting.object_name}: {setting.property}"
    return str(setting.property)


def m365_config_search(ctx: SearchContext) -> list[SearchHit]:
    """Nur für Personen mit Lese- oder Prüfrolle; dieselben Rechte wie die Seiten des Moduls."""
    if not ctx.user.has_any_role(Role.CONFIG_READER, Role.CONFIG_REVIEWER):
        return []

    settings = ctx.db.execute(
        select(CfgSetting)
        .outerjoin(CfgSettingMeta, CfgSettingMeta.setting_id == CfgSetting.id)
        .outerjoin(InventoryPosition, InventoryPosition.id == CfgSettingMeta.owner_position_id)
        .where(
            ctx.where(
                CfgSetting.path,
                CfgSetting.object_name,
                CfgSettingMeta.description,
                CfgSettingMeta.reasoning,
                # Verantwortliche Stelle und wer sie besetzt, früher freier Text
                CfgSettingMeta.owner,
                InventoryPosition.number,
                InventoryPosition.name,
                InventoryPosition.person_name,
                InventoryPosition.person_text,
            )
        )
        .order_by(CfgSetting.active.desc(), CfgSetting.path)
        .limit(FETCH_PER_KIND)
    ).scalars()
    hits = [
        SearchHit(
            module=MODULE,
            kind="Einstellung",
            title=_title(setting),
            subtitle=setting.path if setting.active else f"entfernt · {setting.path}",
            link=f"/m365/einstellungen/{setting.id}",
        )
        for setting in settings
    ]

    changes = ctx.db.execute(
        select(CfgChange, CfgSetting)
        .join(CfgSetting, CfgSetting.id == CfgChange.setting_id)
        .where(ctx.where(CfgChange.changed_by, CfgChange.comment))
        .order_by(CfgChange.id.desc())
        .limit(FETCH_PER_KIND)
    ).all()
    for change, setting in changes:
        when = change.detected_at.date().isoformat()
        who = change.changed_by or "unbekannt"
        hits.append(
            SearchHit(
                module=MODULE,
                kind="Änderung",
                title=_title(setting),
                subtitle=f"{KIND_LABELS.get(change.kind, change.kind)} am {when} von {who}",
                link=f"/m365/einstellungen/{setting.id}",
            )
        )
    return hits
