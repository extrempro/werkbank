"""Abfragen an die internen DNS-Server (z. B. Domänencontroller) für den DNS-Abgleich.

Regeln: nur die in der Verwaltung eingetragenen Adressen (IP-Adressen, keine Namen), nur Port 53,
nur interne Adressen (privat oder Shared Address Space, nie Loopback, Link-Local oder öffentlich),
zufällige Kennung je Anfrage, Antwort muss Kennung und Frage spiegeln, Zeitlimit und Höchstgröße.
UDP zuerst, bei abgeschnittener Antwort TCP. Gefragt werden nur Namen und Typen aus den Zonen.
"""

import ipaddress
import secrets
import socket
import time
from collections.abc import Callable

from werkbank.modules.tools.net import NetError, build_query

PORT = 53
TIMEOUT = 3.0
UDP_MAX = 4096
TCP_MAX = 65_535
MAX_SERVERS = 2
# Erlaubte Netze für interne DNS-Server: feste Liste statt `is_private` (die je nach
# Python-Version auch Teredo, 6to4 oder Dokumentationsnetze einschließt)
ALLOWED = tuple(
    ipaddress.ip_network(net)
    for net in (
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "100.64.0.0/10",  # Shared Address Space (RFC 6598), z. B. VPN-Netze
        "fc00::/7",  # Unique Local Addresses
    )
)

# (Server, Anfrage) → Antwort im Wire-Format; in Tests ersetzt
Transport = Callable[[str, bytes], bytes]


def normalize(value: str) -> str | None:
    """Einheitliche Schreibweise einer erlaubten Adresse, sonst None."""
    return None if server_problem(value) else str(ipaddress.ip_address(value.strip()))


def server_problem(value: str) -> str | None:
    """Fehlertext für eine Server-Adresse oder None."""
    text = value.strip()
    if len(text) > 45 or "%" in text:
        return "Bitte eine IP-Adresse ohne Zusatz eintragen."
    try:
        address = ipaddress.ip_address(text)
    except ValueError:
        return "Bitte eine IP-Adresse eintragen, keinen Namen."
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped is not None:
        return "Bitte die IPv4-Adresse direkt eintragen."
    if not any(address in net for net in ALLOWED):
        return "Nur interne Adressen sind erlaubt (z. B. 10.0.0.0/8 oder fd00::/8)."
    return None


def query_with_id(name: str, qtype: str) -> tuple[bytes, bytes]:
    """Anfrage mit zufälliger Kennung; liefert (Kennung, Anfrage)."""
    query = bytearray(build_query(name, qtype))
    ident = secrets.token_bytes(2)
    query[0:2] = ident
    return ident, bytes(query)


def _check(answer: bytes, query: bytes) -> bytes:
    """Antwort passt zur Anfrage: gleiche Kennung, Antwort-Bit gesetzt, gleiche Frage."""
    if len(answer) < 12 or answer[0:2] != query[0:2] or not answer[2] & 0x80:
        raise NetError("Der DNS-Server antwortet nicht passend.")
    question = query[12:]
    if answer[12 : 12 + len(question)].lower() != question.lower():
        raise NetError("Der DNS-Server antwortet auf eine andere Frage.")
    return answer


def _rest(deadline: float) -> float:
    """Restzeit bis zur Frist; danach Zeitüberschreitung."""
    rest = deadline - time.monotonic()
    if rest <= 0:
        raise TimeoutError
    return rest


def _read_exact(sock: socket.socket, size: int, deadline: float) -> bytes:
    data = b""
    while len(data) < size:
        sock.settimeout(_rest(deadline))
        chunk = sock.recv(size - len(data))
        if not chunk:
            raise NetError("Der DNS-Server hat die Verbindung beendet.")
        data += chunk
    return data


def _udp(server: str, family: int, query: bytes, deadline: float) -> bytes:
    """Wartet bis zur Frist auf eine passende Antwort; fremde Pakete werden verworfen."""
    with socket.socket(family, socket.SOCK_DGRAM) as sock:
        sock.settimeout(_rest(deadline))
        sock.connect((server, PORT))
        sock.send(query)
        while True:
            sock.settimeout(_rest(deadline))
            answer = sock.recv(UDP_MAX)
            try:
                return _check(answer, query)
            except NetError:
                continue


def udp_tcp_transport(server: str, query: bytes) -> bytes:
    """Fragt einen internen DNS-Server; andere Adressen sind nicht erlaubt."""
    problem = server_problem(server)
    if problem:
        raise NetError(problem)
    return exchange(server, query)


def exchange(server: str, query: bytes) -> bytes:
    """Fragt den Server über UDP, bei gesetztem TC-Bit über TCP; höchstens TIMEOUT je Weg.
    Prüft die Adresse nicht: Das macht, wer aufruft (hier für interne Server,
    `monitoring/dns_authority.py` für öffentliche)."""
    family = socket.AF_INET6 if ":" in server else socket.AF_INET
    try:
        answer = _udp(server, family, query, time.monotonic() + TIMEOUT)
        if not answer[2] & 0x02:
            return answer
        deadline = time.monotonic() + TIMEOUT
        with socket.create_connection((server, PORT), timeout=_rest(deadline)) as stream:
            stream.settimeout(_rest(deadline))
            stream.sendall(len(query).to_bytes(2, "big") + query)
            size = int.from_bytes(_read_exact(stream, 2, deadline), "big")
            if size > TCP_MAX:
                raise NetError("Die Antwort des DNS-Servers ist zu groß.")
            return _check(_read_exact(stream, size, deadline), query)
    except TimeoutError as error:
        raise NetError(f"Der DNS-Server {server} antwortet nicht.") from error
    except OSError as error:
        raise NetError(f"Der DNS-Server {server} ist nicht erreichbar.") from error
