"""Verwaltung: Einstellungen des DNS-Abgleichs der Zonen im IT-Bestand (nur Admins)."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from werkbank.core.admin_settings import AdminUser, client_ip
from werkbank.core.app_settings import NETZ_DNS_KEY, set_setting
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep
from werkbank.modules.monitoring.dns_check import (
    DEFAULT_RESOLVER,
    internal_servers,
    resolve_internal,
    stored_config,
)
from werkbank.modules.network.internal_dns import (
    MAX_SERVERS,
    Transport,
    normalize,
    server_problem,
    udp_tcp_transport,
)
from werkbank.modules.tools.net import RESOLVERS

router = APIRouter(prefix="/api/admin/settings/netz-dns")
MODULE = "verwaltung"


class ResolverOut(BaseModel):
    id: str
    name: str


class NetzDnsOut(BaseModel):
    enabled: bool
    resolver: str
    compare_ttl: bool
    resolvers: list[ResolverOut]
    # Interne DNS-Server (z. B. zwei Domänencontroller) für Zonen mit Prüfung „intern“
    internal_servers: list[str]


class NetzDnsIn(BaseModel):
    enabled: bool
    resolver: str = Field(default=DEFAULT_RESOLVER, max_length=20)
    compare_ttl: bool = True
    internal_servers: list[Annotated[str, Field(max_length=64)]] = Field(
        default_factory=list, max_length=MAX_SERVERS
    )


def _out(stored: dict[str, object]) -> NetzDnsOut:
    resolver = stored.get("resolver")
    return NetzDnsOut(
        enabled=stored.get("enabled") is True,
        resolver=resolver
        if isinstance(resolver, str) and resolver in RESOLVERS
        else DEFAULT_RESOLVER,
        compare_ttl=stored.get("compare_ttl") is not False,
        resolvers=[ResolverOut(id=key, name=value[0]) for key, value in RESOLVERS.items()],
        internal_servers=list(internal_servers(dict(stored))),
    )


@router.get("")
def get_netz_dns(user: AdminUser, db: DbDep) -> NetzDnsOut:
    return _out(stored_config(db))


@router.put("")
def put_netz_dns(request: Request, body: NetzDnsIn, user: AdminUser, db: DbDep) -> NetzDnsOut:
    if body.resolver not in RESOLVERS:
        raise HTTPException(status_code=422, detail="Unbekannter Resolver.")
    servers = [item.strip() for item in body.internal_servers if item.strip()]
    for server in servers:
        problem = server_problem(server)
        if problem:
            raise HTTPException(status_code=422, detail=f"{server[:60]}: {problem}")
    servers = [normalize(server) or server for server in servers]
    if len(set(servers)) != len(servers):
        raise HTTPException(status_code=422, detail="Jeder Server nur einmal.")
    value: dict[str, object] = {
        "enabled": body.enabled,
        "resolver": body.resolver,
        "compare_ttl": body.compare_ttl,
        "internal_servers": servers,
    }
    set_setting(db, NETZ_DNS_KEY, value, user.user_id)
    write_audit(
        db,
        module=MODULE,
        action="einstellungen.netz_dns_geaendert",
        user_id=user.user_id,
        object_type="einstellung",
        object_id=NETZ_DNS_KEY,
        ip=client_ip(request),
        details={
            "eingeschaltet": body.enabled,
            "resolver": body.resolver,
            "interne_server": servers,
        },
    )
    db.commit()
    return _out(value)


def get_transport() -> Transport:
    return udp_tcp_transport


class ServerTestOut(BaseModel):
    server: str
    ok: bool
    message: str


class InternalTestOut(BaseModel):
    zone: str
    servers: list[ServerTestOut]


@router.post("/test-intern")
def test_internal(
    request: Request,
    user: AdminUser,
    db: DbDep,
    transport: Annotated[Transport, Depends(get_transport)],
) -> InternalTestOut:
    """Fragt jeden eingetragenen internen Server nach dem SOA der ersten internen Zone mit
    Prüfung „intern“. Ändert nichts."""
    from sqlalchemy import select

    from werkbank.modules.network.models import CHECK_INTERNAL, NetZone

    servers = internal_servers(stored_config(db))
    if not servers:
        raise HTTPException(status_code=409, detail="Trag zuerst die internen DNS-Server ein.")
    zone = db.scalars(
        select(NetZone).where(NetZone.check == CHECK_INTERNAL).order_by(NetZone.name)
    ).first()
    if zone is None:
        raise HTTPException(
            status_code=409, detail="Leg zuerst eine interne Zone mit Prüfung „intern“ an."
        )
    out = []
    for server in servers:
        answer = resolve_internal(transport, server, zone.name, "SOA")
        if answer.error:
            out.append(ServerTestOut(server=server, ok=False, message=answer.error[:200]))
        elif not answer.values:
            out.append(
                ServerTestOut(server=server, ok=False, message="Kennt die Zone nicht (kein SOA).")
            )
        else:
            out.append(ServerTestOut(server=server, ok=True, message="Antwortet für die Zone."))
    write_audit(
        db,
        module=MODULE,
        action="einstellungen.netz_dns_getestet",
        user_id=user.user_id,
        object_type="einstellung",
        object_id=NETZ_DNS_KEY,
        ip=client_ip(request),
        details={"zone": zone.name, "ok": [item.server for item in out if item.ok]},
    )
    db.commit()
    return InternalTestOut(zone=zone.name, servers=out)
