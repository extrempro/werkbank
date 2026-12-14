"""Verwaltung: Anbindung an die Lenovo Support-API (nur Admins, frische Anmeldung).

Die Client-ID ist ein Geheimnis: Sie liegt verschlüsselt in der Datenbank und wird nie
wieder ausgegeben.
"""

from datetime import datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field, StrictBool, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.admin_settings import AdminUser, client_ip
from werkbank.core.app_settings import (
    SecretKeyMissingError,
    encrypt_secret,
    get_setting,
    secret_key_available,
    set_setting,
)
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.modules.inventory.lenovo import LenovoError, valid_client_id, valid_serial
from werkbank.modules.inventory.lenovo_sync import (
    LENOVO_KEY,
    STATUS_AMBIGUOUS,
    STATUS_NOT_FOUND,
    STATUS_OK,
    FetcherDep,
    lenovo_devices,
    load_lenovo_config,
)
from werkbank.modules.inventory.models import InventoryHardware, InventoryModel, InventoryWarranty

router = APIRouter(prefix="/api/admin/settings/lenovo")
MODULE = "verwaltung"


class LenovoStats(BaseModel):
    """Stand der Abrufe über alle Geräte."""

    devices: int
    checked: int
    ok: int
    not_found: int
    ambiguous: int
    errors: int
    last_checked_at: datetime | None
    # Modelle mit Maschinentyp-Modell aus Lenovo (Monitore) und davon in PSREF gefunden
    models_with_mtm: int
    models_in_psref: int


class LenovoOut(BaseModel):
    enabled: bool
    client_id_set: bool
    secret_storage_available: bool
    stats: LenovoStats


class LenovoIn(BaseModel):
    enabled: StrictBool
    # None: Client-ID unverändert. Leerer Text: Client-ID löschen.
    client_id: str | None = Field(default=None, max_length=200)

    @field_validator("client_id")
    @classmethod
    def plain_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if value and not valid_client_id(value):
            raise ValueError("Nur Buchstaben, Ziffern und Satzzeichen ohne Leerzeichen")
        return value


class LenovoTestOut(BaseModel):
    serial_checked: bool
    status: str


def _stored(db: Session) -> dict[str, Any]:
    value = get_setting(db, LENOVO_KEY)
    return value if isinstance(value, dict) else {}


def _stats(db: Session) -> LenovoStats:
    devices = db.scalar(select(func.count()).select_from(lenovo_devices(db).subquery())) or 0
    counts = dict(
        db.execute(
            select(InventoryWarranty.status, func.count()).group_by(InventoryWarranty.status)
        ).all()
    )
    with_mtm = db.scalars(select(InventoryModel).where(InventoryModel.psref_mtm != "")).all()
    return LenovoStats(
        devices=devices,
        checked=sum(counts.values()),
        ok=counts.get(STATUS_OK, 0),
        not_found=counts.get(STATUS_NOT_FOUND, 0),
        ambiguous=counts.get(STATUS_AMBIGUOUS, 0),
        # Letzter Abruf gescheitert (frühere Garantiedaten bleiben stehen)
        errors=db.scalar(select(func.count()).where(InventoryWarranty.error != "")) or 0,
        last_checked_at=db.scalar(select(func.max(InventoryWarranty.checked_at))),
        models_with_mtm=len(with_mtm),
        models_in_psref=sum(1 for model in with_mtm if model.psref_status == "ok"),
    )


def _out(db: Session, key_available: bool) -> LenovoOut:
    data = _stored(db)
    return LenovoOut(
        enabled=data.get("enabled") is True,
        client_id_set=bool(data.get("client_id_encrypted")),
        secret_storage_available=key_available,
        stats=_stats(db),
    )


@router.get("")
def get_lenovo(user: AdminUser, db: DbDep, settings: SettingsDep) -> LenovoOut:
    """Anbindung an Lenovo. Die Client-ID wird nie ausgegeben."""
    return _out(db, secret_key_available(settings))


@router.put("")
def put_lenovo(
    request: Request, body: LenovoIn, user: AdminUser, db: DbDep, settings: SettingsDep
) -> LenovoOut:
    """Speichert die Anbindung. Die Client-ID liegt verschlüsselt in der Datenbank."""
    token = _stored(db).get("client_id_encrypted") or None
    if body.client_id == "":
        token = None
    elif body.client_id:
        try:
            token = encrypt_secret(settings, body.client_id)
        except SecretKeyMissingError as error:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Auf dem Server fehlt die Schlüsseldatei (settings_key). "
                "Ohne sie kann keine Client-ID gespeichert werden.",
            ) from error
    if body.enabled and not token:
        raise HTTPException(status_code=422, detail="Zum Einschalten fehlt die Client-ID.")
    set_setting(
        db,
        LENOVO_KEY,
        {"enabled": body.enabled, "client_id_encrypted": token},
        user.user_id,
    )
    write_audit(
        db,
        module=MODULE,
        action="einstellungen.lenovo_geaendert",
        user_id=user.user_id,
        object_type="einstellung",
        object_id=LENOVO_KEY,
        ip=client_ip(request),
        details={"eingeschaltet": body.enabled, "client_id_geaendert": body.client_id is not None},
    )
    db.commit()
    return _out(db, secret_key_available(settings))


@router.post("/test")
def test_lenovo(
    request: Request, user: AdminUser, db: DbDep, settings: SettingsDep, fetch: FetcherDep
) -> LenovoTestOut:
    """Fragt mit der gespeicherten Client-ID die Garantie eines Lenovo-Geräts ab (ohne
    zu speichern). Ohne Lenovo-Gerät im Bestand prüft es nur die Anmeldung."""
    config = load_lenovo_config(db, settings, require_enabled=False)
    failure: str | None = None
    result: LenovoTestOut | None = None
    if config is None:
        failure = "Bitte speichere zuerst die Client-ID."
    else:
        serial = next(
            (
                row.serial.strip()
                for row in db.scalars(
                    lenovo_devices(db).order_by(InventoryHardware.id).limit(20)
                ).all()
                if valid_serial(row.serial.strip())
            ),
            None,
        )
        try:
            # Ohne Gerät: eine erfundene Seriennummer prüft, ob Lenovo die Client-ID annimmt.
            found = fetch(config.client_id, [serial or "TEST0000"])
            state = STATUS_NOT_FOUND
            if found and not found[0].code:
                state = STATUS_OK
            elif found and found[0].code == "101":
                state = STATUS_AMBIGUOUS
            result = LenovoTestOut(serial_checked=serial is not None, status=state)
        except LenovoError as error:
            failure = str(error)
    write_audit(
        db,
        module=MODULE,
        action="einstellungen.lenovo_test",
        user_id=user.user_id,
        object_type="einstellung",
        object_id=LENOVO_KEY,
        result="ok" if failure is None else "fehler",
        ip=client_ip(request),
        note=failure,
    )
    db.commit()
    if failure is not None or result is None:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=failure)
    return result
