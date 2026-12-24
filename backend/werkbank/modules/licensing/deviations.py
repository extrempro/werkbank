"""Abweichungen zwischen Plan (Stellen mit Paket) und Stand in Entra (Mitglieder der Gruppen).

Wird bei jeder Anfrage aus den gespeicherten Mitgliedern gerechnet. Je Abweichung ein fester
Schlüssel; `lic_deviations_seen` hält fest, seit wann sie besteht, damit die Glocke nur neue
meldet (was beim ersten Abgleich schon da ist, gilt als Ausgangsstand).
"""

from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from itertools import batched

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from werkbank.modules.inventory.exits import open_oids
from werkbank.modules.licensing.accounts import account_oids, planned_accounts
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
    # Nur, wer nicht unter „Konten ohne Stelle“ steht, z. B. Gäste
    "ohne_stelle": ("warnung", "In einer Paketgruppe, aber kein Konto des Tenants"),
    "jetzt_gast": ("warnung", "Im Kontingent, Konto ist jetzt Gast"),
    "kontingent_voll": ("warnung", "Kontingent überbucht"),
    "deaktiviert": ("warnung", "Konto deaktiviert, aber in einer Paketgruppe"),
    "mehrere_pakete": ("warnung", "In mehreren Basispaketen"),
    "ungeplant": ("warnung", "In einer Paketgruppe, die für die Person nicht geplant ist"),
    "doppelte_stelle": ("hinweis", "Person auf mehreren Stellen oder Kontingenten"),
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
    positions: list[LicPosition],
    quotas: list[LicQuota],
    packs: dict[int, LicPackage],
    accounts: dict[int, int],
) -> dict[str, int]:
    """Geplante Lizenzen je Lizenzart: Stellen mit Paket (auch freie), die Menge der Kontingente
    und Konten ohne Stelle mit gewolltem Paket (``accounts``)."""
    planned: dict[str, int] = defaultdict(int)
    for row in positions:
        for sku in {packs[pid].sku_id for pid in row.package_ids if pid in packs}:
            if sku:
                planned[sku] += 1
    for quota in quotas:
        if quota.package_id and quota.package_id in packs and packs[quota.package_id].sku_id:
            planned[packs[quota.package_id].sku_id] += quota.amount
    for package_id, count in accounts.items():
        if package_id in packs and packs[package_id].sku_id:
            planned[packs[package_id].sku_id] += count
    return planned


def accepted(db: Session) -> dict[str, LicDeviationSeen]:
    """Bewusst so gelassene Abweichungen (Schlüssel → Eintrag)."""
    return {
        row.key: row
        for row in db.scalars(
            select(LicDeviationSeen).where(LicDeviationSeen.accepted_at.is_not(None))
        )
    }


def is_accepted(item: Deviation, rows: dict[str, LicDeviationSeen]) -> bool:
    """So gelassen und seitdem unverändert (gleiche Einzelheiten)."""
    row = rows.get(item.key)
    return row is not None and row.accepted_detail == item.detail[:500]


def compute(db: Session, include_accepted: bool = False) -> list[Deviation]:
    """Abweichungen; nur Pakete, deren Mitglieder schon einmal gelesen wurden. Bewusst so
    gelassene (und seitdem unveränderte) fehlen, außer mit `include_accepted`. Zu Personen mit
    offenem Austritt gibt es keine: Dort steht alles beisammen."""
    leaving = open_oids(db)
    found = [item for item in _compute(db) if item.person_oid not in leaving]
    if include_accepted:
        return found
    rows = accepted(db)
    return [item for item in found if not is_accepted(item, rows)] if rows else found


def _compute(db: Session) -> list[Deviation]:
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

    # Konten ohne Stelle klärt man samt ihrer Lizenz nur dort (accounts.py)
    known = account_oids(db)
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

    # Was für eine Person insgesamt geplant ist (alle Stellen und Kontingente)
    planned_of: dict[str, set[int]] = defaultdict(set)
    for row in positions:
        if row.person_oid:
            planned_of[row.person_oid].update(row.package_ids)
    for oid, entries in quota_members.items():
        for entry in entries:
            quota = quotas[entry.quota_id]
            if quota.package_id is not None:
                planned_of[oid].add(quota.package_id)

    def names(ids: set[int] | list[int]) -> str:
        return ", ".join(sorted(pack_name(pid) for pid in ids))

    for row in positions:
        label = f"{row.number} {row.title}"
        planned = row.package_ids
        if not row.person_oid:
            continue
        person = row.person_name or row.person_upn or row.person_oid
        groups = {member.package_id for member in members_by_oid.get(row.person_oid, [])}
        if not planned:
            if groups and not planned_of[row.person_oid]:
                found.append(
                    _make(
                        "ohne_plan",
                        f"{row.id}:{row.person_oid}",
                        person,
                        f"Stelle {label} plant keine Lizenz, Person ist in {names(groups)}",
                        position_id=row.id,
                        person_oid=row.person_oid,
                    )
                )
            continue
        # In Gruppen, die für die Person nirgends geplant sind
        unplanned = groups - planned_of[row.person_oid]
        for package_id in planned:
            if package_id not in synced or package_id in groups:
                continue
            if unplanned:
                found.append(
                    _make(
                        "anderes_paket",
                        f"{row.id}:{row.person_oid}:{package_id}",
                        person,
                        f"Geplant „{pack_name(package_id)}“, in {names(groups)}",
                        position_id=row.id,
                        package_id=package_id,
                        person_oid=row.person_oid,
                    )
                )
            else:
                found.append(
                    _make(
                        "nicht_in_gruppe",
                        f"{row.id}:{row.person_oid}:{package_id}",
                        person,
                        f"Stelle {label} plant „{pack_name(package_id)}“",
                        position_id=row.id,
                        package_id=package_id,
                        person_oid=row.person_oid,
                    )
                )

    for oid, members in members_by_oid.items():
        first = members[0]
        person = first.name or first.upn or oid
        placed = oid in by_person or oid in quota_members
        if not placed and oid in known:
            continue
        if not placed:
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
        basis = [
            m.package_id
            for m in members
            if m.package_id in packs and packs[m.package_id].kind == "basis"
        ]
        if len(basis) > 1:
            found.append(
                _make(
                    "mehrere_pakete",
                    oid,
                    person,
                    names(basis),
                    person_oid=oid,
                    position_id=by_person[oid][0].id if oid in by_person else None,
                )
            )
        # In einer Gruppe, die die Person nirgends plant, obwohl sonst etwas geplant ist
        extra = {m.package_id for m in members} - planned_of[oid]
        has_missing = any(
            pid in synced and pid not in {m.package_id for m in members} for pid in planned_of[oid]
        )
        if extra and planned_of[oid] and not has_missing:
            found.append(
                _make(
                    "ungeplant",
                    f"{oid}:{','.join(str(pid) for pid in sorted(extra))}",
                    person,
                    f"In {names(extra)}, geplant {names(planned_of[oid])}",
                    package_id=min(extra),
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
                    quota_id=in_quotas[0].quota_id if in_quotas else None,
                    person_oid=oid,
                )
            )

    # Kontingente: Personen in der Gruppe ihres Pakets? Mehr Personen als vorgesehen?
    for oid, items in quota_members.items():
        groups = {member.package_id for member in members_by_oid.get(oid, [])}
        for item in items:
            quota = quotas[item.quota_id]
            if item.is_guest and item.missing_since is None:
                # Ein Eintrag je Person und Kontingent; ob die Gruppe fehlt, steht mit dabei
                outside = quota.package_id in synced and quota.package_id not in groups
                found.append(
                    _make(
                        "jetzt_gast",
                        f"k{quota.id}:{oid}",
                        item.person_name or item.person_upn or oid,
                        f"Kontingent {quota.name}, in Entra kein Mitglied mehr, sondern Gast"
                        + (", nicht in der Gruppe des Pakets" if outside else ""),
                        package_id=quota.package_id,
                        person_oid=oid,
                        quota_id=quota.id,
                    )
                )
                continue
            if quota.package_id is None or quota.package_id not in synced:
                continue
            # Gelöschtes Konto: niemand kann es noch in die Gruppe nehmen, es fällt von selbst weg
            if item.missing_since is not None:
                continue
            if quota.package_id in groups:
                continue
            person = item.person_name or item.person_upn or oid
            kind = "anderes_paket" if groups - planned_of[oid] else "nicht_in_gruppe"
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

    by_sku = planned_by_sku(positions, list(quotas.values()), packs, planned_accounts(db))
    for lic in db.scalars(select(TenantLicense).where(TenantLicense.sku_id.in_(list(by_sku)))):
        if by_sku[lic.sku_id] > lic.total:
            found.append(
                _make(
                    "ueberplant",
                    lic.sku_id,
                    license_name(lic.part_number),
                    f"{by_sku[lic.sku_id]} geplant, {lic.total} gekauft",
                )
            )
    order = list(KINDS)
    found.sort(key=lambda item: (order.index(item.kind), item.subject.lower(), item.key))
    return found


# Zeilen je Anweisung (PostgreSQL erlaubt 65.535 Werte)
WRITE_BLOCK = 5000


def record_seen(db: Session, now: datetime) -> dict[str, LicDeviationSeen]:
    """Schreibt fort, seit wann jede Abweichung besteht; erledigte fallen weg."""
    # Zwei Läufe (Knopf und stündlicher Abgleich) nacheinander
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext("lizenzen-abweichungen"))))
    # Vorher lesen: Was erst während des Rechnens dazukommt („Bewusst so lassen“), bleibt
    before = set(db.scalars(select(LicDeviationSeen.key)))
    first_run = not before
    current = {item.key for item in compute(db, include_accepted=True)}
    for keys in batched(sorted(current), WRITE_BLOCK, strict=False):
        # „Bewusst so lassen“ kann denselben Eintrag gerade anlegen
        db.execute(
            pg_insert(LicDeviationSeen)
            .values(
                [
                    {"key": key, "first_seen": now, "last_seen": now, "baseline": first_run}
                    for key in keys
                ]
            )
            .on_conflict_do_update(index_elements=[LicDeviationSeen.key], set_={"last_seen": now})
        )
    rows = {
        row.key: row
        for row in db.scalars(select(LicDeviationSeen).execution_options(populate_existing=True))
    }
    gone = sorted(before - current - {BASELINE_KEY})
    for keys in batched(gone, WRITE_BLOCK, strict=False):
        db.execute(delete(LicDeviationSeen).where(LicDeviationSeen.key.in_(keys)))
        for key in keys:
            rows.pop(key, None)
    # Ausgangsstand merken, auch wenn es keine Abweichung gibt
    if first_run and not current:
        db.add(LicDeviationSeen(key=BASELINE_KEY, first_seen=now, last_seen=now, baseline=True))
    return rows
