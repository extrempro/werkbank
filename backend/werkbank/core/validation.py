"""Antwort auf ungültige Eingaben (422) ohne die Eingabe selbst.

FastAPI gibt in 422-Antworten standardmäßig die abgelehnte Eingabe (`input`) und Zusatzangaben
(`ctx`) zurück. Das spiegelt fremde Daten in die Antwort und scheitert an Texten, die sich nicht
als UTF-8 schreiben lassen (einzelne Ersatzzeichen), mit 500. Hier bleiben nur Art, Ort und
Meldung des Fehlers.
"""

import unicodedata
from typing import Any

from fastapi import Request, status
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


def _safe_text(value: object) -> str:
    """Text, der sich sicher als UTF-8 schreiben lässt."""
    return str(value).encode("utf-8", "replace").decode("utf-8")


def clean_errors(errors: Any) -> list[dict[str, object]]:
    cleaned: list[dict[str, object]] = []
    for error in errors:
        cleaned.append(
            {
                "type": _safe_text(error.get("type", "")),
                "loc": [
                    part if isinstance(part, int) else _safe_text(part)
                    for part in error.get("loc", ())
                ],
                "msg": _safe_text(error.get("msg", "")),
            }
        )
    return cleaned


async def validation_error_handler(request: Request, exc: Exception) -> JSONResponse:
    errors = exc.errors() if isinstance(exc, RequestValidationError) else []
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content=jsonable_encoder({"detail": clean_errors(errors)}),
    )


# Zeichen, die in einzeiligen Texten nichts zu suchen haben: Steuerzeichen (auch C1),
# Formatzeichen (Nullbreite, Schreibrichtung), Ersatzzeichen, Zeilen- und Absatztrenner
_INVISIBLE_CATEGORIES = frozenset({"Cc", "Cf", "Cs", "Zl", "Zp"})


def plain_line(value: str, *, required: bool = False) -> str:
    """Einzeiliger, sichtbarer Text: ohne Steuer- und Formatzeichen, Leerraum zusammengefasst.

    Für Namen, Pfade und kurze Angaben. Mit ``required`` muss nach dem Bereinigen ein sichtbares
    Zeichen übrig bleiben.
    """
    if any(unicodedata.category(char) in _INVISIBLE_CATEGORIES for char in value):
        raise ValueError("Keine Zeilenumbrüche, Steuer- oder unsichtbaren Zeichen")
    cleaned = " ".join(value.split())
    if required and not cleaned:
        raise ValueError("Bitte gib einen sichtbaren Text ein.")
    return cleaned


def visible_line(value: str) -> str:
    """Wie ``plain_line``, aber für schon gespeicherte Texte: entfernt, statt abzulehnen."""
    kept = "".join(
        " " if char.isspace() else char
        for char in value
        if char.isspace() or unicodedata.category(char) not in _INVISIBLE_CATEGORIES
    )
    return " ".join(kept.split())
