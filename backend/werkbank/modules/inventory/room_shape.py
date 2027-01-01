"""Form eines Raums: Rechteck oder Vieleck mit Ecken in Prozent des Grundrisses.

Das umschließende Rechteck (``x``, ``y``, ``w``, ``h``) gibt es immer; darauf beziehen sich die
Plätze der Arbeitsplätze. Bei einem Vieleck stehen dazu die Ecken der Reihe nach in ``corners``.
"""

from collections.abc import Sequence
from itertools import pairwise

Point = tuple[float, float]
Rect = tuple[float, float, float, float]

MIN_CORNERS = 3
# Genug für verwinkelte Flure; jede Seite wird mit jeder anderen verglichen
MAX_CORNERS = 60
# Kleinste Fläche in Prozent mal Prozent, damit ein Raum nicht zur Linie wird
MIN_AREA = 0.04


def _turn(a: Point, b: Point, c: Point) -> float:
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _between(a: Point, b: Point, c: Point) -> bool:
    """Liegt ``c``, das auf der Geraden durch ``a`` und ``b`` liegt, zwischen beiden?"""
    return min(a[0], b[0]) <= c[0] <= max(a[0], b[0]) and min(a[1], b[1]) <= c[1] <= max(a[1], b[1])


def _meet(a: Point, b: Point, c: Point, d: Point) -> bool:
    """Berühren oder kreuzen sich die Strecken ``ab`` und ``cd``?"""
    one, two = _turn(a, b, c), _turn(a, b, d)
    three, four = _turn(c, d, a), _turn(c, d, b)
    if one * two < 0 and three * four < 0:
        return True
    return (
        (one == 0 and _between(a, b, c))
        or (two == 0 and _between(a, b, d))
        or (three == 0 and _between(c, d, a))
        or (four == 0 and _between(c, d, b))
    )


def check_corners(corners: Sequence[Point]) -> None:
    """``ValueError``, wenn die Ecken keinen einfachen Umriss ergeben.

    Gerechnet wird in ganzen Hundertsteln: Nur so ist „liegt genau auf der Seite“ verlässlich.
    """
    corners = [(round(x * 100), round(y * 100)) for x, y in corners]
    if not MIN_CORNERS <= len(corners) <= MAX_CORNERS:
        raise ValueError(f"Ein Raum hat {MIN_CORNERS} bis {MAX_CORNERS} Ecken")
    closed = [*corners, corners[0]]
    if any(a == b for a, b in pairwise(closed)):
        raise ValueError("Zwei Ecken liegen aufeinander")
    sides = list(pairwise(closed))
    for index, (a, b) in enumerate(sides):
        for other in range(index + 2, len(sides)):
            # Erste und letzte Seite teilen sich eine Ecke
            if index == 0 and other == len(sides) - 1:
                continue
            if _meet(a, b, *sides[other]):
                raise ValueError("Die Seiten des Raums dürfen sich nicht kreuzen")
    if abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in pairwise(closed))) / 2 < MIN_AREA * 10_000:
        raise ValueError("Der Raum ist zu klein")


def bounds(corners: Sequence[Point]) -> Rect:
    """Umschließendes Rechteck, auf zwei Stellen gerundet wie die Ecken."""
    xs = [corner[0] for corner in corners]
    ys = [corner[1] for corner in corners]
    return (
        round(min(xs), 2),
        round(min(ys), 2),
        round(max(xs) - min(xs), 2),
        round(max(ys) - min(ys), 2),
    )


def fit(corners: Sequence[Point], old: Rect, new: Rect) -> list[Point]:
    """Ecken mit dem Rechteck verschieben und strecken (Lage mit Zahlen, älterer Aufruf)."""
    x, y, w, h = old
    left, top, width, height = new
    return [
        (
            min(100.0, max(0.0, round(left + (cx - x) / w * width, 2))),
            min(100.0, max(0.0, round(top + (cy - y) / h * height, 2))),
        )
        for cx, cy in corners
    ]


def keep_spot(spot: Point, old: Rect, new: Rect) -> Point:
    """Platz in Prozent des Raums so umrechnen, dass er im Grundriss an derselben Stelle bleibt.

    Wird der Raum kleiner, kann der Platz außerhalb liegen (unter 0 oder über 100). Er wird nicht
    an den Rand gezogen: So stimmt er wieder, wenn der Raum zurück auf die alte Größe geht.
    """

    def one(value: float, start: float, size: float, next_start: float, next_size: float) -> float:
        there = start + size * value / 100
        return round((there - next_start) / next_size * 100, 4)

    return (
        one(spot[0], old[0], old[2], new[0], new[2]),
        one(spot[1], old[1], old[3], new[1], new[3]),
    )
