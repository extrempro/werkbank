"""Abgleich der Nutzerlisten mit den Lizenzgruppen in Entra.

Je Kontingent werden die Personen der Nutzerliste mit den direkten Mitgliedern seiner
Lizenzgruppen (Stand des letzten Abrufs) verglichen. Abweichungen:

- ``nur_liste``: steht in der Liste, ist aber in keiner Lizenzgruppe des Kontingents
- ``nur_gruppe``: ist in einer Lizenzgruppe, steht aber nicht in der Liste
- ``deaktiviert``: steht in der Liste, das Konto ist in Entra deaktiviert
- ``gast``: steht in der Liste von Hand, das Konto ist in Entra kein Mitglied, sondern Gast

„Bewusst so lassen“ (SoftwareDecision) nimmt eine Abweichung aus den offenen. Ohne Lizenzgruppe
gibt es keine Abweichungen der ersten beiden Arten, ebenso wenn sich eine Lizenzgruppe des
Kontingents nicht lesen ließ: Sonst sähe es so aus, als fehlten Personen in der Gruppe. Folgt ein
Kontingent der Gruppe (follow.py), gibt es statt der ersten beiden Arten Zu- und Abgänge, die zu
bestätigen sind.
"""

from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.software.models import (
    SoftwareDecision,
    SoftwareGroup,
    SoftwareGroupMember,
    SoftwarePersonChange,
    SoftwareQuota,
    SoftwareUser,
)

KINDS: dict[str, str] = {
    "nur_liste": "fehlt in der Gruppe",
    "nur_gruppe": "nur in der Gruppe",
    "deaktiviert": "Konto deaktiviert",
    "gast": "Konto ist Gast",
}

# Stand des Abgleichs je Kontingent
COMPARE_OK = "abgeglichen"
COMPARE_NONE = "keine_gruppe"
COMPARE_FAILED = "fehler"


@dataclass(frozen=True)
class QuotaGroups:
    """Lizenzgruppen eines Kontingents mit den Mitgliedern des letzten Abrufs."""

    groups: tuple[SoftwareGroup, ...]
    # Objekt-ID → (Mitglied, Namen der Gruppen); leer, solange nicht verglichen werden kann
    members: dict[str, tuple[SoftwareGroupMember, tuple[str, ...]]]

    @property
    def state(self) -> str:
        if not self.groups:
            return COMPARE_NONE
        if any(g.synced_at is None or g.sync_error for g in self.groups):
            return COMPARE_FAILED
        return COMPARE_OK


def quota_groups(db: Session, quota_ids: list[int]) -> dict[int, QuotaGroups]:
    """Lizenzgruppen und Mitglieder je Kontingent."""
    by_quota: dict[int, list[SoftwareGroup]] = {quota_id: [] for quota_id in quota_ids}
    for group in db.scalars(
        select(SoftwareGroup)
        .where(SoftwareGroup.quota_id.in_(quota_ids), SoftwareGroup.purpose == "lizenz")
        .order_by(SoftwareGroup.name, SoftwareGroup.id)
    ).all():
        if group.quota_id is not None:
            by_quota[group.quota_id].append(group)
    result = {key: QuotaGroups(groups=tuple(rows), members={}) for key, rows in by_quota.items()}
    comparable = {
        group.id: (key, group.name)
        for key, entry in result.items()
        if entry.state == COMPARE_OK
        for group in entry.groups
    }
    for member in db.scalars(
        select(SoftwareGroupMember).where(SoftwareGroupMember.group_id.in_(list(comparable)))
    ).all():
        key, name = comparable[member.group_id]
        members = result[key].members
        known = members.get(member.oid)
        members[member.oid] = (member, tuple(sorted({*(known[1] if known else ()), name})))
    return result


@dataclass(frozen=True)
class Mismatch:
    software_id: int
    quota_id: int
    quota_name: str
    oid: str
    name: str
    upn: str
    kind: str
    groups: tuple[str, ...]
    # Bewusst so gelassen: Grund, wer, wann
    reason: str = ""
    decided_by_oid: str = ""
    decided_by_name: str = ""
    decided_at: datetime | None = None

    @property
    def key(self) -> str:
        return f"{self.quota_id}:{self.oid}:{self.kind}"

    @property
    def decided(self) -> bool:
        return bool(self.reason)


def mismatches(db: Session, software_ids: list[int] | None = None) -> list[Mismatch]:
    """Alle Abweichungen (offen und bewusst so gelassen) der genannten oder aller Software."""
    quota_query = select(SoftwareQuota)
    if software_ids is not None:
        if not software_ids:
            return []
        quota_query = quota_query.where(SoftwareQuota.software_id.in_(software_ids))
    quotas = {q.id: q for q in db.scalars(quota_query).all()}
    if not quotas:
        return []
    grouped = quota_groups(db, list(quotas))
    users: dict[int, list[SoftwareUser]] = {}
    for user in db.scalars(
        select(SoftwareUser).where(SoftwareUser.quota_id.in_(list(quotas)))
    ).all():
        users.setdefault(user.quota_id, []).append(user)
    decisions = {
        (d.quota_id, d.oid, d.kind): d
        for d in db.scalars(
            select(SoftwareDecision).where(SoftwareDecision.quota_id.in_(list(quotas)))
        ).all()
    }

    result: list[Mismatch] = []

    def add(
        quota: SoftwareQuota, oid: str, name: str, upn: str, kind: str, names: list[str]
    ) -> None:
        decision = decisions.get((quota.id, oid, kind))
        result.append(
            Mismatch(
                software_id=quota.software_id,
                quota_id=quota.id,
                quota_name=quota.name,
                oid=oid,
                name=name,
                upn=upn,
                kind=kind,
                groups=tuple(sorted(names)),
                reason=decision.reason if decision else "",
                decided_by_oid=decision.decided_by_oid if decision else "",
                decided_by_name=decision.decided_by_name if decision else "",
                decided_at=decision.decided_at if decision else None,
            )
        )

    for quota_id, quota in quotas.items():
        entry = grouped[quota_id]
        follows = quota.leader == "gruppe"
        listed = {u.oid: u for u in users.get(quota_id, [])}
        group_names = [g.name for g in entry.groups]
        for oid, user in listed.items():
            if user.entra_state == "deaktiviert":
                add(quota, oid, user.name, user.upn, "deaktiviert", [])
            if not follows and user.entra_state == "gast":
                add(quota, oid, user.name, user.upn, "gast", [])
            if not follows and entry.state == COMPARE_OK and oid not in entry.members:
                add(quota, oid, user.name, user.upn, "nur_liste", group_names)
        for oid, (member, names) in entry.members.items():
            if not follows and oid not in listed:
                add(quota, oid, member.name, member.upn, "nur_gruppe", list(names))
    result.sort(key=lambda m: (m.software_id, m.quota_name.casefold(), m.name.casefold(), m.kind))
    return result


def pending_changes(
    db: Session, quota_ids: list[int]
) -> dict[tuple[int, str], SoftwarePersonChange]:
    """Letzter offener Zu- oder Abgang je Kontingent und Person."""
    rows = db.scalars(
        select(SoftwarePersonChange)
        .where(SoftwarePersonChange.quota_id.in_(quota_ids), SoftwarePersonChange.pending.is_(True))
        .order_by(SoftwarePersonChange.at, SoftwarePersonChange.id)
    ).all()
    return {(row.quota_id, row.oid): row for row in rows}


def open_counts(db: Session, software_ids: list[int] | None = None) -> dict[int, int]:
    """Personen, bei denen etwas zu klären ist, je Software (je Kontingent einmal)."""
    found: dict[int, set[tuple[int, str]]] = {}
    for item in mismatches(db, software_ids):
        if not item.decided:
            found.setdefault(item.software_id, set()).add((item.quota_id, item.oid))
    pending = select(
        SoftwareQuota.software_id, SoftwarePersonChange.quota_id, SoftwarePersonChange.oid
    ).join(SoftwareQuota, SoftwareQuota.id == SoftwarePersonChange.quota_id)
    pending = pending.where(SoftwarePersonChange.pending.is_(True))
    if software_ids is not None:
        pending = pending.where(SoftwareQuota.software_id.in_(software_ids))
    for software_id, quota_id, oid in db.execute(pending).all():
        found.setdefault(software_id, set()).add((quota_id, oid))
    return {software_id: len(people) for software_id, people in found.items()}
