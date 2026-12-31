"""Switch-Stacks anlegen, ändern und auflösen.

Ändern darf eine Person nur, was an ihren eigenen Geräten steht: Für jedes Gerät, dessen Angabe
zum Stack sich ändert (Name, Nummer, Master, dabei oder nicht), wird sein Bereich geprüft. Ein
eigenes Gerät darf in einen Stack mit fremden, wie ein eigenes Gerät in ein fremdes Rack.
Wo die Mitglieder stehen, ist frei.
"""

from dataclasses import dataclass
from typing import Annotated, Self

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser
from werkbank.modules.network.service import plain_text
from werkbank.modules.network.subnets import Choice, _like
from werkbank.modules.racks.common import (
    NETZ_ROLES,
    DbId,
    Reader,
    audit,
    conflict,
    forbidden,
    invalid,
    lock_racks,
    log,
    maintainer,
    rack_access,
    request_ip,
    touch,
)
from werkbank.modules.racks.models import STACK_NO_MAX, RackDevice, RackStack
from werkbank.modules.racks.places import place_text
from werkbank.modules.racks.stack_view import (
    STACKABLE,
    StackOut,
    drop_empty_stacks,
    member_text,
    stack_of,
    stack_text,
)
from werkbank.modules.racks.vlan_links import hand_back, stack_to_share, visible_for

router = APIRouter(prefix="/api/racks")
MEMBERS_MAX = 32
CHOICES_MAX = 20
Search = Annotated[str, Query(max_length=120)]
CHANGED = "Den Stack hat inzwischen jemand geändert. Schließ die Maske und öffne sie neu."


# --- Lesen und Auswahl ------------------------------------------------------------------------


@router.get("/stack/{stack_id}")
def read_stack(stack_id: DbId, user: Reader, db: DbDep) -> StackOut:
    access = rack_access(db, user)
    found = stack_of(db, stack_id, access, addresses=user.has_any_role(*NETZ_ROLES))
    if found is None:
        raise _gone()
    return found


@router.get("/auswahl/stacks")
def stack_choices(user: Reader, db: DbDep, q: Search = "") -> list[Choice]:
    maintainer(db, user)
    query = select(RackStack, func.count(RackDevice.id)).join(
        RackDevice, RackDevice.stack_id == RackStack.id
    )
    if text := plain_text(q, 120):
        query = query.where(RackStack.name.ilike(_like(text), escape="\\"))
    rows = db.execute(
        query.group_by(RackStack.id).order_by(func.lower(RackStack.name)).limit(CHOICES_MAX)
    ).all()
    return [
        Choice(id=row.id, label=row.name, detail=f"{count} Mitglied{'er' if count != 1 else ''}")
        for row, count in rows
    ]


@router.get("/auswahl/stack-switches")
def switch_choices(user: Reader, db: DbDep, q: Search = "") -> list[Choice]:
    """Eigene Switches, die noch zu keinem Stack gehören"""
    access = maintainer(db, user)
    query = select(RackDevice).where(RackDevice.kind == STACKABLE, RackDevice.stack_id.is_(None))
    if text := plain_text(q, 120):
        query = query.where(RackDevice.name.ilike(_like(text), escape="\\"))
    rows = [
        row
        for row in db.scalars(query.order_by(func.lower(RackDevice.name)))
        if access.may_edit(row.area_id)
    ]
    return [
        Choice(id=row.id, label=row.name, detail=place_text(db, row)) for row in rows[:CHOICES_MAX]
    ]


# --- Ändern -----------------------------------------------------------------------------------


@dataclass(frozen=True)
class Member:
    number: int
    master: bool


def _gone() -> HTTPException:
    return HTTPException(status_code=404, detail="Diesen Stack gibt es nicht mehr.")


def _members(db: Session, stack_id: int) -> dict[int, Member]:
    return {
        device_id: Member(number, master)
        for device_id, number, master in db.execute(
            select(RackDevice.id, RackDevice.stack_no, RackDevice.stack_master).where(
                RackDevice.stack_id == stack_id
            )
        ).all()
        if number is not None
    }


def _by_name(db: Session, name: str) -> RackStack | None:
    return db.scalars(
        select(RackStack).where(func.lower(RackStack.name) == func.lower(name))
    ).first()


def _check_new(db: Session, rows: dict[int, RackDevice], stack: RackStack) -> None:
    for row in rows.values():
        if row.stack_id not in (None, stack.id):
            other = db.get_one(RackStack, row.stack_id)
            raise conflict(f"{row.name} gehört schon zum Stack „{other.name}“.")
        if row.kind != STACKABLE:
            raise invalid(f"{row.name} ist kein Switch. Nur Switches bilden einen Stack.")


def _change(
    db: Session,
    user: CurrentUser,
    ip: str | None,
    stack: RackStack,
    name: str,
    wanted: dict[int, Member],
    action: str,
) -> None:
    """Setzt Name und Mitglieder. Prüft Rechte je Gerät, schreibt Verlauf und Audit-Eintrag.
    `lock_racks` hält der Aufrufer."""
    ids = _members(db, stack.id).keys() | wanted.keys()
    rows = {
        row.id: row
        for row in db.scalars(
            select(RackDevice)
            .where(RackDevice.id.in_(ids))
            .order_by(RackDevice.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    }
    if wanted.keys() - rows.keys():
        raise conflict("Eins der Geräte gibt es nicht mehr.")
    _check_new(db, {key: rows[key] for key in wanted}, stack)
    before = {key: stack_text(db, row) for key, row in rows.items()}
    after = {
        key: member_text(name, wanted[key].number, wanted[key].master) if key in wanted else ""
        for key in rows
    }
    changed = [row for key, row in rows.items() if before[key] != after[key]]
    access = rack_access(db, user)
    for row in changed:
        if not access.may_edit(row.area_id):
            raise forbidden(row.name)
    if not changed:
        # Speichern ohne Änderung holt das für Stacks von früher nach
        _share_source(db, user, ip, stack)
        return
    stack.name = name
    # Mit dem Stack ginge sonst auch seine Quelle
    keeper = hand_back(db, stack.id, list(rows.values())) if not wanted else None
    # Erst alle lösen: Zwei Mitglieder dürfen ihre Nummern tauschen
    for row in changed:
        row.stack_id, row.stack_no, row.stack_master = None, None, False
    db.flush()
    for row in changed:
        if member := wanted.get(row.id):
            row.stack_id, row.stack_no, row.stack_master = stack.id, member.number, member.master
        touch(row, user)
    db.flush()
    for row in changed:
        log(db, user, row, {"Stack": before[row.id]}, {"Stack": after[row.id]})
    details = {
        "name": name,
        "vorher": [f"{row.id}: {row.name}: {before[row.id]}" for row in changed],
        "nachher": [f"{row.id}: {row.name}: {after[row.id]}" for row in changed],
    }
    if keeper is not None:
        details["quelle_bleibt_an"] = f"{keeper.id}: {keeper.name}"
    audit(db, user, ip, f"rack_stack.{action}", "rack_stack", stack.id, details)
    _share_source(db, user, ip, stack)


def _share_source(db: Session, user: CurrentUser, ip: str | None, stack: RackStack) -> None:
    """Meldet die Quelle eines Mitglieds den ganzen Stack, gilt sie ab jetzt für alle. Das darf,
    wer sie auch von Hand so wählen dürfte: alle Mitglieder pflegen, Netz lesen, Quelle sehen."""
    access = rack_access(db, user)
    rows = list(db.scalars(select(RackDevice).where(RackDevice.stack_id == stack.id)))
    if not user.has_any_role(*NETZ_ROLES) or not all(access.may_edit(row.area_id) for row in rows):
        return
    found = stack_to_share(db, stack.id)
    if found is None or not visible_for(db, user).sees(found[1]):
        return
    source, origin = found[0], found[0].device_id
    source.device_id, source.stack_id = None, stack.id
    db.flush()
    for row in rows:
        if row.id != origin:
            log(db, user, row, {"VLANs lesen aus": "noch keine"}, {"VLANs lesen aus": "Zabbix"})
    details = {"wahl": "vom Mitglied übernommen", "geraet": origin, "stack": True}
    audit(db, user, ip, "rack_vlans.quelle", "rack_stack", stack.id, details)


def _new_stack(db: Session, name: str) -> RackStack:
    stack = RackStack(name=name)
    db.add(stack)
    db.flush()
    return stack


class MemberIn(BaseModel):
    device_id: DbId
    number: int = Field(ge=0, le=STACK_NO_MAX)
    master: bool = False


class StackIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    members: list[MemberIn] = Field(max_length=MEMBERS_MAX)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, 80)
        if not text:
            raise ValueError("Bitte einen Namen eintragen.")
        return text

    @model_validator(mode="after")
    def distinct(self) -> Self:
        numbers = [member.number for member in self.members]
        if len({member.device_id for member in self.members}) != len(numbers):
            raise ValueError("Ein Switch steht doppelt in der Liste.")
        if len(set(numbers)) != len(numbers):
            raise ValueError("Jedes Mitglied braucht eine eigene Nummer.")
        if sum(member.master for member in self.members) > 1:
            raise ValueError("Ein Stack hat nur einen Master.")
        return self

    @property
    def wanted(self) -> dict[int, Member]:
        return {row.device_id: Member(row.number, row.master) for row in self.members}


class StackKnown(BaseModel):
    """Der Stack beim Öffnen der Maske"""

    name: str = Field(max_length=80)
    members: list[MemberIn] = Field(max_length=STACK_NO_MAX + 1)


class StackUpdate(StackIn):
    # Hat ihn inzwischen jemand geändert, ginge das sonst still verloren
    known: StackKnown


def _check_size(body: StackIn, before: dict[int, Member], foreign: set[int]) -> None:
    """Aus NetBox kann ein Stack erst einmal nur ein Mitglied und keinen Master haben. Dasselbe
    gilt, wo jemand eigene Switches herausnimmt und nur fremde (`foreign`) bleiben, an denen
    diese Person nichts ändern darf: Aus einem gemischten Stack kommt man immer heraus."""
    if not body.members:
        raise invalid("Ohne Mitglieder gibt es keinen Stack. Löse ihn auf.")
    after = body.wanted
    left_to_others = after.keys() <= foreign
    if len(after) < 2 and len(before) != 1 and not left_to_others:
        raise invalid("Ein Stack braucht mindestens zwei Switches.")
    master = next((key for key, member in before.items() if member.master), None)
    gone = master is not None and master not in after and bool(after.keys() & foreign)
    needs_master = (not before or master is not None) and not gone
    if needs_master and not any(member.master for member in body.members):
        raise invalid("Wähl, welcher Switch der Master ist.")


def _check_name(db: Session, name: str, stack_id: int | None) -> None:
    other = _by_name(db, name)
    if other is not None and other.id != stack_id:
        raise conflict("Einen Stack mit diesem Namen gibt es schon.")


@router.post("/stack")
def create_stack(request: Request, body: StackIn, user: Reader, db: DbDep) -> dict[str, int]:
    maintainer(db, user)
    _check_size(body, {}, set())
    lock_racks(db)
    _check_name(db, body.name, None)
    stack = _new_stack(db, body.name)
    _change(db, user, request_ip(request), stack, body.name, body.wanted, "angelegt")
    db.commit()
    return {"id": stack.id}


def _locked(db: Session, user: CurrentUser, stack_id: int) -> RackStack:
    maintainer(db, user)
    lock_racks(db)
    stack = db.get(RackStack, stack_id, with_for_update=True, populate_existing=True)
    if stack is None:
        raise _gone()
    return stack


@router.put("/stack/{stack_id}")
def update_stack(
    request: Request, stack_id: DbId, body: StackUpdate, user: Reader, db: DbDep
) -> dict[str, int]:
    stack = _locked(db, user, stack_id)
    before = _members(db, stack.id)
    known = {row.device_id: Member(row.number, row.master) for row in body.known.members}
    if known != before or body.known.name != stack.name:
        raise conflict(CHANGED)
    access = rack_access(db, user)
    areas = db.execute(
        select(RackDevice.id, RackDevice.area_id).where(RackDevice.stack_id == stack.id)
    ).all()
    foreign = {device_id for device_id, area_id in areas if not access.may_edit(area_id)}
    _check_size(body, before, foreign)
    _check_name(db, body.name, stack.id)
    _change(db, user, request_ip(request), stack, body.name, body.wanted, "geaendert")
    db.commit()
    return {"id": stack.id}


@router.delete("/stack/{stack_id}")
def dissolve_stack(request: Request, stack_id: DbId, user: Reader, db: DbDep) -> dict[str, bool]:
    """Löst den Stack auf; die Geräte bleiben mit Platz, Kabeln und Adressen."""
    stack = _locked(db, user, stack_id)
    _change(db, user, request_ip(request), stack, stack.name, {}, "aufgeloest")
    db.delete(stack)
    db.commit()
    return {"deleted": True}


# --- Import -----------------------------------------------------------------------------------


def import_member(
    db: Session, request: Request, user: CurrentUser, device_id: int, name: str, member: Member
) -> None:
    """Für den Import: ein Gerät in den Stack dieses Namens setzen, den es bei Bedarf anlegt; ohne
    Namen kommt es aus seinem Stack heraus. Andere Mitglieder ändert das nie."""
    maintainer(db, user)
    lock_racks(db)
    row = db.get_one(RackDevice, device_id, populate_existing=True)
    ip = request_ip(request)
    old = db.get(RackStack, row.stack_id) if row.stack_id is not None else None
    stack = _by_name(db, name) if name else None
    if old is not None and old is not stack:
        rest = {key: value for key, value in _members(db, old.id).items() if key != row.id}
        _change(db, user, ip, old, old.name, rest, "geaendert")
    if name:
        action = "geaendert" if stack else "angelegt"
        stack = stack or _new_stack(db, name)
        others = {key: value for key, value in _members(db, stack.id).items() if key != row.id}
        if len(others) >= MEMBERS_MAX:
            raise conflict(f"Ein Stack hat höchstens {MEMBERS_MAX} Mitglieder.")
        for key, other in others.items():
            if other.number == member.number or (other.master and member.master):
                taken = db.get_one(RackDevice, key).name
                raise conflict(
                    f"Im Stack „{stack.name}“ hat schon {taken} die Nummer {member.number}. "
                    "Nummern tauschst du am Gerät unter „Stack bearbeiten“."
                    if other.number == member.number
                    else f"Im Stack „{stack.name}“ ist schon {taken} der Master."
                )
        _change(db, user, ip, stack, stack.name, {**others, row.id: member}, action)
    drop_empty_stacks(db, user, ip)
    db.commit()
