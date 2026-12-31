"""Wohin führt das Kabel an einem Anschluss? Vom Patchfeld geht es über Kabel und feste Leitungen
weiter bis zum ersten Gerät, das kein Patchfeld ist. Die Leitung eines Geräts ohne Rack kommt
hinten am Patchfeld an (room_lines.py)."""

from collections.abc import Collection

from sqlalchemy.orm import Session

from werkbank.modules.racks.cables import MAX_STOPS, PATCH, PortRef, cable_ends, port_refs
from werkbank.modules.racks.models import RackPort


def uplinks(db: Session, port_ids: Collection[int]) -> dict[int, PortRef]:
    """Je Anschluss am Patchfeld oder an einem Gerät das Ende des Wegs nach vorn.
    Geht für alle Wege zugleich eine Station weiter; so bleiben es wenige Abfragen, auch bei
    vielen Access Points."""
    out: dict[int, PortRef] = {}
    at = {ref.id: ref for ref in port_refs(db, RackPort.id.in_(port_ids))} if port_ids else {}
    lined = {ref.panel_port_id: start for start, ref in at.items() if ref.panel_port_id is not None}
    if lined:
        # Hinten am Patchfeld angekommen, weiter geht es dort vorn
        at |= {lined[ref.id]: ref for ref in port_refs(db, RackPort.id.in_(lined))}
    for _ in range(MAX_STOPS):
        ends = cable_ends(db, {ref.cable_id for ref in at.values() if ref.cable_id is not None})
        behind: dict[int, PortRef] = {}
        for start, ref in at.items():
            far = next((end for end in ends.get(ref.cable_id or 0, []) if end.id != ref.id), None)
            if far is None:
                continue
            if far.device_kind == PATCH:
                behind[start] = far
            else:
                out[start] = far
        out |= _into_rooms(db, behind)
        at = _through_runs(db, behind)
        if not at:
            break
    return out


def _into_rooms(db: Session, at: dict[int, PortRef]) -> dict[int, PortRef]:
    """Hinter dem Patchfeld hängt ein Gerät ohne Rack: Dort endet der Weg."""
    ids = {ref.line_port_id for ref in at.values() if ref.line_port_id is not None}
    if not ids:
        return {}
    found = {ref.id: ref for ref in port_refs(db, RackPort.id.in_(ids))}
    return {start: found[line] for start, ref in at.items() if (line := ref.line_port_id) in found}


def _through_runs(db: Session, at: dict[int, PortRef]) -> dict[int, PortRef]:
    """Durch das Patchfeld und die feste Leitung dahinter zum anderen Patchfeld."""
    run_ids = {ref.run_id for ref in at.values() if ref.run_id is not None}
    if not run_ids:
        return {}
    sides: dict[tuple[int | None, int | None], list[PortRef]] = {}
    for ref in port_refs(db, RackPort.run_id.in_(run_ids)):
        sides.setdefault((ref.run_id, ref.run_no), []).append(ref)
    return {
        start: side
        for start, ref in at.items()
        if ref.run_id is not None
        for side in sides.get((ref.run_id, ref.run_no), [])
        if side.id != ref.id
    }
