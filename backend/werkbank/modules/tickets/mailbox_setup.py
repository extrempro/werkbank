"""Postfächer der Ticket-Bereiche freigeben (spec.md 8e, „Assistent für neue Bereiche“).

Die App „Werkbank Tickets“ darf in Exchange Online nur die Postfächer lesen und daraus senden,
die Mitglied einer Gruppe sind (RBAC für Anwendungen, docs/entra-setup.md 4b). Ein neues
Ticket-Postfach braucht deshalb nur die Mitgliedschaft in dieser Gruppe.

Die Werkbank bekommt dafür bewusst **keine** Rechte in Exchange: Sie erzeugt die PowerShell-Befehle
(Postfach in die Gruppe aufnehmen, beim Wechsel das alte herausnehmen, Zugriff prüfen), die eine
Person mit Exchange-Rechten selbst ausführt. Alle Werte stehen als PowerShell-Text in einfachen
Anführungszeichen, Anführungszeichen darin werden verdoppelt (auch die typografischen, die
PowerShell ebenfalls als Anführungszeichen liest), Steuerzeichen fallen weg.

Den Namen der Gruppe pflegt die Ticket-Verwaltung (`app_settings`, Schlüssel
``tickets.postfach_gruppe``). Ob es ein Postfach gibt, fragt die Werkbank über die Collector-App ab
(Personensuche); ob die App es erreicht, prüft „Verbindung prüfen“ mit einem Abruf des Posteingangs.
"""

import re
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.app_settings import get_setting, set_setting
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.people import PeopleError, PeopleFinder, get_people_finder
from werkbank.modules.tickets.access import AccessDep, TicketAccess, forbidden
from werkbank.modules.tickets.api import actor
from werkbank.modules.tickets.mailbox import (
    InboxCounts,
    MailboxError,
    check_mailbox,
    new_http,
    open_mailbox,
)
from werkbank.modules.tickets.models import TicketArea
from werkbank.modules.tickets.service import protocol
from werkbank.modules.tickets.settings_api import AreaId

router = APIRouter(prefix="/api/tickets/settings")

GROUP_KEY = "tickets.postfach_gruppe"
GROUP_PLACEHOLDER = "<Name der Gruppe der Ticket-Postfächer>"
APP_PLACEHOLDER = "<Anwendungs-ID der App „Werkbank Tickets“>"
# PowerShell liest neben ' auch die typografischen einfachen Anführungszeichen U+2018 bis U+201B
_PS_QUOTES = ("'", "\u2018", "\u2019", "\u201a", "\u201b")
_CONTROL = re.compile(r"[\x00-\x1f\x7f\u2028\u2029]")
_EMAIL = re.compile(r"^[^@\s/?#]{1,64}@[A-Za-z0-9.-]{1,253}$")


def ps_text(value: str) -> str:
    """Wert als PowerShell-Text in einfachen Anführungszeichen."""
    clean = _CONTROL.sub("", value)
    for quote in _PS_QUOTES:
        clean = clean.replace(quote, quote * 2)
    return f"'{clean}'"


def comment(value: str) -> str:
    """Text für eine Kommentarzeile (ohne Zeilenumbrüche)."""
    return _CONTROL.sub(" ", value).strip()


def mailbox_script(
    *, group: str, app_id: str, mailbox: str, previous: str = "", area_name: str = ""
) -> str:
    """PowerShell für Exchange Online: Postfach freigeben, altes entfernen, Zugriff prüfen."""
    group_value = ps_text(group) if group else ps_text(GROUP_PLACEHOLDER)
    app_value = ps_text(app_id) if app_id else ps_text(APP_PLACEHOLDER)
    title = f" „{comment(area_name)}“" if area_name else ""
    lines = [
        f"# Werkbank: Postfach für den Ticket-Bereich{title} freigeben",
        "# Ausführen mit einem Konto, das in Exchange Online Gruppen ändern darf.",
        "Connect-ExchangeOnline",
        "",
        "# Postfach in die Gruppe der Ticket-Postfächer aufnehmen",
        f"Add-DistributionGroupMember -Identity {group_value} -Member {ps_text(mailbox)}",
    ]
    if previous and previous.lower() != mailbox.lower():
        lines += [
            "",
            "# Bisheriges Postfach des Bereichs aus der Gruppe nehmen",
            f"Remove-DistributionGroupMember -Identity {group_value} "
            f"-Member {ps_text(previous)} -Confirm:$false",
        ]
    lines += [
        "",
        "# Prüfen: „InScope“ muss True sein. Exchange übernimmt neue Mitglieder nach einer Weile.",
        f"Test-ServicePrincipalAuthorization -Identity {app_value} -Resource {ps_text(mailbox)}",
        "",
    ]
    return "\n".join(lines)


def _manager(access: TicketAccess) -> None:
    if not access.manager:
        raise forbidden("Das macht nur die Ticket-Verwaltung.")


def _group(db: Session) -> str:
    value = get_setting(db, GROUP_KEY, {})
    return str(value.get("group") or "") if isinstance(value, dict) else ""


def _valid_mailbox(address: str) -> str:
    address = address.strip()
    if not _EMAIL.match(address):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Das ist keine gültige Adresse eines Postfachs.",
        )
    return address


# --- Einstellung: Gruppe der Ticket-Postfächer ----------------------------------------------


class MailboxSetupOut(BaseModel):
    group: str
    # Anwendungs-ID der App „Werkbank Tickets“ (leer: nicht eingerichtet)
    app_id: str


class MailboxSetupIn(BaseModel):
    group: str = Field(default="", max_length=256)

    @field_validator("group")
    @classmethod
    def _clean(cls, value: str) -> str:
        value = value.strip()
        if _CONTROL.search(value):
            raise ValueError("Der Name darf keine Zeilenumbrüche oder Steuerzeichen enthalten.")
        return value


@router.get("/mailbox-setup")
def read_mailbox_setup(access: AccessDep, db: DbDep, settings: SettingsDep) -> MailboxSetupOut:
    """Gruppe der Ticket-Postfächer und Anwendungs-ID (nur Ticket-Verwaltung)."""
    _manager(access)
    return MailboxSetupOut(group=_group(db), app_id=settings.tickets_mail_client_id)


@router.put("/mailbox-setup")
def save_mailbox_setup(
    body: MailboxSetupIn, access: AccessDep, db: DbDep, settings: SettingsDep
) -> MailboxSetupOut:
    _manager(access)
    if body.group != _group(db):
        set_setting(db, GROUP_KEY, {"group": body.group}, access.user.user_id)
        protocol(db, actor(access), "postfach_gruppe_geaendert", details={"gruppe": body.group})
        db.commit()
    return MailboxSetupOut(group=_group(db), app_id=settings.tickets_mail_client_id)


# --- Postfach nachschlagen und Befehle -------------------------------------------------------


class LookupOut(BaseModel):
    # vorhanden, fehlt oder unbekannt (Entra nicht erreichbar oder nicht eingerichtet)
    status: str
    name: str = ""
    # Bereich, der dieses Postfach schon nutzt
    used_by: str = ""


@router.get("/mailbox-lookup")
def lookup_mailbox(
    access: AccessDep,
    db: DbDep,
    finder: Annotated[PeopleFinder, Depends(get_people_finder)],
    address: Annotated[str, Query(max_length=320)],
) -> LookupOut:
    """Gibt es das Postfach in Entra? Freigegebene Postfächer sind dort Konten (ohne Anmeldung)."""
    _manager(access)
    address = _valid_mailbox(address)
    used_by = db.scalar(
        select(TicketArea.name).where(func.lower(TicketArea.mailbox) == address.lower())
    )
    try:
        people = finder(address)
    except PeopleError:
        return LookupOut(status="unbekannt", used_by=used_by or "")
    wanted = address.lower()
    for person in people:
        if wanted in (person.mail.lower(), person.upn.lower()):
            return LookupOut(status="vorhanden", name=person.name, used_by=used_by or "")
    return LookupOut(status="fehlt", used_by=used_by or "")


class ScriptIn(BaseModel):
    mailbox: str = Field(max_length=320)
    area_name: str = Field(default="", max_length=80)


class ScriptOut(BaseModel):
    script: str
    # Hinweise, wenn Werte fehlen und im Skript Platzhalter stehen
    group_missing: bool
    app_missing: bool
    previous: str = ""


def _script_out(
    db: Session, settings: Settings, mailbox: str, previous: str, area_name: str
) -> ScriptOut:
    group = _group(db)
    return ScriptOut(
        script=mailbox_script(
            group=group,
            app_id=settings.tickets_mail_client_id,
            mailbox=mailbox,
            previous=previous,
            area_name=area_name,
        ),
        group_missing=not group,
        app_missing=not settings.tickets_mail_client_id,
        previous=previous,
    )


@router.post("/mailbox-script")
def new_mailbox_script(
    body: ScriptIn, access: AccessDep, db: DbDep, settings: SettingsDep
) -> ScriptOut:
    """Befehle für ein Postfach, bevor der Bereich angelegt ist (Assistent)."""
    _manager(access)
    return _script_out(db, settings, _valid_mailbox(body.mailbox), "", body.area_name)


def _area(db: Session, area_id: int) -> TicketArea:
    area = db.get(TicketArea, area_id)
    if area is None:
        raise HTTPException(status_code=404, detail="Diesen Bereich gibt es nicht.")
    return area


@router.get("/areas/{area_id}/mailbox-script")
def area_mailbox_script(
    area_id: AreaId, access: AccessDep, db: DbDep, settings: SettingsDep
) -> ScriptOut:
    """Befehle für das Postfach eines Bereichs; nach einem Wechsel auch zum Entfernen des alten
    (nicht, wenn ein anderer Bereich das alte Postfach noch nutzt)."""
    _manager(access)
    area = _area(db, area_id)
    if not area.mailbox:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Der Bereich hat kein Postfach."
        )
    previous = area.mailbox_previous or ""
    if previous and db.scalar(
        select(TicketArea.id).where(func.lower(TicketArea.mailbox) == previous.lower())
    ):
        previous = ""
    return _script_out(db, settings, area.mailbox, previous, area.name)


class CheckOut(BaseModel):
    ok: bool
    error: str
    checked_at: str
    # Mails im Posteingang und davon vor „Mails ab“ (None: unbekannt)
    inbox_total: int | None = None
    inbox_older: int | None = None
    mail_since: datetime | None = None


@router.post("/areas/{area_id}/mailbox-check")
def check_area_mailbox(
    area_id: AreaId, access: AccessDep, db: DbDep, settings: SettingsDep
) -> CheckOut:
    """Erreicht die App das Postfach? Ruft den Posteingang einmal ab (nur lesen)."""
    area = _area(db, area_id)
    if not (access.manager or area.id in access.admin_areas):
        raise forbidden("Das macht die Ticket-Verwaltung oder die Bereichsverwaltung.")
    if not area.mailbox:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Der Bereich hat kein Postfach."
        )
    error = ""
    counts = InboxCounts(None, None)
    try:
        check_mailbox(area.mailbox)
        with new_http() as http:
            counts = open_mailbox(settings, http).counts(area.mailbox, area.mail_since)
    except MailboxError as exc:
        error = str(exc)[:500] or "Das Postfach ist nicht erreichbar."
    area.mailbox_error = error
    area.mailbox_checked_at = now_utc()
    db.commit()
    return CheckOut(
        ok=not error,
        error=error,
        checked_at=area.mailbox_checked_at.isoformat(),
        inbox_total=counts.total,
        inbox_older=counts.older,
        mail_since=area.mail_since,
    )
