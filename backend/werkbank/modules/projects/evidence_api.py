"""IT-Projekte: Nachweise (Angebote, Beauftragungen, Mails, Verträge …) mit Vorschau.

Hochladen: Der Inhalt der Anfrage ist die Datei, die Angaben stehen URL-kodiert als JSON im
Kopf `X-Nachweis`. Ansehen wie bei Anhängen in Tickets: PDF im Browser (neuer Tab), Bilder in
einer Sandbox ohne Skripte, Mails (.eml) als reiner Text, Outlook-Nachrichten nur zum
Herunterladen.
"""

import json
from datetime import date, datetime
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import unquote

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import func, select

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.locks import named_lock
from werkbank.core.models import User
from werkbank.core.people import oid_of, user_oids
from werkbank.core.uploads import receive_file
from werkbank.core.xlsx import Cell, Sheet, as_cell, download
from werkbank.modules.budget.models import BudgetPartner
from werkbank.modules.projects.api import (
    MODULE,
    ProjectId,
    Reader,
    _require,
    _single_line,
    client_ip,
)
from werkbank.modules.projects.evidence import (
    EML,
    KINDS,
    MSG,
    PDF,
    clean_name,
    detect_type,
    evidence_path,
    mail_title_and_date,
    preview_kind,
    read_mail,
    remove_evidence,
    store_evidence,
)
from werkbank.modules.projects.models import Project, ProjectEvidence

router = APIRouter(prefix="/api/projects")

EVIDENCE_MAX = 500
HEADER_MAX = 4000

Kind = Literal["angebot", "beauftragung", "mail", "vertrag", "abnahme", "rechnung", "sonstiges"]


class EvidenceIn(BaseModel):
    kind: Kind
    title: str = Field(min_length=1, max_length=160)
    happened_on: date
    partner_id: int | None = Field(default=None, ge=1)
    note: str = Field(default="", max_length=500)

    @field_validator("title", "note")
    @classmethod
    def plain(cls, value: str) -> str:
        return _single_line(value)

    @field_validator("title")
    @classmethod
    def not_empty(cls, value: str) -> str:
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value

    @field_validator("happened_on")
    @classmethod
    def plausible(cls, value: date) -> date:
        if not 1990 <= value.year <= 2100:
            raise ValueError("Bitte ein gültiges Datum")
        return value


class EvidenceOut(BaseModel):
    id: int
    kind: str
    title: str
    happened_on: date
    partner_id: int | None
    partner_name: str
    note: str
    filename: str
    size: int
    content_type: str
    # „pdf“, „image“, „mail“ oder leer (nur herunterladen)
    preview: str
    created_at: datetime
    created_by_name: str | None
    created_by_oid: str | None


class AnalyzeOut(BaseModel):
    content_type: str
    preview: str
    kind: str | None
    title: str
    happened_on: date | None


class MailOut(BaseModel):
    sender: str
    to: str
    cc: str
    date: str | None
    subject: str
    text: str
    truncated: bool
    attachments: list[str]


def _dir(settings: SettingsDep) -> Path:
    return settings.project_documents_dir / "nachweise"


def _evidence_out(db: DbDep, rows: list[ProjectEvidence]) -> list[EvidenceOut]:
    partners = {
        p.id: p.name
        for p in db.scalars(
            select(BudgetPartner).where(
                BudgetPartner.id.in_({r.partner_id for r in rows if r.partner_id})
            )
        ).all()
    }
    oids = user_oids(db, [r.created_by for r in rows])
    names = {
        u.id: u.display_name
        for u in db.scalars(
            select(User).where(User.id.in_({r.created_by for r in rows if r.created_by}))
        ).all()
    }
    return [
        EvidenceOut(
            id=r.id,
            kind=r.kind,
            title=r.title,
            happened_on=r.happened_on,
            partner_id=r.partner_id,
            partner_name=partners.get(r.partner_id, "") if r.partner_id else "",
            note=r.note,
            filename=r.filename,
            size=r.size,
            content_type=r.content_type,
            preview=preview_kind(r.content_type),
            created_at=r.created_at,
            created_by_name=names.get(r.created_by) if r.created_by else None,
            created_by_oid=oid_of(oids, r.created_by),
        )
        for r in rows
    ]


def _list(db: DbDep, project_id: int) -> list[ProjectEvidence]:
    return list(
        db.scalars(
            select(ProjectEvidence)
            .where(ProjectEvidence.project_id == project_id)
            .order_by(ProjectEvidence.happened_on.desc(), ProjectEvidence.id.desc())
        ).all()
    )


def _evidence(db: DbDep, project_id: int, evidence_id: int) -> ProjectEvidence:
    row = db.get(ProjectEvidence, evidence_id)
    if row is None or row.project_id != project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    return row


def _check_partner(db: DbDep, partner_id: int | None) -> None:
    if partner_id is not None and db.get(BudgetPartner, partner_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")


def _audit(
    db: DbDep, request: Request, user: Reader, action: str, project_id: int, details: dict[str, Any]
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"projekte.{action}",
        user_id=user.user_id,
        object_type="projekt",
        object_id=str(project_id),
        ip=client_ip(request),
        details=details,
    )


def _type_of(data: bytes, filename: str) -> str:
    if not data:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Die Datei ist leer."
        )
    content_type = detect_type(data, filename)
    if content_type is None:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Erlaubt sind PDF, Mails (.eml, .msg), PNG und JPG.",
        )
    return content_type


@router.get("/{project_id}/evidence")
def list_evidence(project_id: ProjectId, user: Reader, db: DbDep) -> list[EvidenceOut]:
    row, _ = _require(db, user, project_id, "nachweise")
    return _evidence_out(db, _list(db, row.id))


@router.post("/{project_id}/evidence/analyze")
async def analyze_evidence(
    request: Request, project_id: ProjectId, user: Reader, db: DbDep, settings: SettingsDep
) -> AnalyzeOut:
    """Erkennt die Art der Datei und liest bei Mails Betreff und Datum; speichert nichts."""
    filename = unquote(request.headers.get("x-dateiname", ""))[:400]

    def analyze(_: object, data: bytes) -> AnalyzeOut:
        content_type = _type_of(data, filename)
        title, day = "", None
        if content_type == EML:
            title, raw_day = mail_title_and_date(data)
            day = date.fromisoformat(raw_day) if raw_day else None
        return AnalyzeOut(
            content_type=content_type,
            preview=preview_kind(content_type),
            kind="mail" if content_type in (EML, MSG) else None,
            title=title,
            happened_on=day,
        )

    return await receive_file(
        request,
        db,
        user,
        load=lambda: _require(db, user, project_id, "nachweise", write=True),
        save=analyze,
        max_bytes=settings.project_document_max_mb * 1024 * 1024,
    )


@router.post("/{project_id}/evidence", status_code=status.HTTP_201_CREATED)
async def upload_evidence(
    request: Request, project_id: ProjectId, user: Reader, db: DbDep, settings: SettingsDep
) -> list[EvidenceOut]:
    raw = request.headers.get("x-nachweis", "")
    if not raw or len(raw) > HEADER_MAX:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Angaben fehlen."
        )
    try:
        body = EvidenceIn.model_validate(json.loads(unquote(raw)))
    except (ValueError, ValidationError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Die Angaben zum Nachweis sind unvollständig.",
        ) from exc
    filename = unquote(request.headers.get("x-dateiname", ""))[:400]

    def load() -> Project:
        # Mit dem Löschen und anderen Uploads nacheinander
        named_lock(db, f"nachweise-projekt-{project_id}")
        row, _ = _require(db, user, project_id, "nachweise", write=True)
        _check_partner(db, body.partner_id)
        count = (
            db.scalar(
                select(func.count())
                .select_from(ProjectEvidence)
                .where(ProjectEvidence.project_id == row.id)
            )
            or 0
        )
        if count >= EVIDENCE_MAX:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Ein Projekt hat höchstens {EVIDENCE_MAX} Nachweise.",
            )
        return row

    def save(row: Project, data: bytes) -> list[EvidenceOut]:
        content_type = _type_of(data, filename)
        key = store_evidence(_dir(settings), data)
        entry = ProjectEvidence(
            project_id=row.id,
            kind=body.kind,
            title=body.title,
            happened_on=body.happened_on,
            partner_id=body.partner_id,
            note=body.note,
            filename=clean_name(filename, content_type),
            key=key,
            size=len(data),
            content_type=content_type,
            created_by=user.user_id,
        )
        db.add(entry)
        db.flush()
        _audit(
            db,
            request,
            user,
            "nachweis_hochgeladen",
            row.id,
            {"nachweis": entry.id, "art": body.kind, "typ": content_type, "groesse": len(data)},
        )
        try:
            db.commit()
        except Exception:
            remove_evidence(_dir(settings), key)
            raise
        return _evidence_out(db, _list(db, row.id))

    return await receive_file(
        request,
        db,
        user,
        load=load,
        save=save,
        max_bytes=settings.project_document_max_mb * 1024 * 1024,
    )


@router.put("/{project_id}/evidence/{evidence_id}")
def update_evidence(
    request: Request,
    project_id: ProjectId,
    evidence_id: ProjectId,
    body: EvidenceIn,
    user: Reader,
    db: DbDep,
) -> list[EvidenceOut]:
    row, _ = _require(db, user, project_id, "nachweise", write=True)
    entry = _evidence(db, row.id, evidence_id)
    _check_partner(db, body.partner_id)
    entry.kind = body.kind
    entry.title = body.title
    entry.happened_on = body.happened_on
    entry.partner_id = body.partner_id
    entry.note = body.note
    _audit(db, request, user, "nachweis_geaendert", row.id, {"nachweis": entry.id})
    db.commit()
    return _evidence_out(db, _list(db, row.id))


@router.delete("/{project_id}/evidence/{evidence_id}")
def delete_evidence(
    request: Request,
    project_id: ProjectId,
    evidence_id: ProjectId,
    user: Reader,
    db: DbDep,
    settings: SettingsDep,
) -> list[EvidenceOut]:
    row, _ = _require(db, user, project_id, "nachweise", write=True)
    entry = _evidence(db, row.id, evidence_id)
    key = entry.key
    db.delete(entry)
    _audit(db, request, user, "nachweis_geloescht", row.id, {"nachweis": evidence_id})
    db.commit()
    remove_evidence(_dir(settings), key)
    return _evidence_out(db, _list(db, row.id))


@router.get("/{project_id}/evidence/export")
def export_evidence(request: Request, project_id: ProjectId, user: Reader, db: DbDep) -> Response:
    row, _ = _require(db, user, project_id, "nachweise")
    entries = _evidence_out(db, _list(db, row.id))
    rows: list[list[Cell]] = [
        ["Art", "Titel", "Datum", "Partner", "Datei", "Größe (KB)", "Notiz", "Eingetragen"]
    ]
    for e in entries:
        rows.append(
            [
                as_cell(KINDS.get(e.kind, e.kind)),
                as_cell(e.title),
                as_cell(e.happened_on),
                as_cell(e.partner_name),
                as_cell(e.filename),
                round(e.size / 1024),
                as_cell(e.note),
                as_cell(e.created_at),
            ]
        )
    _audit(db, request, user, "nachweise_exportiert", row.id, {"zeilen": len(entries)})
    db.commit()
    return download([Sheet("Nachweise", rows)], "nachweise.xlsx")


def _file_path(settings: SettingsDep, entry: ProjectEvidence) -> Path:
    path = evidence_path(_dir(settings), entry.key)
    if path is None or not path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    return path


@router.get("/{project_id}/evidence/{evidence_id}/file")
def evidence_file(
    request: Request,
    project_id: ProjectId,
    evidence_id: ProjectId,
    user: Reader,
    db: DbDep,
    settings: SettingsDep,
    view: Annotated[bool, Query()] = False,
) -> FileResponse:
    """Herunterladen; mit `view` PDF und Bilder im Browser anzeigen (wie bei Tickets)."""
    row, _ = _require(db, user, project_id, "nachweise")
    entry = _evidence(db, row.id, evidence_id)
    path = _file_path(settings, entry)
    headers = {"X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"}
    kind = preview_kind(entry.content_type)
    if view and kind in ("pdf", "image"):
        if kind == "pdf":
            _audit(db, request, user, "nachweis_angesehen", row.id, {"nachweis": entry.id})
            db.commit()
            # Ohne Sandbox, sonst zeigt der Browser seine PDF-Ansicht nicht
            headers["Content-Security-Policy"] = (
                "default-src 'none'; object-src 'self'; frame-ancestors 'none'"
            )
        else:
            headers["Content-Security-Policy"] = "default-src 'none'; sandbox"
        return FileResponse(
            path,
            media_type=entry.content_type,
            filename=entry.filename,
            content_disposition_type="inline",
            headers=headers,
        )
    if view:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    _audit(db, request, user, "nachweis_geladen", row.id, {"nachweis": entry.id})
    db.commit()
    return FileResponse(
        path,
        media_type=entry.content_type if entry.content_type == PDF else "application/octet-stream",
        filename=entry.filename,
        content_disposition_type="attachment",
        headers=headers,
    )


@router.get("/{project_id}/evidence/{evidence_id}/mail")
def evidence_mail(
    request: Request,
    project_id: ProjectId,
    evidence_id: ProjectId,
    user: Reader,
    db: DbDep,
    settings: SettingsDep,
) -> MailOut:
    """Eine Mail (.eml) als Text: Kopfzeilen, Text und die Namen der Anhänge."""
    row, _ = _require(db, user, project_id, "nachweise")
    entry = _evidence(db, row.id, evidence_id)
    if entry.content_type != EML:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    mail = read_mail(_file_path(settings, entry).read_bytes())
    _audit(db, request, user, "nachweis_angesehen", row.id, {"nachweis": entry.id})
    db.commit()
    return MailOut(
        sender=mail.sender,
        to=mail.to,
        cc=mail.cc,
        date=mail.date,
        subject=mail.subject,
        text=mail.text,
        truncated=mail.truncated,
        attachments=mail.attachments,
    )
