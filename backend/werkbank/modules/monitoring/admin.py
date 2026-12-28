"""Verwaltung: Anbindung an NetBox für die Übernahme in den IT-Bestand (nur Admins, frische
Anmeldung): DNS-Zonen hier, Racks und Geräte unter „Import und Export“ (exchange/netbox_api.py).
Danach wird die Anbindung entfernt."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func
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
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.netbox import (
    Getter,
    NetboxConfig,
    NetboxError,
    http_get,
    load_records,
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
    # Wann zuletzt Zonen übernommen wurden
    imported_at: str | None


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
    imported = data.get("imported_at")
    return NetboxOut(
        configured=bool(data.get("url") or data.get("token_encrypted")),
        url=str(data.get("url") or ""),
        token_set=bool(data.get("token_encrypted")),
        token_storage_available=key_available,
        view_id=view_id if isinstance(view_id, int) else None,
        ca_set=bool(data.get("ca_pem")),
        imported_at=imported if isinstance(imported, str) else None,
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
            "imported_at": previous.get("imported_at"),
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
    from werkbank.modules.exchange.netbox_client import missing_rights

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
                missing=missing_rights(get, config),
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


# --- Übernahme in den IT-Bestand ------------------------------------------------------------


class ImportZoneOut(BaseModel):
    name: str
    records: int
    # schon in der Werkbank: wird übersprungen
    exists: bool
    # nicht öffentlich geprüft (private Reverse-Zone oder in NetBox nicht aktiv)
    unchecked: bool


class ImportPreviewOut(BaseModel):
    zones: list[ImportZoneOut]
    records: int
    inactive: int
    skipped: list[str]
    accepted: int


def _netbox_data(
    db: Session, settings: Settings, get: Getter
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    loaded = netbox_config(db, settings)
    if loaded is None:
        raise HTTPException(status_code=409, detail="Bitte speichere zuerst Adresse und Token.")
    config, view_id = loaded
    try:
        zones = load_zones(get, config, view_id)
        ids = [zone["id"] for zone in zones if isinstance(zone.get("id"), int)]
        records = load_records(get, config, ids)
    except NetboxError as error:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(error)) from error
    return zones, records


def _import_plan(
    db: Session, zones: list[dict[str, Any]], records: list[dict[str, Any]]
) -> tuple[ImportPreviewOut, list[tuple[str, str, str, list[Any]]]]:
    """Vorschau und je neue Zone (Name, Art, Prüfung, Einträge als Incoming)."""
    from sqlalchemy import select

    from werkbank.modules.monitoring.compare import strip_dot
    from werkbank.modules.monitoring.models import MonDnsAccepted
    from werkbank.modules.network.models import CHECK_NONE, NetZone
    from werkbank.modules.network.service import (
        Incoming,
        record_problem,
        zone_kind_for,
        zone_name,
    )
    from werkbank.modules.network.zonefile import relative_name

    existing = set(db.scalars(select(NetZone.name)))
    by_zone: dict[int, list[dict[str, Any]]] = {}
    for record in records:
        zone_ref = record.get("zone")
        if isinstance(zone_ref, dict) and isinstance(zone_ref.get("id"), int):
            by_zone.setdefault(zone_ref["id"], []).append(record)
    out: list[ImportZoneOut] = []
    plans: list[tuple[str, str, str, list[Any]]] = []
    skipped: list[str] = []
    total = inactive = 0
    seen_zones: set[str] = set()
    for zone in sorted(zones, key=lambda item: str(item.get("name", ""))):
        name = zone_name(str(zone.get("name", "")))
        if name is None or not isinstance(zone.get("id"), int):
            skipped.append(f"Zone „{str(zone.get('name', ''))[:60]}“: Name nicht gültig.")
            continue
        if name in seen_zones:
            skipped.append(f"Zone „{name[:60]}“: mehrfach in NetBox, nur die erste übernommen.")
            continue
        seen_zones.add(name)
        kind, check = zone_kind_for(name)
        if zone.get("status", "active") != "active":
            check = CHECK_NONE
        incoming: list[Any] = []
        seen: set[tuple[str, str, str]] = set()
        for record in by_zone.get(zone["id"], []):
            type_name = str(record.get("type", "")).upper()
            raw_name = str(record.get("name", "")).strip().lower() or "@"
            rel = relative_name(raw_name, name)
            value = str(record.get("value", "")).strip()
            raw_ttl = record.get("ttl")
            ttl = raw_ttl if isinstance(raw_ttl, int) and not isinstance(raw_ttl, bool) else None
            problem = record_problem(rel, type_name, value, ttl, name)
            if problem:
                skipped.append(f"{rel}.{strip_dot(name)} {type_name}: {problem}"[:200])
                continue
            identity = (rel, type_name, " ".join(value.split()))
            if identity in seen:
                continue
            seen.add(identity)
            active = record.get("status", "active") == "active"
            inactive += 0 if active else 1
            incoming.append(Incoming(name=rel, type=type_name, value=value, ttl=ttl, active=active))
        exists = name in existing
        out.append(
            ImportZoneOut(
                name=name, records=len(incoming), exists=exists, unchecked=check == CHECK_NONE
            )
        )
        if not exists:
            total += len(incoming)
            plans.append((name, kind, check, incoming))
    accepted = db.scalar(select(func.count()).select_from(MonDnsAccepted)) or 0
    return (
        ImportPreviewOut(
            zones=out, records=total, inactive=inactive, skipped=skipped[:50], accepted=accepted
        ),
        plans,
    )


@router.post("/import/preview")
def import_preview(
    user: AdminUser, db: DbDep, settings: SettingsDep, get: GetterDep
) -> ImportPreviewOut:
    """Was die Übernahme anlegen würde; ändert nichts."""
    zones, records = _netbox_data(db, settings, get)
    preview, _ = _import_plan(db, zones, records)
    return preview


@router.post("/import/apply")
def import_apply(
    request: Request, user: AdminUser, db: DbDep, settings: SettingsDep, get: GetterDep
) -> ImportPreviewOut:
    """Legt die Zonen aus NetBox im IT-Bestand an. Zonen, die es dort schon gibt, bleiben
    unverändert. Bestätigte Abweichungen des Abgleichs gelten weiter (gleiche Schlüssel)."""
    from werkbank.modules.network.models import NetZone
    from werkbank.modules.network.service import MergePlan, apply_plan

    zones, records = _netbox_data(db, settings, get)
    preview, plans = _import_plan(db, zones, records)
    for name, kind, check, incoming in plans:
        zone = NetZone(
            name=name,
            kind=kind,
            check=check,
            updated_by=user.display_name[:200],
            updated_by_id=user.user_id,
        )
        db.add(zone)
        db.flush()
        apply_plan(db, zone, MergePlan(new=incoming), user)
    stored = _stored(db)
    stored["imported_at"] = now_utc().isoformat()
    set_setting(db, NETBOX_KEY, stored, user.user_id)
    write_audit(
        db,
        module=MODULE,
        action="einstellungen.netbox_uebernommen",
        user_id=user.user_id,
        object_type="einstellung",
        object_id=NETBOX_KEY,
        ip=client_ip(request),
        details={
            "zonen": len(plans),
            "eintraege": preview.records,
            "uebersprungen": len([zone for zone in preview.zones if zone.exists]),
        },
    )
    db.commit()
    return preview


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
