"""Aufgaben des Bereichs Software für die Startseite."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskItem
from werkbank.modules.projects.models import Project
from werkbank.modules.software.models import STATUS_RETIRED, Software, SoftwareProjectLink

MODULE_LABEL = "IT-Bestand"


def open_proposals(db: Session) -> list[tuple[Project, int]]:
    """Abgeschlossene Projekte mit offenen Vorschlägen zur Software (Projekt, Anzahl)."""
    counts: dict[int, int] = {}
    projects: dict[int, Project] = {}
    for link, project, software in db.execute(
        select(SoftwareProjectLink, Project, Software)
        .join(Project, Project.id == SoftwareProjectLink.project_id)
        .join(Software, Software.id == SoftwareProjectLink.software_id)
        .where(Project.status == "abgeschlossen", SoftwareProjectLink.proposal_done.is_(False))
    ).all():
        due = (link.kind == "einfuehrung" and software.status in ("planung", "einfuehrung")) or (
            link.kind == "abloesung" and software.status != STATUS_RETIRED
        )
        if due and "software" in (project.modules or []):
            counts[project.id] = counts.get(project.id, 0) + 1
            projects[project.id] = project
    return [(projects[pid], count) for pid, count in counts.items()]


def software_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Vorschläge aus abgeschlossenen Projekten für die, die Software verwalten."""
    if not user.has_any_role(Role.SOFTWARE_MANAGER):
        return []
    return [
        TaskItem(
            module=MODULE_LABEL,
            area="Software",
            title=f"Software aus „{project.name}“ in Betrieb nehmen",
            subtitle="Das Projekt ist abgeschlossen: Software in Betrieb oder außer Betrieb nehmen",
            link=f"/projekte/{project.id}/software",
            count=count,
        )
        for project, count in open_proposals(db)
    ]
