"""FortiGate: bestätigtes Zertifikat je Gerät (Fingerabdruck SHA-256).

Echte TLS-Verbindungen gegen einen Server auf 127.0.0.1 mit erfundenen, selbst signierten
Zertifikaten: Das bestätigte wird angenommen (auch ohne passenden Namen), jedes andere abgelehnt,
bevor eine Anfrage mit Token das Gerät erreicht.
"""

import json
import ssl
import threading
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, ClassVar

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, admin, settings_with_key
from tests.test_fortigate import ADMIN
from tests.test_fortigate import db as db
from werkbank.modules.monitoring.fortigate import sample
from werkbank.modules.monitoring.fortigate.admin import get_cert_fetcher, get_fortigate_transport
from werkbank.modules.monitoring.fortigate.client import (
    CertInfo,
    DeviceConfig,
    FortiGateError,
    cert_info,
    fetch_certificate,
    fingerprint_text,
    http_transport,
)
from werkbank.modules.monitoring.fortigate.config import analyzer_config
from werkbank.modules.monitoring.fortigate.faz import AnalyzerConfig, AnalyzerError
from werkbank.modules.monitoring.fortigate.faz import http_transport as analyzer_transport
from werkbank.modules.monitoring.fortigate.models import FgDevice


def make_cert(name: str, days: int = 30) -> tuple[str, bytes]:
    """Selbst signiertes Zertifikat (PEM) und Schlüssel (PEM), Name wie ein Werkszertifikat."""
    key = ec.generate_private_key(ec.SECP256R1())
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])
    now = datetime.now(UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=max(1, 1 - days)))
        .not_valid_after(now + timedelta(days=days))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .sign(key, hashes.SHA256())
    )
    pem = cert.public_bytes(serialization.Encoding.PEM).decode()
    key_pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    return pem, key_pem


class Handler(BaseHTTPRequestHandler):
    seen: ClassVar[list[str]] = []

    def do_GET(self) -> None:
        Handler.seen.append(self.headers.get("Authorization", ""))
        body = json.dumps({"results": {"hostname": "fw-test"}, "version": "v7.6.1"}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:
        Handler.seen.append(self.headers.get("Authorization", ""))
        length = int(self.headers.get("Content-Length", "0"))
        self.rfile.read(length)
        body = json.dumps({"result": [{"status": {"code": 0}, "tid": 7}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: Any) -> None:
        return


@pytest.fixture
def server(tmp_path: Path) -> Iterator[tuple[str, str]]:
    """HTTPS-Server mit einem Werkszertifikat ohne passenden Namen; liefert Adresse und PEM."""
    pem, key = make_cert("FGT60FTK00000000")
    (tmp_path / "cert.pem").write_text(pem)
    (tmp_path / "key.pem").write_bytes(key)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(tmp_path / "cert.pem", tmp_path / "key.pem")
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    httpd.socket = context.wrap_socket(httpd.socket, server_side=True)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    Handler.seen = []
    try:
        yield f"https://127.0.0.1:{httpd.server_address[1]}", pem
    finally:
        httpd.shutdown()
        httpd.server_close()


def test_fingerprint_text_and_info() -> None:
    pem, _ = make_cert("FGT-A")
    info = cert_info(pem)
    assert len(info.sha256) == 64 and info.self_signed
    assert fingerprint_text("ab01cd") == "AB:01:CD"
    with pytest.raises(FortiGateError):
        cert_info("kein Zertifikat")


def test_unreadable_name_in_certificate() -> None:
    """Name in alter Kodierung (T61String mit Umlaut): Meldung statt Serverfehler."""
    der = ssl.PEM_cert_to_DER_cert(make_cert("FGT-XY")[0])
    # UTF8String „FGT-XY“ → T61String „FGT-ÄY“ in Latin-1, gleiche Länge
    broken = der.replace(b"\x0c\x06FGT-XY", b"\x14\x06FGT-\xc4Y")
    assert broken != der
    with pytest.raises(FortiGateError, match="kein lesbares Zertifikat"):
        cert_info(ssl.DER_cert_to_PEM_cert(broken))


def test_pinned_certificate_is_trusted_others_refused_before_token(
    server: tuple[str, str],
) -> None:
    url, pem = server
    fetched = fetch_certificate(url)
    assert fetched.sha256 == cert_info(pem).sha256
    # Nichts gesendet beim Abrufen des Zertifikats
    assert Handler.seen == []

    token = "geheim-token"  # noqa: S105 - erfunden
    # Ohne Bestätigung: Zertifikat nicht vertrauenswürdig
    with pytest.raises(FortiGateError, match="nicht vertrauenswürdig"):
        http_transport(DeviceConfig(name="fw", url=url, token=token), "monitor/system/status", {})
    # Bestätigt: Verbindung klappt, obwohl der Name nicht zur Adresse passt
    pinned = DeviceConfig(name="fw", url=url, token=token, pinned_pem=pem)
    data = http_transport(pinned, "monitor/system/status", {})
    assert data["results"]["hostname"] == "fw-test"
    assert Handler.seen == [f"Bearer {token}"]

    # Anderes Zertifikat bestätigt (z. B. Angreifer dazwischen): abgelehnt, kein Token gesendet
    other, _ = make_cert("FGT60FTK00000000")
    Handler.seen = []
    wrong = DeviceConfig(name="fw", url=url, token=token, pinned_pem=other)
    with pytest.raises(FortiGateError, match="Fingerabdruck"):
        http_transport(wrong, "monitor/system/status", {})
    assert Handler.seen == []


def test_unreachable_device() -> None:
    with pytest.raises(FortiGateError):
        fetch_certificate("https://127.0.0.1:1")
    with pytest.raises(FortiGateError):
        fetch_certificate("http://fw.example.com")


def test_admin_read_pin_and_remove(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    client = admin(settings)
    app: Any = client.app
    app.dependency_overrides[get_fortigate_transport] = lambda: sample.sample_transport
    current = {"pem": make_cert("FGT-A")[0]}
    app.dependency_overrides[get_cert_fetcher] = lambda: lambda url: cert_info(current["pem"])

    body = {"name": "fw-edge", "url": "https://fw-edge.example.com", "token": "geheim-123"}
    device = client.post(f"{ADMIN}/devices", json=body, headers=HEADERS).json()["devices"][0]
    assert device["cert_fingerprint"] is None
    base = f"{ADMIN}/devices/{device['id']}/certificate"

    shown = client.post(base, headers=HEADERS).json()
    assert shown["pinned"] is False and shown["self_signed"] is True
    assert shown["fingerprint"] == fingerprint_text(shown["sha256"])

    # Zwischen Anzeigen und Bestätigen gewechselt: abgelehnt
    current["pem"] = make_cert("FGT-B")[0]
    swapped = client.put(base, json={"sha256": shown["sha256"]}, headers=HEADERS)
    assert swapped.status_code == 409
    assert client.put(base, json={"sha256": "xyz"}, headers=HEADERS).status_code == 422

    current["pem"] = make_cert("FGT-C")[0]
    fresh = client.post(base, headers=HEADERS).json()
    saved = client.put(base, json={"sha256": fresh["sha256"]}, headers=HEADERS)
    assert saved.status_code == 200
    stored = saved.json()["devices"][0]
    assert stored["cert_fingerprint"] == fresh["fingerprint"]
    assert stored["cert_not_after"] is not None
    assert client.post(base, headers=HEADERS).json()["pinned"] is True
    row = db.get(FgDevice, device["id"])
    assert row is not None
    db.refresh(row)
    assert row.cert_pem == current["pem"]

    # Abgelaufenes Zertifikat lässt sich nicht bestätigen
    current["pem"] = make_cert("FGT-D", days=-2)[0]
    old = client.post(base, headers=HEADERS).json()
    assert old["expired"] is True
    assert client.put(base, json={"sha256": old["sha256"]}, headers=HEADERS).status_code == 422

    # Neue Adresse: Bestätigung fällt weg
    moved = client.put(
        f"{ADMIN}/devices/{device['id']}",
        json={**body, "url": "https://fw-neu.example.com", "token": None},
        headers=HEADERS,
    ).json()["devices"][0]
    assert moved["cert_fingerprint"] is None

    current["pem"] = make_cert("FGT-E")[0]
    again = client.post(base, headers=HEADERS).json()
    client.put(base, json={"sha256": again["sha256"]}, headers=HEADERS)
    removed = client.delete(base, headers=HEADERS).json()["devices"][0]
    assert removed["cert_fingerprint"] is None

    # Nicht ohne Origin (CSRF) und nicht ohne Admin
    assert client.post(base).status_code == 403


def test_cert_info_dataclass() -> None:
    pem, _ = make_cert("FGT-X")
    info = cert_info(pem)
    assert isinstance(info, CertInfo) and info.pem == pem


def test_analyzer_pinned_certificate_trusted_others_refused(server: tuple[str, str]) -> None:
    url, pem = server
    key = "faz-schluessel"  # erfunden
    payload = {"id": 1, "method": "get", "params": []}
    with pytest.raises(AnalyzerError, match="nicht vertrauenswürdig"):
        analyzer_transport(AnalyzerConfig(url=url, adom="root", key=key), payload)
    assert Handler.seen == []
    answer = analyzer_transport(
        AnalyzerConfig(url=url, adom="root", key=key, pinned_pem=pem), payload
    )
    assert answer["result"][0]["tid"] == 7
    assert Handler.seen == [f"Bearer {key}"]
    Handler.seen = []
    other, _ = make_cert("FAZ-ANDERS")
    with pytest.raises(AnalyzerError, match="Fingerabdruck"):
        analyzer_transport(AnalyzerConfig(url=url, adom="root", key=key, pinned_pem=other), payload)
    assert Handler.seen == []


def test_admin_analyzer_read_pin_and_remove(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    client = admin(settings)
    app: Any = client.app
    current = {"pem": make_cert("FAZ-A")[0]}
    seen: list[str] = []

    def fetch(url: str) -> CertInfo:
        seen.append(url)
        return cert_info(current["pem"])

    app.dependency_overrides[get_cert_fetcher] = lambda: fetch
    base = f"{ADMIN}/analyzer/certificate"
    # Ohne Adresse geht es nicht
    assert client.post(base, headers=HEADERS).status_code == 409

    form = {
        "interval_minutes": 60,
        "retention_months": 3,
        "analyzer_enabled": True,
        "analyzer_url": "https://faz.example.com",
        "analyzer_key": "faz-geheim",
    }
    saved = client.put(ADMIN, json=form, headers=HEADERS).json()
    assert saved["analyzer_cert_fingerprint"] is None

    shown = client.post(base, headers=HEADERS).json()
    assert shown["pinned"] is False and seen == ["https://faz.example.com"]
    current["pem"] = make_cert("FAZ-B")[0]
    assert client.put(base, json={"sha256": shown["sha256"]}, headers=HEADERS).status_code == 409
    fresh = client.post(base, headers=HEADERS).json()
    pinned = client.put(base, json={"sha256": fresh["sha256"]}, headers=HEADERS).json()
    assert pinned["analyzer_cert_fingerprint"] == fresh["fingerprint"]
    assert pinned["analyzer_cert_not_after"] and pinned["analyzer_cert_pinned_at"]
    assert client.post(base, headers=HEADERS).json()["pinned"] is True
    config = analyzer_config(db, settings)
    assert config is not None and config.pinned_pem == current["pem"]

    # Speichern ohne neue Adresse behält die Bestätigung, mit neuer fällt sie weg
    kept = client.put(ADMIN, json={**form, "analyzer_key": None}, headers=HEADERS).json()
    assert kept["analyzer_cert_fingerprint"] == fresh["fingerprint"]
    moved = client.put(
        ADMIN,
        json={**form, "analyzer_key": None, "analyzer_url": "https://faz2.example.com"},
        headers=HEADERS,
    ).json()
    assert moved["analyzer_cert_fingerprint"] is None

    # Abgelaufen: nicht bestätigbar
    current["pem"] = make_cert("FAZ-C", days=-2)[0]
    old = client.post(base, headers=HEADERS).json()
    assert client.put(base, json={"sha256": old["sha256"]}, headers=HEADERS).status_code == 422

    current["pem"] = make_cert("FAZ-D")[0]
    again = client.post(base, headers=HEADERS).json()
    client.put(base, json={"sha256": again["sha256"]}, headers=HEADERS)
    removed = client.delete(base, headers=HEADERS).json()
    assert removed["analyzer_cert_fingerprint"] is None
    assert client.post(base).status_code == 403


def test_analyzer_errors_are_explained() -> None:
    from datetime import UTC, datetime

    from werkbank.modules.monitoring.fortigate.faz import (
        AnalyzerConfig,
        AnalyzerError,
        config_events,
    )

    config = AnalyzerConfig(url="https://faz.example.com", adom="root", key="k")
    now = datetime(2026, 12, 1, tzinfo=UTC)

    def run(answer: dict[str, object]) -> str:
        with pytest.raises(AnalyzerError) as caught:
            config_events(config, "fw-a", now, now, transport=lambda c, p: answer)
        return str(caught.value)

    # JSON-RPC 2.0 meldet Fehler unter „error“
    text = run({"jsonrpc": "2.0", "id": 1, "error": {"code": -11, "message": "No permission"}})
    assert "(-11: No permission)" in text and "Recht" in text
    text = run({"id": 1, "result": [{"status": {"code": -6, "message": "Invalid url"}}]})
    assert "(-6: Invalid url)" in text and "ADOM" in text
    # Sonst nur die Feldnamen, keine Inhalte
    assert run({"id": 1, "geheim": "x"}) == (
        "Unerwartete Antwort des FortiAnalyzers (Felder: geheim, id)."
    )


def _slow_transport(done_after: int) -> tuple[list[str], Any]:
    """FortiAnalyzer, dessen Suche erst nach `done_after` Abfragen fertig ist."""
    calls: list[str] = []
    searches: list[int] = []

    def send(config: Any, payload: dict[str, Any]) -> dict[str, Any]:
        calls.append(payload["method"])
        url = payload["params"][0]["url"]
        if payload["method"] == "add":
            return {"jsonrpc": "2.0", "id": 1, "result": {"tid": 42}}
        if url == "/sys/status":
            return {"id": 1, "result": {"data": {"Version": "v7.6"}}}
        if url.endswith("/device"):
            return {"id": 2, "result": {"data": [{"name": "fw-a"}]}}
        gets = len(searches)
        searches.append(1)
        if gets < done_after:
            return {"id": 2, "result": {"percentage": min(90, 5 * gets), "data": []}}
        return {"id": 2, "result": {"percentage": 100, "data": [{"user": "admin"}]}}

    return calls, send


def test_analyzer_waits_for_slow_search() -> None:
    from werkbank.modules.monitoring.fortigate.faz import (
        AnalyzerConfig,
        AnalyzerPendingError,
        config_events,
    )

    config = AnalyzerConfig(url="https://faz.example.com", adom="root", key="k")
    now = datetime(2026, 12, 1, tzinfo=UTC)
    pauses: list[float] = []
    # Langsam, aber innerhalb der Wartezeit: Pausen wachsen bis 5 s
    _, send = _slow_transport(done_after=12)
    events = config_events(config, "fw-a", now, now, send, pauses.append)
    assert events[0]["user"] == "admin"
    assert pauses[:3] == [0.5, 0.75, 1.125] and max(pauses) == 5.0
    # Zu langsam: Fortschritt in der Meldung, höchstens max_wait gewartet
    pauses.clear()
    _, send = _slow_transport(done_after=1000)
    with pytest.raises(AnalyzerPendingError) as caught:
        config_events(config, "fw-a", now, now, send, pauses.append, max_wait=20)
    assert sum(pauses) == 20
    assert "nach 20 s erst" in str(caught.value) and "%" in str(caught.value)


def test_analyzer_diagnosis_counts_slow_search_as_ok() -> None:
    from werkbank.modules.monitoring.fortigate.faz import AnalyzerConfig, diagnose

    config = AnalyzerConfig(url="https://faz.example.com", adom="root", key="k")
    _, send = _slow_transport(done_after=1000)
    now = datetime(2026, 12, 1, tzinfo=UTC)
    steps, events, _ = diagnose(config, "fw-a", now, now, send, lambda seconds: None)
    assert events is None
    last = steps[-1]
    assert last.label == "Log-Suche" and last.ok
    assert "die Rechte passen" in last.text and "4 Minuten" in last.text
