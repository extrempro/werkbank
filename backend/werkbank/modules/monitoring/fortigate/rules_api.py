"""IT-Monitoring, FortiGate, Regelwerk: Übersicht, offene Punkte, Zuständige, Frist, Ausnahmen.

Lesen mit „FortiGate lesen“, entscheiden mit „FortiGate bearbeiten“. Die Werkbank ändert nichts
an den Firewalls; behoben wird dort, der nächste Abruf räumt die Liste auf.
"""

import uuid
from datetime import date, datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from pydantic import AfterValidator, BaseModel, Field, StringConstraints, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.admin_settings import client_ip
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.models import User
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import download, table
from werkbank.modules.monitoring.fortigate.models import FgRuleState
from werkbank.modules.monitoring.fortigate.rulebook import has_hidden
from werkbank.modules.monitoring.fortigate.rulestate import (
    KEPT,
    OK,
    STATUS_LABELS,
    Entry,
    drop_kept,
    entries,
    local_today,
    overview,
    people,
    remember,
)

router = APIRouter(prefix="/api/monitoring/fortigate/rules")
MODULE = "monitoring"
RULES_LINK = "/monitoring/fortigate/regelwerk/punkte"
BULK = "fortigate.regelwerk"
# So viele Policies nennt ein Audit-Eintrag; die Gesamtzahl steht daneben
AUDIT_KEYS = 500

ReaderUser = Annotated[CurrentUser, Depends(require_roles(Role.FORTIGATE_READER))]
EditorUser = Annotated[CurrentUser, Depends(require_roles(Role.FORTIGATE_EDITOR))]

KEY_PATTERN = r"^\d{1,9}:\d{1,10}$"
Key = Annotated[str, StringConstraints(pattern=KEY_PATTERN)]
KeyPath = Annotated[str, Path(pattern=KEY_PATTERN)]
Version = Annotated[str, StringConstraints(max_length=64)]


def _clean_reason(value: str) -> str:
    """Grund in einer Zeile, ohne unsichtbare Zeichen. Er muss danach noch etwas sagen."""
    text = "".join(char for char in " ".join(value.split()) if not has_hidden(char)).strip()
    if len(text) < 3:
        raise ValueError("Bitte gib einen Grund an.")
    return text


Reason = Annotated[str, StringConstraints(max_length=300), AfterValidator(_clean_reason)]
Months = Literal[0, 6, 12]
# Fristen liegen in einem überschaubaren Zeitraum; fängt Tippfehler beim Jahr ab
DUE_MAX = timedelta(days=5 * 366)

GONE = "Diesen Eintrag gibt es nicht mehr. Bitte lade die Seite neu."
CHANGED = "Die Policy hat sich geändert, seit du die Seite geladen hast. Bitte lade sie neu."
KEPT_ALREADY = "Der Eintrag ist schon bewusst so gelassen. Bitte lade die Seite neu."


def _audit(
    db: Session,
    user: CurrentUser,
    ip: str | None,
    action: str,
    object_id: str,
    details: dict[str, Any],
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"fortigate.regelwerk_{action}",
        user_id=user.user_id,
        object_type="fortigate_policy",
        object_id=object_id,
        ip=ip,
        details=details,
    )


@router.get("")
def get_rules(user: ReaderUser, db: DbDep) -> dict[str, Any]:
    """Zahlen je Gerät und alle Einträge mit offenen Punkten oder Ausnahme."""
    data = overview(db, now_utc())
    data["can_edit"] = user.has_any_role(Role.FORTIGATE_EDITOR)
    # Für den Filter „mir zugewiesen“
    account = db.get(User, user.user_id)
    data["me"] = account.entra_oid.lower() if account else ""
    return data


class PersonOut(BaseModel):
    oid: str
    name: str


def _assignable(db: Session) -> dict[str, User]:
    """Wer zuständig sein kann: alle, die das Regelwerk sehen dürfen."""
    found = db.scalars(select(User).where(User.last_roles.contains([Role.FORTIGATE_READER])))
    return {user.entra_oid.lower(): user for user in found if user.entra_oid}


@router.get("/people")
def get_people(user: EditorUser, db: DbDep) -> list[PersonOut]:
    return sorted(
        (PersonOut(oid=oid, name=entry.display_name) for oid, entry in _assignable(db).items()),
        key=lambda entry: entry.name.casefold(),
    )


# --- Einzelner Eintrag ---------------------------------------------------------------------


def _locked(db: Session, keys: list[str]) -> list[Entry]:
    """Einträge mit offenen Punkten, für die Änderung gesperrt, in der Reihenfolge der Seite."""
    wanted = set(keys)
    return [
        entry
        for entry in entries(db, now_utc(), lock=True)
        if entry.key in wanted and entry.status != OK and entry.row is not None
    ]


def _one(db: Session, key: str) -> tuple[Entry, FgRuleState]:
    found = _locked(db, [key])
    if not found or found[0].row is None:
        raise HTTPException(status_code=404, detail=GONE)
    return found[0], found[0].row


def _check_due(value: date | None) -> None:
    if value is None:
        return
    today = local_today(now_utc())
    if not today <= value <= today + DUE_MAX:
        raise HTTPException(
            status_code=422,
            detail="Die Frist muss ab heute und in den nächsten fünf Jahren liegen.",
        )


def _owner(db: Session, oid: str) -> User | None:
    if not oid:
        return None
    found = _assignable(db).get(oid.lower())
    if found is None:
        raise HTTPException(status_code=422, detail="Diese Person darf FortiGate nicht sehen.")
    return found


class AssignIn(BaseModel):
    # Objekt-ID; leer: niemand
    owner_oid: str = Field(default="", max_length=64)
    due_on: date | None = None


def _set_owner(row: FgRuleState, owner: User | None, now: datetime, by: uuid.UUID) -> bool:
    if row.owner_id == (owner.id if owner else None):
        return False
    row.owner_id = owner.id if owner else None
    remember(row, "zustaendig", now, by, str(owner.id) if owner else "")
    return True


def _set_due(row: FgRuleState, due: date | None, now: datetime, by: uuid.UUID) -> bool:
    if row.due_on == due:
        return False
    row.due_on = due
    remember(row, "frist", now, by, due.isoformat() if due else "")
    return True


@router.put("/entries/{key}")
def assign(
    request: Request, key: KeyPath, body: AssignIn, user: EditorUser, db: DbDep
) -> dict[str, str]:
    """Wer kümmert sich bis wann?"""
    entry, row = _one(db, key)
    if entry.status == KEPT:
        raise HTTPException(status_code=409, detail=KEPT_ALREADY)
    now = now_utc()
    if body.due_on != row.due_on:
        # Eine verstrichene Frist darf stehen bleiben, wenn sich nur die Person ändert
        _check_due(body.due_on)
    unchanged = row.owner_id is not None and _same_person(db, row.owner_id, body.owner_oid)
    changed = False if unchanged else _set_owner(row, _owner(db, body.owner_oid), now, user.user_id)
    changed = _set_due(row, body.due_on, now, user.user_id) or changed
    if changed:
        _audit(
            db,
            user,
            client_ip(request),
            "zugewiesen",
            key,
            {
                "geraet": entry.device.device.name,
                "zustaendig": body.owner_oid.lower(),
                "frist": body.due_on.isoformat() if body.due_on else "",
            },
        )
    db.commit()
    return {"key": key}


def _same_person(db: Session, user_id: uuid.UUID, oid: str) -> bool:
    current = db.get(User, user_id)
    return current is not None and (current.entra_oid or "").lower() == oid.lower()


class KeepIn(BaseModel):
    reason: Reason
    # 6 oder 12 Monate; 0: unbegrenzt
    months: Months = 12
    # `version` des Eintrags aus der Liste: Die Ausnahme gilt nur für die gesehene Fassung
    version: Version


def _keep(
    entry: Entry, row: FgRuleState, reason: str, months: int, now: datetime, by: uuid.UUID
) -> None:
    row.kept_reason = reason
    row.kept_digest = entry.digest
    row.kept_codes = entry.check.codes
    row.kept_until = local_today(now) + timedelta(days=round(months * 30.44)) if months else None
    row.kept_by = by
    row.kept_at = now
    # Entschieden: Es gibt nichts mehr zu tun
    row.owner_id = None
    row.due_on = None
    remember(row, "gelassen", now, by, reason)


@router.post("/entries/{key}/keep")
def keep(
    request: Request, key: KeyPath, body: KeepIn, user: EditorUser, db: DbDep
) -> dict[str, str]:
    """Bewusst so lassen, bis zur Frist oder bis sich die Policy ändert."""
    entry, row = _one(db, key)
    if entry.status == KEPT:
        raise HTTPException(status_code=409, detail=KEPT_ALREADY)
    if entry.version != body.version:
        raise HTTPException(status_code=409, detail=CHANGED)
    _keep(entry, row, body.reason, body.months, now_utc(), user.user_id)
    _audit(
        db,
        user,
        client_ip(request),
        "ausnahme_angelegt",
        key,
        {
            "geraet": entry.device.device.name,
            "regeln": entry.check.codes,
            "monate": body.months or "unbegrenzt",
        },
    )
    db.commit()
    return {"key": key}


@router.delete("/entries/{key}/keep")
def reopen(request: Request, key: KeyPath, user: EditorUser, db: DbDep) -> dict[str, str]:
    entry, row = _one(db, key)
    if entry.status != KEPT:
        raise HTTPException(
            status_code=409, detail="Der Eintrag ist schon offen. Bitte lade die Seite neu."
        )
    drop_kept(row)
    remember(row, "wieder_offen", now_utc(), user.user_id)
    _audit(
        db,
        user,
        client_ip(request),
        "ausnahme_aufgehoben",
        key,
        {"geraet": entry.device.device.name},
    )
    db.commit()
    return {"key": key}


# --- Mehrere Einträge ----------------------------------------------------------------------


class RulesBulk(BaseModel):
    keys: list[Key] = Field(min_length=1, max_length=MAX_IDS)
    field: Literal["owner", "due", "keep"]
    # Objekt-ID (leer: niemand), Datum JJJJ-MM-TT (leer: keine Frist) oder Grund
    value: str = Field(default="", max_length=300)
    months: Months = 12
    # Nur für „Bewusst so lassen“: `version` je Eintrag aus der Liste
    versions: dict[Key, Version] = Field(default={}, max_length=MAX_IDS)

    @model_validator(mode="after")
    def _check(self) -> RulesBulk:
        if self.field == "due" and self.value:
            try:
                date.fromisoformat(self.value)
            except ValueError as error:
                raise ValueError("Bitte gib ein Datum an.") from error
        if self.field == "keep":
            self.value = _clean_reason(self.value)
        return self


def _plan(db: Session, body: RulesBulk) -> tuple[Plan, list[Entry], User | None, date | None]:
    """Folgen je Eintrag. Die Zahl im Plan ist der Platz in der Liste der Einträge."""
    owner = _owner(db, body.value) if body.field == "owner" else None
    due = date.fromisoformat(body.value) if body.field == "due" and body.value else None
    _check_due(due)
    found = _locked(db, body.keys)
    rows = [entry.row for entry in found if entry.row is not None]
    persons = people(db, rows) if body.field == "owner" else {}
    plan = Plan()
    gone = len(set(body.keys)) - len(found)
    for index in range(gone):
        plan.add_blocked(-index - 1, "nicht mehr offen")
    for index, entry in enumerate(found):
        row = entry.row
        if row is None or entry.status == KEPT:
            plan.add_blocked(index, "schon bewusst so gelassen")
            continue
        title = f"{entry.device.device.name} · {entry.title}"[:120]
        if body.field == "owner":
            if row.owner_id == (owner.id if owner else None):
                plan.same.append(index)
                continue
            before = persons.get(str(row.owner_id)) if row.owner_id else None
            plan.add_change(
                index,
                title,
                before.name if before else "niemand",
                owner.display_name if owner else "niemand",
            )
        elif body.field == "due":
            if row.due_on == due:
                plan.same.append(index)
                continue
            plan.add_change(
                index,
                title,
                f"{row.due_on:%d.%m.%Y}" if row.due_on else "keine Frist",
                f"{due:%d.%m.%Y}" if due else "keine Frist",
            )
        elif body.versions.get(entry.key) != entry.version:
            plan.add_blocked(index, "seit dem Laden der Seite geändert")
        else:
            plan.add_change(index, title, STATUS_LABELS[entry.status], STATUS_LABELS[KEPT])
    return plan, found, owner, due


@router.post("/bulk/preview")
def bulk_preview(body: RulesBulk, user: EditorUser, db: DbDep) -> BulkPreview:
    """Was die Mehrfachaktion bewirken würde, ohne etwas zu ändern."""
    plan = _plan(db, body)[0]
    return plan.preview(len(set(body.keys)))


@router.post("/bulk/apply")
def bulk_apply(
    request: Request, body: RulesBulk, user: EditorUser, db: DbDep, settings: SettingsDep
) -> BulkResult:
    plan = _plan(db, body)[0]
    return run_bulk(db, settings, BULK, user, body, client_ip(request), plan)


@register_bulk(BULK, RulesBulk, ("Eintrag", "Einträge"), RULES_LINK, (Role.FORTIGATE_EDITOR,))
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: RulesBulk, ip: str | None
) -> BulkResult:
    plan, found, owner, due = _plan(db, body)
    now = now_utc()
    for index in plan.change:
        entry = found[index]
        if entry.row is None:
            continue
        if body.field == "owner":
            _set_owner(entry.row, owner, now, user.user_id)
        elif body.field == "due":
            _set_due(entry.row, due, now, user.user_id)
        else:
            _keep(entry, entry.row, body.value, body.months, now, user.user_id)
    if plan.change:
        details: dict[str, Any] = {
            "feld": {"owner": "Zuständig", "due": "Frist", "keep": "Bewusst so lassen"}[body.field],
            "eintraege": len(plan.change),
            "policies": [found[index].key for index in plan.change[:AUDIT_KEYS]],
        }
        if body.field == "keep":
            details["monate"] = body.months or "unbegrenzt"
            codes = {code for index in plan.change for code in found[index].check.codes}
            details["regeln"] = sorted(codes)
        else:
            details["zustaendig" if body.field == "owner" else "frist"] = body.value.lower()
        _audit(db, user, ip, "mehrfach", "mehrere", details)
    result = plan.result()
    db.commit()
    return result


# --- Excel ---------------------------------------------------------------------------------


class ExportIn(BaseModel):
    """Einträge in der Reihenfolge der Liste (Treffer des Filters oder Auswahl)."""

    keys: list[Key] = Field(max_length=MAX_IDS)


@router.post("/export.xlsx")
def export(request: Request, body: ExportIn, user: ReaderUser, db: DbDep) -> Response:
    rows = {row["key"]: row for row in overview(db, now_utc())["rows"]}
    lines: list[list[Any]] = [
        [
            "Gerät",
            "Policy-ID",
            "Policy",
            "Gruppe",
            "Stand",
            "Offene Punkte",
            "Seit",
            "Zuständig",
            "Frist",
            "Grund der Ausnahme",
            "Ausnahme bis",
        ]
    ]
    for key in dict.fromkeys(body.keys):
        row = rows.get(key)
        if row is None:
            continue
        kept = row["kept"] or {}
        lines.append(
            [
                row["device"],
                row["policy_id"] or "",
                row["title"],
                row["group"],
                STATUS_LABELS[row["status"]],
                "\n".join(f"{i['title']}: {i['actual']} → {i['target']}" for i in row["issues"]),
                f"{row['since']:%d.%m.%Y}" if row["since"] else "",
                row["owner"]["name"] if row["owner"] else "",
                f"{row['due_on']:%d.%m.%Y}" if row["due_on"] else "",
                kept.get("reason", ""),
                (f"{kept['until']:%d.%m.%Y}" if kept["until"] else "unbegrenzt") if kept else "",
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="fortigate.export",
        user_id=user.user_id,
        object_type="export",
        object_id="regelwerk",
        ip=client_ip(request),
        details={"zeilen": len(lines) - 1},
    )
    db.commit()
    return download([table("Regelwerk", lines)], "fortigate-regelwerk.xlsx")
