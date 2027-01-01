"""API „Konten ohne Stelle“ und ihrer Arten (Einstellungen der Lizenzverwaltung).

Lesen: Lizenz-Leser, Lizenz-Verwalter und IT-Admins (Werkbank.Admin). Einordnen und die Arten
pflegen: Lizenz-Verwalter und IT-Admins. Die Werkbank schreibt nichts in Entra.
"""

from dataclasses import dataclass
from datetime import date, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID, MAX_IDS, BulkId, BulkPreview, BulkResult, Plan
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.people import oid_of, user_oids
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import XLSX_TYPE, Cell, Sheet, workbook
from werkbank.modules.licensing.accounts import (
    EDIT_ROLES,
    READ_ROLES,
    group_state,
    kinds,
    license_issue,
    refresh_accounts,
    status_of,
    suggest,
    today_local,
    without_position,
)
from werkbank.modules.licensing.api import DirectoryDep, _audit, _directory_error, line
from werkbank.modules.licensing.entra import DirectoryError
from werkbank.modules.licensing.models import (
    LicAccount,
    LicAccountEvent,
    LicAccountKind,
    LicGroupMember,
    LicPackage,
)
from werkbank.modules.responsibilities.positions import (
    PositionChoiceOut,
    PositionRefOut,
    chosen_position,
    find_positions,
    label_of,
    like_text,
    position_refs,
)

router = APIRouter(prefix="/api/licensing/accounts")

Reader = Annotated[CurrentUser, Depends(require_roles(*READ_ROLES))]
Editor = Annotated[CurrentUser, Depends(require_roles(*EDIT_ROLES))]
AccountId = Annotated[int, Path(ge=1, le=MAX_DB_ID)]
KindId = Annotated[int, Path(ge=1, le=MAX_DB_ID)]
STATUS_LABELS = {
    "offen": "offen",
    "faellig": "erneut prüfen",
    "lizenz": "Lizenz prüfen",
    "eingeordnet": "eingeordnet",
}
PATTERN_MAX = 20


class KindOut(BaseModel):
    id: int
    name: str
    patterns: list[str]
    sort: int
    # Wie viele Konten diese Art haben
    used: int


class SuggestionOut(BaseModel):
    kind_id: int
    kind_name: str


class AccountOut(BaseModel):
    id: int
    oid: str
    name: str
    upn: str
    mail: str
    enabled: bool
    first_seen: datetime
    # offen, faellig, lizenz, eingeordnet
    status: str
    packages: list[str]
    kind_id: int | None
    kind_name: str
    reason: str
    # Zuständige Stelle; sonst im Altbestand eine Person direkt
    responsible: PositionRefOut | None
    responsible_oid: str | None
    responsible_name: str
    recheck_on: date | None
    license_wanted: bool
    license_package_id: int | None
    license_package_name: str
    # ungewollt, fehlt, paket_offen oder leer
    license_issue: str
    classified_at: datetime | None
    classified_by: str
    classified_by_oid: str | None
    suggestion: SuggestionOut | None


class PackageRef(BaseModel):
    id: int
    name: str


class AccountsOut(BaseModel):
    # Letzter Abgleich mit Entra; None, solange nie gelesen
    fetched_at: datetime | None
    can_edit: bool
    counts: dict[str, int]
    kinds: list[KindOut]
    # Wählbare Pakete für „Gewollte Lizenz“; IT-Admins sehen die Seite „Pakete“ nicht
    packages: list[PackageRef]
    items: list[AccountOut]


class EventOut(BaseModel):
    at: datetime
    user_name: str
    user_oid: str | None
    text: str


def _kinds_out(db: Session) -> list[KindOut]:
    used = dict(
        db.execute(
            select(LicAccount.kind_id, func.count())
            .where(LicAccount.kind_id.is_not(None))
            .group_by(LicAccount.kind_id)
        ).all()
    )
    return [
        KindOut(
            id=row.id,
            name=row.name,
            patterns=row.patterns or [],
            sort=row.sort,
            used=used.get(row.id, 0),
        )
        for row in kinds(db)
    ]


def _packages_by_oid(db: Session) -> dict[str, list[str]]:
    result: dict[str, list[str]] = {}
    rows = db.execute(
        select(LicGroupMember.oid, LicPackage.name)
        .join(LicPackage, LicPackage.id == LicGroupMember.package_id)
        .order_by(LicPackage.sort, LicPackage.name)
    ).all()
    for oid, name in rows:
        result.setdefault(oid.lower(), []).append(name)
    return result


def _package_names(db: Session) -> dict[int, str]:
    return dict(db.execute(select(LicPackage.id, LicPackage.name)).tuples().all())


def accounts_out(
    db: Session, rows: list[LicAccount], user: CurrentUser | None = None
) -> list[AccountOut]:
    all_kinds = kinds(db)
    packs = _packages_by_oid(db)
    state = group_state(db)
    names = _package_names(db)
    today = today_local()
    oids = user_oids(db, [row.classified_by_id for row in rows])
    refs = position_refs(db, [row.responsible_position_id for row in rows], user)
    result = []
    for row in rows:
        hint = suggest(row, all_kinds) if row.kind_id is None else None
        result.append(
            AccountOut(
                id=row.id,
                oid=row.oid,
                name=row.name,
                upn=row.upn,
                mail=row.mail,
                enabled=row.enabled,
                first_seen=row.first_seen,
                status=status_of(row, today, state),
                packages=packs.get(row.oid, []),
                kind_id=row.kind_id,
                kind_name=row.kind.name if row.kind else "",
                reason=row.reason,
                responsible=refs.get(row.responsible_position_id or 0),
                responsible_oid=row.responsible_oid,
                responsible_name=row.responsible_name,
                recheck_on=row.recheck_on,
                license_wanted=row.license_wanted,
                license_package_id=row.license_package_id,
                license_package_name=names.get(row.license_package_id or 0, ""),
                license_issue=license_issue(row, state),
                classified_at=row.classified_at,
                classified_by=row.classified_by,
                classified_by_oid=oid_of(oids, row.classified_by_id),
                suggestion=SuggestionOut(kind_id=hint.id, kind_name=hint.name) if hint else None,
            )
        )
    return result


@router.get("")
def list_accounts(user: Reader, db: DbDep) -> AccountsOut:
    rows = without_position(db)
    items = accounts_out(db, rows, user)
    counts = {key: 0 for key in STATUS_LABELS}
    for item in items:
        counts[item.status] += 1
    return AccountsOut(
        fetched_at=db.scalar(select(func.max(LicAccount.last_seen))),
        can_edit=user.has_any_role(*EDIT_ROLES),
        counts=counts,
        kinds=_kinds_out(db),
        packages=[
            PackageRef(id=pack.id, name=pack.name)
            for pack in db.scalars(select(LicPackage).order_by(LicPackage.sort, LicPackage.name))
        ],
        items=items,
    )


def _account(db: Session, account_id: int) -> LicAccount:
    row = db.get(LicAccount, account_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    return row


def _locked_account(db: Session, account_id: int, seen: datetime | None) -> LicAccount:
    """Konto, bis zum Speichern gesperrt; 409, wenn es nicht mehr auf dem Stand `seen` ist."""
    row = db.get(LicAccount, account_id, with_for_update={"of": LicAccount}, populate_existing=True)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    if row.classified_at != seen:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Die Einordnung wurde inzwischen geändert. Gespeichert ist nichts, du siehst "
            "jetzt den neuen Stand.",
        )
    return row


def _open_account(db: Session, account_id: int, seen: datetime | None) -> LicAccount:
    """Konto, das (noch) keine Stelle hat; sonst 409."""
    row = _locked_account(db, account_id, seen)
    if row.id not in {item.id for item in without_position(db)}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Das Konto hat inzwischen eine Stelle, einen Platz in einem Kontingent "
            "oder einen offenen Austritt.",
        )
    return row


def _event(db: Session, row: LicAccount, user: CurrentUser, text: str) -> None:
    db.add(
        LicAccountEvent(
            account_id=row.id,
            user_name=user.display_name[:200],
            user_id=user.user_id,
            text=text[:300],
        )
    )


@router.get("/{account_id}/events")
def account_events(account_id: AccountId, user: Reader, db: DbDep) -> list[EventOut]:
    _account(db, account_id)
    rows = list(
        db.scalars(
            select(LicAccountEvent)
            .where(LicAccountEvent.account_id == account_id)
            .order_by(LicAccountEvent.at.desc(), LicAccountEvent.id.desc())
        )
    )
    oids = user_oids(db, [row.user_id for row in rows])
    return [
        EventOut(
            at=row.at, user_name=row.user_name, user_oid=oid_of(oids, row.user_id), text=row.text
        )
        for row in rows
    ]


class ClassifyIn(BaseModel):
    kind_id: int = Field(ge=1, le=MAX_DB_ID)
    reason: str = Field(min_length=3, max_length=300)
    responsible_position_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    # Nur, wer schon direkt eingetragen ist und ohne Stelle bleiben soll
    responsible_oid: str | None = Field(default=None, pattern=r"^([0-9a-fA-F-]{36})?$")
    recheck_on: date | None = None
    # Gewolltes Paket; leer: keine Lizenz
    license_package_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    # Stand, auf dem die Eingabe beruht (`classified_at`); leer: noch nicht eingeordnet
    seen: datetime | None = None

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        value = line(value)
        if len(value) < 3:
            raise ValueError("Bitte einen Grund angeben.")
        return value


def _kind(db: Session, kind_id: int) -> LicAccountKind:
    # Festhalten, damit die Art nicht gleichzeitig gelöscht wird
    kind = db.get(LicAccountKind, kind_id, with_for_update={"read": True, "key_share": True})
    if kind is None:
        raise HTTPException(status_code=422, detail="Diese Art gibt es nicht.")
    return kind


@dataclass(frozen=True)
class Responsible:
    """Zuständig: eine Stelle; im Altbestand auch noch eine Person direkt."""

    position_id: int | None = None
    oid: str | None = None
    name: str = ""
    # Für Vorschau und Verlauf
    label: str = ""


def _current(row: LicAccount, refs: dict[int, PositionRefOut]) -> Responsible:
    ref = refs.get(row.responsible_position_id or 0)
    return Responsible(
        row.responsible_position_id,
        row.responsible_oid,
        row.responsible_name,
        ref.label if ref else row.responsible_name,
    )


def _position(db: Session, position_id: int | None) -> Responsible | None:
    if position_id is None:
        return None
    row = chosen_position(db, position_id)
    return Responsible(position_id=row.id, label=label_of(row))


def _kept_person(row: LicAccount, oid: str | None) -> Responsible:
    """Person direkt: Wer schon eingetragen ist, darf bleiben; neu geht nur eine Stelle."""
    if not oid:
        return Responsible()
    if oid.lower() != row.responsible_oid:
        raise HTTPException(status_code=422, detail="Wähle als Zuständige eine Stelle.")
    return Responsible(None, row.responsible_oid, row.responsible_name, row.responsible_name)


def _wanted_package(db: Session, package_id: int | None) -> LicPackage | None:
    if package_id is None:
        return None
    # Festhalten, damit das Paket nicht gleichzeitig gelöscht wird
    pack = db.get(LicPackage, package_id, with_for_update={"read": True, "key_share": True})
    if pack is None:
        raise HTTPException(status_code=422, detail="Dieses Paket gibt es nicht.")
    return pack


def _classify(
    row: LicAccount,
    kind: LicAccountKind,
    reason: str,
    responsible: Responsible,
    recheck_on: date | None,
    pack: LicPackage | None,
    user: CurrentUser,
) -> None:
    row.kind_id = kind.id
    row.kind = kind
    row.reason = reason
    row.responsible_position_id = responsible.position_id
    row.responsible_oid, row.responsible_name = responsible.oid, responsible.name
    row.recheck_on = recheck_on
    row.license_wanted = pack is not None
    row.license_package_id = pack.id if pack else None
    row.classified_at = now_utc()
    row.classified_by = user.display_name[:200]
    row.classified_by_id = user.user_id


def _summary(
    kind: LicAccountKind, pack: LicPackage | None, recheck_on: date | None, responsible: str
) -> str:
    parts = [
        f"Eingeordnet als {kind.name}",
        f"gewollte Lizenz {pack.name}" if pack else "keine Lizenz",
    ]
    if responsible:
        parts.append(f"zuständig {responsible}")
    if recheck_on:
        parts.append(f"erneut prüfen am {recheck_on.strftime('%d.%m.%Y')}")
    return ", ".join(parts)


@router.put("/{account_id}")
def classify_account(
    request: Request, account_id: AccountId, body: ClassifyIn, user: Editor, db: DbDep
) -> AccountOut:
    # Erst Paket und Stelle, dann das Konto: gleiche Reihenfolge wie beim Löschen eines Pakets
    # und beim Zusammenführen von Stellen
    pack = _wanted_package(db, body.license_package_id)
    position = _position(db, body.responsible_position_id)
    row = _open_account(db, account_id, body.seen)
    kind = _kind(db, body.kind_id)
    if body.recheck_on is not None and body.recheck_on <= today_local():
        raise HTTPException(
            status_code=422, detail="„Erneut prüfen am“ muss in der Zukunft liegen."
        )
    responsible = position or _kept_person(row, body.responsible_oid)
    _classify(row, kind, body.reason, responsible, body.recheck_on, pack, user)
    _event(
        db,
        row,
        user,
        f"{_summary(kind, pack, body.recheck_on, responsible.label)}. Grund: {body.reason}",
    )
    _audit(db, request, user, "konto_eingeordnet", "konto", row.id, {"art": kind.name})
    db.commit()
    return accounts_out(db, [row], user)[0]


@router.delete("/{account_id}/classification")
def reopen_account(
    request: Request,
    account_id: AccountId,
    user: Editor,
    db: DbDep,
    seen: datetime | None = None,
) -> AccountOut:
    """`seen`: Stand (`classified_at`), den die Person vor sich hatte."""
    row = _locked_account(db, account_id, seen)
    if row.kind_id is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Das Konto ist schon offen."
        )
    row.kind_id = None
    row.kind = None
    row.reason = ""
    row.responsible_position_id = None
    row.responsible_oid = None
    row.responsible_name = ""
    row.recheck_on = None
    row.license_wanted = False
    row.license_package_id = None
    row.classified_at = None
    row.classified_by = ""
    row.classified_by_id = None
    _event(db, row, user, "Einordnung aufgehoben, wieder offen")
    _audit(db, request, user, "konto_wieder_offen", "konto", row.id)
    db.commit()
    return accounts_out(db, [row], user)[0]


@router.post("/refresh")
def refresh(request: Request, user: Editor, db: DbDep, directory: DirectoryDep) -> AccountsOut:
    """Konten sofort aus Entra neu lesen."""
    try:
        count = refresh_accounts(db, directory)
    except DirectoryError as exc:
        raise _directory_error(exc) from exc
    _audit(db, request, user, "konten_abgerufen", "konto", "alle", {"konten": count})
    db.commit()
    return list_accounts(user, db)


@router.get("/choices/positions")
def choose_positions(
    user: Editor,
    db: DbDep,
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[PositionChoiceOut]:
    """Stellen für „Zuständig“: Suche nach Nummer, Bezeichnung und Person."""
    return find_positions(db, like_text(q))


# --- Mehrfach ---------------------------------------------------------------------------------


class BulkClassify(BaseModel):
    ids: list[BulkId] = Field(min_length=1, max_length=MAX_IDS)
    # Feste Art für alle; leer: je Konto den Vorschlag übernehmen
    kind_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    reason: str = Field(min_length=3, max_length=300)
    license_package_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    # Für alle gleich; leer: je Konto bleibt, was dort steht
    responsible_position_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    recheck_on: date | None = None
    # Stand je Konto, auf dem die Auswahl beruht (`classified_at`); fehlt er: noch offen
    seen: dict[int, datetime | None] = Field(default_factory=dict, max_length=MAX_IDS)
    # Angezeigter Vorschlag je Konto (Art); nur ohne feste Art. Passt er nicht mehr, weil jemand
    # die Muster einer Art geändert hat, wird das Konto übersprungen
    suggested: dict[int, int | None] = Field(default_factory=dict, max_length=MAX_IDS)

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        value = line(value)
        if len(value) < 3:
            raise ValueError("Bitte einen Grund angeben.")
        return value


def _license_label(row: LicAccount, names: dict[int, str]) -> str:
    if not row.license_wanted:
        return "keine Lizenz"
    return names.get(row.license_package_id or 0) or "Paket offen"


def _bulk_plan(
    db: Session, body: BulkClassify
) -> tuple[Plan, list[LicAccount], dict[int, LicAccountKind], LicPackage | None]:
    wanted = set(body.ids)
    rows = [row for row in without_position(db) if row.id in wanted]
    if len(rows) != len(wanted):
        raise HTTPException(
            status_code=422, detail="Nicht alle Konten gibt es noch ohne Stelle. Bitte neu laden."
        )
    fixed = _kind(db, body.kind_id) if body.kind_id is not None else None
    if body.recheck_on is not None and body.recheck_on <= today_local():
        raise HTTPException(
            status_code=422, detail="„Erneut prüfen am“ muss in der Zukunft liegen."
        )
    # Schon in der Vorschau melden, wenn es die Stelle nicht gibt
    position = _position(db, body.responsible_position_id)
    refs = position_refs(db, [row.responsible_position_id for row in rows], None)
    more = bool(position or body.recheck_on)
    pack = _wanted_package(db, body.license_package_id)
    new_pack = pack.id if pack else None
    names = _package_names(db)
    all_kinds = kinds(db)
    plan = Plan()
    chosen: dict[int, LicAccountKind] = {}
    for row in rows:
        kind = fixed or suggest(row, all_kinds)
        title = row.name or row.upn
        same_license = (row.license_wanted, row.license_package_id) == (pack is not None, new_pack)
        before = "offen"
        if row.kind:
            before = f"{row.kind.name}, {_license_label(row, names)}"
        if row.classified_at != body.seen.get(row.id):
            plan.add_blocked(row.id, "inzwischen geändert")
        elif (
            fixed is None
            and row.id in body.suggested
            and body.suggested[row.id] != (kind.id if kind else None)
        ):
            plan.add_blocked(row.id, "Vorschlag inzwischen geändert")
        elif kind is None:
            plan.add_blocked(row.id, "kein Vorschlag")
        elif row.kind_id == kind.id and (fixed is None or (same_license and not more)):
            plan.same.append(row.id)
        elif fixed is None and row.kind_id is not None:
            plan.add_blocked(row.id, "schon eingeordnet")
        else:
            chosen[row.id] = kind
            after = f"{kind.name}, {pack.name if pack else 'keine Lizenz'}"
            if position:
                before += f", zuständig {_current(row, refs).label or 'niemand'}"
                after += f", zuständig {position.label}"
            if body.recheck_on:
                old = row.recheck_on.strftime("%d.%m.%Y") if row.recheck_on else "nie"
                before += f", erneut prüfen {old}"
                after += f", erneut prüfen {body.recheck_on.strftime('%d.%m.%Y')}"
            plan.add_change(row.id, title, before, after)
    return plan, rows, chosen, pack


@router.post("/bulk/preview")
def bulk_preview(body: BulkClassify, user: Editor, db: DbDep) -> BulkPreview:
    plan, rows, _, _ = _bulk_plan(db, body)
    return plan.preview(len(rows))


@router.post("/bulk/apply")
def bulk_apply(request: Request, body: BulkClassify, user: Editor, db: DbDep) -> BulkResult:
    # Erst Paket und Stelle, dann die Konten: gleiche Reihenfolge wie beim Löschen eines Pakets
    # und beim Zusammenführen von Stellen
    _wanted_package(db, body.license_package_id)
    position = _position(db, body.responsible_position_id)
    # Erst sperren, dann planen: Eine gleichzeitige Einordnung ist danach fertig und zu sehen
    db.scalars(
        select(LicAccount)
        .where(LicAccount.id.in_(body.ids))
        .order_by(LicAccount.id)
        .with_for_update(of=LicAccount)
        .execution_options(populate_existing=True)
    ).all()
    plan, rows, chosen, pack = _bulk_plan(db, body)
    refs = position_refs(db, [row.responsible_position_id for row in rows], None)
    today = today_local()
    for row in rows:
        kind = chosen.get(row.id)
        if kind is None:
            continue
        # Nicht gewählt: Zuständige und ein künftiges „Erneut prüfen am“ bleiben
        kept = row.recheck_on if row.recheck_on and row.recheck_on > today else None
        recheck = body.recheck_on or kept
        responsible = position or _current(row, refs)
        _classify(row, kind, body.reason, responsible, recheck, pack, user)
        _event(
            db,
            row,
            user,
            f"{_summary(kind, pack, recheck, responsible.label)} (mehrfach). Grund: {body.reason}",
        )
    details = {
        "konten": len(chosen),
        "arten": sorted({kind.id for kind in chosen.values()}),
        "paket": pack.id if pack else None,
    }
    _audit(db, request, user, "konten_mehrfach_eingeordnet", "konto", 0, details)
    db.commit()
    return plan.result()


# --- Export -----------------------------------------------------------------------------------


def _wanted_label(item: AccountOut) -> str:
    return item.license_package_name or ("ja, Paket offen" if item.license_wanted else "keine")


class ExportIn(BaseModel):
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)


@router.post("/export")
def export_accounts(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    rows = without_position(db)
    if body.ids is not None:
        wanted = set(body.ids)
        rows = [row for row in rows if row.id in wanted]
    items = accounts_out(db, rows)
    table: list[list[Cell]] = [
        [
            "Name",
            "Anmeldename",
            "Aktiv",
            "Stand",
            "Art",
            "Vorschlag",
            "Grund",
            "Zuständig",
            "Zuständige Stelle",
            "Erneut prüfen am",
            "Gewollte Lizenz",
            "Lizenzgruppen",
        ]
    ]
    for item in items:
        table.append(
            [
                item.name or None,
                item.upn or None,
                "ja" if item.enabled else "nein",
                STATUS_LABELS[item.status],
                item.kind_name or None,
                item.suggestion.kind_name if item.suggestion else None,
                item.reason or None,
                (item.responsible.person or "unbesetzt")
                if item.responsible
                else item.responsible_name or None,
                item.responsible.label if item.responsible else None,
                item.recheck_on,
                _wanted_label(item) if item.kind_id else None,
                ", ".join(item.packages) or None,
            ]
        )
    _audit(db, request, user, "konten_exportiert", "konto", 0, {"konten": len(items)})
    db.commit()
    return Response(
        content=workbook([Sheet(name="Konten ohne Stelle", rows=table)]),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="konten-ohne-stelle.xlsx"'},
    )


# --- Arten (Einstellungen) --------------------------------------------------------------------


class KindIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    patterns: list[str] = Field(default_factory=list, max_length=PATTERN_MAX)
    sort: int = Field(default=0, ge=0, le=100000)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = line(value)
        if len(value) < 2:
            raise ValueError("Bitte einen Namen angeben.")
        return value

    @field_validator("patterns")
    @classmethod
    def clean_patterns(cls, value: list[str]) -> list[str]:
        result: list[str] = []
        for pattern in value:
            clean = line(pattern).lower()
            if not clean:
                continue
            if len(clean) > 60 or clean.replace("*", "").replace("?", "") == "":
                raise ValueError(f"Ungültiges Muster: „{clean[:60]}“")
            if clean not in result:
                result.append(clean)
        return result


@router.get("/kinds")
def list_kinds(user: Reader, db: DbDep) -> list[KindOut]:
    return _kinds_out(db)


def _name_taken(db: Session, name: str, own: int | None = None) -> None:
    query = select(LicAccountKind.id).where(func.lower(LicAccountKind.name) == name.lower())
    if own is not None:
        query = query.where(LicAccountKind.id != own)
    if db.scalar(query) is not None:
        raise HTTPException(status_code=409, detail="Eine Art mit diesem Namen gibt es schon.")


@router.post("/kinds", status_code=status.HTTP_201_CREATED)
def create_kind(request: Request, body: KindIn, user: Editor, db: DbDep) -> list[KindOut]:
    _name_taken(db, body.name)
    row = LicAccountKind(name=body.name, patterns=body.patterns, sort=body.sort)
    db.add(row)
    db.flush()
    _audit(db, request, user, "kontoart_angelegt", "kontoart", row.id, {"name": body.name})
    db.commit()
    return _kinds_out(db)


@router.put("/kinds/{kind_id}")
def update_kind(
    request: Request, kind_id: KindId, body: KindIn, user: Editor, db: DbDep
) -> list[KindOut]:
    row = db.get(LicAccountKind, kind_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    _name_taken(db, body.name, kind_id)
    row.name = body.name
    row.patterns = body.patterns
    row.sort = body.sort
    _audit(db, request, user, "kontoart_geaendert", "kontoart", row.id, {"name": body.name})
    db.commit()
    return _kinds_out(db)


@router.delete("/kinds/{kind_id}")
def delete_kind(request: Request, kind_id: KindId, user: Editor, db: DbDep) -> list[KindOut]:
    row = db.get(LicAccountKind, kind_id, with_for_update=True)
    if row is None:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    used = db.scalar(select(func.count()).where(LicAccount.kind_id == kind_id)) or 0
    if used:
        raise HTTPException(
            status_code=409,
            detail=f"Die Art ist an {used} Konten vergeben. Ordne sie zuerst anders ein.",
        )
    db.delete(row)
    _audit(db, request, user, "kontoart_geloescht", "kontoart", kind_id, {"name": row.name})
    db.commit()
    return _kinds_out(db)
