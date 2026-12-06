"""Rechte je Projekt (spec.md, IT-Projekte, „Mitglieder und Rechte“).

Wer ein Projekt sieht und was er darin darf, ergibt sich aus:

- **Projekte-Verwaltung** (Rolle `Projekte.Admin`): alle Projekte, alle Rechte.
- **Mitgliedschaft**: Projektleitung darf alles, auch Einstellungen, Module und Mitglieder.
  Mitarbeit und Lesen haben je Modul ein eigenes Recht (kein Zugriff, Lesen, Bearbeiten).
- **Offene Projekte** (`members_only = false`, so wurden alle Projekte vor den Rechten je Projekt
  übernommen): Wer Projekte bearbeiten darf, darf darin alles wie bisher; Leser lesen alles.
  Ist die Person zusätzlich Mitglied, gilt jeweils das höhere Recht.

Ausgeschaltete Module gibt es für niemanden; die Einstellungen bleiben für die Leitung erreichbar.
"""

from dataclasses import dataclass, field
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.models import User
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.projects.models import Project, ProjectMember

Right = Literal["none", "read", "write"]
MemberRole = Literal["leitung", "mitarbeit", "lesen"]

# Module mit eigenem Recht je Mitglied
RIGHT_MODULES: tuple[str, ...] = ("budget", "zeitplan", "jour_fixe", "aufgaben", "nachweise")
# Module, die sich je Projekt ein- und ausschalten lassen
OPTIONAL_MODULES: tuple[str, ...] = (*RIGHT_MODULES, "links", "software")
MEMBER_ROLES: tuple[str, ...] = ("leitung", "mitarbeit", "lesen")
RANK: dict[str, int] = {"none": 0, "read": 1, "write": 2}

# Vorgaben je Rolle, wenn die Projektleitung nichts anderes festlegt
DEFAULT_RIGHTS: dict[str, dict[str, Right]] = {
    "mitarbeit": {
        "budget": "read",
        "zeitplan": "write",
        "jour_fixe": "write",
        "aufgaben": "write",
        "nachweise": "write",
    },
    "lesen": {
        "budget": "none",
        "zeitplan": "read",
        "jour_fixe": "read",
        "aufgaben": "read",
        "nachweise": "read",
    },
}
ALL_WRITE: dict[str, Right] = dict.fromkeys(RIGHT_MODULES, "write")
ALL_READ: dict[str, Right] = dict.fromkeys(RIGHT_MODULES, "read")
NO_RIGHTS: dict[str, Right] = dict.fromkeys(RIGHT_MODULES, "none")


@dataclass(frozen=True)
class ProjectAccess:
    """Was eine Person in einem Projekt darf."""

    visible: bool
    # Einstellungen, Module, Mitglieder, Ansprechpartner, Projekt löschen
    manage: bool
    rights: dict[str, Right] = field(default_factory=lambda: dict(NO_RIGHTS))
    # Rolle als Mitglied; None: kein Mitglied
    member_role: str | None = None

    def can_read(self, module: str) -> bool:
        return RANK[self.rights.get(module, "none")] >= RANK["read"]

    def can_write(self, module: str) -> bool:
        return self.rights.get(module, "none") == "write"


def user_oid(db: Session, user: CurrentUser) -> str | None:
    oid = db.scalar(select(User.entra_oid).where(User.id == user.user_id))
    return oid.lower() if oid else None


def is_admin(user: CurrentUser) -> bool:
    return user.has_any_role(Role.PROJECTS_ADMIN)


def has_area_role(user: CurrentUser) -> bool:
    return user.has_any_role(Role.PROJECTS_READER, Role.PROJECTS_EDITOR, Role.PROJECTS_ADMIN)


def clean_rights(role: str, rights: dict[str, str] | None) -> dict[str, Right]:
    """Rechte eines Mitglieds: Leitung darf alles, sonst Vorgabe der Rolle mit Abweichungen."""
    if role == "leitung":
        return dict(ALL_WRITE)
    base: dict[str, Right] = dict(DEFAULT_RIGHTS.get(role, NO_RIGHTS))
    for module, value in (rights or {}).items():
        if module in base and value in RANK:
            base[module] = value  # type: ignore[assignment]
    if role == "lesen":
        # Lesen bleibt Lesen: höchstens Lesen je Modul
        base = {m: ("read" if v == "write" else v) for m, v in base.items()}
    return base


def _higher(a: dict[str, Right], b: dict[str, Right]) -> dict[str, Right]:
    return {m: (a[m] if RANK[a[m]] >= RANK[b[m]] else b[m]) for m in RIGHT_MODULES}


def access_for(
    user: CurrentUser,
    project: Project,
    member: ProjectMember | None,
) -> ProjectAccess:
    if not has_area_role(user):
        # Ohne Recht auf IT-Projekte hilft auch eine Mitgliedschaft nicht (Eintrittskarte).
        return ProjectAccess(False, False, dict(NO_RIGHTS), None)
    if is_admin(user):
        access = ProjectAccess(True, True, dict(ALL_WRITE), member.role if member else None)
    else:
        visible = False
        manage = False
        rights: dict[str, Right] = dict(NO_RIGHTS)
        if member is not None:
            visible = True
            manage = member.role == "leitung"
            rights = clean_rights(member.role, member.rights)
        if not project.members_only and has_area_role(user):
            visible = True
            if user.has_any_role(Role.PROJECTS_EDITOR):
                manage = True
                rights = dict(ALL_WRITE)
            else:
                rights = _higher(rights, ALL_READ)
        access = ProjectAccess(visible, manage, rights, member.role if member else None)
    enabled = set(project.modules or [])
    return ProjectAccess(
        access.visible,
        access.manage,
        {m: (v if m in enabled else "none") for m, v in access.rights.items()},
        access.member_role,
    )


def load_access(db: Session, user: CurrentUser, project: Project) -> ProjectAccess:
    oid = user_oid(db, user)
    member = db.get(ProjectMember, (project.id, oid)) if oid else None
    return access_for(user, project, member)


def visible_projects(db: Session, user: CurrentUser) -> dict[int, ProjectAccess]:
    """Alle Projekte, die die Person sieht, mit ihren Rechten."""
    projects = db.scalars(select(Project)).all()
    oid = user_oid(db, user)
    members: dict[int, ProjectMember] = {}
    if oid:
        members = {
            row.project_id: row
            for row in db.scalars(select(ProjectMember).where(ProjectMember.oid == oid)).all()
        }
    out: dict[int, ProjectAccess] = {}
    for project in projects:
        access = access_for(user, project, members.get(project.id))
        if access.visible:
            out[project.id] = access
    return out


def manages_any(db: Session, user: CurrentUser) -> bool:
    """Darf die Person irgendwo Mitglieder oder Ansprechpartner pflegen (für die Suche)?"""
    if is_admin(user) or user.has_any_role(Role.PROJECTS_EDITOR):
        return True
    return any(access.manage for access in visible_projects(db, user).values())
