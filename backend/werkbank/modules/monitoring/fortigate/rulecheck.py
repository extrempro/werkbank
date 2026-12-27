"""Prüfung der Policies eines Geräts gegen das Regelwerk (siehe rulebook.py).

Alles hier arbeitet nur auf den gespeicherten Daten und ist ohne Datenbank testbar. Geprüft
werden eingeschaltete Policies; ausgeschaltete zählen nicht, bis sie jemand wieder einschaltet.
"""

import ipaddress
import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from werkbank.modules.monitoring.fortigate.analysis import OPEN_INTERFACES, Resolver
from werkbank.modules.monitoring.fortigate.findings import fingerprint
from werkbank.modules.monitoring.fortigate.groups import policy_groups
from werkbank.modules.monitoring.fortigate.rulebook import (
    PROFILE_LABELS,
    RULE_TITLES,
    Description,
    Group,
    Naming,
    ObjectPrefixes,
    Rulebook,
    Template,
    has_hidden,
)
from werkbank.modules.monitoring.fortigate.unused import is_default

LOG_LABELS = {"all": "alle Sitzungen", "utm": "nur Sicherheitsereignisse"}
KIND_LABELS = {
    "host": "Hosts",
    "network": "Netze",
    "range": "Bereiche",
    "fqdn": "Domains",
    "address_group": "Adressgruppen",
    "service": "Dienste",
    "service_group": "Dienstgruppen",
}
SHOWN_NAMES = 5
# Höchstlänge des Kommentars in FortiOS
COMMENT_LIMIT = 1023
MISSING = "<ergänzen>"

# Woran die Werkbank erkennt, dass sich eine Policy geändert hat. Feste Liste: Liest eine spätere
# Version zusätzliche Felder, gilt dadurch keine Policy als geändert.
DIGEST_FIELDS = (
    "name",
    "status",
    "srcintf",
    "dstintf",
    "srcaddr",
    "dstaddr",
    "srcaddr_negate",
    "dstaddr_negate",
    "internet_service",
    "service",
    "service_negate",
    "action",
    "nat",
    "poolname",
    "schedule",
    "log",
    "profiles",
    "users",
    "comments",
)


@dataclass(frozen=True)
class Issue:
    code: str
    actual: str
    target: str

    @property
    def title(self) -> str:
        return RULE_TITLES[self.code]


@dataclass
class PolicyCheck:
    policy: dict[str, Any]
    group: str
    issues: list[Issue] = field(default_factory=list)

    @property
    def policy_id(self) -> int:
        return int(self.policy.get("id") or 0)

    @property
    def codes(self) -> list[str]:
        return list(dict.fromkeys(issue.code for issue in self.issues))


@dataclass
class DeviceCheck:
    policies: list[PolicyCheck]
    # Punkte am Gerät selbst, z. B. eine fehlende Abschlussregel
    issues: list[Issue]


def rule_digest(policy: Mapping[str, Any]) -> str:
    return fingerprint({key: policy.get(key) for key in DIGEST_FIELDS})


def german(value: date) -> str:
    return f"{value:%d.%m.%Y}"


def parse_date(text: str) -> date | None:
    """„2026-12-31“ oder „31.12.2026“, auch mit Text dahinter."""
    found = re.match(r"\s*(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)", text)
    if found:
        year, month, day = found.groups()
    else:
        found = re.match(r"\s*(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)", text)
        if not found:
            return None
        day, month, year = found.groups()
    try:
        return date(int(year), int(month), int(day))
    except ValueError:
        return None


def comment_fields(text: str, names: Iterable[str]) -> dict[str, str]:
    """„Feld: Wert“ je bekanntem Feld, untereinander oder in einer Zeile mit „;“, „,“ oder „|“."""
    known = sorted({name.casefold(): name for name in names}.values(), key=len, reverse=True)
    if not known:
        return {}
    # Eine Gruppe je Feld: Welches Feld passt, sagt ihre Nummer. Den gefundenen Text wieder
    # nachzuschlagen ginge schief: IGNORECASE setzt mehr gleich als casefold, z. B. i ohne Punkt
    pattern = "|".join(f"({re.escape(name)})" for name in known)
    marks = list(re.finditer(rf"(?:^|(?<=[\s;,|]))(?:{pattern})[ \t]*:", text, re.IGNORECASE))
    out: dict[str, str] = {}
    for index, mark in enumerate(marks):
        end = marks[index + 1].start() if index + 1 < len(marks) else len(text)
        value = text[mark.end() : end].strip(" \t\r\n;,|")
        out.setdefault(known[(mark.lastindex or 1) - 1], value)
    return out


def _is_missing(value: str | None) -> bool:
    return not value or value.casefold() == MISSING


# --- Namen ---------------------------------------------------------------------------------


@dataclass(frozen=True)
class NameParts:
    temporary: bool
    number: str
    suffix: str


def parse_name(name: str, naming: Naming) -> tuple[NameParts | None, str]:
    """Teile des Namens; passt er nicht zum Schema, stattdessen was zu tun ist."""
    if not name:
        return None, "Name nach dem Schema Nummer_Quelle-Ziel_Dienst"
    if not re.fullmatch(r"[A-Za-z0-9_-]+", name):
        return None, "nur Buchstaben ohne Umlaute, Ziffern, „-“ und „_“"
    if len(name) > naming.max_length:
        return None, f"höchstens {naming.max_length} Zeichen (jetzt {len(name)})"
    prefix = naming.temporary_prefix
    temporary = bool(prefix) and name.startswith(prefix)
    rest = name[len(prefix) :] if temporary else name
    found = re.fullmatch(
        r"(\d{1,3})_([A-Za-z0-9]+)-([A-Za-z0-9]+)_([A-Za-z0-9-]+)(?:_([A-Za-z0-9]+))?", rest
    )
    if found is None:
        return None, "Schema Nummer_Quelle-Ziel_Dienst, z. B. 10_CLT-SRV_HTTPS"
    number, source, _, service, suffix = found.groups()
    if naming.sources and source not in naming.sources:
        return None, f"als Quelle ein Kürzel aus der Liste statt „{source}“"
    allowed = {*naming.suffixes, naming.deny_suffix, naming.transit_suffix} - {""}
    if suffix is None and service in allowed:
        # Der Zusatz darf allein stehen: „30_DMZ-SRV_Transit“
        suffix = service
    if suffix and suffix not in allowed:
        return None, f"einen erlaubten Zusatz am Ende statt „{suffix}“"
    return NameParts(temporary, number, suffix or ""), ""


# --- Prüfung -------------------------------------------------------------------------------


@dataclass
class _Context:
    """Was für alle Policies eines Geräts gleich ist."""

    book: Rulebook
    template: Template
    today: date
    resolver: Resolver
    # Interface → Zone, in der es liegt
    zone_of: dict[str, str]
    zones: frozenset[str]
    loopbacks: frozenset[str]
    interfaces: frozenset[str]
    # Einmalige Zeitpläne; None, wenn der Abruf sie nicht lesen darf
    onetime: frozenset[str] | None
    kinds: dict[str, str]


def _object_kinds(config: Mapping[str, Any], prefixes: ObjectPrefixes) -> dict[str, str]:
    """Name → Art des Objekts, für alle, deren Präfix geprüft wird."""
    out: dict[str, str] = {}
    for entry in config.get("addresses") or []:
        kind = _address_kind(entry)
        if kind and not is_default("addresses", entry):
            out[str(entry.get("name"))] = kind
    for entry in config.get("address_groups") or []:
        if not is_default("address_groups", entry):
            out[str(entry.get("name"))] = "address_group"
    for section, kind in (("services", "service"), ("service_groups", "service_group")):
        for entry in config.get(section) or []:
            name = str(entry.get("name"))
            if name == "ALL" or (prefixes.builtin_services_allowed and is_default(section, entry)):
                continue
            # Adressen und Dienste haben getrennte Namensräume
            out[f"dienst:{name}"] = kind
    return out


def _address_kind(entry: Mapping[str, Any]) -> str:
    kind = entry.get("type")
    if kind == "iprange":
        return "range"
    if kind in ("fqdn", "wildcard-fqdn"):
        return "fqdn"
    if kind in ("ipmask", "interface-subnet"):
        try:
            net = ipaddress.IPv4Network(str(entry.get("value") or ""), strict=False)
        except ValueError:
            return ""
        return "host" if net.prefixlen == 32 else "network"
    return ""


def _context(
    config: Mapping[str, Any], template: Template, book: Rulebook, today: date
) -> _Context:
    zone_of: dict[str, str] = {}
    zones: set[str] = set()
    for zone in config.get("zones") or []:
        zones.add(str(zone.get("name")))
        zone_of.update({member: str(zone.get("name")) for member in zone.get("interfaces") or []})
    for name, members in (config.get("sdwan_zones") or {}).items():
        zones.add(str(name))
        zone_of.update({member: str(name) for member in members or []})
    interfaces = [entry for entry in config.get("interfaces") or [] if entry.get("name")]
    schedules = config.get("schedules")
    return _Context(
        book=book,
        template=template,
        today=today,
        resolver=Resolver(dict(config)),
        zone_of=zone_of,
        zones=frozenset(zones),
        loopbacks=frozenset(str(e["name"]) for e in interfaces if e.get("type") == "loopback"),
        interfaces=frozenset(str(e["name"]) for e in interfaces),
        onetime=frozenset(str(entry.get("name")) for entry in schedules if entry.get("end"))
        if isinstance(schedules, list)
        else None,
        kinds=_object_kinds(config, book.prefixes),
    )


Add = Callable[[str, str, str], None]


def _check_group(
    add: Add, policy: Mapping[str, Any], group: Group | None, label: str, parts: NameParts | None
) -> None:
    if group is None:
        actual = f"Gruppe „{label}“ gibt es in der Vorlage nicht" if label else "ohne Gruppe"
        add("gruppe", actual, "eine Gruppe der Vorlage")
        return
    if parts is not None and group.number and int(parts.number) != int(group.number):
        add(
            "gruppe",
            f"liegt in {group.name}, der Name beginnt mit {parts.number}",
            f"Nummer {group.number} im Namen oder die andere Gruppe",
        )
    if group.kind == "verbot" and policy.get("action") == "accept":
        add("gruppe", f"erlaubt Verkehr in {group.name}", "hier nur Verbote")


def _check_zones(add: Add, ctx: _Context, policy: Mapping[str, Any], group: Group | None) -> None:
    for key, side in (("srcintf", "Quelle"), ("dstintf", "Ziel")):
        single = [
            name
            for name in policy.get(key) or []
            if name in ctx.interfaces
            and name not in ctx.zones
            and not (group is not None and group.loopback_allowed and name in ctx.loopbacks)
        ]
        if not single:
            continue
        zones = sorted({ctx.zone_of[name] for name in single if name in ctx.zone_of})
        target = f"Zone {', '.join(zones)}" if zones else "eine Zone"
        add("zone", f"{side}: Interface {_names(single)}", target)


def _check_open(add: Add, ctx: _Context, policy: Mapping[str, Any], group: Group | None) -> None:
    if policy.get("action") != "accept" or (group is not None and group.any_allowed):
        return
    open_address = ctx.resolver.is_open_address
    wide = []
    if any(name in OPEN_INTERFACES for name in policy.get("srcintf") or []):
        wide.append("Quell-Interface")
    if any(name in OPEN_INTERFACES for name in policy.get("dstintf") or []):
        wide.append("Ziel-Interface")
    if not policy.get("srcaddr_negate") and any(map(open_address, policy.get("srcaddr") or [])):
        wide.append("Quelle")
    if (
        not policy.get("dstaddr_negate")
        and not policy.get("internet_service")
        and any(map(open_address, policy.get("dstaddr") or []))
    ):
        wide.append("Ziel")
    if not policy.get("service_negate") and any(
        map(ctx.resolver.is_open_service, policy.get("service") or [])
    ):
        wide.append("Dienst")
    if wide:
        text = " und ".join([", ".join(wide[:-1]), wide[-1]] if len(wide) > 1 else wide)
        add("offen", f"{text} offen", "eingrenzen oder begründet so lassen")


def _names(names: Iterable[str]) -> str:
    items = list(dict.fromkeys(names))
    rest = len(items) - SHOWN_NAMES
    return ", ".join(items[:SHOWN_NAMES]) + (f" und {rest} weitere" if rest > 0 else "")


def _check_objects(add: Add, ctx: _Context, policy: Mapping[str, Any]) -> None:
    wrong: dict[str, None] = {}
    kinds: dict[str, None] = {}
    names = [(name, name) for key in ("srcaddr", "dstaddr") for name in policy.get(key) or []]
    names += [(name, f"dienst:{name}") for name in policy.get("service") or []]
    for name, key in names:
        kind = ctx.kinds.get(key)
        prefix = getattr(ctx.book.prefixes, kind) if kind else ""
        if kind and prefix and not name.startswith(prefix):
            wrong[name] = None
            kinds[kind] = None
    if wrong:
        target = ", ".join(
            f"{getattr(ctx.book.prefixes, kind)} für {KIND_LABELS[kind]}" for kind in kinds
        )
        add("objekte", _names(wrong), f"Präfix {target}")


def _check_name(
    add: Add, ctx: _Context, policy: Mapping[str, Any], parts: NameParts | None, problem: str
) -> None:
    name = str(policy.get("name") or "")
    if parts is None:
        add("name", name or "ohne Namen", problem)
        return
    deny = ctx.book.naming.deny_suffix
    if not deny:
        return
    if policy.get("action") == "accept" and parts.suffix == deny:
        add("name", f"{name} erlaubt Verkehr", f"kein Zusatz _{deny}")
    elif policy.get("action") != "accept" and parts.suffix != deny:
        add("name", f"{name} verbietet Verkehr", f"Zusatz _{deny} am Ende")


def _check_description(
    add: Add, ctx: _Context, comment: str, fields: Mapping[str, str], parts: NameParts | None
) -> None:
    rules = ctx.book.description
    required = list(rules.required)
    transit = ctx.book.naming.transit_suffix
    if rules.transit_field and transit and parts is not None and parts.suffix == transit:
        required.append(rules.transit_field)
    missing = [name for name in dict.fromkeys(required) if _is_missing(fields.get(name))]
    if missing:
        actual = f"es fehlt: {', '.join(missing)}" if comment.strip() else "kein Kommentar"
        add("beschreibung", actual, "alle Pflichtfelder ausgefüllt")
    for name in (rules.review_field, rules.expiry_field):
        value = fields.get(name, "")
        if not name or _is_missing(value) or parse_date(value) is not None:
            continue
        if name == rules.expiry_field and value.casefold().startswith(rules.permanent.casefold()):
            continue
        hint = f" oder „{rules.permanent}“" if name == rules.expiry_field else ""
        add("beschreibung", f"{name}: „{value[:40]}“ ist kein Datum", f"JJJJ-MM-TT{hint}")


def _check_log(
    add: Add, ctx: _Context, policy: Mapping[str, Any], group: Group | None, parts: NameParts | None
) -> None:
    log = str(policy.get("log") or "")
    actual = LOG_LABELS.get(log, "aus")
    if policy.get("action") != "accept":
        if log != "all":
            add("protokoll", actual, "Protokoll einschalten")
        return
    transit = group is not None and (
        group.kind == "durchleitung"
        or (
            group.kind == "gemischt"
            and parts is not None
            and parts.suffix != ""
            and parts.suffix == ctx.book.naming.transit_suffix
        )
    )
    if transit:
        if log not in LOG_LABELS:
            add("protokoll", actual, "mindestens Sicherheitsereignisse")
    elif log != "all":
        add("protokoll", actual, LOG_LABELS["all"])


def _check_profiles(
    add: Add,
    ctx: _Context,
    policy: Mapping[str, Any],
    group: Group | None,
    fields: Mapping[str, str],
) -> None:
    if policy.get("action") != "accept" or group is None:
        return
    present = policy.get("profiles") or {}
    if "group" in present:
        # Profilgruppe: Was darin steht, liest der Abruf nicht
        return
    missing = [
        PROFILE_LABELS[key]
        for key in group.profiles
        if not present.get(key) or (key == "ssl" and present[key] == "no-inspection")
    ]
    reason_field = ctx.book.description.profile_reason_field
    if not missing or (reason_field and not _is_missing(fields.get(reason_field))):
        return
    hint = f" oder Grund im Feld „{reason_field}“" if reason_field else ""
    add("profile", f"es fehlt: {', '.join(missing)}", f"Profil setzen{hint}")


def _check_expiry(
    add: Add, ctx: _Context, policy: Mapping[str, Any], fields: Mapping[str, str], temporary: bool
) -> None:
    name = ctx.book.description.expiry_field
    expiry = parse_date(fields.get(name, "")) if name else None
    if not temporary and expiry is None:
        return
    if name and expiry is None:
        add("befristung", "temporär, aber ohne Ablaufdatum", f"Datum im Feld „{name}“")
    if expiry is not None and expiry < ctx.today:
        add("befristung", f"abgelaufen am {german(expiry)}", "ausschalten oder neu genehmigen")
    schedule = str(policy.get("schedule") or "always")
    endless = schedule == "always" or (ctx.onetime is not None and schedule not in ctx.onetime)
    if endless:
        until = f" bis {german(expiry)}" if expiry else ""
        add("befristung", f"Zeitplan „{schedule}“ ohne Ende", f"einmaliger Zeitplan{until}")


def _check_review(add: Add, ctx: _Context, fields: Mapping[str, str]) -> None:
    name = ctx.book.description.review_field
    due = parse_date(fields.get(name, "")) if name else None
    if due is not None and due < ctx.today:
        add("review", f"fällig seit {german(due)}", "prüfen und neues Datum eintragen")


def _check_paths(add: Add, ctx: _Context, policy: Mapping[str, Any]) -> None:
    if policy.get("action") != "accept":
        return

    def sides(key: str) -> set[str]:
        names = set(policy.get(key) or [])
        return names | {ctx.zone_of[name] for name in names if name in ctx.zone_of}

    source, target = sides("srcintf"), sides("dstintf")
    for path in ctx.template.forbidden:
        if (path.source in source or source & OPEN_INTERFACES) and (
            path.target in target or target & OPEN_INTERFACES
        ):
            add("wege", f"erlaubt {path.source} → {path.target}", "diesen Weg nie erlauben")


def _check_policy(ctx: _Context, item: PolicyCheck, group: Group | None) -> None:
    policy = item.policy
    parts, problem = parse_name(str(policy.get("name") or ""), ctx.book.naming)
    comment = str(policy.get("comments") or "")
    fields = comment_fields(comment, ctx.book.description.known)

    def add(code: str, actual: str, target: str) -> None:
        if ctx.book.active(code):
            item.issues.append(Issue(code, actual, target))

    prefix = ctx.book.naming.temporary_prefix
    temporary = bool(prefix) and str(policy.get("name") or "").startswith(prefix)
    _check_group(add, policy, group, item.group, parts)
    _check_zones(add, ctx, policy, group)
    _check_open(add, ctx, policy, group)
    _check_objects(add, ctx, policy)
    _check_name(add, ctx, policy, parts, problem)
    _check_description(add, ctx, comment, fields, parts)
    _check_log(add, ctx, policy, group, parts)
    _check_profiles(add, ctx, policy, group, fields)
    _check_expiry(add, ctx, policy, fields, temporary)
    _check_review(add, ctx, fields)
    if group is not None and not group.nat_allowed and policy.get("nat"):
        add("nat", "NAT ist an", "NAT ausschalten")
    _check_paths(add, ctx, policy)


def _check_order(
    book: Rulebook, checks: list[PolicyCheck], order: Mapping[str, int], template: Template
) -> None:
    """Steht eine Gruppe nach einer, die laut Vorlage später kommt? Nur an der ersten Policy."""
    if not book.active("gruppe"):
        return
    highest = -1
    previous = ""
    for item in checks:
        index = order.get(item.group.casefold())
        if index is None:
            previous = ""
            continue
        if index < highest and item.group != previous:
            item.issues.append(
                Issue(
                    "gruppe",
                    f"{item.group} steht nach {template.groups[highest].name}",
                    "Reihenfolge der Vorlage, jede Gruppe nur einmal",
                )
            )
        highest = max(highest, index)
        previous = item.group


def _denies_everything(policy: Mapping[str, Any], resolver: Resolver) -> bool:
    negated = any(policy.get(f"{key}_negate") for key in ("srcaddr", "dstaddr", "service"))
    return (
        policy.get("action") != "accept"
        and not negated
        and not policy.get("users")
        and not policy.get("internet_service")
        and policy.get("schedule") in (None, "", "always")
        and any(name in OPEN_INTERFACES for name in policy.get("srcintf") or [])
        and any(name in OPEN_INTERFACES for name in policy.get("dstintf") or [])
        and any(map(resolver.is_open_address, policy.get("srcaddr") or []))
        and any(map(resolver.is_open_address, policy.get("dstaddr") or []))
        and any(map(resolver.is_open_service, policy.get("service") or []))
    )


def _check_closing(
    ctx: _Context, checks: list[PolicyCheck], order: Mapping[str, int]
) -> list[Issue]:
    """Endet das Gerät mit „alles verbieten“? Fehlt die Regel, ist das ein Punkt am Gerät."""
    if not ctx.book.active("abschluss"):
        return []
    closing = [group.name for group in ctx.template.groups if group.closing]
    where = f" in {closing[0]}" if closing else ""
    last = checks[-1] if checks else None
    if last is None or not _denies_everything(last.policy, ctx.resolver):
        name = str(last.policy.get("name") or f"#{last.policy_id}") if last else ""
        return [
            Issue(
                "abschluss",
                f"die letzte Policy ist „{name}“" if last else "keine Policy",
                f"als letzte Policy alles verbieten, mit Protokoll{where}",
            )
        ]
    index = order.get(last.group.casefold())
    if closing and index is not None and not ctx.template.groups[index].closing:
        last.issues.append(Issue("abschluss", f"liegt in {last.group}", f"Gruppe {closing[0]}"))
    if last.policy.get("log") != "all":
        last.issues = [issue for issue in last.issues if issue.code != "protokoll"]
        last.issues.append(
            Issue("abschluss", "verbietet alles, aber ohne Protokoll", "Protokoll einschalten")
        )
    return []


def check_device(
    config: Mapping[str, Any], template: Template, book: Rulebook, today: date
) -> DeviceCheck:
    """Alle eingeschalteten Policies eines Geräts mit ihren offenen Punkten."""
    ctx = _context(config, template, book, today)
    order = {group.name.casefold(): index for index, group in enumerate(template.groups)}
    policies = list(config.get("policies") or [])
    checks: list[PolicyCheck] = []
    for policy, label in zip(policies, policy_groups(policies), strict=True):
        if policy.get("status", True) is not True:
            continue
        index = order.get(label.casefold())
        group = template.groups[index] if index is not None else None
        item = PolicyCheck(policy, group.name if group else label)
        _check_policy(ctx, item, group)
        checks.append(item)
    _check_order(book, checks, order, template)
    return DeviceCheck(checks, _check_closing(ctx, checks, order))


# --- Vorschlag für die Befehlszeile --------------------------------------------------------


def _safe(value: str) -> bool:
    """Ohne unsichtbare Zeichen außer Zeilenumbrüchen. Eine Rücktaste oder Steuerfolge in einem
    Kommentar könnte beim Einfügen in die Konsole das Anführungszeichen davor löschen."""
    return not has_hidden(value.replace("\n", ""))


def _quoted(value: str) -> str:
    """Text in Anführungszeichen für FortiOS (nur für Werte, die `_safe` sind)."""
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _comment_suggestion(comment: str, rules: Description, missing: Iterable[str]) -> str:
    """Vorhandener Text bleibt; fehlende Felder kommen darunter. Leer, wenn es zu lang würde."""
    fields = comment_fields(comment, rules.known)
    lines = [comment.strip()] if comment.strip() else []
    wanted = list(missing)
    if lines and not fields and wanted:
        # Freier Text ohne Felder: Er ist am ehesten das erste Pflichtfeld (z. B. der Zweck)
        lines = [f"{wanted.pop(0)}: {' '.join(lines[0].split())}"]
    text = "\n".join([*lines, *(f"{name}: {MISSING}" for name in wanted)])
    return text if len(text) <= COMMENT_LIMIT else ""


def suggestion(item: PolicyCheck, config: Mapping[str, Any], book: Rulebook) -> str:
    """Befehle, die nur einsetzen, was sicher ist. Die Werkbank führt nichts davon aus."""
    codes = set(item.codes)
    policy = item.policy
    lines: list[str] = []
    zone_of: dict[str, str] = {}
    for zone in config.get("zones") or []:
        zone_of.update({m: str(zone.get("name")) for m in zone.get("interfaces") or []})
    for name, members in (config.get("sdwan_zones") or {}).items():
        zone_of.update({m: str(name) for m in members or []})
    if "zone" in codes:
        for key in ("srcintf", "dstintf"):
            names = [str(name) for name in policy.get(key) or []]
            zones = list(dict.fromkeys(zone_of.get(name, name) for name in names))
            if zones != names and all(_safe(name) for name in zones):
                lines.append(f"set {key} {' '.join(_quoted(name) for name in zones)}")
    log_issue = next((i for i in item.issues if i.code in ("protokoll", "abschluss")), None)
    if log_issue is not None and policy.get("log") != "all":
        wants_utm = log_issue.target.startswith("mindestens")
        lines.append(f"set logtraffic {'utm' if wants_utm else 'all'}")
    if "nat" in codes:
        lines.append("set nat disable")
    if "beschreibung" in codes:
        comment = str(policy.get("comments") or "").replace("\r\n", "\n").replace("\t", " ")
        fields = comment_fields(comment, book.description.known)
        parts, _ = parse_name(str(policy.get("name") or ""), book.naming)
        wanted = list(book.description.required)
        if (
            book.description.transit_field
            and parts is not None
            and parts.suffix == book.naming.transit_suffix
        ):
            wanted.append(book.description.transit_field)
        missing = [name for name in dict.fromkeys(wanted) if name not in fields]
        text = _comment_suggestion(comment, book.description, missing) if missing else ""
        if text and _safe(text):
            lines.append(f"set comments {_quoted(text)}")
    if not lines:
        return ""
    body = "\n".join(f"        {line}" for line in lines)
    return f"config firewall policy\n    edit {item.policy_id}\n{body}\n    next\nend"
