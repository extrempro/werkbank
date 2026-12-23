"""Gemeinsame Bausteine des Bereichs Software: Rechte, Prüfungen, Laden."""

import re
import unicodedata
from typing import Annotated

from fastapi import Depends, HTTPException, Path, Request, status
from sqlalchemy.orm import Session

from werkbank.core.deps import require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.software.models import Software

MODULE = "software"
READ_ROLES = (Role.SOFTWARE_READER, Role.SOFTWARE_MANAGER)

Reader = Annotated[CurrentUser, Depends(require_roles(*READ_ROLES))]
Manager = Annotated[CurrentUser, Depends(require_roles(Role.SOFTWARE_MANAGER))]
SoftwareId = Annotated[int, Path(ge=1, le=2_000_000_000)]
ItemId = Annotated[int, Path(ge=1, le=2_000_000_000)]

KEYWORDS_MAX = 20
KEYWORD_MAX_LEN = 40


def can_read(user: CurrentUser) -> bool:
    return any(role in user.roles for role in READ_ROLES)


def client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")


def conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


def unprocessable(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)


def load_software(db: Session, software_id: int) -> Software:
    row = db.get(Software, software_id)
    if row is None:
        raise not_found()
    return row


# Zeilen- und Absatztrenner sowie Zeichen, die die Schreibrichtung umdrehen
HIDDEN = re.compile(r"[\u2028\u2029\u202a-\u202e\u2066-\u2069]")


def single_line(value: str) -> str:
    value = value.strip()
    if any(unicodedata.category(char) == "Cc" for char in value) or HIDDEN.search(value):
        raise ValueError("Keine Zeilenumbrüche oder Steuerzeichen")
    return value


def clean_keywords(values: list[str]) -> list[str]:
    """Stichwörter: einzeilig, ohne Doppelte (Groß/klein egal), höchstens 20 zu je 40 Zeichen."""
    result: list[str] = []
    seen: set[str] = set()
    for raw in values:
        word = single_line(raw)
        if not word:
            continue
        if len(word) > KEYWORD_MAX_LEN:
            raise ValueError(f"Ein Stichwort hat höchstens {KEYWORD_MAX_LEN} Zeichen.")
        key = word.casefold()
        if key in seen:
            continue
        seen.add(key)
        result.append(word)
    if len(result) > KEYWORDS_MAX:
        raise ValueError(f"Höchstens {KEYWORDS_MAX} Stichwörter.")
    return result
