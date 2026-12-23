"""Lesender Zugriff auf die REST-API von FortiOS (7.6).

Die Werkbank fragt jedes Gerät direkt ab, nie über den Fabric Root, und nur mit GET. Anmeldung
mit dem API-Token eines Nur-Lese-Benutzers im Header `Authorization: Bearer …`. Erreicht wird
nur die eingetragene https-Adresse, ohne Weiterleitungen, mit TLS-Prüfung (optional gegen ein
eigenes CA-Zertifikat, z. B. das der internen PKI).

Alternativ je Gerät ein bestätigtes Zertifikat (Fingerabdruck SHA-256, z. B. das selbst signierte
Werkszertifikat): Dann vertraut die Verbindung genau diesem Zertifikat und sonst keinem. Die
Prüfung geschieht beim Verbindungsaufbau, bevor das Token gesendet wird; der Name in der Adresse
muss dann nicht zum Zertifikat passen.
"""

import json
import ssl
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from urllib.parse import urlsplit

import httpx
from cryptography import x509
from cryptography.hazmat.primitives import hashes

TIMEOUT_SECONDS = 20.0
MAX_RESPONSE_BYTES = 40 * 1024 * 1024
URL_MAX = 300
API_PREFIX = "/api/v2/"


class FortiGateError(Exception):
    """Das Gerät ließ sich nicht lesen; die Meldung ist für Menschen gedacht."""


class NotAvailableError(FortiGateError):
    """Den Endpunkt gibt es auf diesem Gerät nicht (HTTP 404)."""


def valid_url(value: str) -> bool:
    """https-Adresse der Verwaltung ohne Benutzerangaben, Pfad, Abfrage und Fragment."""
    if not value or len(value) > URL_MAX or any(ord(char) < 33 for char in value):
        return False
    parts = urlsplit(value)
    return (
        parts.scheme == "https"
        and bool(parts.hostname)
        and parts.username is None
        and parts.password is None
        and parts.path in ("", "/")
        and not parts.query
        and not parts.fragment
    )


@dataclass(frozen=True)
class DeviceConfig:
    name: str
    url: str
    token: str
    ca_pem: str | None = None
    # Bestätigtes Zertifikat des Geräts (PEM); geht vor ca_pem
    pinned_pem: str | None = None


# Holt einen Pfad unter /api/v2/: Gerät, Pfad, Parameter → JSON-Antwort
Transport = Callable[[DeviceConfig, str, Mapping[str, str]], Any]


def pinned_context(pem: str) -> ssl.SSLContext:
    """Vertraut nur diesem einen Zertifikat (auch selbst signiert), Laufzeit wird geprüft.

    Der Name wird nicht geprüft: Das Werkszertifikat trägt die Seriennummer statt der Adresse.
    Sicher bleibt es trotzdem, weil nur genau dieses Zertifikat (samt Schlüssel) passt.
    """
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.check_hostname = False
    context.verify_mode = ssl.CERT_REQUIRED
    # Das Zertifikat selbst ist der Vertrauensanker, auch wenn es von einer CA stammt
    context.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN
    try:
        context.load_verify_locations(cadata=pem)
    except ssl.SSLError as error:
        raise FortiGateError("Das bestätigte Zertifikat lässt sich nicht lesen.") from error
    return context


def _verify(config: DeviceConfig) -> ssl.SSLContext | bool:
    if config.pinned_pem:
        return pinned_context(config.pinned_pem)
    if not config.ca_pem:
        return True
    context = ssl.create_default_context()
    try:
        context.load_verify_locations(cadata=config.ca_pem)
    except ssl.SSLError as error:
        raise FortiGateError(
            "Das CA-Zertifikat für die FortiGates lässt sich nicht lesen."
        ) from error
    return context


def http_transport(config: DeviceConfig, path: str, params: Mapping[str, str]) -> Any:
    url = f"{config.url.rstrip('/')}{API_PREFIX}{path}"
    headers = {"Accept": "application/json", "Authorization": f"Bearer {config.token}"}
    try:
        with (
            httpx.Client(
                timeout=TIMEOUT_SECONDS, follow_redirects=False, verify=_verify(config)
            ) as client,
            client.stream("GET", url, params=dict(params), headers=headers) as res,
        ):
            if 300 <= res.status_code < 400:
                raise FortiGateError(
                    f"Das Gerät leitet weiter (HTTP {res.status_code}). Bitte die Adresse der "
                    "Verwaltung direkt eintragen."
                )
            if res.status_code == 401:
                raise FortiGateError("Das API-Token wird abgelehnt (HTTP 401).")
            if res.status_code == 403:
                raise FortiGateError(
                    "Zugriff verweigert (HTTP 403). Stimmen die Trusted Hosts des API-Benutzers "
                    "und das Nur-Lese-Profil?"
                )
            if res.status_code == 404:
                raise NotAvailableError(f"Den Endpunkt {path} gibt es auf diesem Gerät nicht.")
            if res.status_code != 200:
                raise FortiGateError(f"Das Gerät antwortet mit HTTP {res.status_code}.")
            data = bytearray()
            for chunk in res.iter_bytes():
                data.extend(chunk)
                if len(data) > MAX_RESPONSE_BYTES:
                    raise FortiGateError("Die Antwort des Geräts ist zu groß.")
    except httpx.TimeoutException as error:
        raise FortiGateError("Das Gerät antwortet nicht rechtzeitig.") from error
    except httpx.ConnectError as error:
        text = str(error)
        if config.pinned_pem and (
            "CERTIFICATE_VERIFY_FAILED" in text or "certificate" in text.lower()
        ):
            raise FortiGateError(
                "Das Zertifikat des Geräts passt nicht zum bestätigten Fingerabdruck oder ist "
                "abgelaufen. Hat es sich geändert? Dann in der Verwaltung neu abrufen, prüfen "
                "und bestätigen."
            ) from error
        if "CERTIFICATE_VERIFY_FAILED" in text or "certificate" in text.lower():
            raise FortiGateError(
                "Das Zertifikat des Geräts ist nicht vertrauenswürdig. Ist das CA-Zertifikat "
                "hinterlegt und passt der Name in der Adresse zum Zertifikat?"
            ) from error
        raise FortiGateError("Das Gerät ist nicht erreichbar.") from error
    except httpx.HTTPError as error:
        raise FortiGateError("Verbindung zum Gerät fehlgeschlagen.") from error
    try:
        return json.loads(bytes(data))
    except ValueError as error:
        raise FortiGateError("Die Antwort des Geräts ist kein JSON.") from error


@dataclass(frozen=True)
class CertInfo:
    """Zertifikat, das ein Gerät beim Verbindungsaufbau zeigt."""

    pem: str
    sha256: str
    subject: str
    issuer: str
    not_before: datetime
    not_after: datetime

    @property
    def self_signed(self) -> bool:
        return self.subject == self.issuer


def fingerprint_text(sha256: str) -> str:
    """„AB:CD:…“ wie in FortiOS und im Browser."""
    value = sha256.upper()
    return ":".join(value[i : i + 2] for i in range(0, len(value), 2))


def cert_info(pem: str) -> CertInfo:
    try:
        cert = x509.load_pem_x509_certificate(pem.encode())
        # Namen liest cryptography erst beim Zugriff, auch dabei kann es am Format scheitern
        return CertInfo(
            pem=pem,
            sha256=cert.fingerprint(hashes.SHA256()).hex(),
            subject=cert.subject.rfc4514_string()[:300],
            issuer=cert.issuer.rfc4514_string()[:300],
            not_before=cert.not_valid_before_utc,
            not_after=cert.not_valid_after_utc,
        )
    except ValueError as error:
        raise FortiGateError("Das Gerät zeigt kein lesbares Zertifikat.") from error


def fetch_certificate(url: str) -> CertInfo:
    """Liest nur das Zertifikat (TLS-Verbindungsaufbau, keine Anfrage, kein Token)."""
    parts = urlsplit(url)
    if not valid_url(url) or not parts.hostname:
        raise FortiGateError("Die Adresse des Geräts ist ungültig.")
    try:
        pem = ssl.get_server_certificate(
            (parts.hostname, parts.port or 443), timeout=TIMEOUT_SECONDS
        )
    except TimeoutError as error:
        raise FortiGateError("Das Gerät antwortet nicht rechtzeitig.") from error
    except (OSError, ssl.SSLError) as error:
        raise FortiGateError("Das Gerät ist nicht erreichbar.") from error
    return cert_info(pem)


CertFetcher = Callable[[str], CertInfo]


@dataclass(frozen=True)
class Answer:
    """Antwort von FortiOS: `results` und die Angaben aus dem Umschlag."""

    results: Any
    version: str
    serial: str
    build: int | None


class FortiGateClient:
    def __init__(self, config: DeviceConfig, transport: Transport | None = None) -> None:
        self.config = config
        self.transport = transport or http_transport

    def get(self, path: str, **params: str) -> Answer:
        body = self.transport(self.config, path, params)
        if not isinstance(body, dict):
            raise FortiGateError("Unerwartete Antwort des Geräts.")
        if body.get("status") not in (None, "success"):
            raise FortiGateError(f"Das Gerät meldet einen Fehler bei {path}.")
        build = body.get("build")
        return Answer(
            results=body.get("results"),
            version=str(body.get("version") or ""),
            serial=str(body.get("serial") or ""),
            build=build if isinstance(build, int) else None,
        )

    def cmdb(self, path: str) -> list[dict[str, Any]]:
        """Liste aus der Konfiguration (z. B. firewall/policy) in der Reihenfolge des Geräts."""
        results = self.get(f"cmdb/{path}").results
        if isinstance(results, dict):
            return [results]
        return [item for item in results or [] if isinstance(item, dict)]

    def monitor(self, path: str, **params: str) -> Answer:
        return self.get(f"monitor/{path}", **params)
