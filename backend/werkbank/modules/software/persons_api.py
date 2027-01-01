"""Personen eines Kontingents: Nutzerliste und Lizenzgruppe in einer Liste.

Jede Person steht einmal da, auch wenn mehrere Abweichungen zu ihr gehören, und bekommt eine
Entscheidung für alle zusammen. Wer nur in der Gruppe ist, zählt nicht als vergeben. Dieselben
Entscheidungen gibt es einzeln und für mehrere (design.md „Mehrfachbearbeitung und Export“).
In Entra ändert die Werkbank nichts.
"""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Path, Request, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import Sheet, as_cell, download
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.projects.team_api import OID_PATTERN
from werkbank.modules.software.common import (
    MODULE,
    ItemId,
    Manager,
    Reader,
    SoftwareId,
    client_ip,
    conflict,
    load_software,
    not_found,
    single_line,
    unprocessable,
)
from werkbank.modules.software.counting import check_counts_persons
from werkbank.modules.software.follow import LEADER_GROUP, Actor, actor_of, confirm, record
from werkbank.modules.software.models import (
    SoftwareDecision,
    SoftwarePersonChange,
    SoftwareQuota,
    SoftwareUser,
)
from werkbank.modules.software.reconcile import (
    KINDS,
    Mismatch,
    mismatches,
    pending_changes,
    quota_groups,
)

router = APIRouter(prefix="/api/software/{software_id}/quotas/{quota_id}/persons")

USERS_MAX = 20_000
# So viele Personen lassen sich auf einmal hinzufügen
ADD_MAX = 100
SINCE_MIN = date(1990, 1, 1)
BULK_NAME = "software.personen"

Action = Literal["in_liste", "aus_liste", "verschieben", "bewusst", "wieder_oeffnen", "bestaetigen"]
# So lang wie die Spalte; Objekt-IDs aus Entra haben 36 Zeichen
OID_MAX = 36
Oid = Annotated[str, Field(pattern=OID_PATTERN, max_length=OID_MAX)]
OidPath = Annotated[str, Path(pattern=OID_PATTERN, max_length=OID_MAX)]

CHANGE_LABELS = {"zugang": "neu in der Gruppe", "abgang": "nicht mehr in der Gruppe"}

STATUS_LABELS = {
    "passt": "passt",
    "offen": "zu klären",
    "bewusst": "bewusst so gelassen",
    "ungeprueft": "nicht abgeglichen",
}


# --- Liste --------------------------------------------------------------------------------


@dataclass
class Person:
    """Eine Zeile der Liste: Eintrag der Nutzerliste, Mitglied der Gruppe oder beides."""

    oid: str
    name: str
    upn: str
    entry: SoftwareUser | None
    # None: Mit der Gruppe ist gerade nichts vergleichbar
    in_group: bool | None
    groups: tuple[str, ...]
    entra_state: str
    issues: list[Mismatch] = field(default_factory=list)
    # Zu- oder Abgang aus der Gruppe, der noch zu bestätigen ist
    change: SoftwarePersonChange | None = None

    @property
    def undecided(self) -> bool:
        return any(not issue.decided for issue in self.issues)

    @property
    def labels(self) -> list[tuple[str, str]]:
        """Was zu dieser Person zu klären ist: Art und Beschriftung."""
        found = [(issue.kind, KINDS[issue.kind]) for issue in self.issues]
        if self.change is not None:
            found.insert(0, (self.change.kind, CHANGE_LABELS[self.change.kind]))
        return found

    @property
    def status(self) -> str:
        if self.change is not None or self.undecided:
            return "offen"
        if self.issues:
            return "bewusst"
        return "ungeprueft" if self.in_group is None else "passt"

    @property
    def title(self) -> str:
        return self.name or self.upn or self.oid


def persons_of(db: Session, quota: SoftwareQuota) -> dict[str, Person]:
    """Alle Personen des Kontingents nach Objekt-ID, sortiert nach Name."""
    groups = quota_groups(db, [quota.id])[quota.id]
    comparable = groups.state == "abgeglichen"
    result: dict[str, Person] = {}
    for entry in db.scalars(select(SoftwareUser).where(SoftwareUser.quota_id == quota.id)).all():
        member = groups.members.get(entry.oid)
        result[entry.oid] = Person(
            oid=entry.oid,
            name=entry.name,
            upn=entry.upn,
            entry=entry,
            in_group=member is not None if comparable else None,
            groups=member[1] if member else (),
            entra_state=entry.entra_state,
        )
    for oid, (row, names) in groups.members.items():
        if oid not in result:
            result[oid] = Person(
                oid=oid,
                name=row.name,
                upn=row.upn,
                entry=None,
                in_group=True,
                groups=names,
                entra_state="aktiv" if row.enabled else "deaktiviert",
            )
    for issue in mismatches(db, [quota.software_id]):
        if issue.quota_id == quota.id:
            result[issue.oid].issues.append(issue)
    for (_, oid), change in pending_changes(db, [quota.id]).items():
        if oid not in result:
            # Nicht mehr in der Gruppe: zählt nicht mehr, steht aber bis zur Bestätigung da
            result[oid] = Person(
                oid=oid,
                name=change.name,
                upn=change.upn,
                entry=None,
                in_group=False if comparable else None,
                groups=(),
                entra_state="aktiv",
            )
        result[oid].change = change
    return dict(sorted(result.items(), key=lambda pair: (pair[1].title.casefold(), pair[0])))


def positions_of(db: Session, oids: set[str]) -> dict[str, tuple[str, DepartmentRef | None]]:
    """Stelle und Abteilung je Person (erste Stelle nach Nummer)."""
    if not oids:
        return {}
    result: dict[str, tuple[str, DepartmentRef | None]] = {}
    departments = department_refs(db)
    for position in db.scalars(
        select(InventoryPosition)
        .where(func.lower(InventoryPosition.person_oid).in_(oids))
        .order_by(InventoryPosition.number)
    ):
        key = (position.person_oid or "").lower()
        result.setdefault(key, (position.name, departments.get(position.department_id or 0)))
    return result


class IssueOut(BaseModel):
    kind: str
    label: str


class ActionOut(BaseModel):
    key: Action
    label: str
    result: str


class PersonOut(BaseModel):
    oid: str
    name: str
    upn: str
    in_list: bool
    in_group: bool | None
    groups: list[str]
    since: date | None
    note: str
    entra_state: str
    position: str
    department: str
    # Farbe und Kürzel dazu
    department_ref: DepartmentRef | None
    status: str
    issues: list[IssueOut]
    # „Bewusst so lassen“: Grund, wer, wann
    reason: str
    decided_by_oid: str
    decided_by_name: str
    decided_at: datetime | None
    actions: list[ActionOut]


class PersonsOut(BaseModel):
    quota_id: int
    # hand oder gruppe
    leader: str
    # Seit wann die Gruppe leer ist, obwohl noch Personen in der Liste stehen
    empty_since: datetime | None
    # abgeglichen, keine_gruppe oder fehler
    compare: str
    groups: list[str]
    # Gruppen, die sich zuletzt nicht lesen ließen
    failed_groups: list[str]
    synced_at: datetime | None
    items: list[PersonOut]


def usage_after(quota: SoftwareQuota, count: int) -> str:
    """„Danach sind …“; mit Hinweis, wenn es mehr sind, als das Kontingent hat."""
    of = "" if quota.quantity is None else f" von {quota.quantity}"
    return f"Danach sind in „{quota.name}“ {count}{of} vergeben."


def over_text(quota: SoftwareQuota, count: int) -> str:
    if quota.quantity is None or count <= quota.quantity:
        return ""
    return f"Das sind {count - quota.quantity} mehr, als das Kontingent hat."


def _actions(person: Person, quota: SoftwareQuota, others: bool, assigned: int) -> list[ActionOut]:
    """Was für diese Person jetzt geht; dieselben Regeln wie in der Mehrfachaktion."""
    if person.status == "bewusst":
        return [
            ActionOut(
                key="wieder_oeffnen",
                label="Wieder öffnen",
                result=f"{person.title} steht wieder unter „Zu klären“.",
            )
        ]
    actions: list[ActionOut] = []
    if person.change is not None:
        actions.append(
            ActionOut(
                key="bestaetigen",
                label="Bestätigen",
                result=(
                    f"{person.title} bleibt in der Liste und zählt nicht mehr als „Zu klären“."
                    if person.entry is not None
                    else f"{person.title} steht danach nicht mehr hier, nur noch im Verlauf. "
                    "„Seit“ und Notiz gehen verloren."
                ),
            )
        )
    if quota.leader == LEADER_GROUP or (person.entry is None and not person.in_group):
        # Wer in der Liste steht, bestimmt hier die Gruppe
        pass
    elif person.entry is None:
        actions.append(
            ActionOut(
                key="in_liste",
                label="In die Liste aufnehmen",
                result=(
                    f"{person.title} steht danach in der Liste und belegt eine Lizenz. "
                    f"{usage_after(quota, assigned + 1)} {over_text(quota, assigned + 1)}"
                ).strip(),
            )
        )
    else:
        still = (
            " In der Gruppe bleibt die Person, bis du sie in Entra herausnimmst; "
            "bis dahin steht sie unter „Zu klären“."
            if person.in_group
            else ""
        )
        actions.append(
            ActionOut(
                key="aus_liste",
                label="Aus der Liste nehmen",
                result=(
                    f"{person.title} belegt danach keine Lizenz von „{quota.name}“ mehr. "
                    f"„Seit“ und Notiz gehen verloren.{still}"
                ),
            )
        )
        if others:
            actions.append(
                ActionOut(
                    key="verschieben",
                    label="In anderes Kontingent verschieben",
                    result=f"{person.title} steht danach im gewählten Kontingent.",
                )
            )
    if person.undecided:
        actions.append(
            ActionOut(
                key="bewusst",
                label="Bewusst so lassen",
                result=f"{person.title} zählt nicht mehr als „Zu klären“, bis sich etwas ändert.",
            )
        )
    return actions


def _person_out(
    person: Person,
    quota: SoftwareQuota,
    others: bool,
    assigned: int,
    positions: dict[str, tuple[str, DepartmentRef | None]],
) -> PersonOut:
    position, department = positions.get(person.oid, ("", None))
    decided = person.issues[0] if person.status == "bewusst" else None
    return PersonOut(
        oid=person.oid,
        name=person.name,
        upn=person.upn,
        in_list=person.entry is not None,
        in_group=person.in_group,
        groups=list(person.groups),
        since=person.entry.since if person.entry else None,
        note=person.entry.note if person.entry else "",
        entra_state=person.entra_state,
        position=position,
        department=department.name if department else "",
        department_ref=department,
        status=person.status,
        issues=[IssueOut(kind=kind, label=label) for kind, label in person.labels],
        reason=decided.reason if decided else "",
        decided_by_oid=decided.decided_by_oid if decided else "",
        decided_by_name=decided.decided_by_name if decided else "",
        decided_at=decided.decided_at if decided else None,
        actions=_actions(person, quota, others, assigned),
    )


def load_quota(
    db: Session, software_id: int, quota_id: int, *, lock: bool = False
) -> SoftwareQuota:
    load_software(db, software_id)
    quota = db.get(SoftwareQuota, quota_id, with_for_update=lock, populate_existing=lock)
    if quota is None or quota.software_id != software_id:
        raise not_found()
    return quota


@router.get("")
def list_persons(software_id: SoftwareId, quota_id: ItemId, user: Reader, db: DbDep) -> PersonsOut:
    quota = load_quota(db, software_id, quota_id)
    persons = persons_of(db, quota)
    positions = positions_of(db, set(persons))
    groups = quota_groups(db, [quota.id])[quota.id]
    others = (
        db.scalar(
            select(SoftwareQuota.id)
            .where(SoftwareQuota.software_id == software_id, SoftwareQuota.id != quota.id)
            .limit(1)
        )
        is not None
    )
    assigned = sum(1 for person in persons.values() if person.entry is not None)
    return PersonsOut(
        quota_id=quota.id,
        leader=quota.leader,
        empty_since=quota.empty_since,
        compare=groups.state,
        groups=[g.name or g.group_oid for g in groups.groups],
        failed_groups=[
            g.name or g.group_oid for g in groups.groups if g.sync_error or g.synced_at is None
        ],
        synced_at=max((g.synced_at for g in groups.groups if g.synced_at), default=None),
        items=[_person_out(p, quota, others, assigned, positions) for p in persons.values()],
    )


# --- Hinzufügen und Angaben ---------------------------------------------------------------


class PersonIn(BaseModel):
    oid: Oid
    name: str = Field(min_length=1, max_length=256)
    upn: str = Field(default="", max_length=256)

    @field_validator("name", "upn")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)

    @field_validator("name")
    @classmethod
    def not_empty(cls, value: str) -> str:
        if not value:
            raise ValueError("Der Name fehlt")
        return value


class DetailsIn(BaseModel):
    since: date | None = Field(default=None, ge=SINCE_MIN)
    note: str = Field(default="", max_length=300)

    @field_validator("note")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)


class AddIn(DetailsIn):
    people: list[PersonIn] = Field(min_length=1, max_length=ADD_MAX)


def _count(db: Session, quota_id: int) -> int:
    return (
        db.scalar(
            select(func.count()).select_from(SoftwareUser).where(SoftwareUser.quota_id == quota_id)
        )
        or 0
    )


def _check_room(db: Session, quota: SoftwareQuota, more: int) -> None:
    if _count(db, quota.id) + more > USERS_MAX:
        raise unprocessable(f"Eine Liste hat höchstens {USERS_MAX} Personen.")


def check_not_cleared(db: Session, software_id: int) -> None:
    """Nach dem Leeren (12 Monate außer Betrieb) kommen keine Personen mehr dazu."""
    if load_software(db, software_id).users_cleared_at is not None:
        raise conflict("Die Software ist außer Betrieb und ihre Liste geleert.")


def _forget_decisions(db: Session, quota_id: int, oids: set[str]) -> None:
    """„Bewusst so lassen“ gilt nicht mehr, sobald sich an der Person etwas ändert."""
    db.execute(
        delete(SoftwareDecision).where(
            SoftwareDecision.quota_id == quota_id, SoftwareDecision.oid.in_(oids)
        )
    )


def _check_by_hand(quota: SoftwareQuota) -> None:
    if quota.leader == LEADER_GROUP:
        raise conflict(
            f"„{quota.name}“ folgt der Gruppe. Ändere die Mitglieder in Entra, "
            "der nächste Abgleich übernimmt es."
        )


def audit_software(
    db: Session,
    user: CurrentUser,
    ip: str | None,
    action: str,
    software_id: int,
    details: dict[str, object],
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"software.{action}",
        user_id=user.user_id,
        object_type="software",
        object_id=str(software_id),
        ip=ip,
        details=details,
    )


@router.post("", status_code=status.HTTP_201_CREATED)
def add_persons(
    request: Request,
    software_id: SoftwareId,
    quota_id: ItemId,
    body: AddIn,
    user: Manager,
    db: DbDep,
) -> BulkResult:
    """Nimmt Personen in die Liste auf; wer schon drinsteht, bleibt unverändert."""
    result = add_to_list(db, user, client_ip(request), software_id, quota_id, body)
    db.commit()
    return result


def add_to_list(
    db: Session, user: CurrentUser, ip: str | None, software_id: int, quota_id: int, body: AddIn
) -> BulkResult:
    """Prüft und trägt ein, ohne Commit; auch für die Aufgabe eines Eintritts."""
    quota = load_quota(db, software_id, quota_id, lock=True)
    check_not_cleared(db, software_id)
    check_counts_persons(db, quota)
    _check_by_hand(quota)
    wanted = {person.oid.lower(): person for person in body.people}
    known = set(
        db.scalars(
            select(SoftwareUser.oid).where(
                SoftwareUser.quota_id == quota.id, SoftwareUser.oid.in_(set(wanted))
            )
        ).all()
    )
    new = {oid: person for oid, person in wanted.items() if oid not in known}
    if not new:
        raise conflict(
            "Die Person steht schon in der Liste."
            if len(wanted) == 1
            else "Alle Personen stehen schon in der Liste."
        )
    _check_room(db, quota, len(new))
    now = now_utc()
    actor = actor_of(db, user)
    for oid, person in new.items():
        db.add(
            SoftwareUser(
                quota_id=quota.id,
                oid=oid,
                name=person.name,
                upn=person.upn,
                since=body.since or now_utc().date(),
                note=body.note,
            )
        )
        record(
            db, quota.id, person.model_copy(update={"oid": oid}), "zugang", "hand", now, by=actor
        )
    _forget_decisions(db, quota.id, set(new))
    confirm(db, quota.id, set(new), actor, now)
    audit_software(
        db,
        user,
        ip,
        "nutzer_hinzugefuegt",
        software_id,
        {"kontingent": quota.id, "personen": len(new)},
    )
    return BulkResult(affected=len(new), unchanged=len(known))


@router.put("/{oid}")
def update_person(
    request: Request,
    software_id: SoftwareId,
    quota_id: ItemId,
    oid: OidPath,
    body: DetailsIn,
    user: Manager,
    db: DbDep,
) -> BulkResult:
    """„Seit“ und Notiz einer Person der Liste."""
    quota = load_quota(db, software_id, quota_id, lock=True)
    entry = db.scalar(
        select(SoftwareUser).where(
            SoftwareUser.quota_id == quota.id, SoftwareUser.oid == oid.lower()
        )
    )
    if entry is None:
        raise not_found()
    entry.since = body.since
    entry.note = body.note
    audit_software(
        db,
        user,
        client_ip(request),
        "nutzer_geaendert",
        software_id,
        {"kontingent": quota.id},
    )
    db.commit()
    return BulkResult(affected=1, unchanged=0)


# --- Entscheiden, einzeln und mehrere -----------------------------------------------------


class DecisionIn(BaseModel):
    action: Action
    # Pflicht bei „bewusst“
    reason: str = Field(default="", max_length=300)
    # Pflicht bei „verschieben“
    target_quota_id: int | None = Field(default=None, ge=1, le=2_000_000_000)

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)


class DecideIn(DecisionIn):
    oid: Oid


class BulkIn(DecisionIn):
    oids: list[Oid] = Field(min_length=1, max_length=MAX_IDS)


class BulkJob(BulkIn):
    """Anfrage mit Software und Kontingent, damit der Auftrag im Hintergrund sie kennt."""

    software_id: int
    quota_id: int


@dataclass
class Prepared:
    """Folgen je Person; die Zahlen im Plan sind die Stellen in ``order``."""

    plan: Plan
    order: list[Person | None]
    target: SoftwareQuota | None

    @property
    def chosen(self) -> list[Person]:
        return [p for i in self.plan.change if (p := self.order[i]) is not None]


def _target(db: Session, quota: SoftwareQuota, body: DecisionIn) -> SoftwareQuota | None:
    if body.action != "verschieben":
        return None
    if body.target_quota_id is None or body.target_quota_id == quota.id:
        raise unprocessable("Bitte wähle ein anderes Kontingent.")
    target = db.get(SoftwareQuota, body.target_quota_id)
    if target is None or target.software_id != quota.software_id:
        raise unprocessable("Dieses Kontingent gibt es bei der Software nicht.")
    check_counts_persons(db, target)
    _check_by_hand(target)
    return target


def _prepare(db: Session, quota: SoftwareQuota, body: DecisionIn, oids: list[str]) -> Prepared:
    if body.action == "bewusst" and not body.reason:
        raise unprocessable("Bitte gib einen Grund an.")
    if body.action == "in_liste":
        check_not_cleared(db, quota.software_id)
    if body.action in ("in_liste", "aus_liste", "verschieben"):
        _check_by_hand(quota)
    target = _target(db, quota, body)
    persons = persons_of(db, quota)
    order = [persons.get(oid) for oid in dict.fromkeys(oid.lower() for oid in oids)]
    in_target: set[str] = set()
    if target is not None:
        in_target = set(
            db.scalars(select(SoftwareUser.oid).where(SoftwareUser.quota_id == target.id)).all()
        )
    plan = Plan()
    for index, person in enumerate(order):
        if person is None:
            plan.add_blocked(index, "steht hier nicht mehr")
            continue
        listed = person.entry is not None
        before = ", ".join(label for _, label in person.labels) or STATUS_LABELS[person.status]
        if body.action == "bestaetigen":
            if person.change is None:
                plan.add_blocked(index, "hier ist nichts zu bestätigen")
            else:
                plan.add_change(
                    index,
                    person.title,
                    CHANGE_LABELS[person.change.kind],
                    "in der Liste" if listed else "nur noch im Verlauf",
                )
        elif body.action == "wieder_oeffnen":
            if person.status == "bewusst":
                plan.add_change(index, person.title, STATUS_LABELS["bewusst"], "zu klären")
            else:
                plan.same.append(index)
        elif person.status == "bewusst" and body.action != "bewusst":
            plan.add_blocked(index, "bewusst so gelassen, erst wieder öffnen")
        elif body.action == "bewusst":
            if person.status == "bewusst":
                plan.same.append(index)
            elif person.undecided:
                plan.add_change(index, person.title, before, STATUS_LABELS["bewusst"])
            else:
                plan.add_blocked(index, "hier ist nichts zu klären")
        elif body.action == "in_liste":
            if listed:
                plan.same.append(index)
            elif not person.in_group:
                plan.add_blocked(index, "ist nicht mehr in der Gruppe")
            else:
                plan.add_change(index, person.title, before, "in der Liste")
        elif body.action == "aus_liste":
            if listed:
                plan.add_change(index, person.title, "in der Liste", "nicht in der Liste")
            else:
                plan.same.append(index)
        elif target is not None:
            if not listed:
                plan.add_blocked(index, "steht nicht in der Liste")
            elif person.oid in in_target:
                plan.add_blocked(index, f"steht schon in „{target.name}“")
            else:
                plan.add_change(index, person.title, quota.name, target.name)
    return Prepared(plan=plan, order=order, target=target)


def _outlook(db: Session, quota: SoftwareQuota, prepared: Prepared, action: str) -> tuple[str, str]:
    """Wie viele Lizenzen danach vergeben sind, und eine Warnung, wenn es zu viele werden."""
    changed = len(prepared.plan.change)
    goal = prepared.target or quota
    if action not in ("in_liste", "aus_liste", "verschieben") or not changed:
        return "", ""
    after = _count(db, goal.id) + (-changed if action == "aus_liste" else changed)
    note = usage_after(goal, after)
    if action == "in_liste":
        return note, over_text(goal, after)
    still = sum(1 for person in prepared.chosen if person.in_group)
    if still:
        note += (
            f" Noch in der Gruppe: {still}. Nimm sie auch in Entra heraus, "
            "sonst stehen sie hier unter „Zu klären“."
        )
    return note, "" if action == "aus_liste" else over_text(goal, after)


def _write_history(
    db: Session,
    quota: SoftwareQuota,
    body: DecisionIn,
    prepared: Prepared,
    actor: Actor,
    now: datetime,
) -> None:
    """Verlauf je Person; „Bestätigen“ steht am bestätigten Zu- oder Abgang selbst."""
    kinds = {
        "in_liste": "zugang",
        "aus_liste": "abgang",
        "verschieben": "verschoben_weg",
        "bewusst": "bewusst",
        "wieder_oeffnen": "wieder_offen",
    }
    kind = kinds.get(body.action)
    if kind is None:
        return
    target = prepared.target
    detail = target.name if target else body.reason if body.action == "bewusst" else ""
    for person in prepared.chosen:
        record(db, quota.id, person, kind, "hand", now, detail=detail, by=actor)
        if target is not None:
            record(
                db, target.id, person, "verschoben_hin", "hand", now, detail=quota.name, by=actor
            )


def _execute(
    db: Session,
    user: CurrentUser,
    ip: str | None,
    quota: SoftwareQuota,
    body: DecisionIn,
    prepared: Prepared,
) -> None:
    """Führt die Entscheidung für die gewählten Personen aus (ohne Commit)."""
    chosen = prepared.chosen
    oids = {person.oid for person in chosen}
    now = now_utc()
    actor = actor_of(db, user)
    _write_history(db, quota, body, prepared, actor, now)
    if body.action in ("bestaetigen", "in_liste", "aus_liste", "verschieben"):
        confirm(db, quota.id, oids, actor, now)
    if body.action == "in_liste":
        _check_room(db, quota, len(chosen))
        db.add_all(
            SoftwareUser(
                quota_id=quota.id,
                oid=person.oid,
                name=person.title,
                upn=person.upn,
                since=now.date(),
                entra_state=person.entra_state,
            )
            for person in chosen
        )
    elif body.action == "aus_liste":
        db.execute(
            delete(SoftwareUser).where(
                SoftwareUser.quota_id == quota.id, SoftwareUser.oid.in_(oids)
            )
        )
    elif body.action == "verschieben" and prepared.target is not None:
        _check_room(db, prepared.target, len(chosen))
        for person in chosen:
            if person.entry is not None:
                person.entry.quota_id = prepared.target.id
        _forget_decisions(db, prepared.target.id, oids)
    if body.action != "bestaetigen":
        # Auch ein neuer Grund ersetzt den alten, und „Wieder öffnen“ nimmt ihn weg
        _forget_decisions(db, quota.id, oids)
    if body.action == "bewusst":
        db.add_all(
            SoftwareDecision(
                quota_id=quota.id,
                oid=person.oid,
                kind=issue.kind,
                reason=body.reason,
                decided_by_oid=actor.oid,
                decided_by_name=actor.name,
            )
            for person in chosen
            for issue in person.issues
        )
    kinds: dict[str, int] = defaultdict(int)
    for person in chosen:
        for issue in person.issues:
            kinds[issue.kind] += 1
    details: dict[str, object] = {
        "kontingent": quota.id,
        "entscheidung": body.action,
        "personen": len(chosen),
        "abweichungen": dict(kinds),
    }
    if prepared.target is not None:
        details["ziel_kontingent"] = prepared.target.id
    audit_software(db, user, ip, "personen_entschieden", quota.software_id, details)


def remove_everywhere(db: Session, user: CurrentUser, ip: str | None, oid: str) -> int:
    """Austritt: nimmt die Person aus allen von Hand geführten Nutzerlisten (ohne Commit).

    Kontingente, die der Gruppe folgen, ändern sich nur über Entra. Liefert die Zahl der Listen.
    """
    mine = select(SoftwareUser.quota_id).where(SoftwareUser.oid == oid)
    # Erst sperren, dann lesen: Ein gleichzeitiger Vorgang an der Liste gilt dann schon
    quotas = db.scalars(
        select(SoftwareQuota)
        .where(SoftwareQuota.id.in_(mine), SoftwareQuota.leader != LEADER_GROUP)
        .order_by(SoftwareQuota.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).all()
    now = now_utc()
    actor = actor_of(db, user)
    count = 0
    for quota in quotas:
        entry = db.scalar(
            select(SoftwareUser)
            .where(SoftwareUser.quota_id == quota.id, SoftwareUser.oid == oid)
            .execution_options(populate_existing=True)
        )
        if entry is None or quota.leader == LEADER_GROUP:
            continue
        record(db, quota.id, entry, "abgang", "hand", now, detail="Austritt", by=actor)
        confirm(db, quota.id, {oid}, actor, now)
        _forget_decisions(db, quota.id, {oid})
        db.delete(entry)
        details: dict[str, object] = {
            "kontingent": quota.id,
            "entscheidung": "austritt",
            "personen": 1,
        }
        audit_software(db, user, ip, "personen_entschieden", quota.software_id, details)
        count += 1
    return count


def _lock(db: Session, software_id: int, quota_id: int, target_id: int | None) -> SoftwareQuota:
    """Sperrt beide Kontingente in fester Reihenfolge, damit sich zwei Vorgänge nicht blockieren."""
    ids = sorted({quota_id, *([target_id] if target_id else [])})
    db.scalars(
        select(SoftwareQuota.id)
        .where(SoftwareQuota.id.in_(ids), SoftwareQuota.software_id == software_id)
        .order_by(SoftwareQuota.id)
        .with_for_update()
    ).all()
    # Was vor dem Warten auf die Sperre geladen wurde, kann veraltet sein
    db.expire_all()
    return load_quota(db, software_id, quota_id)


@router.post("/decide")
def decide(
    request: Request,
    software_id: SoftwareId,
    quota_id: ItemId,
    body: DecideIn,
    user: Manager,
    db: DbDep,
) -> BulkResult:
    """Eine Entscheidung zu einer Person; der Server prüft, ob sie noch passt."""
    quota = _lock(db, software_id, quota_id, body.target_quota_id)
    prepared = _prepare(db, quota, body, [body.oid])
    if prepared.order[0] is None:
        raise not_found()
    if not prepared.plan.change:
        why = next(iter(prepared.plan.blocked), "")
        raise conflict(
            f"Das geht nicht: {why}." if why else "Das ist inzwischen schon so entschieden."
        )
    _execute(db, user, client_ip(request), quota, body, prepared)
    db.commit()
    return prepared.plan.result()


@router.post("/bulk/preview")
def bulk_preview(
    software_id: SoftwareId, quota_id: ItemId, body: BulkIn, user: Manager, db: DbDep
) -> BulkPreview:
    """Was die Mehrfachaktion bewirken würde, ohne etwas zu ändern."""
    quota = load_quota(db, software_id, quota_id)
    prepared = _prepare(db, quota, body, body.oids)
    preview = prepared.plan.preview(len(prepared.order))
    preview.note, preview.warning = _outlook(db, quota, prepared, body.action)
    return preview


@router.post("/bulk/apply")
def bulk_apply(
    request: Request,
    software_id: SoftwareId,
    quota_id: ItemId,
    body: BulkIn,
    user: Manager,
    db: DbDep,
    settings: SettingsDep,
) -> BulkResult:
    """Führt die Mehrfachaktion aus; ab 500 Personen im Hintergrund."""
    quota = load_quota(db, software_id, quota_id)
    prepared = _prepare(db, quota, body, body.oids)
    job = BulkJob(**body.model_dump(), software_id=software_id, quota_id=quota_id)
    return run_bulk(db, settings, BULK_NAME, user, job, client_ip(request), prepared.plan)


@register_bulk(
    BULK_NAME,
    BulkJob,
    ("Person", "Personen"),
    "/bestand/software",
    (Role.SOFTWARE_MANAGER,),
)
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: BulkJob, ip: str | None
) -> BulkResult:
    quota = _lock(db, body.software_id, body.quota_id, body.target_quota_id)
    prepared = _prepare(db, quota, body, body.oids)
    if prepared.plan.change:
        _execute(db, user, ip, quota, body, prepared)
    db.commit()
    return prepared.plan.result()


# --- Excel-Export -------------------------------------------------------------------------


class ExportIn(BaseModel):
    # None: alle Personen des Kontingents
    oids: list[Oid] | None = Field(default=None, max_length=USERS_MAX)


@router.post("/export")
def export_persons(
    request: Request,
    software_id: SoftwareId,
    quota_id: ItemId,
    body: ExportIn,
    user: Reader,
    db: DbDep,
) -> Response:
    """Personen des Kontingents als Excel-Datei: alle oder die genannten."""
    quota = load_quota(db, software_id, quota_id)
    persons = persons_of(db, quota)
    if body.oids is not None:
        wanted = {oid.lower() for oid in body.oids}
        persons = {oid: person for oid, person in persons.items() if oid in wanted}
    positions = positions_of(db, set(persons))
    lines: list[list[Any]] = [
        ["Person", "Anmeldename", "Stelle", "Abteilung", "Seit", "Status", "Notiz", "Grund"]
    ]
    for person in persons.values():
        position, department = positions.get(person.oid, ("", None))
        labels = [label for _, label in person.labels]
        if person.status != "offen":
            labels.insert(0, STATUS_LABELS[person.status])
        if person.entra_state == "geloescht":
            labels.append("in Entra gelöscht")
        if person.entra_state == "gast" and "gast" not in {kind for kind, _ in person.labels}:
            labels.append(KINDS["gast"])
        lines.append(
            [
                person.title,
                person.upn,
                position,
                department.name if department else "",
                person.entry.since if person.entry else None,
                ", ".join(labels),
                person.entry.note if person.entry else "",
                person.issues[0].reason if person.status == "bewusst" else "",
            ]
        )
    audit_software(
        db,
        user,
        client_ip(request),
        "personen_exportiert",
        software_id,
        {"kontingent": quota.id, "zeilen": len(lines) - 1},
    )
    db.commit()
    return download([Sheet("Personen", [[as_cell(v) for v in r] for r in lines])], "personen.xlsx")
