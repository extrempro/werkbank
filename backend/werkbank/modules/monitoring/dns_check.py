"""DNS-Abgleich der Zonen im IT-Bestand: Ablauf, Einstellungen und Auftrag (alle 4 Stunden).

Die Zonen und Einträge (Soll) stehen in der Werkbank (modules/network). Jeder Eintrag (Name und
Typ) wird einmal abgefragt (DNS über HTTPS bei einem festen öffentlichen Resolver), verglichen
und das Ergebnis gespeichert. Gesucht wird nichts Neues. Bis 0.302 kamen die Zonen aus NetBox;
die Zeilen führen das Soll deshalb weiter unter dem Schlüssel „netbox“ (Fingerabdrücke von
„bewusst so lassen“ bleiben so gültig).
"""

import hashlib
import json
import logging
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.app_settings import NETZ_DNS_KEY, get_setting
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.compare import (
    ADOPTED,
    CHECKED_TYPES,
    PROBLEMS,
    TTL_LIMIT,
    PublicAnswer,
    Row,
    build_row,
    excluded_by_delegation,
    find_delegations,
    is_private_reverse_zone,
    record_fqdn,
    strip_dot,
)
from werkbank.modules.monitoring.dns_authority import Authority
from werkbank.modules.monitoring.dnswire import Answer, WireError, parse_response
from werkbank.modules.monitoring.models import MonDnsAccepted, MonDnsRow, MonDnsRun
from werkbank.modules.network.internal_dns import Transport
from werkbank.modules.tools.net import RESOLVERS, Fetcher, NetError, dns_query, http_fetch

logger = logging.getLogger(__name__)

DNS_CHECK = "monitoring.dns_netbox"
DNS_CHECK_INTERVAL = timedelta(hours=4)
DEFAULT_RESOLVER = "cloudflare"
PARALLEL = 8
RETRIES = 2
# Zeilen behalten nur die letzten Läufe (für „neu seit dem letzten Lauf“), Zahlen 90 Tage
KEEP_ROW_RUNS = 2
KEEP_RUNS_DAYS = 90
# So lange zeigt die Seite, was zuletzt entschieden wurde
DECIDED_FOR = timedelta(hours=24)
STATUS_OK = "ok"
STATUS_FAILED = "fehlgeschlagen"
RCODE_NAMES = {2: "SERVFAIL", 5: "REFUSED"}
NXDOMAIN = 3


@dataclass(frozen=True)
class DnsCheckConfig:
    resolver: str
    compare_ttl: bool
    # Interne DNS-Server (IP-Adressen, höchstens zwei) für Zonen mit Prüfung „intern“
    internal_servers: tuple[str, ...] = ()


def stored_config(db: Session) -> dict[str, Any]:
    stored: Any = get_setting(db, NETZ_DNS_KEY)
    return stored if isinstance(stored, dict) else {}


def load_config(
    db: Session, settings: Settings, *, require_enabled: bool = True
) -> DnsCheckConfig | None:
    """Einstellungen aus der Verwaltung; None, wenn ausgeschaltet."""
    stored = stored_config(db)
    if require_enabled and stored.get("enabled") is not True:
        return None
    resolver = stored.get("resolver")
    return DnsCheckConfig(
        resolver=resolver if resolver in RESOLVERS else DEFAULT_RESOLVER,
        compare_ttl=stored.get("compare_ttl") is not False,
        internal_servers=internal_servers(stored),
    )


def internal_servers(stored: dict[str, Any]) -> tuple[str, ...]:
    """Gespeicherte interne Server, nur gültige Adressen, höchstens zwei."""
    from werkbank.modules.network.internal_dns import MAX_SERVERS, server_problem

    raw = stored.get("internal_servers")
    values = (
        [str(item).strip() for item in raw if isinstance(item, str)]
        if isinstance(raw, list)
        else []
    )
    return tuple(value for value in values if server_problem(value) is None)[:MAX_SERVERS]


@dataclass
class Soll:
    """Zonen und Einträge im Format, das der Abgleich liest (wie früher aus NetBox)."""

    zones: list[dict[str, Any]]
    records: list[dict[str, Any]]


def load_soll(db: Session) -> Soll:
    """Zonen mit Prüfung über den öffentlichen Resolver und ihre geprüften Einträge."""
    from werkbank.modules.network.models import CHECK_INTERNAL, CHECK_PUBLIC, NetRecord, NetZone

    zones = list(db.scalars(select(NetZone).order_by(NetZone.name)))
    records = list(
        db.scalars(
            select(NetRecord)
            .where(NetRecord.checked.is_(True))
            .order_by(NetRecord.zone_id, NetRecord.id)
        )
    )
    by_id = {zone.id: zone for zone in zones}
    return Soll(
        zones=[
            {
                "id": zone.id,
                "name": zone.name,
                "default_ttl": zone.default_ttl,
                "status": "active" if zone.check in (CHECK_PUBLIC, CHECK_INTERNAL) else "inactive",
                "source": "intern" if zone.check == CHECK_INTERNAL else "oeffentlich",
            }
            for zone in zones
        ],
        records=[
            {
                "id": record.id,
                "zone": {"id": record.zone_id, "name": by_id[record.zone_id].name},
                "name": record.name,
                "type": record.type,
                "value": record.value,
                "ttl": record.ttl,
                "status": "active" if record.active else "inactive",
                "link": f"/bestand/netz/dns/{record.zone_id}?auswahl={record.id}",
            }
            for record in records
            if record.zone_id in by_id
        ],
    )


def resolve(fetch: Fetcher, resolver: str, fqdn: str, type_name: str) -> PublicAnswer:
    """Öffentliche Antwort für Name und Typ; zwei Wiederholungen bei Netzfehlern."""
    for attempt in range(RETRIES + 1):
        try:
            wire, _ = dns_query(fetch, resolver, fqdn, type_name)
            response = parse_response(wire)
        except (NetError, WireError) as error:
            if attempt < RETRIES:
                time.sleep(0.5 * (attempt + 1))
                continue
            return PublicAnswer(error=str(error))
        if response.rcode in RCODE_NAMES:
            return PublicAnswer(error=f"Resolver meldet {RCODE_NAMES[response.rcode]}.")
        if response.rcode not in (0, NXDOMAIN):
            return PublicAnswer(error=f"Resolver meldet Fehler {response.rcode}.")
        own = [answer for answer in response.answers if strip_dot(answer.name) == fqdn]
        matching = [answer for answer in own if answer.type == type_name]
        cname = next((answer.data for answer in own if answer.type == "CNAME"), None)
        return PublicAnswer(
            values=[answer.data for answer in matching],
            ttl=_answer_ttl(matching),
            cname=strip_dot(cname) if cname and type_name != "CNAME" else None,
        )
    return PublicAnswer(error="Keine Antwort.")


def _answer_ttl(matching: list[Answer]) -> int | None:
    """TTL der Antwort; unmögliche Werte zählen nicht."""
    ttl = matching[0].ttl if matching else None
    return ttl if ttl is not None and ttl <= TTL_LIMIT else None


def resolve_internal(transport: Transport, server: str, fqdn: str, type_name: str) -> PublicAnswer:
    """Antwort eines internen DNS-Servers; eine Wiederholung bei Netzfehlern."""
    from werkbank.modules.network.internal_dns import query_with_id

    for attempt in range(2):
        try:
            _, query = query_with_id(fqdn, type_name)
            response = parse_response(transport(server, query))
        except (NetError, WireError) as error:
            if attempt == 0:
                time.sleep(0.3)
                continue
            return PublicAnswer(error=str(error))
        if response.rcode in RCODE_NAMES:
            return PublicAnswer(error=f"{server} meldet {RCODE_NAMES[response.rcode]}.")
        if response.rcode not in (0, NXDOMAIN):
            return PublicAnswer(error=f"{server} meldet Fehler {response.rcode}.")
        if not (response.answers or response.authoritative or response.recursive):
            # Nur ein Verweis auf andere Server: Ob es den Eintrag gibt, sagt das nicht
            return PublicAnswer(error=f"{server} ist für {fqdn} nicht zuständig.")
        own = [answer for answer in response.answers if strip_dot(answer.name) == fqdn]
        matching = [answer for answer in own if answer.type == type_name]
        cname = next((answer.data for answer in own if answer.type == "CNAME"), None)
        return PublicAnswer(
            values=[answer.data for answer in matching],
            ttl=_answer_ttl(matching),
            cname=strip_dot(cname) if cname and type_name != "CNAME" else None,
            ttl_server=server if response.authoritative else None,
        )
    return PublicAnswer(error="Keine Antwort.")


def ask_internal(
    transport: Transport, servers: tuple[str, ...], fqdn: str, type_name: str
) -> tuple[PublicAnswer, list[str] | None, str | None]:
    """Fragt alle internen Server. Liefert die Antwort zum Vergleich, die abweichende Antwort des
    zweiten Servers (sonst None) und einen Hinweis."""
    if not servers:
        return PublicAnswer(error="Es sind keine internen DNS-Server eingetragen."), None, None
    answers = [(server, resolve_internal(transport, server, fqdn, type_name)) for server in servers]
    usable = [(server, answer) for server, answer in answers if answer.error is None]
    if not usable:
        return answers[0][1], None, None
    first_server, first = usable[0]
    note: str | None = None
    second: list[str] | None = None
    failed = [server for server, answer in answers if answer.error is not None]
    if failed:
        note = f"{', '.join(failed)} antwortet nicht; verglichen mit {first_server}."
    elif len(usable) > 1:
        other_server, other = usable[1]
        if sorted(other.values) != sorted(first.values):
            second = list(other.values)
            note = (
                f"Die DNS-Server antworten unterschiedlich: {first_server} und {other_server}. "
                "Die Replikation ist womöglich noch nicht durch."
            )
    return first, second, note


@dataclass
class CheckResult:
    rows: list[Row]
    zones: int
    records: int
    queries: int
    delegations: list[str]
    skipped_types: dict[str, int]
    # Kein zuständiger Nameserver hat geantwortet: Alle TTLs sind geschätzt
    ttl_estimated: bool = False


def _ttl(record: dict[str, Any], zone: dict[str, Any] | None) -> int | None:
    for value in (record.get("ttl"), (zone or {}).get("default_ttl")):
        if isinstance(value, int):
            return value
    return None


def _in_child_zone(fqdn: str, own: str, zone_names: set[str]) -> bool:
    """Liegt der Name in einer anderen Zone, die spezifischer ist als die eigene?"""
    name = fqdn.lower()
    return any(
        len(other) > len(own) and (name == other or name.endswith("." + other))
        for other in zone_names
        if other != own
    )


def run_check(
    config: DnsCheckConfig,
    soll: Soll,
    *,
    fetch: Fetcher = http_fetch,
    transport: Transport | None = None,
    authority: Transport | None = None,
) -> CheckResult:
    """Ein Abgleich der Einträge aus `soll`. Öffentliche Zonen fragt der Resolver, interne Zonen
    die internen DNS-Server; Reverse-Zonen privater Adressen nur intern. Die TTL öffentlicher
    Einträge nennt der zuständige Nameserver (`authority`)."""
    from werkbank.modules.network.internal_dns import udp_tcp_transport

    send = transport or udp_tcp_transport
    all_zones = soll.zones
    zones = [
        zone
        for zone in all_zones
        if zone.get("status", "active") == "active"
        and (
            zone.get("source") == "intern" or not is_private_reverse_zone(str(zone.get("name", "")))
        )
    ]
    zone_by_id = {zone["id"]: zone for zone in zones if isinstance(zone.get("id"), int)}
    records = [
        record
        for record in soll.records
        if isinstance(record.get("zone"), dict) and record["zone"].get("id") in zone_by_id
    ]
    zone_names = {strip_dot(str(zone.get("name", ""))) for zone in all_zones}
    delegations = find_delegations(records, zone_names)

    expected: dict[str, list[dict[str, Any]]] = {}
    inactive: dict[str, list[dict[str, Any]]] = {}
    places: dict[str, tuple[str, str, dict[str, Any]]] = {}
    skipped: dict[str, int] = {}
    counted = 0
    for record in records:
        type_name = str(record.get("type", "")).upper()
        fqdn = record_fqdn(record)
        if excluded_by_delegation(fqdn, type_name, delegations):
            continue
        if _in_child_zone(fqdn, strip_dot(str(record["zone"].get("name", ""))), zone_names):
            # Gehört zu einer eigenen, spezifischeren Zone (z. B. interne Unterzone): dort prüfen,
            # damit sich öffentliche und interne Einträge nie vermischen
            continue
        if type_name not in CHECKED_TYPES:
            skipped[type_name] = skipped.get(type_name, 0) + 1
            continue
        counted += 1
        key = f"{fqdn}|{type_name}"
        target = inactive if record.get("status", "active") != "active" else expected
        target.setdefault(key, []).append(record)
        places.setdefault(key, (fqdn, type_name, zone_by_id[record["zone"]["id"]]))

    keys = sorted(places)

    def configured(key: str) -> int | None:
        first = (expected.get(key) or inactive.get(key) or [{}])[0]
        return _ttl(first, places[key][2])

    nameservers = Authority(
        lambda name, kind: resolve(fetch, config.resolver, name, kind), authority
    )
    if config.compare_ttl:
        nameservers.prepare(
            strip_dot(str(zone.get("name", "")))
            for _, _, zone in places.values()
            if zone.get("source") != "intern"
        )

    def public_answer(key: str) -> PublicAnswer:
        fqdn, type_name, zone = places[key]
        answer = resolve(fetch, config.resolver, fqdn, type_name)
        ttl = configured(key)
        zone_name = strip_dot(str(zone.get("name", "")))
        # NS unter der Zonenspitze gehören der Unterzone; deren TTL sagt nichts über diese Zone
        delegated = type_name == "NS" and fqdn != zone_name
        if not config.compare_ttl or not answer.values or ttl is None or delegated:
            return answer
        exact = nameservers.ttl(zone_name, fqdn, type_name, ttl)
        if exact is None:
            return answer
        return replace(answer, ttl=exact.ttl, ttl_server=exact.server)

    def ask(key: str) -> tuple[str, tuple[PublicAnswer, list[str] | None, str | None]]:
        fqdn, type_name, zone = places[key]
        if zone.get("source") == "intern":
            return key, ask_internal(send, config.internal_servers, fqdn, type_name)
        return key, (public_answer(key), None, None)

    answers: dict[str, tuple[PublicAnswer, list[str] | None, str | None]] = {}
    if keys:
        with ThreadPoolExecutor(max_workers=min(PARALLEL, len(keys))) as pool:
            answers = dict(pool.map(ask, keys))

    rows = []
    for key in keys:
        fqdn, type_name, zone = places[key]
        mine = expected.get(key, [])
        first = (mine or inactive.get(key) or [{}])[0]
        url = first.get("link")
        answer, second, note = answers[key]
        row = build_row(
            fqdn=fqdn,
            type_name=type_name,
            zone=strip_dot(str(zone.get("name", ""))),
            expected=[str(record.get("value", "")) for record in mine],
            inactive=[str(record.get("value", "")) for record in inactive.get(key, [])],
            answer=answer,
            configured_ttl=configured(key),
            compare_ttl=config.compare_ttl,
            netbox_url=url if isinstance(url, str) and url.startswith("/bestand/") else None,
            source="intern" if zone.get("source") == "intern" else "oeffentlich",
        )
        if note:
            row.notes.append(note)
        if second is not None:
            row.second = second
            # Unterschied zwischen den Servern zählt als Abweichung (Hinweis steht dabei)
            if row.status == "ok":
                row.status = "abweichend"
        rows.append(row)
    return CheckResult(
        rows=rows,
        zones=len(zones),
        records=counted,
        queries=len(keys),
        delegations=[delegation.fqdn for delegation in delegations],
        skipped_types=skipped,
        ttl_estimated=nameservers.blocked,
    )


def counts_of(rows: list[Row]) -> dict[str, int]:
    out: dict[str, int] = {}
    for row in rows:
        out[row.status] = out.get(row.status, 0) + 1
    return out


class CheckError(Exception):
    """Der Abgleich ließ sich nicht durchführen; die Meldung ist für Menschen gedacht."""


Checker = Callable[[DnsCheckConfig, Soll], CheckResult]


def record_run(
    db: Session,
    settings: Settings,
    *,
    checker: Checker | None = None,
    now: datetime | None = None,
) -> MonDnsRun | None:
    """Führt den Abgleich aus und speichert ihn. None, wenn er ausgeschaltet ist oder es keine
    Zone gibt."""
    config = load_config(db, settings)
    if config is None:
        return None
    soll = load_soll(db)
    if not soll.zones:
        return None
    started = now or now_utc()
    run = MonDnsRun(
        started_at=started, status=STATUS_OK, zones=0, records=0, queries=0, counts={}, details={}
    )
    try:
        result = (checker or run_check)(config, soll)
    except CheckError as error:
        run.status = STATUS_FAILED
        run.error = str(error)
    else:
        run.zones, run.records, run.queries = result.zones, result.records, result.queries
        run.counts = counts_of(result.rows)
        run.details = {
            "delegations": result.delegations,
            "skipped_types": result.skipped_types,
            "resolver": config.resolver,
            "ttl_estimated": result.ttl_estimated,
        }
        db.add(run)
        db.flush()
        meanwhile = _adopted_since(db, run.id, started)
        decided = _recently_decided(db, run.id, started)
        for row in result.rows:
            if row.key in meanwhile:
                # Während dieses Laufs übernommen: Er kennt den neuen Stand noch nicht
                kept = meanwhile[row.key]
                db.add(
                    MonDnsRow(
                        run_id=run.id,
                        key=kept.key,
                        fqdn=kept.fqdn,
                        type=kept.type,
                        zone=kept.zone,
                        status=ADOPTED,
                        data=dict(kept.data),
                    )
                )
                continue
            db.add(
                MonDnsRow(
                    run_id=run.id,
                    key=row.key[:300],
                    fqdn=row.fqdn[:260],
                    type=row.type[:12],
                    zone=row.zone[:260],
                    status=row.status,
                    data={
                        "netbox": row.netbox,
                        "inactive": row.inactive,
                        "public": row.public,
                        "missing": row.missing,
                        "extra": row.extra,
                        "notes": row.notes,
                        "netbox_url": row.netbox_url,
                        "source": row.source,
                        "second": row.second,
                        "cname": row.cname,
                        "public_ttl": row.public_ttl,
                        "zone_ttl": row.zone_ttl,
                        "ttl_server": row.ttl_server,
                        "decided": decided.get(row.key),
                    },
                )
            )
    run.finished_at = now or now_utc()
    db.add(run)
    db.flush()
    purge(db, now=started)
    db.commit()
    return run


def _previous_run(db: Session, run_id: int) -> int | None:
    return db.scalar(
        select(MonDnsRun.id)
        .where(MonDnsRun.status == STATUS_OK, MonDnsRun.id < run_id)
        .order_by(MonDnsRun.id.desc())
        .limit(1)
    )


def _adopted_since(db: Session, run_id: int, started: datetime) -> dict[str, MonDnsRow]:
    """Zeilen des vorigen Laufs, deren Stand nach `started` übernommen wurde. Der vorgezogene
    nächste Lauf prüft sie; bis dahin gelten sie weiter als übernommen."""
    previous = _previous_run(db, run_id)
    rows = db.scalars(
        select(MonDnsRow).where(MonDnsRow.run_id == previous, MonDnsRow.status == ADOPTED)
    )
    return {
        row.key: row
        for row in rows
        if datetime.fromisoformat(str(row.data["adopted_at"])) >= started
    }


def _recently_decided(db: Session, run_id: int, now: datetime) -> dict[str, dict[str, Any]]:
    """Was zuletzt übernommen wurde und von wem, aus den Zeilen des vorigen Laufs. So zeigt die
    Seite nach dem nächsten Lauf, ob der Eintrag jetzt stimmt."""
    previous = _previous_run(db, run_id)
    rows = db.scalars(select(MonDnsRow).where(MonDnsRow.run_id == previous))
    return {
        row.key: row.data["decided"]
        for row in rows
        if (at := decided_at(row)) is not None and at >= now - DECIDED_FOR
    }


def decided_at(row: MonDnsRow) -> datetime | None:
    """Zeitpunkt der letzten Übernahme dieser Zeile, wenn sie noch gemerkt ist."""
    decided = row.data.get("decided") if isinstance(row.data, dict) else None
    return datetime.fromisoformat(str(decided["at"])) if isinstance(decided, dict) else None


def purge(db: Session, *, now: datetime) -> None:
    """Alte Läufe löschen; Zeilen nur für die letzten Läufe behalten."""
    db.execute(delete(MonDnsRun).where(MonDnsRun.started_at < now - timedelta(days=KEEP_RUNS_DAYS)))
    keep = list(
        db.scalars(
            select(MonDnsRun.id)
            .where(MonDnsRun.status == STATUS_OK)
            .order_by(MonDnsRun.id.desc())
            .limit(KEEP_ROW_RUNS)
        )
    )
    db.execute(delete(MonDnsRow).where(MonDnsRow.run_id.not_in(keep or [0])))


def latest_ok_runs(db: Session, count: int = KEEP_ROW_RUNS) -> list[MonDnsRun]:
    return list(
        db.scalars(
            select(MonDnsRun)
            .where(MonDnsRun.status == STATUS_OK)
            .order_by(MonDnsRun.id.desc())
            .limit(count)
        )
    )


def problem_keys(db: Session, run_id: int) -> set[str]:
    return set(
        db.scalars(
            select(MonDnsRow.key).where(MonDnsRow.run_id == run_id, MonDnsRow.status.in_(PROBLEMS))
        )
    )


def fingerprint(status: str, data: dict[str, Any] | None) -> str:
    """Fingerabdruck einer Zeile für „bewusst so lassen“: Status und Werte aus NetBox und DNS.
    CNAME und die Antwort des zweiten Servers zählen nur mit, wenn es sie gibt: So gelten
    Entscheidungen aus der Zeit davor weiter."""
    values = data if isinstance(data, dict) else {}
    content = {
        "status": status,
        **{
            name: sorted(str(item) for item in values.get(name) or [])
            for name in ("netbox", "inactive", "public")
        },
        **({"cname": values["cname"]} if values.get("cname") else {}),
        **(
            {"second": sorted(str(item) for item in values["second"])}
            if values.get("second") is not None
            else {}
        ),
    }
    return hashlib.sha256(json.dumps(content, sort_keys=True).encode()).hexdigest()


def accepted_rows(db: Session, rows: list[MonDnsRow]) -> dict[str, MonDnsAccepted]:
    """Gültige Entscheidungen „bewusst so lassen“ für diese Zeilen (Fingerabdruck passt)."""
    keys = [row.key for row in rows if row.status in PROBLEMS]
    if not keys:
        return {}
    stored = {
        item.key: item
        for item in db.scalars(select(MonDnsAccepted).where(MonDnsAccepted.key.in_(keys)))
    }
    return {
        row.key: stored[row.key]
        for row in rows
        if row.key in stored and stored[row.key].fingerprint == fingerprint(row.status, row.data)
    }


def accepted_keys(db: Session, run_id: int) -> set[str]:
    rows = list(
        db.scalars(
            select(MonDnsRow).where(MonDnsRow.run_id == run_id, MonDnsRow.status.in_(PROBLEMS))
        )
    )
    return set(accepted_rows(db, rows))


def new_problem_keys(db: Session) -> tuple[MonDnsRun | None, set[str]]:
    """Probleme des letzten Laufs, die im vorletzten noch nicht da waren (ohne die bewusst so
    gelassenen)."""
    runs = latest_ok_runs(db)
    if not runs:
        return None, set()
    current = problem_keys(db, runs[0].id) - accepted_keys(db, runs[0].id)
    previous = problem_keys(db, runs[1].id) if len(runs) > 1 else set()
    return runs[0], current - previous


def dns_check_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    record_run(db, settings)
