"""IT-Bestand, Netz: übergeordnete Netze anlegen, ansehen, ändern und löschen.

Die Liste kommt mit den Netzen (subnets.py). Rechte wie dort: lesen mit jedem Recht „Netz“,
pflegen nach dem Bereich des übergeordneten Netzes, bei jeder Anfrage neu geprüft. Für die Netze
darin gibt es keine Rechte, dort zählt ihr eigener Bereich.
"""

from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.people import user_oids
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventorySite
from werkbank.modules.network.areas import NetAccess, access_of
from werkbank.modules.network.ips import (
    ItemId,
    Network,
    _flush,
    _ip,
    _note,
    lock_nets,
    parse_block,
)
from werkbank.modules.network.models import NetArea, NetParent, NetSubnet
from werkbank.modules.network.parents import Node, address_text, sizes
from werkbank.modules.network.responsible import department_names, require_department
from werkbank.modules.network.service import plain_text
from werkbank.modules.network.sites import SiteRef, site_ref
from werkbank.modules.network.subnets import (
    NetState,
    ParentOut,
    Placement,
    Reader,
    SubnetOut,
    _audit,
    _audit_values,
    _check_area,
    _check_placement,
    _check_range,
    _labels,
    _maintainer,
    _states,
    _subnet_out,
    net_index,
    net_tree,
    outside_view,
    parent_out,
)

GONE = "Dieses übergeordnete Netz gibt es nicht."
router = APIRouter(prefix="/api/netz/uebergeordnet")
OBJECT = "netz_uebergeordnet"


# --- Lesen ------------------------------------------------------------------------------------


class PartOut(BaseModel):
    """Ein Stück des übergeordneten Netzes: was darin liegt oder ein freier Bereich"""

    kind: Literal["netz", "uebergeordnet", "frei"]
    first: str
    last: str
    size: int
    # Anteil am übergeordneten Netz in Prozent
    share: float
    subnet: SubnetOut | None = None
    parent: ParentOut | None = None
    # Nur bei „frei“: je Größe das erste Netz, das hineinpasst, das größte zuerst
    sizes: list[str] = []


class ParentDetailOut(BaseModel):
    parent: ParentOut
    # Standort mit Farbe
    site_ref: SiteRef | None
    # Lückenlos und der Reihe nach
    parts: list[PartOut]
    # Adressen, die in keinem Netz und keinem übergeordneten Netz darin liegen
    free: int
    # Darf die Person hier ein Netz anlegen?
    can_create: bool


@router.get("/{parent_id}")
def get_parent(parent_id: ItemId, user: Reader, db: DbDep) -> ParentDetailOut:
    row = _parent(db, parent_id)
    tree = net_tree(db)
    node = tree.parents.get(row.id)
    if node is None:  # inzwischen gelöscht
        raise HTTPException(status_code=404, detail=GONE)
    children = {child.first: child for child in node.children}
    subnets = [child.row for child in node.children if isinstance(child.row, NetSubnet)]
    outside = outside_view(db)
    states: dict[int, NetState] = _states(db, subnets, outside) if subnets else {}
    labels = _labels(db, user)
    oids = user_oids(db, [row.updated_by_id, *(child.row.updated_by_id for child in node.children)])

    def part(first: int, last: int, child: Node | None) -> PartOut:
        version, size = node.network.version, last - first + 1
        out = PartOut(
            kind="frei",
            first=address_text(version, first),
            last=address_text(version, last),
            size=size,
            share=size / node.network.num_addresses * 100,
        )
        if child is None:
            out.sizes = sizes(version, first, last)
        elif isinstance(child.row, NetParent):
            out.kind, out.parent = "uebergeordnet", parent_out(child.row, child, labels, oids)
        else:
            out.kind = "netz"
            state = states[child.row.id]
            out.subnet = _subnet_out(child.row, state, outside, labels, oids, tree)
        return out

    gaps = node.gaps()
    spans = sorted([*gaps, *((child.first, child.last) for child in node.children)])
    return ParentDetailOut(
        parent=parent_out(row, node, labels, oids),
        site_ref=site_ref(db, row.site_id),
        parts=[part(first, last, children.get(first)) for first, last in spans],
        free=sum(last - first + 1 for first, last in gaps),
        can_create=labels.access.any,
    )


# --- Anlegen, ändern, löschen -----------------------------------------------------------------


class ParentIn(Placement):
    cidr: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=120)
    note: str = Field(default="", max_length=2000)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, 120)
        if not text:
            raise ValueError("Bitte einen Namen eintragen.")
        return text

    @field_validator("note")
    @classmethod
    def clean_note(cls, value: str) -> str:
        return _note(value, 2000)


def _forbidden() -> HTTPException:
    return HTTPException(
        status_code=403, detail="Dieses übergeordnete Netz gehört nicht zu deinen Bereichen."
    )


def _parent(db: Session, parent_id: int, *, lock: bool = False) -> NetParent:
    row = db.get(NetParent, parent_id, with_for_update=lock or None, populate_existing=lock)
    if row is None:
        raise HTTPException(status_code=404, detail=GONE)
    return row


def _own(db: Session, user: CurrentUser, parent_id: int) -> tuple[NetParent, NetAccess]:
    """Zum Ändern: gesperrt und nur, wenn die Person den Bereich pflegt"""
    if not access_of(db, user).may_edit(_parent(db, parent_id).area_id):
        raise _forbidden()
    lock_nets(db)
    # Nach dem Warten erneut: Bereich und Freigabe können sich geändert haben
    row = _parent(db, parent_id, lock=True)
    access = access_of(db, user)
    if not access.may_edit(row.area_id):
        raise _forbidden()
    return row, access


def parent_network(value: str) -> Network:
    network = parse_block(value, "Das übergeordnete Netz", largest_v6=7)
    if network.num_addresses < 4:
        raise HTTPException(
            status_code=422, detail="In diesem übergeordneten Netz hätte kein Netz Platz."
        )
    return network


def _check_free(db: Session, network: Network, skip: int | None = None) -> None:
    if problem := net_index(db, skip_parent=skip).parent_problem(network):
        raise HTTPException(status_code=409, detail=problem)


def _facts(db: Session, row: NetParent) -> dict[str, str]:
    """Werte fürs Audit-Log"""
    area = db.get(NetArea, row.area_id) if row.area_id else None
    site = db.get(InventorySite, row.site_id) if row.site_id else None
    return {
        "Netz": row.cidr,
        "Name": row.name,
        "Bereich": area.name if area else "",
        "Standort": site.name if site else "",
        "Zuständig": department_names(db).get(row.department_id or 0, ""),
        "Notiz": row.note,
    }


def _fill(row: NetParent, body: ParentIn, network: Network, user: CurrentUser) -> None:
    row.cidr = str(network)
    row.version = network.version
    row.name = body.name
    row.note = body.note
    row.area_id = body.area_id
    row.site_id = body.site_id
    row.department_id = body.department_id
    row.updated_by = user.display_name[:200]
    row.updated_by_id = user.user_id


@router.post("")
def create_parent(request: Request, body: ParentIn, user: Reader, db: DbDep) -> dict[str, int]:
    _maintainer(db, user)
    lock_nets(db)
    access = access_of(db, user)
    _check_area(access, body.area_id)
    network = parent_network(body.cidr)
    _check_range(access, network)
    _check_free(db, network)
    require_department(db, body.department_id)
    _check_placement(db, body)
    row = NetParent()
    _fill(row, body, network, user)
    db.add(row)
    _flush(db, "Dieses übergeordnete Netz gibt es schon.")
    details = _audit_values(_facts(db, row))
    _audit(db, user, _ip(request), f"{OBJECT}.angelegt", OBJECT, str(row.id), details)
    db.commit()
    return {"id": row.id}


@router.put("/{parent_id}")
def update_parent(
    request: Request, parent_id: ItemId, body: ParentIn, user: Reader, db: DbDep
) -> dict[str, int]:
    _own(db, user, parent_id)
    require_department(db, body.department_id)
    return change_parent(request, parent_id, body, user, db)


def change_parent(
    request: Request, parent_id: int, body: ParentIn, user: CurrentUser, db: Session
) -> dict[str, int]:
    """Auch für den Import: Dort behalten vorhandene ihre Abteilung, auch keine."""
    row, access = _own(db, user, parent_id)
    if body.area_id is None or body.area_id != row.area_id:
        _check_area(access, body.area_id)
    network = parent_network(body.cidr)
    if str(network) != row.cidr:
        _check_range(access, network)
        _check_free(db, network, skip=row.id)
    _check_placement(db, body)
    before = _facts(db, row)
    _fill(row, body, network, user)
    _flush(db, "Dieses übergeordnete Netz gibt es schon.")
    details: dict[str, Any] = {
        "vorher": _audit_values(before),
        "nachher": _audit_values(_facts(db, row)),
    }
    _audit(db, user, _ip(request), f"{OBJECT}.geaendert", OBJECT, str(row.id), details)
    db.commit()
    return {"id": row.id}


@router.delete("/{parent_id}")
def delete_parent(request: Request, parent_id: ItemId, user: Reader, db: DbDep) -> dict[str, int]:
    """Nur die Gliederung verschwindet: Was darin liegt, bleibt mit allen Adressen."""
    row, _ = _own(db, user, parent_id)
    nets = net_tree(db).parents[row.id].nets
    details = {**_audit_values(_facts(db, row)), "netze_darin": nets}
    _audit(db, user, _ip(request), f"{OBJECT}.geloescht", OBJECT, str(row.id), details)
    db.delete(row)
    db.commit()
    return {"netze": nets}
