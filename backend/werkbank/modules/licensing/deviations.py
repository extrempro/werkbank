"""Abweichungen zwischen Plan (Stellen mit Paket) und Stand in Entra (Mitglieder der Gruppen).

Wird bei jeder Anfrage aus den gespeicherten Mitgliedern gerechnet. Je Abweichung ein fester
Schlüssel; `lic_deviations_seen` hält fest, seit wann sie besteht, damit die Glocke nur neue
meldet (was beim ersten Abgleich schon da ist, gilt als Ausgangsstand).
"""

from collections import Counter, defaultdict
from collections.abc import Callable, Collection, Iterable, Iterator
from dataclasses import dataclass
from datetime import datetime
from itertools import batched

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from werkbank.modules.inventory.exits import open_oids
from werkbank.modules.inventory.successions import by_account, shared_positions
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
    shared: Collection[int] = (),
) -> dict[str, int]:
    """Geplante Lizenzen je Lizenzart: Stellen mit Paket (auch freie), die Menge der Kontingente
    und Konten ohne Stelle mit gewolltem Paket (``accounts``). An Stellen aus ``shared`` sind
    gerade zwei Personen (Übergabezeit)."""
    planned: dict[str, int] = defaultdict(int)
    for row in positions:
        for sku in {packs[pid].sku_id for pid in row.package_ids if pid in packs}:
            if sku:
                planned[sku] += 1 + (row.inventory_position_id in shared)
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


def renumber_accepted(db: Session, renamed: dict[str, str]) -> None:
    """Neue Stellennummern (alt → neu) in „bewusst so gelassen“ nachziehen.

    Die Einzelheiten beginnen dort mit „Stelle <Nummer> “. Ohne das gälten alle als geändert und
    kämen wieder als offen, obwohl sich nur die Nummer geändert hat.
    """
    lead = "Stelle "
    for row in db.scalars(
        select(LicDeviationSeen)
        .where(
            LicDeviationSeen.accepted_at.is_not(None),
            LicDeviationSeen.accepted_detail.startswith(lead),
        )
        .order_by(LicDeviationSeen.key)
        .with_for_update()
    ):
        number, _, rest = row.accepted_detail.removeprefix(lead).partition(" ")
        if number in renamed:
            row.accepted_detail = f"{lead}{renamed[number]} {rest}"[:500]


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


@dataclass
class State:
    """Plan und Stand in Entra, einmal je Aufruf geladen; darauf rechnen alle Regeln."""

    packs: dict[int, LicPackage]
    # Pakete, deren Mitglieder schon einmal gelesen wurden; nur für sie lässt sich etwas sagen
    synced: set[int]
    # Person → ihre Mitgliedschaften in den gelesenen Gruppen
    members: dict[str, list[LicGroupMember]]
    positions: list[LicPosition]
    positions_of: dict[str, list[LicPosition]]
    quotas: dict[int, LicQuota]
    quota_members_of: dict[str, list[LicQuotaMember]]
    # Konten des Tenants (alle anderen Mitglieder der Gruppen sind z. B. Gäste)
    known: set[str]
    # Was für eine Person insgesamt geplant ist (alle Stellen und Kontingente)
    planned_of: dict[str, set[int]]
    # Nachfolge in der Übergabezeit; für sie gilt der Plan der Stelle
    successors: set[str]

    def pack_name(self, package_id: int) -> str:
        pack = self.packs.get(package_id)
        return pack.name if pack else "?"

    def names(self, package_ids: Iterable[int]) -> str:
        return ", ".join(sorted(self.pack_name(pid) for pid in package_ids))

    def groups_of(self, oid: str) -> set[int]:
        """Pakete, in deren Gruppe die Person ist."""
        return {member.package_id for member in self.members.get(oid, [])}

    def planned(self, oid: str) -> set[int]:
        return self.planned_of.get(oid, set())

    def first_position(self, oid: str) -> int | None:
        rows = self.positions_of.get(oid)
        return rows[0].id if rows else None

    def is_placed(self, oid: str) -> bool:
        return oid in self.positions_of or oid in self.quota_members_of or oid in self.successors

    def members_to_check(self) -> Iterator[tuple[str, str, list[LicGroupMember]]]:
        """Kennung, Name und Mitgliedschaften. Ohne Konten des Tenants ohne Stelle: Die klärt
        man samt ihrer Lizenz nur unter „Konten ohne Stelle“ (accounts.py)."""
        for oid, members in self.members.items():
            if self.is_placed(oid) or oid not in self.known:
                yield oid, members[0].name or members[0].upn or oid, members


def _load(db: Session) -> State:
    packs = {row.id: row for row in db.scalars(select(LicPackage))}
    synced = {
        pid for pid, row in packs.items() if row.fetched_at is not None and row.members is not None
    }
    members: dict[str, list[LicGroupMember]] = defaultdict(list)
    for member in db.scalars(select(LicGroupMember)):
        if member.package_id in synced:
            members[member.oid].append(member)
    planned_of: dict[str, set[int]] = defaultdict(set)
    positions = list(db.scalars(select(LicPosition).order_by(LicPosition.id)))
    positions_of: dict[str, list[LicPosition]] = defaultdict(list)
    for row in positions:
        if row.person_oid:
            positions_of[row.person_oid].append(row)
            planned_of[row.person_oid].update(row.package_ids)
    successors = by_account(db)
    packages_at = {row.inventory_position_id: row.package_ids for row in positions}
    for oid, position_id in successors.items():
        planned_of[oid].update(packages_at.get(position_id, []))
    quotas = {row.id: row for row in db.scalars(select(LicQuota))}
    quota_members_of: dict[str, list[LicQuotaMember]] = defaultdict(list)
    for entry in db.scalars(select(LicQuotaMember).order_by(LicQuotaMember.id)):
        quota = quotas.get(entry.quota_id)
        if quota is None:
            continue
        quota_members_of[entry.person_oid].append(entry)
        if quota.package_id is not None:
            planned_of[entry.person_oid].add(quota.package_id)
    return State(
        packs=packs,
        synced=synced,
        members=members,
        positions=positions,
        positions_of=positions_of,
        quotas=quotas,
        quota_members_of=quota_members_of,
        known=account_oids(db),
        planned_of=planned_of,
        successors=set(successors),
    )


# --- Regeln: Stellen ----------------------------------------------------------------------------


def _without_plan(state: State) -> Iterator[Deviation]:
    """In einer Paketgruppe, obwohl für die Person nirgends eine Lizenz geplant ist."""
    for row in state.positions:
        if not row.person_oid or state.planned(row.person_oid):
            continue
        groups = state.groups_of(row.person_oid)
        if groups:
            yield _make(
                "ohne_plan",
                f"{row.id}:{row.person_oid}",
                row.person_name or row.person_upn or row.person_oid,
                f"Stelle {row.number} {row.title} plant keine Lizenz, "
                f"Person ist in {state.names(groups)}",
                position_id=row.id,
                person_oid=row.person_oid,
            )


def _position_not_in_group(state: State) -> Iterator[Deviation]:
    """An der Stelle geplant, aber nicht in der Gruppe des Pakets. Ist die Person dafür in einer
    Gruppe, die nirgends geplant ist, gilt das als anderes Paket (eine Abweichung, nicht zwei)."""
    for row in state.positions:
        if not row.person_oid:
            continue
        groups = state.groups_of(row.person_oid)
        unplanned = groups - state.planned(row.person_oid)
        for package_id in row.package_ids:
            if package_id not in state.synced or package_id in groups:
                continue
            pack = state.pack_name(package_id)
            yield _make(
                "anderes_paket" if unplanned else "nicht_in_gruppe",
                f"{row.id}:{row.person_oid}:{package_id}",
                row.person_name or row.person_upn or row.person_oid,
                f"Geplant „{pack}“, in {state.names(groups)}"
                if unplanned
                else f"Stelle {row.number} {row.title} plant „{pack}“",
                position_id=row.id,
                package_id=package_id,
                person_oid=row.person_oid,
            )


# --- Regeln: Mitglieder der Gruppen -------------------------------------------------------------


def _without_position(state: State) -> Iterator[Deviation]:
    """In einer Paketgruppe, ohne Stelle, ohne Kontingent und kein Konto des Tenants."""
    for oid, person, members in state.members_to_check():
        if not state.is_placed(oid):
            yield _make(
                "ohne_stelle",
                oid,
                person,
                f"In {state.names(m.package_id for m in members)}",
                package_id=members[0].package_id,
                person_oid=oid,
            )


def _disabled(state: State) -> Iterator[Deviation]:
    """Konto deaktiviert, belegt aber weiter eine Lizenz."""
    for oid, person, members in state.members_to_check():
        if not members[0].enabled:
            yield _make(
                "deaktiviert",
                oid,
                person,
                f"In {state.names(m.package_id for m in members)}",
                package_id=members[0].package_id,
                person_oid=oid,
                position_id=state.first_position(oid),
            )


def _several_basis_packages(state: State) -> Iterator[Deviation]:
    """In mehreren Basispaketen; Zusatzpakete darf es beliebig viele geben."""
    for oid, person, members in state.members_to_check():
        basis = [
            m.package_id
            for m in members
            if m.package_id in state.packs and state.packs[m.package_id].kind == "basis"
        ]
        if len(basis) > 1:
            yield _make(
                "mehrere_pakete",
                oid,
                person,
                state.names(basis),
                person_oid=oid,
                position_id=state.first_position(oid),
            )


def _unplanned(state: State) -> Iterator[Deviation]:
    """In einer Gruppe, die die Person nirgends plant, obwohl sonst etwas geplant ist. Fehlt
    zugleich ein geplantes Paket, steht es schon unter „anderes Paket“."""
    for oid, person, _ in state.members_to_check():
        groups, planned = state.groups_of(oid), state.planned(oid)
        extra = groups - planned
        missing = (planned & state.synced) - groups
        if extra and planned and not missing:
            yield _make(
                "ungeplant",
                f"{oid}:{','.join(str(pid) for pid in sorted(extra))}",
                person,
                f"In {state.names(extra)}, geplant {state.names(planned)}",
                package_id=min(extra),
                person_oid=oid,
                position_id=state.first_position(oid),
            )


# --- Regeln: Kontingente und Summen -------------------------------------------------------------


def _several_places(state: State) -> Iterator[Deviation]:
    """Person auf mehreren Stellen oder Kontingenten."""
    for oid in set(state.positions_of) | set(state.quota_members_of):
        rows = state.positions_of.get(oid, [])
        entries = state.quota_members_of.get(oid, [])
        if len(rows) + len(entries) < 2:
            continue
        places = [row.title for row in rows] + [
            f"Kontingent {state.quotas[entry.quota_id].name}" for entry in entries
        ]
        yield _make(
            "doppelte_stelle",
            oid,
            (rows[0].person_name if rows else entries[0].person_name) or oid,
            ", ".join(places),
            position_id=rows[0].id if rows else None,
            quota_id=entries[0].quota_id if entries else None,
            person_oid=oid,
        )


def _now_guest(state: State) -> Iterator[Deviation]:
    """Im Kontingent, das Konto ist in Entra kein Mitglied mehr, sondern Gast."""
    for oid, entries in state.quota_members_of.items():
        for entry in entries:
            if not entry.is_guest or entry.missing_since is not None:
                continue
            quota = state.quotas[entry.quota_id]
            # Ein Eintrag je Person und Kontingent; ob die Gruppe fehlt, steht mit dabei
            outside = quota.package_id in state.synced - state.groups_of(oid)
            yield _make(
                "jetzt_gast",
                f"k{quota.id}:{oid}",
                entry.person_name or entry.person_upn or oid,
                f"Kontingent {quota.name}, in Entra kein Mitglied mehr, sondern Gast"
                + (", nicht in der Gruppe des Pakets" if outside else ""),
                package_id=quota.package_id,
                person_oid=oid,
                quota_id=quota.id,
            )


def _quota_not_in_group(state: State) -> Iterator[Deviation]:
    """Im Kontingent, aber nicht in der Gruppe seines Pakets."""
    for oid, entries in state.quota_members_of.items():
        groups = state.groups_of(oid)
        for entry in entries:
            # Gelöschtes Konto: niemand kann es noch in die Gruppe nehmen, es fällt von selbst
            # weg. Gäste meldet schon `_now_guest`.
            if entry.missing_since is not None or entry.is_guest:
                continue
            quota = state.quotas[entry.quota_id]
            if (
                quota.package_id is None
                or quota.package_id not in state.synced
                or quota.package_id in groups
            ):
                continue
            detail = f"Kontingent {quota.name} plant „{state.pack_name(quota.package_id)}“"
            yield _make(
                "anderes_paket" if groups - state.planned(oid) else "nicht_in_gruppe",
                f"k{quota.id}:{oid}:{quota.package_id}",
                entry.person_name or entry.person_upn or oid,
                f"{detail}, in {state.names(groups)}" if groups else detail,
                package_id=quota.package_id,
                person_oid=oid,
                quota_id=quota.id,
            )


def _overbooked_quotas(state: State) -> Iterator[Deviation]:
    """Mehr Personen im Kontingent als vorgesehen."""
    assigned = Counter(
        entry.quota_id for entries in state.quota_members_of.values() for entry in entries
    )
    for quota in state.quotas.values():
        if assigned[quota.id] > quota.amount:
            yield _make(
                "kontingent_voll",
                str(quota.id),
                quota.name,
                f"{assigned[quota.id]} Personen, vorgesehen {quota.amount}",
                quota_id=quota.id,
                package_id=quota.package_id,
            )


def shortages(db: Session) -> dict[str, str]:
    """Lizenzen (SKU), von denen mehr geplant als gekauft sind, mit Text."""
    return {
        item.key.removeprefix("ueberplant:"): f"{item.subject}: {item.detail}"
        for item in _more_planned_than_bought(db, _load(db))
    }


def _more_planned_than_bought(db: Session, state: State) -> Iterator[Deviation]:
    """Mehr Lizenzen einer Art geplant als gekauft."""
    planned = planned_by_sku(
        state.positions,
        list(state.quotas.values()),
        state.packs,
        planned_accounts(db),
        shared_positions(db),
    )
    for lic in db.scalars(select(TenantLicense).where(TenantLicense.sku_id.in_(list(planned)))):
        if planned[lic.sku_id] > lic.total:
            yield _make(
                "ueberplant",
                lic.sku_id,
                license_name(lic.part_number),
                f"{planned[lic.sku_id]} geplant, {lic.total} gekauft",
            )


RULES: tuple[Callable[[State], Iterator[Deviation]], ...] = (
    _without_plan,
    _position_not_in_group,
    _without_position,
    _disabled,
    _several_basis_packages,
    _unplanned,
    _several_places,
    _now_guest,
    _quota_not_in_group,
    _overbooked_quotas,
)


def _compute(db: Session) -> list[Deviation]:
    """Alle Regeln nacheinander; sortiert nach Art (Reihenfolge in `KINDS`) und Name."""
    state = _load(db)
    found = [item for rule in RULES for item in rule(state)]
    found.extend(_more_planned_than_bought(db, state))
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
