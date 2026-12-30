"""„Aus NetBox holen“: suchen und Listen über die Verbindung aus der Verwaltung lesen.

Geändert wird hier nichts, weder in NetBox noch in der Werkbank: Die Antwort sind CSV-Dateien, die
der Browser in dieselbe Vorschau gibt wie hochgeladene.
"""

import base64
from dataclasses import replace
from threading import BoundedSemaphore, Lock
from time import monotonic
from typing import Annotated, Literal, Self
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.admin_settings import client_ip
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.sessions import CurrentUser
from werkbank.modules.exchange.netbox_client import Client, Fetched, Tenants, combine
from werkbank.modules.exchange.netbox_dns import SMALLER as FEWER_ZONES
from werkbank.modules.exchange.netbox_dns import ZonesHere, fetch_zones, load_zones_here
from werkbank.modules.exchange.netbox_fetch import (
    Choice,
    Wanted,
    fetch,
    lacks_place,
    search,
    search_missing,
)
from werkbank.modules.exchange.netbox_nets import (
    ALL_PARTS,
    NEW_MAX,
    Here,
    Part,
    fetch_nets,
    load_here,
)
from werkbank.modules.exchange.netz import ZONES as DNS_ZONES
from werkbank.modules.exchange.numbers import Known, load_known
from werkbank.modules.monitoring.admin import GetterDep, netbox_config
from werkbank.modules.monitoring.netbox import NetboxConfig, NetboxError
from werkbank.modules.network.areas import access_of
from werkbank.modules.network.models import NetZone
from werkbank.modules.network.service import zone_name
from werkbank.modules.racks.common import NETZ_ROLES, RACK_ROLES, DbId, rack_access

router = APIRouter(prefix="/api/austausch/netbox")
IDS_MAX = 50
# Was sich holen lässt; „alle_netze“ braucht wie „alles“ keine Auswahl
Fetchable = Choice | Literal["netze", "alle_netze", "dns_zonen"]
ZONES: Part = "dns_zonen"
EVERYTHING = ("alles", "alle_netze")
# Je Prozess nur einmal zugleich: Jedes Holen belegt bis zu einer Minute lang einen Platz
RUNNING = Lock()
# Suchen, die gleichzeitig auf NetBox warten; sonst belegt eine langsame NetBox alle Plätze
SEARCHES = BoundedSemaphore(4)
SEARCH_SECONDS = 8.0
# Suchen nach Geräten, die hier fehlen, lesen mehrere Seiten. Eigene Plätze, damit sie die kurzen
# Suchen nicht aufhalten; je Person zählt nur die neueste, die ältere hört auf
SCANS = BoundedSemaphore(4)
NEWEST: dict[UUID, object] = {}


Keeper = Annotated[CurrentUser, Depends(require_roles(*RACK_ROLES, *NETZ_ROLES))]


def may_fetch_racks(db: Session, user: CurrentUser) -> bool:
    return user.has_any_role(*RACK_ROLES) and rack_access(db, user).any


def may_fetch_nets(db: Session, user: CurrentUser) -> bool:
    return user.has_any_role(*NETZ_ROLES) and access_of(db, user).any


def may_fetch_zones(user: CurrentUser) -> bool:
    """DNS-Zonen gehören zu keinem Bereich"""
    return user.has_any_role(*DNS_ZONES.writers)


def _check(
    db: Session, user: CurrentUser, art: Wanted | Fetchable, parts: frozenset[Part] = ALL_PARTS
) -> None:
    """Nur wer dort auch pflegt: NetBox zeigt dem Token mehr, als hier jede Person sieht"""
    racks, nets, zones = may_fetch_racks(db, user), may_fetch_nets(db, user), may_fetch_zones(user)
    if art == "alle_netze":
        allowed = (zones or ZONES not in parts) and (nets or parts == {ZONES})
        needed = "„Netz“"
    elif art == "dns_zonen":
        allowed, needed = zones, "„Netz“"
    elif art == "netze":
        allowed, needed = nets, "„Netz“"
    elif art == "tenants":
        allowed, needed = racks or nets or zones, "„Racks & Kabel“ oder „Netz“"
    else:
        allowed, needed = racks, "„Racks & Kabel“"
    if not allowed:
        raise HTTPException(
            status_code=403, detail=f"Das aus NetBox holen kann nur, wer {needed} pflegt."
        )


def _config(db: Session, settings: Settings) -> tuple[NetboxConfig, int | None]:
    """Verbindung und die View der DNS-Zonen; None: alle Views"""
    loaded = netbox_config(db, settings)
    if loaded is None:
        raise HTTPException(
            status_code=409,
            detail="Zu NetBox ist keine Verbindung eingerichtet, das macht ein Admin.",
        )
    return loaded


class StackHit(BaseModel):
    """Stack (Virtual Chassis), zu dem ein Treffer gehört"""

    id: int
    name: str
    # Zahl seiner Geräte; 0: unbekannt
    count: int


class HitOut(BaseModel):
    id: int
    label: str
    detail: str
    # Gibt es in der Werkbank schon; bei Geräten ohne Nummer aus NetBox zählt der Name
    taken: bool
    # Nur am Namen erkannt: Die Nummer aus NetBox fehlt hier noch
    by_name: bool = False
    # Übernommenes Gerät, dessen Platz im Rack hier noch fehlt
    unplaced: bool = False
    stack: StackHit | None = None


class HitsOut(BaseModel):
    items: list[HitOut]
    # Zahl aller Treffer; mit `hidden` und ohne `complete` nur die der bisher gelesenen
    total: int
    # Schon übernommene Geräte, die wegen `nur_neue` fehlen
    hidden: int = 0
    complete: bool = True


@router.get("/suche")
def find(
    user: Keeper,
    db: DbDep,
    settings: SettingsDep,
    get: GetterDep,
    art: Annotated[Wanted, Query()],
    q: Annotated[str, Query(max_length=100)] = "",
    tenant: Annotated[list[DbId] | None, Query(max_length=IDS_MAX)] = None,
    ohne_tenant: Annotated[bool, Query()] = False,
    nur_neue: Annotated[bool, Query()] = False,
) -> HitsOut:
    """Geräte, Racks, Standorte, Netze, DNS-Zonen oder Tenants aus NetBox zum Auswählen.
    `nur_neue` gilt nur für Geräte: In einem übernommenen Rack können neue stecken."""
    _check(db, user, art)
    config, view_id = _config(db, settings)
    known = load_known(db)
    zones = set(db.scalars(select(NetZone.name))) if art == "dns_zonen" else set[str]()
    nets = {str(net) for net in load_here(db, user).nets.found} if art == "netze" else set[str]()
    # Solange NetBox antwortet, braucht die Anfrage keine Verbindung zur Datenbank
    db.rollback()
    scan = nur_neue and art == "geraete"
    slots = SCANS if scan else SEARCHES
    ticket = object()
    if scan:
        NEWEST[user.user_id] = ticket
    if not slots.acquire(blocking=False):
        raise HTTPException(
            status_code=503, detail="NetBox antwortet gerade langsam. Bitte gleich noch einmal."
        )
    tenants = Tenants(frozenset(tenant or []), ohne_tenant)
    try:
        config = replace(config, timeout=SEARCH_SECONDS)
        found = (
            search_missing(
                get,
                config,
                q.strip(),
                tenants,
                known,
                outdated=lambda: NEWEST.get(user.user_id) is not ticket,
            )
            if scan
            else search(get, config, art, q.strip(), tenants, view_id)
        )
    except NetboxError as error:
        raise HTTPException(status_code=502, detail=str(error)) from None
    finally:
        slots.release()
        if NEWEST.get(user.user_id) is ticket:
            NEWEST.pop(user.user_id, None)
    return HitsOut(
        items=[
            HitOut(
                id=hit.id,
                label=hit.label,
                detail=hit.detail,
                taken=(art == "geraete" and known.has_device(hit.id, hit.label))
                or (art == "racks" and hit.id in known.racks)
                or (art == "netze" and hit.label in nets)
                or (art == "dns_zonen" and zone_name(hit.label) in zones),
                by_name=art == "geraete"
                and hit.id not in known.devices
                and known.has_device(hit.id, hit.label),
                unplaced=art == "geraete" and lacks_place(hit, known),
                stack=StackHit(id=hit.stack[0], name=hit.stack[1], count=hit.stack[2])
                if hit.stack
                else None,
            )
            for hit in found.hits
        ],
        total=found.total,
        hidden=found.hidden,
        complete=found.complete,
    )


class FetchIn(BaseModel):
    art: Fetchable
    ids: list[DbId] = Field(default_factory=list, max_length=IDS_MAX)
    # Ohne Geräte und Racks, die ihre Nummer aus NetBox schon haben
    only_new: bool = False
    # Bei Geräten: die übrigen Geräte ihrer Stacks auch
    whole_stacks: bool = False
    # Nur, was zu diesen Tenants gehört; `no_tenant`: auch, was keinen hat
    tenants: list[DbId] = Field(default_factory=list, max_length=IDS_MAX)
    no_tenant: bool = False
    # Bei Netzen: nur diese Listen; ohne Angabe alle
    parts: list[Part] = Field(default_factory=lambda: sorted(ALL_PARTS), min_length=1, max_length=4)

    @model_validator(mode="after")
    def _chosen(self) -> Self:
        if (self.art in EVERYTHING) == bool(self.ids):
            raise ValueError("Wähl aus, was aus NetBox kommen soll.")
        if self.art == "netze" and "netze" not in self.parts:
            raise ValueError("Einzelne Netze kommen immer mit dem Netz selbst.")
        if self.art == "netze" and ZONES in self.parts:
            raise ValueError("DNS-Zonen gehören zu keinem Netz. Hol sie für sich.")
        return self


class FileOut(BaseModel):
    name: str
    # Inhalt als Base64, wie ihn die Vorschau erwartet
    data: str
    size: int
    rows: int


class FetchOut(BaseModel):
    files: list[FileOut]
    notes: list[str]


def _add_zones(
    client: Client,
    nets: Fetched | None,
    ids: list[int],
    here: ZonesHere,
    view_id: int | None,
    *,
    only_new: bool,
    tenants: Tenants,
) -> Fetched:
    """DNS-Zonen für sich oder zu den Netzen dazu. Fehlt das Plugin oder das Recht, bleiben die
    Netze brauchbar."""
    try:
        found = fetch_zones(
            client,
            ids,
            here,
            view_id,
            only_new=only_new,
            tenants=tenants,
            limit=NEW_MAX - (nets.fresh if nets else 0),
        )
        return combine(nets, found, FEWER_ZONES) if nets else found
    except NetboxError as error:
        if nets is None:
            raise
        nets.notes.append(f"DNS-Zonen kommen nicht mit. {error}")
        return nets


@router.post("/holen")
def load(
    request: Request,
    body: FetchIn,
    user: Keeper,
    db: DbDep,
    settings: SettingsDep,
    get: GetterDep,
) -> FetchOut:
    """Liest die Auswahl mit allem, was dazugehört; ändert nichts."""
    parts = frozenset(body.parts)
    _check(db, user, body.art, parts)
    config, view_id = _config(db, settings)
    # Namen von Geräten kennt nur, wer Racks lesen darf; Adressen nur, wer Netze lesen darf
    known = load_known(db) if user.has_any_role(*RACK_ROLES) else Known()
    here = load_here(db, user) if user.has_any_role(*NETZ_ROLES) else None
    zones = load_zones_here(db) if may_fetch_zones(user) else ZonesHere()
    db.rollback()
    if not RUNNING.acquire(blocking=False):
        raise HTTPException(
            status_code=409,
            detail="Gerade holt schon jemand etwas aus NetBox. Bitte gleich noch einmal.",
        )
    started = monotonic()
    result: Fetched | None = None
    details: dict[str, object] = {"art": body.art, "gewaehlt": len(body.ids)}
    if body.only_new:
        details["nur_neue"] = True
    if body.whole_stacks:
        details["ganze_stacks"] = True
    tenants = Tenants(frozenset(body.tenants), body.no_tenant)
    if tenants:
        details["tenants"] = len(body.tenants)
        details["ohne_tenant"] = body.no_tenant
    if body.art in ("netze", "alle_netze"):
        details["teile"] = sorted(parts)
    ids = sorted(set(body.ids))
    try:
        if body.art in ("netze", "alle_netze", "dns_zonen"):
            wanted = parts - {ZONES} if body.art != "dns_zonen" else frozenset[Part]()
            # Eine Frist für beides zusammen
            client = Client(get, config, FEWER_ZONES)
            if wanted:
                result = fetch_nets(
                    get,
                    config,
                    ids,
                    known,
                    here or Here(),
                    only_new=body.only_new,
                    tenants=tenants,
                    parts=wanted,
                )
            if body.art == "dns_zonen" or ZONES in parts:
                result = _add_zones(
                    client, result, ids, zones, view_id, only_new=body.only_new, tenants=tenants
                )
        else:
            result = fetch(
                get,
                config,
                body.art,
                ids,
                known,
                here=here,
                only_new=body.only_new,
                whole_stacks=body.whole_stacks,
                tenants=tenants,
            )
        details["listen"] = result.counts if result else {}
    except NetboxError as error:
        raise HTTPException(status_code=502, detail=str(error)) from None
    finally:
        # Auch ein Abbruch steht im Audit-Log, gleich aus welchem Grund
        RUNNING.release()
        write_audit(
            db,
            module="austausch",
            action="austausch.netbox_geholt",
            user_id=user.user_id,
            object_type="austausch",
            object_id="netbox",
            result="ok" if result is not None else "fehler",
            ip=client_ip(request),
            details={**details, "sekunden": round(monotonic() - started, 1)},
        )
        db.commit()
    if result is None:
        raise RuntimeError("Aus NetBox kam kein Ergebnis.")
    counts = list(result.counts.values())
    return FetchOut(
        files=[
            FileOut(
                name=name, data=base64.b64encode(data).decode(), size=len(data), rows=counts[index]
            )
            for index, (name, data) in enumerate(result.files.items())
        ],
        notes=result.notes,
    )
