"""Benachrichtigungen des Bereichs Software (entschieden: Kündigung, Zertifikate, Abweichungen).

Empfänger sind Personen mit „Software verwalten“. Software außer Betrieb meldet nichts mehr.
Titel nennen die Software, aber keine Personen.
"""

from collections.abc import Iterable
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.app_settings import warn_days
from werkbank.core.notifications import Event
from werkbank.modules.budget.contracts import is_running, notice_deadline
from werkbank.modules.budget.models import BudgetContract
from werkbank.modules.software.lifecycle_api import credentials_for
from werkbank.modules.software.models import STATUS_RETIRED, Software
from werkbank.modules.software.reconcile import mismatches
from werkbank.modules.tenant.credentials import (
    KIND_CERTIFICATE,
    LEVEL_EXPIRED,
    LEVEL_URGENT,
    LEVEL_WARN,
    days_left,
    level_for,
)

NOTICE_STEPS = (7, 30, 90)
CREDENTIAL_TEXTS = {
    LEVEL_WARN: "läuft bald ab",
    LEVEL_URGENT: "läuft in Kürze ab",
    LEVEL_EXPIRED: "ist abgelaufen",
}


def _link(row: Software, tab: str = "") -> str:
    return f"/bestand/software/{row.id}{f'/{tab}' if tab else ''}"


def software_notifications(db: Session, settings: Settings, now: datetime) -> Iterable[Event]:
    active = list(db.scalars(select(Software).where(Software.status != STATUS_RETIRED)))
    if not active:
        return
    today = now.date()

    # Kündigungsfrist des verknüpften Vertrags: 90, 30 und 7 Tage vorher
    for row in active:
        if row.budget_link != "vertrag" or row.contract_id is None:
            continue
        contract = db.get(BudgetContract, row.contract_id)
        if contract is None or not is_running(contract, today):
            continue
        deadline = notice_deadline(contract, today)
        if deadline is None:
            continue
        left = (deadline - today).days
        reached = [days for days in NOTICE_STEPS if 0 <= left <= days]
        if reached:
            yield Event(
                kind="software.kuendigung",
                key=f"{row.id}:{contract.id}:{deadline.isoformat()}:{reached[0]}",
                title=f"{row.name}: Kündigen bis {deadline:%d.%m.%Y} ({contract.title})",
                link=_link(row),
            )

    # Zertifikate und Secrets der Unternehmens-App (Vorlauf wie in der Tenant-Überwachung)
    levels = warn_days(db)
    for row in active:
        for cred in credentials_for(db, row.entra_app_id):
            level = level_for(days_left(cred.expires_at, now), levels)
            if level not in CREDENTIAL_TEXTS:
                continue
            what = "Zertifikat" if cred.kind == KIND_CERTIFICATE else "Secret"
            yield Event(
                kind="software.zertifikat",
                key=f"{row.id}:{cred.id}:{level}",
                title=f"{row.name}: {what} {CREDENTIAL_TEXTS[level]}",
                link=_link(row, "nutzer"),
            )

    # Neue Abweichungen zwischen Nutzerliste und Entra (nicht „bewusst so gelassen“)
    names = {row.id: row.name for row in active}
    for found in mismatches(db, list(names)):
        if found.decided:
            continue
        yield Event(
            kind="software.abweichung",
            key=f"{found.software_id}:{found.key}",
            title=f"{names[found.software_id]}: neue Abweichung mit Entra ({found.quota_name})",
            link=_link_id(found.software_id),
        )


def _link_id(software_id: int) -> str:
    return f"/bestand/software/{software_id}/nutzer"
