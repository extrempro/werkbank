"""„Aus NetBox holen“: suchen und Listen über die Verbindung aus der Verwaltung lesen.

Geändert wird hier nichts, weder in NetBox noch in der Werkbank: Die Antwort sind CSV-Dateien, die
der Browser in dieselbe Vorschau gibt wie hochgeladene.
"""

import base64
from dataclasses import replace
from threading import BoundedSemaphore, Lock
from time import monotonic
from typing import Annotated, Self

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.admin_settings import client_ip
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.sessions import CurrentUser
from werkbank.modules.exchange.netbox_fetch import Choice, Fetched, fetch, search
from werkbank.modules.exchange.numbers import load_known
from werkbank.modules.monitoring.admin import GetterDep, netbox_config
from werkbank.modules.monitoring.netbox import NetboxConfig, NetboxError
from werkbank.modules.racks.common import NETZ_ROLES, RACK_ROLES, DbId, rack_access

router = APIRouter(prefix="/api/austausch/netbox")
IDS_MAX = 50
# Je Prozess nur einmal zugleich: Jedes Holen belegt bis zu einer Minute lang einen Platz
RUNNING = Lock()
# Suchen, die gleichzeitig auf NetBox warten; sonst belegt eine langsame NetBox alle Plätze
SEARCHES = BoundedSemaphore(4)
SEARCH_SECONDS = 8.0


def _keeper(
    user: Annotated[CurrentUser, Depends(require_roles(*RACK_ROLES))], db: DbDep
) -> CurrentUser:
    """Nur wer Racks oder Geräte pflegt: NetBox zeigt dem Token mehr, als hier jede Person sieht"""
    if not rack_access(db, user).any:
        raise HTTPException(
            status_code=403, detail="Aus NetBox holen kann nur, wer „Racks & Kabel“ pflegt."
        )
    return user


Keeper = Annotated[CurrentUser, Depends(_keeper)]


def _config(db: Session, settings: Settings) -> NetboxConfig:
    loaded = netbox_config(db, settings)
    if loaded is None:
        raise HTTPException(
            status_code=409,
            detail="Zu NetBox ist keine Verbindung eingerichtet, das macht ein Admin.",
        )
    return loaded[0]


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
    stack: StackHit | None = None


class HitsOut(BaseModel):
    items: list[HitOut]
    total: int


@router.get("/suche")
def find(
    user: Keeper,
    db: DbDep,
    settings: SettingsDep,
    get: GetterDep,
    art: Annotated[Choice, Query()],
    q: Annotated[str, Query(max_length=100)] = "",
) -> HitsOut:
    """Geräte, Racks oder Standorte aus NetBox zum Auswählen"""
    if art == "alles":
        raise HTTPException(status_code=422, detail="Bei „Alles“ gibt es nichts zu suchen.")
    config = _config(db, settings)
    known = load_known(db)
    # Solange NetBox antwortet, braucht die Anfrage keine Verbindung zur Datenbank
    db.rollback()
    if not SEARCHES.acquire(blocking=False):
        raise HTTPException(
            status_code=503, detail="NetBox antwortet gerade langsam. Bitte gleich noch einmal."
        )
    try:
        hits, total = search(get, replace(config, timeout=SEARCH_SECONDS), art, q.strip())
    except NetboxError as error:
        raise HTTPException(status_code=502, detail=str(error)) from None
    finally:
        SEARCHES.release()
    return HitsOut(
        items=[
            HitOut(
                id=hit.id,
                label=hit.label,
                detail=hit.detail,
                taken=(art == "geraete" and known.has_device(hit.id, hit.label))
                or (art == "racks" and hit.id in known.racks),
                stack=StackHit(id=hit.stack[0], name=hit.stack[1], count=hit.stack[2])
                if hit.stack
                else None,
            )
            for hit in hits
        ],
        total=total,
    )


class FetchIn(BaseModel):
    art: Choice
    ids: list[DbId] = Field(default_factory=list, max_length=IDS_MAX)
    # Ohne Geräte und Racks, die ihre Nummer aus NetBox schon haben
    only_new: bool = False
    # Bei Geräten: die übrigen Geräte ihrer Stacks auch
    whole_stacks: bool = False

    @model_validator(mode="after")
    def _chosen(self) -> Self:
        if (self.art == "alles") == bool(self.ids):
            raise ValueError("Wähl aus, was aus NetBox kommen soll.")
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


@router.post("/holen")
def load(
    request: Request,
    body: FetchIn,
    user: Keeper,
    db: DbDep,
    settings: SettingsDep,
    get: GetterDep,
) -> FetchOut:
    """Liest die Auswahl mit Modellen, Anschlüssen und Kabeln; ändert nichts."""
    config = _config(db, settings)
    known = load_known(db)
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
    try:
        # Wer in der Werkbank keine Adressen lesen darf, bekommt auch hier keine
        netz = user.has_any_role(*NETZ_ROLES)
        ids = sorted(set(body.ids))
        result = fetch(
            get,
            config,
            body.art,
            ids,
            known,
            addresses=netz,
            only_new=body.only_new,
            whole_stacks=body.whole_stacks,
        )
        details["listen"] = result.counts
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
