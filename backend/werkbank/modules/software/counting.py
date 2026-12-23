"""Wie viele Lizenzen eines Kontingents vergeben sind: Personen der Liste oder eine Zahl.

Nur bei „Pro Person“ gehört eine Personenliste dazu. Bei allen anderen Modellen (Geräte,
gleichzeitige Nutzung, Server …) steht die Zahl „In Benutzung“ am Kontingent. Hat ein solches
Kontingent aus früherer Zeit schon Personen, eine Lizenzgruppe oder offene Änderungen, bleibt es
bei der Liste, damit nichts verschwindet.
"""

from collections.abc import Iterable

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.modules.software.common import conflict
from werkbank.modules.software.models import (
    SoftwareGroup,
    SoftwarePersonChange,
    SoftwareQuota,
    SoftwareUser,
)

MODEL_PERSON = "person"


def list_counts(db: Session, quota_ids: Iterable[int]) -> dict[int, int]:
    """Personen in der Nutzerliste je Kontingent."""
    rows = db.execute(
        select(SoftwareUser.quota_id, func.count())
        .where(SoftwareUser.quota_id.in_(set(quota_ids)))
        .group_by(SoftwareUser.quota_id)
    ).all()
    return {quota_id: count for quota_id, count in rows}


def by_number(db: Session, quotas: Iterable[SoftwareQuota]) -> set[int]:
    """Kontingente, die als Zahl geführt werden."""
    ids = {quota.id for quota in quotas if quota.model != MODEL_PERSON}
    if not ids:
        return set()
    listed = set(list_counts(db, ids))
    grouped = set(
        db.scalars(
            select(SoftwareGroup.quota_id).where(
                SoftwareGroup.quota_id.in_(ids), SoftwareGroup.purpose == "lizenz"
            )
        ).all()
    )
    # Zu- und Abgänge, die noch niemand bestätigt hat, sind nur in der Liste zu sehen
    pending = set(
        db.scalars(
            select(SoftwarePersonChange.quota_id).where(
                SoftwarePersonChange.quota_id.in_(ids), SoftwarePersonChange.pending.is_(True)
            )
        ).all()
    )
    return ids - listed - grouped - pending


def assigned_counts(db: Session, quotas: Iterable[SoftwareQuota]) -> dict[int, int]:
    """Vergebene Lizenzen je Kontingent, aus der Liste oder aus der Zahl."""
    rows = list(quotas)
    counts = list_counts(db, (quota.id for quota in rows))
    numbers = by_number(db, rows)
    return {
        quota.id: (quota.used or 0) if quota.id in numbers else counts.get(quota.id, 0)
        for quota in rows
    }


def check_counts_persons(db: Session, quota: SoftwareQuota) -> None:
    """Personen und Lizenzgruppen nur dort, wo die Lizenz an Personen hängt."""
    if by_number(db, [quota]):
        raise conflict(
            f"„{quota.name}“ zählt nicht je Person. Stell in der Übersicht das Lizenzmodell auf "
            "„Pro Person“ um, wenn du Personen eintragen willst."
        )
