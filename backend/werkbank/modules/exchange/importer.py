"""Import: erst rechnen, dann übernehmen, beides mit demselben Weg.

Die Vorschau schreibt die Zeilen wirklich, über dieselben Funktionen wie die Seiten, und nimmt am
Ende alles zurück (nur die Zähler der Datenbank für neue Nummern laufen weiter). Sie zeigt darum
genau, was das Übernehmen ergibt, samt der Gründe des Servers. Beim Übernehmen nennt die
Oberfläche je Zeile den Fingerabdruck aus der Vorschau; kommt etwas anderes heraus, weil
inzwischen jemand etwas geändert hat, bleibt die Zeile weg.

Gelöscht wird nie: Was nicht in der Datei steht, bleibt.
"""

import hashlib
import json
import re
from collections.abc import Callable, Hashable
from dataclasses import dataclass, field, replace
from time import monotonic
from typing import Literal

from fastapi import HTTPException, Request
from pydantic import ValidationError
from sqlalchemy import Connection, Engine, func, select
from sqlalchemy.exc import DataError, IntegrityError
from sqlalchemy.orm import Session

from werkbank.core.locks import WAIT_SECONDS, advisory_lock
from werkbank.core.sessions import CurrentUser
from werkbank.modules.exchange.cabling import RACK_TABLES
from werkbank.modules.exchange.csvfile import ROWS_MAX, CsvError, CsvFile
from werkbank.modules.exchange.netbox import Place, translate
from werkbank.modules.exchange.netz import HOSTS, NETZ_TABLES, PUBLIC
from werkbank.modules.exchange.tables import (
    ID_COLUMN,
    Column,
    Context,
    Item,
    RowError,
    Table,
    Values,
    merged,
)
from werkbank.modules.network.ips import lock_nets
from werkbank.modules.racks.common import lock_racks

# Reihenfolge beim Import: Eine Liste nutzt nur, was vor ihr steht
TABLES: tuple[Table, ...] = (*NETZ_TABLES, *RACK_TABLES)
# Adressen nennen Geräte und Anschlüsse; die müssen vorher da sein
LINKED: tuple[Table, ...] = (HOSTS, PUBLIC)
IMPORT_ORDER = (*(table for table in TABLES if table not in LINKED), *LINKED)
BY_KEY = {table.key: table for table in TABLES}
Status = Literal["neu", "geaendert", "unveraendert", "fehler"]

# Ein Import nach dem anderen
IMPORT_LOCK = 715_303
# Die Sperren halten andere auf, auch in der Vorschau; darum endet, was länger braucht
SECONDS_MAX = 45
# Runden für Zeilen, die erst gehen, wenn eine andere Platz gemacht hat
ROUNDS = 3
DNS_TABLES = {"zonen", "dns-eintraege"}
STALE = "Hier hat sich seit der Vorschau etwas geändert. Lies die Datei noch einmal ein."


@dataclass
class Change:
    field: str
    before: str
    after: str


@dataclass
class Row:
    """Eine Zeile einer Datei mit dem, was aus ihr wird"""

    key: str
    table: Table
    line: int
    cells: list[str]
    values: Values
    ident: str
    # Woran der Eintrag zu erkennen ist, z. B. Raum und Rack. Nicht die Kennung: Entsteht er erst
    # beim Import, hat er in der Vorschau eine andere als beim Übernehmen
    target: str = ""
    status: Status = "unveraendert"
    title: str = ""
    changes: list[Change] = field(default_factory=list)
    reason: str = ""
    hints: list[str] = field(default_factory=list)
    needs: list[str] = field(default_factory=list)

    def fail(self, reason: str) -> None:
        self.status, self.reason, self.changes = "fehler", reason, []

    @property
    def digest(self) -> str:
        changes = [[change.field, change.before, change.after] for change in self.changes]
        text = json.dumps([self.table.key, self.line, self.status, self.target, changes])
        return hashlib.sha256(text.encode()).hexdigest()[:24]


@dataclass
class Source:
    """Eine Datei und die Liste, zu der sie gehört"""

    name: str
    table: Table | None = None
    header: list[str] = field(default_factory=list)
    ignored: list[str] = field(default_factory=list)
    # Bei Dateien aus NetBox: Name der Liste dort und Hinweise zum Übersetzen
    origin: str = ""
    notes: list[str] = field(default_factory=list)
    rows: list[Row] = field(default_factory=list)
    error: str = ""


# --- Dateien erkennen -------------------------------------------------------------------------


def table_for(header: list[str]) -> Table | None:
    """Die Liste, deren Spalten am besten passen; ihre Pflichtspalten müssen da sein"""
    names = {name.casefold() for name in header}
    found = [
        (len(names & set(table.names)), len(table.required), index)
        for index, table in enumerate(TABLES)
        if {name.casefold() for name in table.required} <= names
    ]
    return TABLES[max(found, key=lambda entry: (entry[0], entry[1]))[2]] if found else None


def source_of(file: CsvFile, number: int) -> Source:
    source = Source(
        name=file.name,
        header=file.header,
        origin=file.origin,
        notes=file.notes,
        error=file.error,
    )
    if source.error:
        return source
    folded = [name.casefold() for name in file.header]
    if twice := next((name for name in folded if name and folded.count(name) > 1), None):
        source.error = f"Die Spalte „{twice[:40]}“ gibt es doppelt."
        return source
    table = table_for(file.header)
    if table is None:
        source.error = (
            "Diese Liste aus NetBox übernimmt die Werkbank nicht. Welche gehen, steht im Handbuch."
            if file.name.casefold().startswith("netbox_")
            else "Die Spalten passen zu keiner Liste. Nimm eine leere Vorlage oder einen Export."
        )
        return source
    source.table = table
    known: dict[int, Column] = {}
    ident_at = None
    for index, name in enumerate(folded):
        if name == ID_COLUMN.casefold():
            ident_at = index
        elif name in table.names:
            known[index] = table.names[name]
        elif name:
            source.ignored.append(file.header[index][:80])
    for line, cells in file.rows:
        padded = [*cells, *[""] * (len(file.header) - len(cells))]
        row = Row(
            key=f"{number}:{line}",
            table=table,
            line=line,
            cells=cells,
            # Was in NetBox leer ist, leert in der Werkbank nichts
            values={
                column.name: padded[index]
                for index, column in known.items()
                if not column.info and (padded[index] or not file.origin)
            },
            ident=padded[ident_at] if ident_at is not None else "",
        )
        if len(cells) > len(file.header) and any(cells[len(file.header) :]):
            row.fail("Die Zeile hat mehr Werte als die Datei Spalten.")
        if problem := file.problems.get(line):
            row.title = next((text for text in cells if text), "")[:120]
            row.fail(problem)
        source.rows.append(row)
    return source


# --- Was Excel verändert haben könnte ---------------------------------------------------------

MONTHS = "jan|feb|mrz|mär|mar|apr|mai|may|jun|jul|aug|sep|okt|oct|nov|dez|dec"
DATE_LIKE = re.compile(
    rf"[0-9]{{1,2}}[.\- ]+(?:{MONTHS})[a-zä]*\.?(?:[ \-][0-9]{{2,4}})?"
    rf"|(?:{MONTHS})[a-zä]*[.\- ]+[0-9]{{2,4}}"
    r"|[0-9]{1,2}\.[0-9]{1,2}\.[0-9]{4}|[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}",
    re.IGNORECASE,
)
SCIENTIFIC = re.compile(r"[0-9][,.][0-9]+E[+-]?[0-9]+", re.IGNORECASE)
DATE_COLUMNS = {"Wartung bis"}


def excel_hint(column: str, before: str, after: str) -> str:
    """Hinweis, wenn ein Wert so aussieht, als hätte Excel ihn beim Öffnen umgewandelt"""
    if column in DATE_COLUMNS or not 0 < len(after) <= 30:
        return ""
    if DATE_LIKE.fullmatch(after) and not DATE_LIKE.fullmatch(before):
        return f"„{column}“ sieht nach einem Datum aus. Vielleicht hat Excel den Wert umgewandelt."
    if SCIENTIFIC.fullmatch(after):
        return f"„{column}“ sieht nach einer gekürzten Zahl aus. Vielleicht war das Excel."
    if (
        after.isdigit()
        and before != after
        and before.startswith("0")
        and before.lstrip("0") == after
    ):
        return f"Bei „{column}“ fehlen führende Nullen. Vielleicht hat Excel sie entfernt."
    return ""


# --- Rechnen und schreiben --------------------------------------------------------------------


def _reason(exc: Exception) -> str:
    if isinstance(exc, HTTPException):
        return str(exc.detail)
    if isinstance(exc, ValidationError):
        error = exc.errors()[0]
        if error["type"] == "value_error":
            return str(error["msg"]).removeprefix("Value error, ")
        return "Ein Wert passt nicht: zu lang, zu kurz oder in der falschen Form."
    if isinstance(exc, RowError):
        return str(exc)
    return "Ein Wert passt nicht zu den vorhandenen Einträgen."


Failure = (HTTPException, ValidationError, RowError, IntegrityError, DataError)


class Run:
    """Ein Durchgang über alle Dateien in einer Transaktion"""

    def __init__(self, conn: Connection, ctx: Context, expected: dict[str, str] | None) -> None:
        self.conn = conn
        self.ctx = ctx
        self.expected = expected
        self.until = monotonic() + SECONDS_MAX

    def table(self, table: Table, rows: list[Row]) -> None:
        self.ctx.cache.clear()
        entries = table.load(self.ctx, None)
        self.ctx.remember(table, entries)
        items = self._plan(table, rows, entries)
        bundles: dict[Hashable, list[tuple[Row, Item]]] = {}
        for row, item in items:
            bundles.setdefault(table.bundle(item) or f"zeile {row.key}", []).append((row, item))
        pending = list(bundles.values())
        for _ in range(ROUNDS):
            again = [bundle for bundle in pending if self._save(table, bundle)]
            if len(again) == len(pending):
                break
            pending = again
        for bundle in pending:
            for row, _ in bundle:
                # Schlug bis zuletzt fehl; der Grund steht schon an der Zeile
                row.changes = []

    def _check_time(self) -> None:
        if monotonic() > self.until:
            raise HTTPException(
                status_code=422,
                detail="Das sind zu viele Änderungen auf einmal. Teil die Dateien auf.",
            )

    def _plan(
        self, table: Table, rows: list[Row], entries: dict[int, Values]
    ) -> list[tuple[Row, Item]]:
        """Zeilen prüfen und zuordnen; übrig bleibt, was neu ist oder sich ändert"""
        out: list[tuple[Row, Item]] = []
        seen: dict[Hashable, int] = {}
        for row in rows:
            self._check_time()
            if row.status == "fehler" or (
                self.expected is not None and row.key not in self.expected
            ):
                continue
            self.ctx.needs = set()
            row.title = next((text for text in row.values.values() if text), "")[:120]
            try:
                item = self._item(table, row, entries)
                target = item.id if item.id is not None else table.key_of(item.values)
                if target in seen:
                    raise RowError(f"Derselbe Eintrag steht schon in Zeile {seen[target]}.")
                seen[target] = row.line
            except Failure as exc:
                row.fail(_reason(exc))
                continue
            finally:
                row.needs = sorted(self.ctx.needs)
            if item.id is None or item.values:
                out.append((row, item))
        return out

    def _item(self, table: Table, row: Row, entries: dict[int, Values]) -> Item:
        ctx, before, entry_id = self.ctx, None, None
        if row.ident:
            entry_id = table.parse_ident(row.ident)
            before = entries.get(entry_id)
            if before is None:
                raise RowError(
                    f"{table.ident(entry_id)} gibt es nicht. Lass die Kennung leer, um den Eintrag "
                    "neu anzulegen."
                )
            if all(before[name] == text for name, text in row.values.items()):
                row.title = table.title_of(before)
                return Item(id=entry_id, values={}, before=before)
        values: Values = {}
        for column in table.columns:
            text = row.values.get(column.name)
            if text is None or (not text and (column.required or column.keep_empty)):
                continue
            # Unveränderte Werte bleiben, auch wenn es sie so heute nicht mehr gäbe
            same = before is not None and before[column.name] == text
            values[column.name] = text if same else table.clean(ctx, column.name, text)
        if before is None:
            missing = [
                name for name in table_names(table) if name in table.required - values.keys()
            ]
            try:
                entry_id = ctx.find(table, table.key_of(values))
            except KeyError:
                entry_id = None
            before = entries.get(entry_id) if entry_id is not None else None
            if before is None and missing:
                raise RowError(f"„{missing[0]}“ fehlt.")
        item = Item(id=entry_id if before is not None else None, values=values, before=before)
        table.prepare(ctx, item)
        if item.before is not None:
            old = item.before
            item.values = {key: text for key, text in item.values.items() if old[key] != text}
        row.title = table.title_of({**dict.fromkeys(table_names(table), ""), **merged(item)})
        return item

    def _save(self, table: Table, bundle: list[tuple[Row, Item]]) -> bool:
        """Speichert ein Bündel ganz oder gar nicht. True: später noch einmal versuchen"""
        self._check_time()
        ctx = self.ctx
        # Offen darf in der Sitzung nichts sein: Der Sicherungspunkt gehört der Verbindung
        ctx.db.commit()
        point = self.conn.begin_nested()
        try:
            ids = table.save(ctx, [item for _, item in bundle])
            ctx.db.flush()
            after = table.load(ctx, ids)
            for (row, item), entry_id in zip(bundle, ids, strict=True):
                self._result(table, row, item, entry_id, after[entry_id])
            ctx.db.commit()
            point.commit()
        except Failure as exc:
            ctx.db.rollback()
            point.rollback()
            # Einträge, die es nach dem Zurücknehmen nicht mehr gibt, vergessen
            ctx.db.expunge_all()
            for row, _ in bundle:
                row.fail(_reason(exc))
            return isinstance(exc, HTTPException) and exc.status_code == 409 and exc.detail != STALE
        for (row, _), entry_id in zip(bundle, ids, strict=True):
            keys = ctx.keys[table.key]
            keys[table.key_of(after[entry_id])] = entry_id
            ctx.written[(table.key, entry_id)] = row.key
        return False

    def _result(self, table: Table, row: Row, item: Item, entry_id: int, after: Values) -> None:
        before = item.before or {}
        row.status = "neu" if item.id is None else "geaendert"
        row.reason = ""
        row.ident = "" if item.id is None else table.ident(entry_id)
        row.title = table.title_of(after)
        row.target = str(table.key_of(after))
        row.changes = [
            Change(column.name, before.get(column.name, ""), after[column.name])
            for column in table.columns
            if not column.info and before.get(column.name, "") != after[column.name]
        ]
        if item.id is not None and not row.changes:
            row.status = "unveraendert"
        row.hints = [
            text
            for change in row.changes
            if (text := excel_hint(change.field, change.before, change.after))
        ]
        if self.expected is not None and self.expected[row.key] != row.digest:
            raise HTTPException(status_code=409, detail=STALE)


def table_names(table: Table) -> list[str]:
    return [column.name for column in table.columns]


def run_import(
    engine: Engine,
    request: Request,
    user: CurrentUser,
    files: list[CsvFile],
    area_id: int | None,
    rooms: dict[str, int],
    expected: dict[str, str] | None,
    record: Callable[[Session, list[Source]], None],
) -> tuple[list[Source], list[Place]]:
    """Rechnet alles durch. Ohne `expected` ist es die Vorschau und nichts bleibt; sonst werden
    genau diese Zeilen übernommen, und `record` schreibt den Eintrag ins Audit-Log. `rooms` ordnet
    Orten aus NetBox einen Technikraum zu."""
    if sum(len(file.rows) for file in files) > ROWS_MAX:
        raise CsvError(f"Zusammen sind es mehr als {ROWS_MAX} Zeilen. Teil die Dateien auf.")
    # Im Verlauf steht damit bei jedem Eintrag, dass er aus einem Import kommt
    writer = replace(user, display_name=f"{user.display_name[:180]} (Import)")
    # Die Sitzung arbeitet nur mit Sicherungspunkten: Was die Funktionen der Seiten „commit“
    # nennen, gilt erst, wenn die äußere Transaktion endet
    with (
        engine.connect() as conn,
        conn.begin() as outer,
        Session(bind=conn, join_transaction_mode="create_savepoint", expire_on_commit=False) as db,
    ):
        ctx = Context(db=db, request=request, user=writer, area_id=area_id)
        found = translate(ctx, files, rooms)
        if sum(len(file.rows) for file in found.files) > ROWS_MAX:
            raise CsvError(f"Daraus werden mehr als {ROWS_MAX} Zeilen. Teil die Dateien auf.")
        # Gelesen ohne die Sperren weiter unten: Für das Rechnen zählt nur, was danach gilt
        db.expunge_all()
        ctx.keys.clear()
        ctx.former.clear()
        ctx.needs.clear()
        ctx.cache.clear()
        sources = [source_of(file, number) for number, file in enumerate(found.files)]
        for source in sources:
            if source.table is not None and not source.table.may_import(ctx):
                source.error = f"Für „{source.table.title}“ fehlt dir das Recht zum Pflegen."
        used = [source for source in sources if source.table is not None and not source.error]
        if used:
            _lock(db, {source.table.key for source in used if source.table is not None})
            run = Run(conn, ctx, expected)
            for table in IMPORT_ORDER:
                rows = [row for source in used if source.table is table for row in source.rows]
                if rows:
                    run.table(table, rows)
        if expected is None:
            db.rollback()
            outer.rollback()
        else:
            record(db, sources)
            db.commit()
            outer.commit()
    return sources, found.places


def _lock(db: Session, tables: set[str]) -> None:
    """Dieselben Sperren wie die Seiten, einmal für den ganzen Import; Rechte sind geprüft"""
    advisory_lock(db, IMPORT_LOCK)
    # DNS kennt keine gemeinsame Sperre, auch nicht auf den Seiten
    if tables & {table.key for table in NETZ_TABLES} - DNS_TABLES:
        lock_nets(db)
    if tables & {table.key for table in (*RACK_TABLES, *LINKED)}:
        lock_racks(db)
    # Auf Zeilen, die gerade jemand anders ändert, wartet der Import auch nur kurz
    db.execute(select(func.set_config("lock_timeout", f"{WAIT_SECONDS}s", True)))
    db.commit()
