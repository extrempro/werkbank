"""API des Bereichs Netz im IT-Bestand: DNS-Zonen und ihre Einträge (Soll).

Lesen: Netz.Reader oder Netz.Editor. Ändern: Netz.Editor. Verträge aus dem IT-Budget sieht nur,
wer auch im Budget lesen darf; sonst steht dort „Vertrag (kein Zugriff)“.
"""

import uuid
from collections import Counter
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.admin_settings import client_ip
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.people import oid_of, user_oids
from werkbank.core.ratelimit import RateLimiter
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.budget.models import BudgetContract
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.monitoring.compare import (
    CHECKED_TYPES,
    PROBLEMS,
    strip_dot,
    txt_content,
)
from werkbank.modules.monitoring.dns_check import load_config
from werkbank.modules.network.behind import BehindOut, behind_records, device_cells
from werkbank.modules.network.models import (
    CHECK_INTERNAL,
    CHECK_NONE,
    CHECK_PUBLIC,
    CHECKS,
    KIND_INTERNAL,
    KINDS,
    VALUE_MAX,
    NetRecord,
    NetZone,
)
from werkbank.modules.network.responsible import (
    DepartmentBulk,
    DepartmentIn,
    check_department,
    department_plan,
    require_department,
    wanted_department,
)
from werkbank.modules.network.service import (
    Incoming,
    MergePlan,
    apply_plan,
    fqdn_of,
    key_of,
    merge_plan,
    plain_text,
    record_problem,
    status_by_key,
    zone_name,
)
from werkbank.modules.network.spf import collect, is_spf
from werkbank.modules.network.zonefile import TTL_MAX, TYPES, export_zone, parse_zone
from werkbank.modules.tools.api import FetcherDep

router = APIRouter(prefix="/api/netz")
MODULE = "netz"
READ_ROLES = (Role.NETZ_READER, Role.NETZ_EDITOR)
BUDGET_ROLES = (Role.BUDGET_READER, Role.BUDGET_EDITOR, Role.BUDGET_MANAGER)
ZONEFILE_MAX = 2_000_000
ID_MAX = 2_147_483_647
HITS_MAX = 20
WORDS_MAX = 8

Reader = Annotated[CurrentUser, Depends(require_roles(*READ_ROLES))]
Editor = Annotated[CurrentUser, Depends(require_roles(Role.NETZ_EDITOR))]
ZoneId = Annotated[int, Field(ge=1, le=ID_MAX)]


def _ip(request: Request) -> str | None:
    return client_ip(request)


# --- Zonen ----------------------------------------------------------------------------------


CHECK_TEXT = {
    CHECK_PUBLIC: "öffentlicher Resolver",
    CHECK_INTERNAL: "interne DNS-Server",
    CHECK_NONE: "ohne Prüfung",
}


class ContractOut(BaseModel):
    id: int
    # leer: kein Leserecht im Budget
    title: str
    link: str | None


class ZoneOut(BaseModel):
    id: int
    name: str
    kind: str
    check: str
    provider: str
    # Zuständige Abteilung; None nur bei Zonen von vor 0.484 oder ohne Abteilungen
    department: DepartmentRef | None
    contract: ContractOut | None
    default_ttl: int | None
    note: str
    records: int
    # Stand aus dem letzten Abgleich
    problems: int
    accepted: int
    unchecked: int
    # Dieselbe Zählung je Eintrag statt je Name und Typ; der Rest ist nicht geprüft
    ok: int
    differing: int
    kept: int
    inactive: int
    created_at: datetime
    updated_at: datetime
    updated_by: str
    updated_by_oid: str | None


class ZonesOut(BaseModel):
    zones: list[ZoneOut]
    can_edit: bool
    # Zur Auswahl für „Zuständig“
    departments: list[DepartmentRef]


def _contract(db: Session, user: CurrentUser, contract_id: int | None) -> ContractOut | None:
    if contract_id is None:
        return None
    if not user.has_any_role(*BUDGET_ROLES):
        # Ohne Recht im IT-Budget nur, dass ein Vertrag verknüpft ist (keine Kennung)
        return ContractOut(id=0, title="", link=None)
    contract = db.get(BudgetContract, contract_id)
    if contract is None:
        return None
    return ContractOut(
        id=contract.id, title=contract.title, link=f"/budget/vertraege/{contract.id}"
    )


def _zone_out(
    db: Session,
    user: CurrentUser,
    zone: NetZone,
    records: list[NetRecord],
    status: dict[str, tuple[str, bool]],
    oids: dict[uuid.UUID, str] | None = None,
    departments: dict[int, DepartmentRef] | None = None,
) -> ZoneOut:
    if departments is None:
        departments = department_refs(db)
    problems = accepted = unchecked = 0
    states: Counter[str] = Counter()
    seen: set[str] = set()
    for record in records:
        if not record.checked or record.type.upper() not in CHECKED_TYPES:
            unchecked += 1
            continue
        key = key_of(record, zone.name)
        state = status.get(key)
        if state:
            states["kept" if state[0] in PROBLEMS and state[1] else state[0]] += 1
        if key in seen:
            continue
        seen.add(key)
        if state and state[0] in PROBLEMS:
            if state[1]:
                accepted += 1
            else:
                problems += 1
    if zone.check == CHECK_NONE:
        states.clear()
    return ZoneOut(
        id=zone.id,
        name=zone.name,
        kind=zone.kind,
        check=zone.check,
        provider=zone.provider,
        department=departments.get(zone.department_id or 0),
        contract=_contract(db, user, zone.contract_id),
        default_ttl=zone.default_ttl,
        note=zone.note,
        records=len(records),
        problems=problems if zone.check != CHECK_NONE else 0,
        accepted=accepted if zone.check != CHECK_NONE else 0,
        unchecked=unchecked,
        ok=states["ok"],
        differing=sum(states[state] for state in PROBLEMS),
        kept=states["kept"],
        inactive=states["inaktiv"],
        created_at=zone.created_at,
        updated_at=zone.updated_at,
        updated_by=zone.updated_by,
        updated_by_oid=_oid(db, oids, zone.updated_by_id),
    )


def _oid(db: Session, oids: dict[uuid.UUID, str] | None, user_id: uuid.UUID | None) -> str | None:
    if oids is None:
        oids = user_oids(db, [user_id])
    return oid_of(oids, user_id)


def _records_by_zone(db: Session) -> dict[int, list[NetRecord]]:
    out: dict[int, list[NetRecord]] = {}
    for record in db.scalars(select(NetRecord).order_by(NetRecord.id)):
        out.setdefault(record.zone_id, []).append(record)
    return out


@router.get("/zones")
def list_zones(user: Reader, db: DbDep) -> ZonesOut:
    status = status_by_key(db)
    records = _records_by_zone(db)
    zones = list(db.scalars(select(NetZone).order_by(NetZone.name)))
    oids = user_oids(db, [zone.updated_by_id for zone in zones])
    departments = department_refs(db)
    return ZonesOut(
        zones=[
            _zone_out(db, user, zone, records.get(zone.id, []), status, oids, departments)
            for zone in zones
        ],
        can_edit=user.has_any_role(Role.NETZ_EDITOR),
        departments=list(departments.values()),
    )


class ZoneIn(DepartmentIn):
    name: str = Field(min_length=1, max_length=253)
    kind: Literal["oeffentlich", "intern"] = "oeffentlich"
    check: Literal["oeffentlich", "intern", "keine"] = "oeffentlich"
    provider: str = Field(default="", max_length=120)
    contract_id: int | None = Field(default=None, ge=1, le=ID_MAX)
    default_ttl: int | None = Field(default=None, ge=0, le=TTL_MAX)
    note: str = Field(default="", max_length=2000)

    @field_validator("provider")
    @classmethod
    def one_line(cls, value: str) -> str:
        return plain_text(value, 120)

    @field_validator("note")
    @classmethod
    def note_text(cls, value: str) -> str:
        # Mehrzeilig erlaubt, Steuerzeichen außer Zeilenumbruch nicht
        return "".join(char for char in value if char == "\n" or char.isprintable())[:2000]


def _check_contract(
    db: Session, user: CurrentUser, body: ZoneIn, current: int | None
) -> int | None:
    """Vertrag, der gespeichert wird. Ohne Recht im IT-Budget bleibt er, wie er ist: wer ihn
    nicht sehen darf, kann ihn weder wählen noch lösen."""
    if not user.has_any_role(*BUDGET_ROLES):
        if body.contract_id not in (None, current):
            raise HTTPException(
                status_code=403,
                detail="Einen Vertrag wählen kann nur, wer im IT-Budget lesen darf.",
            )
        return current
    if (
        body.contract_id is not None
        and body.contract_id != current
        and db.get(BudgetContract, body.contract_id) is None
    ):
        raise HTTPException(status_code=422, detail="Diesen Vertrag gibt es nicht.")
    return body.contract_id


def _check_kind(body: ZoneIn) -> None:
    # Interne Namen gehen nie an einen öffentlichen Resolver; öffentliche Zonen prüft der
    # öffentliche Resolver (die internen Server antworten für sie womöglich anders)
    if body.kind == KIND_INTERNAL and body.check == CHECK_PUBLIC:
        raise HTTPException(
            status_code=422,
            detail="Interne Zonen werden nicht über einen öffentlichen Resolver geprüft.",
        )
    if body.kind != KIND_INTERNAL and body.check == CHECK_INTERNAL:
        raise HTTPException(
            status_code=422,
            detail="Über die internen DNS-Server werden nur interne Zonen geprüft.",
        )


def _zone_audit(zone: NetZone) -> dict[str, object]:
    return {
        "zone": zone.name,
        "art": zone.kind,
        "pruefung": zone.check,
        "anbieter": zone.provider,
        "abteilung": zone.department_id,
        "vertrag": zone.contract_id,
        "ttl": zone.default_ttl,
        "notiz_zeichen": len(zone.note),
    }


def _apply_zone(
    zone: NetZone, body: ZoneIn, name: str, contract_id: int | None, user: CurrentUser
) -> None:
    zone.name = name
    zone.kind = body.kind if body.kind in KINDS else zone.kind
    zone.check = body.check if body.check in CHECKS else zone.check
    zone.provider = body.provider
    zone.department_id = wanted_department(body, zone.department_id)
    zone.contract_id = contract_id
    zone.default_ttl = body.default_ttl
    zone.note = body.note
    zone.updated_by = user.display_name[:200]
    zone.updated_by_id = user.user_id


def _unique_name(db: Session, name: str, zone_id: int | None) -> None:
    other = db.scalars(select(NetZone.id).where(NetZone.name == name)).first()
    if other is not None and other != zone_id:
        raise HTTPException(status_code=409, detail="Diese Zone gibt es schon.")


@router.post("/zones")
def create_zone(request: Request, body: ZoneIn, user: Editor, db: DbDep) -> ZoneOut:
    require_department(db, body.department_id)
    zone = add_zone(db, user, body, _ip(request))
    db.commit()
    return _zone_out(db, user, zone, [], {})


def _valid_name(db: Session, value: str, zone_id: int | None) -> str:
    name = zone_name(value)
    if name is None:
        raise HTTPException(status_code=422, detail="Der Name der Zone ist nicht gültig.")
    _unique_name(db, name, zone_id)
    return name


def add_zone(db: Session, user: CurrentUser, body: ZoneIn, ip: str | None) -> NetZone:
    """Zone prüfen, anlegen und ins Audit-Log schreiben, ohne Commit (auch beim Import)."""
    name = _valid_name(db, body.name, None)
    _check_kind(body)
    check_department(db, body.department_id)
    contract_id = _check_contract(db, user, body, None)
    zone = NetZone()
    _apply_zone(zone, body, name, contract_id, user)
    db.add(zone)
    _flush_unique(db)
    write_audit(
        db,
        module=MODULE,
        action="zone.angelegt",
        user_id=user.user_id,
        object_type="zone",
        object_id=str(zone.id),
        ip=ip,
        details=_zone_audit(zone),
    )
    return zone


def _flush_unique(db: Session) -> None:
    """Gleichzeitig angelegte oder umbenannte Zone mit demselben Namen: 409 statt 500."""
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Diese Zone gibt es schon.") from None


def _zone(db: Session, zone_id: int, *, lock: bool = False) -> NetZone:
    query = select(NetZone).where(NetZone.id == zone_id)
    zone = db.scalars(query.with_for_update() if lock else query).first()
    if zone is None:
        raise HTTPException(status_code=404, detail="Diese Zone gibt es nicht.")
    return zone


@router.put("/zones/{zone_id}")
def update_zone(
    request: Request, zone_id: ZoneId, body: ZoneIn, user: Editor, db: DbDep
) -> ZoneOut:
    zone = _zone(db, zone_id, lock=True)
    require_department(db, wanted_department(body, zone.department_id))
    change_zone(db, user, zone.id, body, _ip(request))
    db.commit()
    records = list(db.scalars(select(NetRecord).where(NetRecord.zone_id == zone.id)))
    return _zone_out(db, user, zone, records, status_by_key(db))


def change_zone(
    db: Session, user: CurrentUser, zone_id: int, body: ZoneIn, ip: str | None
) -> NetZone:
    """Zone ändern, ohne Commit (auch beim Import)."""
    zone = _zone(db, zone_id, lock=True)
    name = _valid_name(db, body.name, zone.id)
    _check_kind(body)
    check_department(db, body.department_id)
    contract_id = _check_contract(db, user, body, zone.contract_id)
    before = _zone_audit(zone)
    _apply_zone(zone, body, name, contract_id, user)
    _flush_unique(db)
    write_audit(
        db,
        module=MODULE,
        action="zone.geaendert",
        user_id=user.user_id,
        object_type="zone",
        object_id=str(zone.id),
        ip=ip,
        details={"vorher": before, "nachher": _zone_audit(zone)},
    )
    return zone


@router.delete("/zones/{zone_id}")
def delete_zone(request: Request, zone_id: ZoneId, user: Editor, db: DbDep) -> dict[str, int]:
    zone = _zone(db, zone_id, lock=True)
    count = db.scalar(select(func.count()).where(NetRecord.zone_id == zone.id)) or 0
    write_audit(
        db,
        module=MODULE,
        action="zone.geloescht",
        user_id=user.user_id,
        object_type="zone",
        object_id=str(zone.id),
        ip=_ip(request),
        details={"zone": zone.name, "eintraege": count},
    )
    db.delete(zone)
    db.commit()
    return {"records": count}


# --- Mehrere Zonen ----------------------------------------------------------------------------


def _zone_plan(
    db: Session, body: DepartmentBulk, *, lock: bool = False
) -> tuple[Plan, list[NetZone]]:
    query = select(NetZone).where(NetZone.id.in_(set(body.ids))).order_by(NetZone.id)
    found = list(db.scalars(query.with_for_update() if lock else query))
    return department_plan(db, body, [(zone, zone.name) for zone in found]), found


@router.post("/zones/bulk/preview")
def zone_bulk_preview(body: DepartmentBulk, user: Editor, db: DbDep) -> BulkPreview:
    return _zone_plan(db, body)[0].preview(len(set(body.ids)))


@router.post("/zones/bulk/apply")
def zone_bulk_apply(
    request: Request, body: DepartmentBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    return run_bulk(db, settings, "netz.zone", user, body, _ip(request), _zone_plan(db, body)[0])


@register_bulk(
    "netz.zone", DepartmentBulk, ("Zone", "Zonen"), "/bestand/netz/dns", (Role.NETZ_EDITOR,)
)
def _apply_zones(
    db: Session, settings: Settings, user: CurrentUser, body: DepartmentBulk, ip: str | None
) -> BulkResult:
    plan, found = _zone_plan(db, body, lock=True)
    chosen = set(plan.change)
    for zone in found:
        if zone.id in chosen:
            zone.department_id = body.value
            zone.updated_by = user.display_name[:200]
            zone.updated_by_id = user.user_id
    result = plan.result()
    write_audit(
        db,
        module=MODULE,
        action="zone.mehrfach_abteilung",
        user_id=user.user_id,
        object_type="zone",
        object_id="mehrere",
        ip=ip,
        details={
            "abteilung": body.value,
            "zonen": result.affected,
            "gleich": result.unchanged,
            "ids": sorted(chosen)[:200],
        },
    )
    db.commit()
    return result


# --- Einträge -------------------------------------------------------------------------------


class RecordOut(BaseModel):
    id: int
    name: str
    fqdn: str
    type: str
    value: str
    ttl: int | None
    active: bool
    checked: bool
    note: str
    # Stand aus dem letzten Abgleich: ok, abweichend, fehlt, fehler, inaktiv, uebernommen;
    # „ohne_pruefung“, wenn der Eintrag (oder die Zone) nicht geprüft wird; „offen“ vor dem
    # ersten Abgleich
    status: str
    accepted: bool
    key: str
    updated_at: datetime
    updated_by: str
    updated_by_oid: str | None
    # Gerät hinter der Adresse; None: der Eintrag führt zu keiner bekannten Adresse
    behind: BehindOut | None = None


class ZoneDetailOut(BaseModel):
    zone: ZoneOut
    records: list[RecordOut]
    can_edit: bool
    types: list[str]
    checked_types: list[str]
    # Darf Verträge wählen (Leserecht im IT-Budget)
    can_pick_contract: bool
    # Zur Auswahl für „Zuständig“
    departments: list[DepartmentRef]


def _record_out(
    record: NetRecord,
    zone: NetZone,
    status: dict[str, tuple[str, bool]],
    oids: dict[uuid.UUID, str],
    behind: BehindOut | None = None,
) -> RecordOut:
    key = key_of(record, zone.name)
    if zone.check == CHECK_NONE or not record.checked or record.type not in CHECKED_TYPES:
        state, accepted = "ohne_pruefung", False
    else:
        state, accepted = status.get(key, ("offen", False))
    return RecordOut(
        id=record.id,
        name=record.name,
        fqdn=fqdn_of(record.name, zone.name),
        type=record.type,
        value=record.value,
        ttl=record.ttl,
        active=record.active,
        checked=record.checked,
        note=record.note,
        status=state,
        accepted=accepted,
        key=key,
        updated_at=record.updated_at,
        updated_by=record.updated_by,
        updated_by_oid=oid_of(oids, record.updated_by_id),
        behind=behind,
    )


@router.get("/zones/{zone_id}")
def get_zone(zone_id: ZoneId, user: Reader, db: DbDep) -> ZoneDetailOut:
    zone = _zone(db, zone_id)
    records = list(
        db.scalars(select(NetRecord).where(NetRecord.zone_id == zone.id).order_by(NetRecord.id))
    )
    status = status_by_key(db)
    oids = user_oids(db, [zone.updated_by_id, *(record.updated_by_id for record in records)])
    behind = behind_records(db, user, zone, records)
    departments = department_refs(db)
    return ZoneDetailOut(
        zone=_zone_out(db, user, zone, records, status, oids, departments),
        records=[
            _record_out(record, zone, status, oids, behind.get(record.id)) for record in records
        ],
        can_edit=user.has_any_role(Role.NETZ_EDITOR),
        types=list(TYPES),
        checked_types=list(CHECKED_TYPES),
        can_pick_contract=user.has_any_role(*BUDGET_ROLES),
        departments=list(departments.values()),
    )


class RecordHit(BaseModel):
    id: int
    zone_id: int
    fqdn: str
    type: str
    value: str
    active: bool


class RecordHits(BaseModel):
    hits: list[RecordHit]
    # Weitere Treffer, die hier fehlen
    more: bool


@router.get("/records/suche")
def search_records(
    user: Reader, db: DbDep, q: Annotated[str, Query(min_length=1, max_length=120)]
) -> RecordHits:
    """Einzelne Einträge nach Name, Typ, Wert oder Notiz; jedes Wort muss vorkommen.

    Neben anderen Wörtern steht ein Typ wie „A“ nur für den Typ.
    """
    text = plain_text(q, 120)
    # Namen dürfen wie in Zonendateien mit Punkt enden
    words = [word for word in dict.fromkeys(w.rstrip(".") for w in text.split()) if word]
    words = words[:WORDS_MAX]
    if len("".join(words)) < 2:
        return RecordHits(hits=[], more=False)
    # Wie fqdn_of: „www“ in example.com ist als „www.example.com“ zu finden
    full = case(
        (NetRecord.name.in_(("", "@")), NetZone.name),
        else_=NetRecord.name + "." + NetZone.name,
    )

    def has(word: str) -> ColumnElement[bool]:
        of_type = NetRecord.type == word.upper()
        if len(words) > 1 and word.upper() in TYPES:
            return of_type
        texts = (full, NetRecord.value, NetRecord.note)
        return or_(of_type, *(field.icontains(word, autoescape=True) for field in texts))

    rows = db.execute(
        select(NetRecord, NetZone.name)
        .join(NetZone, NetZone.id == NetRecord.zone_id)
        .where(and_(*(has(word) for word in words)))
        # Der genaue Name zuerst
        .order_by(
            func.lower(full).in_([word.lower() for word in words]).desc(),
            NetRecord.active.desc(),
            full,
            NetRecord.type,
            NetRecord.id,
        )
        .limit(HITS_MAX + 1)
    ).all()
    return RecordHits(
        hits=[
            RecordHit(
                id=record.id,
                zone_id=record.zone_id,
                fqdn=fqdn_of(record.name, zone),
                type=record.type,
                value=record.value,
                active=record.active,
            )
            for record, zone in rows[:HITS_MAX]
        ],
        more=len(rows) > HITS_MAX,
    )


class RecordIn(BaseModel):
    name: str = Field(min_length=1, max_length=253)
    type: str = Field(min_length=1, max_length=12)
    value: str = Field(min_length=1, max_length=VALUE_MAX)
    ttl: int | None = Field(default=None, ge=0, le=TTL_MAX)
    active: bool = True
    checked: bool = True
    note: str = Field(default="", max_length=300)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        return value.strip().lower()

    @field_validator("type")
    @classmethod
    def clean_type(cls, value: str) -> str:
        return value.strip().upper()

    @field_validator("value")
    @classmethod
    def clean_value(cls, value: str) -> str:
        return value.strip()

    @field_validator("note")
    @classmethod
    def clean_note(cls, value: str) -> str:
        return plain_text(value, 300)


def _check_record(body: RecordIn, zone: NetZone) -> None:
    problem = record_problem(body.name, body.type, body.value, body.ttl, zone.name)
    if problem:
        raise HTTPException(status_code=422, detail=problem)


def _duplicate(db: Session, zone_id: int, body: RecordIn, record_id: int | None) -> None:
    identity = " ".join(body.value.split())
    for other in db.scalars(
        select(NetRecord).where(
            NetRecord.zone_id == zone_id,
            NetRecord.type == body.type,
            func.lower(NetRecord.name) == body.name,
        )
    ):
        if other.id != record_id and " ".join(other.value.split()) == identity:
            raise HTTPException(status_code=409, detail="Diesen Eintrag gibt es in der Zone schon.")


def _audit_record(record: NetRecord) -> dict[str, object]:
    return {
        "name": record.name,
        "typ": record.type,
        "wert": record.value[:200],
        "ttl": record.ttl,
        "aktiv": record.active,
        "pruefung": record.checked,
    }


@router.post("/zones/{zone_id}/records")
def create_record(
    request: Request, zone_id: ZoneId, body: RecordIn, user: Editor, db: DbDep
) -> RecordOut:
    zone = _zone(db, zone_id, lock=True)
    record = add_record(db, user, zone, body, _ip(request))
    db.commit()
    return _record_out(record, zone, status_by_key(db), user_oids(db, [record.updated_by_id]))


def add_record(
    db: Session, user: CurrentUser, zone: NetZone, body: RecordIn, ip: str | None
) -> NetRecord:
    """Eintrag prüfen, anlegen und ins Audit-Log schreiben, ohne Commit (auch beim Vergeben
    einer Adresse in einem internen Netz)."""
    _check_record(body, zone)
    _duplicate(db, zone.id, body, None)
    record = NetRecord(zone_id=zone.id)
    _fill(record, body, user)
    db.add(record)
    db.flush()
    write_audit(
        db,
        module=MODULE,
        action="eintrag.angelegt",
        user_id=user.user_id,
        object_type="eintrag",
        object_id=str(record.id),
        ip=ip,
        details={"zone": zone.name, **_audit_record(record)},
    )
    return record


def _fill(record: NetRecord, body: RecordIn, user: CurrentUser) -> None:
    record.name = body.name
    record.type = body.type
    record.value = body.value
    record.ttl = body.ttl
    record.active = body.active
    record.checked = body.checked
    record.note = body.note
    record.updated_by = user.display_name[:200]
    record.updated_by_id = user.user_id


def _record(db: Session, record_id: int, *, lock: bool = False) -> tuple[NetRecord, NetZone]:
    query = select(NetRecord).where(NetRecord.id == record_id)
    record = db.scalars(query.with_for_update() if lock else query).first()
    if record is None:
        raise HTTPException(status_code=404, detail="Diesen Eintrag gibt es nicht.")
    zone = db.get(NetZone, record.zone_id)
    if zone is None:
        raise HTTPException(status_code=404, detail="Diesen Eintrag gibt es nicht.")
    return record, zone


class SpfOut(BaseModel):
    # Darf die Werkbank das öffentliche DNS fragen? Abgleich eingeschaltet, öffentliche Zone
    # mit Prüfung
    available: bool
    # SPF-Texte je Name; None: ließ sich nicht abrufen
    texts: dict[str, list[str] | None]


_spf_limiter = RateLimiter()
SPF_PER_MINUTE = 30


def _own_spf(db: Session) -> dict[str, list[str]]:
    """Aktive SPF-Einträge der öffentlichen Zonen; geplante Werte gelten so schon hier."""
    rows = db.execute(
        select(NetRecord.name, NetRecord.value, NetZone.name)
        .join(NetZone, NetZone.id == NetRecord.zone_id)
        .where(
            NetZone.kind != KIND_INTERNAL,
            NetRecord.active.is_(True),
            NetRecord.type == "TXT",
            NetRecord.value.icontains("v=spf1", autoescape=True),
        )
        .order_by(NetRecord.id)
    )
    out: dict[str, list[str]] = {}
    for name, value, zone in rows:
        if is_spf(text := txt_content(value)):
            out.setdefault(strip_dot(fqdn_of(name, zone)), []).append(text)
    return out


@router.get("/records/{record_id}/spf")
def record_spf(
    record_id: ZoneId, user: Reader, db: DbDep, settings: SettingsDep, fetch: FetcherDep
) -> SpfOut:
    """Fremde SPF-Einträge, auf die dieser Eintrag verweist. Schreibt nichts."""
    record, zone = _record(db, record_id)
    text = txt_content(record.value)
    if record.type.upper() != "TXT" or not is_spf(text):
        raise HTTPException(status_code=422, detail="Das ist kein SPF-Eintrag.")
    config = load_config(db, settings)
    if config is None or zone.check != CHECK_PUBLIC:
        return SpfOut(available=False, texts={})
    if not _spf_limiter.hit(str(user.user_id), SPF_PER_MINUTE).allowed:
        raise HTTPException(status_code=429, detail="Das waren viele Abfragen. Warte kurz.")
    own = _own_spf(db)
    internal = list(db.scalars(select(NetZone.name).where(NetZone.kind == KIND_INTERNAL)))
    # Die Abfragen dauern; so lange keine Verbindung zur Datenbank halten
    db.rollback()
    return SpfOut(available=True, texts=collect(fetch, config.resolver, text, own, internal))


@router.put("/records/{record_id}")
def update_record(
    request: Request, record_id: ZoneId, body: RecordIn, user: Editor, db: DbDep
) -> RecordOut:
    record, zone = change_record(db, user, record_id, body, _ip(request))
    db.commit()
    return _record_out(record, zone, status_by_key(db), user_oids(db, [record.updated_by_id]))


def change_record(
    db: Session, user: CurrentUser, record_id: int, body: RecordIn, ip: str | None
) -> tuple[NetRecord, NetZone]:
    """Eintrag ändern, ohne Commit (auch beim Import)."""
    record, zone = _record(db, record_id, lock=True)
    _check_record(body, zone)
    _duplicate(db, zone.id, body, record.id)
    before = _audit_record(record)
    _fill(record, body, user)
    write_audit(
        db,
        module=MODULE,
        action="eintrag.geaendert",
        user_id=user.user_id,
        object_type="eintrag",
        object_id=str(record.id),
        ip=ip,
        details={"zone": zone.name, "vorher": before, "nachher": _audit_record(record)},
    )
    return record, zone


@router.delete("/records/{record_id}")
def delete_record(request: Request, record_id: ZoneId, user: Editor, db: DbDep) -> dict[str, bool]:
    record, zone = _record(db, record_id, lock=True)
    write_audit(
        db,
        module=MODULE,
        action="eintrag.geloescht",
        user_id=user.user_id,
        object_type="eintrag",
        object_id=str(record.id),
        ip=_ip(request),
        details={"zone": zone.name, **_audit_record(record)},
    )
    db.delete(record)
    db.commit()
    return {"deleted": True}


# --- Zonendatei -----------------------------------------------------------------------------


class ZoneFileIn(BaseModel):
    text: str = Field(min_length=1, max_length=ZONEFILE_MAX)
    # ergaenzen: nur neue Einträge dazu; ersetzen: was in der Datei fehlt, fällt weg
    mode: Literal["ergaenzen", "ersetzen"] = "ergaenzen"


class ZoneFileSample(BaseModel):
    name: str
    type: str
    value: str


class ZoneFilePreview(BaseModel):
    read: int
    new: int
    same: int
    removed: int
    errors: list[str]
    new_samples: list[ZoneFileSample]
    removed_samples: list[ZoneFileSample]
    origin_mismatch: str | None
    default_ttl: int | None
    # Datei nicht ganz gelesen: Übernehmen gesperrt
    incomplete: str | None = None


def _zonefile_plan(
    db: Session, zone: NetZone, body: ZoneFileIn
) -> tuple[ZoneFilePreview, MergePlan]:
    parsed = parse_zone(body.text, zone.name)
    incoming = [
        Incoming(name=item.name, type=item.type, value=item.value[:VALUE_MAX], ttl=item.ttl)
        for item in parsed.records
    ]
    plan = merge_plan(db, zone, incoming, replace=body.mode == "ersetzen")
    mismatch = (
        parsed.origin if parsed.origin is not None and parsed.origin.lower() != zone.name else None
    )
    preview = ZoneFilePreview(
        read=len(parsed.records),
        new=len(plan.new),
        same=plan.same,
        removed=len(plan.removed),
        errors=parsed.errors[:50],
        new_samples=[
            ZoneFileSample(name=i.name, type=i.type, value=i.value[:200]) for i in plan.new[:10]
        ],
        removed_samples=[
            ZoneFileSample(name=r.name, type=r.type, value=r.value[:200]) for r in plan.removed[:10]
        ],
        origin_mismatch=mismatch,
        default_ttl=parsed.default_ttl,
        incomplete=parsed.incomplete,
    )
    return preview, plan


@router.post("/zones/{zone_id}/import/preview")
def import_preview(zone_id: ZoneId, body: ZoneFileIn, user: Editor, db: DbDep) -> ZoneFilePreview:
    """Was eine Zonendatei ändern würde; ändert nichts."""
    zone = _zone(db, zone_id)
    preview, _ = _zonefile_plan(db, zone, body)
    return preview


@router.post("/zones/{zone_id}/import/apply")
def import_apply(
    request: Request, zone_id: ZoneId, body: ZoneFileIn, user: Editor, db: DbDep
) -> ZoneFilePreview:
    zone = _zone(db, zone_id, lock=True)
    preview, plan = _zonefile_plan(db, zone, body)
    if preview.origin_mismatch is not None:
        raise HTTPException(
            status_code=422,
            detail=f"Die Datei gehört zur Zone {preview.origin_mismatch}, nicht zu {zone.name}.",
        )
    if preview.incomplete is not None:
        raise HTTPException(
            status_code=422,
            detail=f"{preview.incomplete} Teil sie auf oder kürze sie.",
        )
    apply_plan(db, zone, plan, user)
    if zone.default_ttl is None and preview.default_ttl is not None:
        zone.default_ttl = preview.default_ttl
    write_audit(
        db,
        module=MODULE,
        action="zone.zonendatei_eingelesen",
        user_id=user.user_id,
        object_type="zone",
        object_id=str(zone.id),
        ip=_ip(request),
        details={
            "zone": zone.name,
            "art": body.mode,
            "neu": preview.new,
            "gleich": preview.same,
            "entfernt": preview.removed,
            "fehler": len(preview.errors),
        },
    )
    db.commit()
    return preview


@router.get("/zones/{zone_id}/zonefile")
def export_zonefile(request: Request, zone_id: ZoneId, user: Reader, db: DbDep) -> Response:
    zone = _zone(db, zone_id)
    records = list(db.scalars(select(NetRecord).where(NetRecord.zone_id == zone.id)))
    text = export_zone(
        zone.name,
        zone.default_ttl,
        [(r.name, r.type, r.value, r.ttl, r.active) for r in records],
    )
    write_audit(
        db,
        module=MODULE,
        action="zone.zonendatei_exportiert",
        user_id=user.user_id,
        object_type="zone",
        object_id=str(zone.id),
        ip=_ip(request),
        details={"zone": zone.name, "eintraege": len(records)},
    )
    db.commit()
    filename = "".join(char if char.isalnum() or char in ".-" else "_" for char in zone.name)
    return Response(
        content=text.encode("utf-8"),
        media_type="text/plain; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}.zone"',
            "X-Content-Type-Options": "nosniff",
        },
    )


# --- Excel-Export ---------------------------------------------------------------------------


class ZoneExportIn(BaseModel):
    # None: alle Zonen
    ids: list[ZoneId] | None = Field(default=None, max_length=MAX_IDS)


@router.post("/zones/export")
def export_zones(request: Request, body: ZoneExportIn, user: Reader, db: DbDep) -> Response:
    status = status_by_key(db)
    records = _records_by_zone(db)
    query = select(NetZone).order_by(NetZone.name)
    if body.ids is not None:
        query = query.where(NetZone.id.in_(body.ids))
    departments = department_refs(db)
    zones = [
        _zone_out(db, user, zone, records.get(zone.id, []), status, departments=departments)
        for zone in db.scalars(query)
    ]
    table: list[list[Cell]] = [
        [
            "Zone",
            "Zuständig",
            "Art",
            "Geprüft über",
            "Anbieter",
            "Vertrag",
            "Einträge",
            "Abweichungen",
            "Notiz",
        ]
    ]
    for zone in zones:
        contract = zone.contract.title or "(kein Zugriff)" if zone.contract else None
        table.append(
            [
                zone.name,
                zone.department.name if zone.department else None,
                "intern" if zone.kind == "intern" else "öffentlich",
                CHECK_TEXT.get(zone.check, zone.check),
                zone.provider or None,
                contract,
                zone.records,
                zone.problems,
                zone.note or None,
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="zonen.exportiert",
        user_id=user.user_id,
        object_type="zone",
        object_id="mehrere",
        ip=_ip(request),
        details={"zonen": len(zones)},
    )
    db.commit()
    return download([Sheet(name="DNS-Zonen", rows=table)], "dns-zonen.xlsx")


class ExportIn(BaseModel):
    # None: alle Einträge der Zone
    ids: list[ZoneId] | None = Field(default=None, max_length=MAX_IDS)


STATUS_TEXT = {
    "ok": "stimmt",
    "abweichend": "abweichend",
    "fehlt": "fehlt",
    "fehler": "Fehler bei der Abfrage",
    "inaktiv": "nicht aktiv",
    "ohne_pruefung": "ohne Prüfung",
    "uebernommen": "übernommen, noch nicht neu geprüft",
    "offen": "noch nicht geprüft",
}


@router.post("/zones/{zone_id}/export")
def export_records(
    request: Request, zone_id: ZoneId, body: ExportIn, user: Reader, db: DbDep
) -> Response:
    zone = _zone(db, zone_id)
    query = select(NetRecord).where(NetRecord.zone_id == zone.id)
    if body.ids is not None:
        query = query.where(NetRecord.id.in_(body.ids))
    status = status_by_key(db)
    records = list(db.scalars(query))
    behind = behind_records(db, user, zone, records)
    rows = [_record_out(record, zone, status, {}, behind.get(record.id)) for record in records]
    rows.sort(key=lambda row: (row.name != "@", row.name, row.type, row.value))
    table: list[list[Cell]] = [
        [
            "Name",
            "Voller Name",
            "Typ",
            "Wert",
            "Gerät",
            "Geräteart",
            "Ort",
            "TTL",
            "Aktiv",
            "Prüfung",
            "Stand",
            "Notiz",
        ]
    ]
    for row in rows:
        table.append(
            [
                row.name,
                row.fqdn,
                row.type,
                row.value,
                *device_cells(row.behind),
                row.ttl,
                "ja" if row.active else "nein",
                "ja" if row.checked else "nein",
                STATUS_TEXT.get(row.status, row.status)
                + (" (bewusst so gelassen)" if row.accepted else ""),
                row.note or None,
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="zone.exportiert",
        user_id=user.user_id,
        object_type="zone",
        object_id=str(zone.id),
        ip=_ip(request),
        details={"zone": zone.name, "eintraege": len(rows)},
    )
    db.commit()
    return download([Sheet(name=zone.name[:31], rows=table)], f"dns-{zone.name}.xlsx")


# --- Mehrfachbearbeitung der Einträge -------------------------------------------------------


class RecordBulk(BaseModel):
    ids: list[ZoneId] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["ttl", "pruefung", "aktiv", "loeschen"]
    # ttl: neuer Wert (None: TTL der Zone); pruefung/aktiv: an oder aus
    ttl: int | None = Field(default=None, ge=0, le=TTL_MAX)
    on: bool = True


def _bulk_records(db: Session, ids: list[int]) -> list[tuple[NetRecord, NetZone]]:
    records = list(
        db.scalars(select(NetRecord).where(NetRecord.id.in_(set(ids))).order_by(NetRecord.id))
    )
    zones = {
        zone.id: zone
        for zone in db.scalars(select(NetZone).where(NetZone.id.in_({r.zone_id for r in records})))
    }
    return [(record, zones[record.zone_id]) for record in records if record.zone_id in zones]


def _ttl_text(ttl: int | None) -> str:
    return "TTL der Zone" if ttl is None else f"{ttl} s"


def _bulk_plan(body: RecordBulk, found: list[tuple[NetRecord, NetZone]]) -> Plan:
    plan = Plan(delete=body.action == "loeschen")
    known = {record.id for record, _ in found}
    for missing in dict.fromkeys(body.ids):
        if missing not in known:
            plan.add_blocked(missing, "gibt es nicht mehr")
    for record, zone in found:
        title = (
            f"{record.name}.{zone.name} {record.type}"
            if record.name != "@"
            else f"{zone.name} {record.type}"
        )
        if body.action == "loeschen":
            plan.add_change(record.id, title, record.value[:80], "gelöscht")
        elif body.action == "ttl":
            if record.ttl == body.ttl:
                plan.same.append(record.id)
            else:
                plan.add_change(record.id, title, _ttl_text(record.ttl), _ttl_text(body.ttl))
        elif body.action == "pruefung":
            if record.checked == body.on:
                plan.same.append(record.id)
            else:
                plan.add_change(
                    record.id,
                    title,
                    "geprüft" if record.checked else "ohne Prüfung",
                    "geprüft" if body.on else "ohne Prüfung",
                )
        elif record.active == body.on:
            plan.same.append(record.id)
        else:
            plan.add_change(
                record.id,
                title,
                "aktiv" if record.active else "nicht aktiv",
                "aktiv" if body.on else "nicht aktiv",
            )
    return plan


@router.post("/records/bulk/preview")
def bulk_preview(body: RecordBulk, user: Editor, db: DbDep) -> BulkPreview:
    found = _bulk_records(db, body.ids)
    return _bulk_plan(body, found).preview(len(set(body.ids)))


@router.post("/records/bulk/apply")
def bulk_apply(
    request: Request, body: RecordBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    found = _bulk_records(db, body.ids)
    plan = _bulk_plan(body, found)
    return run_bulk(db, settings, "netz.eintrag", user, body, _ip(request), plan)


@register_bulk(
    "netz.eintrag", RecordBulk, ("Eintrag", "Einträge"), "/bestand/netz/dns", (Role.NETZ_EDITOR,)
)
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: RecordBulk, ip: str | None
) -> BulkResult:
    # Sperren in fester Reihenfolge (nach id), dann erst planen
    db.execute(
        select(NetRecord.id)
        .where(NetRecord.id.in_(set(body.ids)))
        .order_by(NetRecord.id)
        .with_for_update()
    )
    found = _bulk_records(db, body.ids)
    plan = _bulk_plan(body, found)
    chosen = set(plan.change)
    zones: set[str] = set()
    for record, zone in found:
        if record.id not in chosen:
            continue
        zones.add(zone.name)
        if body.action == "loeschen":
            db.delete(record)
            continue
        if body.action == "ttl":
            record.ttl = body.ttl
        elif body.action == "pruefung":
            record.checked = body.on
        else:
            record.active = body.on
        record.updated_by = user.display_name[:200]
        record.updated_by_id = user.user_id
    result = plan.result()
    write_audit(
        db,
        module=MODULE,
        action=f"eintrag.mehrfach_{body.action}",
        user_id=user.user_id,
        object_type="eintrag",
        object_id="mehrere",
        ip=ip,
        details={
            "zonen": sorted(zones)[:20],
            "ttl": body.ttl if body.action == "ttl" else None,
            "an": body.on if body.action in ("pruefung", "aktiv") else None,
            "eintraege": result.affected,
            "gleich": result.unchanged,
            "ids": sorted(chosen)[:200],
        },
    )
    db.commit()
    return result


# --- Auswahl von Verträgen ------------------------------------------------------------------


class ContractChoice(BaseModel):
    id: int
    title: str


@router.get("/choices/contracts")
def contract_choices(user: Editor, db: DbDep) -> list[ContractChoice]:
    """Verträge zum Verknüpfen; nur mit Leserecht im IT-Budget."""
    if not user.has_any_role(*BUDGET_ROLES):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    return [
        ContractChoice(id=contract.id, title=contract.title)
        for contract in db.scalars(select(BudgetContract).order_by(BudgetContract.title))
    ]


# --- Öffentliche IP-Adressen und interne Netze (eigene Dateien, hier eingebunden) ------------

from werkbank.modules.network.areas import router as _areas_router  # noqa: E402
from werkbank.modules.network.ips import router as _ips_router  # noqa: E402
from werkbank.modules.network.subnets import router as _subnets_router  # noqa: E402

# Routen direkt übernehmen (kein verschachtelter Router), Prefix steht schon dran
for _part in (_ips_router, _areas_router, _subnets_router):
    router.routes.extend(_part.routes)
