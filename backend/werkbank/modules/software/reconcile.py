"""Abgleich der Nutzerlisten mit den Lizenzgruppen in Entra.

Je Kontingent werden die Personen der Nutzerliste mit den direkten Mitgliedern seiner
Lizenzgruppen (Stand des letzten Abrufs) verglichen. Abweichungen:

- ``nur_liste``: steht in der Liste, ist aber in keiner Lizenzgruppe des Kontingents
- ``nur_gruppe``: ist in einer Lizenzgruppe, steht aber nicht in der Liste
- ``deaktiviert``: steht in der Liste, das Konto ist in Entra deaktiviert

„Bewusst so lassen“ (SoftwareDecision) nimmt eine Abweichung aus den offenen. Ohne abgerufene
Lizenzgruppe gibt es keine Abweichungen der ersten beiden Arten.
"""

from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.software.models import (
    SoftwareDecision,
    SoftwareGroup,
    SoftwareGroupMember,
    SoftwareQuota,
    SoftwareUser,
)

KINDS: dict[str, str] = {
    "nur_liste": "Nur in der Liste, nicht in der Gruppe",
    "nur_gruppe": "In der Gruppe, nicht in der Liste",
    "deaktiviert": "Konto in Entra deaktiviert",
}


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
    groups = db.scalars(
        select(SoftwareGroup).where(
            SoftwareGroup.quota_id.in_(list(quotas)), SoftwareGroup.purpose == "lizenz"
        )
    ).all()
    groups_by_quota: dict[int, list[SoftwareGroup]] = {}
    for group in groups:
        if group.quota_id is not None:
            groups_by_quota.setdefault(group.quota_id, []).append(group)
    synced_groups = [g.id for g in groups if g.synced_at is not None and not g.sync_error]
    members: dict[int, dict[str, SoftwareGroupMember]] = {}
    for member in db.scalars(
        select(SoftwareGroupMember).where(SoftwareGroupMember.group_id.in_(synced_groups))
    ).all():
        members.setdefault(member.group_id, {})[member.oid] = member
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
        quota_groups = [
            g
            for g in groups_by_quota.get(quota_id, [])
            if g.synced_at is not None and not g.sync_error
        ]
        in_group: dict[str, tuple[SoftwareGroupMember, list[str]]] = {}
        for group in quota_groups:
            for oid, member in members.get(group.id, {}).items():
                in_group.setdefault(oid, (member, []))[1].append(group.name)
        listed = {u.oid: u for u in users.get(quota_id, [])}
        group_names = [g.name for g in quota_groups]
        for oid, user in listed.items():
            if user.entra_state == "deaktiviert":
                add(quota, oid, user.name, user.upn, "deaktiviert", [])
            if quota_groups and oid not in in_group:
                add(quota, oid, user.name, user.upn, "nur_liste", group_names)
        for oid, (member, names) in in_group.items():
            if oid not in listed:
                add(quota, oid, member.name, member.upn, "nur_gruppe", names)
    result.sort(key=lambda m: (m.software_id, m.quota_name.casefold(), m.name.casefold(), m.kind))
    return result


def open_counts(db: Session, software_ids: list[int] | None = None) -> dict[int, int]:
    """Offene Abweichungen je Software."""
    counts: dict[int, int] = {}
    for item in mismatches(db, software_ids):
        if not item.decided:
            counts[item.software_id] = counts.get(item.software_id, 0) + 1
    return counts
