"""„Was ist passiert?“ (spec.md 6.2a): was seit dem letzten Besuch passiert ist.

Quelle sind die Benachrichtigungen der Person (die beim Anlegen schon nach Rollen ausgewählt
und beim Lesen wie in der Glocke noch einmal nach den Rollen der laufenden Sitzung gefiltert
werden), geänderte Doku-Seiten, die die Person lesen darf, und für die Budget-Verwaltung neue
Budgetposten und Rechnungen anderer (direkt aus dem IT-Budget). Was jemand nicht sehen darf,
taucht auch nicht als Zahl auf. Abgeschaltete Arten fehlen wie in der Glocke, eigene Änderungen
erzeugen keine Benachrichtigung, eigene Doku-Änderungen werden ausgelassen.

„Seit letztem Besuch“: Der Zeitpunkt wird je Person auf dem Server gespeichert. Ein neuer
Besuch beginnt, wenn die Startseite nach mehr als VISIT_GAP wieder geöffnet wird; dann gilt der
Beginn des vorigen Besuchs als Stand. „Alles gesehen“ setzt den Stand auf jetzt.
"""

from datetime import datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import String, cast, or_, select
from sqlalchemy.orm import Session

from werkbank.core.deps import CurrentUserDep, DbDep
from werkbank.core.models import AuditLog, Notification, User
from werkbank.core.notifications import KINDS, allowed_kinds
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc

Period = Literal["besuch", "24h", "7d", "30d"]
Level = Literal["braucht_dich", "wichtig", "info"]

PERIODS: dict[str, timedelta] = {
    "24h": timedelta(hours=24),
    "7d": timedelta(days=7),
    "30d": timedelta(days=30),
}
# Pause, nach der die Startseite einen neuen Besuch beginnt
VISIT_GAP = timedelta(hours=2)
# Ohne gespeicherten Besuch und höchstens so weit zurück
FIRST_VISIT = timedelta(days=7)
MAX_BACK = timedelta(days=30)
ITEMS_MAX = 10
# Einträge im Klartext auf der Startseite
HIGHLIGHTS_MAX = 5
ROWS_MAX = 2000

LEVEL_LABELS: dict[str, str] = {
    "braucht_dich": "Braucht dich",
    "wichtig": "Wichtig",
    "info": "Zur Info",
}

# Relevanz je Art; nicht genannte Arten sind „Zur Info“
NEEDS_YOU: frozenset[str] = frozenset(
    {
        "budget.rechnung_pruefen",
        "tickets.zugewiesen",
        "tickets.antwort",
        "tickets.erinnerung",
        "tickets.frist_bald",
        "tickets.pruefen",
        "doku.erwaehnung",
        "doku.antwort",
        "monitoring.netbird_kritisch",
        "monitoring.netbird_erinnerung",
        "evergreen.neu",
        "bestand.vorgang_neu",
        "rueckmeldung.antwort",
    }
)
IMPORTANT: frozenset[str] = frozenset(
    {
        "config.aenderung_kritisch",
        "config.abweichung",
        "config.abruf_fehlgeschlagen",
        "tenant.stoerung",
        "tenant.zugangsdaten",
        "tenant.lizenzen",
        "budget.kuendigung",
        "budget.prognose",
        "monitoring.dns_fehlgeschlagen",
        "monitoring.zabbix_fehler",
        "monitoring.zabbix_dienstkonto",
        "monitoring.zabbix_warnung",
        "monitoring.fortigate_fehler",
        "monitoring.fortigate_befund",
        "monitoring.fortigate_regelwerk",
        "monitoring.netbird_fehler",
        "monitoring.netbird_hinweis",
        "monitoring.netbird_aenderung",
        "tickets.neu",
        "tickets.verschoben",
        "tickets.frist_ueberschritten",
        "tickets.ausnahme",
        "bestand.abgleich_fehlgeschlagen",
        "rueckmeldung.neu",
        "kern.auftrag_fehlgeschlagen",
    }
)

BUDGET_MODULE = "IT-Budget"
BUDGET_ITEMS_KIND = "budget.posten_neu"
BUDGET_ITEMS_LABEL = "Neue Budgetposten von anderen"
BUDGET_INVOICES_KIND = "budget.rechnung_neu"
BUDGET_INVOICES_LABEL = "Neue Rechnungen von anderen"

DOKU_KIND = "doku.geaendert"
DOKU_MODULE = "Dokumentation"
DOKU_LABEL = "Seiten, die andere geändert haben"


def level_of(kind: str) -> Level:
    if kind in NEEDS_YOU:
        return "braucht_dich"
    if kind in IMPORTANT:
        return "wichtig"
    return "info"


class CatchupItem(BaseModel):
    title: str
    link: str
    at: datetime
    read: bool


class CatchupEntry(BaseModel):
    kind: str
    module: str
    label: str
    count: int
    at: datetime
    items: list[CatchupItem]


class CatchupLevel(BaseModel):
    level: Level
    label: str
    count: int
    entries: list[CatchupEntry]


class ModuleCount(BaseModel):
    module: str
    total: int
    needs_you: int
    important: int


class CatchupOut(BaseModel):
    period: Period
    since: datetime
    total: int
    levels: list[CatchupLevel]
    # Zahlen je Bereich im gewählten Zeitraum, ohne Filter nach Bereich
    modules: list[ModuleCount]


class Highlight(BaseModel):
    level: Level
    module: str
    label: str
    title: str
    link: str
    at: datetime


class SummaryOut(BaseModel):
    since: datetime
    total: int
    needs_you: int
    important: int
    modules: list[ModuleCount]
    # Die neuesten Einträge im Klartext: erst „Braucht dich“, dann „Wichtig“
    highlights: list[Highlight]
    # Bereiche, aus denen es Einträge „Zur Info“ gibt
    info_modules: list[str]


class PeriodIn(BaseModel):
    period: Period


class SeenOut(BaseModel):
    since: datetime


def _user_row(db: Session, user: CurrentUser) -> User:
    row = db.get(User, user.user_id)
    if row is None:  # Sitzung ohne Person gibt es nicht; nur zur Sicherheit
        raise LookupError("Person fehlt")
    return row


def visit_since(row: User, now: datetime) -> datetime:
    since = row.catchup_since or now - FIRST_VISIT
    return max(since, now - MAX_BACK)


def touch_visit(row: User, now: datetime) -> None:
    """Startseite geöffnet: nach einer Pause beginnt ein neuer Besuch."""
    if row.catchup_visit_at is None or now - row.catchup_visit_at > VISIT_GAP:
        row.catchup_since = row.catchup_visit_at or now - FIRST_VISIT
    row.catchup_visit_at = now


def _period_since(row: User, period: str, now: datetime) -> datetime:
    if period in PERIODS:
        return now - PERIODS[period]
    return visit_since(row, now)


def _doku_items(db: Session, user: CurrentUser, since: datetime) -> list[CatchupItem]:
    if not user.has_any_role(Role.DOKU_USER, Role.DOKU_ADMIN):
        return []
    # Erst hier laden: die Doku hängt selbst vom Kern ab
    from werkbank.modules.doku.access import load_access
    from werkbank.modules.doku.overview_api import readable_pages

    access = load_access(db, user)
    visible, _, _ = readable_pages(db, access)
    pages = [
        page
        for page in visible.values()
        if page.updated_at > since and page.updated_by_name != access.name
    ]
    pages.sort(key=lambda page: page.updated_at, reverse=True)
    return [
        CatchupItem(title=page.title, link=f"/doku/seite/{page.id}", at=page.updated_at, read=True)
        for page in pages
    ]


def _budget_entries(db: Session, user: CurrentUser, since: datetime) -> list[CatchupEntry]:
    """Für die Budget-Verwaltung: neue Posten und Rechnungen, die andere angelegt haben.

    Direkt aus dem IT-Budget, nicht aus den Benachrichtigungen, damit auch gleich gebuchte
    Rechnungen und Posten (für die es keine Benachrichtigung gibt) erscheinen.
    """
    if not user.has_any_role(Role.BUDGET_MANAGER):
        return []
    # Erst hier laden: das IT-Budget hängt selbst vom Kern ab
    from werkbank.modules.budget.models import BudgetInvoice, BudgetItem, BudgetPartner
    from werkbank.modules.budget.numbers import item_number

    own_items = (
        select(AuditLog.object_id)
        .where(
            AuditLog.action == "budget.posten_angelegt",
            AuditLog.user_id == user.user_id,
            AuditLog.occurred_at > since,
        )
        .scalar_subquery()
    )
    items = db.scalars(
        select(BudgetItem)
        .where(BudgetItem.created_at > since, cast(BudgetItem.id, String).not_in(own_items))
        .order_by(BudgetItem.created_at.desc(), BudgetItem.id.desc())
        .limit(ROWS_MAX)
    ).all()
    invoices = db.execute(
        select(BudgetInvoice, BudgetPartner.name)
        .join(BudgetPartner, BudgetPartner.id == BudgetInvoice.invoicer_id)
        .where(
            BudgetInvoice.created_at > since,
            or_(BudgetInvoice.created_by.is_(None), BudgetInvoice.created_by != user.user_id),
        )
        .order_by(BudgetInvoice.created_at.desc(), BudgetInvoice.id.desc())
        .limit(ROWS_MAX)
    ).all()
    out: list[CatchupEntry] = []
    if items:
        out.append(
            CatchupEntry(
                kind=BUDGET_ITEMS_KIND,
                module=BUDGET_MODULE,
                label=BUDGET_ITEMS_LABEL,
                count=len(items),
                at=items[0].created_at,
                items=[
                    CatchupItem(
                        title=f"{item_number(row.number_year, row.number_seq)} {row.name}",
                        link=f"/budget/posten/{row.id}",
                        at=row.created_at,
                        read=True,
                    )
                    for row in items[:ITEMS_MAX]
                ],
            )
        )
    if invoices:
        out.append(
            CatchupEntry(
                kind=BUDGET_INVOICES_KIND,
                module=BUDGET_MODULE,
                label=BUDGET_INVOICES_LABEL,
                count=len(invoices),
                at=invoices[0][0].created_at,
                items=[
                    CatchupItem(
                        title=f"Rechnung {invoice.label} von {partner}"
                        + (" · gebucht" if invoice.status == "gebucht" else ""),
                        link=f"/budget/rechnungen/{invoice.id}",
                        at=invoice.created_at,
                        read=True,
                    )
                    for invoice, partner in invoices[:ITEMS_MAX]
                ],
            )
        )
    return out


def collect(db: Session, user: CurrentUser, since: datetime) -> list[tuple[Level, CatchupEntry]]:
    """Alle Einträge seit dem Zeitpunkt, gebündelt je Art, neueste zuerst."""
    rows = db.scalars(
        select(Notification)
        .where(
            Notification.user_id == user.user_id,
            Notification.kind.in_(allowed_kinds(user)),
            Notification.created_at > since,
        )
        .order_by(Notification.created_at.desc(), Notification.id.desc())
        .limit(ROWS_MAX)
    ).all()
    grouped: dict[str, list[CatchupItem]] = {}
    for row in rows:
        grouped.setdefault(row.kind, []).append(
            CatchupItem(
                title=row.title, link=row.link, at=row.created_at, read=row.read_at is not None
            )
        )
    result: list[tuple[Level, CatchupEntry]] = []
    for kind, items in grouped.items():
        info = KINDS[kind]
        result.append(
            (
                level_of(kind),
                CatchupEntry(
                    kind=kind,
                    module=info.module,
                    label=info.label,
                    count=len(items),
                    at=items[0].at,
                    items=items[:ITEMS_MAX],
                ),
            )
        )
    doku = _doku_items(db, user, since)
    if doku:
        result.append(
            (
                "info",
                CatchupEntry(
                    kind=DOKU_KIND,
                    module=DOKU_MODULE,
                    label=DOKU_LABEL,
                    count=len(doku),
                    at=doku[0].at,
                    items=doku[:ITEMS_MAX],
                ),
            )
        )
    result.extend(("info", entry) for entry in _budget_entries(db, user, since))
    result.sort(key=lambda pair: pair[1].at, reverse=True)
    return result


def module_counts(entries: list[tuple[Level, CatchupEntry]]) -> list[ModuleCount]:
    counts: dict[str, ModuleCount] = {}
    for level, entry in entries:
        item = counts.setdefault(
            entry.module, ModuleCount(module=entry.module, total=0, needs_you=0, important=0)
        )
        item.total += entry.count
        if level == "braucht_dich":
            item.needs_you += entry.count
        elif level == "wichtig":
            item.important += entry.count
    return sorted(counts.values(), key=lambda m: (-m.needs_you, -m.important, -m.total, m.module))


def highlights(entries: list[tuple[Level, CatchupEntry]]) -> list[Highlight]:
    """Was auf der Startseite einzeln steht: „Braucht dich“ vor „Wichtig“, je das Neueste zuerst."""
    found = [
        Highlight(
            level=level,
            module=entry.module,
            label=entry.label,
            title=item.title,
            link=item.link,
            at=item.at,
        )
        for level, entry in entries
        if level != "info"
        for item in entry.items
    ]
    found.sort(key=lambda item: item.at, reverse=True)
    found.sort(key=lambda item: item.level != "braucht_dich")
    return found[:HIGHLIGHTS_MAX]


router = APIRouter(prefix="/api/catchup")


@router.get("")
def catchup(
    user: CurrentUserDep,
    db: DbDep,
    period: Annotated[Period | None, Query()] = None,
    bereich: Annotated[str | None, Query(max_length=64)] = None,
) -> CatchupOut:
    """Was im Zeitraum passiert ist; ohne Zeitraum der zuletzt gewählte."""
    row = _user_row(db, user)
    chosen: Period = period or row.catchup_period  # type: ignore[assignment]
    if chosen not in ("besuch", *PERIODS):
        chosen = "besuch"
    now = now_utc()
    since = _period_since(row, chosen, now)
    entries = collect(db, user, since)
    modules = module_counts(entries)
    if bereich:
        entries = [pair for pair in entries if pair[1].module == bereich]
    levels = []
    for level, label in LEVEL_LABELS.items():
        own = [entry for lvl, entry in entries if lvl == level]
        levels.append(
            CatchupLevel(
                level=level,  # type: ignore[arg-type]
                label=label,
                count=sum(entry.count for entry in own),
                entries=own,
            )
        )
    return CatchupOut(
        period=chosen,
        since=since,
        total=sum(level.count for level in levels),
        levels=levels,
        modules=modules,
    )


@router.get("/summary")
def summary(user: CurrentUserDep, db: DbDep) -> SummaryOut:
    """Für die Startseite: zählt den Besuch und fasst „seit letztem Besuch“ zusammen."""
    row = _user_row(db, user)
    now = now_utc()
    touch_visit(row, now)
    db.commit()
    since = visit_since(row, now)
    entries = collect(db, user, since)
    modules = module_counts(entries)
    return SummaryOut(
        since=since,
        total=sum(m.total for m in modules),
        needs_you=sum(m.needs_you for m in modules),
        important=sum(m.important for m in modules),
        modules=modules,
        highlights=highlights(entries),
        info_modules=sorted({entry.module for level, entry in entries if level == "info"}),
    )


@router.put("/period")
def set_period(body: PeriodIn, user: CurrentUserDep, db: DbDep) -> PeriodIn:
    """Gewählten Zeitraum merken (je Person, auf allen Geräten)."""
    row = _user_row(db, user)
    row.catchup_period = body.period
    db.commit()
    return body


@router.post("/seen")
def mark_seen(user: CurrentUserDep, db: DbDep) -> SeenOut:
    """„Alles gesehen“: „seit letztem Besuch“ beginnt jetzt."""
    row = _user_row(db, user)
    now = now_utc()
    row.catchup_since = now
    row.catchup_visit_at = now
    db.commit()
    return SeenOut(since=now)
