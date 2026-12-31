"""Wohin führt das Kabel an einem Anschluss? Vom Patchfeld geht es über Kabel und feste Leitungen
weiter bis zum ersten Gerät, das kein Patchfeld ist."""

from collections.abc import Collection

from sqlalchemy.orm import Session

from werkbank.modules.racks.cables import MAX_STOPS, PATCH, PortRef, cable_ends, port_refs
from werkbank.modules.racks.models import RackPort


def uplinks(db: Session, port_ids: Collection[int]) -> dict[int, PortRef]:
    """Je Anschluss am Patchfeld das Ende des Wegs nach vorn. Geht für alle Wege zugleich eine
    Station weiter; so bleiben es wenige Abfragen, auch bei vielen Access Points."""
    out: dict[int, PortRef] = {}
    at = {ref.id: ref for ref in port_refs(db, RackPort.id.in_(port_ids))} if port_ids else {}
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
        at = _through_runs(db, behind)
        if not at:
            break
    return out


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
