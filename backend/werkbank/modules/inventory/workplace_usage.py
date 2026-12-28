"""Was an den Arbeitsplätzen steht und was laut Vorlage fehlt (Liste und Seite der Arbeitsplätze).

Alles wird in wenigen Abfragen für alle gefragten Arbeitsplätze gelesen, damit die Liste auch
bei Hunderten nicht je Zeile fragt.
"""

from dataclasses import dataclass, field

from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import (
    InventoryHardware,
    InventoryKind,
    InventoryKit,
    InventoryKitRow,
    InventoryKitRowKind,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)


class KindCount(BaseModel):
    """Geräte einer Art, z. B. zwei Monitore."""

    kind: str
    count: int


class MissingGroup(BaseModel):
    """Besetzte Arbeitsplätze, an denen dasselbe Teil der Vorlage fehlt."""

    # Bezeichnung in der Vorlage, zugleich der Filter der Liste
    reason: str
    count: int
    # davon fehlt das Teil mehrfach
    several: int
    # Arbeitsplatz, wenn es nur einer ist: Dann führt der Knopf gleich dorthin
    workplace_id: int | None = None


class MissingSummary(BaseModel):
    # Arbeitsplätze, an denen mindestens ein Teil fehlt
    total: int = 0
    groups: list[MissingGroup] = []


@dataclass
class Slot:
    """Eine Zeile der Vorlage mit den Geräten, die sie erfüllen."""

    label: str
    need: int
    kinds: list[str]
    devices: list[InventoryHardware]

    @property
    def missing(self) -> int:
        return max(0, self.need - len(self.devices))


@dataclass
class Stock:
    # Geräte, die direkt am Arbeitsplatz stehen
    direct: list[InventoryHardware] = field(default_factory=list)
    # Name der Vorlage, None ohne Vorlage
    kit: str | None = None
    slots: list[Slot] = field(default_factory=list)

    @property
    def missing(self) -> int:
        return sum(slot.missing for slot in self.slots)

    @property
    def lacking(self) -> dict[str, int]:
        """Fehlende Teile mit Anzahl, in der Reihenfolge der Vorlage."""
        found: dict[str, int] = {}
        for slot in self.slots:
            if slot.missing:
                found[slot.label] = found.get(slot.label, 0) + slot.missing
        return found

    @property
    def others(self) -> list[InventoryHardware]:
        """Geräte am Arbeitsplatz, die die Vorlage nicht verlangt."""
        used = {device.id for slot in self.slots for device in slot.devices}
        return [device for device in self.direct if device.id not in used]


@dataclass
class _KitRow:
    label: str
    count: int
    kinds: set[int]


def _kit_rows(db: Session, kit_ids: set[int]) -> dict[int, list[_KitRow]]:
    kinds: dict[int, set[int]] = {}
    for row_id, kind_id in db.execute(
        select(InventoryKitRowKind.row_id, InventoryKitRowKind.kind_id)
        .join(InventoryKitRow, InventoryKitRow.id == InventoryKitRowKind.row_id)
        .where(InventoryKitRow.kit_id.in_(kit_ids))
    ):
        kinds.setdefault(row_id, set()).add(kind_id)
    found: dict[int, list[_KitRow]] = {}
    for row in db.scalars(
        select(InventoryKitRow)
        .where(InventoryKitRow.kit_id.in_(kit_ids))
        .order_by(InventoryKitRow.position, InventoryKitRow.id)
    ):
        found.setdefault(row.kit_id, []).append(
            _KitRow(label=row.label, count=row.count, kinds=kinds.get(row.id, set()))
        )
    return found


def _match(rows: list[_KitRow], pool: list[InventoryHardware]) -> list[list[InventoryHardware]]:
    """Verteilt die Geräte so auf die Zeilen, dass möglichst wenig fehlt.

    Die Zeilen kommen der Reihe nach dran. Passt für eine nur ein Gerät, das schon in einer
    anderen steht, rückt dort ein anderes nach (Zeile „Rechner“ nimmt Notebook oder PC, Zeile
    „Notebook“ nur das Notebook).
    """
    row_of: dict[int, int] = {}

    def place(index: int, seen: set[int]) -> bool:
        fitting = [device for device in pool if device.kind_id in rows[index].kinds]
        # Freie zuerst, sonst eines umsetzen
        for device in sorted(fitting, key=lambda entry: entry.id in row_of):
            if device.id in seen:
                continue
            seen.add(device.id)
            if device.id not in row_of or place(row_of[device.id], seen):
                row_of[device.id] = index
                return True
        return False

    for index, row in enumerate(rows):
        for _ in range(row.count):
            if not place(index, set()):
                break
    return [
        [device for device in pool if row_of.get(device.id) == index] for index in range(len(rows))
    ]


def stock_of(db: Session, workplaces: list[InventoryWorkplace]) -> dict[int, Stock]:
    """Geräte und Vorlage je Arbeitsplatz.

    Für die Vorlage zählen Geräte am Arbeitsplatz und an den Stellen, die ihn nutzen. Jedes
    Gerät zählt an einem Arbeitsplatz nur einmal und dort, wo es am meisten hilft (`_match`).
    """
    if not workplaces:
        return {}
    ids = [row.id for row in workplaces]
    kit_ids = {row.kit_id for row in workplaces if row.kit_id is not None}
    kits = dict(
        db.execute(
            select(InventoryKit.id, InventoryKit.name).where(InventoryKit.id.in_(kit_ids))
        ).all()
    )
    kit_rows = _kit_rows(db, kit_ids)
    kind_names = dict(db.execute(select(InventoryKind.id, InventoryKind.name)).all())
    positions: dict[int, list[int]] = {}
    for workplace_id, position_id in db.execute(
        select(
            InventoryWorkplacePosition.workplace_id, InventoryWorkplacePosition.position_id
        ).where(InventoryWorkplacePosition.workplace_id.in_(ids))
    ):
        positions.setdefault(workplace_id, []).append(position_id)
    at_workplace: dict[int, list[InventoryHardware]] = {}
    at_position: dict[int, list[InventoryHardware]] = {}
    for device in db.scalars(
        select(InventoryHardware)
        .where(
            InventoryHardware.status == "aktiv",
            or_(
                InventoryHardware.workplace_id.in_(ids),
                InventoryHardware.position_id.in_(
                    {position for entries in positions.values() for position in entries}
                ),
            ),
        )
        .order_by(InventoryHardware.id)
    ):
        if device.workplace_id is not None:
            at_workplace.setdefault(device.workplace_id, []).append(device)
        elif device.position_id is not None:
            at_position.setdefault(device.position_id, []).append(device)

    found: dict[int, Stock] = {}
    for row in workplaces:
        stock = Stock(direct=at_workplace.get(row.id, []))
        found[row.id] = stock
        if row.kit_id not in kits:
            continue
        stock.kit = kits[row.kit_id]
        pool = sorted(
            [
                *stock.direct,
                *(
                    device
                    for position in positions.get(row.id, [])
                    for device in at_position.get(position, [])
                ),
            ],
            key=lambda device: device.id,
        )
        rows = kit_rows.get(row.kit_id, [])
        for kit_row, matched in zip(rows, _match(rows, pool), strict=True):
            stock.slots.append(
                Slot(
                    label=kit_row.label,
                    need=kit_row.count,
                    kinds=sorted(
                        (kind_names.get(kind, "") for kind in kit_row.kinds), key=str.casefold
                    ),
                    devices=matched,
                )
            )
    return found


def kind_counts(stock: Stock, names: dict[int, str]) -> list[KindCount]:
    """Arten der Geräte am Arbeitsplatz, samt denen der Stellen, die die Vorlage erfüllen."""
    devices = {device.id: device for device in stock.direct}
    devices.update({device.id: device for slot in stock.slots for device in slot.devices})
    counts: dict[str, int] = {}
    for device in devices.values():
        name = names.get(device.kind_id, "")
        counts[name] = counts.get(name, 0) + 1
    return [KindCount(kind=kind, count=counts[kind]) for kind in sorted(counts, key=str.casefold)]


def missing_summary(found: dict[int, dict[str, int]]) -> MissingSummary:
    """„Zu klären“ über der Liste: je fehlendem Teil eine Zeile, die meisten zuerst."""
    hits: dict[str, dict[int, int]] = {}
    for workplace_id, lacking in found.items():
        for label, count in lacking.items():
            hits.setdefault(label, {})[workplace_id] = count
    groups = [
        MissingGroup(
            reason=label,
            count=len(places),
            several=sum(count > 1 for count in places.values()),
            workplace_id=next(iter(places)) if len(places) == 1 else None,
        )
        for label, places in hits.items()
    ]
    groups.sort(key=lambda group: (-group.count, group.reason.casefold()))
    return MissingSummary(total=sum(bool(lacking) for lacking in found.values()), groups=groups)
