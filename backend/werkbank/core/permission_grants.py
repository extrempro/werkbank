"""Verwaltung, Seite Berechtigungen, Vorschau: Freigaben, die ein Recht ergänzen.

In manchen Bereichen reicht die Stufe allein nicht: Tickets, Dokumentation und IT-Projekte hängen
an Rollen oder Mitgliedschaften der Person, Zabbix, NetBird und die internen Netze an Freigaben je
Bereich. Die Vorschau nennt die Bereiche beim Namen, Arbeitsbereiche der Dokumentation und Projekte
nur als Zahl: Ihre Namen sind schon Inhalt, und die Verwaltung gibt kein Recht auf Inhalte.
"""

import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.models import PermissionProfile, User, UserPermissionProfile

if TYPE_CHECKING:
    from werkbank.modules.tickets.access import Group, GroupSource, Member


@dataclass(frozen=True)
class AreaGrant:
    """Freigabe für einen Bereich."""

    name: str
    # Recht im Bereich, z. B. „Lesen“ oder „Pflegen“
    right: str
    # Profil, aus dem die Freigabe kommt; None: direkt an der Person
    profile: str | None = None
    # Darf zusätzlich andere Bereiche einsehen
    others: bool = False


@dataclass(frozen=True)
class Grant:
    """Freigaben zu einem Recht."""

    # None: hängt an der Person, für ein Profil also nicht zu beantworten
    count: int | None
    # False: Es gibt noch keine Bereiche, dann gilt die Stufe ohne Freigaben
    areas_exist: bool = True
    areas: tuple[AreaGrant, ...] = ()
    # Nur Tickets: verwaltet mindestens einen Bereich und sieht damit dessen Einstellungen
    manages: bool = False
    # Nur Tickets: Gruppen aus Entra gerade nicht abrufbar, Rollen über Gruppen fehlen dann
    groups_missing: bool = False


def _area_grants(
    db: Session, *, user_id: uuid.UUID | None, profile_ids: list[int]
) -> dict[str, Grant]:
    """Freigaben je Bereich in Zabbix, NetBird und den internen Netzen (gilt auch für Racks)."""
    from werkbank.modules.monitoring.netbird.areas import ROLE_LABELS as NB_LABELS
    from werkbank.modules.monitoring.netbird.models import NbArea, NbAreaGrant
    from werkbank.modules.monitoring.zabbix.areas import ROLE_LABELS as ZBX_LABELS
    from werkbank.modules.monitoring.zabbix.models import ZbxArea, ZbxAreaGrant
    from werkbank.modules.network.models import NetArea, NetAreaGrant

    profiles = dict(
        db.execute(
            select(PermissionProfile.id, PermissionProfile.name).where(
                PermissionProfile.id.in_(profile_ids)
            )
        ).all()
    )
    # Freigaben für Netze kennen nur ein Recht: pflegen
    sources: tuple[tuple[tuple[str, ...], Any, Any, dict[str, str] | None], ...] = (
        (("monitoring",), ZbxArea, ZbxAreaGrant, ZBX_LABELS),
        (("netbird",), NbArea, NbAreaGrant, NB_LABELS),
        (("netz", "racks"), NetArea, NetAreaGrant, None),
    )
    result: dict[str, Grant] = {}
    for keys, area, grant, labels in sources:
        targets: list[ColumnElement[bool]] = [grant.profile_id.in_(profile_ids)]
        if user_id is not None:
            targets.append(grant.user_id == user_id)
        rows = db.execute(
            select(area.name, grant)
            .join(grant, grant.area_id == area.id)
            .where(or_(*targets))
            .order_by(func.lower(area.name), grant.id)
        ).all()
        areas = tuple(
            AreaGrant(
                name=name,
                right="Pflegen" if labels is None else labels.get(row.role, row.role),
                profile=profiles.get(row.profile_id),
                others=labels is not None and bool(row.others),
            )
            for name, row in rows
        )
        exist = db.scalar(select(func.count()).select_from(area)) or 0
        for key in keys:
            result[key] = Grant(count=len(areas), areas_exist=exist > 0, areas=areas)
    return result


def profile_grants(db: Session, profile_id: int | None) -> dict[str, Grant]:
    """Was ein Profil mitbringt; ``None``: ein neues, noch nicht gespeichertes Profil."""
    personal = {key: Grant(count=None) for key in ("tickets", "doku", "projekte")}
    ids = [] if profile_id is None else [profile_id]
    return personal | _area_grants(db, user_id=None, profile_ids=ids)


class _WatchedSource:
    """Merkt sich, ob die Abfrage der Gruppen scheitert: `granted_roles` behandelt das wie „keine
    Gruppen“ (kein Zugriff), die Vorschau soll den Grund nennen."""

    def __init__(self, source: GroupSource, error: type[Exception]) -> None:
        self._source = source
        self._error = error
        self.failed = False

    def member_of(self, oid: str) -> set[str]:
        try:
            return self._source.member_of(oid)
        except self._error:
            self.failed = True
            raise

    def members(self, group_oid: str) -> list[Member]:
        return self._source.members(group_oid)

    def search_groups(self, query: str) -> list[Group]:
        return self._source.search_groups(query)


def _ticket_grants(db: Session, settings: Settings, oid: str) -> Grant:
    from werkbank.modules.tickets.access import GroupSourceError, granted_roles, group_source
    from werkbank.modules.tickets.models import AREA_ADMIN, TicketArea

    source = _WatchedSource(group_source(db, settings), GroupSourceError)
    roles = granted_roles(db, settings, source, oid)
    names = db.execute(
        select(TicketArea.id, TicketArea.name)
        .where(TicketArea.id.in_(roles))
        .order_by(func.lower(TicketArea.name))
    )
    areas = tuple(
        AreaGrant(
            name=name,
            right="Bereichsverwaltung" if roles[area_id] == AREA_ADMIN else "Bearbeiten",
        )
        for area_id, name in names
    )
    return Grant(
        count=len(areas),
        areas=areas,
        manages=AREA_ADMIN in roles.values(),
        groups_missing=source.failed,
    )


def _doku_spaces(db: Session, oid: str) -> int:
    """Wie load_access in der Dokumentation: Mitglied oder eigene Rechte an einer Seite."""
    from werkbank.modules.doku.models import ROLE_NONE, DokuPage, DokuPageRight, DokuSpaceMember

    spaces = set(db.scalars(select(DokuSpaceMember.space_id).where(DokuSpaceMember.oid == oid)))
    spaces |= set(
        db.scalars(
            select(DokuPage.space_id)
            .join(DokuPageRight, DokuPageRight.page_id == DokuPage.id)
            .where(
                DokuPageRight.oid == oid,
                DokuPageRight.role != ROLE_NONE,
                DokuPage.own_rights.is_(True),
                DokuPage.deleted_at.is_(None),
            )
        )
    )
    return len(spaces)


def person_grants(db: Session, settings: Settings, person: User) -> dict[str, Grant]:
    """Was eine Person mitbringt, über ihre Profile und direkt."""
    from werkbank.modules.projects.models import ProjectMember

    oid = person.entra_oid.lower()
    projects = db.scalar(
        select(func.count()).select_from(ProjectMember).where(ProjectMember.oid == oid)
    )
    profile_ids = list(
        db.scalars(
            select(UserPermissionProfile.profile_id).where(
                UserPermissionProfile.user_id == person.id
            )
        )
    )
    return {
        "doku": Grant(count=_doku_spaces(db, oid)),
        "projekte": Grant(count=projects or 0),
        **_area_grants(db, user_id=person.id, profile_ids=profile_ids),
        # Zuletzt: Die Abfrage der Entra-Gruppen speichert ihren Zwischenstand (Commit)
        "tickets": _ticket_grants(db, settings, oid),
    }
