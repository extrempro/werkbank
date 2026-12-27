"""Verwaltung, FortiGate-Regelwerk: Vorgaben pflegen, als Datei einlesen, Geräte zuordnen.

Nur für System-Admins mit frischer Anmeldung. Eine Datei prüft und speichert derselbe Endpunkt wie
die Maske; ihr Inhalt wird nie ausgeführt, nur gegen `Rulebook` geprüft.
"""

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import select

from werkbank.core.admin_settings import AdminUser, client_ip
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep
from werkbank.core.locks import advisory_lock
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.monitoring.fortigate.rulebook import (
    PROFILE_LABELS,
    RULE_INFOS,
    RULEBOOK_KEY,
    Rulebook,
    RulebookSettings,
    load_rulebook,
    save_rulebook,
)
from werkbank.modules.monitoring.fortigate.rulestate import (
    OK,
    TRACK_LOCK,
    entries,
    track_rules,
)

router = APIRouter(prefix="/api/admin/settings/fortigate/rulebook")


class DeviceOut(BaseModel):
    id: int
    name: str
    enabled: bool
    template: str


class RulebookOut(BaseModel):
    book: Rulebook
    version: str
    saved: bool
    devices: list[DeviceOut]
    rules: list[dict[str, str]]
    profiles: dict[str, str]


class RulebookIn(BaseModel):
    book: Rulebook
    # Geräte-ID → Name der Vorlage; fehlt ein Gerät, wird es nicht geprüft
    devices: dict[int, str] = Field(default={}, max_length=200)


def _devices(db: DbDep) -> list[FgDevice]:
    return list(db.scalars(select(FgDevice).order_by(FgDevice.position, FgDevice.id)))


def _out(db: DbDep) -> RulebookOut:
    settings = load_rulebook(db)
    return RulebookOut(
        book=settings.book,
        version=settings.version,
        saved=settings.saved,
        devices=[
            DeviceOut(
                id=device.id,
                name=device.name,
                enabled=device.enabled,
                template=settings.devices.get(device.id, ""),
            )
            for device in _devices(db)
        ],
        rules=[
            {"code": info.code, "title": info.title, "description": info.description}
            for info in RULE_INFOS
        ],
        profiles=PROFILE_LABELS,
    )


@router.get("")
def get_rulebook(user: AdminUser, db: DbDep) -> RulebookOut:
    return _out(db)


def _checked_devices(db: DbDep, body: RulebookIn) -> dict[int, str]:
    known = {device.id for device in _devices(db)}
    templates = {template.name for template in body.book.templates}
    if set(body.devices) - known:
        raise HTTPException(status_code=422, detail="Dieses Gerät gibt es nicht mehr.")
    out = {key: name for key, name in body.devices.items() if name}
    if set(out.values()) - templates:
        raise HTTPException(
            status_code=422, detail="Einem Gerät ist eine Vorlage zugeordnet, die es nicht gibt."
        )
    return out


class PreviewIn(BaseModel):
    # Ungeprüft: Eine eingelesene Datei soll eine verständliche Meldung bekommen
    book: dict[str, Any]
    devices: dict[int, str] = Field(default={}, max_length=200)


PROBLEMS_SHOWN = 5
AUDIT_GROUPS = 200


def _parse(book: dict[str, Any]) -> Rulebook:
    """Prüft die Vorgaben und nennt die Stellen, die nicht passen (ohne den Inhalt)."""
    try:
        return Rulebook.model_validate(book)
    except ValidationError as error:
        lines: list[str] = []
        for problem in error.errors(include_input=False, include_url=False):
            own = (problem.get("ctx") or {}).get("error")
            if isinstance(own, ValueError):
                lines.append(str(own))
                continue
            where = ", ".join(
                str(part + 1) if isinstance(part, int) else str(part)[:40]
                for part in problem["loc"]
            )
            lines.append(f"„{where}“ passt nicht.")
        shown = list(dict.fromkeys(lines))
        rest = len(shown) - PROBLEMS_SHOWN
        text = " ".join(shown[:PROBLEMS_SHOWN]) + (
            f" Und {rest} weitere Stellen." if rest > 0 else ""
        )
        raise HTTPException(
            status_code=422, detail=f"Die Vorgaben sind nicht lesbar: {text}"
        ) from None


class PreviewOut(BaseModel):
    # Die geprüften Vorgaben, vollständig mit allen Vorgabewerten
    book: Rulebook
    policies: int
    open: int


@router.post("/preview")
def preview(user: AdminUser, db: DbDep, body: PreviewIn) -> PreviewOut:
    """Wie viele offene Punkte diese Vorgaben ergäben, ohne sie zu speichern."""
    book = _parse(body.book)
    devices = _checked_devices(db, RulebookIn(book=book, devices=body.devices))
    settings = RulebookSettings(book, devices, saved=True)
    found = [entry for entry in entries(db, now_utc(), settings) if entry.check.policy_id]
    open_count = sum(1 for entry in found if entry.status != OK)
    return PreviewOut(book=book, policies=len(found), open=open_count)


class RulebookSave(RulebookIn):
    # `version` aus der geladenen Seite, damit sich zwei Admins nicht unbemerkt überschreiben
    version: str = Field(max_length=64)


def _changed(before: Rulebook, after: Rulebook) -> dict[str, Any]:
    """Was sich geändert hat, für das Audit: Abschnitte, Vorlagen und Gruppen beim Namen."""
    old = {template.name: template for template in before.templates}
    new = {template.name: template for template in after.templates}
    names = sorted(name for name in {*old, *new} if old.get(name) != new.get(name))
    groups: list[str] = []
    for name in names:
        was = {group.name: group for group in old[name].groups} if name in old else {}
        now = {group.name: group for group in new[name].groups} if name in new else {}
        groups += sorted(f"{name}: {key}" for key in {*was, *now} if was.get(key) != now.get(key))
    return {
        "abschnitte": [
            name for name in Rulebook.model_fields if getattr(before, name) != getattr(after, name)
        ],
        "vorlagen_geaendert": names,
        "gruppen_geaendert": groups[:AUDIT_GROUPS],
    }


@router.put("")
def put_rulebook(request: Request, body: RulebookSave, user: AdminUser, db: DbDep) -> RulebookOut:
    """Speichert die Vorgaben und prüft gleich. Neu zugeordnete Geräte starten als Altbestand."""
    advisory_lock(db, TRACK_LOCK)
    before = load_rulebook(db)
    if before.version != body.version:
        raise HTTPException(
            status_code=409,
            detail="Jemand hat die Vorgaben inzwischen geändert. Sichere deinen Stand bei Bedarf "
            "und lade die Seite neu.",
        )
    devices = _checked_devices(db, body)
    save_rulebook(db, body.book, devices, user.user_id)
    db.flush()
    details: dict[str, Any] = {
        "vorlagen": len(body.book.templates),
        "gruppen": sum(len(template.groups) for template in body.book.templates),
        "geraete": len(devices),
        "abgeschaltet_vorher": sorted(before.book.disabled),
        "abgeschaltet": sorted(body.book.disabled),
        "altbestand_getrennt_vorher": before.book.separate_legacy,
        "altbestand_getrennt": body.book.separate_legacy,
        **_changed(before.book, body.book),
        "zuordnung_geaendert": before.devices != devices,
    }
    write_audit(
        db,
        module="verwaltung",
        action="einstellungen.fortigate_regelwerk_geaendert",
        user_id=user.user_id,
        object_type="einstellung",
        object_id=RULEBOOK_KEY,
        ip=client_ip(request),
        details=details,
    )
    track_rules(db, now_utc())
    db.commit()
    return _out(db)
