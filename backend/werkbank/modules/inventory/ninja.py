"""Lesender Zugriff auf NinjaOne (Public API v2) für den IT-Bestand.

Anmeldung als API-App mit Client-ID und Secret (OAuth 2.0 Client Credentials, Scope
„monitoring“). Gelesen werden nur Arbeitsplatzrechner (Windows, macOS, Linux) mit ihren
Kenndaten; Server, Netzwerkgeräte und andere Knoten bleiben außen vor.
"""

from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from typing import Any

import httpx

from werkbank.core.hidden_chars import strip_direction
from werkbank.modules.inventory.monitors import MonitorLine, parse_monitor_field

# Regionen von NinjaOne und ihre Hosts; die Adresse wird nie frei eingegeben
REGIONS: dict[str, tuple[str, str]] = {
    "eu": ("Europa", "eu.ninjarmm.com"),
    "app": ("USA", "app.ninjarmm.com"),
    "us2": ("USA 2", "us2.ninjarmm.com"),
    "ca": ("Kanada", "ca.ninjarmm.com"),
    "oc": ("Ozeanien", "oc.ninjarmm.com"),
}
WORKSTATION_CLASSES = frozenset({"WINDOWS_WORKSTATION", "MAC", "LINUX_WORKSTATION"})
LAPTOP_CHASSIS = frozenset({"LAPTOP", "NOTEBOOK", "PORTABLE", "SUB_NOTEBOOK", "TABLET"})
PAGE_SIZE = 500
MAX_PAGES = 100
TIMEOUT_SECONDS = 30.0
ERROR_TEXT = 200
TEXT_MAX = 200


class NinjaError(Exception):
    """NinjaOne ließ sich nicht lesen; die Meldung ist für Menschen gedacht."""


@dataclass(frozen=True)
class NinjaConfig:
    region: str
    client_id: str
    client_secret: str
    # interner Name des Custom Fields mit den Monitoren; leer: keine Monitore lesen
    monitor_field: str = ""

    @property
    def base(self) -> str:
        return f"https://{REGIONS[self.region][1]}"


@dataclass(frozen=True)
class NinjaDevice:
    """Ein Arbeitsplatzrechner aus NinjaOne, auf das Nötige gekürzt."""

    ninja_id: int
    hostname: str
    serial: str
    # Notebook oder PC, abgeleitet aus der Bauform
    kind: str
    maker: str
    model: str
    os: str
    ip_addresses: tuple[str, ...]
    last_contact: datetime | None
    ram_gb: int | None
    policy: str
    node_class: str
    # Organisation und Geräterolle in NinjaOne (für die Auswahl in der Verwaltung)
    organization_id: int | None = None
    organization: str = ""
    role_id: int | None = None
    role: str = ""
    # Monitore aus dem Custom Field (nur, wenn eins eingestellt ist)
    monitors: tuple[MonitorLine, ...] = ()
    # Prozessor (Name, Kerne) und Laufwerke (Größe, ohne freien Platz: der ändert sich ständig)
    cpu: str = ""
    volumes: tuple[str, ...] = ()

    def facts(self) -> dict[str, Any]:
        """Was am Gerät gespeichert und im Reiter „Technik“ gezeigt wird."""
        return {
            "hostname": self.hostname,
            "serial": self.serial,
            "kind": self.kind,
            "maker": self.maker,
            "model": self.model,
            "os": self.os,
            "ip": list(self.ip_addresses),
            "last_contact": self.last_contact.isoformat() if self.last_contact else None,
            "ram_gb": self.ram_gb,
            "cpu": self.cpu,
            "volumes": list(self.volumes),
            "policy": self.policy,
            "organization": self.organization,
            "role": self.role,
        }


def _text(value: Any, limit: int = TEXT_MAX) -> str:
    return " ".join(strip_direction(value).split())[:limit] if isinstance(value, str) else ""


def contact_of(facts: dict[str, Any]) -> datetime | None:
    """Letzter Kontakt aus gespeicherten Kenndaten (Ergebnis von ``facts``)."""
    value = facts.get("last_contact")
    if not isinstance(value, str):
        return None
    try:
        moment = datetime.fromisoformat(value)
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)


def _moment(value: Any) -> datetime | None:
    """NinjaOne liefert Zeitpunkte als Sekunden seit 1970 (auch mit Nachkommastellen)."""
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    try:
        return datetime.fromtimestamp(float(value), tz=UTC)
    except OverflowError, OSError, ValueError:
        return None


def _serial(system: dict[str, Any]) -> str:
    """Seriennummer; Platzhalter mancher Hersteller zählen als leer."""
    for key in ("serialNumber", "biosSerialNumber"):
        value = _text(system.get(key), 80)
        if value and value.casefold() not in {
            "to be filled by o.e.m.",
            "default string",
            "system serial number",
            "0",
            "none",
        }:
            return value
    return ""


def _part(item: dict[str, Any], key: str) -> dict[str, Any]:
    value = item.get(key)
    return value if isinstance(value, dict) else {}


def _int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _gb(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int | float) or value <= 0:
        return None
    return round(value / 1024**3)


def _cpu(item: dict[str, Any]) -> str:
    """Erster Prozessor mit Kernen und Threads, z. B. „Intel Core i5-9400T (6 Kerne, 6 Threads)“."""
    processors = item.get("processors")
    first = processors[0] if isinstance(processors, list) and processors else None
    if not isinstance(first, dict):
        return ""
    name = _text(first.get("name"), 120)
    cores = _int(first.get("numCores"))
    threads = _int(first.get("numLogicalCores"))
    extra = ", ".join(
        part
        for part in (
            f"{cores} Kerne" if cores else "",
            f"{threads} Threads" if threads else "",
        )
        if part
    )
    return f"{name} ({extra})" if name and extra else name


def _volumes(item: dict[str, Any]) -> tuple[str, ...]:
    """Lokale Laufwerke mit Größe, z. B. „C: 238 GB (NTFS)“; höchstens acht."""
    volumes = item.get("volumes")
    found: list[str] = []
    for volume in volumes if isinstance(volumes, list) else []:
        if not isinstance(volume, dict):
            continue
        kind = _text(volume.get("deviceType"), 40).casefold()
        if kind and "local" not in kind and "fixed" not in kind:
            continue
        size = _gb(volume.get("capacity"))
        if not size:
            continue
        name = _text(volume.get("driveLetter"), 8) or _text(volume.get("name"), 40)
        system = _text(volume.get("fileSystem"), 16)
        text = f"{name} {size} GB".strip() + (f" ({system})" if system else "")
        found.append(text)
        if len(found) >= 8:
            break
    return tuple(found)


def parse_device(
    item: dict[str, Any],
    policies: dict[int, str],
    organizations: dict[int, str] | None = None,
    roles: dict[int, str] | None = None,
) -> NinjaDevice | None:
    """Ein Eintrag aus /v2/devices-detailed; None für Nicht-Arbeitsplatzrechner."""
    ninja_id = item.get("id")
    node_class = item.get("nodeClass")
    if isinstance(ninja_id, bool) or not isinstance(ninja_id, int) or ninja_id < 1:
        return None
    if node_class not in WORKSTATION_CLASSES:
        return None
    system = _part(item, "system")
    os_info = _part(item, "os")
    memory = _part(item, "memory")
    chassis = _text(system.get("chassisType"), 40).upper()
    kind = "Notebook" if chassis in LAPTOP_CHASSIS else "PC"
    capacity = memory.get("capacity")
    ram_gb = (
        round(capacity / 1024**3)
        if isinstance(capacity, int | float) and not isinstance(capacity, bool) and capacity > 0
        else None
    )
    addresses = item.get("ipAddresses")
    ips = tuple(
        _text(address, 45)
        for address in (addresses if isinstance(addresses, list) else [])
        if isinstance(address, str) and _text(address, 45)
    )[:8]
    policy_id = item.get("policyId")
    return NinjaDevice(
        ninja_id=ninja_id,
        hostname=_text(item.get("systemName"), 80) or _text(item.get("dnsName"), 80),
        serial=_serial(system),
        kind=kind,
        maker=_text(system.get("manufacturer"), 80),
        model=_text(system.get("model"), 120),
        os=_text(os_info.get("name"), 120),
        ip_addresses=ips,
        last_contact=_moment(item.get("lastContact")),
        ram_gb=ram_gb,
        policy=policies.get(policy_id, "") if isinstance(policy_id, int) else "",
        node_class=str(node_class),
        organization_id=_int(item.get("organizationId")),
        organization=(organizations or {}).get(_int(item.get("organizationId")) or 0, ""),
        role_id=_int(item.get("nodeRoleId")),
        role=(roles or {}).get(_int(item.get("nodeRoleId")) or 0, ""),
        cpu=_cpu(item),
        volumes=_volumes(item),
    )


class NinjaClient:
    """Anmeldung und die zwei Abfragen, die der Abgleich braucht."""

    def __init__(self, config: NinjaConfig, http: httpx.Client) -> None:
        self._config = config
        self._http = http
        self._token: str | None = None

    def _login(self) -> str:
        try:
            response = self._http.post(
                f"{self._config.base}/ws/oauth/token",
                data={
                    "grant_type": "client_credentials",
                    "client_id": self._config.client_id,
                    "client_secret": self._config.client_secret,
                    "scope": "monitoring",
                },
                headers={"Accept": "application/json"},
            )
        except httpx.HTTPError as exc:
            raise NinjaError(f"NinjaOne nicht erreichbar: {type(exc).__name__}") from exc
        if response.status_code in (400, 401, 403):
            raise NinjaError("Anmeldung bei NinjaOne abgelehnt. Bitte prüf Client-ID und Secret.")
        if response.status_code >= 400:
            raise NinjaError(f"NinjaOne antwortet bei der Anmeldung mit {response.status_code}.")
        try:
            token = response.json().get("access_token")
        except (ValueError, AttributeError) as exc:
            raise NinjaError("Unerwartete Antwort von NinjaOne bei der Anmeldung.") from exc
        if not isinstance(token, str) or not token:
            raise NinjaError("NinjaOne hat kein Zugriffstoken geliefert.")
        return token

    def get(self, path: str, params: dict[str, str] | None = None) -> Any:
        if self._token is None:
            self._token = self._login()
        try:
            response = self._http.get(
                f"{self._config.base}/api/v2/{path}",
                params=params or {},
                headers={"Authorization": f"Bearer {self._token}", "Accept": "application/json"},
            )
        except httpx.HTTPError as exc:
            raise NinjaError(f"NinjaOne nicht erreichbar: {type(exc).__name__}") from exc
        if response.status_code in (401, 403):
            raise NinjaError(
                "NinjaOne verweigert den Zugriff. Hat die API-App den Scope „Monitoring“?"
            )
        if response.status_code >= 400:
            raise NinjaError(
                f"NinjaOne antwortet mit {response.status_code}: {_text(response.text, ERROR_TEXT)}"
            )
        try:
            return response.json()
        except ValueError as exc:
            raise NinjaError("Antwort von NinjaOne ist kein JSON.") from exc


Fetcher = Callable[[NinjaConfig], list[NinjaDevice]]


@dataclass(frozen=True)
class NinjaOption:
    """Organisation oder Geräterolle zur Auswahl in der Verwaltung."""

    id: int
    name: str


def _names(data: Any) -> dict[int, str]:
    names: dict[int, str] = {}
    for entry in data if isinstance(data, list) else []:
        if isinstance(entry, dict) and _int(entry.get("id")) is not None:
            names[entry["id"]] = _text(entry.get("name"), 120)
    return names


def load_organizations(client: NinjaClient) -> dict[int, str]:
    """Alle Organisationen (seitenweise)."""
    names: dict[int, str] = {}
    after: int | None = None
    for _ in range(MAX_PAGES):
        params = {"pageSize": str(PAGE_SIZE)}
        if after is not None:
            params["after"] = str(after)
        page = client.get("organizations", params)
        if not isinstance(page, list):
            raise NinjaError("Unerwartete Antwort von NinjaOne (Organisationen).")
        found = _names(page)
        names.update(found)
        if len(page) < PAGE_SIZE or not found:
            return names
        after = max(found)
    return names


def load_roles(client: NinjaClient) -> dict[int, str]:
    """Geräterollen der Arbeitsplatzrechner (Windows, macOS, Linux)."""
    data = client.get("roles")
    return _names(
        [
            entry
            for entry in (data if isinstance(data, list) else [])
            if isinstance(entry, dict) and entry.get("nodeClass") in WORKSTATION_CLASSES
        ]
    )


def load_options(client: NinjaClient) -> tuple[list[NinjaOption], list[NinjaOption]]:
    """Organisationen und Geräterollen, nach Namen sortiert."""

    def options(names: dict[int, str]) -> list[NinjaOption]:
        return sorted(
            (NinjaOption(id=key, name=value or f"#{key}") for key, value in names.items()),
            key=lambda option: option.name.casefold(),
        )

    return options(load_organizations(client)), options(load_roles(client))


OptionsLoader = Callable[[NinjaConfig], tuple[list[NinjaOption], list[NinjaOption]]]


def fetch_options(config: NinjaConfig) -> tuple[list[NinjaOption], list[NinjaOption]]:
    with httpx.Client(timeout=TIMEOUT_SECONDS, follow_redirects=False) as http:
        return load_options(NinjaClient(config, http))


def load_devices(client: NinjaClient) -> list[NinjaDevice]:
    """Alle Arbeitsplatzrechner, seitenweise (nach der letzten ID)."""
    policies = _names(client.get("policies"))
    organizations = load_organizations(client)
    roles = load_roles(client)
    devices: list[NinjaDevice] = []
    after: int | None = None
    for _ in range(MAX_PAGES):
        params = {"pageSize": str(PAGE_SIZE)}
        if after is not None:
            params["after"] = str(after)
        page = client.get("devices-detailed", params)
        if not isinstance(page, list):
            raise NinjaError("Unerwartete Antwort von NinjaOne (Geräteliste).")
        ids = [item.get("id") for item in page if isinstance(item, dict)]
        for item in page:
            if isinstance(item, dict):
                device = parse_device(item, policies, organizations, roles)
                if device is not None:
                    devices.append(device)
        numeric = [value for value in ids if isinstance(value, int)]
        if len(page) < PAGE_SIZE or not numeric:
            return devices
        after = max(numeric)
    raise NinjaError("Zu viele Geräte in NinjaOne; der Abgleich hat abgebrochen.")


def load_monitor_fields(client: NinjaClient, field: str) -> dict[int, list[MonitorLine]]:
    """Custom Field aller Geräte über den Bericht /v2/queries/custom-fields (seitenweise)."""
    result: dict[int, list[MonitorLine]] = {}
    cursor: str | None = None
    for _ in range(MAX_PAGES):
        params = {"fields": field, "pageSize": str(PAGE_SIZE)}
        if cursor:
            params["cursor"] = cursor
        data = client.get("queries/custom-fields", params)
        if not isinstance(data, dict):
            raise NinjaError("Unerwartete Antwort von NinjaOne (Custom Fields).")
        rows = data.get("results")
        for row in rows if isinstance(rows, list) else []:
            if not isinstance(row, dict):
                continue
            device_id = _int(row.get("deviceId"))
            fields = row.get("fields")
            if device_id is not None and isinstance(fields, dict):
                lines = parse_monitor_field(fields.get(field))
                if lines:
                    result[device_id] = lines
        next_cursor = data.get("cursor")
        name = next_cursor.get("name") if isinstance(next_cursor, dict) else None
        if not isinstance(rows, list) or len(rows) < PAGE_SIZE or not isinstance(name, str):
            return result
        cursor = name
    return result


def load_snapshot(client: NinjaClient, monitor_field: str = "") -> list[NinjaDevice]:
    """Arbeitsplatzrechner und, wenn eingestellt, ihre Monitore."""
    devices = load_devices(client)
    if not monitor_field:
        return devices
    monitors = load_monitor_fields(client, monitor_field)
    return [
        replace(device, monitors=tuple(monitors.get(device.ninja_id, ()))) for device in devices
    ]


def fetch_devices(config: NinjaConfig) -> list[NinjaDevice]:
    with httpx.Client(timeout=TIMEOUT_SECONDS, follow_redirects=False) as http:
        return load_snapshot(NinjaClient(config, http), config.monitor_field)
