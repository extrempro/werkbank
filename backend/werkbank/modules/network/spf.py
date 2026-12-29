"""Fremde SPF-Einträge zu einem Eintrag der Zone (für „Wer Mails senden darf“ im Detail).

Der Browser zerlegt den SPF-Eintrag selbst (frontend/src/tools/mail-check/records.ts). Der Server
holt nur die Texte, auf die der gespeicherte Eintrag verweist. Gefragt wird derselbe feste
öffentliche Resolver wie beim Abgleich, ein Name lässt sich von außen nicht mitgeben.
"""

import re
import time
from concurrent.futures import ThreadPoolExecutor

from werkbank.modules.monitoring.compare import strip_dot, txt_content
from werkbank.modules.monitoring.dnswire import WireError, parse_response
from werkbank.modules.tools.net import Fetcher, NetError, dns_query, valid_name

# Erlaubt sind 10 Abfragen je SPF; 20 Namen genügen, um eine Überschreitung zu zeigen
MAX_NAMES = 20
PARALLEL = 8
# Danach beginnt keine neue Ebene mehr
BUDGET_SECONDS = 8.0
MAX_TEXT = 4096
NXDOMAIN = 3

_SPF = re.compile(r"v=spf1(\s|$)", re.IGNORECASE)
_INCLUDE = re.compile(r"[+\-~?]?include:(.+)", re.IGNORECASE)
_REDIRECT = re.compile(r"redirect=(.+)", re.IGNORECASE)
_ALL = re.compile(r"[+\-~?]?all", re.IGNORECASE)


def is_spf(text: str) -> bool:
    return _SPF.match(text) is not None


def targets(text: str) -> list[str]:
    """Namen hinter include und redirect. Makros (%) hängen vom Absender ab und fehlen."""
    terms = text.split()[1:]
    found = [match.group(1) for term in terms if (match := _INCLUDE.fullmatch(term))]
    # redirect gilt nur ohne „all“ (RFC 7208, 6.1)
    if not any(_ALL.fullmatch(term) for term in terms):
        found += [match.group(1) for term in terms if (match := _REDIRECT.fullmatch(term))]
    names = []
    for name in found:
        try:
            names.append(valid_name(name))
        except NetError:
            continue
    return list(dict.fromkeys(names))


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
    out: dict[str, list[str] | None] = {}
    level = targets(text)
    end = time.monotonic() + BUDGET_SECONDS
    with ThreadPoolExecutor(max_workers=PARALLEL) as pool:
        while level and time.monotonic() < end:
            names = level[: MAX_NAMES - len(out)]
            remote = [n for n in names if n not in own and not is_within(n, internal)]
            answers = dict(
                zip(remote, pool.map(lambda n: ask(fetch, resolver, n), remote), strict=True)
            )
            for name in names:
                out[name] = own[name] if name in own else answers.get(name)
            following = [
                target
                for name in names
                for found in (out[name] or [])[:1]
                for target in targets(found)
            ]
            level = [name for name in dict.fromkeys(following) if name not in out]
    return out
