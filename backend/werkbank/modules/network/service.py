"""Gemeinsame Logik des Bereichs Netz: Prüfen von Zonen und Einträgen, Übernehmen von Listen
(Zonendatei, NetBox) und der Stand eines Eintrags aus dem letzten DNS-Abgleich."""

import ipaddress
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.sessions import CurrentUser
from werkbank.modules.monitoring.compare import record_fqdn, strip_dot
from werkbank.modules.network.models import (
    CHECK_NONE,
    CHECK_PUBLIC,
    KIND_INTERNAL,
    KIND_PUBLIC,
    NetRecord,
    NetZone,
)
from werkbank.modules.network.zonefile import TTL_MAX, TYPES, valid_name, valid_value

ZONE_RE_MAX = 253
NAME_TYPES = ("CNAME", "NS", "PTR", "DNAME")


def zone_name(value: str) -> str | None:
    """Zonenname klein und ohne Punkt am Ende; None, wenn er nicht gültig ist."""
    clean = value.strip().lower().removesuffix(".")
    if not clean or len(clean) > ZONE_RE_MAX or clean == "@" or not valid_name(clean):
        return None
    if clean.startswith("*"):
        return None
    return clean


def record_problem(
    name: str, type_name: str, value: str, ttl: int | None, zone: str | None = None
) -> str | None:
    """Fehlertext für einen Eintrag oder None."""
    if not valid_name(name):
        return "Der Name ist nicht gültig (z. B. @, www oder _sip._tls, ohne Zone dahinter)."
    if zone is not None and name != "@" and len(f"{name}.{zone}") > 253:
        return "Name und Zone sind zusammen länger als 253 Zeichen."
    if type_name not in TYPES:
        return "Diesen Typ führt die Werkbank nicht."
    if type_name == "CNAME" and name == "@":
        return "Die Zone selbst kann kein CNAME sein."
    if ttl is not None and not 0 <= ttl <= TTL_MAX:
        return "Die TTL ist nicht gültig."
    return valid_value(type_name, value)


def fqdn_of(record_name: str, zone: str) -> str:
    return record_fqdn({"name": record_name, "zone": {"name": zone}})


def address_from_reverse(name: str) -> str | None:
    """Adresse aus einem vollständigen Reverse-Namen (nur ganze Adressen)."""
    try:
        if name.endswith(".in-addr.arpa"):
            parts = name.removesuffix(".in-addr.arpa").split(".")
            if len(parts) != 4:
                return None
            return str(ipaddress.IPv4Address(".".join(reversed(parts))))
        if name.endswith(".ip6.arpa"):
            nibbles = name.removesuffix(".ip6.arpa").split(".")
            if len(nibbles) != 32 or any(len(nibble) != 1 for nibble in nibbles):
                return None
            hexa = "".join(reversed(nibbles))
            return str(ipaddress.IPv6Address(int(hexa, 16)))
    except ValueError:
        return None
    return None


def key_of(record: NetRecord, zone: str) -> str:
    """Schlüssel wie in den Zeilen des Abgleichs: Name|Typ."""
    return f"{fqdn_of(record.name, zone)}|{record.type.upper()}"


def zone_kind_for(name: str) -> tuple[str, str]:
    """Art und Prüfung für eine übernommene Zone: Reverse-Zonen privater Adressen sind intern
    und werden nicht öffentlich geprüft."""
    from werkbank.modules.monitoring.compare import is_private_reverse_zone

    if is_private_reverse_zone(name):
        return KIND_INTERNAL, CHECK_NONE
    return KIND_PUBLIC, CHECK_PUBLIC


def absolute_value(type_name: str, value: str) -> str:
    """Wert aus einer DNS-Antwort so, wie er in der Zone stehen soll: Ziel-Namen mit Punkt am
    Ende (sonst hingen sie relativ an der Zone)."""
    clean = value.strip()
    if type_name in NAME_TYPES:
        return clean if clean.endswith(".") else f"{clean}."
    if type_name in ("MX", "SRV"):
        parts = clean.split()
        if parts and not parts[-1].endswith("."):
            parts[-1] = f"{parts[-1]}."
        return " ".join(parts)
    return clean


def relative_record_name(fqdn: str, zone: str) -> str | None:
    """Name relativ zur Zone für einen vollen Namen; None, wenn er nicht in der Zone liegt."""
    name = strip_dot(fqdn)
    zone = strip_dot(zone)
    if name == zone:
        return "@"
    if name.endswith("." + zone):
        return name.removesuffix("." + zone)
    return None


def ip_problem(type_name: str, value: str) -> bool:
    try:
        if type_name == "A":
            ipaddress.IPv4Address(value)
        elif type_name == "AAAA":
            ipaddress.IPv6Address(value)
    except ValueError:
        return True
    return False


@dataclass
class Incoming:
    """Ein Eintrag, der übernommen werden soll."""

    name: str
    type: str
    value: str
    ttl: int | None
    active: bool = True


@dataclass
class MergePlan:
    """Was eine Übernahme in einer Zone tut."""

    new: list[Incoming] = field(default_factory=list)
    same: int = 0
    # Nur beim Ersetzen: Einträge, die wegfallen
    removed: list[NetRecord] = field(default_factory=list)


def _identity(name: str, type_name: str, value: str) -> tuple[str, str, str]:
    return name.lower(), type_name.upper(), " ".join(value.split())


def merge_plan(db: Session, zone: NetZone, incoming: list[Incoming], *, replace: bool) -> MergePlan:
    """Neue Einträge (nach Name, Typ und Wert), gleiche und beim Ersetzen die wegfallenden."""
    existing = list(db.scalars(select(NetRecord).where(NetRecord.zone_id == zone.id)))
    known = {_identity(item.name, item.type, item.value): item for item in existing}
    plan = MergePlan()
    seen: set[tuple[str, str, str]] = set()
    for item in incoming:
        identity = _identity(item.name, item.type, item.value)
        if identity in seen:
            continue
        seen.add(identity)
        if identity in known:
            plan.same += 1
        else:
            plan.new.append(item)
    if replace:
        plan.removed = [record for key, record in known.items() if key not in seen]
    return plan


def apply_plan(db: Session, zone: NetZone, plan: MergePlan, user: CurrentUser) -> None:
    for record in plan.removed:
        db.delete(record)
    for item in plan.new:
        db.add(
            NetRecord(
                zone_id=zone.id,
                name=item.name,
                type=item.type,
                value=item.value,
                ttl=item.ttl,
                active=item.active,
                checked=True,
                updated_by=user.display_name[:200],
                updated_by_id=user.user_id,
            )
        )


def status_by_key(db: Session) -> dict[str, tuple[str, bool]]:
    """Stand je Name|Typ aus dem letzten erfolgreichen Abgleich: (Status, bewusst so gelassen)."""
    from werkbank.modules.monitoring.dns_check import accepted_rows, latest_ok_runs
    from werkbank.modules.monitoring.models import MonDnsRow

    runs = latest_ok_runs(db, 1)
    if not runs:
        return {}
    rows = list(db.scalars(select(MonDnsRow).where(MonDnsRow.run_id == runs[0].id)))
    kept = accepted_rows(db, rows)
    return {row.key: (row.status, row.key in kept) for row in rows}


def plain_text(value: Any, limit: int) -> str:
    """Eine Zeile ohne Steuerzeichen, Leerraum zusammengefasst."""
    text = "".join(char if char.isprintable() else " " for char in str(value or ""))
    return " ".join(text.split())[:limit]
