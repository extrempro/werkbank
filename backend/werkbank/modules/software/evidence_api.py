"""IT-Bestand, Software: Nachweise (Lizenznachweis, Vertrag & AV, Angebot, Mail …).

Wie die Nachweise im Projekt (projects/evidence_api.py): Die Datei ist der Inhalt der Anfrage,
die Angaben stehen URL-kodiert als JSON im Kopf `X-Nachweis`. Art am Inhalt erkannt; PDF im
Browser, Bilder in einer Sandbox, Mails (.eml) als reiner Text, Outlook-Nachrichten nur zum
Herunterladen. Lesen: beide Software-Rollen; hochladen, ändern, löschen: `Software.Manager`.
"""

import json
from datetime import date, datetime
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import unquote

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.locks import named_lock
from werkbank.core.models import User
from werkbank.core.people import oid_of, user_oids
from werkbank.core.sessions import CurrentUser
from werkbank.core.uploads import receive_file
from werkbank.modules.budget.models import BudgetPartner
from werkbank.modules.projects.evidence import (
    EML,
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
from werkbank.modules.software.common import (
    MODULE,
    ItemId,
    Manager,
    Reader,
    SoftwareId,
    client_ip,
    load_software,
    not_found,
    single_line,
    unprocessable,
)
from werkbank.modules.software.models import Software, SoftwareEvidence

router = APIRouter(prefix="/api/software")

EVIDENCE_MAX = 500
HEADER_MAX = 4000
FILE_MAX_MB = 20

KINDS: dict[str, str] = {
    "lizenz": "Lizenznachweis",
    "vertrag": "Vertrag & AV",
    "angebot": "Angebot",
    "beauftragung": "Beauftragung",
    "mail": "Mail",
    "kuendigung": "Kündigung",
    "sonstiges": "Sonstiges",
}
Kind = Literal["lizenz", "vertrag", "angebot", "beauftragung", "mail", "kuendigung", "sonstiges"]


class EvidenceIn(BaseModel):
    kind: Kind
    title: str = Field(min_length=1, max_length=160)
    happened_on: date
    partner_id: int | None = Field(default=None, ge=1)
    note: str = Field(default="", max_length=500)

    @field_validator("title", "note")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)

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
    created_by_name: str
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


def evidence_dir(settings: Settings) -> Path:
    return settings.software_documents_dir / "nachweise"


def _out(db: Session, rows: list[SoftwareEvidence]) -> list[EvidenceOut]:
    partner_ids = {r.partner_id for r in rows if r.partner_id}
    partners = (
        {
            p.id: p.name
            for p in db.scalars(select(BudgetPartner).where(BudgetPartner.id.in_(partner_ids)))
        }
        if partner_ids
        else {}
    )
    oids = user_oids(db, [r.created_by for r in rows])
    creator_ids = {r.created_by for r in rows if r.created_by}
    names = (
        {u.id: u.display_name for u in db.scalars(select(User).where(User.id.in_(creator_ids)))}
        if creator_ids
        else {}
    )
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
            created_by_name=r.created_by_name
            or (names.get(r.created_by, "") if r.created_by else ""),
            created_by_oid=oid_of(oids, r.created_by),
        )
        for r in rows
    ]


def _list(db: Session, software_id: int) -> list[SoftwareEvidence]:
    return list(
        db.scalars(
            select(SoftwareEvidence)
            .where(SoftwareEvidence.software_id == software_id)
            .order_by(SoftwareEvidence.happened_on.desc(), SoftwareEvidence.id.desc())
        ).all()
    )


def _evidence(db: Session, software_id: int, evidence_id: int) -> SoftwareEvidence:
    row = db.get(SoftwareEvidence, evidence_id)
    if row is None or row.software_id != software_id:
        raise not_found()
    return row


def _check_partner(db: Session, partner_id: int | None) -> None:
    if partner_id is not None and db.get(BudgetPartner, partner_id) is None:
        raise not_found()


def _audit(
    db: Session,
    request: Request,
    user: CurrentUser,
    action: str,
    software_id: int,
    details: dict[str, Any],
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"software.{action}",
        user_id=user.user_id,
        object_type="software",
        object_id=str(software_id),
        ip=client_ip(request),
        details=details,
    )


def _type_of(data: bytes, filename: str) -> str:
    if not data:
        raise unprocessable("Die Datei ist leer.")
    content_type = detect_type(data, filename)
    if content_type is None:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Erlaubt sind PDF, Mails (.eml, .msg), PNG und JPG.",
        )
    return content_type


def _filename(request: Request) -> str:
    return unquote(request.headers.get("x-dateiname", ""))[:400]


@router.get("/{software_id}/evidence")
def list_evidence(software_id: SoftwareId, user: Reader, db: DbDep) -> list[EvidenceOut]:
    row = load_software(db, software_id)
    return _out(db, _list(db, row.id))


@router.post("/{software_id}/evidence/analyze")
async def analyze_evidence(
    request: Request, software_id: SoftwareId, user: Manager, db: DbDep
) -> AnalyzeOut:
    """Erkennt die Art der Datei und liest bei Mails Betreff und Datum; speichert nichts."""
    filename = _filename(request)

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
        load=lambda: load_software(db, software_id),
        save=analyze,
        max_bytes=FILE_MAX_MB * 1024 * 1024,
    )


@router.post("/{software_id}/evidence", status_code=status.HTTP_201_CREATED)
async def upload_evidence(
    request: Request, software_id: SoftwareId, user: Manager, db: DbDep, settings: SettingsDep
) -> list[EvidenceOut]:
    raw = request.headers.get("x-nachweis", "")
    if not raw or len(raw) > HEADER_MAX:
        raise unprocessable("Angaben fehlen.")
    try:
        body = EvidenceIn.model_validate(json.loads(unquote(raw)))
    except (ValueError, ValidationError) as exc:
        raise unprocessable("Die Angaben zum Nachweis sind unvollständig.") from exc
    filename = _filename(request)

    def load() -> Software:
        # Mit dem Löschen und anderen Uploads nacheinander
        named_lock(db, f"nachweise-software-{software_id}")
        row = load_software(db, software_id)
        _check_partner(db, body.partner_id)
        count = (
            db.scalar(
                select(func.count())
                .select_from(SoftwareEvidence)
                .where(SoftwareEvidence.software_id == row.id)
            )
            or 0
        )
        if count >= EVIDENCE_MAX:
            raise unprocessable(f"Eine Software hat höchstens {EVIDENCE_MAX} Nachweise.")
        return row

    def save(row: Software, data: bytes) -> list[EvidenceOut]:
        content_type = _type_of(data, filename)
        key = store_evidence(evidence_dir(settings), data)
        entry = SoftwareEvidence(
            software_id=row.id,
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
            created_by_name=user.display_name[:256],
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
            remove_evidence(evidence_dir(settings), key)
            raise
        return _out(db, _list(db, row.id))

    return await receive_file(
        request, db, user, load=load, save=save, max_bytes=FILE_MAX_MB * 1024 * 1024
    )


@router.put("/{software_id}/evidence/{evidence_id}")
def update_evidence(
    request: Request,
    software_id: SoftwareId,
    evidence_id: ItemId,
    body: EvidenceIn,
    user: Manager,
    db: DbDep,
) -> list[EvidenceOut]:
    row = load_software(db, software_id)
    entry = _evidence(db, row.id, evidence_id)
    _check_partner(db, body.partner_id)
    entry.kind = body.kind
    entry.title = body.title
    entry.happened_on = body.happened_on
    entry.partner_id = body.partner_id
    entry.note = body.note
    _audit(db, request, user, "nachweis_geaendert", row.id, {"nachweis": entry.id})
    db.commit()
    return _out(db, _list(db, row.id))


@router.delete("/{software_id}/evidence/{evidence_id}")
def delete_evidence(
    request: Request,
    software_id: SoftwareId,
    evidence_id: ItemId,
    user: Manager,
    db: DbDep,
    settings: SettingsDep,
) -> list[EvidenceOut]:
    row = load_software(db, software_id)
    entry = _evidence(db, row.id, evidence_id)
    key = entry.key
    db.delete(entry)
    _audit(db, request, user, "nachweis_geloescht", row.id, {"nachweis": evidence_id})
    db.commit()
    remove_evidence(evidence_dir(settings), key)
    return _out(db, _list(db, row.id))


def _file_path(settings: Settings, entry: SoftwareEvidence) -> Path:
    path = evidence_path(evidence_dir(settings), entry.key)
    if path is None or not path.is_file():
        raise not_found()
    return path


@router.get("/{software_id}/evidence/{evidence_id}/file")
def evidence_file(
    request: Request,
    software_id: SoftwareId,
    evidence_id: ItemId,
    user: Reader,
    db: DbDep,
    settings: SettingsDep,
    view: Annotated[bool, Query()] = False,
) -> FileResponse:
    """Herunterladen; mit `view` PDF und Bilder im Browser anzeigen (wie bei Tickets)."""
    row = load_software(db, software_id)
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
        raise not_found()
    _audit(db, request, user, "nachweis_geladen", row.id, {"nachweis": entry.id})
    db.commit()
    return FileResponse(
        path,
        media_type=entry.content_type if entry.content_type == PDF else "application/octet-stream",
        filename=entry.filename,
        content_disposition_type="attachment",
        headers=headers,
    )


@router.get("/{software_id}/evidence/{evidence_id}/mail")
def evidence_mail(
    request: Request,
    software_id: SoftwareId,
    evidence_id: ItemId,
    user: Reader,
    db: DbDep,
    settings: SettingsDep,
) -> MailOut:
    """Eine Mail (.eml) als Text: Kopfzeilen, Text und die Namen der Anhänge."""
    row = load_software(db, software_id)
    entry = _evidence(db, row.id, evidence_id)
    if entry.content_type != EML:
        raise not_found()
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
