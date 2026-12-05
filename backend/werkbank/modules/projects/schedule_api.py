"""IT-Projekte: Zeitplan mit Phasen, Vorgängen und Meilensteinen (spec.md, IT-Projekte).

Abhängigkeiten werden nur geprüft und gemeldet, nichts verschiebt sich von selbst. Ein Vorgang
kann zusätzlich als Aufgabe geführt werden: Titel, Ende und Zuständige gehen in die Aufgabe,
„erledigt“ dort heißt 100 % hier und umgekehrt. Der ursprüngliche Plan hält Beginn und Ende
aller Einträge fest; die Oberfläche zeigt die Abweichung.

Exporte: Excel (alle Einträge) und Kalender (.ics) als Datei. Das PDF erzeugt der Browser aus
der Druckansicht.
"""

from datetime import date, datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.responses import Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep
from werkbank.core.sessions import now_utc
from werkbank.core.xlsx import Cell, Sheet, as_cell, download
from werkbank.modules.projects.api import (
    MODULE,
    ProjectId,
    Reader,
    _require,
    _single_line,
    client_ip,
)
from werkbank.modules.projects.models import (
    Project,
    ProjectMeeting,
    ProjectMember,
    ProjectScheduleItem,
    ProjectTask,
)

router = APIRouter(prefix="/api/projects")

ITEMS_MAX = 300
KIND_LABELS = {"phase": "Phase", "task": "Vorgang", "milestone": "Meilenstein"}


class ItemIn(BaseModel):
    kind: Literal["phase", "task", "milestone"]
    title: str = Field(min_length=1, max_length=160)
    starts_on: date
    ends_on: date
    phase_id: int | None = Field(default=None, ge=1)
    progress: int = Field(default=0, ge=0, le=100)
    owner_oid: str | None = Field(default=None, max_length=64)
    depends_on_id: int | None = Field(default=None, ge=1)
    with_task: bool = False

    @field_validator("title")
    @classmethod
    def plain(cls, value: str) -> str:
        value = _single_line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value

    @field_validator("starts_on", "ends_on")
    @classmethod
    def plausible(cls, value: date) -> date:
        if not 2000 <= value.year <= 2100:
            raise ValueError("Bitte ein gültiges Datum")
        return value

    @model_validator(mode="after")
    def consistent(self) -> ItemIn:
        if self.kind == "milestone":
            self.ends_on = self.starts_on
            self.progress = 100 if self.progress >= 100 else 0
        if self.ends_on < self.starts_on:
            raise ValueError("Das Ende liegt vor dem Beginn")
        if self.kind == "phase":
            self.phase_id = None
            self.with_task = False
            self.depends_on_id = None
        return self


class ItemOut(BaseModel):
    id: int
    kind: str
    title: str
    starts_on: date
    ends_on: date
    phase_id: int | None
    position: int
    progress: int
    owner_oid: str | None
    owner_name: str
    depends_on_id: int | None
    task_id: int | None
    base_starts_on: date | None
    base_ends_on: date | None
    # Tage, um die das Ende gegenüber dem ursprünglichen Plan später (+) oder früher (-) liegt
    delay_days: int | None
    overdue: bool
    # Verletzte Abhängigkeit: Vorschlag für Beginn und Ende
    conflict: bool
    suggest_starts_on: date | None
    suggest_ends_on: date | None


class MemberChoice(BaseModel):
    oid: str
    name: str


class SummaryOut(BaseModel):
    # Fortschritt der Vorgänge, gewichtet nach Dauer; None ohne Vorgänge
    progress: int | None
    next_milestone: ItemOut | None
    overdue: int
    end: date | None
    base_end: date | None
    # Größte Verspätung eines Eintrags gegenüber dem Plan
    worst: ItemOut | None


class ScheduleOut(BaseModel):
    items: list[ItemOut]
    summary: SummaryOut
    meetings: list[date]
    members: list[MemberChoice]
    baseline_at: datetime | None
    baseline_by: str
    project_start: date | None
    project_end: date | None
    can_edit: bool


def _items(db: Session, project_id: int) -> list[ProjectScheduleItem]:
    return list(
        db.scalars(
            select(ProjectScheduleItem)
            .where(ProjectScheduleItem.project_id == project_id)
            .order_by(
                ProjectScheduleItem.starts_on,
                ProjectScheduleItem.position,
                ProjectScheduleItem.id,
            )
        ).all()
    )


def _ordered(rows: list[ProjectScheduleItem]) -> list[ProjectScheduleItem]:
    """Phasen nach Beginn, darunter ihre Einträge; Einträge ohne Phase am Anfang."""
    phases = [r for r in rows if r.kind == "phase"]
    loose = [r for r in rows if r.kind != "phase" and r.phase_id is None]
    out = list(loose)
    for phase in phases:
        out.append(phase)
        out.extend(r for r in rows if r.kind != "phase" and r.phase_id == phase.id)
    return out


def _effective_progress(row: ProjectScheduleItem, tasks: dict[int, ProjectTask]) -> int:
    task = tasks.get(row.task_id) if row.task_id else None
    if task is not None and task.done:
        return 100
    return row.progress


def _out(
    row: ProjectScheduleItem,
    by_id: dict[int, ProjectScheduleItem],
    tasks: dict[int, ProjectTask],
    today: date,
) -> ItemOut:
    progress = _effective_progress(row, tasks)
    conflict = False
    suggest_start: date | None = None
    suggest_end: date | None = None
    dep = by_id.get(row.depends_on_id) if row.depends_on_id else None
    if dep is not None and row.starts_on <= dep.ends_on:
        conflict = True
        suggest_start = dep.ends_on + timedelta(days=1)
        suggest_end = suggest_start + (row.ends_on - row.starts_on)
    delay = (row.ends_on - row.base_ends_on).days if row.base_ends_on is not None else None
    return ItemOut(
        id=row.id,
        kind=row.kind,
        title=row.title,
        starts_on=row.starts_on,
        ends_on=row.ends_on,
        phase_id=row.phase_id,
        position=row.position,
        progress=progress,
        owner_oid=row.owner_oid,
        owner_name=row.owner_name,
        depends_on_id=row.depends_on_id,
        task_id=row.task_id,
        base_starts_on=row.base_starts_on,
        base_ends_on=row.base_ends_on,
        delay_days=delay,
        overdue=row.kind != "phase" and progress < 100 and row.ends_on < today,
        conflict=conflict,
        suggest_starts_on=suggest_start,
        suggest_ends_on=suggest_end,
    )


def _tasks(db: Session, rows: list[ProjectScheduleItem]) -> dict[int, ProjectTask]:
    ids = [r.task_id for r in rows if r.task_id]
    if not ids:
        return {}
    return {t.id: t for t in db.scalars(select(ProjectTask).where(ProjectTask.id.in_(ids))).all()}


def schedule_out(db: Session, project: Project, can_edit: bool) -> ScheduleOut:
    rows = _items(db, project.id)
    by_id = {r.id: r for r in rows}
    tasks = _tasks(db, rows)
    today = now_utc().date()
    items = [_out(r, by_id, tasks, today) for r in _ordered(rows)]
    work = [i for i in items if i.kind == "task"]
    total = sum((i.ends_on - i.starts_on).days + 1 for i in work)
    progress = (
        round(sum(((i.ends_on - i.starts_on).days + 1) * i.progress for i in work) / total)
        if total
        else None
    )
    upcoming = sorted(
        (i for i in items if i.kind == "milestone" and i.progress < 100),
        key=lambda i: i.starts_on,
    )
    dated = [i for i in items if i.kind != "phase"] or items
    based = [i for i in dated if i.base_ends_on is not None]
    late = [i for i in items if i.delay_days is not None and i.delay_days > 0]
    meetings = sorted(
        set(
            db.scalars(
                select(ProjectMeeting.held_on).where(ProjectMeeting.project_id == project.id)
            ).all()
        )
    )
    members = db.scalars(
        select(ProjectMember)
        .where(ProjectMember.project_id == project.id)
        .order_by(ProjectMember.name)
    ).all()
    return ScheduleOut(
        items=items,
        summary=SummaryOut(
            progress=progress,
            next_milestone=upcoming[0] if upcoming else None,
            overdue=sum(1 for i in items if i.overdue),
            end=max((i.ends_on for i in dated), default=None),
            base_end=max((i.base_ends_on for i in based if i.base_ends_on), default=None),
            worst=max(late, key=lambda i: i.delay_days or 0) if late else None,
        ),
        meetings=meetings,
        members=[MemberChoice(oid=m.oid, name=m.name or m.oid) for m in members],
        baseline_at=project.baseline_at,
        baseline_by=project.baseline_by,
        project_start=project.starts_on,
        project_end=project.ends_on,
        can_edit=can_edit,
    )


def _audit(
    db: Session,
    request: Request,
    user: Reader,
    action: str,
    project_id: int,
    details: dict[str, Any],
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"projekte.{action}",
        user_id=user.user_id,
        object_type="projekt",
        object_id=str(project_id),
        ip=client_ip(request),
        details=details,
    )


def _unprocessable(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)


def _item(db: Session, project_id: int, item_id: int) -> ProjectScheduleItem:
    row = db.get(ProjectScheduleItem, item_id)
    if row is None or row.project_id != project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    return row


def _apply(db: Session, project_id: int, row: ProjectScheduleItem, body: ItemIn) -> None:
    """Übernimmt die Angaben und prüft Phase, Abhängigkeit und Zuständige."""
    if body.phase_id is not None:
        phase = db.get(ProjectScheduleItem, body.phase_id)
        if phase is None or phase.project_id != project_id or phase.kind != "phase":
            raise _unprocessable("Bitte wähle eine Phase dieses Projekts.")
    if body.depends_on_id is not None:
        dep = db.get(ProjectScheduleItem, body.depends_on_id)
        if dep is None or dep.project_id != project_id or dep.kind == "phase":
            raise _unprocessable("Bitte wähle einen Vorgang oder Meilenstein dieses Projekts.")
        if row.id is not None and _creates_cycle(db, row.id, dep.id):
            raise _unprocessable("Die Abhängigkeit würde einen Kreis ergeben.")
    owner_name = ""
    owner_oid = (body.owner_oid or "").lower() or None
    if owner_oid is not None:
        member = db.get(ProjectMember, (project_id, owner_oid))
        if member is None:
            raise _unprocessable("Zuständig sein kann nur ein Mitglied des Projekts.")
        owner_name = member.name
    row.kind = body.kind
    row.title = body.title
    row.starts_on = body.starts_on
    row.ends_on = body.ends_on
    row.phase_id = body.phase_id
    row.progress = body.progress
    row.owner_oid = owner_oid
    row.owner_name = owner_name
    row.depends_on_id = body.depends_on_id
    if row.id is None:
        db.add(row)
    db.flush()
    _sync_task(db, project_id, row, body.with_task)


def _creates_cycle(db: Session, item_id: int, depends_on_id: int) -> bool:
    seen: set[int] = set()
    current: int | None = depends_on_id
    while current is not None and current not in seen:
        if current == item_id:
            return True
        seen.add(current)
        dep = db.get(ProjectScheduleItem, current)
        current = dep.depends_on_id if dep is not None else None
    return False


def _sync_task(db: Session, project_id: int, row: ProjectScheduleItem, wanted: bool) -> None:
    """Hält die Aufgabe zum Vorgang auf Stand (oder löst sie)."""
    task = db.get(ProjectTask, row.task_id) if row.task_id else None
    if not wanted or row.kind == "phase":
        if task is not None:
            row.task_id = None
        return
    done = row.progress >= 100
    if task is None:
        task = ProjectTask(project_id=project_id, text=row.title[:300])
        db.add(task)
        db.flush()
        row.task_id = task.id
    task.text = row.title[:300]
    task.owner = row.owner_name[:120]
    task.due_on = row.ends_on
    if task.done != done:
        task.done = done
        task.done_at = now_utc() if done else None


Kind = Annotated[str, Query(pattern="^(meilensteine|alle)$")]


@router.get("/{project_id}/schedule")
def read_schedule(project_id: ProjectId, user: Reader, db: DbDep) -> ScheduleOut:
    project, access = _require(db, user, project_id, "zeitplan")
    return schedule_out(db, project, access.can_write("zeitplan"))


@router.post("/{project_id}/schedule", status_code=status.HTTP_201_CREATED)
def create_item(
    request: Request, project_id: ProjectId, body: ItemIn, user: Reader, db: DbDep
) -> ScheduleOut:
    project, _ = _require(db, user, project_id, "zeitplan", write=True)
    count = len(_items(db, project.id))
    if count >= ITEMS_MAX:
        raise _unprocessable(f"Ein Zeitplan hat höchstens {ITEMS_MAX} Einträge.")
    row = ProjectScheduleItem(project_id=project.id, position=count)
    _apply(db, project.id, row, body)
    _audit(db, request, user, "zeitplan_angelegt", project.id, {"eintrag": row.id, "art": row.kind})
    db.commit()
    return schedule_out(db, project, True)


@router.put("/{project_id}/schedule/{item_id}")
def update_item(
    request: Request,
    project_id: ProjectId,
    item_id: ProjectId,
    body: ItemIn,
    user: Reader,
    db: DbDep,
) -> ScheduleOut:
    project, _ = _require(db, user, project_id, "zeitplan", write=True)
    row = _item(db, project.id, item_id)
    if row.kind != body.kind:
        raise _unprocessable("Die Art eines Eintrags lässt sich nicht ändern.")
    before = {"beginn": row.starts_on.isoformat(), "ende": row.ends_on.isoformat()}
    _apply(db, project.id, row, body)
    _audit(
        db,
        request,
        user,
        "zeitplan_geaendert",
        project.id,
        {
            "eintrag": row.id,
            "vorher": before,
            "nachher": {"beginn": row.starts_on.isoformat(), "ende": row.ends_on.isoformat()},
        },
    )
    db.commit()
    return schedule_out(db, project, True)


@router.delete("/{project_id}/schedule/{item_id}")
def delete_item(
    request: Request, project_id: ProjectId, item_id: ProjectId, user: Reader, db: DbDep
) -> ScheduleOut:
    """Löscht den Eintrag; eine Phase gibt ihre Einträge frei, eine verknüpfte Aufgabe bleibt."""
    project, _ = _require(db, user, project_id, "zeitplan", write=True)
    row = _item(db, project.id, item_id)
    kind = row.kind
    db.delete(row)
    _audit(db, request, user, "zeitplan_geloescht", project.id, {"eintrag": item_id, "art": kind})
    db.commit()
    return schedule_out(db, project, True)


@router.post("/{project_id}/schedule/baseline")
def save_baseline(request: Request, project_id: ProjectId, user: Reader, db: DbDep) -> ScheduleOut:
    """Hält Beginn und Ende aller Einträge als ursprünglichen Plan fest (überschreibt)."""
    project, _ = _require(db, user, project_id, "zeitplan", write=True)
    rows = _items(db, project.id)
    for row in rows:
        row.base_starts_on = row.starts_on
        row.base_ends_on = row.ends_on
    project.baseline_at = now_utc()
    project.baseline_by = user.display_name
    _audit(db, request, user, "zeitplan_plan_festgehalten", project.id, {"eintraege": len(rows)})
    db.commit()
    return schedule_out(db, project, True)


@router.get("/{project_id}/schedule/export.xlsx")
def export_excel(request: Request, project_id: ProjectId, user: Reader, db: DbDep) -> Response:
    project, access = _require(db, user, project_id, "zeitplan")
    data = schedule_out(db, project, access.can_write("zeitplan"))
    titles = {i.id: i.title for i in data.items}
    rows: list[list[Cell]] = [
        [
            "Art",
            "Phase",
            "Titel",
            "Beginn",
            "Ende",
            "Dauer (Tage)",
            "Fortschritt (%)",
            "Zuständig",
            "Hängt ab von",
            "Plan Beginn",
            "Plan Ende",
            "Abweichung Ende (Tage)",
            "Stand",
        ]
    ]
    for i in data.items:
        state = (
            "überfällig"
            if i.overdue
            else "erledigt"
            if i.progress >= 100 and i.kind != "phase"
            else ""
        )
        rows.append(
            [
                KIND_LABELS[i.kind],
                as_cell(titles.get(i.phase_id, "") if i.phase_id else ""),
                as_cell(i.title),
                i.starts_on,
                i.ends_on,
                (i.ends_on - i.starts_on).days + 1,
                i.progress if i.kind != "phase" else None,
                as_cell(i.owner_name),
                as_cell(titles.get(i.depends_on_id, "") if i.depends_on_id else ""),
                i.base_starts_on,
                i.base_ends_on,
                i.delay_days,
                as_cell(state),
            ]
        )
    _audit(db, request, user, "zeitplan_exportiert", project.id, {"format": "xlsx"})
    db.commit()
    return download([Sheet("Zeitplan", rows)], "zeitplan.xlsx")


def _ics_text(value: str) -> str:
    """Text für eine iCalendar-Eigenschaft: Sonderzeichen maskieren, keine Zeilenumbrüche."""
    value = " ".join(value.split())
    return value.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def _fold(line: str) -> list[str]:
    """Zeilen über 75 Byte nach RFC 5545 falten."""
    out: list[str] = []
    data = line.encode("utf-8")
    while len(data) > 75:
        cut = 75 if not out else 74
        while cut > 0 and (data[cut] & 0xC0) == 0x80:
            cut -= 1
        out.append(data[:cut].decode("utf-8"))
        data = data[cut:]
    out.append(data.decode("utf-8"))
    return [out[0], *(f" {part}" for part in out[1:])]


@router.get("/{project_id}/schedule/export.ics")
def export_calendar(
    request: Request,
    project_id: ProjectId,
    user: Reader,
    db: DbDep,
    umfang: Kind = "meilensteine",
) -> Response:
    """Meilensteine (oder alle Vorgänge und Meilensteine) als ganztägige Termine."""
    project, _ = _require(db, user, project_id, "zeitplan")
    rows = [
        r
        for r in _items(db, project.id)
        if r.kind == "milestone" or (umfang == "alle" and r.kind == "task")
    ]
    stamp = now_utc().strftime("%Y%m%dT%H%M%SZ")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Werkbank//IT-Projekte//DE",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{_ics_text(project.name)}",
    ]
    for r in rows:
        prefix = "◆ " if r.kind == "milestone" else ""
        lines += [
            "BEGIN:VEVENT",
            f"UID:werkbank-projekt-{project.id}-zeitplan-{r.id}",
            f"DTSTAMP:{stamp}",
            f"DTSTART;VALUE=DATE:{r.starts_on.strftime('%Y%m%d')}",
            f"DTEND;VALUE=DATE:{(r.ends_on + timedelta(days=1)).strftime('%Y%m%d')}",
            f"SUMMARY:{_ics_text(prefix + r.title)}",
            f"DESCRIPTION:{_ics_text(project.name)}",
            "TRANSP:TRANSPARENT",
            "END:VEVENT",
        ]
    lines.append("END:VCALENDAR")
    body = "\r\n".join(part for line in lines for part in _fold(line)) + "\r\n"
    _audit(
        db,
        request,
        user,
        "zeitplan_exportiert",
        project.id,
        {"format": "ics", "umfang": umfang, "eintraege": len(rows)},
    )
    db.commit()
    return Response(
        content=body.encode("utf-8"),
        media_type="text/calendar; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="zeitplan.ics"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
