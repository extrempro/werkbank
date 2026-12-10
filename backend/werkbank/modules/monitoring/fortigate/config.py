"""Einstellungen für FortiGate (Verwaltung, FortiGate): Abrufabstand, Aufbewahrung, CA-Zertifikat
und FortiAnalyzer. Die Geräte stehen in eigener Tabelle (models.FgDevice)."""

from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.app_settings import FORTIGATE_KEY, decrypt_secret, get_setting
from werkbank.modules.monitoring.fortigate.client import DeviceConfig
from werkbank.modules.monitoring.fortigate.faz import AnalyzerConfig
from werkbank.modules.monitoring.fortigate.findings import (
    RULES_BY_CODE,
    UNUSED_DAYS,
    UNUSED_DAYS_DEFAULT,
    Options,
)
from werkbank.modules.monitoring.fortigate.models import FgDevice

INTERVALS = (15, 30, 60, 120, 240)
INTERVAL_DEFAULT = 60
RETENTION_MIN = 1
RETENTION_MAX = 36
RETENTION_DEFAULT = 3
ADOM_DEFAULT = "root"


@dataclass(frozen=True)
class Analyzer:
    enabled: bool
    url: str
    adom: str
    key_set: bool
    # Bestätigtes Zertifikat (PEM, SHA-256, Zeitpunkt als ISO-Text)
    cert_pem: str | None = None
    cert_sha256: str | None = None
    cert_pinned_at: str | None = None


@dataclass(frozen=True)
class FortiGateSettings:
    interval_minutes: int
    retention_months: int
    ca_pem: str | None
    analyzer: Analyzer


def stored(db: Session) -> dict[str, Any]:
    value = get_setting(db, FORTIGATE_KEY)
    return value if isinstance(value, dict) else {}


def _text(value: object) -> str | None:
    return value if isinstance(value, str) and value else None


def load_settings(db: Session) -> FortiGateSettings:
    data = stored(db)
    interval = data.get("interval_minutes")
    months = data.get("retention_months")
    raw_faz = data.get("analyzer")
    faz: dict[str, Any] = raw_faz if isinstance(raw_faz, dict) else {}
    ca_pem = data.get("ca_pem")
    return FortiGateSettings(
        interval_minutes=interval if interval in INTERVALS else INTERVAL_DEFAULT,
        retention_months=months
        if isinstance(months, int) and RETENTION_MIN <= months <= RETENTION_MAX
        else RETENTION_DEFAULT,
        ca_pem=ca_pem if isinstance(ca_pem, str) and ca_pem else None,
        analyzer=Analyzer(
            enabled=faz.get("enabled") is True,
            url=str(faz.get("url") or ""),
            adom=str(faz.get("adom") or ADOM_DEFAULT),
            key_set=bool(faz.get("key_encrypted")),
            cert_pem=_text(faz.get("cert_pem")),
            cert_sha256=_text(faz.get("cert_sha256")),
            cert_pinned_at=_text(faz.get("cert_pinned_at")),
        ),
    )


def analyzer_devices(db: Session) -> dict[int, str]:
    """Zuordnung FortiGate → Gerätename im FortiAnalyzer (von Hand in der Verwaltung)."""
    raw = stored(db).get("analyzer_devices")
    if not isinstance(raw, dict):
        return {}
    result: dict[int, str] = {}
    for key, value in raw.items():
        if str(key).isdigit() and isinstance(value, str) and value:
            result[int(key)] = value
    return result


def analyzer_devname(db: Session, device: FgDevice, runtime: dict[str, Any] | None = None) -> str:
    """Name des Geräts im FortiAnalyzer: zugeordnet, sonst Hostname, sonst Name in der Werkbank."""
    mapped = analyzer_devices(db).get(device.id)
    if mapped:
        return mapped
    source = runtime if runtime is not None else device.runtime or {}
    return str(source.get("hostname") or device.name)


def analyzer_serials(
    db: Session, device: FgDevice, runtime: dict[str, Any] | None = None
) -> frozenset[str]:
    """Seriennummern der FortiGate (bei HA aller Mitglieder) für die Suche im FortiAnalyzer.

    Leer, wenn das Gerät von Hand zugeordnet ist: Die Zuordnung geht vor.
    """
    if device.id in analyzer_devices(db):
        return frozenset()
    return device_serials(runtime if runtime is not None else device.runtime or {})


def device_serials(runtime: dict[str, Any]) -> frozenset[str]:
    """Seriennummer des Geräts und seiner HA-Mitglieder aus dem letzten Abruf."""
    serials = {runtime.get("serial")}
    peers = runtime.get("ha_peers")
    if isinstance(peers, list):
        serials.update(peer.get("serial") for peer in peers if isinstance(peer, dict))
    return frozenset(serial for serial in serials if isinstance(serial, str) and serial)


def device_config(device: FgDevice, settings: Settings, ca_pem: str | None) -> DeviceConfig | None:
    """Zugang zu einem Gerät; None, wenn sich das Token nicht entschlüsseln lässt."""
    token = decrypt_secret(settings, device.token_encrypted) if device.token_encrypted else None
    if not token:
        return None
    return DeviceConfig(
        name=device.name, url=device.url, token=token, ca_pem=ca_pem, pinned_pem=device.cert_pem
    )


def months_ago(now: datetime, months: int) -> datetime:
    """Gleicher Tag vor `months` Monaten (am Monatsende der letzte Tag des Zielmonats)."""
    month = now.month - months
    year = now.year
    while month < 1:
        month += 12
        year -= 1
    for day in (now.day, 30, 29, 28):
        try:
            return now.replace(year=year, month=month, day=day)
        except ValueError:
            continue
    return now.replace(year=year, month=month, day=28)


def load_options(db: Session) -> Options:
    """Einstellungen der Befunde: abgeschaltete Regeln, schützenswerte Zonen, Zeitraum."""
    raw = stored(db).get("rules")
    data: dict[str, Any] = raw if isinstance(raw, dict) else {}
    disabled = data.get("disabled")
    sensitive = data.get("sensitive")
    days = data.get("unused_days")
    return Options(
        disabled=frozenset(str(code) for code in disabled or [] if str(code) in RULES_BY_CODE)
        if isinstance(disabled, list)
        else frozenset(),
        sensitive=frozenset(str(name) for name in sensitive or [] if name)
        if isinstance(sensitive, list)
        else frozenset(),
        unused_days=days if days in UNUSED_DAYS else UNUSED_DAYS_DEFAULT,
    )


def analyzer_config(db: Session, settings: Settings) -> AnalyzerConfig | None:
    """Zugang zum FortiAnalyzer, wenn eingeschaltet und der Schlüssel lesbar ist."""
    options = load_settings(db)
    if not options.analyzer.enabled or not options.analyzer.url:
        return None
    raw = stored(db).get("analyzer")
    data: dict[str, Any] = raw if isinstance(raw, dict) else {}
    encrypted = data.get("key_encrypted")
    key = decrypt_secret(settings, encrypted) if isinstance(encrypted, str) else None
    if not key:
        return None
    return AnalyzerConfig(
        url=options.analyzer.url,
        adom=options.analyzer.adom,
        key=key,
        ca_pem=options.ca_pem,
        pinned_pem=options.analyzer.cert_pem,
    )
