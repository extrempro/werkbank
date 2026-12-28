"""VLANs: welche Nummer wo gilt, und wie ein Netz zu seinem VLAN kommt (spec.md 8d).

Eine Nummer gibt es je Standort höchstens einmal. Ein VLAN ohne Standort gilt überall; seine
Nummer gibt es dann an keinem Standort noch einmal. Hat ein Netz einen Standort und sein VLAN auch,
ist es derselbe.

Wer hier schreibt, hält `lock_nets`.
"""

import re
from collections import Counter
from collections.abc import Iterable, Mapping
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.palette import PALETTE, PaletteColor
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventorySite
from werkbank.modules.network.ips import _flush
from werkbank.modules.network.models import VLAN_MAX, NetSubnet, NetVlan
from werkbank.modules.network.service import plain_text

EVERYWHERE = "überall"
NAME_MAX = 120


def vlan_text(row: NetVlan) -> str:
    # Ohne eigenen Namen heißt es „VLAN 20“, nicht „20 VLAN 20“
    own = row.name != f"VLAN {row.number}"
    return f"{row.number} {row.name}" if own else row.name


def place_text(db: Session, site_id: int | None) -> str:
    site = db.get(InventorySite, site_id) if site_id is not None else None
    return site.name if site else EVERYWHERE


def same_place(one: int | None, other: int | None) -> bool:
    """Treffen sich zwei Orte? „Überall“ trifft jeden."""
    return one is None or other is None or one == other


def check_number(db: Session, number: int, site_id: int | None, skip: int | None = None) -> None:
    for row in db.scalars(select(NetVlan).where(NetVlan.number == number).order_by(NetVlan.id)):
        if row.id != skip and same_place(row.site_id, site_id):
            raise HTTPException(
                status_code=409,
                detail=f"Die Nummer {number} gibt es schon: {row.name}, "
                f"{place_text(db, row.site_id)}.",
            )


def check_choice(db: Session, vlan_id: int | None, site_id: int | None) -> None:
    """Passt das gewählte VLAN zum Standort des Netzes?"""
    if vlan_id is None:
        return
    row = db.get(NetVlan, vlan_id)
    if row is None:
        raise HTTPException(status_code=422, detail="Dieses VLAN gibt es nicht mehr.")
    if not same_place(row.site_id, site_id):
        raise HTTPException(
            status_code=422,
            detail=f"Das VLAN {vlan_text(row)} gehört zum Standort "
            f"{place_text(db, row.site_id)}, das Netz nicht.",
        )


def far_net(db: Session, vlan_id: int, site_id: int | None) -> NetSubnet | None:
    """Ein Netz dieses VLANs, das nicht zum neuen Standort passte"""
    if site_id is None:
        return None
    return db.scalars(
        select(NetSubnet)
        .where(
            NetSubnet.vlan_id == vlan_id,
            NetSubnet.site_id.is_not(None),
            NetSubnet.site_id != site_id,
        )
        .order_by(NetSubnet.id)
        .limit(1)
    ).first()


def _color_counts(db: Session) -> Counter[str]:
    query = select(NetVlan.color, func.count()).group_by(NetVlan.color)
    return Counter({color: count for color, count in db.execute(query)})


def _rarest(counts: Counter[str]) -> PaletteColor:
    """Bei Gleichstand die erste der Auswahl"""
    return min(PALETTE, key=lambda color: counts[color])


def free_color(db: Session) -> PaletteColor:
    """Farbe für ein neues VLAN: die, die am seltensten vorkommt"""
    return _rarest(_color_counts(db))


def touch(row: NetVlan, user: CurrentUser) -> None:
    row.updated_by = user.display_name[:200]
    row.updated_by_id = user.user_id


def of_number(rows: Iterable[NetVlan], site_id: int | None) -> NetVlan | None:
    """Das VLAN, das an einem Standort unter seiner Nummer gemeint ist. `rows`: alle mit dieser
    Nummer. None: Es gibt dort noch keins."""
    found = [row for row in rows if same_place(row.site_id, site_id)]
    if len(found) > 1:
        raise HTTPException(
            status_code=422,
            detail=f"VLAN {found[0].number} gibt es an mehreren Standorten. Gib dem Netz einen "
            "Standort.",
        )
    return found[0] if found else None


class Numbers:
    """VLANs nach Nummer, für Listen, Firewall und Import: Fehlt eins, wird es angelegt, im
    Bereich und am Standort des Netzes. Ob die Person dort pflegt, prüft der Aufrufer."""

    def __init__(self, db: Session, user: CurrentUser) -> None:
        self.db = db
        self.user = user
        self.rows: dict[int, list[NetVlan]] = {}
        self.added: list[NetVlan] = []
        # Wie oft jede Farbe vorkommt, erst beim ersten neuen gelesen
        self.colors: Counter[str] | None = None

    def load(self) -> None:
        """Alle auf einmal, statt für jede Zeile einer Liste einzeln zu fragen"""
        self.rows = {number: [] for number in range(1, VLAN_MAX + 1)}
        for row in self.db.scalars(select(NetVlan).order_by(NetVlan.id)):
            self.rows[row.number].append(row)

    def _of(self, number: int) -> list[NetVlan]:
        if number not in self.rows:
            query = select(NetVlan).where(NetVlan.number == number).order_by(NetVlan.id)
            self.rows[number] = list(self.db.scalars(query))
        return self.rows[number]

    def find(self, number: int, site_id: int | None) -> NetVlan | None:
        return of_number(self._of(number), site_id)

    def _color(self) -> PaletteColor:
        """Nächste Farbe, ohne für jede Zeile einer Liste erneut zu fragen"""
        if self.colors is None:
            self.colors = _color_counts(self.db)
        color = _rarest(self.colors)
        self.colors[color] += 1
        return color

    def get(
        self,
        number: int | None,
        site_id: int | None,
        area_id: int | None,
        department_id: int | None = None,
        name: str = "",
    ) -> int | None:
        if number is None:
            return None
        if row := self.find(number, site_id):
            return row.id
        row = NetVlan(
            number=number,
            name=plain_text(name, NAME_MAX) or f"VLAN {number}",
            color=self._color(),
            note="",
            site_id=site_id,
            area_id=area_id,
            department_id=department_id,
        )
        touch(row, self.user)
        self.db.add(row)
        _flush(self.db, f"Die Nummer {number} gibt es inzwischen schon.")
        self._of(number).append(row)
        self.added.append(row)
        return row.id


def interface_vlan(item: Mapping[str, Any]) -> int | None:
    """VLAN-Nummer eines Interfaces der Firewall. Ältere Stände kennen sie nur aus dem Namen."""
    number = item.get("vlan")
    if "vlan" not in item:
        match = re.fullmatch(r"vlan[-_. ]?([0-9]{1,4})", str(item.get("name") or ""), re.IGNORECASE)
        number = int(match.group(1)) if match else None
    return number if isinstance(number, int) and 1 <= number <= VLAN_MAX else None
