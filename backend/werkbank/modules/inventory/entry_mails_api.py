"""Mails zu Eintritten: Einstellungen, Freigabe der Doku-Seiten, Vorschau und Versand.

Eine Seite gibt frei, wer sie bearbeiten UND Vorlagen pflegen darf (``Bestand.Editor``). Danach
sehen den freigegebenen Text auch Rollen, die Vorlagen oder Eintritte sehen, ohne Recht an der
Seite; das steht vor der Freigabe im Fenster.
"""

import base64
import difflib
import html as html_lib
import re
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from itertools import zip_longest
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.app_settings import set_setting
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.mail_layout import MailBrand, load_mail_brand
from werkbank.core.ratelimit import RateLimiter
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.validation import plain_line
from werkbank.modules.doku.access import (
    LEVEL,
    RightsResolver,
    can_edit,
    load_access,
    space_pages,
    visible_page,
)
from werkbank.modules.doku.collab import reset_page
from werkbank.modules.doku.export.document import (
    PLACEHOLDERS,
    ExportTooLargeError,
    Options,
    Source,
    build,
)
from werkbank.modules.doku.export.mail import to_mail
from werkbank.modules.doku.models import ROLE_READ, DokuPage, DokuSpace, DokuVersion
from werkbank.modules.doku.service import snapshot
from werkbank.modules.inventory.api import Editor, ObjectId, _audit
from werkbank.modules.inventory.entries import ENTRY_CANCELLED, log
from werkbank.modules.inventory.entries_api import Decider, Lookup, _load
from werkbank.modules.inventory.entry_mails import (
    FIRST_FOOTER,
    LEAD_FOOTER,
    LONG_WORDS,
    MIME_MAX,
    RUNNING,
    SENT,
    SETTINGS_KEY,
    UNCLEAR,
    EntryMailError,
    Letter,
    MailPlan,
    MailSettings,
    Sender,
    Transport,
    build_message,
    compose,
    deliver,
    draw_files,
    fill,
    free_text,
    has_secret,
    lead_letter,
    lead_missing,
    load_mail_settings,
    load_sender,
    mail_blocked,
    mail_pages,
    page_html,
    placeholders,
    plan_problem,
    read_plan,
    send_first,
    send_lead,
    space_name,
    steps_of,
    stuck,
    too_large,
    unknown_placeholders,
    values_of,
)
from werkbank.modules.inventory.exits_api import INVENTORY, LICENSES
from werkbank.modules.inventory.models import (
    InventoryEntry,
    InventoryEntryTemplate,
    InventoryMailPage,
)
from werkbank.modules.tickets.access import AccessDep as TicketAccessDep
from werkbank.modules.tickets.mailbox import mime_bytes
from werkbank.modules.tickets.models import TicketArea
from werkbank.modules.tools.html_preview import PAGE, preview_policy

router = APIRouter(prefix="/api/inventory/entry-mails")

Reader = Annotated[CurrentUser, Depends(require_roles(*INVENTORY, *LICENSES))]
PageId = uuid.UUID

# Vorschauen je Person und Minute; mit PDF im Anhang kostet jede etwas Rechenzeit
PREVIEWS_PER_MINUTE = 60
_limiter = RateLimiter()
CHANGES_MAX = 60
CHANGE_CHARS = 300
# So viel zeigt eine einzelne Änderung höchstens
CHANGE_CHARS_MAX = 3000
# Längere Unterschiede vergleicht die Werkbank nur Zeile für Zeile
COMPARE_LINES_MAX = 2000
LINKS_MAX = 60
VERSION_NAME = "Für Mails freigegeben"

SAMPLE = {
    "Vorname": "Mika",
    "Nachname": "Muster",
    "Mailadresse": "mika.muster@example.com",
    "Erster Tag": "01.02.2027",
    "Führungskraft": "Toni Beispiel",
}


def get_transport() -> Transport:
    """In Tests ersetzbar."""
    return deliver


TransportDep = Annotated[Transport, Depends(get_transport)]


def _conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=409, detail=detail)


def _invalid(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)


@contextmanager
def _mail_errors() -> Iterator[None]:
    try:
        yield
    except (EntryMailError, ExportTooLargeError) as exc:
        raise _conflict(str(exc)) from exc


def _limit(user: CurrentUser) -> None:
    if not _limiter.hit(str(user.user_id), PREVIEWS_PER_MINUTE).allowed:
        raise HTTPException(status_code=429, detail="Das waren viele Vorschauen. Warte kurz.")


# --- Rahmen der Vorschau ------------------------------------------------------------------


@router.get("/rahmen", response_class=HTMLResponse)
def preview_frame(user: Reader) -> HTMLResponse:
    """Leere, abgeschottete Seite für die Vorschau (wie im HTML-Editor), ohne Internet."""
    return HTMLResponse(
        PAGE,
        headers={
            "Content-Security-Policy": preview_policy(False),
            "Referrer-Policy": "no-referrer",
        },
    )


def _with_pictures(letter: Letter, html: str, brand: MailBrand) -> str:
    """Bilder direkt in die Seite. Nur ganze Bildadressen: Text enthält nie ein ``"``."""
    for cid, picture in letter.pictures.items():
        data = base64.b64encode(picture.data).decode()
        html = html.replace(f'src="cid:{cid}"', f'src="data:{picture.content_type};base64,{data}"')
    if brand.logo_png:
        logo = base64.b64encode(brand.logo_png).decode()
        html = html.replace('src="cid:logo"', f'src="data:image/png;base64,{logo}"')
    return html


def _preview_sender(db: Session, settings: Settings, footer: str) -> tuple[Sender, str]:
    """Absender für die Vorschau; fehlt er noch, zeigt sie die Mail trotzdem."""
    try:
        return load_sender(db, settings, load_mail_settings(db), footer), ""
    except EntryMailError as exc:
        name = load_mail_brand(db).name
        return Sender(name, "", name, "", footer), str(exc)


class MailPreviewOut(BaseModel):
    subject: str
    sender: str
    html: str
    files: list[str]
    words: int
    long: bool
    # Bleibt in der Mail draußen, je Seite
    left_out: list[str]
    # So viele Seiten fehlen, weil sie nicht freigegeben sind
    missing: int
    # Warum diese Mail so nicht verschickt werden könnte (leer: sie kann)
    problem: str


class LinkOut(BaseModel):
    text: str
    url: str


def _links(letter: Letter) -> list[LinkOut]:
    """Wohin die Links wirklich führen, jeder nur einmal; gekürzt wird erst beim Aufrufer."""
    found = re.findall(r'<a href="([^"]*)">(.*?)</a>', letter.html, re.DOTALL)
    pairs = {(html_lib.unescape(re.sub(r"<[^>]*>", "", x)), html_lib.unescape(u)) for u, x in found}
    return [LinkOut(text=text[:200], url=url[:500]) for text, url in sorted(pairs)]


def _preview(db: Session, settings: Settings, letter: Letter, footer: str) -> MailPreviewOut:
    sender, problem = _preview_sender(db, settings, footer)
    brand = load_mail_brand(db)
    db.commit()  # die PDFs entstehen ohne Datenbankverbindung
    try:
        draw_files(letter, brand)
        message, _ = build_message(letter, sender, brand, "vorschau@example.com", "")
        if len(mime_bytes(message)) > MIME_MAX:
            problem = too_large()
    except EntryMailError as exc:
        problem = str(exc)
    if letter.missing and not letter.text:
        problem = "Die Mail ist leer: Keine ihrer Seiten ist freigegeben."
    html = page_html(letter, sender, brand, "logo" if brand.logo_png else None)
    # Dasselbe Bild kann oft vorkommen; hier steht es jedes Mal in voller Größe
    shown = sum(
        len(picture.data) * html.count(f'src="cid:{cid}"')
        for cid, picture in letter.pictures.items()
    )
    if shown > MIME_MAX:
        letter.pictures = {}  # zu groß zum Verschicken, dann auch zum Zeigen
    return MailPreviewOut(
        subject=letter.subject,
        sender=f"{sender.name} <{sender.address}>" if sender.address else sender.name,
        html=_with_pictures(letter, html, brand),
        files=[name for name, _ in letter.documents],
        words=letter.words,
        long=letter.words > LONG_WORDS,
        left_out=letter.left_out,
        missing=letter.missing,
        problem=problem,
    )


# --- Einstellungen ------------------------------------------------------------------------


class ChoiceOut(BaseModel):
    id: int
    name: str


class AreaChoiceOut(ChoiceOut):
    sender: str
    mailbox: str
    signature: str


class PageStateOut(BaseModel):
    id: uuid.UUID
    title: str
    # offen: nicht freigegeben, frei, geaendert: seit der Freigabe geändert
    state: Literal["offen", "frei", "geaendert"]
    approved_at: datetime | None
    approved_by: str
    templates: list[str]
    # Darf diese Person die Seite öffnen?
    readable: bool


class SettingsOut(BaseModel):
    space_id: int | None
    space: str
    area_id: int | None
    # Aktueller Absender und was ihm fehlt
    sender: str
    signature: str
    problem: str
    lead_subject: str
    lead_body: str
    spaces: list[ChoiceOut]
    areas: list[AreaChoiceOut]
    pages: list[PageStateOut]
    placeholders: list[str]


class SettingsIn(BaseModel):
    space_id: int | None = Field(default=None, ge=1, le=2_147_483_647)
    area_id: int | None = Field(default=None, ge=1, le=2_147_483_647)
    lead_subject: str = Field(min_length=1, max_length=150)
    lead_body: str = Field(min_length=1, max_length=4000)

    @field_validator("lead_subject")
    @classmethod
    def subject(cls, value: str) -> str:
        return plain_line(value, required=True)

    @field_validator("lead_body")
    @classmethod
    def body(cls, value: str) -> str:
        text = free_text(value, 4000)
        if not text:
            raise ValueError("Bitte gib einen Text ein.")
        return text


def _used_in(db: Session) -> dict[uuid.UUID, list[str]]:
    """Seite → Namen der Vorlagen, in deren Mail sie steht."""
    result: dict[uuid.UUID, list[str]] = {}
    for row in db.scalars(select(InventoryEntryTemplate).order_by(InventoryEntryTemplate.name)):
        plan = read_plan(row.mail)
        for part in plan.parts if plan else []:
            if part.page_id is not None:
                result.setdefault(part.page_id, []).append(row.name)
    return result


def page_states(db: Session, user: CurrentUser, space_id: int | None) -> list[PageStateOut]:
    """Seiten des Arbeitsbereichs: freigegebene immer, andere nur mit Leserecht in der Doku."""
    if space_id is None:
        return []
    approved = mail_pages(db, space_id)
    pages = space_pages(db, space_id)
    resolver = RightsResolver(db, load_access(db, user), pages)
    used = _used_in(db)
    result = []
    for page in pages:
        readable = LEVEL[resolver.role(page)] >= LEVEL[ROLE_READ]
        mine = approved.get(page.id)
        if mine is None and not readable:
            continue
        result.append(
            PageStateOut(
                id=page.id,
                title=mine.title if mine else page.title,
                state="offen" if mine is None else "geaendert" if mine.changed else "frei",
                approved_at=mine.approved_at if mine else None,
                approved_by=mine.approved_by if mine else "",
                templates=used.get(page.id, []),
                readable=readable,
            )
        )
    return sorted(result, key=lambda row: row.title.casefold())


def _spaces(db: Session, user: CurrentUser) -> list[ChoiceOut]:
    mine = load_access(db, user)
    rows = db.scalars(
        select(DokuSpace)
        .where(DokuSpace.id.in_(list(mine.spaces)), DokuSpace.archived.is_(False))
        .order_by(func.lower(DokuSpace.name))
    )
    return [ChoiceOut(id=row.id, name=row.name) for row in rows]


def _areas(db: Session, access: TicketAccessDep) -> list[AreaChoiceOut]:
    """Bereiche, aus deren Postfach diese Person ohnehin schreiben darf."""
    rows = db.scalars(
        select(TicketArea)
        .where(TicketArea.active.is_(True), TicketArea.mailbox != "")
        .order_by(TicketArea.name)
    )
    return [
        AreaChoiceOut(
            id=row.id,
            name=row.name,
            sender=row.sender_name or row.name,
            mailbox=row.mailbox,
            signature=row.signature,
        )
        for row in rows
        if access.can_edit(row.id)
    ]


def _settings_out(
    db: Session, settings: Settings, user: CurrentUser, access: TicketAccessDep
) -> SettingsOut:
    config = load_mail_settings(db)
    sender, problem = _preview_sender(db, settings, FIRST_FOOTER)
    return SettingsOut(
        space_id=config.space_id,
        space=space_name(db, config.space_id),
        area_id=config.area_id,
        sender=f"{sender.name} <{sender.address}>" if sender.address else "",
        signature=sender.signature,
        problem=problem,
        lead_subject=config.lead_subject,
        lead_body=config.lead_body,
        spaces=_spaces(db, user),
        areas=_areas(db, access),
        pages=page_states(db, user, config.space_id),
        placeholders=list(PLACEHOLDERS),
    )


@router.get("/settings")
def read_settings(
    user: Editor, access: TicketAccessDep, db: DbDep, settings: SettingsDep
) -> SettingsOut:
    return _settings_out(db, settings, user, access)


@router.put("/settings")
def save_settings(
    request: Request,
    body: SettingsIn,
    user: Editor,
    access: TicketAccessDep,
    db: DbDep,
    settings: SettingsDep,
) -> SettingsOut:
    before = load_mail_settings(db)
    # Was schon eingestellt ist, darf bleiben, auch ohne eigenes Recht daran
    if body.space_id not in {None, before.space_id, *(row.id for row in _spaces(db, user))}:
        raise _invalid("Diesen Arbeitsbereich gibt es nicht oder du bist dort nicht Mitglied.")
    if (
        before.space_id not in (None, body.space_id)
        and db.scalar(
            select(DokuSpace.id).where(
                DokuSpace.id == before.space_id, DokuSpace.archived.is_(False)
            )
        )
        and before.space_id not in {row.id for row in _spaces(db, user)}
    ):
        # Sonst fehlten alle Seiten in allen Mails, und nur andere könnten es zurückstellen
        raise _invalid("Den Arbeitsbereich wechselt nur, wer im bisherigen Mitglied ist.")
    if body.area_id not in {None, before.area_id, *(row.id for row in _areas(db, access))}:
        raise _invalid("Aus diesem Ticket-Bereich darfst du keine Mails verschicken.")
    if problem := _text_problem(body.lead_subject, body.lead_body):
        raise _invalid(problem)
    set_setting(
        db,
        SETTINGS_KEY,
        {
            "space_id": body.space_id,
            "area_id": body.area_id,
            "lead_subject": body.lead_subject,
            "lead_body": body.lead_body,
        },
        user.user_id,
    )
    _audit(
        db,
        request,
        user,
        "eintrittsmail_einstellungen",
        "einstellung",
        SETTINGS_KEY,
        {"arbeitsbereich": body.space_id, "ticket_bereich": body.area_id},
    )
    db.commit()
    return _settings_out(db, settings, user, access)


def _text_problem(*texts: str) -> str:
    if any(has_secret(text) for text in texts):
        return "Das sieht nach Zugangsdaten aus. Sie gehören in keine Mail."
    unknown = [name for text in texts for name in unknown_placeholders(text)]
    return f"Diesen Platzhalter gibt es nicht: {{{unknown[0]}}}" if unknown else ""


class LeadPreviewIn(BaseModel):
    subject: str = Field(max_length=150)
    body: str = Field(max_length=4000)


@router.post("/lead-preview")
def preview_lead(
    body: LeadPreviewIn, user: Editor, db: DbDep, settings: SettingsDep
) -> MailPreviewOut:
    _limit(user)
    sample = InventoryEntry(
        first_name=SAMPLE["Vorname"],
        last_name=SAMPLE["Nachname"],
        first_day=datetime(2027, 2, 1).date(),
        lead_name=SAMPLE["Führungskraft"],
        person_upn=SAMPLE["Mailadresse"],
    )
    config = MailSettings(lead_subject=body.subject, lead_body=free_text(body.body, 4000))
    out = _preview(db, settings, lead_letter(sample, config), LEAD_FOOTER)
    out.problem = _text_problem(body.subject, body.body) or out.problem
    return out


# --- Freigabe an der Seite ------------------------------------------------------------------


class ChangeOut(BaseModel):
    kind: Literal["weg", "neu"]
    text: str


class PageApprovalOut(BaseModel):
    # Die Seite steht im Arbeitsbereich für die Mails; sonst ist der Rest leer
    in_mails: bool
    state: Literal["offen", "frei", "geaendert"] = "offen"
    approved_at: datetime | None = None
    approved_by: str = ""
    templates: list[str] = []
    can_approve: bool = False


class ApprovalPreviewOut(BaseModel):
    revision: int
    preview: MailPreviewOut
    # Zeilen, die seit der letzten Freigabe weggefallen oder dazugekommen sind
    changes: list[ChangeOut]
    more_changes: bool
    more_links: bool
    links: list[LinkOut]
    unknown: list[str]
    # Anscheinend Zugangsdaten: So lässt sich die Seite nicht freigeben
    secret: bool


class ApproveIn(BaseModel):
    # Stand, den die Person vor sich hatte
    revision: int = Field(ge=1)


DokuUser = Annotated[CurrentUser, Depends(require_roles(Role.DOKU_USER, Role.DOKU_ADMIN))]


def _approval(db: Session, user: CurrentUser, page: DokuPage, role: str) -> PageApprovalOut:
    config = load_mail_settings(db)
    if config.space_id != page.space_id:
        return PageApprovalOut(in_mails=False)
    mine = mail_pages(db, config.space_id, [page.id]).get(page.id)
    return PageApprovalOut(
        in_mails=True,
        state="offen" if mine is None else "geaendert" if mine.changed else "frei",
        approved_at=mine.approved_at if mine else None,
        approved_by=mine.approved_by if mine else "",
        templates=_used_in(db).get(page.id, []),
        can_approve=can_edit(role) and user.has_any_role(Role.INVENTORY_EDITOR),
    )


@router.get("/pages/{page_id}")
def read_approval(page_id: PageId, user: DokuUser, db: DbDep) -> PageApprovalOut:
    page, role = visible_page(db, load_access(db, user), page_id)
    return _approval(db, user, page, role)


def _approvable(db: Session, user: CurrentUser, page_id: uuid.UUID) -> DokuPage:
    page, _ = visible_page(db, load_access(db, user), page_id, write=True)
    if load_mail_settings(db).space_id != page.space_id:
        raise _conflict("Diese Seite steht nicht im Arbeitsbereich für die Mails.")
    return page


def _plain(db: Session, page_id: uuid.UUID, title: str, content: dict[str, object]) -> str:
    source = Source(page_id, title, content, now_utc())
    # Platzhalter bleiben als Text stehen, damit der Vergleich sie zeigt
    options = Options(fill={name: f"{{{name}}}" for name in PLACEHOLDERS})
    return to_mail(build(db, title, [source], options)).text


def _same_start(one: str, two: str) -> int:
    """So viele Zeichen am Anfang sind gleich."""
    pairs = enumerate(zip(one, two, strict=False))
    return next((at for at, (a, b) in pairs if a != b), min(len(one), len(two)))


def _changed_lines(before: list[str], after: list[str]) -> Iterator[tuple[list[str], list[str]]]:
    """Geänderte Abschnitte. Viele gleiche Zeilen dürfen den Vergleich nicht aufhalten."""
    start = next((at for at, (a, b) in enumerate(zip(before, after, strict=False)) if a != b), None)
    if start is None:
        start = min(len(before), len(after))
    before, after = before[start:], after[start:]
    if len(before) + len(after) > COMPARE_LINES_MAX:
        yield before, after
        return
    for kind, one, one_end, two, two_end in difflib.SequenceMatcher(
        None, before, after
    ).get_opcodes():
        if kind != "equal":
            yield before[one:one_end], after[two:two_end]


def _changes(old: str, new: str) -> list[ChangeOut]:
    """Geänderte Zeilen, bei Paaren nur die Stelle, die sich unterscheidet."""
    result: list[ChangeOut] = []
    before, after = old.split("\n"), new.split("\n")
    for one, two in _changed_lines(before, after):
        for gone, added in zip_longest(one, two, fillvalue=""):
            start = _same_start(gone, added)
            tail = _same_start(gone[start:][::-1], added[start:][::-1])
            result.append(ChangeOut(kind="weg", text=_excerpt(gone, start, len(gone) - tail)))
            result.append(ChangeOut(kind="neu", text=_excerpt(added, start, len(added) - tail)))
    return [row for row in result if row.text.strip()]


def _excerpt(text: str, start: int, end: int) -> str:
    """Lange Zeilen nur rund um die Abweichung, Gekürztes mit „…“."""
    if len(text) <= CHANGE_CHARS:
        return text
    first = max(min(start - 60, len(text) - CHANGE_CHARS), 0)
    last = max(first + CHANGE_CHARS, end + 60)
    if last - first > CHANGE_CHARS_MAX:
        last = first + CHANGE_CHARS_MAX
        return f"{'… ' if first else ''}{text[first:last]} … (geht weiter, siehe Vorschau)"
    return f"{'… ' if first else ''}{text[first:last]}{' …' if last < len(text) else ''}"


@router.get("/pages/{page_id}/preview")
def preview_page(
    page_id: PageId, user: Editor, db: DbDep, settings: SettingsDep
) -> ApprovalPreviewOut:
    """Was jetzt freigegeben würde, mit allem, was sich seit der letzten Freigabe geändert hat."""
    _limit(user)
    page = _approvable(db, user, page_id)
    # Offene Eingaben von der gemeinsamen Bearbeitung zuerst speichern
    reset_page(page.id, persist=True)
    db.refresh(page)
    with _mail_errors():
        text = _plain(db, page.id, page.title, page.content)
        title = fill(page.title, SAMPLE)
        source = Source(page.id, title, page.content, page.updated_at)
        document = build(db, title, [source], Options(fill=SAMPLE))
    before = db.scalar(
        select(DokuVersion)
        .join(InventoryMailPage, InventoryMailPage.version_id == DokuVersion.id)
        .where(InventoryMailPage.page_id == page.id)
    )
    changes = _changes(_plain(db, page.id, before.title, before.content), text) if before else []
    part = to_mail(document)
    letter = Letter(
        subject=load_subject(db),
        html=part.html,
        text=part.text,
        pictures=part.pictures,
        left_out=[*document.left_out, *(["Ein Diagramm"] if document.diagrams else [])],
    )
    revision = page.revision
    links = _links(letter)
    return ApprovalPreviewOut(
        revision=revision,
        preview=_preview(db, settings, letter, FIRST_FOOTER),
        changes=changes[:CHANGES_MAX],
        more_changes=len(changes) > CHANGES_MAX,
        # Auch bekannte, die stehen bleiben, etwa in Code oder halb fett geschrieben
        unknown=list(dict.fromkeys([*unknown_placeholders(text), *placeholders(letter.text)])),
        links=links[:LINKS_MAX],
        more_links=len(links) > LINKS_MAX,
        secret=has_secret(text),
    )


def load_subject(db: Session) -> str:
    for row in db.scalars(select(InventoryEntryTemplate).order_by(InventoryEntryTemplate.id)):
        plan = read_plan(row.mail)
        if plan:
            return plan.subject
    return "Deine IT zum Start"


@router.post("/pages/{page_id}/approve")
def approve_page(
    request: Request, page_id: PageId, body: ApproveIn, user: Editor, db: DbDep
) -> PageApprovalOut:
    """Gibt genau den gezeigten Stand frei. Er wird eine benannte Version und bleibt damit."""
    page = _approvable(db, user, page_id)
    db.refresh(page, with_for_update=True)
    if page.revision != body.revision:
        raise _conflict("Die Seite hat sich inzwischen geändert. Sieh dir die Vorschau neu an.")
    with _mail_errors():
        text = _plain(db, page.id, page.title, page.content)
    if has_secret(text):
        raise _invalid("Auf der Seite stehen anscheinend Zugangsdaten. Sie gehören in keine Mail.")
    access = load_access(db, user)
    version = snapshot(db, page, name=VERSION_NAME, authors=page.editors or access.name)
    db.flush()
    row = db.get(InventoryMailPage, page.id)
    if row is None:
        row = InventoryMailPage(page_id=page.id)
        db.add(row)
    row.version_id = version.id
    row.approved_at = now_utc()
    row.approved_by_oid, row.approved_by_name = access.oid, access.name
    _audit(
        db,
        request,
        user,
        "mailseite_freigegeben",
        "seite",
        str(page.id),
        {"version": version.id},
    )
    db.commit()
    return read_approval(page_id, user, db)


@router.post("/pages/{page_id}/withdraw")
def withdraw_page(request: Request, page_id: PageId, user: Editor, db: DbDep) -> PageApprovalOut:
    """Die Seite fehlt danach in jeder Mail, die noch nicht verschickt ist."""
    page = _approvable(db, user, page_id)
    row = db.get(InventoryMailPage, page.id)
    if row is None:
        raise _conflict("Die Seite ist nicht freigegeben.")
    db.delete(row)
    _audit(db, request, user, "mailseite_zurueckgezogen", "seite", str(page.id))
    db.commit()
    return read_approval(page_id, user, db)


# --- Mail einer Vorlage ---------------------------------------------------------------------


class TemplateMailOut(BaseModel):
    template: str
    # Aufgaben, an die sich ein Teil binden lässt
    steps: list[dict[str, str]]
    mail: MailPlan | None
    space: str
    pages: list[PageStateOut]
    placeholders: list[str]


class TemplateMailIn(BaseModel):
    # None: keine Mail am ersten Tag
    mail: MailPlan | None


class PreviewIn(BaseModel):
    mail: MailPlan
    # Kennungen der Aufgaben, die die Beispielperson hat
    steps: list[str] = Field(default=[], max_length=60)


def _template(db: Session, template_id: int, *, lock: bool = False) -> InventoryEntryTemplate:
    row = db.get(InventoryEntryTemplate, template_id, with_for_update=lock)
    if row is None:
        raise HTTPException(status_code=404, detail="Diese Vorlage gibt es nicht mehr.")
    return row


def _template_out(db: Session, user: CurrentUser, row: InventoryEntryTemplate) -> TemplateMailOut:
    space_id = load_mail_settings(db).space_id
    return TemplateMailOut(
        template=row.name,
        steps=[
            {"id": str(step["id"]), "title": str(step["title"])}
            for step in row.steps
            if step.get("kind") not in ("konto", "stelle")
        ],
        mail=read_plan(row.mail),
        space=space_name(db, space_id),
        pages=page_states(db, user, space_id),
        placeholders=list(PLACEHOLDERS),
    )


@router.get("/templates/{template_id}")
def read_template_mail(template_id: ObjectId, user: Editor, db: DbDep) -> TemplateMailOut:
    return _template_out(db, user, _template(db, template_id))


@router.put("/templates/{template_id}")
def save_template_mail(
    request: Request, template_id: ObjectId, body: TemplateMailIn, user: Editor, db: DbDep
) -> TemplateMailOut:
    """Gilt für neue Eintritte; laufende behalten ihre Zusammenstellung."""
    row = _template(db, template_id, lock=True)
    if body.mail is not None:
        if problem := plan_problem(body.mail):
            raise _invalid(problem)
        old = read_plan(row.mail)
        known = {part.page_id for part in old.parts} if old else set()
        approved = mail_pages(db, load_mail_settings(db).space_id)
        for part in body.mail.parts:
            if part.page_id and part.page_id not in known and part.page_id not in approved:
                raise _invalid("Eine Seite ist noch nicht für Mails freigegeben.")
    row.mail = body.mail.model_dump(mode="json") if body.mail else {}
    _audit(
        db,
        request,
        user,
        "eintrittsvorlage_mail",
        "eintrittsvorlage",
        row.id,
        {"teile": len(body.mail.parts) if body.mail else 0},
    )
    db.commit()
    return _template_out(db, user, row)


@router.post("/preview")
def preview_template(
    body: PreviewIn, user: Editor, db: DbDep, settings: SettingsDep
) -> MailPreviewOut:
    _limit(user)
    space_id = load_mail_settings(db).space_id
    with _mail_errors():
        letter = compose(db, body.mail, SAMPLE, set(body.steps), space_id)
    out = _preview(db, settings, letter, FIRST_FOOTER)
    out.problem = plan_problem(body.mail) or out.problem
    return out


# --- Mail eines Eintritts -------------------------------------------------------------------


class EntryMailOut(BaseModel):
    """Vorschau oder, wenn verschickt, der Text zum Nachlesen."""

    sent_text: str
    preview: MailPreviewOut | None


@router.get("/entries/{entry_id}")
def read_entry_mail(
    entry_id: ObjectId, user: Reader, db: DbDep, settings: SettingsDep
) -> EntryMailOut:
    _limit(user)
    entry = _load(db, entry_id, user)
    plan = read_plan(entry.mail)
    if plan is None:
        raise HTTPException(status_code=404, detail="Zu diesem Eintritt gehört keine Mail.")
    if entry.mail_state == SENT:
        return EntryMailOut(sent_text=entry.mail_text, preview=None)
    space_id = load_mail_settings(db).space_id
    with _mail_errors():
        letter = compose(db, plan, values_of(entry, ""), steps_of(entry), space_id)
    return EntryMailOut(sent_text="", preview=_preview(db, settings, letter, FIRST_FOOTER))


@router.get("/entries/{entry_id}/lead")
def read_lead_mail(
    entry_id: ObjectId, user: Decider, db: DbDep, settings: SettingsDep
) -> MailPreviewOut:
    entry = _load(db, entry_id, user)
    letter = lead_letter(entry, load_mail_settings(db))
    return _preview(db, settings, letter, LEAD_FOOTER)


class SendIn(BaseModel):
    # Auch ohne Seiten, die nicht freigegeben sind
    incomplete: bool = False


@router.post("/entries/{entry_id}/send")
def send_entry_mail(
    request: Request,
    entry_id: ObjectId,
    body: SendIn,
    user: Decider,
    db: DbDep,
    settings: SettingsDep,
    lookup: Lookup,
    transport: TransportDep,
) -> None:
    """„Jetzt senden“, etwa nach einem Fehler; vor dem ersten Tag geht nichts."""
    entry = _load(db, entry_id, user)
    if problem := mail_blocked(entry, now_utc()):
        raise _conflict(problem)
    _audit(db, request, user, "eintritt_mail_von_hand", "eintritt", entry.id)
    db.commit()
    if error := send_first(db, settings, entry_id, lookup, transport, incomplete=body.incomplete):
        raise _conflict(error)


@router.post("/entries/{entry_id}/lead")
def send_lead_mail(
    request: Request,
    entry_id: ObjectId,
    user: Decider,
    db: DbDep,
    settings: SettingsDep,
    lookup: Lookup,
    transport: TransportDep,
) -> None:
    """Info an die Führungskraft, wenn wirklich alles bereitsteht."""
    entry = _load(db, entry_id, user)
    db.refresh(entry, with_for_update=True)
    if entry.state == ENTRY_CANCELLED:
        raise _conflict("Der Eintritt ist abgesagt.")
    if entry.lead_oid is None:
        raise _conflict("Am Eintritt steht keine Führungskraft.")
    now = now_utc()
    if entry.lead_state == SENT:
        raise _conflict("Die Info ist schon verschickt.")
    if entry.lead_state == RUNNING and not stuck(entry.lead_state, entry.lead_mail_at, now):
        raise _conflict("Die Info wird gerade verschickt.")
    if missing := lead_missing(db, entry):
        raise _conflict(f"Es fehlt noch: {', '.join(missing)}.")
    try:
        result, error = send_lead(db, settings, entry, lookup, transport, now)
    except EntryMailError as exc:
        raise _conflict(str(exc)) from exc
    entry = _load(db, entry_id, user)
    if result == SENT:
        log(db, entry, user, "Info an die Führungskraft verschickt")
        _audit(db, request, user, "eintritt_info_fuehrungskraft", "eintritt", entry.id)
    elif result == UNCLEAR:
        log(db, entry, user, "Info an die Führungskraft: unklar, ob sie angekommen ist")
        _audit(db, request, user, "eintritt_info_fuehrungskraft_unklar", "eintritt", entry.id)
    db.commit()
    if error:
        raise _conflict(error)
