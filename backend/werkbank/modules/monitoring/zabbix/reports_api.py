"""Berichte der Quelle Zabbix: Verfügbarkeit je Geschäftsjahr, Export als Excel.

Je Monitoring-Bereich (areas.py): Mit der Freigabe „Nur Berichte“ gibt es Summen je Standort
oder Gruppe, keine Hostnamen und keine Auslöser; mit „Lesen“ auch die Details. Gezählt werden
nur Hosts der gewählten Bereiche (historische Tage über die Hostgruppen des Tages).
"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select, true
from sqlalchemy.orm import Session

from werkbank.core.admin_settings import client_ip
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import download, table
from werkbank.modules.budget.settings import (
    YEAR_MAX,
    YEAR_MIN,
    fiscal_year_name,
    fiscal_year_of,
    fiscal_year_range,
    load_settings,
)
from werkbank.modules.monitoring.zabbix.areas import ROLE_REPORTS, Scope, access_of, scope_for
from werkbank.modules.monitoring.zabbix.config import load_options
from werkbank.modules.monitoring.zabbix.models import (
    ZbxDowntime,
    ZbxOutage,
    ZbxReportDay,
    ZbxStatus,
    ZbxTriggerStat,
)
from werkbank.modules.monitoring.zabbix.reports import REPORT_TZ, local_day

router = APIRouter(prefix="/api/monitoring/zabbix/reports")
MODULE = "monitoring"

ReportUser = Annotated[
    CurrentUser,
    Depends(require_roles(Role.MONITORING_READER, Role.MONITORING_REPORTS)),
]
Split = Literal["standort", "gruppe"]
NO_SITE = "ohne Standort"
NO_GROUP = "ohne Hostgruppe"
TOP = 10
MONTHS = ("Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez")


AreaQuery = Annotated[str, Query(max_length=12)]


def _row_in(scope: Scope, hostid: str, groups: Iterable[Any]) -> bool:
    if scope.all_hosts or hostid in scope.hostids:
        return True
    return any(str(group) in scope.group_names for group in groups or [])


@dataclass
class _Sum:
    hosts: set[str] = field(default_factory=set)
    monitored: int = 0
    maintenance: int = 0
    downtime: int = 0
    months: dict[date, _Sum] = field(default_factory=dict)

    def add(self, row: ZbxDowntime, month: date | None) -> None:
        if row.monitored_s <= 0:
            return
        self.hosts.add(row.hostid)
        self.monitored += row.monitored_s
        self.maintenance += row.maintenance_s
        self.downtime += row.downtime_s
        if month is not None:
            self.months.setdefault(month, _Sum()).add(row, None)

    def availability(self) -> float | None:
        base = self.monitored - self.maintenance
        if base <= 0:
            return None
        return round(100 * (1 - self.downtime / base), 3)


class YearOut(BaseModel):
    year: int
    name: str


class MonthOut(BaseModel):
    month: str
    label: str
    availability: float | None
    downtime_s: int


class RowOut(BaseModel):
    name: str
    hosts: int
    availability: float | None
    downtime_s: int
    maintenance_s: int
    months: list[float | None]


class TriggerOut(BaseModel):
    name: str
    host: str
    count: int
    duration_s: int


class OutageOut(BaseModel):
    host: str
    site: str | None
    name: str
    started_at: datetime
    ended_at: datetime | None
    duration_s: int


class ReportOut(BaseModel):
    # Gewählte Monitoring-Bereiche (Titel und PDF); leer: alle Hosts
    area: str | None = None
    year_label: str
    years: list[YearOut]
    year: int
    name: str
    first_day: date
    last_day: date
    since: date | None
    days: int
    target: float
    split: Split
    availability: float | None
    downtime_s: int
    maintenance_s: int
    hosts: int
    months: list[MonthOut]
    rows: list[RowOut]
    detail: bool
    triggers: list[TriggerOut] | None
    outages: list[OutageOut] | None


def _months(first: date) -> list[date]:
    out: list[date] = []
    current = first.replace(day=1)
    for _ in range(12):
        out.append(current)
        current = (current + timedelta(days=32)).replace(day=1)
    return out


def _keys(row: ZbxDowntime, split: Split) -> Iterable[str]:
    if split == "standort":
        return [row.site or NO_SITE]
    groups = [str(group) for group in row.groups or [] if group]
    return groups or [NO_GROUP]


def build_report(
    db: Session, user: CurrentUser, year: int | None, split: Split, bereich: str = ""
) -> ReportOut:
    scope = scope_for(db, user, bereich, ROLE_REPORTS)
    settings = load_settings(db)
    options = load_options(db)
    status = db.get(ZbxStatus, 1)
    since = status.reports_since if status is not None else None
    today = local_day(now_utc())
    current = fiscal_year_of(today, settings.start_month)
    first_year = fiscal_year_of(since, settings.start_month) if since else current
    years = list(range(current, min(first_year, current) - 1, -1))
    chosen = year if year is not None and year in years else current
    first, last = fiscal_year_range(chosen, settings.start_month)
    months = _months(first)

    overall = _Sum()
    groups: dict[str, _Sum] = {}
    for row in db.scalars(
        select(ZbxDowntime).where(ZbxDowntime.day >= first, ZbxDowntime.day <= last)
    ):
        if not _row_in(scope, row.hostid, row.groups):
            continue
        month = row.day.replace(day=1)
        overall.add(row, month)
        for key in _keys(row, split):
            groups.setdefault(key, _Sum()).add(row, month)
    days = (
        db.scalar(
            select(func.count())
            .select_from(ZbxReportDay)
            .where(ZbxReportDay.day >= first, ZbxReportDay.day <= last)
        )
        or 0
    )

    detail = scope.detail
    triggers: list[TriggerOut] | None = None
    outages: list[OutageOut] | None = None
    if detail:
        stats = db.execute(
            select(
                ZbxTriggerStat.triggerid,
                ZbxTriggerStat.hostid,
                func.max(ZbxTriggerStat.name),
                func.max(ZbxTriggerStat.host),
                func.sum(ZbxTriggerStat.count),
                func.sum(ZbxTriggerStat.duration_s),
            )
            .where(ZbxTriggerStat.month >= first, ZbxTriggerStat.month <= last)
            .where(ZbxTriggerStat.hostid.in_(scope.hostids) if not scope.all_hosts else true())
            .group_by(ZbxTriggerStat.triggerid, ZbxTriggerStat.hostid)
            .order_by(func.sum(ZbxTriggerStat.count).desc(), func.max(ZbxTriggerStat.name))
            .limit(TOP)
        ).all()
        triggers = [
            TriggerOut(name=name, host=host, count=int(count), duration_s=int(duration))
            for _, _, name, host, count, duration in stats
        ]
        start = datetime.combine(first, time(0), REPORT_TZ)
        end = datetime.combine(last + timedelta(days=1), time(0), REPORT_TZ)
        now = now_utc()
        candidates = db.scalars(
            select(ZbxOutage).where(
                ZbxOutage.started_at < end,
                (ZbxOutage.ended_at.is_(None)) | (ZbxOutage.ended_at > start),
            )
        )
        rows = [
            OutageOut(
                host=item.host,
                site=item.site,
                name=item.name,
                started_at=item.started_at,
                ended_at=item.ended_at,
                duration_s=int(((item.ended_at or now) - item.started_at).total_seconds()),
            )
            for item in candidates
            if scope.has(item.hostid)
        ]
        outages = sorted(rows, key=lambda item: -item.duration_s)[:TOP]

    access = access_of(db, user)
    area_name = (
        ", ".join(access.areas[i].name for i in scope.area_ids if i in access.areas)
        if scope.area_ids and not (scope.all_hosts and access.admin and not bereich.strip())
        else None
    )
    return ReportOut(
        area=area_name or None,
        year_label=settings.year_label,
        years=[
            YearOut(year=item, name=fiscal_year_name(item, settings.start_month)) for item in years
        ],
        year=chosen,
        name=fiscal_year_name(chosen, settings.start_month),
        first_day=first,
        last_day=last,
        since=since,
        days=int(days),
        target=options.target,
        split=split,
        availability=overall.availability(),
        downtime_s=overall.downtime,
        maintenance_s=overall.maintenance,
        hosts=len(overall.hosts),
        months=[
            MonthOut(
                month=f"{month:%Y-%m}",
                label=f"{MONTHS[month.month - 1]} {month.year}",
                availability=overall.months[month].availability()
                if month in overall.months
                else None,
                downtime_s=overall.months[month].downtime if month in overall.months else 0,
            )
            for month in months
        ],
        rows=[
            RowOut(
                name=name,
                hosts=len(item.hosts),
                availability=item.availability(),
                downtime_s=item.downtime,
                maintenance_s=item.maintenance,
                months=[
                    item.months[month].availability() if month in item.months else None
                    for month in months
                ],
            )
            for name, item in sorted(
                groups.items(),
                key=lambda entry: (entry[0] in (NO_SITE, NO_GROUP), entry[0].lower()),
            )
        ],
        detail=detail,
        triggers=triggers,
        outages=outages,
    )


YearQuery = Annotated[int | None, Query(ge=YEAR_MIN, le=YEAR_MAX)]
SplitQuery = Annotated[Split, Query()]


@router.get("")
def report(
    user: ReportUser,
    db: DbDep,
    year: YearQuery = None,
    split: SplitQuery = "standort",
    bereich: AreaQuery = "",
) -> ReportOut:
    return build_report(db, user, year, split, bereich)


def _percent(value: float | None) -> float | None:
    return None if value is None else round(value, 3)


def _hours(seconds: int) -> float:
    return round(seconds / 3600, 2)


@router.get("/export.xlsx")
def export_xlsx(
    request: Request,
    user: ReportUser,
    db: DbDep,
    year: YearQuery = None,
    split: SplitQuery = "standort",
    bereich: AreaQuery = "",
) -> Response:
    """Verfügbarkeit je Standort oder Hostgruppe und Monat als Excel-Datei."""
    data = build_report(db, user, year, split, bereich)
    rows: list[list[Any]] = [
        [
            "Standort" if split == "standort" else "Hostgruppe",
            "Hosts",
            "Verfügbarkeit %",
            "Ausfall h",
            "Wartung h",
            *(f"{month.label} %" for month in data.months),
        ],
        [
            "Gesamt",
            data.hosts,
            _percent(data.availability),
            _hours(data.downtime_s),
            _hours(data.maintenance_s),
            *(_percent(month.availability) for month in data.months),
        ],
    ]
    for row in data.rows:
        rows.append(
            [
                row.name,
                row.hosts,
                _percent(row.availability),
                _hours(row.downtime_s),
                _hours(row.maintenance_s),
                *(_percent(value) for value in row.months),
            ]
        )
    _audit(db, request, user, data, "excel")
    db.commit()
    return download(
        [table("Verfügbarkeit", rows)], f"zabbix-verfuegbarkeit-{data.year}-{split}.xlsx"
    )


class PrintIn(BaseModel):
    year: int = Field(ge=YEAR_MIN, le=YEAR_MAX)
    split: Split = "standort"
    bereich: str = Field(default="", max_length=12)


class PrintedOut(BaseModel):
    ok: bool


@router.post("/printed")
def printed(request: Request, body: PrintIn, user: ReportUser, db: DbDep) -> PrintedOut:
    """Hält fest, dass der Bericht gedruckt oder als PDF gespeichert wurde (Audit)."""
    data = build_report(db, user, body.year, body.split, body.bereich)
    _audit(db, request, user, data, "pdf")
    db.commit()
    return PrintedOut(ok=True)


def _audit(db: Session, request: Request, user: CurrentUser, data: ReportOut, kind: str) -> None:
    write_audit(
        db,
        module=MODULE,
        action="zabbix.bericht_export",
        user_id=user.user_id,
        object_type="bericht",
        object_id=str(data.year),
        ip=client_ip(request),
        details={
            "format": kind,
            "jahr": data.year,
            "aufteilung": data.split,
            "bereich": data.area,
        },
    )
