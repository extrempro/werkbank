"""Verwaltung: Einstellungen des DNS-Abgleichs der Zonen im IT-Bestand (nur Admins)."""

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from werkbank.core.admin_settings import AdminUser, client_ip
from werkbank.core.app_settings import NETZ_DNS_KEY, set_setting
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep
from werkbank.modules.monitoring.dns_check import DEFAULT_RESOLVER, stored_config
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


class NetzDnsIn(BaseModel):
    enabled: bool
    resolver: str = Field(default=DEFAULT_RESOLVER, max_length=20)
    compare_ttl: bool = True


def _out(stored: dict[str, object]) -> NetzDnsOut:
    resolver = stored.get("resolver")
    return NetzDnsOut(
        enabled=stored.get("enabled") is True,
        resolver=resolver
        if isinstance(resolver, str) and resolver in RESOLVERS
        else DEFAULT_RESOLVER,
        compare_ttl=stored.get("compare_ttl") is not False,
        resolvers=[ResolverOut(id=key, name=value[0]) for key, value in RESOLVERS.items()],
    )


@router.get("")
def get_netz_dns(user: AdminUser, db: DbDep) -> NetzDnsOut:
    return _out(stored_config(db))


@router.put("")
def put_netz_dns(request: Request, body: NetzDnsIn, user: AdminUser, db: DbDep) -> NetzDnsOut:
    if body.resolver not in RESOLVERS:
        raise HTTPException(status_code=422, detail="Unbekannter Resolver.")
    value = {"enabled": body.enabled, "resolver": body.resolver, "compare_ttl": body.compare_ttl}
    set_setting(db, NETZ_DNS_KEY, value, user.user_id)
    write_audit(
        db,
        module=MODULE,
        action="einstellungen.netz_dns_geaendert",
        user_id=user.user_id,
        object_type="einstellung",
        object_id=NETZ_DNS_KEY,
        ip=client_ip(request),
        details={"eingeschaltet": body.enabled, "resolver": body.resolver},
    )
    db.commit()
    return _out(value)
