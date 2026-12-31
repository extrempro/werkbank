"""Import und Export: Listen aus „Netz“ und „Racks & Kabel“ als CSV, in beide Richtungen.

Exportiert wird, was die Person lesen darf; importiert nur, was sie auch auf den Seiten ändern
dürfte (importer.py). Hochgeladene Dateien werden nicht gespeichert: Die Oberfläche schickt sie
beim Übernehmen noch einmal mit.
"""

import base64
import binascii
from time import monotonic
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import Engine
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from werkbank.core.admin_settings import client_ip
from werkbank.core.audit import write_audit
from werkbank.core.bodylimit import too_large
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.locks import LOCK_NOT_AVAILABLE
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.uploads import receive_file
from werkbank.modules.exchange.csvfile import (
    FILES_MAX,
    TOTAL_MAX_BYTES,
    CsvError,
    CsvFile,
    read_csv,
    unpack,
    write_csv,
    write_zip,
)
from werkbank.modules.exchange.importer import TABLES, Outcome, Source, run_import
from werkbank.modules.exchange.netbox import PLACES_MAX
from werkbank.modules.exchange.netbox_api import may_fetch_nets, may_fetch_racks, may_fetch_zones
from werkbank.modules.exchange.racks import room_path
from werkbank.modules.exchange.tables import ID_COLUMN, Context, Scope, Table
from werkbank.modules.monitoring.admin import netbox_config
from werkbank.modules.network.areas import OwnAreaRef, access_of
from werkbank.modules.network.ips import ID_MAX
from werkbank.modules.network.responsible import Ref, department_names
from werkbank.modules.network.sites import site_names
from werkbank.modules.network.subnets import READ_ROLES
from werkbank.modules.racks.common import RACK_ROLES, DbId, rack_access, room_refs

MODULE = "austausch"
router = APIRouter(prefix="/api/austausch")
Reader = Annotated[CurrentUser, Depends(require_roles(*READ_ROLES, *RACK_ROLES))]
# Dateien als Base64 (ein Drittel mehr), dazu je Zeile ein Fingerabdruck
BODY_MAX_BYTES = TOTAL_MAX_BYTES * 4 // 3 + 2 * 1024 * 1024
# Warten auf eine Sperre abgelaufen, gegenseitig blockiert
BUSY_STATES = {LOCK_NOT_AVAILABLE, "40P01"}
BUSY = "Gerade wird dort viel geändert. Bitte gleich noch einmal versuchen."
# Abgebrochene Vorschauen erst ab dieser Dauer ins Audit-Log
LOGGED_SECONDS = 1
# Dateiname im Export
FILE_NAMES = {table.key: f"{table.file or table.key}.csv" for table in TABLES}


class ColumnOut(BaseModel):
    name: str
    help: str
    required: bool
    # Nur zum Nachlesen, wird beim Import übergangen
    info: bool


class TableOut(BaseModel):
    key: str
    title: str
    file: str
    columns: list[ColumnOut]
    # Wirkt die Auswahl nach Bereich und Standort?
    scoped: bool
    can_import: bool


class ExchangeOut(BaseModel):
    tables: list[TableOut]
    areas: list[Ref]
    sites: list[Ref]
    # Bereiche, in die neue Einträge kommen dürfen
    own_areas: list[OwnAreaRef]
    # Abteilungen, die für neue Einträge zuständig sein können
    departments: list[Ref]
    # Verbindung zu NetBox eingerichtet und die Person darf etwas davon pflegen
    netbox: bool
    # Racks und Geräte bzw. Netze und IP-Adressen
    netbox_racks: bool
    netbox_nets: bool
    netbox_dns: bool
    # Warum „Aus NetBox holen“ fehlt; leer, wenn es geht. Ohne Recht steht nie etwas über die
    # Verbindung da
    netbox_missing: Literal["", "recht", "verbindung"]


def _refs(names: dict[int, str]) -> list[Ref]:
    return [Ref(id=key, name=name) for key, name in names.items()]


def _readable(user: CurrentUser) -> list[Table]:
    return [table for table in TABLES if user.has_any_role(*table.readers)]


@router.get("")
def overview(request: Request, user: Reader, db: DbDep, settings: SettingsDep) -> ExchangeOut:
    ctx = Context(db=db, request=request, user=user)
    netz, racks = access_of(db, user), rack_access(db, user)
    may = {
        **(netz.choices() if user.has_any_role(*READ_ROLES) else {}),
        **(racks.choices() if user.has_any_role(*RACK_ROLES) else {}),
    }
    fetch_racks, fetch_nets = may_fetch_racks(db, user), may_fetch_nets(db, user)
    fetch_zones = may_fetch_zones(user)
    may_fetch = fetch_racks or fetch_nets or fetch_zones
    connected = netbox_config(db, settings) is not None
    missing: Literal["", "recht", "verbindung"] = "" if connected else "verbindung"
    if not may_fetch:
        missing = "recht"
    return ExchangeOut(
        tables=[
            TableOut(
                key=table.key,
                title=table.title,
                file=FILE_NAMES[table.key],
                columns=[
                    ColumnOut(
                        name=column.name,
                        help=column.help,
                        required=column.required,
                        info=column.info,
                    )
                    for column in table.columns
                    if column.name not in table.hidden(ctx)
                ],
                scoped=table.scoped,
                can_import=table.may_import(ctx),
            )
            for table in _readable(user)
        ],
        areas=_refs(netz.areas),
        sites=_refs(site_names(db)),
        own_areas=netz.own_areas({key: name for key, name in netz.areas.items() if key in may}),
        departments=_refs(department_names(db)),
        netbox=may_fetch and connected,
        netbox_racks=fetch_racks,
        netbox_nets=fetch_nets,
        netbox_dns=fetch_zones,
        netbox_missing=missing,
    )


# --- Export -----------------------------------------------------------------------------------


class ExportIn(BaseModel):
    tables: list[Annotated[str, Field(max_length=40)]] = Field(min_length=1, max_length=len(TABLES))
    area_id: DbId | None = None
    site_id: DbId | None = None
    # Nur die Kopfzeilen
    template: bool = False


def _export(ctx: Context, table: Table, scope: Scope, template: bool) -> list[list[str]]:
    hidden = table.hidden(ctx)
    names = [column.name for column in table.columns if column.name not in hidden]
    rows = [[ID_COLUMN, *names]]
    if template:
        return rows
    chosen = table.in_scope(ctx, scope)
    for entry_id, values in table.load(ctx, None).items():
        if chosen is None or entry_id in chosen:
            rows.append([table.ident(entry_id), *(values[name] for name in names)])
    return rows


@router.post("/export")
def export(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    wanted = [table for table in _readable(user) if table.key in body.tables]
    if len(wanted) != len(set(body.tables)):
        raise HTTPException(status_code=403, detail="Eine dieser Listen darfst du nicht lesen.")
    ctx = Context(db=db, request=request, user=user)
    scope = Scope(area_id=body.area_id, site_id=body.site_id)
    files: dict[str, bytes] = {}
    counts: dict[str, int] = {}
    for table in wanted:
        ctx.cache.clear()
        rows = _export(ctx, table, scope, body.template)
        files[FILE_NAMES[table.key]] = write_csv(rows)
        counts[table.key] = len(rows) - 1
    if not body.template:
        details: dict[str, object] = {
            "listen": counts,
            "bereich": body.area_id,
            "standort": body.site_id,
        }
        _audit(db, request, user, "austausch.exportiert", details)
        db.commit()
    name, data = next(iter(files.items()))
    kind = "text/csv; charset=utf-8"
    if len(files) > 1:
        name = "vorlagen.zip" if body.template else f"werkbank-{now_utc():%Y-%m-%d}.zip"
        data, kind = write_zip(files), "application/zip"
    return Response(
        content=data,
        media_type=kind,
        headers={
            "Content-Disposition": f'attachment; filename="{name}"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


def _audit(
    db: Session, request: Request, user: CurrentUser, action: str, details: dict[str, object]
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=action,
        user_id=user.user_id,
        object_type="austausch",
        object_id="mehrere",
        ip=client_ip(request),
        details=details,
    )


# --- Import -----------------------------------------------------------------------------------


class FileIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    # Inhalt als Base64
    data: str = Field(max_length=BODY_MAX_BYTES)


class ImportIn(BaseModel):
    files: list[FileIn] = Field(min_length=1, max_length=FILES_MAX)
    # Bereich für Einträge, die noch keinen haben
    area_id: DbId | None = None
    # Zuständige Abteilung für neue Einträge
    department_id: DbId | None = None
    # Orte aus NetBox mit ihrem Technikraum; 0: bewusst keiner
    rooms: dict[Annotated[str, Field(max_length=300)], Annotated[int, Field(ge=0, le=ID_MAX)]] = (
        Field(default_factory=dict, max_length=PLACES_MAX)
    )


class ApplyIn(ImportIn):
    # Gewählte Zeilen mit dem Fingerabdruck aus der Vorschau
    rows: dict[Annotated[str, Field(max_length=20)], Annotated[str, Field(max_length=24)]]


class ChangeOut(BaseModel):
    field: str
    before: str
    after: str


class RowOut(BaseModel):
    key: str
    table: str
    file: int
    line: int
    status: str
    # Kennung vorhandener Einträge
    ident: str
    title: str
    changes: list[ChangeOut]
    reason: str
    # Was nach einer Umwandlung durch Excel aussieht
    hints: list[str]
    # Zeilen, ohne die diese nicht geht
    needs: list[str]
    # Ändert Vorhandenes nach dem Stand in NetBox: nicht vorausgewählt
    held: bool
    digest: str
    # Nur bei Fehlern: die Zeile, wie sie in der Datei steht
    cells: list[str]


class FileOut(BaseModel):
    name: str
    table: str | None
    header: list[str]
    # Spalten, die der Import nicht kennt
    ignored: list[str]
    # Aus NetBox: Name der Liste dort, sonst leer
    origin: str
    notes: list[str]
    rows: int
    unchanged: int
    error: str


class PlaceOut(BaseModel):
    """Ort in NetBox und der Technikraum dazu"""

    key: str
    racks: int
    room_id: int | None


class ImportOut(BaseModel):
    files: list[FileOut]
    # Alles außer unverändert
    rows: list[RowOut]
    places: list[PlaceOut]
    # Technikräume zur Auswahl, nur wenn es Orte zuzuordnen gibt
    rooms: list[Ref]
    # Vorhandene Racks und Geräte, die beim Übernehmen ihre Nummer aus NetBox bekommen
    links: int
    # Zeilen, denen nur der Bereich fehlt
    area_missing: int
    # Zeilen, denen die zuständige Abteilung fehlt
    department_missing: int


def _import_out(outcome: Outcome, db: Session) -> ImportOut:
    sources, places = outcome.sources, outcome.places
    return ImportOut(
        files=[
            FileOut(
                name=source.name,
                table=source.table.key if source.table else None,
                header=source.header,
                ignored=source.ignored,
                origin=source.origin,
                notes=source.notes,
                rows=len(source.rows),
                unchanged=0
                if source.error
                else sum(row.status == "unveraendert" for row in source.rows),
                error=source.error,
            )
            for source in sources
        ],
        rows=[
            RowOut(
                key=row.key,
                table=row.table.key,
                file=number,
                line=row.line,
                status=row.status,
                ident=row.ident,
                title=row.title,
                changes=[
                    ChangeOut(field=change.field, before=change.before, after=change.after)
                    for change in row.changes
                ],
                reason=row.reason,
                hints=row.hints,
                needs=row.needs,
                held=row.held,
                digest=row.digest,
                cells=row.cells if row.status == "fehler" else [],
            )
            for number, source in enumerate(sources)
            if not source.error
            for row in source.rows
            if row.status != "unveraendert"
        ],
        places=[PlaceOut(key=row.key, racks=row.racks, room_id=row.room_id) for row in places],
        rooms=[Ref(id=room.id, name=room_path(room)) for room in room_refs(db).values()]
        if places
        else [],
        links=outcome.links,
        area_missing=sum(row.no_area for source in sources for row in source.rows),
        department_missing=sum(row.no_department for source in sources for row in source.rows),
    )


def _files(body: ImportIn) -> list[CsvFile]:
    out: list[CsvFile] = []
    total = 0
    for file in body.files:
        try:
            data = base64.b64decode(file.data, validate=True)
        except binascii.Error, ValueError:
            raise CsvError("Die Datei ist unterwegs beschädigt worden.") from None
        for name, content in unpack(file.name, data):
            total += len(content)
            if total > TOTAL_MAX_BYTES:
                raise CsvError("Die Dateien sind zusammen zu groß.")
            try:
                out.append(read_csv(name, content))
            except CsvError as exc:
                raise CsvError(f"{name[:80]}: {exc}") from None
    if len(out) > FILES_MAX:
        raise CsvError(f"Das sind mehr als {FILES_MAX} Dateien.")
    return out


async def _import(
    request: Request, user: CurrentUser, db: Session, model: type[ImportIn]
) -> ImportOut:
    """Erst nach der Prüfung der Rechte lesen: Die Grenze ist höher als sonst"""
    return await receive_file(
        request,
        db,
        user,
        load=lambda: None,
        save=lambda _, data: _run(request, user, db, _parse(model, data)),
        max_bytes=BODY_MAX_BYTES,
        too_large=too_large().detail,
    )


def _parse[T: ImportIn](model: type[T], data: bytes) -> T:
    try:
        return model.model_validate_json(data)
    except ValidationError:
        raise HTTPException(status_code=422, detail="Die Anfrage ist unvollständig.") from None


def _counts(sources: list[Source]) -> dict[str, dict[str, int]]:
    """Zahlen je Liste, auch wenn mehrere Dateien dazu gehören"""
    out: dict[str, dict[str, int]] = {}
    for source in sources:
        if source.table is None or source.error:
            continue
        counts = out.setdefault(source.table.key, {"neu": 0, "geaendert": 0, "fehler": 0})
        for row in source.rows:
            if row.status in counts:
                counts[row.status] += 1
    return out


def _run(request: Request, user: CurrentUser, db: Session, body: ImportIn) -> ImportOut:
    def record(own: Session, done: Outcome) -> None:
        found: dict[str, object] = {"listen": _counts(done.sources)}
        if done.links:
            found["nummern"] = done.links
        _audit(own, request, user, "austausch.importiert", found)

    engine = db.get_bind()
    if not isinstance(engine, Engine):
        raise TypeError("Die Sitzung hängt an einer Verbindung statt an der Datenbank.")
    # Die Sitzung der Anfrage hält sonst eine Verbindung und womöglich Sperren fest
    db.rollback()
    expected = body.rows if isinstance(body, ApplyIn) else None
    outcome = Outcome([], [])
    started = monotonic()
    try:
        outcome = run_import(
            engine,
            request,
            user,
            _files(body),
            body.area_id,
            body.department_id,
            body.rooms,
            expected,
            record,
        )
    except CsvError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    except OperationalError as exc:
        # Zu lange auf eine andere Änderung gewartet oder gegenseitig blockiert
        if getattr(exc.orig, "sqlstate", None) not in BUSY_STATES:
            raise
        raise HTTPException(status_code=503, detail=BUSY) from None
    finally:
        seconds = round(monotonic() - started, 1)
        if expected is None and (outcome.sources or seconds >= LOGGED_SECONDS):
            # Auch eine Vorschau hält andere auf; das Audit-Log sagt, wer wie lange
            details: dict[str, object] = {"listen": _counts(outcome.sources), "sekunden": seconds}
            _audit(db, request, user, "austausch.geprueft", details)
            db.commit()
    return _import_out(outcome, db)


@router.post("/import/preview")
async def import_preview(request: Request, user: Reader, db: DbDep) -> ImportOut:
    """Was der Import ergäbe; ändert nichts."""
    return await _import(request, user, db, ImportIn)


@router.post("/import/apply")
async def import_apply(request: Request, user: Reader, db: DbDep) -> ImportOut:
    """Übernimmt die gewählten Zeilen; was nicht mehr passt, bleibt weg und wird genannt."""
    return await _import(request, user, db, ApplyIn)
