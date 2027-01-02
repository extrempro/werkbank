"""Punkt eines Geräts auf dem Grundriss (``point_x``, ``point_y``)."""

from typing import Protocol

from sqlalchemy.orm.attributes import flag_modified


class _OnFloor(Protocol):
    point_x: float | None
    point_y: float | None


def forget_point(row: _OnFloor) -> None:
    """Nimmt den Punkt weg. Wird immer geschrieben, auch wenn hier noch keiner bekannt war:
    Jemand kann ihn inzwischen gesetzt haben."""
    for key in ("point_x", "point_y"):
        setattr(row, key, None)
        flag_modified(row, key)
