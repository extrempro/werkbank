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
    "ohne_stelle": ("warnung", "In einer Paketgruppe ohne Stelle"),
    "deaktiviert": ("warnung", "Konto deaktiviert, aber in einer Paketgruppe"),
    "mehrere_pakete": ("warnung", "In mehreren Paketgruppen"),
    "doppelte_stelle": ("hinweis", "Person auf mehreren Stellen"),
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


def _make(
    kind: str,
    key: str,
    subject: str,
    detail: str,
    *,
    position_id: int | None = None,
    package_id: int | None = None,
    person_oid: str | None = None,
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
    )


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
        if oid not in by_person:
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

    for oid, rows in by_person.items():
        if len(rows) > 1:
            found.append(
                _make(
                    "doppelte_stelle",
                    oid,
                    rows[0].person_name or oid,
                    ", ".join(row.title for row in rows),
                    position_id=rows[0].id,
                    person_oid=oid,
                )
            )

    planned: dict[str, int] = defaultdict(int)
    for row in positions:
        if row.package_id and row.package_id in packs and packs[row.package_id].sku_id:
            planned[packs[row.package_id].sku_id] += 1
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
