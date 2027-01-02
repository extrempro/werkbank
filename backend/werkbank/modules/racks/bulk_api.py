"""Mehrere Racks oder Geräte auf einmal ändern (design.md „Mehrfachbearbeitung und Export“)."""

from collections.abc import Callable
from datetime import date
from typing import Any, Literal, Self

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.sessions import CurrentUser
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.network.device_links import addresses_text, has_addresses, links_logged
from werkbank.modules.network.responsible import (
    assign_department,
    clear_responsible,
    department_names,
    require_department,
    responsible_text,
)
from werkbank.modules.racks.access_point_links import release_devices
from werkbank.modules.racks.activity import has_network, is_active, kind_label, passive_ids
from werkbank.modules.racks.cables import PATCH, cable_counts, cut_devices, run_names
from werkbank.modules.racks.catalog import Kind
from werkbank.modules.racks.common import (
    FOREIGN,
    RACK_ROLES,
    DbId,
    Reader,
    area_name,
    audit,
    check_area,
    lock_racks,
    log,
    maintainer,
    may_care,
    request_ip,
    touch,
)
from werkbank.modules.racks.devices import device_values
from werkbank.modules.racks.kind_change import change_kind, chosen_passive, kind_problem
from werkbank.modules.racks.models import Rack, RackDevice
from werkbank.modules.racks.places import place_text, take_out
from werkbank.modules.racks.port_vlans import WITH_VLANS
from werkbank.modules.racks.ports import gives_supply
from werkbank.modules.racks.racks import rack_values
from werkbank.modules.racks.roles import check_role, role_name
from werkbank.modules.racks.room_lines import cut_device_lines, line_counts
from werkbank.modules.racks.shared import (
    SHARED_TEXT,
    SHORT_HAS_ADDRESSES,
    SHORT_LOCKED,
    SHORT_NO_DEPARTMENT,
    SHORT_ONLY_ADMIN,
    SHORT_ONLY_PASSIVE,
    can_share,
    locked_ids,
    share,
)
from werkbank.modules.racks.stack_view import drop_empty_stacks, stack_text

router = APIRouter(prefix="/api/racks")
Item = Rack | RackDevice
# Läuft auch im Hintergrund und darf dort länger auf seine Reihe warten
BULK_WAIT_SECONDS = 30


class RackBulk(BaseModel):
    ids: list[DbId] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["bereich", "abteilung", "loeschen"]
    # Neuer Bereich oder neue Stelle; None: keiner
    value: DbId | None = None


class DeviceBulk(BaseModel):
    ids: list[DbId] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal[
        "bereich", "gemeinsam", "abteilung", "rolle", "wartung", "art", "ausbauen", "loeschen"
    ]
    value: DbId | None = None
    # Bei „wartung“; None: leeren
    until: date | None = None
    # Bei „art“; `passive` zählt nur bei „Sonstiges“
    kind: Kind | None = None
    passive: bool = False

    @model_validator(mode="after")
    def value_named(self) -> Self:
        # Entfernen nur ausdrücklich (null), nicht durch eine vergessene Angabe
        if self.action == "rolle" and "value" not in self.model_fields_set:
            raise ValueError("Bitte die Rolle angeben.")
        if (self.action == "art") != (self.kind is not None):
            raise ValueError("Bitte die Art angeben.")
        return self


def _day(value: date | None) -> str:
    return value.strftime("%d.%m.%Y") if value else "ohne"


def _target(db: Session, access: NetAccess, body: RackBulk | DeviceBulk) -> str:
    """Neuer Wert als Text; prüft, ob es ihn gibt und die Person ihn setzen darf."""
    if body.action == "bereich":
        check_area(db, access, body.value)
        return area_name(db, body.value) or "ohne Bereich"
    if body.action == "abteilung":
        require_department(db, body.value)
        return department_names(db).get(body.value or 0, "ohne")
    if body.action == "gemeinsam":
        return SHARED_TEXT
    if body.action == "rolle":
        check_role(db, body.value)
        return role_name(db, body.value) or "ohne"
    if isinstance(body, DeviceBulk) and body.action == "wartung":
        return _day(body.until)
    if isinstance(body, DeviceBulk) and body.kind is not None:
        return kind_label(body.kind, body.passive)
    return "nicht eingebaut" if body.action == "ausbauen" else "gelöscht"


def _missing(plan: Plan, ids: list[int], known: set[int]) -> None:
    for item_id in dict.fromkeys(ids):
        if item_id not in known:
            plan.add_blocked(item_id, "gibt es nicht mehr")


def _assign(plan: Plan, db: Session, row: Item, body: RackBulk | DeviceBulk, target: str) -> None:
    """Bereich und Zuständig sind bei Racks und Geräten gleich."""
    area = body.action == "bereich"
    current = row.area_id if area else row.department_id
    # Eine ältere Stelle ist noch eingetragen: „ohne“ ändert dann etwas
    old = not area and body.value is None and row.position_id is not None
    if current == body.value and not old:
        plan.same.append(row.id)
        return
    before = (area_name(db, current) or "ohne Bereich") if area else responsible_text(db, row)
    plan.add_change(row.id, row.name, before or "ohne", target)


def _share_problem(db: Session, row: RackDevice, access: NetAccess, body: DeviceBulk) -> str:
    """Was an einem gemeinsam genutzten Gerät nicht geht; leer: nichts"""
    if body.action == "gemeinsam":
        if row.shared:
            return ""
        if not can_share(row.kind, row.passive):
            return SHORT_ONLY_PASSIVE
        return SHORT_HAS_ADDRESSES if has_addresses(db, row) else ""
    if not row.shared:
        return ""
    if body.action == "abteilung":
        return SHORT_NO_DEPARTMENT
    if body.action == "bereich" and not access.may_edit(None):
        return SHORT_ONLY_ADMIN
    if body.kind is not None and not can_share(body.kind, body.passive):
        return f"ist {SHARED_TEXT}, das geht nur bei passiven Geräten"
    return ""


def _plan_owner(plan: Plan, db: Session, row: RackDevice, body: DeviceBulk, target: str) -> None:
    """Gemeinsam nutzen und zurück in einen Bereich"""
    if body.action == "gemeinsam" and row.shared:
        plan.same.append(row.id)
        return
    owners = (area_name(db, row.area_id), responsible_text(db, row))
    before = SHARED_TEXT if row.shared else ", ".join(filter(None, owners))
    plan.add_change(row.id, row.name, before or "ohne Bereich", target)


def _rack_plan(db: Session, access: NetAccess, body: RackBulk) -> tuple[Plan, list[Rack]]:
    target = _target(db, access, body)
    rows = list(db.scalars(select(Rack).where(Rack.id.in_(set(body.ids))).order_by(Rack.id)))
    plan = Plan(delete=body.action == "loeschen")
    _missing(plan, body.ids, {row.id for row in rows})
    counts = {
        rack_id: int(count)
        for rack_id, count in db.execute(
            select(RackDevice.rack_id, func.count()).group_by(RackDevice.rack_id)
        ).all()
        if rack_id is not None
    }
    for row in rows:
        if not access.may_edit(row.area_id):
            plan.add_blocked(row.id, FOREIGN)
        elif body.action != "loeschen":
            _assign(plan, db, row, body, target)
        elif counts.get(row.id):
            plan.add_blocked(row.id, "darin sitzen noch Geräte")
        else:
            plan.add_change(row.id, row.name, f"{row.units} HE, leer", target)
    return plan, rows


def _device_plan(db: Session, access: NetAccess, body: DeviceBulk) -> tuple[Plan, list[RackDevice]]:
    target = _target(db, access, body)
    rows = list(
        db.scalars(
            select(RackDevice).where(RackDevice.id.in_(set(body.ids))).order_by(RackDevice.id)
        )
    )
    plan = Plan(delete=body.action == "loeschen")
    _missing(plan, body.ids, {row.id for row in rows})
    removes = body.action in ("ausbauen", "loeschen")
    ids = {row.id for row in rows}
    runs = run_names(db, ids) if removes else {}
    cables = cable_counts(db, ids) if removes else {}
    lines = line_counts(db, ids) if removes else {}
    passive = passive_ids(db, ids) if body.action == "wartung" else set()
    cuts = removes or body.action == "art"
    locked = locked_ids(db, access, rows) if cuts else set()
    for row in rows:
        if not may_care(access, row):
            plan.add_blocked(row.id, FOREIGN)
        elif problem := _share_problem(db, row, access, body):
            plan.add_blocked(row.id, problem)
        elif row.id in locked:
            plan.add_blocked(row.id, SHORT_LOCKED)
        elif row.id in runs:
            plan.add_blocked(row.id, "eine feste Leitung ist noch aufgelegt")
        elif body.action == "gemeinsam" or (body.action == "bereich" and row.shared):
            _plan_owner(plan, db, row, body, target)
        elif body.action in ("bereich", "abteilung"):
            _assign(plan, db, row, body, target)
        elif body.action == "rolle":
            if row.role_id == body.value:
                plan.same.append(row.id)
            else:
                plan.add_change(row.id, row.name, role_name(db, row.role_id) or "ohne", target)
        elif body.action == "wartung":
            if row.id in passive:
                plan.add_blocked(row.id, "ist passiv, hat keine Wartung")
            elif row.maintenance_until == body.until:
                plan.same.append(row.id)
            else:
                plan.add_change(row.id, row.name, _day(row.maintenance_until), target)
        elif body.kind is not None:
            _plan_kind(plan, db, row, body.kind, body.passive)
        elif body.action == "ausbauen" and row.rack_id is None and row.room_id is None:
            plan.same.append(row.id)
        else:
            place = place_text(db, row)
            if count := cables.get(row.id, 0):
                place = f"{place}, {count} Kabel"
            if count := lines.get(row.id, 0):
                place = f"{place}, {count} {'Leitung' if count == 1 else 'Leitungen'} in Räume"
            if body.action == "loeschen" and (stack := stack_text(db, row)):
                place = f"{place}, {stack}"
            plan.add_change(row.id, row.name, place, target)
    return plan, rows


def _plan_kind(plan: Plan, db: Session, row: RackDevice, kind: Kind, passive: bool) -> None:
    """Dieselben Regeln wie beim Bearbeiten eines einzelnen Geräts"""
    passive = chosen_passive(row, kind, passive)
    if (kind, passive) == (row.kind, row.passive):
        plan.same.append(row.id)
    elif problem := kind_problem(db, row, kind, passive):
        plan.add_blocked(row.id, problem.short)
    else:
        before, after = kind_label(row.kind, row.passive), kind_label(kind, passive)
        plan.add_change(row.id, row.name, before, after)


def _kind_warning(db: Session, rows: list[RackDevice], kind: Kind, passive: bool) -> str:
    """Was mit der neuen Art wegfällt oder nicht mehr zu sehen ist"""
    out = []
    # Ob dort VLANs stehen, sieht nur, wer „Netz“ lesen darf; der Hinweis gilt daher allgemein
    if kind != WITH_VLANS and any(row.kind == WITH_VLANS for row in rows):
        out.append(
            "VLANs gibt es nur an Switches. Was dazu an den Anschlüssen eingetragen oder "
            "verknüpft ist, fällt weg."
        )
    ids = [row.id for row in rows]
    if kind == PATCH and gives_supply(db, ids):
        out.append("Patchfelder liefern kein PoE. Diese Angabe an den Anschlüssen fällt weg.")
    noted = {row.id for row in rows if row.firmware or row.maintenance_until}
    if any(
        not is_active(kind, passive=passive, network=has_network(db, device_id))
        for device_id in noted - passive_ids(db, ids)
    ):
        out.append(
            "Passive Geräte zeigen weder Firmware noch Wartung. Was eingetragen ist, bleibt "
            "gespeichert."
        )
    return " ".join(out)


def _run[T: (Rack, RackDevice)](
    db: Session,
    user: CurrentUser,
    ip: str | None,
    plan: Plan,
    rows: list[T],
    body: RackBulk | DeviceBulk,
    values: Callable[[Session, T], dict[str, str]],
    object_type: str,
) -> BulkResult:
    """Führt aus, was im Plan steht, mit Verlauf je Eintrag und einem Audit-Vorgang."""
    chosen = set(plan.change)
    devices = [row.id for row in rows if isinstance(row, RackDevice) and row.id in chosen]
    if body.action in ("ausbauen", "loeschen") and devices:
        reason = "Geräte ausgebaut" if body.action == "ausbauen" else "Geräte gelöscht"
        cut_devices(db, user, ip, devices, reason)
        cut_device_lines(db, user, ip, devices, reason)
        release_devices(db, user, ip, devices, reason)
    lines = []
    if body.action == "loeschen":
        with links_logged(db, user, devices):
            for row in rows:
                if row.id not in chosen:
                    continue
                linked = addresses_text(db, row) if isinstance(row, RackDevice) else ""
                stack = stack_text(db, row) if isinstance(row, RackDevice) else ""
                lines.append(
                    f"{row.id}: {row.name}"
                    + (f" ({stack})" if stack else "")
                    + (f" (gelöst: {linked[:300]})" if linked else "")
                )
                db.delete(row)
        drop_empty_stacks(db, user, ip)
        rows = []
    for row in rows:
        if row.id not in chosen:
            continue
        lines.append(_audit_line(row, body))
        before = values(db, row)
        if body.action == "bereich":
            row.area_id = body.value
            if isinstance(row, RackDevice):
                row.shared = False
        elif body.action == "abteilung":
            if body.value is None:
                clear_responsible(row)
            else:
                assign_department(row, body.value)
        elif isinstance(row, RackDevice) and isinstance(body, DeviceBulk):
            if body.action == "gemeinsam":
                share(row)
            elif body.action == "wartung":
                row.maintenance_until = body.until
            elif body.action == "rolle":
                row.role_id = body.value
            elif body.kind is not None:
                passive = chosen_passive(row, body.kind, body.passive)
                before.update(change_kind(db, row, body.kind, passive))
            else:
                take_out(row)
        touch(row, user)
        log(db, user, row, before, values(db, row))
    result = plan.result()
    parts = [lines[start : start + 200] for start in range(0, len(lines), 200)] or [[]]
    for number, part in enumerate(parts, start=1):
        details: dict[str, Any] = {
            "wert": body.value,
            **_kind_audit(body),
            "anzahl": len(lines),
            "gleich": result.unchanged,
            "teil": f"{number} von {len(parts)}",
            "liste": part,
        }
        action = f"{object_type}.mehrfach_{body.action}"
        audit(db, user, ip, action, object_type, "mehrere", details)
    db.commit()
    return result


def _audit_line(row: Rack | RackDevice, body: RackBulk | DeviceBulk) -> str:
    """Bei „Art“ mit der bisherigen: Der Verlauf verschwindet, wenn das Gerät gelöscht wird"""
    text = f"{row.id}: {row.name}"
    if isinstance(row, RackDevice) and body.action == "art":
        return f"{text} (vorher {kind_label(row.kind, row.passive)})"
    return text


def _kind_audit(body: RackBulk | DeviceBulk) -> dict[str, str]:
    if isinstance(body, RackBulk) or body.kind is None:
        return {}
    return {"art": kind_label(body.kind, body.passive)}


@router.post("/bulk/preview")
def rack_bulk_preview(body: RackBulk, user: Reader, db: DbDep) -> BulkPreview:
    plan, _ = _rack_plan(db, maintainer(db, user), body)
    return plan.preview(len(set(body.ids)))


@router.post("/bulk/apply")
def rack_bulk_apply(
    request: Request, body: RackBulk, user: Reader, db: DbDep, settings: SettingsDep
) -> BulkResult:
    maintainer(db, user)
    lock_racks(db)
    plan, _ = _rack_plan(db, maintainer(db, user), body)
    return run_bulk(db, settings, "racks.rack", user, body, request_ip(request), plan)


@register_bulk("racks.rack", RackBulk, ("Rack", "Racks"), "/bestand/racks", RACK_ROLES)
def _apply_racks(
    db: Session, settings: Settings, user: CurrentUser, body: RackBulk, ip: str | None
) -> BulkResult:
    lock_racks(db, BULK_WAIT_SECONDS)
    # Rechte je Eintrag jetzt prüfen, auch wenn die Aktion erst später im Hintergrund läuft
    plan, rows = _rack_plan(db, maintainer(db, user), body)
    return _run(db, user, ip, plan, rows, body, rack_values, "rack")


@router.post("/geraete/bulk/preview")
def device_bulk_preview(body: DeviceBulk, user: Reader, db: DbDep) -> BulkPreview:
    plan, rows = _device_plan(db, maintainer(db, user), body)
    preview = plan.preview(len(set(body.ids)))
    if body.action == "loeschen" and plan.change:
        preview.warning = (
            "Mit den Geräten verschwinden hier ihre Anschlüsse, Kabel und ihr Verlauf. Im "
            "IT-Bestand bleiben sie."
        )
    elif body.action == "ausbauen" and cable_counts(db, plan.change):
        preview.warning = "Kabel an diesen Geräten werden dabei getrennt."
    elif body.action == "bereich" and any(row.shared for row in rows if row.id in set(plan.change)):
        preview.warning = (
            "Gemeinsam genutzte Geräte haben danach noch keine zuständige Abteilung. Wähl sie im "
            "nächsten Schritt."
        )
    elif body.kind is not None:
        preview.warning = _kind_warning(
            db, [row for row in rows if row.id in set(plan.change)], body.kind, body.passive
        )
    return preview


@router.post("/geraete/bulk/apply")
def device_bulk_apply(
    request: Request, body: DeviceBulk, user: Reader, db: DbDep, settings: SettingsDep
) -> BulkResult:
    maintainer(db, user)
    lock_racks(db)
    plan, _ = _device_plan(db, maintainer(db, user), body)
    return run_bulk(db, settings, "racks.geraet", user, body, request_ip(request), plan)


@register_bulk(
    "racks.geraet", DeviceBulk, ("Gerät", "Geräte"), "/bestand/racks/geraete", RACK_ROLES
)
def _apply_devices(
    db: Session, settings: Settings, user: CurrentUser, body: DeviceBulk, ip: str | None
) -> BulkResult:
    lock_racks(db, BULK_WAIT_SECONDS)
    plan, rows = _device_plan(db, maintainer(db, user), body)
    return _run(db, user, ip, plan, rows, body, device_values, "rack_geraet")


def move_position(db: Session, user: CurrentUser, old_id: int, new_id: int) -> None:
    """Zwei Stellen werden eine: Racks und Geräte, an denen noch die alte steht, gehören danach
    zur neuen, mit Verlauf. Ist eine Abteilung gewählt, ändert sich daran nichts."""
    lock_racks(db)
    for rack in db.scalars(select(Rack).where(Rack.position_id == old_id)).all():
        before = rack_values(db, rack)
        rack.position_id = new_id
        if rack.department_id is None:
            touch(rack, user)
        log(db, user, rack, before, rack_values(db, rack))
    for device in db.scalars(select(RackDevice).where(RackDevice.position_id == old_id)).all():
        before = device_values(db, device)
        device.position_id = new_id
        if device.department_id is None:
            touch(device, user)
        log(db, user, device, before, device_values(db, device))
