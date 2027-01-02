"""API des Bereichs IT-Bestand: Hardware, Inventurnummer, Ausmustern und Stammdaten."""

from collections.abc import Callable, Iterable
from datetime import date, datetime, timedelta
from typing import Annotated, Literal, get_args

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import InstrumentedAttribute, Session

from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_DB_ID
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.listing import GroupCount, GroupQuery, SortQuery, grouped, ordered
from werkbank.core.models import User
from werkbank.core.palette import PaletteColor
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.inventory.age import is_due
from werkbank.modules.inventory.departments import (
    DepartmentRef,
    change_look,
    clean_short,
    department_refs,
    lock_departments,
    new_department,
)
from werkbank.modules.inventory.hardware_usage import (
    HardwareTodo,
    LoanBrief,
    PersonRef,
    PositionRef,
    TodoSummary,
    Usage,
    Use,
    holder_positions,
    todo_summary,
    usages,
)
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryEvent,
    InventoryFloor,
    InventoryHardware,
    InventoryIssue,
    InventoryIssueItem,
    InventoryKind,
    InventoryKit,
    InventoryKitRow,
    InventoryKitRowKind,
    InventoryLoan,
    InventoryLoanItem,
    InventoryMaker,
    InventoryModel,
    InventoryPosition,
    InventoryRackRole,
    InventoryRetireReason,
    InventoryRoom,
    InventorySection,
    InventorySite,
    InventoryWarranty,
    InventoryWorkplace,
    InventoryWorkplacePurpose,
)
from werkbank.modules.inventory.places import RoomPlace, room_place, room_spots
from werkbank.modules.inventory.rack_roles import (
    change_role,
    clean_role_name,
    free_role_color,
    rack_role_free,
)
from werkbank.modules.inventory.room_kinds import room_label
from werkbank.modules.licensing.models import LicQuota
from werkbank.modules.network.sites import SiteRef, site_ref, site_refs

router = APIRouter(prefix="/api/inventory")

MODULE = "bestand"
STATUS_ACTIVE = "aktiv"
STATUS_RETIRED = "ausgemustert"
SOURCE_MANUAL = "manuell"
# Verbleib beim Ausmustern und wie er im Verlauf heißt
WHEREABOUTS: dict[str, str] = {
    "entsorgt": "entsorgt",
    "abgegeben": "verkauft oder abgegeben",
    "leasing": "an Leasing zurück",
    "hersteller": "beim Hersteller",
}
# Seitenweise Listen: so viele Einträge je Abruf, höchstens PAGE_MAX
PAGE_SIZE = 50
PAGE_MAX = 200
# Obergrenze des Verlaufs je Abruf
EVENTS_MAX = 500

Reader = Annotated[
    CurrentUser, Depends(require_roles(Role.INVENTORY_READER, Role.INVENTORY_EDITOR))
]
Editor = Annotated[CurrentUser, Depends(require_roles(Role.INVENTORY_EDITOR))]
ObjectId = Annotated[int, Path(ge=1, le=MAX_DB_ID)]


def client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def single_line(value: str) -> str:
    """Ohne Zeilenumbrüche und Steuerzeichen, außen ohne Leerzeichen."""
    value = value.strip()
    if any(ord(char) < 32 or ord(char) == 127 for char in value):
        raise ValueError("Keine Zeilenumbrüche oder Steuerzeichen")
    return value


def _not_empty(value: str) -> str:
    if not value:
        raise ValueError("Darf nicht leer sein")
    return value


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")


def _conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


# --- Schemas ------------------------------------------------------------------------------


class NameIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)

    @field_validator("name")
    @classmethod
    def plain(cls, value: str) -> str:
        return _not_empty(single_line(value))


class KindIn(NameIn):
    has_storage: bool = False


class ModelIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def plain(cls, value: str) -> str:
        return _not_empty(single_line(value))


class KindOut(BaseModel):
    id: int
    name: str
    has_storage: bool
    used: int
    lifetime_years: int | None = None


class LifetimeIn(BaseModel):
    # Nutzungsdauer in Jahren; None = keine
    years: int | None = Field(default=None, ge=1, le=20)


class ModelOut(BaseModel):
    id: int
    name: str
    used: int


class MakerOut(BaseModel):
    id: int
    name: str
    models: list[ModelOut]


class ReasonOut(BaseModel):
    id: int
    name: str
    used: int


class DepartmentOut(DepartmentRef):
    used: int


class PurposeOut(BaseModel):
    """Zweck eines Pool-Arbeitsplatzes; ``used`` = so viele Arbeitsplätze."""

    id: int
    name: str
    used: int


class KitRowOut(BaseModel):
    label: str
    count: int
    kind_ids: list[int]


class KitOut(BaseModel):
    id: int
    name: str
    # an so vielen Arbeitsplätzen gewählt
    used: int
    rows: list[KitRowOut]


class RackRoleOut(BaseModel):
    id: int
    name: str
    color: str
    # So viele Rack-Geräte haben sie
    used: int


class MasterDataOut(BaseModel):
    kinds: list[KindOut]
    makers: list[MakerOut]
    reasons: list[ReasonOut]
    departments: list[DepartmentOut]
    purposes: list[PurposeOut]
    rack_roles: list[RackRoleOut]
    kits: list[KitOut]


PURCHASE_MIN_YEAR = 1990


class HardwareIn(BaseModel):
    kind_id: int = Field(ge=1, le=MAX_DB_ID)
    model_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    name: str = Field(min_length=1, max_length=160)
    serial: str = Field(default="", max_length=80)
    hostname: str = Field(default="", max_length=80)
    note: str = Field(default="", max_length=500)
    room_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    # Zugeordnet zu einer Stelle oder einem Arbeitsplatz (höchstens eins von beiden)
    position_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    workplace_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    # Anschaffungsdatum; leer heißt unbekannt
    purchased_on: date | None = None

    @field_validator("purchased_on")
    @classmethod
    def plausible_purchase(cls, value: date | None) -> date | None:
        if value is not None and (value.year < PURCHASE_MIN_YEAR or value > date.today()):
            raise ValueError("Das Anschaffungsdatum liegt nicht in einem sinnvollen Bereich.")
        return value

    @field_validator("name", "serial", "hostname", "note")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)

    @field_validator("name")
    @classmethod
    def name_not_empty(cls, value: str) -> str:
        return _not_empty(value)


class HardwareCreate(HardwareIn):
    inventory_no: str | None = Field(default=None, max_length=40)

    @field_validator("inventory_no")
    @classmethod
    def clean_inventory_no(cls, value: str | None) -> str | None:
        return _inventory_no(value)


class InventoryNoIn(BaseModel):
    inventory_no: str | None = Field(default=None, max_length=40)

    @field_validator("inventory_no")
    @classmethod
    def clean_inventory_no(cls, value: str | None) -> str | None:
        return _inventory_no(value)


def _inventory_no(value: str | None) -> str | None:
    """Leere Eingabe bedeutet: keine Inventurnummer."""
    if value is None:
        return None
    value = single_line(value)
    return value or None


class RetireIn(BaseModel):
    reason_id: int = Field(ge=1, le=MAX_DB_ID)
    whereabouts: Literal["entsorgt", "abgegeben", "leasing", "hersteller"]
    retired_on: date
    wiped: bool = False
    note: str = Field(default="", max_length=300)

    @field_validator("note")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)


class HardwareSummary(BaseModel):
    id: int
    name: str
    # Anzeigename: bei PCs und Notebooks der Hostname, sonst wie `name`
    label: str
    kind_id: int
    kind: str
    maker: str | None
    model: str | None
    serial: str
    inventory_no: str | None
    hostname: str
    source: str
    status: str
    # Raum mit Standort und Etage als Text, z. B. „1.12 · Verwaltung Nord, 1. OG“
    place: str | None
    # Stelle oder Arbeitsplatz als Text, z. B. „ST-004 Sachbearbeitung“
    holder: str | None
    # Ausgegeben an die Nachfolge, nicht an die Person der Stelle
    owner: str = ""
    owner_oid: str | None = None
    created_at: datetime | None = None
    # Garantie laut Lenovo: spätestes Ende und Stand des Abrufs (ok, nicht_gefunden, …)
    warranty_end: date | None = None
    warranty_status: str | None = None
    # Verwendung (hardware_usage.py): Stand, Personen, tatsächlicher Raum, Verleih, offene Punkte
    use: Use = "frei"
    people: list[PersonRef] = []
    # wie `place`, aber auch über Arbeitsplatz oder Stelle
    where: str | None = None
    lent: LoanBrief | None = None
    todo: list[HardwareTodo] = []
    # Wer das Gerät nutzt, nach Name; leer, solange es niemand nutzt
    departments: list[DepartmentRef] = []
    # Raum, Etage und Standort zu `where` einzeln (in der Liste und am Gerät selbst)
    room: str | None = None
    floor: str | None = None
    site_id: int | None = None
    # Im Bestand und älter als die Nutzungsdauer der Art
    renewal_due: bool = False


class RetireOut(BaseModel):
    retired_on: date
    reason: str
    whereabouts: str
    wiped: bool | None
    note: str


class EventOut(BaseModel):
    occurred_at: datetime
    who: str
    # Objekt-ID der Person (Avatar und Profil); leer bei Einträgen der Werkbank selbst
    who_oid: str | None = None
    text: str


class LocationOut(BaseModel):
    room_id: int
    room: str
    floor_id: int
    floor: str
    section: str
    site: str
    city: str
    site_id: int


class HolderOut(BaseModel):
    kind: Literal["stelle", "arbeitsplatz"]
    id: int
    label: str


class NinjaOut(BaseModel):
    """Kenndaten aus NinjaOne (Stand des letzten Abgleichs)."""

    # None bei Monitoren aus dem Custom Field
    ninja_id: int | None
    facts: dict[str, object]
    seen_at: datetime | None
    missing_since: datetime | None


class PsrefSpecOut(BaseModel):
    name: str
    value: str


class PsrefOut(BaseModel):
    """Technische Daten des Modells aus Lenovo PSREF."""

    url: str
    name: str
    status: str
    # Grund des letzten Fehlers; leer, wenn der letzte Abruf geklappt hat
    error: str = ""
    checked_at: datetime | None
    specs: list[PsrefSpecOut]


class WarrantyEntryOut(BaseModel):
    name: str
    type: str
    start: date | None
    end: date | None


class WarrantyOut(BaseModel):
    """Garantie laut Lenovo Support-API (letzter Abruf)."""

    status: str
    in_warranty: bool | None
    ends_on: date | None
    shipped_on: date | None
    purchased_on: date | None
    country: str
    mtm: str
    # Produkt laut Lenovo, wie geliefert; Grund, wenn kein Maschinentyp-Modell ermittelt wurde
    product: str = ""
    mtm_error: str = ""
    entries: list[WarrantyEntryOut]
    # Grund des letzten Fehlers; leer, wenn der letzte Abruf geklappt hat
    error: str
    checked_at: datetime


class LoanRef(BaseModel):
    """Offener Verleih eines Geräts."""

    id: int
    number: str
    person_name: str
    person_oid: str | None = None
    due_on: date


class LinkedDevice(BaseModel):
    """Kurzform eines Geräts, z. B. Rechner und angeschlossene Monitore."""

    id: int
    name: str
    label: str
    hostname: str
    serial: str
    status: str


class HardwareOut(HardwareSummary):
    location: LocationOut | None
    # Standort zu `where`, für die Marke
    site_ref: SiteRef | None = None
    ninja: NinjaOut | None
    # Monitor: Rechner laut Custom Field; Rechner: Monitore, die zuletzt an ihm hingen
    connected_to: LinkedDevice | None
    monitors: list[LinkedDevice]
    psref: PsrefOut | None
    warranty: WarrantyOut | None = None
    loan: LoanRef | None
    purchased_on: date | None
    holder_ref: HolderOut | None
    # Stellen, bei denen das Gerät ist (auch über den Arbeitsplatz), mit ihren Personen
    holder_positions: list[PositionRef] = []
    position_id: int | None
    workplace_id: int | None
    model_id: int | None
    maker_id: int | None
    note: str
    has_storage: bool
    retire: RetireOut | None
    events: list[EventOut]


# --- Hilfsfunktionen ------------------------------------------------------------------------


def _audit(
    db: Session,
    request: Request,
    user: CurrentUser,
    action: str,
    object_type: str,
    object_id: int | str,
    details: dict[str, object] | None = None,
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"bestand.{action}",
        user_id=user.user_id,
        object_type=object_type,
        object_id=str(object_id),
        ip=client_ip(request),
        details=details,
    )


def add_event(db: Session, hardware_id: int, user: CurrentUser | None, text: str) -> None:
    """Neuer Eintrag im Verlauf eines Geräts."""
    db.add(
        InventoryEvent(
            hardware_id=hardware_id,
            user_id=user.user_id if user else None,
            occurred_at=now_utc(),
            text=text[:400],
        )
    )


def _hardware(db: Session, hardware_id: int) -> InventoryHardware:
    row = db.get(InventoryHardware, hardware_id)
    if row is None:
        raise _not_found()
    return row


def _kind(db: Session, kind_id: int) -> InventoryKind:
    row = db.get(InventoryKind, kind_id)
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Unbekannte Hardware-Art"
        )
    return row


def _model(db: Session, model_id: int | None) -> InventoryModel | None:
    if model_id is None:
        return None
    row = db.get(InventoryModel, model_id)
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Unbekanntes Modell"
        )
    return row


def _check_serial(db: Session, serial: str, own_id: int | None) -> None:
    """Eine Seriennummer gehört zu höchstens einem Gerät (ohne Groß- und Kleinschreibung)."""
    if not serial:
        return
    query = select(InventoryHardware).where(
        func.lower(InventoryHardware.serial) == serial.casefold()
    )
    if own_id is not None:
        query = query.where(InventoryHardware.id != own_id)
    other = db.scalars(query.limit(1)).first()
    if other is not None:
        raise _conflict(f"Diese Seriennummer ist schon bei „{other.label}“ eingetragen.")


def _check_inventory_no(db: Session, inventory_no: str | None, own_id: int | None) -> None:
    if inventory_no is None:
        return
    query = select(InventoryHardware).where(InventoryHardware.inventory_no == inventory_no)
    if own_id is not None:
        query = query.where(InventoryHardware.id != own_id)
    other = db.scalars(query.limit(1)).first()
    if other is not None:
        raise _conflict(f"Diese Inventurnummer ist schon bei „{other.label}“ eingetragen.")


def _names(db: Session) -> tuple[dict[int, str], dict[int, tuple[str, str]]]:
    """Namen der Arten und je Modell (Hersteller, Modell)."""
    kinds = {row.id: row.name for row in db.scalars(select(InventoryKind)).all()}
    models = {
        model_id: (maker, model)
        for model_id, model, maker in db.execute(
            select(InventoryModel.id, InventoryModel.name, InventoryMaker.name).join(
                InventoryMaker, InventoryMaker.id == InventoryModel.maker_id
            )
        ).all()
    }
    return kinds, models


def _places(db: Session) -> dict[int, str]:
    """Kurztext je Raum für die Liste."""
    rows = db.execute(
        select(
            InventoryRoom.id,
            InventoryRoom.name,
            InventoryRoom.description,
            InventoryFloor.name,
            InventorySite.name,
        )
        .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        .join(InventorySite, InventorySite.id == InventorySection.site_id)
    ).all()
    return {
        room_id: f"{f'{room} {description}'.strip()} · {site}, {floor}"
        for room_id, room, description, floor, site in rows
    }


def _linked(row: InventoryHardware | None) -> LinkedDevice | None:
    if row is None:
        return None
    return LinkedDevice(
        id=row.id,
        name=row.name,
        label=row.label,
        hostname=row.hostname,
        serial=row.serial,
        status=row.status,
    )


def position_label(row: InventoryPosition) -> str:
    return f"{row.number} {row.name}"


def workplace_label(row: InventoryWorkplace, room: str | None = None) -> str:
    """Arbeitsplätze heißen nach Nummer und Raum, z. B. „AP-012 · Raum 2.14“."""
    return f"{row.number} · {room_label(room)}" if room else row.number


Holders = tuple[dict[int, str], dict[int, str]]


def holders(db: Session) -> Holders:
    """Kurztexte der Stellen und Arbeitsplätze für Listen."""
    rooms = dict(db.execute(select(InventoryRoom.id, InventoryRoom.name)).all())
    return (
        {row.id: position_label(row) for row in db.scalars(select(InventoryPosition)).all()},
        {
            row.id: workplace_label(row, rooms.get(row.room_id) if row.room_id else None)
            for row in db.scalars(select(InventoryWorkplace)).all()
        },
    )


def holder_text(row: InventoryHardware, known: Holders | None) -> str | None:
    if known is None:
        return None
    if row.position_id is not None:
        return known[0].get(row.position_id)
    if row.workplace_id is not None:
        return known[1].get(row.workplace_id)
    return None


Warranties = dict[int, tuple[str, date | None]]


def warranties(db: Session) -> Warranties:
    """Stand und Ende der Garantie je Gerät (nur Geräte, die bei Lenovo abgefragt wurden)."""
    return {
        hardware_id: (state, ends)
        for hardware_id, state, ends in db.execute(
            select(
                InventoryWarranty.hardware_id, InventoryWarranty.status, InventoryWarranty.ends_on
            )
        ).all()
    }


def _summary(
    row: InventoryHardware,
    kinds: dict[int, str],
    models: dict[int, tuple[str, str]],
    places: dict[int, str] | None = None,
    known: Holders | None = None,
    guarantees: Warranties | None = None,
    usage: Usage | None = None,
    departments: dict[int, DepartmentRef] | None = None,
) -> HardwareSummary:
    maker, model = models.get(row.model_id, (None, None)) if row.model_id else (None, None)
    state, ends = (guarantees or {}).get(row.id, (None, None))
    usage = usage or Usage(room_id=row.room_id)
    return HardwareSummary(
        id=row.id,
        name=row.name,
        label=row.label,
        kind_id=row.kind_id,
        kind=kinds.get(row.kind_id, ""),
        maker=maker,
        model=model,
        serial=row.serial,
        inventory_no=row.inventory_no,
        hostname=row.hostname,
        source=row.source,
        status=row.status,
        place=(places or {}).get(row.room_id) if row.room_id else None,
        holder=holder_text(row, known),
        owner=row.owner_name,
        owner_oid=row.owner_oid,
        created_at=row.created_at,
        warranty_end=ends,
        warranty_status=state,
        use=usage.use,
        people=usage.people,
        where=(places or {}).get(usage.room_id) if usage.room_id else None,
        lent=usage.loan,
        todo=usage.todo,
        # `departments` ist nach Name sortiert; Ausgemusterte nutzt niemand mehr
        departments=[]
        if row.status == STATUS_RETIRED
        else [ref for key, ref in (departments or {}).items() if key in usage.departments],
    )


def _day(value: date | None) -> str:
    return f"{value:%d.%m.%Y}" if value else "leer"


def open_loan(db: Session, hardware_id: int) -> InventoryLoan | None:
    """Verleih, in dem das Gerät gerade ist (noch nicht zurück)."""
    return db.scalars(
        select(InventoryLoan)
        .join(InventoryLoanItem, InventoryLoanItem.loan_id == InventoryLoan.id)
        .where(
            InventoryLoanItem.hardware_id == hardware_id, InventoryLoanItem.returned_on.is_(None)
        )
        .limit(1)
    ).first()


def active_issue(db: Session, hardware_id: int) -> InventoryIssue | None:
    """Laufende Ausgabe (Vorbereitung oder bereit), für die das Gerät reserviert ist."""
    return db.scalars(
        select(InventoryIssue)
        .join(InventoryIssueItem, InventoryIssueItem.issue_id == InventoryIssue.id)
        .where(InventoryIssueItem.hardware_id == hardware_id, InventoryIssueItem.active)
        .limit(1)
    ).first()


def loan_ref(loan: InventoryLoan | None) -> LoanRef | None:
    if loan is None:
        return None
    return LoanRef(
        id=loan.id,
        number=loan.number,
        person_name=loan.person_name,
        person_oid=loan.person_oid or None,
        due_on=loan.due_on,
    )


def warranty_out(row: InventoryWarranty | None) -> WarrantyOut | None:
    if row is None:
        return None
    entries: list[WarrantyEntryOut] = []
    for item in row.entries or []:
        if not isinstance(item, dict):
            continue
        entries.append(
            WarrantyEntryOut(
                name=str(item.get("name") or ""),
                type=str(item.get("type") or ""),
                start=_iso_day(item.get("start")),
                end=_iso_day(item.get("end")),
            )
        )
    entries.sort(key=lambda entry: entry.end or date.min, reverse=True)
    return WarrantyOut(
        status=row.status,
        in_warranty=row.in_warranty,
        ends_on=row.ends_on,
        shipped_on=row.shipped_on,
        purchased_on=row.purchased_on,
        country=row.country,
        mtm=row.mtm,
        product=row.product,
        mtm_error=row.mtm_error,
        entries=entries,
        error=row.error,
        checked_at=row.checked_at,
    )


def _iso_day(value: object) -> date | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def psref_out(model: InventoryModel | None) -> PsrefOut | None:
    if model is None or not model.psref_status:
        return None
    specs = [
        PsrefSpecOut(name=str(item.get("name", "")), value=str(item.get("value", "")))
        for item in (model.psref_specs or [])
        if isinstance(item, dict)
    ]
    return PsrefOut(
        url=model.psref_url,
        name=model.psref_name,
        status=model.psref_status,
        error=model.psref_error if model.psref_status == "fehler" else "",
        checked_at=model.psref_checked_at,
        specs=specs if model.psref_status == "ok" else [],
    )


def hardware_out(db: Session, row: InventoryHardware) -> HardwareOut:
    kinds, models = _names(db)
    known = holders(db) if row.position_id or row.workplace_id else None
    guarantee = db.get(InventoryWarranty, row.id)
    usage = usages(db, [row])[row.id]
    base = _summary(
        row,
        kinds,
        models,
        _places(db),
        known,
        {row.id: (guarantee.status, guarantee.ends_on)} if guarantee else None,
        usage,
        department_refs(db),
    )
    kind = db.get(InventoryKind, row.kind_id)
    model = db.get(InventoryModel, row.model_id) if row.model_id else None
    retire = None
    if row.status == STATUS_RETIRED and row.retired_on is not None:
        reason = (
            db.get(InventoryRetireReason, row.retire_reason_id) if row.retire_reason_id else None
        )
        retire = RetireOut(
            retired_on=row.retired_on,
            reason=reason.name if reason else "",
            whereabouts=row.retire_whereabouts or "",
            wiped=row.retire_wiped,
            note=row.retire_note,
        )
    events = db.execute(
        select(InventoryEvent.occurred_at, InventoryEvent.text, User.display_name, User.entra_oid)
        .outerjoin(User, User.id == InventoryEvent.user_id)
        .where(InventoryEvent.hardware_id == row.id)
        .order_by(InventoryEvent.occurred_at.desc(), InventoryEvent.id.desc())
        .limit(EVENTS_MAX)
    ).all()
    place = room_place(db, row.room_id)
    # Kann vom eigenen Raum abweichen: über Arbeitsplatz oder Stelle
    spot = room_spots(db).get(usage.room_id) if usage.room_id else None
    if spot:
        base.room, base.floor, base.site_id = spot.room, spot.floor, spot.site_id
    holder_ref = None
    if row.position_id is not None:
        holder_ref = HolderOut(kind="stelle", id=row.position_id, label=base.holder or "")
    elif row.workplace_id is not None:
        holder_ref = HolderOut(kind="arbeitsplatz", id=row.workplace_id, label=base.holder or "")
    return HardwareOut(
        **base.model_dump(),
        location=LocationOut(**vars(place)) if place else None,
        site_ref=site_ref(db, spot.site_id) if spot else None,
        ninja=NinjaOut(
            ninja_id=row.ninja_id,
            facts=dict(row.ninja_facts or {}),
            seen_at=row.ninja_seen_at,
            missing_since=row.ninja_missing_since,
        )
        if row.ninja_id is not None or row.ninja_facts
        else None,
        connected_to=_linked(db.get(InventoryHardware, row.connected_to_id))
        if row.connected_to_id
        else None,
        monitors=[
            item
            for item in (
                _linked(entry)
                for entry in db.scalars(
                    select(InventoryHardware)
                    .where(InventoryHardware.connected_to_id == row.id)
                    .order_by(InventoryHardware.label, InventoryHardware.id)
                ).all()
            )
            if item is not None
        ],
        psref=psref_out(model),
        warranty=warranty_out(guarantee),
        loan=loan_ref(open_loan(db, row.id)),
        purchased_on=row.purchased_on,
        holder_ref=holder_ref,
        holder_positions=holder_positions(db, row),
        position_id=row.position_id,
        workplace_id=row.workplace_id,
        model_id=row.model_id,
        maker_id=model.maker_id if model else None,
        note=row.note,
        has_storage=bool(kind and kind.has_storage),
        retire=retire,
        events=[
            EventOut(
                occurred_at=at,
                who=name or "Werkbank",
                who_oid=oid.lower() if oid else None,
                text=text,
            )
            for at, text, name, oid in events
        ],
    )


def _details(row: InventoryHardware) -> dict[str, object]:
    """Was ins Audit-Log kommt: Kennungen des Geräts, keine Personen."""
    return {
        "name": row.name,
        "art": row.kind_id,
        "seriennummer": row.serial,
        "inventurnummer": row.inventory_no,
        "status": row.status,
    }


def _room(db: Session, room_id: int | None) -> InventoryRoom | None:
    if room_id is None:
        return None
    row = db.get(InventoryRoom, room_id)
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Unbekannter Raum"
        )
    return row


def _holder(
    db: Session, position_id: int | None, workplace_id: int | None
) -> tuple[InventoryPosition | None, InventoryWorkplace | None]:
    if position_id is not None and workplace_id is not None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Ein Gerät gehört entweder zu einer Stelle oder zu einem Arbeitsplatz.",
        )
    # Festhalten, damit sie nicht gleichzeitig gelöscht wird (Gegenstück: personnel_list.usage)
    position = (
        db.get(InventoryPosition, position_id, with_for_update={"read": True, "key_share": True})
        if position_id is not None
        else None
    )
    if position_id is not None and position is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Unbekannte Stelle"
        )
    workplace = db.get(InventoryWorkplace, workplace_id) if workplace_id is not None else None
    if workplace_id is not None and workplace is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Unbekannter Arbeitsplatz"
        )
    return position, workplace


def holder_label(position: InventoryPosition | None, workplace: InventoryWorkplace | None) -> str:
    """Für den Verlauf, z. B. „Stelle ST-004 Sachbearbeitung“."""
    if position is not None:
        return f"Stelle {position_label(position)}"
    if workplace is not None:
        return f"Arbeitsplatz {workplace_label(workplace)}"
    return "niemand"


def place_label(place: RoomPlace | None) -> str:
    """Kurzform für den Verlauf, z. B. „Raum 1.12 (Verwaltung Nord, 1. OG)“."""
    if place is None:
        return "kein Raum"
    return f"{room_label(place.room)} ({place.site}, {place.floor})"


def _model_label(db: Session, model: InventoryModel | None) -> str:
    if model is None:
        return "kein Modell"
    maker = db.get(InventoryMaker, model.maker_id)
    return f"{maker.name if maker else ''} {model.name}".strip()


# --- Hardware --------------------------------------------------------------------------------


class KindChoice(BaseModel):
    id: int
    name: str


def site_choices(db: Session, used: Iterable[int | None]) -> list[SiteRef]:
    """Standorte, an denen etwas ist, nach Namen."""
    wanted = {site_id for site_id in used if site_id is not None}
    return [site for site in site_refs(db) if site.id in wanted]


class HardwareListOut(BaseModel):
    items: list[HardwareSummary]
    # Treffer insgesamt (Status, Art, Suche), für „Mehr anzeigen“
    total: int
    # Arten, die es mit diesem Status gibt (für den Filter)
    kinds: list[KindChoice]
    # IDs aller Treffer, für „Alle N Treffer wählen“ bei der Mehrfachbearbeitung
    ids: list[int] = []
    # Gruppen der ganzen Trefferliste mit Anzahl (nur beim Gruppieren)
    groups: list[GroupCount] = []
    # Zahl je Status und offene Punkte, beides über den ganzen Bestand ohne Suche und Filter
    counts: dict[str, int] = {}
    todo: TodoSummary = TodoSummary()
    # Standorte, an denen etwas ist, für den Filter und die Marke
    sites: list[SiteRef] = []
    # Abteilungen, die Geräte nutzen, für den Filter
    departments: list[DepartmentRef] = []


def _matches(needle: str, values: list[str | None]) -> bool:
    return any(needle in (value or "").casefold() for value in values)


HardwareState = Literal[
    "aktiv",
    "zugeordnet",
    "rack",
    "frei",
    "verliehen",
    "reserviert",
    "ungeklaert",
    "ausgemustert",
    "alle",
]
ReasonFilter = Literal["", "ueberfaellig", "weg", "rueckgabe"]


# Sortieren und Gruppieren der Liste (Schlüssel wie in der Oberfläche)
def _department_names(entry: HardwareSummary) -> str:
    return ", ".join(department.name for department in entry.departments)


HARDWARE_SORTS: dict[str, Callable[[HardwareSummary], object]] = {
    "geraet": lambda entry: entry.label,
    "art": lambda entry: entry.kind,
    "modell": lambda entry: " ".join(part for part in (entry.maker, entry.model) if part),
    "seriennummer": lambda entry: entry.serial,
    "inventurnummer": lambda entry: entry.inventory_no,
    "standort": lambda entry: entry.where,
    "bei": lambda entry: (
        entry.lent.person.name if entry.lent else ", ".join(person.name for person in entry.people)
    ),
    "abteilung": _department_names,
    "herkunft": lambda entry: entry.source,
    "angelegt": lambda entry: entry.created_at,
    "garantie": lambda entry: entry.warranty_end,
}
HARDWARE_GROUPS: dict[str, Callable[[HardwareSummary], str]] = {
    # Geteilter Arbeitsplatz: je Kombination eine eigene Gruppe
    "abteilung": _department_names,
    "art": lambda entry: entry.kind,
    "hersteller": lambda entry: entry.maker or "",
    "standort": lambda entry: entry.where or "",
    "herkunft": lambda entry: entry.source,
}


def arranged_hardware(
    summaries: list[HardwareSummary], sort: str, group: str
) -> tuple[list[HardwareSummary], list[GroupCount]]:
    """Treffer sortiert (Vorgabe: Anzeigename) und bei Gruppierung nach Gruppen zusammengelegt."""
    rows = ordered(summaries, sort, HARDWARE_SORTS, "geraet-auf", lambda entry: entry.id)
    return grouped(rows, group, HARDWARE_GROUPS)


WarrantyFilter = Literal["", "bald", "laeuft", "abgelaufen", "keine"]
# „Garantie endet bald“: so viele Tage im Voraus
WARRANTY_SOON_DAYS = 90


def warranty_matches(entry: HardwareSummary, wanted: str, today: date) -> bool:
    """Filter nach Garantie; leer: alle."""
    ends = entry.warranty_end
    if wanted == "bald":
        return ends is not None and today <= ends <= today + timedelta(days=WARRANTY_SOON_DAYS)
    if wanted == "laeuft":
        return ends is not None and ends >= today
    if wanted == "abgelaufen":
        return ends is not None and ends < today
    if wanted == "keine":
        return entry.warranty_status is not None and ends is None
    return True


def state_matches(entry: HardwareSummary, state: HardwareState) -> bool:
    """Status der Liste: im Bestand, ausgemustert oder nach Verwendung."""
    if state == "alle":
        return True
    if state in (STATUS_ACTIVE, STATUS_RETIRED):
        return entry.status == state
    return entry.use == state


def all_hardware(db: Session) -> list[HardwareSummary]:
    """Der ganze Bestand mit Verwendung, sortiert nach Anzeigename."""
    rows = list(
        db.scalars(
            select(InventoryHardware).order_by(
                func.lower(InventoryHardware.label), InventoryHardware.id
            )
        )
    )
    kinds, models = _names(db)
    places = _places(db)
    known = holders(db)
    guarantees = warranties(db)
    found = usages(db, rows)
    spots = room_spots(db)
    lifetimes = dict(db.execute(select(InventoryKind.id, InventoryKind.lifetime_years)).all())
    departments = department_refs(db)
    today = now_utc().date()
    summaries = []
    for row in rows:
        usage = found[row.id]
        entry = _summary(row, kinds, models, places, known, guarantees, usage, departments)
        if usage.room_id and (spot := spots.get(usage.room_id)):
            entry.room, entry.floor, entry.site_id = spot.room, spot.floor, spot.site_id
        entry.renewal_due = row.status == STATUS_ACTIVE and is_due(
            row, lifetimes.get(row.kind_id), today
        )
        summaries.append(entry)
    return summaries


def filtered_hardware(
    everything: list[HardwareSummary],
    state: HardwareState,
    q: str,
    kind: int | None,
    warranty: WarrantyFilter = "",
    reason: ReasonFilter = "",
    site: int | None = None,
    renewal: bool = False,
    department: int | None = None,
) -> tuple[list[HardwareSummary], dict[int, str]]:
    """Treffer nach Status, Art, Garantie, offenem Punkt, Standort (0 = ohne), fälliger Erneuerung,
    Abteilung (0 = ohne) und Suche; zweiter Wert: Arten mit diesem Status."""
    summaries = [entry for entry in everything if state_matches(entry, state)]
    present = {entry.kind_id: entry.kind for entry in summaries}
    if kind is not None:
        summaries = [entry for entry in summaries if entry.kind_id == kind]
    if site is not None:
        summaries = [entry for entry in summaries if (entry.site_id or 0) == site]
    if department is not None:
        summaries = [
            entry
            for entry in summaries
            if department in ([ref.id for ref in entry.departments] or [0])
        ]
    if renewal:
        summaries = [entry for entry in summaries if entry.renewal_due]
    if warranty:
        today = now_utc().date()
        summaries = [entry for entry in summaries if warranty_matches(entry, warranty, today)]
    if reason:
        summaries = [
            entry for entry in summaries if any(todo.reason == reason for todo in entry.todo)
        ]
    needle = q.strip().casefold()
    if needle:
        summaries = [
            entry
            for entry in summaries
            if _matches(
                needle,
                [
                    entry.name,
                    entry.kind,
                    entry.maker,
                    entry.model,
                    entry.serial,
                    entry.inventory_no,
                    entry.hostname,
                    entry.place,
                    entry.where,
                    entry.holder,
                    entry.lent.person.name if entry.lent else None,
                    *(person.name for person in entry.people),
                    *(department.name for department in entry.departments),
                ],
            )
        ]
    return summaries, present


@router.get("/hardware")
def list_hardware(
    user: Reader,
    db: DbDep,
    state: Annotated[HardwareState, Query()] = "aktiv",
    q: Annotated[str, Query(max_length=100)] = "",
    kind: Annotated[int | None, Query(ge=1, le=2_000_000_000)] = None,
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
    limit: Annotated[int, Query(ge=1, le=PAGE_MAX)] = PAGE_SIZE,
    sort: SortQuery = "",
    group: GroupQuery = "",
    warranty: Annotated[WarrantyFilter, Query()] = "",
    reason: Annotated[ReasonFilter, Query()] = "",
    site: Annotated[int | None, Query(ge=0, le=MAX_DB_ID)] = None,
    renewal: bool = False,
    department: Annotated[int | None, Query(ge=0, le=MAX_DB_ID)] = None,
) -> HardwareListOut:
    """Geräte seitenweise nach Status; ``q`` sucht in Bezeichnung, Art, Hersteller, Modell,
    Serien- und Inventurnummer, Hostname, Standort, Zuordnung, Personen und Abteilung."""
    everything = all_hardware(db)
    summaries, present = filtered_hardware(
        everything, state, q, kind, warranty, reason, site, renewal, department
    )
    summaries, groups = arranged_hardware(summaries, sort, group)
    used = {ref.id for entry in everything for ref in entry.departments}
    return HardwareListOut(
        items=summaries[offset : offset + limit],
        total=len(summaries),
        kinds=[
            KindChoice(id=key, name=name)
            for key, name in sorted(present.items(), key=lambda item: item[1].casefold())
        ],
        ids=[entry.id for entry in summaries],
        groups=groups,
        counts={
            key: sum(state_matches(entry, key) for entry in everything)
            for key in get_args(HardwareState)
        },
        todo=todo_summary({entry.id: entry.todo for entry in everything}),
        sites=site_choices(db, (entry.site_id for entry in everything)),
        departments=[ref for key, ref in department_refs(db).items() if key in used],
    )


def new_hardware(
    db: Session, request: Request, user: CurrentUser, body: HardwareCreate
) -> InventoryHardware:
    """Prüft und legt an, mit Verlauf und Audit-Eintrag; gespeichert wird beim Aufrufer (auch
    beim Anlegen eines Geräts im Rack)."""
    kind = _kind(db, body.kind_id)
    model = _model(db, body.model_id)
    room = _room(db, body.room_id)
    position, workplace = _holder(db, body.position_id, body.workplace_id)
    _check_serial(db, body.serial, None)
    _check_inventory_no(db, body.inventory_no, None)
    row = InventoryHardware(
        kind_id=kind.id,
        model_id=model.id if model else None,
        name=body.name,
        serial=body.serial,
        hostname=body.hostname,
        note=body.note,
        purchased_on=body.purchased_on,
        inventory_no=body.inventory_no,
        room_id=room.id if room else None,
        position_id=position.id if position else None,
        workplace_id=workplace.id if workplace else None,
        source=SOURCE_MANUAL,
        status=STATUS_ACTIVE,
    )
    db.add(row)
    db.flush()
    add_event(db, row.id, user, "Von Hand erfasst")
    if room is not None:
        add_event(db, row.id, user, f"Standort: {place_label(room_place(db, room.id))}")
    if position is not None or workplace is not None:
        add_event(db, row.id, user, f"Zugeordnet: {holder_label(position, workplace)}")
    if body.inventory_no:
        add_event(db, row.id, user, f"Inventurnummer gesetzt: {body.inventory_no}")
    _audit(db, request, user, "geraet_angelegt", "geraet", row.id, _details(row))
    return row


@router.post("/hardware", status_code=status.HTTP_201_CREATED)
def create_hardware(request: Request, body: HardwareCreate, user: Editor, db: DbDep) -> HardwareOut:
    row = new_hardware(db, request, user, body)
    db.commit()
    db.refresh(row)
    return hardware_out(db, row)


@router.get("/hardware/{hardware_id}")
def read_hardware(hardware_id: ObjectId, user: Reader, db: DbDep) -> HardwareOut:
    return hardware_out(db, _hardware(db, hardware_id))


def _check_assignable(
    db: Session,
    row: InventoryHardware,
    position: InventoryPosition | None,
    workplace: InventoryWorkplace | None,
) -> None:
    """Verliehene und für eine Ausgabe reservierte Geräte bekommt sonst niemand."""
    if position is None and workplace is None:
        return
    if open_loan(db, row.id) is not None:
        raise _conflict(
            "Das Gerät ist verliehen. Trag zuerst die Rückgabe ein, dann kannst du es zuordnen."
        )
    issue = active_issue(db, row.id)
    if issue is not None and (row.position_id, row.workplace_id) != (
        position.id if position else None,
        workplace.id if workplace else None,
    ):
        raise _conflict(
            f"Das Gerät ist für die Ausgabe {issue.number} reserviert. Es wird mit der Übergabe "
            "zugeordnet."
        )


def _move(
    db: Session,
    user: CurrentUser,
    row: InventoryHardware,
    position: InventoryPosition | None,
    workplace: InventoryWorkplace | None,
) -> str | None:
    """Trägt die neue Zuordnung ein, auch im Verlauf beider Seiten; Text für das Gerät."""
    target = (position.id if position else None, workplace.id if workplace else None)
    if (row.position_id, row.workplace_id) == target:
        return None
    old_position = db.get(InventoryPosition, row.position_id) if row.position_id else None
    old_workplace = db.get(InventoryWorkplace, row.workplace_id) if row.workplace_id else None
    label = ", ".join(part for part in (row.label, row.inventory_no or row.serial) if part)
    for text, owners in (
        (f"Gerät entfernt: {label}", (old_position, old_workplace)),
        (f"Gerät zugeordnet: {label}", (position, workplace)),
    ):
        for owner in owners:
            if owner is not None:
                db.add(
                    InventoryEvent(
                        position_id=owner.id if isinstance(owner, InventoryPosition) else None,
                        workplace_id=owner.id if isinstance(owner, InventoryWorkplace) else None,
                        user_id=user.user_id,
                        occurred_at=now_utc(),
                        text=text,
                    )
                )
    row.position_id, row.workplace_id = target
    # Der Vermerk „gehört der Nachfolge“ galt nur für die bisherige Stelle
    row.owner_oid, row.owner_name = None, ""
    return (
        f"Zuordnung: {holder_label(old_position, old_workplace)} → "
        f"{holder_label(position, workplace)}"
    )


def _holder_details(row: InventoryHardware) -> dict[str, object]:
    return {
        **_details(row),
        "stelle": row.position_id,
        "arbeitsplatz": row.workplace_id,
        "raum": row.room_id,
    }


class HolderIn(BaseModel):
    """Neue Zuordnung; ohne Stelle und Arbeitsplatz gehört das Gerät danach niemandem."""

    position_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    workplace_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    # Eigener Raum danach; leer: Der Ort kommt über Stelle oder Arbeitsplatz
    room_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    # Wem es beim Öffnen gehörte: Hat es inzwischen jemand anders vergeben, wird nichts geändert
    before_position_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    before_workplace_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    # Nur geprüft, wenn mitgeschickt: Die Auswahl freier Geräte kennt den Raum nicht
    before_room_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)


@router.put("/hardware/{hardware_id}/holder")
def set_holder(
    request: Request, hardware_id: ObjectId, body: HolderIn, user: Editor, db: DbDep
) -> HardwareOut:
    """Ordnet ein Gerät zu, ohne die übrigen Angaben anzufassen."""
    from werkbank.modules.inventory.person_change import lock_changes

    # Wie beim Zusammenführen von Stellen und beim Verleih zuerst die Reihe, dann das Gerät
    lock_changes(db)
    row = db.get(InventoryHardware, hardware_id, with_for_update=True)
    if row is None:
        raise _not_found()
    if row.status == STATUS_RETIRED:
        raise _conflict("Das Gerät ist ausgemustert.")
    stale_room = "before_room_id" in body.model_fields_set and row.room_id != body.before_room_id
    if stale_room or (row.position_id, row.workplace_id) != (
        body.before_position_id,
        body.before_workplace_id,
    ):
        raise _conflict("Das Gerät wurde inzwischen anders zugeordnet. Lade die Seite neu.")
    room = _room(db, body.room_id)
    position, workplace = _holder(db, body.position_id, body.workplace_id)
    _check_assignable(db, row, position, workplace)
    before = _holder_details(row)
    changes = [text for text in (_move(db, user, row, position, workplace),) if text]
    if row.room_id != (room.id if room else None):
        changes.append(
            f"Standort: {place_label(room_place(db, row.room_id))} → "
            f"{place_label(room_place(db, room.id if room else None))}"
        )
        row.room_id = room.id if room else None
    if changes:
        add_event(db, row.id, user, "Geändert: " + "; ".join(changes))
        details: dict[str, object] = {"vorher": before, "nachher": _holder_details(row)}
        _audit(db, request, user, "geraet_zugeordnet", "geraet", row.id, details)
    db.commit()
    db.refresh(row)
    return hardware_out(db, row)


@router.put("/hardware/{hardware_id}")
def update_hardware(
    request: Request, hardware_id: ObjectId, body: HardwareIn, user: Editor, db: DbDep
) -> HardwareOut:
    from werkbank.modules.inventory.person_change import lock_changes

    lock_changes(db)
    row = _hardware(db, hardware_id)
    kind = _kind(db, body.kind_id)
    model = _model(db, body.model_id)
    room = _room(db, body.room_id)
    position, workplace = _holder(db, body.position_id, body.workplace_id)
    if row.ninja_id is not None and (
        body.hostname != row.hostname or body.serial.casefold() != row.serial.casefold()
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Hostname und Seriennummer kommen aus NinjaOne und sind hier nicht änderbar.",
        )
    _check_serial(db, body.serial, row.id)
    _check_assignable(db, row, position, workplace)
    before = _details(row)
    changes: list[str] = []
    if row.name != body.name:
        changes.append(f"Bezeichnung: {row.name} → {body.name}")
    if row.kind_id != kind.id:
        old = db.get(InventoryKind, row.kind_id)
        changes.append(f"Art: {old.name if old else ''} → {kind.name}")
    if row.model_id != (model.id if model else None):
        old_model = db.get(InventoryModel, row.model_id) if row.model_id else None
        changes.append(f"Modell: {_model_label(db, old_model)} → {_model_label(db, model)}")
    if row.serial != body.serial:
        changes.append(f"Seriennummer: {row.serial or 'leer'} → {body.serial or 'leer'}")
    if row.hostname != body.hostname:
        changes.append(f"Hostname: {row.hostname or 'leer'} → {body.hostname or 'leer'}")
    if row.note != body.note:
        changes.append("Notiz geändert")
    if row.purchased_on != body.purchased_on:
        changes.append(f"Anschaffung: {_day(row.purchased_on)} → {_day(body.purchased_on)}")
    if row.room_id != (room.id if room else None):
        before_place = place_label(room_place(db, row.room_id))
        after_place = place_label(room_place(db, room.id if room else None))
        changes.append(f"Standort: {before_place} → {after_place}")
    if moved := _move(db, user, row, position, workplace):
        changes.append(moved)
    row.kind_id = kind.id
    row.model_id = model.id if model else None
    row.name = body.name
    row.serial = body.serial
    row.hostname = body.hostname
    row.note = body.note
    row.purchased_on = body.purchased_on
    row.room_id = room.id if room else None
    if changes:
        add_event(db, row.id, user, "Geändert: " + "; ".join(changes))
        _audit(
            db,
            request,
            user,
            "geraet_geaendert",
            "geraet",
            row.id,
            {"vorher": before, "nachher": _details(row)},
        )
    db.commit()
    db.refresh(row)
    return hardware_out(db, row)


@router.put("/hardware/{hardware_id}/inventory-no")
def set_inventory_no(
    request: Request, hardware_id: ObjectId, body: InventoryNoIn, user: Editor, db: DbDep
) -> HardwareOut:
    """Setzt, ändert oder entfernt die Inventurnummer. Die Oberfläche fragt vorher nach."""
    row = _hardware(db, hardware_id)
    if row.inventory_no == body.inventory_no:
        return hardware_out(db, row)
    _check_inventory_no(db, body.inventory_no, row.id)
    before = row.inventory_no
    row.inventory_no = body.inventory_no
    if body.inventory_no is None:
        text = f"Inventurnummer entfernt (vorher {before})"
    elif before is None:
        text = f"Inventurnummer gesetzt: {body.inventory_no}"
    else:
        text = f"Inventurnummer geändert: {before} → {body.inventory_no}"
    add_event(db, row.id, user, text)
    _audit(
        db,
        request,
        user,
        "inventurnummer",
        "geraet",
        row.id,
        {"vorher": before, "nachher": body.inventory_no},
    )
    db.commit()
    db.refresh(row)
    return hardware_out(db, row)


def retire(
    db: Session, request: Request, user: CurrentUser, row: InventoryHardware, body: RetireIn
) -> None:
    """Prüft und mustert aus, mit Verlauf und Audit-Eintrag; gespeichert wird beim Aufrufer."""
    if row.status == STATUS_RETIRED:
        raise _conflict("Das Gerät ist schon ausgemustert.")
    if open_loan(db, row.id) is not None:
        raise _conflict("Das Gerät ist verliehen. Trag zuerst die Rückgabe ein.")
    if active_issue(db, row.id) is not None:
        raise _conflict("Das Gerät ist für eine Ausgabe reserviert. Brich zuerst die Ausgabe ab.")
    reason = db.get(InventoryRetireReason, body.reason_id)
    if reason is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Unbekannter Grund"
        )
    # Ein Tag Spielraum: Kurz nach Mitternacht ist es in Deutschland schon der nächste Tag.
    if body.retired_on > now_utc().date() + timedelta(days=1):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Das Datum darf nicht in der Zukunft liegen.",
        )
    kind = db.get(InventoryKind, row.kind_id)
    has_storage = bool(kind and kind.has_storage)
    if has_storage and not body.wiped:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Bitte bestätige, dass der Datenträger gelöscht oder vernichtet ist.",
        )
    # Ausgemustert gehört es niemandem mehr
    row.owner_oid, row.owner_name = None, ""
    row.status = STATUS_RETIRED
    row.retired_on = body.retired_on
    row.retire_reason_id = reason.id
    row.retire_whereabouts = body.whereabouts
    row.retire_wiped = body.wiped if has_storage else None
    row.retire_note = body.note
    text = (
        f"Ausgemustert am {body.retired_on:%d.%m.%Y}: "
        f"{reason.name}, {WHEREABOUTS[body.whereabouts]}"
    )
    if has_storage:
        text += ", Datenträger gelöscht oder vernichtet"
    if body.note:
        text += f". Notiz: {body.note}"
    add_event(db, row.id, user, text)
    _audit(
        db,
        request,
        user,
        "ausgemustert",
        "geraet",
        row.id,
        {
            **_details(row),
            "grund": reason.name,
            "verbleib": body.whereabouts,
            "datum": body.retired_on.isoformat(),
            "datentraeger_geloescht": row.retire_wiped,
        },
    )


@router.post("/hardware/{hardware_id}/retire")
def retire_hardware(
    request: Request, hardware_id: ObjectId, body: RetireIn, user: Editor, db: DbDep
) -> HardwareOut:
    """Mustert ein Gerät aus. Es bleibt mit Verlauf erhalten."""
    row = _hardware(db, hardware_id)
    retire(db, request, user, row, body)
    db.commit()
    db.refresh(row)
    return hardware_out(db, row)


@router.post("/hardware/{hardware_id}/reactivate")
def reactivate_hardware(
    request: Request, hardware_id: ObjectId, user: Editor, db: DbDep
) -> HardwareOut:
    """Nimmt ein ausgemustertes Gerät wieder in Betrieb, z. B. nach einem Versehen."""
    row = _hardware(db, hardware_id)
    if row.status != STATUS_RETIRED:
        raise _conflict("Das Gerät ist nicht ausgemustert.")
    row.status = STATUS_ACTIVE
    row.retired_on = None
    row.retire_reason_id = None
    row.retire_whereabouts = None
    row.retire_wiped = None
    row.retire_note = ""
    add_event(db, row.id, user, "Wieder in Betrieb genommen")
    _audit(db, request, user, "wieder_in_betrieb", "geraet", row.id, _details(row))
    db.commit()
    db.refresh(row)
    return hardware_out(db, row)


# --- Stammdaten ------------------------------------------------------------------------------


def _responsible_columns() -> list[InstrumentedAttribute[int | None]]:
    """Wo eine Abteilung für Netze, VLANs, DNS-Zonen, öffentliche Blöcke, Racks und Geräte
    zuständig oder am Pflegebereich hinterlegt ist"""
    # Spät importiert: Netz und Racks hängen selbst am IT-Bestand
    from werkbank.modules.network.models import (
        NetArea,
        NetIpBlock,
        NetParent,
        NetSubnet,
        NetVlan,
        NetZone,
    )
    from werkbank.modules.racks.models import Rack, RackDevice

    return [
        NetArea.department_id,
        NetSubnet.department_id,
        NetParent.department_id,
        NetVlan.department_id,
        NetZone.department_id,
        NetIpBlock.department_id,
        Rack.department_id,
        RackDevice.department_id,
    ]


def _rack_role_column() -> InstrumentedAttribute[int | None]:
    from werkbank.modules.racks.models import RackDevice

    return RackDevice.role_id


def master_data(db: Session) -> MasterDataOut:
    kind_use = dict(
        db.execute(
            select(InventoryHardware.kind_id, func.count()).group_by(InventoryHardware.kind_id)
        ).all()
    )
    model_use = dict(
        db.execute(
            select(InventoryHardware.model_id, func.count())
            .where(InventoryHardware.model_id.is_not(None))
            .group_by(InventoryHardware.model_id)
        ).all()
    )
    reason_use = dict(
        db.execute(
            select(InventoryHardware.retire_reason_id, func.count())
            .where(InventoryHardware.retire_reason_id.is_not(None))
            .group_by(InventoryHardware.retire_reason_id)
        ).all()
    )
    department_use: dict[int | None, int] = dict(
        db.execute(
            select(InventoryPosition.department_id, func.count())
            .where(InventoryPosition.department_id.is_not(None))
            .group_by(InventoryPosition.department_id)
        ).all()
    )
    # Abteilungen an Pool-Arbeitsplätzen zählen mit
    for department_id, count in db.execute(
        select(InventoryWorkplace.department_id, func.count())
        .where(InventoryWorkplace.department_id.is_not(None))
        .group_by(InventoryWorkplace.department_id)
    ).all():
        department_use[department_id] = department_use.get(department_id, 0) + count
    # Zuständig für Netze, Racks und Geräte
    for column in _responsible_columns():
        for department_id, count in db.execute(
            select(column, func.count()).where(column.is_not(None)).group_by(column)
        ).all():
            department_use[department_id] = department_use.get(department_id, 0) + count
    purpose_use = dict(
        db.execute(
            select(InventoryWorkplace.purpose_id, func.count())
            .where(InventoryWorkplace.purpose_id.is_not(None))
            .group_by(InventoryWorkplace.purpose_id)
        ).all()
    )
    role_column = _rack_role_column()
    role_use = dict(
        db.execute(
            select(role_column, func.count()).where(role_column.is_not(None)).group_by(role_column)
        ).all()
    )
    models_by_maker: dict[int, list[ModelOut]] = {}
    for model in db.scalars(
        select(InventoryModel).order_by(func.lower(InventoryModel.name), InventoryModel.id)
    ).all():
        models_by_maker.setdefault(model.maker_id, []).append(
            ModelOut(id=model.id, name=model.name, used=model_use.get(model.id, 0))
        )
    return MasterDataOut(
        kinds=[
            KindOut(
                id=row.id,
                name=row.name,
                has_storage=row.has_storage,
                used=kind_use.get(row.id, 0),
                lifetime_years=row.lifetime_years,
            )
            for row in db.scalars(
                select(InventoryKind).order_by(func.lower(InventoryKind.name), InventoryKind.id)
            ).all()
        ],
        makers=[
            MakerOut(id=row.id, name=row.name, models=models_by_maker.get(row.id, []))
            for row in db.scalars(
                select(InventoryMaker).order_by(func.lower(InventoryMaker.name), InventoryMaker.id)
            ).all()
        ],
        reasons=[
            ReasonOut(id=row.id, name=row.name, used=reason_use.get(row.id, 0))
            for row in db.scalars(
                select(InventoryRetireReason).order_by(
                    func.lower(InventoryRetireReason.name), InventoryRetireReason.id
                )
            ).all()
        ],
        departments=[
            DepartmentOut(**ref.model_dump(), used=department_use.get(ref.id, 0))
            for ref in department_refs(db).values()
        ],
        purposes=[
            PurposeOut(id=row.id, name=row.name, used=purpose_use.get(row.id, 0))
            for row in db.scalars(
                select(InventoryWorkplacePurpose).order_by(
                    func.lower(InventoryWorkplacePurpose.name), InventoryWorkplacePurpose.id
                )
            ).all()
        ],
        rack_roles=[
            RackRoleOut(id=row.id, name=row.name, color=row.color, used=role_use.get(row.id, 0))
            for row in db.scalars(
                select(InventoryRackRole).order_by(
                    func.lower(InventoryRackRole.name), InventoryRackRole.id
                )
            ).all()
        ],
        kits=kits_out(db),
    )


def kits_out(db: Session) -> list[KitOut]:
    kit_use = dict(
        db.execute(
            select(InventoryWorkplace.kit_id, func.count())
            .where(InventoryWorkplace.kit_id.is_not(None))
            .group_by(InventoryWorkplace.kit_id)
        ).all()
    )
    kinds_by_row: dict[int, list[int]] = {}
    for row_id, kind_id in db.execute(
        select(InventoryKitRowKind.row_id, InventoryKitRowKind.kind_id).order_by(
            InventoryKitRowKind.kind_id
        )
    ).all():
        kinds_by_row.setdefault(row_id, []).append(kind_id)
    rows_by_kit: dict[int, list[KitRowOut]] = {}
    for kit_row in db.scalars(
        select(InventoryKitRow).order_by(InventoryKitRow.position, InventoryKitRow.id)
    ).all():
        rows_by_kit.setdefault(kit_row.kit_id, []).append(
            KitRowOut(
                label=kit_row.label,
                count=kit_row.count,
                kind_ids=kinds_by_row.get(kit_row.id, []),
            )
        )
    return [
        KitOut(
            id=kit.id,
            name=kit.name,
            used=kit_use.get(kit.id, 0),
            rows=rows_by_kit.get(kit.id, []),
        )
        for kit in db.scalars(
            select(InventoryKit).order_by(func.lower(InventoryKit.name), InventoryKit.id)
        ).all()
    ]


NamedTable = (
    type[InventoryKind]
    | type[InventoryMaker]
    | type[InventoryRetireReason]
    | type[InventoryDepartment]
    | type[InventoryWorkplacePurpose]
    | type[InventoryRackRole]
    | type[InventoryKit]
)


def _name_free(db: Session, model: NamedTable, name: str, own_id: int | None) -> None:
    query = select(model).where(func.lower(model.name) == func.lower(name))
    if own_id is not None:
        query = query.where(model.id != own_id)
    if db.scalars(query.limit(1)).first() is not None:
        raise _conflict("Diesen Namen gibt es schon.")


@router.get("/master-data")
def read_master_data(user: Reader, db: DbDep) -> MasterDataOut:
    return master_data(db)


@router.post("/kinds", status_code=status.HTTP_201_CREATED)
def create_kind(request: Request, body: KindIn, user: Editor, db: DbDep) -> MasterDataOut:
    _name_free(db, InventoryKind, body.name, None)
    row = InventoryKind(name=body.name, has_storage=body.has_storage)
    db.add(row)
    db.flush()
    _audit(db, request, user, "art_angelegt", "art", row.id, {"name": row.name})
    db.commit()
    return master_data(db)


@router.put("/kinds/{kind_id}")
def update_kind(
    request: Request, kind_id: ObjectId, body: KindIn, user: Editor, db: DbDep
) -> MasterDataOut:
    row = db.get(InventoryKind, kind_id)
    if row is None:
        raise _not_found()
    _name_free(db, InventoryKind, body.name, row.id)
    before = {"name": row.name, "datentraeger": row.has_storage}
    row.name = body.name
    row.has_storage = body.has_storage
    _audit(
        db,
        request,
        user,
        "art_geaendert",
        "art",
        row.id,
        {"vorher": before, "nachher": {"name": row.name, "datentraeger": row.has_storage}},
    )
    db.commit()
    return master_data(db)


@router.put("/kinds/{kind_id}/lifetime")
def update_kind_lifetime(
    request: Request, kind_id: ObjectId, body: LifetimeIn, user: Editor, db: DbDep
) -> MasterDataOut:
    """Nutzungsdauer einer Art für den Erneuerungsbedarf in der Statistik."""
    row = db.get(InventoryKind, kind_id)
    if row is None:
        raise _not_found()
    before = row.lifetime_years
    row.lifetime_years = body.years
    _audit(
        db,
        request,
        user,
        "art_nutzungsdauer",
        "art",
        row.id,
        {"name": row.name, "vorher": before, "nachher": row.lifetime_years},
    )
    db.commit()
    return master_data(db)


@router.delete("/kinds/{kind_id}")
def delete_kind(request: Request, kind_id: ObjectId, user: Editor, db: DbDep) -> MasterDataOut:
    row = db.get(InventoryKind, kind_id)
    if row is None:
        raise _not_found()
    used = db.scalar(
        select(func.count())
        .select_from(InventoryHardware)
        .where(InventoryHardware.kind_id == row.id)
    )
    if used:
        raise _conflict("Diese Art wird noch von Geräten verwendet.")
    in_kit = db.scalar(
        select(func.count())
        .select_from(InventoryKitRowKind)
        .where(InventoryKitRowKind.kind_id == row.id)
    )
    if in_kit:
        raise _conflict("Diese Art steht noch in einer Ausstattungsvorlage.")
    name = row.name
    db.delete(row)
    _audit(db, request, user, "art_geloescht", "art", kind_id, {"name": name})
    db.commit()
    return master_data(db)


@router.post("/makers", status_code=status.HTTP_201_CREATED)
def create_maker(request: Request, body: NameIn, user: Editor, db: DbDep) -> MasterDataOut:
    _name_free(db, InventoryMaker, body.name, None)
    row = InventoryMaker(name=body.name)
    db.add(row)
    db.flush()
    _audit(db, request, user, "hersteller_angelegt", "hersteller", row.id, {"name": row.name})
    db.commit()
    return master_data(db)


@router.put("/makers/{maker_id}")
def update_maker(
    request: Request, maker_id: ObjectId, body: NameIn, user: Editor, db: DbDep
) -> MasterDataOut:
    row = db.get(InventoryMaker, maker_id)
    if row is None:
        raise _not_found()
    _name_free(db, InventoryMaker, body.name, row.id)
    before = row.name
    row.name = body.name
    _audit(
        db,
        request,
        user,
        "hersteller_geaendert",
        "hersteller",
        row.id,
        {"vorher": before, "nachher": row.name},
    )
    db.commit()
    return master_data(db)


@router.delete("/makers/{maker_id}")
def delete_maker(request: Request, maker_id: ObjectId, user: Editor, db: DbDep) -> MasterDataOut:
    """Löscht den Hersteller samt Modellen, solange kein Gerät eines seiner Modelle nutzt."""
    row = db.get(InventoryMaker, maker_id)
    if row is None:
        raise _not_found()
    used = db.scalar(
        select(func.count())
        .select_from(InventoryHardware)
        .join(InventoryModel, InventoryModel.id == InventoryHardware.model_id)
        .where(InventoryModel.maker_id == row.id)
    )
    if used:
        raise _conflict("Modelle dieses Herstellers werden noch von Geräten verwendet.")
    name = row.name
    for model in db.scalars(select(InventoryModel).where(InventoryModel.maker_id == row.id)).all():
        db.delete(model)
    db.delete(row)
    _audit(db, request, user, "hersteller_geloescht", "hersteller", maker_id, {"name": name})
    db.commit()
    return master_data(db)


@router.post("/makers/{maker_id}/models", status_code=status.HTTP_201_CREATED)
def create_model(
    request: Request, maker_id: ObjectId, body: ModelIn, user: Editor, db: DbDep
) -> MasterDataOut:
    maker = db.get(InventoryMaker, maker_id)
    if maker is None:
        raise _not_found()
    _model_name_free(db, maker.id, body.name, None)
    row = InventoryModel(maker_id=maker.id, name=body.name)
    db.add(row)
    db.flush()
    _audit(
        db,
        request,
        user,
        "modell_angelegt",
        "modell",
        row.id,
        {"hersteller": maker.name, "name": row.name},
    )
    db.commit()
    return master_data(db)


def _model_name_free(db: Session, maker_id: int, name: str, own_id: int | None) -> None:
    query = select(InventoryModel).where(
        InventoryModel.maker_id == maker_id, func.lower(InventoryModel.name) == func.lower(name)
    )
    if own_id is not None:
        query = query.where(InventoryModel.id != own_id)
    if db.scalars(query.limit(1)).first() is not None:
        raise _conflict("Dieses Modell gibt es bei diesem Hersteller schon.")


@router.put("/models/{model_id}")
def update_model(
    request: Request, model_id: ObjectId, body: ModelIn, user: Editor, db: DbDep
) -> MasterDataOut:
    row = db.get(InventoryModel, model_id)
    if row is None:
        raise _not_found()
    _model_name_free(db, row.maker_id, body.name, row.id)
    before = row.name
    row.name = body.name
    _audit(
        db,
        request,
        user,
        "modell_geaendert",
        "modell",
        row.id,
        {"vorher": before, "nachher": row.name},
    )
    db.commit()
    return master_data(db)


@router.delete("/models/{model_id}")
def delete_model(request: Request, model_id: ObjectId, user: Editor, db: DbDep) -> MasterDataOut:
    row = db.get(InventoryModel, model_id)
    if row is None:
        raise _not_found()
    used = db.scalar(
        select(func.count())
        .select_from(InventoryHardware)
        .where(InventoryHardware.model_id == row.id)
    )
    if used:
        raise _conflict("Dieses Modell wird noch von Geräten verwendet.")
    name = row.name
    db.delete(row)
    _audit(db, request, user, "modell_geloescht", "modell", model_id, {"name": name})
    db.commit()
    return master_data(db)


@router.post("/reasons", status_code=status.HTTP_201_CREATED)
def create_reason(request: Request, body: NameIn, user: Editor, db: DbDep) -> MasterDataOut:
    _name_free(db, InventoryRetireReason, body.name, None)
    row = InventoryRetireReason(name=body.name)
    db.add(row)
    db.flush()
    _audit(db, request, user, "grund_angelegt", "grund", row.id, {"name": row.name})
    db.commit()
    return master_data(db)


@router.put("/reasons/{reason_id}")
def update_reason(
    request: Request, reason_id: ObjectId, body: NameIn, user: Editor, db: DbDep
) -> MasterDataOut:
    row = db.get(InventoryRetireReason, reason_id)
    if row is None:
        raise _not_found()
    _name_free(db, InventoryRetireReason, body.name, row.id)
    before = row.name
    row.name = body.name
    _audit(
        db,
        request,
        user,
        "grund_geaendert",
        "grund",
        row.id,
        {"vorher": before, "nachher": row.name},
    )
    db.commit()
    return master_data(db)


@router.delete("/reasons/{reason_id}")
def delete_reason(request: Request, reason_id: ObjectId, user: Editor, db: DbDep) -> MasterDataOut:
    row = db.get(InventoryRetireReason, reason_id)
    if row is None:
        raise _not_found()
    used = db.scalar(
        select(func.count())
        .select_from(InventoryHardware)
        .where(InventoryHardware.retire_reason_id == row.id)
    )
    if used:
        raise _conflict("Dieser Grund ist bei ausgemusterten Geräten eingetragen.")
    name = row.name
    db.delete(row)
    _audit(db, request, user, "grund_geloescht", "grund", reason_id, {"name": name})
    db.commit()
    return master_data(db)


class DepartmentIn(NameIn):
    # Ohne Angabe: beim Anlegen schlägt die Werkbank es vor, beim Ändern bleibt es
    color: PaletteColor | None = None
    short: str | None = Field(default=None, max_length=20)

    @field_validator("short")
    @classmethod
    def short_text(cls, value: str | None) -> str | None:
        return None if value is None else clean_short(value)


@router.post("/departments", status_code=status.HTTP_201_CREATED)
def create_department(
    request: Request, body: DepartmentIn, user: Editor, db: DbDep
) -> MasterDataOut:
    lock_departments(db)
    _name_free(db, InventoryDepartment, body.name, None)
    row = new_department(db, body.name, body.color, body.short)
    details: dict[str, object] = {"name": row.name, "farbe": row.color, "kuerzel": row.short}
    _audit(db, request, user, "abteilung_angelegt", "abteilung", row.id, details)
    db.commit()
    return master_data(db)


@router.put("/departments/{department_id}")
def update_department(
    request: Request, department_id: ObjectId, body: DepartmentIn, user: Editor, db: DbDep
) -> MasterDataOut:
    lock_departments(db)
    row = db.get(InventoryDepartment, department_id, with_for_update=True)
    if row is None:
        raise _not_found()
    _name_free(db, InventoryDepartment, body.name, row.id)
    look = change_look(db, row, body.color, body.short)
    before = row.name
    row.name = body.name
    _audit(
        db,
        request,
        user,
        "abteilung_geaendert",
        "abteilung",
        row.id,
        {"vorher": before, "nachher": row.name, **look},
    )
    db.commit()
    return master_data(db)


@router.delete("/departments/{department_id}")
def delete_department(
    request: Request, department_id: ObjectId, user: Editor, db: DbDep
) -> MasterDataOut:
    row = db.get(InventoryDepartment, department_id, with_for_update=True)
    if row is None:
        raise _not_found()
    used = db.scalar(
        select(func.count())
        .select_from(InventoryPosition)
        .where(InventoryPosition.department_id == row.id)
    )
    if used:
        raise _conflict("Diese Abteilung ist noch bei Stellen eingetragen.")
    if db.scalar(
        select(func.count())
        .select_from(InventoryWorkplace)
        .where(InventoryWorkplace.department_id == row.id)
    ):
        raise _conflict("Diese Abteilung ist noch bei Pool-Arbeitsplätzen eingetragen.")
    if db.scalar(
        select(func.count()).select_from(LicQuota).where(LicQuota.department_id == row.id)
    ):
        raise _conflict("Diese Abteilung hat noch Kontingente in der Lizenzverwaltung.")
    if any(
        db.scalar(select(func.count()).select_from(column.class_).where(column == row.id))
        for column in _responsible_columns()
    ):
        raise _conflict(
            "Diese Abteilung ist noch bei Netzen, VLANs, DNS-Zonen, öffentlichen IP-Blöcken, "
            "Racks oder Geräten zuständig oder an einem Pflegebereich hinterlegt."
        )
    name = row.name
    db.delete(row)
    _audit(db, request, user, "abteilung_geloescht", "abteilung", department_id, {"name": name})
    db.commit()
    return master_data(db)


# --- Zwecke von Pool-Arbeitsplätzen ------------------------------------------------------------


@router.post("/purposes", status_code=status.HTTP_201_CREATED)
def create_purpose(request: Request, body: NameIn, user: Editor, db: DbDep) -> MasterDataOut:
    _name_free(db, InventoryWorkplacePurpose, body.name, None)
    row = InventoryWorkplacePurpose(name=body.name)
    db.add(row)
    db.flush()
    _audit(db, request, user, "zweck_angelegt", "zweck", row.id, {"name": row.name})
    db.commit()
    return master_data(db)


@router.put("/purposes/{purpose_id}")
def update_purpose(
    request: Request, purpose_id: ObjectId, body: NameIn, user: Editor, db: DbDep
) -> MasterDataOut:
    row = db.get(InventoryWorkplacePurpose, purpose_id)
    if row is None:
        raise _not_found()
    _name_free(db, InventoryWorkplacePurpose, body.name, row.id)
    before = row.name
    row.name = body.name
    _audit(
        db,
        request,
        user,
        "zweck_geaendert",
        "zweck",
        row.id,
        {"vorher": before, "nachher": row.name},
    )
    db.commit()
    return master_data(db)


@router.delete("/purposes/{purpose_id}")
def delete_purpose(
    request: Request, purpose_id: ObjectId, user: Editor, db: DbDep
) -> MasterDataOut:
    row = db.get(InventoryWorkplacePurpose, purpose_id)
    if row is None:
        raise _not_found()
    if db.scalar(
        select(func.count())
        .select_from(InventoryWorkplace)
        .where(InventoryWorkplace.purpose_id == row.id)
    ):
        raise _conflict("Dieser Zweck ist noch bei Pool-Arbeitsplätzen eingetragen.")
    name = row.name
    db.delete(row)
    _audit(db, request, user, "zweck_geloescht", "zweck", purpose_id, {"name": name})
    db.commit()
    return master_data(db)


# --- Rollen der Rack-Geräte -------------------------------------------------------------------


class RackRoleIn(NameIn):
    # Ohne Angabe: beim Anlegen die am seltensten genutzte Farbe, beim Ändern unverändert
    color: PaletteColor | None = None

    _role_name = field_validator("name")(clean_role_name)


@router.post("/rack-roles", status_code=status.HTTP_201_CREATED)
def create_rack_role(request: Request, body: RackRoleIn, user: Editor, db: DbDep) -> MasterDataOut:
    rack_role_free(db, body.name, None)
    row = InventoryRackRole(name=body.name, color=body.color or free_role_color(db))
    db.add(row)
    db.flush()
    details: dict[str, object] = {"name": row.name, "farbe": row.color}
    _audit(db, request, user, "rackrolle_angelegt", "rackrolle", row.id, details)
    db.commit()
    return master_data(db)


@router.put("/rack-roles/{role_id}")
def update_rack_role(
    request: Request, role_id: ObjectId, body: RackRoleIn, user: Editor, db: DbDep
) -> MasterDataOut:
    row = db.get(InventoryRackRole, role_id, with_for_update=True)
    if row is None:
        raise _not_found()
    rack_role_free(db, body.name, row.id)
    details = change_role(row, body.name, body.color)
    if details:
        _audit(db, request, user, "rackrolle_geaendert", "rackrolle", row.id, details)
    db.commit()
    return master_data(db)


@router.delete("/rack-roles/{role_id}")
def delete_rack_role(request: Request, role_id: ObjectId, user: Editor, db: DbDep) -> MasterDataOut:
    row = db.get(InventoryRackRole, role_id, with_for_update=True)
    if row is None:
        raise _not_found()
    column = _rack_role_column()
    if db.scalar(select(func.count()).select_from(column.class_).where(column == row.id)):
        raise _conflict("Diese Rolle ist noch bei Geräten unter „Infrastruktur“ eingetragen.")
    name = row.name
    db.delete(row)
    _audit(db, request, user, "rackrolle_geloescht", "rackrolle", role_id, {"name": name})
    db.commit()
    return master_data(db)


# --- Ausstattungsvorlagen ---------------------------------------------------------------------

KIT_ROWS_MAX = 20


class KitRowIn(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    count: int = Field(ge=1, le=9)
    kind_ids: list[int] = Field(min_length=1, max_length=20)

    @field_validator("label")
    @classmethod
    def plain(cls, value: str) -> str:
        return _not_empty(single_line(value))


class KitIn(NameIn):
    rows: list[KitRowIn] = Field(min_length=1, max_length=KIT_ROWS_MAX)


def _kit_rows(db: Session, kit: InventoryKit, rows: list[KitRowIn]) -> None:
    known = set(db.scalars(select(InventoryKind.id)).all())
    for index, entry in enumerate(rows):
        kind_ids = sorted(set(entry.kind_ids))
        if any(kind_id not in known for kind_id in kind_ids):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Unbekannte Hardware-Art"
            )
        kit_row = InventoryKitRow(
            kit_id=kit.id, position=index, label=entry.label, count=entry.count
        )
        db.add(kit_row)
        db.flush()
        for kind_id in kind_ids:
            db.add(InventoryKitRowKind(row_id=kit_row.id, kind_id=kind_id))


def _kit_details(body: KitIn) -> dict[str, object]:
    return {
        "name": body.name,
        "zeilen": [
            {"bezeichnung": row.label, "anzahl": row.count, "arten": sorted(set(row.kind_ids))}
            for row in body.rows
        ],
    }


@router.post("/kits", status_code=status.HTTP_201_CREATED)
def create_kit(request: Request, body: KitIn, user: Editor, db: DbDep) -> MasterDataOut:
    _name_free(db, InventoryKit, body.name, None)
    kit = InventoryKit(name=body.name)
    db.add(kit)
    db.flush()
    _kit_rows(db, kit, body.rows)
    _audit(db, request, user, "vorlage_angelegt", "vorlage", kit.id, _kit_details(body))
    db.commit()
    return master_data(db)


@router.put("/kits/{kit_id}")
def update_kit(
    request: Request, kit_id: ObjectId, body: KitIn, user: Editor, db: DbDep
) -> MasterDataOut:
    kit = db.get(InventoryKit, kit_id)
    if kit is None:
        raise _not_found()
    _name_free(db, InventoryKit, body.name, kit.id)
    kit.name = body.name
    for kit_row in db.scalars(select(InventoryKitRow).where(InventoryKitRow.kit_id == kit.id)):
        db.delete(kit_row)
    db.flush()
    _kit_rows(db, kit, body.rows)
    _audit(db, request, user, "vorlage_geaendert", "vorlage", kit.id, _kit_details(body))
    db.commit()
    return master_data(db)


@router.delete("/kits/{kit_id}")
def delete_kit(request: Request, kit_id: ObjectId, user: Editor, db: DbDep) -> MasterDataOut:
    kit = db.get(InventoryKit, kit_id)
    if kit is None:
        raise _not_found()
    used = db.scalar(
        select(func.count())
        .select_from(InventoryWorkplace)
        .where(InventoryWorkplace.kit_id == kit.id)
    )
    if used:
        raise _conflict("Diese Vorlage ist noch an Arbeitsplätzen gewählt.")
    name = kit.name
    db.delete(kit)
    _audit(db, request, user, "vorlage_geloescht", "vorlage", kit_id, {"name": name})
    db.commit()
    return master_data(db)
