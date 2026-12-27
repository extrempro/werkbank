"""Seiten der Dokumentation als PDF oder Word herunterladen (spec.md 8f, „Export“).

Exportieren darf, wer die Seite lesen darf; mit Unterseiten oder dem ganzen Arbeitsbereich kommen
nur die Seiten mit, die die Person selbst sieht. In der Datei gelten diese Rechte nicht mehr,
deshalb steht jeder Export im Audit-Log.
"""

import base64
import binascii
import re
import threading
import unicodedata
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.branding import ImageError
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.mail_layout import MailBrand, load_mail_brand
from werkbank.core.ratelimit import RateLimiter
from werkbank.modules.doku.access import (
    LEVEL,
    AccessDep,
    DokuAccess,
    RightsResolver,
    space_pages,
    visible_page,
)
from werkbank.modules.doku.api import PageId
from werkbank.modules.doku.d3_api import _rights
from werkbank.modules.doku.export.document import (
    PLACEHOLDERS,
    ExportDocument,
    ExportTooLargeError,
    Options,
    Picture,
    Source,
    build,
)
from werkbank.modules.doku.export.docx import DOCX_TYPE, to_docx
from werkbank.modules.doku.export.pdf import (
    ExportBusyError,
    ExportFailedError,
    to_pdf,
    to_preview,
    turn,
)
from werkbank.modules.doku.image_store import inspect
from werkbank.modules.doku.models import ROLE_READ, DokuPage, DokuSpace
from werkbank.modules.inventory.people import PersonLookup, get_person_lookup

router = APIRouter(prefix="/api/doku")

DIAGRAMS_MAX = 40
VALUE_MAX = 100
# Vorschau und Datei zugleich genügen; mehr würde andere beim Warten aufhalten
PER_PERSON = 2
# Vorschauen und Dateien je Person und Minute
PER_MINUTE = 60
MEDIA = {"pdf": "application/pdf", "docx": DOCX_TYPE}

LookupDep = Annotated[PersonLookup, Depends(get_person_lookup)]


class DiagramIn(BaseModel):
    code: str = Field(max_length=50_000)
    # PNG, im Browser gezeichnet (mermaid.ts), Base64
    png: str = Field(max_length=4_000_000)


class ExportIn(BaseModel):
    scope: Literal["seite", "unterseiten", "bereich"] = "seite"
    live: bool = False
    # Platzhalter → Wert
    values: dict[str, str] = Field(default_factory=dict, max_length=len(PLACEHOLDERS))
    diagrams: list[DiagramIn] = Field(default_factory=list, max_length=DIAGRAMS_MAX)

    @field_validator("values")
    @classmethod
    def _known(cls, value: dict[str, str]) -> dict[str, str]:
        for name, text in value.items():
            if name not in PLACEHOLDERS:
                raise ValueError("Diesen Platzhalter gibt es nicht.")
            if len(text) > VALUE_MAX or not all(c.isprintable() for c in text):
                raise ValueError(f"Höchstens {VALUE_MAX} Zeichen, ohne Zeilenumbruch.")
        return value


class FileIn(ExportIn):
    format: Literal["pdf", "docx"]


class PreviewOut(BaseModel):
    # Die ersten Blätter als PNG (Base64) und die Zahl aller Blätter
    sheets: list[str]
    # None: So lang, dass die Vorschau nur den Anfang zeichnet
    total: int | None
    pages: int
    left_out: list[str]
    placeholders: list[str]
    has_live: bool
    # Mermaid-Code, zu dem der Browser noch ein Bild schicken soll
    diagrams: list[str]


_running: dict[str, int] = {}
_running_lock = threading.Lock()
_limiter = RateLimiter()


@contextmanager
def _turn(oid: str) -> Iterator[None]:
    """Höchstens PER_PERSON Exporte je Person gleichzeitig."""
    with _running_lock:
        if _running.get(oid, 0) >= PER_PERSON or not _limiter.hit(oid, PER_MINUTE).allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Das waren viele Exporte auf einmal. Warte kurz.",
            )
        _running[oid] = _running.get(oid, 0) + 1
    try:
        yield
    finally:
        with _running_lock:
            _running[oid] -= 1
            if not _running[oid]:
                del _running[oid]


def _diagrams(items: list[DiagramIn]) -> dict[str, Picture]:
    pictures = {}
    for item in items:
        try:
            data = base64.b64decode(item.png, validate=True)
            pictures[item.code] = Picture(*_checked(data))
        except (binascii.Error, ImageError) as error:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Ein Diagramm ließ sich nicht übernehmen.",
            ) from error
    return pictures


def _checked(data: bytes) -> tuple[str, bytes, int, int]:
    content_type, width, height = inspect(data)
    return content_type, data, width, height


def _in_order(pages: list[DokuPage], root: uuid.UUID | None) -> list[DokuPage]:
    """Seiten in der Reihenfolge des Seitenbaums, ab `root` oder der ganze Arbeitsbereich. Ist die
    Seite darüber nicht sichtbar, steht eine Seite wie im Baum oben im Arbeitsbereich."""
    visible = {page.id for page in pages}
    children: dict[uuid.UUID | None, list[DokuPage]] = {}
    for page in sorted(pages, key=lambda p: (p.position, p.title.lower()), reverse=True):
        parent = page.parent_id if page.parent_id in visible else None
        children.setdefault(parent, []).append(page)
    stack = [page for page in pages if page.id == root] if root else children.get(None, [])[:]
    result = []
    while stack:
        page = stack.pop()
        result.append(page)
        stack.extend(children.pop(page.id, []))
    return result


def _prepare(
    db: Session,
    access: DokuAccess,
    settings: Settings,
    lookup: PersonLookup,
    page_id: uuid.UUID,
    body: ExportIn,
) -> tuple[ExportDocument, MailBrand, list[str]]:
    page, _ = visible_page(db, access, page_id)
    title, chosen = page.title, [page]
    if body.scope != "seite":
        pages = space_pages(db, page.space_id, content=True)
        resolver = RightsResolver(db, access, pages)
        mine = [p for p in pages if LEVEL[resolver.role(p)] >= LEVEL[ROLE_READ]]
        whole = body.scope == "bereich"
        chosen = _in_order(mine, None if whole else page.id)
        if whole:
            space = db.get(DokuSpace, page.space_id)
            title = space.name if space else title
    sources = [Source(p.id, p.title, p.content, p.updated_at) for p in chosen]
    options = Options(fill=body.values, live=body.live, diagrams=_diagrams(body.diagrams))
    document = build(db, title, sources, options, _rights(access, db, settings), lookup)
    return document, load_mail_brand(db), [str(p.id) for p in chosen]


@contextmanager
def _errors() -> Iterator[None]:
    try:
        yield
    except ExportTooLargeError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(error)
        ) from error
    except ExportBusyError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(error)
        ) from error
    except ExportFailedError as error:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(error)
        ) from error


@router.post("/pages/{page_id}/export/vorschau")
def preview(
    page_id: PageId,
    body: ExportIn,
    access: AccessDep,
    db: DbDep,
    settings: SettingsDep,
    lookup: LookupDep,
) -> PreviewOut:
    """Die ersten Blätter und was nicht in die Datei kommt."""
    # Warten, ohne eine Datenbankverbindung zu halten; danach prüft _prepare die Rechte
    db.close()
    with _turn(access.oid), _errors(), turn():
        document, brand, _ = _prepare(db, access, settings, lookup, page_id, body)
        # Datenbankverbindung zurückgeben: Das Zeichnen kann dauern
        db.close()
        sheets, total = to_preview(document, brand)
    return PreviewOut(
        sheets=[base64.b64encode(sheet).decode() for sheet in sheets],
        total=total,
        pages=len(document.pages),
        left_out=document.left_out,
        placeholders=[name for name in PLACEHOLDERS if name in document.placeholders],
        has_live=document.has_live,
        diagrams=document.diagrams[:DIAGRAMS_MAX],
    )


def file_name(title: str, suffix: str) -> str:
    """Titel als Dateiname, ohne Zeichen, die Windows nicht erlaubt."""
    name = re.sub(r'[<>:"/\\|?*]', " ", title)
    name = "".join(c for c in name if unicodedata.category(c)[0] != "C")
    return f"{' '.join(name.split())[:100].strip('. ') or 'Dokumentation'}.{suffix}"


@router.post("/pages/{page_id}/export/datei")
def download(
    page_id: PageId,
    body: FileIn,
    access: AccessDep,
    db: DbDep,
    settings: SettingsDep,
    lookup: LookupDep,
) -> Response:
    db.close()
    with _turn(access.oid), _errors(), turn():
        document, brand, ids = _prepare(db, access, settings, lookup, page_id, body)
        # Vor dem Erzeugen: Der Eintrag steht auch dann, wenn die Person danach abbricht
        write_audit(
            db,
            module="doku",
            action="exportiert",
            object_type="seite",
            object_id=str(page_id),
            user_id=access.user.user_id,
            details={
                "format": body.format,
                "umfang": body.scope,
                "seiten": len(document.pages),
                # Welche es waren, zählt für eine spätere Nachfrage
                "seiten_ids": ids if body.scope != "seite" else [],
                "live_bausteine": body.live and document.has_live,
            },
        )
        db.commit()
        db.close()
        data = to_pdf(document, brand) if body.format == "pdf" else to_docx(document, brand)
    name = quote(file_name(document.title, body.format))
    return Response(
        content=data,
        media_type=MEDIA[body.format],
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{name}",
            "Cache-Control": "no-store",
        },
    )
