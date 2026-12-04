"""Audit-Log ansehen und exportieren (spec.md 6.6, 10)."""

from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import Select, func, select

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, require_recent_login, require_roles
from werkbank.core.listing import GroupCount, GroupQuery, SortQuery
from werkbank.core.models import AuditLog, User
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import download, table

router = APIRouter(prefix="/api")

AuditReader = Annotated[CurrentUser, Depends(require_roles(Role.WERKBANK_ADMIN))]
# Verwaltung: nur Admin und nur kurz nach einer Anmeldung (Step-up)
AdminUser = Annotated[CurrentUser, Depends(require_recent_login(Role.WERKBANK_ADMIN))]

ModuleFilter = Annotated[str | None, Query(max_length=64)]
ActionFilter = Annotated[str | None, Query(max_length=128)]
DateFilter = Annotated[date | None, Query()]

EXPORT_LIMIT = 10_000


class AuditEntryOut(BaseModel):
    id: int
    occurred_at: datetime
    user: str | None
    # Objekt-ID der Person (Avatar und Profil); leer bei Einträgen ohne Person
    user_oid: str | None = None
    module: str
    action: str
    object_type: str | None
    object_id: str | None
    result: str
    origin: str | None
    details: dict[str, Any] | None


class AuditListOut(BaseModel):
    entries: list[AuditEntryOut]
    has_more: bool
    # Bei Gruppierung: Gruppen aller Treffer in Reihenfolge, mit Anzahl (nur erste Seite)
    groups: list[GroupCount] = []


# Sortieren und Gruppieren (design.md): Merkmal → SQL-Ausdruck; Vorgabe neueste zuerst
_PERSON = func.lower(func.nullif(User.display_name, ""))
_SORTS: dict[str, Any] = {
    "zeitpunkt": AuditLog.id,
    "person": _PERSON,
    "modul": AuditLog.module,
    "aktion": AuditLog.action,
    "ergebnis": AuditLog.result,
}
_DEFAULT_SORT = "zeitpunkt-ab"
# Gruppe: Schlüssel (wie in der Oberfläche) und Reihenfolge der Gruppen
_GROUPS: dict[str, tuple[Any, Any]] = {
    "modul": (AuditLog.module, AuditLog.module),
    "ergebnis": (AuditLog.result, AuditLog.result),
    "person": (func.coalesce(User.display_name, ""), _PERSON),
}


def _ordering(sort: str, group: str) -> list[Any]:
    """ORDER BY: Gruppe (leere zuletzt), dann Sortierung (leere zuletzt), dann neueste zuerst."""
    key, _, way = (sort or _DEFAULT_SORT).rpartition("-")
    if key not in _SORTS:
        key, _, way = _DEFAULT_SORT.rpartition("-")
    value = _SORTS[key]
    order: list[Any] = []
    if group in _GROUPS:
        order.append(_GROUPS[group][1].asc().nulls_last())
    order.append(value.desc().nulls_last() if way == "ab" else value.asc().nulls_last())
    order.append(AuditLog.id.desc())
    return order


def _query(
    module: str | None, action: str | None, since: date | None, until: date | None
) -> Select[AuditLog, str, str]:
    """Gefilterte Abfrage, neueste zuerst. Datumsgrenzen in UTC, „bis“ einschließlich."""
    query = select(AuditLog, User.display_name, User.entra_oid).outerjoin(
        User, User.id == AuditLog.user_id
    )
    if module:
        query = query.where(AuditLog.module == module)
    if action:
        query = query.where(AuditLog.action.contains(action, autoescape=True))
    if since:
        query = query.where(AuditLog.occurred_at >= datetime.combine(since, time.min, UTC))
    if until:
        end = datetime.combine(until + timedelta(days=1), time.min, UTC)
        query = query.where(AuditLog.occurred_at < end)
    return query.order_by(AuditLog.id.desc())


def _to_out(entry: AuditLog, display_name: str | None, oid: str | None) -> AuditEntryOut:
    return AuditEntryOut(
        id=entry.id,
        occurred_at=entry.occurred_at,
        user=display_name,
        user_oid=oid.lower() if oid else None,
        module=entry.module,
        action=entry.action,
        object_type=entry.object_type,
        object_id=entry.object_id,
        result=entry.result,
        origin=entry.ip_truncated,
        details=entry.details,
    )


@router.get("/audit")
def list_audit(
    user: AuditReader,
    db: DbDep,
    module: ModuleFilter = None,
    action: ActionFilter = None,
    since: DateFilter = None,
    until: DateFilter = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
    sort: SortQuery = "",
    group: GroupQuery = "",
) -> AuditListOut:
    """Audit-Einträge seitenweise (nur Admin), sortiert und gruppiert über alle Treffer."""
    base = _query(module, action, since, until).order_by(None)
    query = base.order_by(*_ordering(sort, group))
    rows = db.execute(query.limit(limit + 1).offset(offset)).all()
    entries = [_to_out(entry, name, oid) for entry, name, oid in rows[:limit]]
    groups: list[GroupCount] = []
    if offset == 0 and group in _GROUPS:
        key, rank = _GROUPS[group]
        counted = base.with_only_columns(key.label("key"), rank.label("rank")).subquery()
        groups = [
            GroupCount(key=row[0] or "", count=row[1])
            for row in db.execute(
                select(counted.c.key, func.count())
                .group_by(counted.c.key, counted.c.rank)
                .order_by(counted.c.rank.asc().nulls_last())
            ).all()
        ]
    return AuditListOut(entries=entries, has_more=len(rows) > limit, groups=groups)


def safe_cell(value: object) -> str:
    """Schützt vor Formel-Injektion beim Öffnen einer CSV-Datei in Tabellenprogrammen."""
    text = "" if value is None else str(value)
    if text[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


@router.get("/audit/export.xlsx")
def export_audit(
    request: Request,
    user: AuditReader,
    db: DbDep,
    module: ModuleFilter = None,
    action: ActionFilter = None,
    since: DateFilter = None,
    until: DateFilter = None,
) -> Response:
    """Audit-Einträge als Excel-Datei (höchstens 10 000). Der Export selbst wird protokolliert."""
    rows = db.execute(_query(module, action, since, until).limit(EXPORT_LIMIT)).all()
    table_rows: list[list[Any]] = [
        [
            "Zeitpunkt (UTC)",
            "Person",
            "Modul",
            "Aktion",
            "Ergebnis",
            "Objekt",
            "Objekt-ID",
            "Herkunft (gekürzte IP)",
        ]
    ]
    for entry, name, _oid in rows:
        table_rows.append(
            [
                entry.occurred_at.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S"),
                name,
                entry.module,
                entry.action,
                entry.result,
                entry.object_type,
                entry.object_id,
                entry.ip_truncated,
            ]
        )
    write_audit(
        db,
        module="kern",
        action="audit.export",
        user_id=user.user_id,
        ip=request.client.host if request.client else None,
        details={
            "anzahl": len(rows),
            "filter": {
                "modul": module,
                "aktion": action,
                "von": since.isoformat() if since else None,
                "bis": until.isoformat() if until else None,
            },
        },
    )
    db.commit()
    filename = f"werkbank-audit-{datetime.now(UTC):%Y%m%d-%H%M}.xlsx"
    return download([table("Audit", table_rows)], filename)
