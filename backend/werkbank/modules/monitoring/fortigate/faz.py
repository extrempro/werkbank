"""FortiAnalyzer: Wer hat etwas an einer FortiGate geändert? (nur lesend)

Gelesen werden Event-Logs der Konfiguration (Log-ID 0100044547, „Attribute configured“) über
die JSON-RPC-API (`/jsonrpc`, Log-Suche: anlegen, Ergebnis holen). Anmeldung mit dem
API-Schlüssel eines Benutzers mit Leserecht. Wie bei den FortiGates: nur die eingetragene
https-Adresse, keine Weiterleitungen, TLS-Prüfung, Zeitlimit und Größenlimit. Wie bei den
FortiGates lässt sich auch hier ein Zertifikat bestätigen (Fingerabdruck SHA-256); dann vertraut
die Verbindung nur genau diesem Zertifikat.
"""

import json
import ssl
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import httpx

from werkbank.modules.monitoring.fortigate.client import (
    MAX_RESPONSE_BYTES,
    FortiGateError,
    pinned_context,
)

CONFIG_LOGID = "0100044547"
EVENTS_MAX = 200
# Der FortiAnalyzer kann langsam sein: Abruf im Hintergrund wartet länger als die Prüfung
COLLECT_WAIT = 240.0
TEST_WAIT = 45.0
POLL_FIRST = 0.5
POLL_MAX = 5.0
# Zeitlimit je Anfrage an den FortiAnalyzer (Suchen anlegen kann dauern)
REQUEST_TIMEOUT = 60.0
TEXT_MAX = 255


class AnalyzerError(FortiGateError):
    """Der FortiAnalyzer ließ sich nicht abfragen; die Meldung ist für Menschen gedacht."""


class AnalyzerPendingError(AnalyzerError):
    """Die Suche ist angelegt, aber nach der Wartezeit noch nicht fertig."""

    def __init__(self, percentage: int, waited: float) -> None:
        super().__init__(
            f"Die Suche im FortiAnalyzer dauert zu lange (nach {waited:.0f} s erst "
            f"{percentage} % fertig)."
        )
        self.percentage = percentage
        self.waited = waited


@dataclass(frozen=True)
class AnalyzerConfig:
    url: str
    adom: str
    key: str
    ca_pem: str | None = None
    # Bestätigtes Zertifikat des FortiAnalyzers (PEM); geht vor ca_pem
    pinned_pem: str | None = None


# Schickt eine JSON-RPC-Anfrage und liefert die Antwort
AnalyzerTransport = Callable[[AnalyzerConfig, dict[str, Any]], dict[str, Any]]


def http_transport(config: AnalyzerConfig, payload: dict[str, Any]) -> dict[str, Any]:
    verify: ssl.SSLContext | bool = True
    if config.pinned_pem:
        try:
            verify = pinned_context(config.pinned_pem)
        except FortiGateError as error:
            raise AnalyzerError(str(error)) from error
    elif config.ca_pem:
        verify = ssl.create_default_context()
        try:
            verify.load_verify_locations(cadata=config.ca_pem)
        except ssl.SSLError as error:
            raise AnalyzerError("Das CA-Zertifikat lässt sich nicht lesen.") from error
    headers = {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Authorization": f"Bearer {config.key}",
    }
    try:
        with (
            httpx.Client(timeout=REQUEST_TIMEOUT, follow_redirects=False, verify=verify) as client,
            client.stream(
                "POST", f"{config.url.rstrip('/')}/jsonrpc", json=payload, headers=headers
            ) as res,
        ):
            if res.status_code in (401, 403):
                raise AnalyzerError(
                    f"Der FortiAnalyzer lehnt den API-Schlüssel ab (HTTP {res.status_code})."
                )
            if res.status_code != 200:
                raise AnalyzerError(f"Der FortiAnalyzer antwortet mit HTTP {res.status_code}.")
            data = bytearray()
            for chunk in res.iter_bytes():
                data.extend(chunk)
                if len(data) > MAX_RESPONSE_BYTES:
                    raise AnalyzerError("Die Antwort des FortiAnalyzers ist zu groß.")
    except httpx.TimeoutException as error:
        raise AnalyzerError("Der FortiAnalyzer antwortet nicht rechtzeitig.") from error
    except httpx.ConnectError as error:
        text = str(error)
        if "CERTIFICATE_VERIFY_FAILED" in text or "certificate" in text.lower():
            if config.pinned_pem:
                raise AnalyzerError(
                    "Das Zertifikat des FortiAnalyzers passt nicht zum bestätigten Fingerabdruck "
                    "oder ist abgelaufen. Hat es sich geändert? Dann in der Verwaltung neu "
                    "abrufen, prüfen und bestätigen."
                ) from error
            raise AnalyzerError(
                "Das Zertifikat des FortiAnalyzers ist nicht vertrauenswürdig. Ist das "
                "CA-Zertifikat hinterlegt, oder bestätigst du sein Zertifikat?"
            ) from error
        raise AnalyzerError("Der FortiAnalyzer ist nicht erreichbar.") from error
    except httpx.HTTPError as error:
        raise AnalyzerError("Der FortiAnalyzer ist nicht erreichbar.") from error
    try:
        body = json.loads(bytes(data))
    except ValueError as error:
        raise AnalyzerError("Die Antwort des FortiAnalyzers ist kein JSON.") from error
    if not isinstance(body, dict):
        raise AnalyzerError("Unerwartete Antwort des FortiAnalyzers.")
    return body


# Hinweis bei „Access denied“ (Code -32603): angemeldet, aber ohne Recht für diese Anfrage
ACCESS_DENIED_HINT = (
    "Der API-Admin ist angemeldet, darf diese Anfrage aber nicht. Die Log-Suche legt eine "
    "Suchaufgabe an (Methode „add“) und braucht deshalb „JSON API Access: Read-Write“ und im "
    "Admin-Profil „Log View/FortiView: Read-Write“; für die Geräteliste „Device Manager: "
    "Read-Only“, alles andere auf „None“. Nach Änderungen an Rechten den API-Schlüssel neu "
    "erzeugen, der FortiAnalyzer merkt sich den alten Stand."
)

# Häufige Fehlercodes der JSON-RPC-API mit einem Hinweis, woran es liegt
ERROR_HINTS = {
    -11: "Dem API-Benutzer fehlt das Recht (JSON-API-Zugriff „Lesen“ und Zugriff auf die ADOM).",
    -3: "Die ADOM oder die Adresse der Log-Suche gibt es nicht. Stimmt der Name der ADOM?",
    -6: "Die ADOM oder die Adresse der Log-Suche gibt es nicht. Stimmt der Name der ADOM?",
}

# Hinweis, wenn der FortiAnalyzer das Gerät in der ADOM nicht kennt (Code -32002)
DEVICE_UNKNOWN_HINT = (
    "Unter diesem Namen kennt der FortiAnalyzer die FortiGate in dieser ADOM nicht. Liegt sie "
    "in einer anderen ADOM, oder heißt sie dort anders? In der Verwaltung bei FortiGate unter "
    "„Geräte im FortiAnalyzer“ lässt sich das passende Gerät zuordnen."
)


def _fault(code: object, message: object) -> AnalyzerError:
    text = " ".join(str(message or "").split())[:200] if message else "ohne Text"
    hint = ERROR_HINTS.get(code) if isinstance(code, int) else None
    if "access denied" in text.lower():
        hint = ACCESS_DENIED_HINT
    elif "can be found under the adom" in text.lower():
        hint = DEVICE_UNKNOWN_HINT
    return AnalyzerError(
        f"Der FortiAnalyzer meldet einen Fehler ({code}: {text})." + (f" {hint}" if hint else "")
    )


def _result(body: dict[str, Any]) -> dict[str, Any]:
    # JSON-RPC 2.0 (apiver 3) meldet Fehler als „error“ statt „result“
    error = body.get("error")
    if isinstance(error, dict):
        raise _fault(error.get("code"), error.get("message"))
    result = body.get("result")
    if isinstance(result, list):
        result = result[0] if result else {}
    if not isinstance(result, dict):
        # Nur die Feldnamen nennen, keine Inhalte
        fields = ", ".join(sorted(str(key)[:40] for key in body)[:8]) or "keine"
        raise AnalyzerError(f"Unerwartete Antwort des FortiAnalyzers (Felder: {fields}).")
    status = result.get("status")
    if isinstance(status, dict) and status.get("code") not in (0, None):
        raise _fault(status.get("code"), status.get("message"))
    return result


def _clip(value: object) -> str:
    return str(value)[:TEXT_MAX] if isinstance(value, (str, int, float)) else ""


def config_events(
    config: AnalyzerConfig,
    devname: str,
    start: datetime,
    end: datetime,
    transport: AnalyzerTransport | None = None,
    sleep: Callable[[float], None] = time.sleep,
    max_wait: float = COLLECT_WAIT,
) -> list[dict[str, Any]]:
    """Änderungen an der Konfiguration eines Geräts im Zeitraum (höchstens EVENTS_MAX).

    Fragt das Ergebnis mit wachsenden Pausen ab (0,5 s bis 5 s), bis höchstens `max_wait`
    Sekunden gewartet wurde; danach AnalyzerPendingError mit dem Fortschritt.
    """
    send = transport or http_transport
    url = f"/logview/adom/{config.adom}/logsearch"
    created = _result(
        send(
            config,
            {
                "id": 1,
                "jsonrpc": "2.0",
                "method": "add",
                "params": [
                    {
                        "apiver": 3,
                        "url": url,
                        "logtype": "event",
                        "device": [{"devname": devname}],
                        "filter": f"logid=={CONFIG_LOGID}",
                        "time-order": "asc",
                        "time-range": {
                            "start": start.strftime("%Y-%m-%d %H:%M:%S"),
                            "end": end.strftime("%Y-%m-%d %H:%M:%S"),
                        },
                    }
                ],
            },
        )
    )
    tid = created.get("tid")
    if not isinstance(tid, int):
        raise AnalyzerError("Der FortiAnalyzer hat die Suche nicht angelegt.")
    waited = 0.0
    pause = POLL_FIRST
    percentage = 0
    while True:
        answer = _result(
            send(
                config,
                {
                    "id": 2,
                    "jsonrpc": "2.0",
                    "method": "get",
                    "params": [
                        {"apiver": 3, "url": f"{url}/{tid}", "offset": 0, "limit": EVENTS_MAX}
                    ],
                },
            )
        )
        if answer.get("percentage", 100) >= 100:
            rows = answer.get("data") or []
            return [
                {
                    "time": _clip(row.get("itime") or f"{row.get('date')} {row.get('time')}"),
                    "user": _clip(row.get("user")),
                    "ui": _clip(row.get("ui")),
                    "action": _clip(row.get("action")),
                    "cfgpath": _clip(row.get("cfgpath")),
                    "cfgobj": _clip(row.get("cfgobj")),
                    "cfgattr": _clip(row.get("cfgattr"))[:TEXT_MAX],
                }
                for row in rows[:EVENTS_MAX]
                if isinstance(row, dict)
            ]
        raw = answer.get("percentage")
        percentage = int(raw) if isinstance(raw, int | float) else percentage
        if waited >= max_wait:
            raise AnalyzerPendingError(percentage, waited)
        step = min(pause, max_wait - waited)
        sleep(step)
        waited += step
        pause = min(pause * 1.5, POLL_MAX)


@dataclass(frozen=True)
class DiagnosisStep:
    label: str
    ok: bool
    text: str


def _devices(body: dict[str, Any]) -> list[dict[str, str]]:
    result = _result(body)
    data = result.get("data")
    rows = data if isinstance(data, list) else []
    return [
        {
            "name": _clip(row.get("name")),
            "hostname": _clip(row.get("hostname")),
            "sn": _clip(row.get("sn")),
        }
        for row in rows
        if isinstance(row, dict) and row.get("name")
    ]


def _device_request(config: AnalyzerConfig) -> dict[str, Any]:
    return {
        "id": 2,
        "jsonrpc": "2.0",
        "method": "get",
        "params": [
            {"url": f"/dvmdb/adom/{config.adom}/device", "fields": ["name", "hostname", "sn"]}
        ],
    }


def list_devices(
    config: AnalyzerConfig, transport: AnalyzerTransport | None = None
) -> list[dict[str, str]]:
    """Geräte der ADOM (Name im FortiAnalyzer, Hostname, Seriennummer), nach Name sortiert."""
    send = transport or http_transport
    devices = _devices(send(config, _device_request(config)))
    return sorted(devices, key=lambda device: device["name"].lower())


def match_serial(devices: list[dict[str, str]], serials: frozenset[str]) -> str | None:
    """Name des Geräts im FortiAnalyzer, dessen Seriennummer zur FortiGate passt.

    Bei HA zählen die Seriennummern aller Mitglieder: Der FortiAnalyzer führt den Cluster
    unter der Seriennummer des Geräts, das beim Registrieren primär war.
    """
    for device in devices:
        if device["sn"] and device["sn"] in serials:
            return device["name"]
    return None


def resolve_devname(
    config: AnalyzerConfig,
    serials: frozenset[str],
    fallback: str,
    transport: AnalyzerTransport | None = None,
) -> str:
    """Gerätename im FortiAnalyzer über die Seriennummer, sonst `fallback` (Hostname).

    Ohne Seriennummern (oder bei Zuordnung von Hand) keine Anfrage. Lässt sich die Geräteliste
    nicht lesen (z. B. ohne Recht für den Device Manager), bleibt es beim Hostnamen.
    """
    if not serials:
        return fallback
    try:
        return match_serial(list_devices(config, transport), serials) or fallback
    except AnalyzerError:
        return fallback


def diagnose(
    config: AnalyzerConfig,
    devname: str,
    start: datetime,
    end: datetime,
    transport: AnalyzerTransport | None = None,
    sleep: Callable[[float], None] = time.sleep,
    serials: frozenset[str] = frozenset(),
) -> tuple[list[DiagnosisStep], list[dict[str, Any]] | None, str]:
    """Prüft die Verbindung in Schritten, damit klar ist, woran es scheitert.

    1. Anmelden und lesen (`/sys/status`), 2. Geräte der ADOM lesen (mit `serials` wird das
    Gerät dort über die Seriennummer gesucht, vor `devname`), 3. Log-Suche für das Gerät.
    Scheitert die Anmeldung, folgt nichts mehr. Liefert die Schritte, bei Erfolg die
    gefundenen Änderungen und den verwendeten Gerätenamen.
    """
    send = transport or http_transport
    steps: list[DiagnosisStep] = []
    try:
        status = _result(
            send(
                config,
                {"id": 1, "jsonrpc": "2.0", "method": "get", "params": [{"url": "/sys/status"}]},
            )
        )
        data = status.get("data") if isinstance(status.get("data"), dict) else {}
        version = _clip(data.get("Version") or data.get("version")) if data else ""
        steps.append(
            DiagnosisStep(
                "Anmelden und lesen",
                True,
                f"Angemeldet{f', Version {version}' if version else ''}.",
            )
        )
    except AnalyzerError as error:
        steps.append(DiagnosisStep("Anmelden und lesen", False, str(error)))
        return steps, None, devname
    try:
        devices = _devices(send(config, _device_request(config)))
        names = [device["name"] for device in devices]
        by_serial = match_serial(devices, serials)
        if by_serial:
            devname = by_serial
            steps.append(
                DiagnosisStep(
                    "Geräte der ADOM",
                    True,
                    f"Über die Seriennummer gefunden: {devname} in der ADOM {config.adom}.",
                )
            )
        elif devname in names:
            steps.append(
                DiagnosisStep("Geräte der ADOM", True, f"{devname} ist in der ADOM {config.adom}.")
            )
        else:
            steps.append(
                DiagnosisStep(
                    "Geräte der ADOM",
                    False,
                    f"{devname} steht nicht unter den {len(names)} Geräten der ADOM "
                    f"{config.adom}"
                    + (f" ({', '.join(sorted(names)[:20])})" if names else "")
                    + ". Ordne der FortiGate in der Verwaltung das passende Gerät im "
                    "FortiAnalyzer zu.",
                )
            )
    except AnalyzerError as error:
        # Ohne Recht für den Device Manager kann die Log-Suche trotzdem gehen
        steps.append(DiagnosisStep("Geräte der ADOM", False, str(error)))
    try:
        events = config_events(config, devname, start, end, send, sleep, TEST_WAIT)
    except AnalyzerPendingError as pending:
        # Rechte und Suche passen, nur das Ergebnis braucht länger als die Prüfung wartet
        steps.append(
            DiagnosisStep(
                "Log-Suche",
                True,
                f"Die Suche ist angelegt, die Rechte passen. Nach {pending.waited:.0f} s war sie "
                f"erst zu {pending.percentage} % fertig; der FortiAnalyzer ist langsam. Der "
                f"Abruf im Hintergrund wartet bis zu {COLLECT_WAIT / 60:.0f} Minuten.",
            )
        )
        return steps, None, devname
    except AnalyzerError as error:
        steps.append(DiagnosisStep("Log-Suche", False, str(error)))
        return steps, None, devname
    steps.append(
        DiagnosisStep(
            "Log-Suche", True, f"{len(events)} Änderungen an {devname} in den letzten 7 Tagen."
        )
    )
    return steps, events, devname
