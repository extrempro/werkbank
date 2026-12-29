"""Verwaltung: Anbindung an NetBox für die Übernahme in den IT-Bestand (nur Admins, frische
Anmeldung). Geholt wird unter „Import und Export“ (exchange/netbox_api.py); danach wird die
Anbindung entfernt."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.admin_settings import AdminUser, client_ip
from werkbank.core.app_settings import (
    NETBOX_KEY,
    SecretKeyMissingError,
    decrypt_secret,
    encrypt_secret,
    get_setting,
    secret_key_available,
    set_setting,
)
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.models import AppSetting
from werkbank.modules.monitoring.netbox import (
    Getter,
    NetboxConfig,
    NetboxError,
    http_get,
    load_views,
    load_zones,
    netbox_status,
    valid_netbox_url,
)

router = APIRouter(prefix="/api/admin/settings/netbox")
MODULE = "verwaltung"
PEM_MAX = 20_000


def get_netbox_getter() -> Getter:
    """In Tests ersetzbar."""
    return http_get


GetterDep = Annotated[Getter, Depends(get_netbox_getter)]


class NetboxOut(BaseModel):
    # Eine Anbindung ist gespeichert (Adresse oder Token)
    configured: bool
    url: str
    token_set: bool
    token_storage_available: bool
    # None: alle Views
    view_id: int | None
    ca_set: bool


class NetboxIn(BaseModel):
    url: str = Field(default="", max_length=300)
    # None: Token unverändert. Leerer Text: Token löschen.
    token: str | None = Field(default=None, max_length=500)
    view_id: int | None = Field(default=None, ge=1, le=2_147_483_647)
    # None: unverändert. Leerer Text: löschen.
    ca_pem: str | None = Field(default=None, max_length=PEM_MAX)


def _stored(db: Session) -> dict[str, Any]:
    value = get_setting(db, NETBOX_KEY)
    return value if isinstance(value, dict) else {}


def _out(db: Session, key_available: bool) -> NetboxOut:
    data = _stored(db)
    view_id = data.get("view_id")
    return NetboxOut(
        configured=bool(data.get("url") or data.get("token_encrypted")),
        url=str(data.get("url") or ""),
        token_set=bool(data.get("token_encrypted")),
        token_storage_available=key_available,
        view_id=view_id if isinstance(view_id, int) else None,
        ca_set=bool(data.get("ca_pem")),
    )


def netbox_config(db: Session, settings: Settings) -> tuple[NetboxConfig, int | None] | None:
    """Gespeicherte Anbindung mit entschlüsseltem Token; None, wenn etwas fehlt."""
    stored = _stored(db)
    url = stored.get("url")
    token_encrypted = stored.get("token_encrypted")
    token = (
        decrypt_secret(settings, token_encrypted)
        if isinstance(token_encrypted, str) and token_encrypted
        else None
    )
    if not isinstance(url, str) or not url or not token:
        return None
    ca_pem = stored.get("ca_pem")
    view_id = stored.get("view_id")
    return (
        NetboxConfig(
            url=url, token=token, ca_pem=ca_pem if isinstance(ca_pem, str) and ca_pem else None
        ),
        view_id if isinstance(view_id, int) else None,
    )


@router.get("")
def get_netbox(user: AdminUser, db: DbDep, settings: SettingsDep) -> NetboxOut:
    """Anbindung an NetBox. Der Token wird nie ausgegeben."""
    return _out(db, secret_key_available(settings))


@router.put("")
def put_netbox(
    request: Request, body: NetboxIn, user: AdminUser, db: DbDep, settings: SettingsDep
) -> NetboxOut:
    """Speichert die Anbindung. Der Token liegt verschlüsselt in der Datenbank."""
    previous = _stored(db)
    url = body.url.strip().rstrip("/")
    if url and not valid_netbox_url(url):
        raise HTTPException(
            status_code=422,
            detail="Bitte trag die https-Adresse von NetBox ein, z. B. https://netbox.example.com.",
        )
    token = previous.get("token_encrypted") or None
    if token and not body.token and url != str(previous.get("url") or ""):
        # Der gespeicherte Token geht nie an eine neue Adresse mit
        raise HTTPException(
            status_code=422,
            detail="Bei einer neuen Adresse trag bitte auch den Token neu ein.",
        )
    if body.token == "":
        token = None
    elif body.token:
        try:
            token = encrypt_secret(settings, body.token.strip())
        except SecretKeyMissingError as error:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Auf dem Server fehlt die Schlüsseldatei (settings_key). "
                "Ohne sie kann kein Token gespeichert werden.",
            ) from error
    ca_pem = previous.get("ca_pem") or None
    if body.ca_pem == "":
        ca_pem = None
    elif body.ca_pem:
        pem = body.ca_pem.strip()
        if "-----BEGIN CERTIFICATE-----" not in pem or "-----END CERTIFICATE-----" not in pem:
            raise HTTPException(
                status_code=422, detail="Bitte füge ein CA-Zertifikat im PEM-Format ein."
            )
        ca_pem = pem
    set_setting(
        db,
        NETBOX_KEY,
        {
            "url": url,
            "token_encrypted": token,
            "view_id": body.view_id,
            "ca_pem": ca_pem,
        },
        user.user_id,
    )
    write_audit(
        db,
        module=MODULE,
        action="einstellungen.netbox_geaendert",
        user_id=user.user_id,
        object_type="einstellung",
        object_id=NETBOX_KEY,
        ip=client_ip(request),
        details={
            "token_geaendert": body.token is not None,
            "zertifikat_geaendert": body.ca_pem is not None,
        },
    )
    db.commit()
    return _out(db, secret_key_available(settings))


class ViewOut(BaseModel):
    id: int
    name: str


class NetboxTestOut(BaseModel):
    version: str
    dns_plugin: str | None
    views: list[ViewOut]
    zones: int
    # Listen für „Aus NetBox holen“, die der Token nicht lesen darf
    missing: list[str]


@router.post("/test")
def test_netbox(
    request: Request, user: AdminUser, db: DbDep, settings: SettingsDep, get: GetterDep
) -> NetboxTestOut:
    """Prüft die gespeicherte Anbindung: Version, Plugin, Views, Zonen und fehlende Leserechte."""
    from werkbank.modules.exchange.netbox_client import DNS_LISTS, LISTS, missing_rights

    loaded = netbox_config(db, settings)
    failure: str | None = None
    result: NetboxTestOut | None = None
    if loaded is None:
        failure = "Bitte speichere zuerst Adresse und Token."
    else:
        config, view_id = loaded
        try:
            version, plugin = netbox_status(get, config)
            views = [
                ViewOut(id=int(view["id"]), name=str(view.get("name", "")))
                # Ohne das Plugin geht die Übernahme der Zonen nicht, „Aus NetBox holen“ schon
                for view in (load_views(get, config) if plugin else [])
                if isinstance(view.get("id"), int)
            ]
            zones = load_zones(get, config, view_id) if plugin else []
            result = NetboxTestOut(
                version=version,
                dns_plugin=plugin,
                views=views,
                zones=len(zones),
                missing=missing_rights(get, config, (*LISTS, *(DNS_LISTS if plugin else ()))),
            )
        except NetboxError as error:
            failure = str(error)
    write_audit(
        db,
        module=MODULE,
        action="einstellungen.netbox_test",
        user_id=user.user_id,
        object_type="einstellung",
        object_id=NETBOX_KEY,
        result="ok" if failure is None else "fehler",
        ip=client_ip(request),
        note=failure,
    )
    db.commit()
    if failure is not None or result is None:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=failure)
    return result


@router.delete("")
def remove_netbox(request: Request, user: AdminUser, db: DbDep, settings: SettingsDep) -> NetboxOut:
    """Entfernt die Anbindung an NetBox samt Token und CA-Zertifikat."""
    row = db.get(AppSetting, NETBOX_KEY)
    if row is None:
        raise HTTPException(status_code=404, detail="Es ist keine Anbindung gespeichert.")
    db.delete(row)
    write_audit(
        db,
        module=MODULE,
        action="einstellungen.netbox_entfernt",
        user_id=user.user_id,
        object_type="einstellung",
        object_id=NETBOX_KEY,
        ip=client_ip(request),
    )
    db.commit()
    return _out(db, secret_key_available(settings))
