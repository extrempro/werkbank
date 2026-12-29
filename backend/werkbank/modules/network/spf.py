"""Fremde SPF-Einträge zu einem Eintrag der Zone (für „Wer Mails senden darf“ im Detail).

Der Browser zerlegt den SPF-Eintrag selbst (frontend/src/tools/mail-check/records.ts). Der Server
holt nur die Texte, auf die der gespeicherte Eintrag verweist. Gefragt wird derselbe feste
öffentliche Resolver wie beim Abgleich, ein Name lässt sich von außen nicht mitgeben.
"""

import ipaddress
import re
import time
from concurrent.futures import ThreadPoolExecutor, wait
from threading import BoundedSemaphore

from werkbank.modules.monitoring.compare import strip_dot, txt_content
from werkbank.modules.monitoring.dnswire import WireError, parse_response
from werkbank.modules.tools.net import Fetched, Fetcher, NetError, dns_query, valid_name

# Erlaubt sind 10 Abfragen je SPF; 20 Namen genügen, um eine Überschreitung zu zeigen
MAX_NAMES = 20
PARALLEL = 8
# Für alle Ebenen zusammen; was bis dahin nicht da ist, gilt als nicht abrufbar
BUDGET_SECONDS = 5.0
ASK_SECONDS = 3.0
# So viele Abrufe gleichzeitig, damit langsames DNS den Webdienst nicht aufhält
SLOTS = 6
CACHE_SECONDS = 300
CACHE_SIZE = 500
MAX_TEXT = 4096
NXDOMAIN = 3

# Diese Endungen gibt es im öffentlichen DNS nicht, sie kommen nur in internen Netzen vor
_LOCAL_ENDINGS = frozenset(
    {"local", "localhost", "localdomain", "internal", "intranet", "intra", "private"}
    | {"lan", "corp", "home", "test", "invalid", "arpa", "onion"}
)
_slots = BoundedSemaphore(SLOTS)
_cache: dict[tuple[str, str], tuple[float, list[str]]] = {}

_SPF = re.compile(r"v=spf1(\s|$)", re.IGNORECASE)
_INCLUDE = re.compile(r"[+\-~?]?include:(.+)", re.IGNORECASE)
_REDIRECT = re.compile(r"redirect=(.+)", re.IGNORECASE)
_ALL = re.compile(r"[+\-~?]?all", re.IGNORECASE)


def is_spf(text: str) -> bool:
    return _SPF.match(text) is not None


def targets(text: str) -> list[str]:
    """Namen hinter include und redirect. Makros (%) hängen vom Absender ab und fehlen."""
    terms = text.split()[1:]
    end = next((at for at, term in enumerate(terms) if _ALL.fullmatch(term)), None)
    # Was hinter „all“ steht, gilt nicht (RFC 7208, 5.1)
    found = [match.group(1) for term in terms[:end] if (match := _INCLUDE.fullmatch(term))]
    # redirect gilt nur ohne „all“ (6.1)
    if end is None:
        found += [match.group(1) for term in terms if (match := _REDIRECT.fullmatch(term))]
    names = []
    for name in found:
        try:
            names.append(valid_name(name))
        except NetError:
            continue
    return list(dict.fromkeys(names))


def is_public_name(name: str) -> bool:
    """Kann es den Namen im öffentlichen DNS geben? Ohne Punkt, als IP-Adresse oder mit einer
    internen Endung nicht; solche Namen verlassen den Server nie."""
    labels = strip_dot(name).split(".")
    if len(labels) < 2 or labels[-1] in _LOCAL_ENDINGS:
        return False
    try:
        ipaddress.ip_address(strip_dot(name))
    except ValueError:
        return True
    return False


def clear_cache() -> None:
    _cache.clear()


def cached_ask(fetch: Fetcher, resolver: str, name: str) -> list[str] | None:
    """Wie `ask`, Antworten gelten ein paar Minuten."""
    now = time.monotonic()
    hit = _cache.get((resolver, name))
    if hit and now - hit[0] < CACHE_SECONDS:
        return hit[1]
    texts = ask(fetch, resolver, name)
    if texts is not None:
        if len(_cache) >= CACHE_SIZE:
            _cache.clear()
        _cache[(resolver, name)] = (now, texts)
    return texts


def ask(fetch: Fetcher, resolver: str, name: str) -> list[str] | None:
    """SPF-Texte zu einem Namen, auch über einen CNAME; None, wenn die Abfrage nicht ging."""
    try:
        response = parse_response(dns_query(fetch, resolver, name, "TXT")[0])
    except NetError, WireError:
        return None
    if response.rcode not in (0, NXDOMAIN):
        return None
    texts = [txt_content(answer.data) for answer in response.answers if answer.type == "TXT"]
    return [text[:MAX_TEXT] for text in texts if is_spf(text)]


def is_within(name: str, zones: list[str]) -> bool:
    return any(name == zone or name.endswith("." + zone) for zone in map(strip_dot, zones))


def collect(
    fetch: Fetcher,
    resolver: str,
    text: str,
    own: dict[str, list[str]],
    internal: list[str],
) -> dict[str, list[str] | None]:
    """Texte je Name, Ebene für Ebene. `own` sind Einträge aus der Werkbank, sie gelten vor dem
    DNS; Namen in internen Zonen (`internal`) gehen nie an den öffentlichen Resolver.

    None heißt: ließ sich nicht abrufen. Was wegen der Grenzen fehlt, kommt gar nicht vor."""

    def quick(
        method: str,
        url: str,
        body: bytes | None,
        headers: dict[str, str],
        timeout: float,
        size: int,
    ) -> Fetched:
        return fetch(method, url, body, headers, min(timeout, ASK_SECONDS), size)

    out: dict[str, list[str] | None] = {}
    level = targets(text)
    if not level or not _slots.acquire(blocking=False):
        return out
    end = time.monotonic() + BUDGET_SECONDS
    # Ohne „with“: Das würde am Ende auch auf Abfragen warten, deren Zeit schon um ist
    pool = ThreadPoolExecutor(max_workers=PARALLEL)
    try:
        while level and time.monotonic() < end:
            names = level[: MAX_NAMES - len(out)]
            asked = {
                name: pool.submit(cached_ask, quick, resolver, name)
                for name in names
                if name not in own and is_public_name(name) and not is_within(name, internal)
            }
            done, _ = wait(asked.values(), timeout=max(0.0, end - time.monotonic()))
            for name in names:
                if name in own:
                    out[name] = own[name]
                else:
                    future = asked.get(name)
                    out[name] = future.result() if future is not None and future in done else None
            following = [
                target
                for name in names
                for found in (out[name] or [])[:1]
                for target in targets(found)
            ]
            level = [name for name in dict.fromkeys(following) if name not in out]
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
        _slots.release()
    return out
