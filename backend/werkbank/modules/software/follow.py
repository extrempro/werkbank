"""Kontingente, die der Gruppe folgen, und der Verlauf der Nutzerliste.

Bei „folgt der Gruppe“ ist die Liste das, was der letzte Abgleich in den Lizenzgruppen gelesen hat.
Jeder Abgleich vergleicht mit dem Stand davor: Zu- und Abgänge gelten sofort und stehen unter „Zu
klären“, bis sie jemand bestätigt. Lässt sich eine Gruppe nicht lesen oder ist sie plötzlich leer,
bleibt der alte Stand. Wer etwas in Entra geändert hat, weiß die Werkbank nicht.

Der Verlauf hält Zu- und Abgänge und Entscheidungen 12 Monate, auch bei Listen von Hand.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Protocol

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.models import User
from werkbank.core.sessions import CurrentUser
from werkbank.modules.software.models import (
    Software,
    SoftwareDecision,
    SoftwareGroup,
    SoftwareGroupMember,
    SoftwarePersonChange,
    SoftwareQuota,
    SoftwareUser,
)
from werkbank.modules.software.reconcile import COMPARE_OK, pending_changes, quota_groups

LEADER_HAND = "hand"
LEADER_GROUP = "gruppe"
HISTORY_KEEP = timedelta(days=365)


@dataclass(frozen=True)
class Actor:
    """Wer etwas entschieden hat; leer bei Änderungen durch den Abgleich."""

    oid: str = ""
    name: str = ""


def actor_of(db: Session, user: CurrentUser) -> Actor:
    oid = db.scalar(select(User.entra_oid).where(User.id == user.user_id)) or ""
    return Actor(oid=oid.lower(), name=user.display_name[:256])


class HasIdentity(Protocol):
    oid: str
    name: str
    upn: str


def record(
    db: Session,
    quota_id: int,
    person: HasIdentity | None,
    kind: str,
    source: str,
    at: datetime,
    *,
    detail: str = "",
    by: Actor | None = None,
    since: date | None = None,
    note: str = "",
    pending: bool = False,
) -> None:
    """Ein Eintrag im Verlauf; ohne Person betrifft er das ganze Kontingent."""
    actor = by or Actor()
    db.add(
        SoftwarePersonChange(
            quota_id=quota_id,
            oid=person.oid if person else "",
            name=person.name if person else "",
            upn=person.upn if person else "",
            at=at,
            kind=kind,
            source=source,
            detail=detail[:300],
            by_oid=actor.oid,
            by_name=actor.name,
            since=since,
            note=note,
            pending=pending,
        )
    )


def confirm(
    db: Session, quota_id: int, oids: Iterable[str] | None, by: Actor, now: datetime
) -> None:
    """Bestätigt offene Zu- und Abgänge der genannten (oder aller) Personen."""
    # „Seit“ und Notiz eines Abgangs braucht nach der Bestätigung niemand mehr
    query = update(SoftwarePersonChange).where(
        SoftwarePersonChange.quota_id == quota_id, SoftwarePersonChange.pending.is_(True)
    )
    if oids is not None:
        query = query.where(SoftwarePersonChange.oid.in_(set(oids)))
    db.execute(
        query.values(
            pending=False,
            confirmed_at=now,
            confirmed_by_oid=by.oid,
            confirmed_by_name=by.name,
            since=None,
            note="",
        )
    )


@dataclass(frozen=True)
class Difference:
    """Was sich an der Liste ändert, wenn sie die Gruppe übernimmt."""

    come: list[tuple[SoftwareGroupMember, tuple[str, ...]]]
    go: list[SoftwareUser]


def difference(db: Session, quota: SoftwareQuota) -> Difference | None:
    """Unterschied zwischen Liste und Gruppe; None, wenn sich die Gruppe nicht lesen ließ."""
    groups = quota_groups(db, [quota.id])[quota.id]
    if groups.state != COMPARE_OK:
        return None
    listed = {
        entry.oid: entry
        for entry in db.scalars(select(SoftwareUser).where(SoftwareUser.quota_id == quota.id))
    }
    return Difference(
        come=[entry for oid, entry in groups.members.items() if oid not in listed],
        go=[entry for oid, entry in listed.items() if oid not in groups.members],
    )


def take_over(
    db: Session,
    quota: SoftwareQuota,
    change: Difference,
    now: datetime,
    *,
    source: str = LEADER_GROUP,
    by: Actor | None = None,
    pending: bool = True,
) -> None:
    """Setzt die Liste auf den Stand der Gruppe und schreibt jede Änderung in den Verlauf."""
    before = pending_changes(db, [quota.id])
    changed = {member.oid for member, _ in change.come} | {entry.oid for entry in change.go}
    if not pending:
        # Von Hand entschieden: Was davor offen war, ist damit erledigt
        confirm(db, quota.id, changed, by or Actor(), now)
    for member, names in change.come:
        # Zurück, bevor der Abgang bestätigt ist: „Seit“ und Notiz gelten wieder
        left = before.get((quota.id, member.oid))
        back = left if left is not None and left.kind == "abgang" else None
        db.add(
            SoftwareUser(
                quota_id=quota.id,
                oid=member.oid,
                name=member.name,
                upn=member.upn,
                since=back.since if back else now.date(),
                note=back.note if back else "",
                entra_state="aktiv" if member.enabled else "deaktiviert",
            )
        )
        record(
            db,
            quota.id,
            member,
            "zugang",
            source,
            now,
            detail=", ".join(names),
            by=by,
            pending=pending,
        )
    for entry in change.go:
        record(
            db,
            quota.id,
            entry,
            "abgang",
            source,
            now,
            by=by,
            since=entry.since if pending else None,
            note=entry.note if pending else "",
            pending=pending,
        )
        db.delete(entry)
    db.execute(
        delete(SoftwareDecision).where(
            SoftwareDecision.quota_id == quota.id, SoftwareDecision.oid.in_(changed)
        )
    )
    db.flush()


def follow_groups(db: Session, now: datetime, software_ids: list[int] | None = None) -> None:
    """Nach dem Lesen der Gruppen: Listen nachziehen, die der Gruppe folgen."""
    db.flush()
    query = (
        select(SoftwareQuota)
        .join(Software, Software.id == SoftwareQuota.software_id)
        .where(
            SoftwareQuota.leader == LEADER_GROUP,
            # Geleerte Listen (12 Monate außer Betrieb) füllen sich nicht wieder
            Software.users_cleared_at.is_(None),
        )
        .order_by(SoftwareQuota.id)
        .with_for_update(of=SoftwareQuota)
        .execution_options(populate_existing=True)
    )
    if software_ids is not None:
        query = query.where(SoftwareQuota.software_id.in_(software_ids))
    for quota in db.scalars(query).all():
        change = difference(db, quota)
        if change is None:
            continue
        listed = (
            db.scalar(
                select(func.count())
                .select_from(SoftwareUser)
                .where(SoftwareUser.quota_id == quota.id)
            )
            or 0
        )
        if listed and len(change.go) == listed and not change.come:
            # Die Gruppe hat auf einmal niemanden mehr: erst nachfragen, nichts entfernen
            quota.empty_since = quota.empty_since or now
            continue
        quota.empty_since = None
        if not change.come and not change.go:
            continue
        take_over(db, quota, change, now)
        write_audit(
            db,
            module="software",
            action="software.gruppe_uebernommen",
            user_id=None,
            object_type="software",
            object_id=str(quota.software_id),
            ip=None,
            details={
                "kontingent": quota.id,
                "dazu": len(change.come),
                "weg": len(change.go),
            },
        )


def record_used(
    db: Session, quota: SoftwareQuota, used: int | None, now: datetime, by: Actor
) -> None:
    """Hält eine neue Zahl „In Benutzung“ im Verlauf fest und setzt sie."""
    if used != quota.used:
        before, after = (str(v) if v is not None else "leer" for v in (quota.used, used))
        record(db, quota.id, None, "zahl", LEADER_HAND, now, detail=f"{before} → {after}", by=by)
    quota.used = used


def forget_used(db: Session, quota: SoftwareQuota, now: datetime, by: Actor) -> None:
    """Das Kontingent zählt Personen: Zahl, Notiz und Stand entfallen."""
    record_used(db, quota, None, now, by)
    quota.used_note = ""
    quota.used_at = None


def lock_groups(db: Session, software_id: int) -> None:
    """Sperrt die Gruppen einer Software. Überall gilt: erst Gruppen, dann Kontingente."""
    db.scalars(
        select(SoftwareGroup)
        .where(SoftwareGroup.software_id == software_id)
        .order_by(SoftwareGroup.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).all()


def drop_old_history(db: Session, now: datetime) -> None:
    """Verlauf nach 12 Monaten löschen; was noch zu klären ist, bleibt bis zur Bestätigung."""
    db.execute(
        delete(SoftwarePersonChange).where(
            SoftwarePersonChange.at < now - HISTORY_KEEP, SoftwarePersonChange.pending.is_(False)
        )
    )
