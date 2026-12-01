"""Abweichungen zwischen Plan (Stellen mit Paket) und Stand in Entra (Mitglieder der Gruppen).

Wird bei jeder Anfrage aus den gespeicherten Mitgliedern gerechnet. Je Abweichung ein fester
Schlüssel; `lic_deviations_seen` hält fest, seit wann sie besteht, damit die Glocke nur neue
meldet (was beim ersten Abgleich schon da ist, gilt als Ausgangsstand).
"""

from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.modules.licensing.models import (
    LicDeviationSeen,
    LicGroupMember,
    LicPackage,
    LicPosition,
    LicQuota,
    LicQuotaMember,
)
from werkbank.modules.tenant.models import TenantLicense
from werkbank.modules.tenant.names import license_name

# Merkt sich, dass der erste Abgleich gelaufen ist (auch ohne Abweichung)
BASELINE_KEY = "__ausgangsstand__"

# Art → (Stufe, Titel für Menschen)
KINDS: dict[str, tuple[str, str]] = {
    "nicht_in_gruppe": ("warnung", "Geplant, aber nicht in der Gruppe"),
    "anderes_paket": ("warnung", "In einer anderen Paketgruppe als geplant"),
    "ohne_plan": ("warnung", "In einer Paketgruppe, Stelle plant keine Lizenz"),
    "ohne_stelle": ("warnung", "In einer Paketgruppe ohne Stelle oder Kontingent"),
    "kontingent_voll": ("warnung", "Kontingent überbucht"),
    "deaktiviert": ("warnung", "Konto deaktiviert, aber in einer Paketgruppe"),
    "mehrere_pakete": ("warnung", "In mehreren Paketgruppen"),
    "doppelte_stelle": ("hinweis", "Person auf mehreren Stellen oder Kontingenten"),
    "frei_mit_lizenz": ("hinweis", "Stelle frei, aber Lizenz geplant"),
    "ueberplant": ("warnung", "Mehr geplant als gekauft"),
}


@dataclass(frozen=True)
class Deviation:
    key: str
    kind: str
    level: str
    title: str
    # Wen oder was es betrifft (Name der Person, Stelle oder Lizenz)
    subject: str
    detail: str
    position_id: int | None = None
    package_id: int | None = None
    person_oid: str | None = None
    quota_id: int | None = None


def _make(
    kind: str,
    key: str,
    subject: str,
    detail: str,
    *,
    position_id: int | None = None,
    package_id: int | None = None,
    person_oid: str | None = None,
    quota_id: int | None = None,
) -> Deviation:
    level, title = KINDS[kind]
    return Deviation(
        key=f"{kind}:{key}"[:200],
        kind=kind,
        level=level,
        title=title,
        subject=subject,
        detail=detail,
        position_id=position_id,
        package_id=package_id,
        person_oid=person_oid,
        quota_id=quota_id,
    )


def planned_by_sku(
    positions: list[LicPosition], quotas: list[LicQuota], packs: dict[int, LicPackage]
) -> dict[str, int]:
    """Geplante Lizenzen je Lizenzart: Stellen mit Paket und die Menge der Kontingente."""
    planned: dict[str, int] = defaultdict(int)
    for row in positions:
        if row.package_id and row.package_id in packs and packs[row.package_id].sku_id:
            planned[packs[row.package_id].sku_id] += 1
    for quota in quotas:
        if quota.package_id and quota.package_id in packs and packs[quota.package_id].sku_id:
            planned[packs[quota.package_id].sku_id] += quota.amount
    return planned


def compute(db: Session) -> list[Deviation]:
    """Alle Abweichungen; nur Pakete, deren Mitglieder schon einmal gelesen wurden."""
    packs = {row.id: row for row in db.scalars(select(LicPackage))}
    synced = {
        pid for pid, row in packs.items() if row.fetched_at is not None and row.members is not None
    }
    members_by_oid: dict[str, list[LicGroupMember]] = defaultdict(list)
    for member in db.scalars(select(LicGroupMember)):
        if member.package_id in synced:
            members_by_oid[member.oid].append(member)
    positions = list(db.scalars(select(LicPosition).order_by(LicPosition.id)))
    by_person: dict[str, list[LicPosition]] = defaultdict(list)
    for row in positions:
        if row.person_oid:
            by_person[row.person_oid].append(row)

    quotas = {row.id: row for row in db.scalars(select(LicQuota))}
    quota_members: dict[str, list[LicQuotaMember]] = defaultdict(list)
    members_of_quota: dict[int, int] = defaultdict(int)
    for entry in db.scalars(select(LicQuotaMember).order_by(LicQuotaMember.id)):
        if entry.quota_id in quotas:
            quota_members[entry.person_oid].append(entry)
            members_of_quota[entry.quota_id] += 1

    found: list[Deviation] = []

    def pack_name(package_id: int) -> str:
        pack = packs.get(package_id)
        return pack.name if pack else "?"

    for row in positions:
        label = f"{row.title}" + (f" ({row.cost_center})" if row.cost_center else "")
        if row.person_oid is None and not row.person_text and row.package_id is not None:
            found.append(
                _make(
                    "frei_mit_lizenz",
                    str(row.id),
                    label,
                    f"Plant „{pack_name(row.package_id)}“",
                    position_id=row.id,
                    package_id=row.package_id,
                )
            )
        if not row.person_oid:
            continue
        person = row.person_name or row.person_upn or row.person_oid
        groups = {member.package_id for member in members_by_oid.get(row.person_oid, [])}
        if row.package_id is None:
            if groups:
                found.append(
                    _make(
                        "ohne_plan",
                        f"{row.id}:{row.person_oid}",
                        person,
                        f"Stelle {label} plant keine Lizenz, Person ist in "
                        + ", ".join(sorted(pack_name(pid) for pid in groups)),
                        position_id=row.id,
                        person_oid=row.person_oid,
                    )
                )
            continue
        if row.package_id not in synced:
            continue
        if row.package_id in groups:
            continue
        if groups:
            found.append(
                _make(
                    "anderes_paket",
                    f"{row.id}:{row.person_oid}:{row.package_id}",
                    person,
                    f"Geplant „{pack_name(row.package_id)}“, in "
                    + ", ".join(sorted(pack_name(pid) for pid in groups)),
                    position_id=row.id,
                    package_id=row.package_id,
                    person_oid=row.person_oid,
                )
            )
        else:
            found.append(
                _make(
                    "nicht_in_gruppe",
                    f"{row.id}:{row.person_oid}:{row.package_id}",
                    person,
                    f"Stelle {label} plant „{pack_name(row.package_id)}“",
                    position_id=row.id,
                    package_id=row.package_id,
                    person_oid=row.person_oid,
                )
            )

    for oid, members in members_by_oid.items():
        first = members[0]
        person = first.name or first.upn or oid
        if oid not in by_person and oid not in quota_members:
            found.append(
                _make(
                    "ohne_stelle",
                    oid,
                    person,
                    "In " + ", ".join(sorted(pack_name(m.package_id) for m in members)),
                    package_id=first.package_id,
                    person_oid=oid,
                )
            )
        if not first.enabled:
            found.append(
                _make(
                    "deaktiviert",
                    oid,
                    person,
                    "In " + ", ".join(sorted(pack_name(m.package_id) for m in members)),
                    package_id=first.package_id,
                    person_oid=oid,
                    position_id=by_person[oid][0].id if oid in by_person else None,
                )
            )
        if len(members) > 1:
            found.append(
                _make(
                    "mehrere_pakete",
                    oid,
                    person,
                    ", ".join(sorted(pack_name(m.package_id) for m in members)),
                    person_oid=oid,
                    position_id=by_person[oid][0].id if oid in by_person else None,
                )
            )

    for oid in set(by_person) | set(quota_members):
        rows = by_person.get(oid, [])
        in_quotas = quota_members.get(oid, [])
        if len(rows) + len(in_quotas) > 1:
            name = rows[0].person_name if rows else in_quotas[0].person_name
            places = [row.title for row in rows] + [
                f"Kontingent {quotas[item.quota_id].name}" for item in in_quotas
            ]
            found.append(
                _make(
                    "doppelte_stelle",
                    oid,
                    name or oid,
                    ", ".join(places),
                    position_id=rows[0].id if rows else None,
                    quota_id=in_quotas[0].quota_id if in_quotas and not rows else None,
                    person_oid=oid,
                )
            )

    # Kontingente: Personen in der Gruppe ihres Pakets? Mehr Personen als vorgesehen?
    for oid, items in quota_members.items():
        groups = {member.package_id for member in members_by_oid.get(oid, [])}
        for item in items:
            quota = quotas[item.quota_id]
            if quota.package_id is None or quota.package_id not in synced:
                continue
            if quota.package_id in groups:
                continue
            person = item.person_name or item.person_upn or oid
            kind = "anderes_paket" if groups else "nicht_in_gruppe"
            detail = (
                f"Kontingent {quota.name} plant „{pack_name(quota.package_id)}“, in "
                + ", ".join(sorted(pack_name(pid) for pid in groups))
                if groups
                else f"Kontingent {quota.name} plant „{pack_name(quota.package_id)}“"
            )
            found.append(
                _make(
                    kind,
                    f"k{quota.id}:{oid}:{quota.package_id}",
                    person,
                    detail,
                    package_id=quota.package_id,
                    person_oid=oid,
                    quota_id=quota.id,
                )
            )
    for quota in quotas.values():
        assigned = members_of_quota.get(quota.id, 0)
        if assigned > quota.amount:
            found.append(
                _make(
                    "kontingent_voll",
                    str(quota.id),
                    quota.name,
                    f"{assigned} Personen, vorgesehen {quota.amount}",
                    quota_id=quota.id,
                    package_id=quota.package_id,
                )
            )

    planned = planned_by_sku(positions, list(quotas.values()), packs)
    for lic in db.scalars(select(TenantLicense).where(TenantLicense.sku_id.in_(list(planned)))):
        if planned[lic.sku_id] > lic.total:
            found.append(
                _make(
                    "ueberplant",
                    lic.sku_id,
                    license_name(lic.part_number),
                    f"{planned[lic.sku_id]} geplant, {lic.total} gekauft",
                )
            )
    order = list(KINDS)
    found.sort(key=lambda item: (order.index(item.kind), item.subject.lower(), item.key))
    return found


def record_seen(db: Session, now: datetime) -> dict[str, LicDeviationSeen]:
    """Schreibt fort, seit wann jede Abweichung besteht; erledigte fallen weg."""
    current = {item.key for item in compute(db)}
    rows = {row.key: row for row in db.scalars(select(LicDeviationSeen))}
    first_run = not rows
    for key in current:
        row = rows.get(key)
        if row is None:
            row = LicDeviationSeen(key=key, first_seen=now, last_seen=now, baseline=first_run)
            db.add(row)
            rows[key] = row
        else:
            row.last_seen = now
    gone = [key for key in rows if key not in current and key != BASELINE_KEY]
    if gone:
        db.execute(delete(LicDeviationSeen).where(LicDeviationSeen.key.in_(gone)))
        for key in gone:
            rows.pop(key)
    # Ausgangsstand merken, auch wenn es keine Abweichung gibt
    if first_run and not current:
        db.add(LicDeviationSeen(key=BASELINE_KEY, first_seen=now, last_seen=now, baseline=True))
    return rows
