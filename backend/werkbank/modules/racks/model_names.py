"""Frühere Namen zusammengelegter Modelle und woran man gleich gebaute erkennt."""

from collections import Counter
from collections.abc import Iterable, Mapping
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.racks.models import RackDevice, RackModel, RackModelName


def build_key(ports: Iterable[Mapping[str, Any]]) -> str:
    """Gleich, wenn Zahl, Art und Seite der Anschlüsse gleich sind. Bezeichnung, Reihen und PoE
    zählen nicht: Die schreibt jeder anders."""
    counts: Counter[tuple[str, str, str, str]] = Counter()
    for item in ports:
        flow, plug = item.get("flow") or "", item.get("plug") or ""
        counts[item["kind"], item.get("side") or "vorn", flow, plug] += item["count"]
    return ";".join("/".join((*key, str(count))) for key, count in sorted(counts.items()))


def former_names(db: Session) -> dict[str, str]:
    """Früherer Name (klein geschrieben) → heutiger. Heißt wieder ein Modell so, gilt dieses."""
    found = {
        old.lower(): name
        for old, name in db.execute(
            select(RackModelName.name, RackModel.name).join(
                RackModel, RackModel.id == RackModelName.model_id
            )
        ).all()
    }
    for name in db.scalars(select(RackModel.name)):
        found.pop(name.lower(), None)
    return found


def former_inventory(db: Session) -> dict[int, int]:
    """Modell im IT-Bestand → Rack-Modell, in dem das zugeordnete aufgegangen ist"""
    return {
        inventory_id: model_id
        for inventory_id, model_id in db.execute(
            select(RackModelName.inventory_model_id, RackModelName.model_id)
            .where(RackModelName.inventory_model_id.is_not(None))
            .order_by(RackModelName.id)
        ).all()
        if inventory_id is not None
    }


def worn_names(db: Session) -> dict[int, set[str]]:
    """Modell → Namen (klein), unter denen seine Geräte stehen können: sein heutiger und die, die
    es beim Zusammenlegen bekam. Umbenennen zieht die Geräte nicht mit, sie behalten so einen.
    Heißt inzwischen ein anderes Modell so, gehört der Name diesem."""
    current = {
        row_id: name.lower()
        for row_id, name in db.execute(select(RackModel.id, RackModel.name)).all()
    }
    out = {row_id: {name} for row_id, name in current.items()}
    live = set(current.values())
    for model_id, name in db.execute(select(RackModelName.model_id, RackModelName.merged_as)).all():
        if name.lower() not in live:
            # Dazwischen getrennt? Das neue Modell fehlt dann oben noch
            out.setdefault(model_id, set()).add(name.lower())
    return out


def change_model(db: Session, device: RackDevice, model: str) -> None:
    """Modell am Gerät setzen. Ein früherer Name wird zum heutigen. Wechselt das Gerät bewusst,
    gehört es nicht mehr zu dem Modell, das es vor dem Zusammenlegen hatte."""
    name = former_names(db).get(model.lower(), model)
    if name.lower() != device.model.lower():
        mine = select(RackModelName).where(RackModelName.devices.contains([device.id]))
        for former in db.scalars(mine):
            former.devices = [key for key in former.devices if key != device.id]
        device.ports_outdated = False
    device.model = name
