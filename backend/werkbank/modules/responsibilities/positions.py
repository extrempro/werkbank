"""Eine Stelle als Zuständige an einem einzelnen Eintrag (Konto ohne Stelle, M365-Einstellung).

Gespeichert ist nur die Stelle; die Person kommt beim Lesen aus dem Stellenplan. Anders als bei
den Zuständigkeiten für Software, Laufwerke und Teams gibt es hier keine Rollen.
"""

from collections import Counter
from collections.abc import Collection, Iterable, Sequence

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.orm import Session

from werkbank.core.sessions import CurrentUser
from werkbank.core.validation import plain_line
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.licensing.models import LicAccount, LicAccountEvent
from werkbank.modules.m365_config.models import CfgSetting, CfgSettingMeta, CfgSettingMetaHistory
from werkbank.modules.responsibilities.service import POSITIONS_PATH, can_open_positions

CHOICES_MAX = 20


class PositionRefOut(BaseModel):
    """Zuständige Stelle mit der Person, die sie gerade besetzt."""

    id: int
    label: str
    # Leer: unbesetzt
    person: str
    oid: str | None
    # Seite der Stelle, nur wer sie öffnen darf
    link: str | None


class PositionChoiceOut(BaseModel):
    id: int
    number: str
    name: str
    # Wer die Stelle besetzt (leer: unbesetzt); Objekt-ID für den Avatar
    person: str
    oid: str | None


def like_text(q: str) -> str:
    """Suchtext für LIKE: eine Zeile ohne Steuerzeichen, mindestens zwei Zeichen (sonst 422)."""
    try:
        cleaned = plain_line(q, required=True)
    except ValueError as exc:
        raise HTTPException(
            status_code=422, detail="Bitte gib einen Suchtext ohne Sonderzeichen ein."
        ) from exc
    if len(cleaned) < 2:
        raise HTTPException(status_code=422, detail="Bitte gib mindestens zwei Zeichen ein.")
    escaped = cleaned.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def label_of(row: InventoryPosition) -> str:
    return f"{row.number} {row.name}"


def _ref(row: InventoryPosition, links: bool) -> PositionRefOut:
    return PositionRefOut(
        id=row.id,
        label=label_of(row),
        person=row.person_name or row.person_text,
        oid=row.person_oid.lower() if row.person_oid else None,
        link=f"{POSITIONS_PATH}/{row.id}" if links else None,
    )


def position_refs(
    db: Session, ids: Iterable[int | None], user: CurrentUser | None
) -> dict[int, PositionRefOut]:
    wanted = {position_id for position_id in ids if position_id is not None}
    if not wanted:
        return {}
    links = user is not None and can_open_positions(user)
    rows = db.scalars(select(InventoryPosition).where(InventoryPosition.id.in_(wanted)))
    return {row.id: _ref(row, links) for row in rows}


def chosen_position(db: Session, position_id: int) -> InventoryPosition:
    """Stelle zum Eintragen; festgehalten, damit sie nicht gleichzeitig gelöscht wird."""
    row = db.get(InventoryPosition, position_id, with_for_update={"read": True, "key_share": True})
    if row is None:
        raise HTTPException(status_code=422, detail="Diese Stelle gibt es nicht.")
    return row


def matches(needle: str) -> ColumnElement[bool]:
    """Nummer (auch frühere), Bezeichnung oder Person; `needle` für LIKE, klein geschrieben."""
    return or_(
        *(
            func.lower(column).like(needle, escape="\\")
            for column in (
                InventoryPosition.number,
                InventoryPosition.former_numbers,
                InventoryPosition.name,
                InventoryPosition.person_name,
                InventoryPosition.person_text,
            )
        )
    )


def find_positions(db: Session, needle: str) -> list[PositionChoiceOut]:
    rows = db.scalars(
        select(InventoryPosition)
        .where(matches(needle))
        .order_by(InventoryPosition.number, InventoryPosition.id)
        .limit(CHOICES_MAX)
    ).all()
    return [
        PositionChoiceOut(
            id=row.id,
            number=row.number,
            name=row.name,
            person=row.person_name or row.person_text,
            oid=row.person_oid.lower() if row.person_oid else None,
        )
        for row in rows
    ]


def _listed(db: Session, rows: Sequence[LicAccount]) -> tuple[list[LicAccount], list[LicAccount]]:
    """Teilt in Konten, die unter „Konten ohne Stelle“ stehen, und die übrigen.

    Bekommt ein Konto selbst eine Stelle oder ein Kontingent, verschwindet es aus der Liste. Seine
    Einordnung bleibt für den Fall, dass es zurückkommt, zählt bis dahin aber nicht als offen.
    """
    if not rows:
        return [], []
    # Spät importiert: hängt selbst an den Stellen
    from werkbank.modules.licensing.accounts import away_oids

    away = away_oids(db)
    return [row for row in rows if row.oid not in away], [row for row in rows if row.oid in away]


def _accounts_of(db: Session, ids: Collection[int]) -> Sequence[LicAccount]:
    return db.scalars(
        select(LicAccount)
        .where(LicAccount.responsible_position_id.in_(ids))
        .order_by(func.lower(LicAccount.name), LicAccount.id)
    ).all()


def entries_of(db: Session, position_id: int) -> tuple[list[LicAccount], list[CfgSetting]]:
    """Konten und M365-Einstellungen, für die die Stelle zuständig ist."""
    settings = db.scalars(
        select(CfgSetting)
        .join(CfgSettingMeta, CfgSettingMeta.setting_id == CfgSetting.id)
        .where(CfgSettingMeta.owner_position_id == position_id)
        .order_by(CfgSetting.path)
    )
    return _listed(db, _accounts_of(db, [position_id]))[0], list(settings)


def accounts_by_department(db: Session) -> list[tuple[int, str, LicAccount]]:
    """Konten ohne Stelle je Abteilung ihrer zuständigen Stelle, mit deren Bezeichnung."""
    placed = {
        position_id: (department, name)
        for position_id, department, name in db.execute(
            select(
                InventoryPosition.id, InventoryPosition.department_id, InventoryPosition.name
            ).join(LicAccount, LicAccount.responsible_position_id == InventoryPosition.id)
        )
        if department is not None
    }
    return [
        (*placed[row.responsible_position_id], row)
        for row in _listed(db, _accounts_of(db, placed))[0]
        if row.responsible_position_id is not None
    ]


def settings_by_department(db: Session) -> list[tuple[int, str, CfgSetting]]:
    """M365-Einstellungen je Abteilung ihrer verantwortlichen Stelle, mit deren Bezeichnung."""
    return [
        (department, name, setting)
        for department, name, setting in db.execute(
            select(InventoryPosition.department_id, InventoryPosition.name, CfgSetting)
            .join(CfgSettingMeta, CfgSettingMeta.owner_position_id == InventoryPosition.id)
            .join(CfgSetting, CfgSetting.id == CfgSettingMeta.setting_id)
            .order_by(CfgSetting.path)
        )
        if department is not None
    ]


def entry_usage(db: Session, ids: set[int]) -> dict[int, tuple[int, int]]:
    """Zahl der Konten und der Einstellungen je Stelle (für die Lösch-Sperre)."""
    accounts = Counter(row.responsible_position_id for row in _listed(db, _accounts_of(db, ids))[0])
    settings = {
        position_id: int(count)
        for position_id, count in db.execute(
            select(CfgSettingMeta.owner_position_id, func.count())
            .where(CfgSettingMeta.owner_position_id.in_(ids))
            .group_by(CfgSettingMeta.owner_position_id)
        ).all()
    }
    return {
        position_id: (accounts[position_id], settings.get(position_id, 0))
        for position_id in ids
        if position_id in accounts or position_id in settings
    }


def release_accounts(db: Session, ids: Collection[int], user_name: str) -> None:
    """Vor dem Löschen von Stellen: Konten, die nicht mehr in der Liste stehen, loslassen."""
    for row in sorted(_listed(db, _accounts_of(db, ids))[1], key=lambda row: row.id):
        row.responsible_position_id = None
        db.add(
            LicAccountEvent(
                account_id=row.id,
                user_name=user_name[:200],
                text="Zuständige Stelle entfernt, sie wurde gelöscht",
            )
        )


def move_entries(
    db: Session, user: CurrentUser, old: InventoryPosition, new: InventoryPosition
) -> None:
    """Beim Zusammenführen zweier Stellen wandern Konten und Einstellungen mit, je mit Verlauf.

    Erst sperren, in der Reihenfolge der Mehrfachaktionen (nach ID), dann ändern.
    """
    accounts = db.scalars(
        select(LicAccount)
        .where(LicAccount.responsible_position_id == old.id)
        .order_by(LicAccount.id)
        .with_for_update(of=LicAccount)
        .execution_options(populate_existing=True)
    ).all()
    before, after = label_of(old), label_of(new)
    for row in accounts:
        row.responsible_position_id = new.id
        db.add(
            LicAccountEvent(
                account_id=row.id,
                user_id=user.user_id,
                user_name=user.display_name[:200],
                text=f"Zuständig {after[:130]} (zusammengeführt mit {before[:130]})",
            )
        )
    held = (
        select(CfgSettingMeta.setting_id)
        .where(CfgSettingMeta.owner_position_id == old.id)
        .scalar_subquery()
    )
    db.scalars(
        select(CfgSetting.id)
        .where(CfgSetting.id.in_(held))
        .order_by(CfgSetting.id)
        .with_for_update()
    ).all()
    for meta in db.scalars(
        select(CfgSettingMeta)
        .where(CfgSettingMeta.owner_position_id == old.id)
        .execution_options(populate_existing=True)
    ).all():
        meta.owner_position_id = new.id
        db.add(
            CfgSettingMetaHistory(
                setting_id=meta.setting_id,
                field="verantwortlich",
                old_value=before,
                new_value=after,
                user_id=user.user_id,
            )
        )
    db.flush()
