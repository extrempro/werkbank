"""Genaue TTL direkt vom zuständigen Nameserver einer öffentlichen Zone.

Ein Resolver meldet nur die Restzeit aus seinem Zwischenspeicher. Die eingestellte TTL kennt allein
der Nameserver der Zone. Er wird deshalb zusätzlich gefragt; die Werte kommen weiter vom Resolver.

Regeln: Namen und Adressen der Nameserver sind fremde Daten. Gefragt wird nur eine öffentliche
IPv4-Adresse, nur Port 53, und verbunden wird genau mit der geprüften Adresse (keine zweite
Namensauflösung). Es zählen nur Antworten mit gesetztem AA-Bit: Wer DNS unterwegs umleitet,
antwortet ohne. Zeit, Zahl der Server und Fehlversuche sind begrenzt; ohne genaue Antwort bleibt es
bei der Schätzung aus der Restzeit.
"""

import ipaddress
import threading
import time
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

from werkbank.modules.monitoring.compare import TTL_LIMIT, PublicAnswer, strip_dot
from werkbank.modules.monitoring.dnswire import WireError, parse_response
from werkbank.modules.network.internal_dns import Transport, exchange, query_with_id
from werkbank.modules.tools.net import NetError

# Je Zone höchstens so viele Nameserver und je Nameserver eine Adresse
MAX_SERVERS = 3
# So viele Ebenen über dem Namen der Zone, falls sie öffentlich keine eigene Zone ist
MAX_PARENTS = 4
# Ein Server ohne Antwort wird im selben Lauf nicht weiter gefragt
MAX_FAILURES = 2
# Antwortet von so vielen Servern keiner, ist DNS nach außen gesperrt
BLOCKED_AFTER = 4
# Zeit je Lauf für alle Fragen an Nameserver, in Sekunden
BUDGET = 120.0
PARALLEL = 8
# Gelten als öffentlich, führen aber zu Diensten im eigenen Netz oder beim Anbieter des Servers
NOT_PUBLIC = tuple(
    ipaddress.ip_network(net) for net in ("168.63.129.16/32", "192.0.0.0/24", "192.88.99.0/24")
)

Lookup = Callable[[str, str], PublicAnswer]


@dataclass(frozen=True)
class Server:
    name: str
    address: str


@dataclass(frozen=True)
class ExactTtl:
    ttl: int
    server: str


def is_public(value: str) -> bool:
    """Nur echte öffentliche IPv4-Adressen; nie interne Netze, Loopback, Multicast usw."""
    try:
        address = ipaddress.IPv4Address(value)
    except ValueError:
        return False
    if any(address in net for net in NOT_PUBLIC):
        return False
    return address.is_global and not address.is_multicast and not address.is_reserved


def public_transport(server: str, query: bytes) -> bytes:
    """Fragt eine öffentliche Adresse; die Prüfung steht bewusst direkt vor der Verbindung."""
    if not is_public(server):
        raise NetError("Nur öffentliche Adressen sind erlaubt.")
    return exchange(server, query)


class Authority:
    """Die zuständigen Nameserver eines Laufs, mit Merker für die, die nicht antworten."""

    def __init__(
        self, lookup: Lookup, transport: Transport | None = None, *, budget: float = BUDGET
    ) -> None:
        self._lookup = lookup
        self._send = transport or public_transport
        self._budget = budget
        self._deadline = time.monotonic() + budget
        self._lock = threading.Lock()
        self._servers: dict[str, list[Server]] = {}
        self._failures: dict[str, int] = {}
        self._answered: set[str] = set()
        self._wanted = False
        self._exact = False

    def prepare(self, zones: Iterable[str]) -> None:
        """Nameserver aller Zonen heraussuchen, bevor die Einträge parallel gefragt werden."""
        names = sorted(set(zones))
        if not names:
            return
        with ThreadPoolExecutor(max_workers=min(PARALLEL, len(names))) as pool:
            self._servers = dict(zip(names, pool.map(self._servers_of, names), strict=True))
        # Das Heraussuchen hat seine eigene Frist, die Fragen danach bekommen die volle Zeit
        self._deadline = time.monotonic() + self._budget

    @property
    def blocked(self) -> bool:
        """Gebraucht, aber von keinem Nameserver eine gültige Antwort bekommen."""
        return self._wanted and not self._exact

    def ttl(self, zone: str, fqdn: str, type_name: str, configured: int) -> ExactTtl | None:
        """Eingestellte TTL laut Nameserver; None, wenn sie sich nicht sicher sagen lässt."""
        with self._lock:
            self._wanted = True
        found: list[ExactTtl] = []
        for server in self._servers.get(zone, []):
            if not self._usable(server.address):
                continue
            ttl = self._ask(server, fqdn, type_name)
            if ttl is None:
                continue
            found.append(ExactTtl(ttl, server.name))
            # Eine Abweichung bestätigt ein zweiter Server. Manche Anbieter rechnen die TTL je
            # Antwort neu; dann sind sie sich uneins und die Schätzung ist ehrlicher
            if ttl == configured or len(found) == 2:
                break
        if not found or any(item.ttl != found[0].ttl for item in found):
            return None
        return found[0]

    def _servers_of(self, zone: str) -> list[Server]:
        name = strip_dot(zone)
        for _ in range(MAX_PARENTS):
            if time.monotonic() >= self._deadline:
                return []
            answer = self._lookup(name, "NS")
            if answer.error is not None:
                return []
            if answer.values:
                return self._addresses(answer.values)
            name = name.partition(".")[2]
            if "." not in name:
                return []
        return []

    def _addresses(self, names: list[str]) -> list[Server]:
        out: list[Server] = []
        for value in sorted({strip_dot(value) for value in names})[:MAX_SERVERS]:
            address = next((a for a in self._lookup(value, "A").values if is_public(a)), None)
            if address is not None and all(server.address != address for server in out):
                out.append(Server(value, address))
        return out

    def _usable(self, address: str) -> bool:
        with self._lock:
            if time.monotonic() >= self._deadline:
                return False
            if not self._answered and len(self._failures) >= BLOCKED_AFTER:
                return False
            return address in self._answered or self._failures.get(address, 0) < MAX_FAILURES

    def _ask(self, server: Server, fqdn: str, type_name: str) -> int | None:
        try:
            _, query = query_with_id(fqdn, type_name)
            # Ein Nameserver soll nur aus seiner Zone antworten: keine Rekursion, keine Zusätze
            answer = self._send(server.address, query[:2] + b"\x00\x00" + query[4:])
            response = parse_response(answer)
        except NetError, WireError:
            with self._lock:
                self._failures[server.address] = self._failures.get(server.address, 0) + 1
            return None
        ttl = next(
            (
                item.ttl
                for item in response.answers
                if item.type == type_name and strip_dot(item.name) == fqdn
            ),
            None,
        )
        with self._lock:
            self._answered.add(server.address)
            if not response.authoritative or response.rcode != 0:
                return None
            self._exact = True
        return ttl if ttl is not None and ttl <= TTL_LIMIT else None
