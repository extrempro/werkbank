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
from werkbank.modules.monitoring.fortigate.rulestate import OK, entries, track_rules

router = APIRouter(prefix="/rulebook")


class DeviceOut(BaseModel):
    id: int
    name: str
    enabled: bool
    template: str


class RulebookOut(BaseModel):
    book: Rulebook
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


@router.put("")
def put_rulebook(request: Request, body: RulebookIn, user: AdminUser, db: DbDep) -> RulebookOut:
    """Speichert die Vorgaben und prüft gleich. Neu zugeordnete Geräte starten als Altbestand."""
    devices = _checked_devices(db, body)
    before = load_rulebook(db)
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
        "vorgaben_geaendert": before.book != body.book,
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
