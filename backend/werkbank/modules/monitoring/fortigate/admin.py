"""Verwaltung, FortiGate: Geräte, CA-Zertifikat, FortiAnalyzer, Abruf und Aufbewahrung.

Nur für System-Admins mit frischer Anmeldung. Tokens und der API-Schlüssel des FortiAnalyzers
liegen verschlüsselt in der Datenbank und werden nie wieder ausgegeben.
"""

from datetime import datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from werkbank.core.admin_settings import AdminUser, client_ip
from werkbank.core.app_settings import (
    FORTIGATE_KEY,
    SecretKeyMissingError,
    encrypt_secret,
    secret_key_available,
    set_setting,
)
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.fortigate.client import (
    CertFetcher,
    CertInfo,
    FortiGateClient,
    FortiGateError,
    Transport,
    cert_info,
    fetch_certificate,
    fingerprint_text,
    http_transport,
    valid_url,
)
from werkbank.modules.monitoring.fortigate.collector import last_run, retention_preview
from werkbank.modules.monitoring.fortigate.config import (
    ADOM_DEFAULT,
    INTERVALS,
    RETENTION_MAX,
    RETENTION_MIN,
    analyzer_config,
    analyzer_devices,
    analyzer_devname,
    analyzer_serials,
    device_config,
    device_serials,
    load_options,
    load_settings,
    stored,
)
from werkbank.modules.monitoring.fortigate.faz import (
    AnalyzerError,
    AnalyzerTransport,
    diagnose,
    list_devices,
)
from werkbank.modules.monitoring.fortigate.faz import http_transport as analyzer_http
from werkbank.modules.monitoring.fortigate.findings import RULES, UNUSED_DAYS
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.monitoring.fortigate.rules_admin import router as rulebook_router

router = APIRouter(prefix="/api/admin/settings/fortigate")
router.include_router(rulebook_router)
MODULE = "verwaltung"
PEM_MAX = 20_000
NAME_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$"


def get_fortigate_transport() -> Transport:
    """In Tests ersetzbar."""
    return http_transport


TransportDep = Annotated[Transport, Depends(get_fortigate_transport)]


def get_cert_fetcher() -> CertFetcher:
    """In Tests ersetzbar."""
    return fetch_certificate


CertFetcherDep = Annotated[CertFetcher, Depends(get_cert_fetcher)]


def _secret(settings: SettingsDep, value: str) -> str:
    try:
        return encrypt_secret(settings, value)
    except SecretKeyMissingError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Auf dem Server fehlt die Schlüsseldatei (settings_key). Ohne sie kann kein "
            "Token gespeichert werden.",
        ) from error


def _audit(
    db: DbDep,
    request: Request,
    user: AdminUser,
    action: str,
    object_id: str,
    details: dict[str, Any] | None = None,
    note: str | None = None,
    ok: bool = True,
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"einstellungen.fortigate_{action}",
        user_id=user.user_id,
        object_type="einstellung",
        object_id=object_id,
        ip=client_ip(request),
        details=details,
        note=note,
        result="ok" if ok else "fehler",
    )


# --- Einstellungen -------------------------------------------------------------------------


class DeviceOut(BaseModel):
    id: int
    name: str
    url: str
    enabled: bool
    token_set: bool
    last_run_at: datetime | None
    last_ok: bool | None
    last_error: str | None
    # Bestätigtes Zertifikat: Fingerabdruck „AB:CD:…“ und Ablauf
    cert_fingerprint: str | None
    cert_not_after: datetime | None
    cert_pinned_at: datetime | None
    # Von Hand zugeordnetes Gerät im FortiAnalyzer; None: Hostname der FortiGate
    analyzer_name: str | None = None
    # Seriennummern aus dem letzten Abruf (bei HA aller Mitglieder), für die Zuordnung
    serials: list[str] = Field(default_factory=list)


class SettingsOut(BaseModel):
    interval_minutes: int
    intervals: list[int]
    retention_months: int
    ca_set: bool
    analyzer_enabled: bool
    analyzer_url: str
    analyzer_adom: str
    analyzer_key_set: bool
    analyzer_cert_fingerprint: str | None
    analyzer_cert_not_after: datetime | None
    analyzer_cert_pinned_at: datetime | None
    token_storage_available: bool
    devices: list[DeviceOut]


def _not_after(pem: str | None) -> datetime | None:
    if not pem:
        return None
    try:
        return cert_info(pem).not_after
    except FortiGateError:
        return None


def _parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def _out(db: DbDep, settings: SettingsDep) -> SettingsOut:
    options = load_settings(db)
    mapping = analyzer_devices(db)
    devices = []
    for device in db.scalars(select(FgDevice).order_by(FgDevice.position, FgDevice.id)):
        run = last_run(db, device.id)
        devices.append(
            DeviceOut(
                id=device.id,
                name=device.name,
                url=device.url,
                enabled=device.enabled,
                token_set=bool(device.token_encrypted),
                last_run_at=run.started_at if run else None,
                last_ok=run.ok if run else None,
                last_error=run.error if run and not run.ok else None,
                cert_fingerprint=fingerprint_text(device.cert_sha256)
                if device.cert_sha256
                else None,
                cert_not_after=_not_after(device.cert_pem),
                cert_pinned_at=device.cert_pinned_at,
                analyzer_name=mapping.get(device.id),
                serials=sorted(device_serials(device.runtime or {})),
            )
        )
    return SettingsOut(
        interval_minutes=options.interval_minutes,
        intervals=list(INTERVALS),
        retention_months=options.retention_months,
        ca_set=options.ca_pem is not None,
        analyzer_enabled=options.analyzer.enabled,
        analyzer_url=options.analyzer.url,
        analyzer_adom=options.analyzer.adom,
        analyzer_key_set=options.analyzer.key_set,
        analyzer_cert_fingerprint=fingerprint_text(options.analyzer.cert_sha256)
        if options.analyzer.cert_sha256
        else None,
        analyzer_cert_not_after=_not_after(options.analyzer.cert_pem),
        analyzer_cert_pinned_at=_parse_time(options.analyzer.cert_pinned_at),
        token_storage_available=secret_key_available(settings),
        devices=devices,
    )


@router.get("")
def get_settings(user: AdminUser, db: DbDep, settings: SettingsDep) -> SettingsOut:
    return _out(db, settings)


class SettingsIn(BaseModel):
    interval_minutes: int
    retention_months: int = Field(ge=RETENTION_MIN, le=RETENTION_MAX)
    # None: unverändert, leer: löschen
    ca_pem: str | None = Field(default=None, max_length=PEM_MAX)
    analyzer_enabled: bool = False
    analyzer_url: str = Field(default="", max_length=300)
    analyzer_adom: str = Field(default=ADOM_DEFAULT, max_length=64, pattern=r"^[A-Za-z0-9._-]*$")
    analyzer_key: str | None = Field(default=None, max_length=500)


@router.put("")
def put_settings(
    request: Request, body: SettingsIn, user: AdminUser, db: DbDep, settings: SettingsDep
) -> SettingsOut:
    if body.interval_minutes not in INTERVALS:
        raise HTTPException(status_code=422, detail="Diesen Abrufabstand gibt es nicht.")
    previous = stored(db)
    before = load_settings(db)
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
    raw_faz = previous.get("analyzer")
    faz_prev: dict[str, Any] = raw_faz if isinstance(raw_faz, dict) else {}
    faz_url = body.analyzer_url.strip().rstrip("/")
    if faz_url and not valid_url(faz_url):
        raise HTTPException(
            status_code=422,
            detail="Bitte trag die https-Adresse des FortiAnalyzers ein, z. B. https://faz.example.com.",
        )
    key = faz_prev.get("key_encrypted") or None
    if body.analyzer_key == "":
        key = None
    elif body.analyzer_key:
        key = _secret(settings, body.analyzer_key.strip())
    if body.analyzer_enabled and (not faz_url or not key):
        raise HTTPException(
            status_code=422,
            detail="Zum Einschalten des FortiAnalyzers fehlen Adresse oder API-Schlüssel.",
        )
    # Das bestätigte Zertifikat gehört zur Adresse; bei neuer Adresse fällt es weg
    pin = {name: faz_prev.get(name) for name in ("cert_pem", "cert_sha256", "cert_pinned_at")}
    pin_dropped = bool(pin["cert_sha256"]) and faz_url != str(faz_prev.get("url") or "")
    if pin_dropped:
        pin = {name: None for name in pin}
    set_setting(
        db,
        FORTIGATE_KEY,
        {
            "interval_minutes": body.interval_minutes,
            "retention_months": body.retention_months,
            "ca_pem": ca_pem,
            "analyzer": {
                "enabled": body.analyzer_enabled,
                "url": faz_url,
                "adom": body.analyzer_adom.strip() or ADOM_DEFAULT,
                "key_encrypted": key,
                **pin,
            },
            # Prüfregeln haben eigene Speicherung (PUT …/rules) und bleiben erhalten
            "rules": previous.get("rules") or {},
            # Zuordnung der Geräte zum FortiAnalyzer (PUT …/devices/{id}/analyzer) bleibt erhalten
            "analyzer_devices": previous.get("analyzer_devices") or {},
        },
        user.user_id,
    )
    details: dict[str, Any] = {
        "abrufabstand_minuten": body.interval_minutes,
        "zertifikat_geaendert": body.ca_pem is not None,
        "fortianalyzer_eingeschaltet": body.analyzer_enabled,
        "fortianalyzer_schluessel_geaendert": body.analyzer_key is not None,
    }
    if pin_dropped:
        details["fortianalyzer_zertifikat_entfernt"] = True
    if body.retention_months != before.retention_months:
        details["aufbewahrung_monate_vorher"] = before.retention_months
        details["aufbewahrung_monate"] = body.retention_months
    _audit(db, request, user, "geaendert", FORTIGATE_KEY, details)
    db.commit()
    return _out(db, settings)


class PreviewOut(BaseModel):
    runs: int
    snapshots: int


@router.get("/retention-preview")
def get_retention_preview(
    user: AdminUser,
    db: DbDep,
    months: Annotated[int, Query(ge=RETENTION_MIN, le=RETENTION_MAX)],
) -> PreviewOut:
    """Wie viele Abrufe und Konfigurationsstände bei dieser Aufbewahrung wegfallen würden."""
    return PreviewOut(**retention_preview(db, months))


# --- Geräte --------------------------------------------------------------------------------


class DeviceIn(BaseModel):
    name: str = Field(min_length=1, max_length=80, pattern=NAME_PATTERN)
    url: str = Field(min_length=1, max_length=300)
    enabled: bool = True
    # Neu anlegen: Pflicht. Bearbeiten: None lässt das Token, wie es ist.
    token: str | None = Field(default=None, max_length=500)


def _check_device(db: DbDep, body: DeviceIn, own_id: int | None) -> str:
    url = body.url.strip().rstrip("/")
    if not valid_url(url):
        raise HTTPException(
            status_code=422,
            detail="Bitte trag die https-Adresse der Verwaltung ein, z. B. https://fw-edge.example.com.",
        )
    clash = db.scalar(select(FgDevice.id).where(func.lower(FgDevice.name) == body.name.lower()))
    if clash is not None and clash != own_id:
        raise HTTPException(status_code=409, detail="Ein Gerät mit diesem Namen gibt es schon.")
    return url


@router.post("/devices", status_code=status.HTTP_201_CREATED)
def create_device(
    request: Request, body: DeviceIn, user: AdminUser, db: DbDep, settings: SettingsDep
) -> SettingsOut:
    url = _check_device(db, body, None)
    if not body.token or not body.token.strip():
        raise HTTPException(status_code=422, detail="Das API-Token fehlt.")
    position = int(db.scalar(select(func.coalesce(func.max(FgDevice.position), -1))) or 0) + 1
    device = FgDevice(
        name=body.name,
        url=url,
        enabled=body.enabled,
        token_encrypted=_secret(settings, body.token.strip()),
        position=position,
        runtime={},
    )
    db.add(device)
    db.flush()
    _audit(db, request, user, "geraet_angelegt", str(device.id), {"name": body.name})
    db.commit()
    return _out(db, settings)


def _device(db: DbDep, device_id: int) -> FgDevice:
    device = db.get(FgDevice, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail="Gerät nicht gefunden.")
    return device


@router.put("/devices/{device_id}")
def update_device(
    request: Request,
    device_id: int,
    body: DeviceIn,
    user: AdminUser,
    db: DbDep,
    settings: SettingsDep,
) -> SettingsOut:
    device = _device(db, device_id)
    url = _check_device(db, body, device.id)
    pin_dropped = url != device.url and device.cert_pem is not None
    if pin_dropped:
        # Neue Adresse: das bestätigte Zertifikat gehört zum alten Gerät
        _drop_pin(device)
    device.name = body.name
    device.url = url
    device.enabled = body.enabled
    if body.token is not None and body.token.strip():
        device.token_encrypted = _secret(settings, body.token.strip())
    _audit(
        db,
        request,
        user,
        "geraet_geaendert",
        str(device.id),
        {
            "name": body.name,
            "eingeschaltet": body.enabled,
            "token_geaendert": bool(body.token),
            "zertifikat_entfernt": pin_dropped,
        },
    )
    db.commit()
    return _out(db, settings)


@router.delete("/devices/{device_id}")
def delete_device(
    request: Request, device_id: int, user: AdminUser, db: DbDep, settings: SettingsDep
) -> SettingsOut:
    """Entfernt das Gerät mit allen gespeicherten Ständen und Abrufen."""
    device = _device(db, device_id)
    _audit(db, request, user, "geraet_entfernt", str(device.id), {"name": device.name})
    db.delete(device)
    db.commit()
    return _out(db, settings)


class TestOut(BaseModel):
    hostname: str
    model: str
    version: str
    policies: int


@router.post("/devices/{device_id}/test")
def test_device(
    request: Request,
    device_id: int,
    user: AdminUser,
    db: DbDep,
    settings: SettingsDep,
    transport: TransportDep,
) -> TestOut:
    """Prüft den Zugang: Status des Geräts und ob die Policies lesbar sind."""
    device = _device(db, device_id)
    config = device_config(device, settings, load_settings(db).ca_pem)
    failure: str | None = None
    result: TestOut | None = None
    if config is None:
        failure = "Das API-Token lässt sich nicht entschlüsseln. Bitte neu eintragen."
    else:
        client = FortiGateClient(config, transport)
        try:
            status_answer = client.monitor("system/status")
            info = status_answer.results if isinstance(status_answer.results, dict) else {}
            result = TestOut(
                hostname=str(info.get("hostname") or ""),
                model=str(info.get("model_name") or ""),
                version=status_answer.version,
                policies=len(client.cmdb("firewall/policy")),
            )
        except FortiGateError as error:
            failure = str(error)
    _audit(db, request, user, "test", str(device.id), note=failure, ok=failure is None)
    db.commit()
    if failure is not None or result is None:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=failure)
    return result


# --- Bestätigtes Zertifikat je Gerät ------------------------------------------------------


class CertOut(BaseModel):
    fingerprint: str
    sha256: str
    subject: str
    issuer: str
    self_signed: bool
    not_before: datetime
    not_after: datetime
    expired: bool
    # Entspricht dem bereits bestätigten Zertifikat
    pinned: bool


class PinIn(BaseModel):
    sha256: str = Field(pattern=r"^[0-9a-fA-F]{64}$")


def _drop_pin(device: FgDevice) -> None:
    device.cert_pem = None
    device.cert_sha256 = None
    device.cert_pinned_at = None


def _cert_out(pinned_sha256: str | None, info: CertInfo) -> CertOut:
    return CertOut(
        fingerprint=fingerprint_text(info.sha256),
        sha256=info.sha256,
        subject=info.subject,
        issuer=info.issuer,
        self_signed=info.self_signed,
        not_before=info.not_before,
        not_after=info.not_after,
        expired=info.not_after < now_utc(),
        pinned=pinned_sha256 == info.sha256,
    )


def _fetch(device: FgDevice, fetcher: CertFetcher) -> CertInfo:
    try:
        return fetcher(device.url)
    except FortiGateError as error:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(error)) from error


@router.post("/devices/{device_id}/certificate")
def read_certificate(
    request: Request, device_id: int, user: AdminUser, db: DbDep, fetcher: CertFetcherDep
) -> CertOut:
    """Zeigt das Zertifikat, das das Gerät gerade vorlegt (ohne Token, ohne Anfrage)."""
    device = _device(db, device_id)
    info = _fetch(device, fetcher)
    _audit(db, request, user, "zertifikat_abgerufen", str(device.id), {"sha256": info.sha256})
    db.commit()
    return _cert_out(device.cert_sha256, info)


@router.put("/devices/{device_id}/certificate")
def pin_certificate(
    request: Request,
    device_id: int,
    body: PinIn,
    user: AdminUser,
    db: DbDep,
    settings: SettingsDep,
    fetcher: CertFetcherDep,
) -> SettingsOut:
    """Bestätigt das Zertifikat. Es wird noch einmal abgerufen und muss zum geprüften passen."""
    device = _device(db, device_id)
    info = _fetch(device, fetcher)
    if info.sha256 != body.sha256.lower():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Das Gerät zeigt inzwischen ein anderes Zertifikat. Bitte noch einmal abrufen "
            "und den Fingerabdruck prüfen.",
        )
    if info.not_after < now_utc():
        raise HTTPException(
            status_code=422,
            detail="Das Zertifikat ist abgelaufen. Bitte auf dem Gerät ein gültiges hinterlegen.",
        )
    device.cert_pem = info.pem
    device.cert_sha256 = info.sha256
    device.cert_pinned_at = now_utc()
    _audit(db, request, user, "zertifikat_bestaetigt", str(device.id), {"sha256": info.sha256})
    db.commit()
    return _out(db, settings)


@router.delete("/devices/{device_id}/certificate")
def unpin_certificate(
    request: Request, device_id: int, user: AdminUser, db: DbDep, settings: SettingsDep
) -> SettingsOut:
    """Entfernt das bestätigte Zertifikat; danach gilt wieder die normale Prüfung."""
    device = _device(db, device_id)
    previous = device.cert_sha256
    _drop_pin(device)
    _audit(db, request, user, "zertifikat_entfernt", str(device.id), {"sha256": previous})
    db.commit()
    return _out(db, settings)


# --- Prüfregeln der Befunde ----------------------------------------------------------------

ZONE_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9 ._:/-]{0,34}$"


class RuleOut(BaseModel):
    code: str
    severity: str
    title: str
    description: str
    active: bool


class RulesOut(BaseModel):
    rules: list[RuleOut]
    sensitive: list[str]
    unused_days: int
    unused_days_options: list[int]


class RulesIn(BaseModel):
    disabled: list[Annotated[str, Field(max_length=40)]] = Field(default=[], max_length=20)
    sensitive: list[Annotated[str, Field(pattern=ZONE_PATTERN)]] = Field(default=[], max_length=50)
    unused_days: int


def _rules_out(db: DbDep) -> RulesOut:
    options = load_options(db)
    return RulesOut(
        rules=[
            RuleOut(
                code=rule.code,
                severity=rule.severity,
                title=rule.title,
                description=rule.description,
                active=options.active(rule.code),
            )
            for rule in RULES
        ],
        sensitive=sorted(options.sensitive),
        unused_days=options.unused_days,
        unused_days_options=list(UNUSED_DAYS),
    )


@router.get("/rules")
def get_rules(user: AdminUser, db: DbDep) -> RulesOut:
    return _rules_out(db)


@router.put("/rules")
def put_rules(request: Request, body: RulesIn, user: AdminUser, db: DbDep) -> RulesOut:
    """Regeln ein- und ausschalten, schützenswerte Zonen und Zeitraum für „ungenutzt“."""
    codes = {rule.code for rule in RULES}
    unknown = [code for code in body.disabled if code not in codes]
    if unknown:
        raise HTTPException(status_code=422, detail="Diese Regel gibt es nicht.")
    if body.unused_days not in UNUSED_DAYS:
        raise HTTPException(status_code=422, detail="Diesen Zeitraum gibt es nicht.")
    before = load_options(db)
    data = dict(stored(db))
    sensitive = sorted({name.strip() for name in body.sensitive if name.strip()})
    disabled = sorted(set(body.disabled))
    data["rules"] = {"disabled": disabled, "sensitive": sensitive, "unused_days": body.unused_days}
    set_setting(db, FORTIGATE_KEY, data, user.user_id)
    _audit(
        db,
        request,
        user,
        "regeln_geaendert",
        FORTIGATE_KEY,
        {
            "abgeschaltet_vorher": sorted(before.disabled),
            "abgeschaltet": disabled,
            "zonen_vorher": sorted(before.sensitive),
            "zonen": sensitive,
            "tage_vorher": before.unused_days,
            "tage": body.unused_days,
        },
    )
    db.commit()
    return _rules_out(db)


# --- FortiAnalyzer prüfen ------------------------------------------------------------------


def get_analyzer_transport() -> AnalyzerTransport:
    """Abhängigkeit, damit Tests den FortiAnalyzer ersetzen können."""
    return analyzer_http


class AnalyzerStepOut(BaseModel):
    label: str
    ok: bool
    text: str


class AnalyzerTestOut(BaseModel):
    ok: bool
    device: str
    events: int
    steps: list[AnalyzerStepOut]


@router.post("/analyzer/test")
def test_analyzer(
    request: Request,
    user: AdminUser,
    db: DbDep,
    settings: SettingsDep,
    transport: Annotated[AnalyzerTransport, Depends(get_analyzer_transport)],
) -> AnalyzerTestOut:
    """Prüft den FortiAnalyzer in Schritten: lesen, Geräte, Log-Suche am ersten Gerät."""
    config = analyzer_config(db, settings)
    if config is None:
        raise HTTPException(
            status_code=409,
            detail="Der FortiAnalyzer ist nicht eingeschaltet oder der API-Schlüssel fehlt. "
            "Bitte erst speichern.",
        )
    device = db.scalars(
        select(FgDevice).where(FgDevice.enabled.is_(True)).order_by(FgDevice.position, FgDevice.id)
    ).first()
    if device is None:
        raise HTTPException(status_code=409, detail="Es ist noch kein Gerät eingetragen.")
    now = now_utc()
    steps, events, devname = diagnose(
        config,
        analyzer_devname(db, device),
        now - timedelta(days=7),
        now,
        transport,
        serials=analyzer_serials(db, device),
    )
    ok = events is not None
    failed = next((step for step in steps if not step.ok), None)
    _audit(
        db,
        request,
        user,
        "fortianalyzer_geprueft",
        FORTIGATE_KEY,
        {"ereignisse": len(events)} if events is not None else None,
        note=None if ok or failed is None else f"{failed.label}: {failed.text}"[:300],
        ok=ok,
    )
    db.commit()
    return AnalyzerTestOut(
        ok=ok,
        device=devname,
        events=len(events) if events is not None else 0,
        steps=[AnalyzerStepOut(label=step.label, ok=step.ok, text=step.text) for step in steps],
    )


# --- Zertifikat des FortiAnalyzers bestätigen --------------------------------------------


def _analyzer_url(db: DbDep) -> str:
    url = load_settings(db).analyzer.url
    if not url:
        raise HTTPException(
            status_code=409,
            detail="Bitte trag erst die Adresse des FortiAnalyzers ein und speichere.",
        )
    return url


def _fetch_analyzer(url: str, fetcher: CertFetcher) -> CertInfo:
    try:
        return fetcher(url)
    except FortiGateError as error:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(error).replace("Das Gerät", "Der FortiAnalyzer"),
        ) from error


def _store_analyzer_pin(db: DbDep, user: AdminUser, values: dict[str, Any]) -> None:
    data = dict(stored(db))
    raw = data.get("analyzer")
    faz: dict[str, Any] = dict(raw) if isinstance(raw, dict) else {}
    faz.update(values)
    data["analyzer"] = faz
    set_setting(db, FORTIGATE_KEY, data, user.user_id)


@router.post("/analyzer/certificate")
def read_analyzer_certificate(
    request: Request, user: AdminUser, db: DbDep, fetcher: CertFetcherDep
) -> CertOut:
    """Zeigt das Zertifikat, das der FortiAnalyzer gerade vorlegt (ohne Schlüssel, ohne Anfrage)."""
    info = _fetch_analyzer(_analyzer_url(db), fetcher)
    _audit(
        db,
        request,
        user,
        "fortianalyzer_zertifikat_abgerufen",
        FORTIGATE_KEY,
        {"sha256": info.sha256},
    )
    db.commit()
    return _cert_out(load_settings(db).analyzer.cert_sha256, info)


@router.put("/analyzer/certificate")
def pin_analyzer_certificate(
    request: Request,
    body: PinIn,
    user: AdminUser,
    db: DbDep,
    settings: SettingsDep,
    fetcher: CertFetcherDep,
) -> SettingsOut:
    """Bestätigt das Zertifikat. Es wird noch einmal abgerufen und muss zum geprüften passen."""
    info = _fetch_analyzer(_analyzer_url(db), fetcher)
    if info.sha256 != body.sha256.lower():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Der FortiAnalyzer zeigt inzwischen ein anderes Zertifikat. Bitte noch einmal "
            "abrufen und den Fingerabdruck prüfen.",
        )
    if info.not_after < now_utc():
        raise HTTPException(
            status_code=422,
            detail="Das Zertifikat ist abgelaufen. Bitte auf dem FortiAnalyzer ein gültiges "
            "hinterlegen.",
        )
    _store_analyzer_pin(
        db,
        user,
        {
            "cert_pem": info.pem,
            "cert_sha256": info.sha256,
            "cert_pinned_at": now_utc().isoformat(),
        },
    )
    _audit(
        db,
        request,
        user,
        "fortianalyzer_zertifikat_bestaetigt",
        FORTIGATE_KEY,
        {"sha256": info.sha256},
    )
    db.commit()
    return _out(db, settings)


@router.delete("/analyzer/certificate")
def unpin_analyzer_certificate(
    request: Request, user: AdminUser, db: DbDep, settings: SettingsDep
) -> SettingsOut:
    """Entfernt das bestätigte Zertifikat; danach gilt wieder die normale Prüfung."""
    previous = load_settings(db).analyzer.cert_sha256
    _store_analyzer_pin(db, user, {"cert_pem": None, "cert_sha256": None, "cert_pinned_at": None})
    _audit(
        db, request, user, "fortianalyzer_zertifikat_entfernt", FORTIGATE_KEY, {"sha256": previous}
    )
    db.commit()
    return _out(db, settings)


# --- Geräte dem FortiAnalyzer zuordnen ----------------------------------------------------


class AnalyzerDeviceOut(BaseModel):
    name: str
    hostname: str
    sn: str


class AnalyzerDevicesOut(BaseModel):
    devices: list[AnalyzerDeviceOut]


class AnalyzerMappingIn(BaseModel):
    # Leer: wieder den Hostnamen der FortiGate nehmen
    name: str = Field(default="", max_length=80, pattern=r"^[^\x00-\x1f\x7f]*$")


@router.get("/analyzer/devices")
def analyzer_device_list(
    user: AdminUser,
    db: DbDep,
    settings: SettingsDep,
    transport: Annotated[AnalyzerTransport, Depends(get_analyzer_transport)],
) -> AnalyzerDevicesOut:
    """Geräte der ADOM im FortiAnalyzer, zur Auswahl für die Zuordnung."""
    config = analyzer_config(db, settings)
    if config is None:
        raise HTTPException(
            status_code=409,
            detail="Der FortiAnalyzer ist nicht eingeschaltet oder der API-Schlüssel fehlt.",
        )
    try:
        devices = list_devices(config, transport)
    except AnalyzerError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
    return AnalyzerDevicesOut(devices=[AnalyzerDeviceOut(**device) for device in devices])


@router.put("/devices/{device_id}/analyzer")
def map_analyzer_device(
    request: Request,
    device_id: int,
    body: AnalyzerMappingIn,
    user: AdminUser,
    db: DbDep,
    settings: SettingsDep,
) -> SettingsOut:
    """Ordnet der FortiGate von Hand ihr Gerät im FortiAnalyzer zu (oder hebt es auf)."""
    device = db.get(FgDevice, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    name = body.name.strip()
    data = dict(stored(db))
    raw = data.get("analyzer_devices")
    mapping: dict[str, str] = dict(raw) if isinstance(raw, dict) else {}
    before = mapping.get(str(device.id))
    if name:
        mapping[str(device.id)] = name
    else:
        mapping.pop(str(device.id), None)
    data["analyzer_devices"] = mapping
    set_setting(db, FORTIGATE_KEY, data, user.user_id)
    _audit(
        db,
        request,
        user,
        "fortianalyzer_zugeordnet",
        FORTIGATE_KEY,
        {"geraet": device.name, "vorher": before, "nachher": name or None},
    )
    db.commit()
    return _out(db, settings)
