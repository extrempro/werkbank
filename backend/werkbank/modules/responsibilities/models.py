"""Tabellen der Zuständigkeiten im IT-Bestand.

Eine Zuständigkeit sagt, wer für einen Gegenstand (Software, Laufwerk, Team) in welcher Rolle
zuständig ist. Bei Teams kommen die Besitzer zusätzlich aus Entra (``responsibility_team_owners``,
täglicher Abgleich). Die Rollen pflegt die IT selbst. Zuständig ist in der Regel eine Stelle aus
dem Stellenplan (die Person kommt aus der Stelle), als Ausnahme eine Person aus Entra (Objekt-ID
und Name) oder extern ein Ansprechpartner aus dem IT-Budget.

Jeder Gegenstand hat genau eine Zeile in ``responsibility_subjects``; ihre ID ist die ID in der
Liste der Zuständigkeiten (auch für Auswahl und Mehrfachaktionen).
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from werkbank.db import Base

# Verweise auf Software, IT-Budget, Stellen und Tickets; die Tabellen müssen mit registriert sein.
from werkbank.modules.budget import models as _budget_models  # noqa: F401
from werkbank.modules.inventory import models as _inventory_models  # noqa: F401
from werkbank.modules.software import models as _software_models  # noqa: F401
from werkbank.modules.tickets import models as _tickets_models  # noqa: F401

# Arten von Gegenständen
SUBJECT_KINDS: tuple[str, ...] = ("software", "laufwerk", "team")
PERSON_KINDS: tuple[str, ...] = ("stelle", "intern", "extern")


class ResponsibilityRole(Base):
    """Eine Rolle, z. B. „verantwortlich“ oder „gibt Zugriffe frei“."""

    __tablename__ = "responsibility_roles"
    __table_args__ = (Index("uq_responsibility_roles_name", text("lower(name)"), unique=True),)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # Für welche Arten die Rolle angeboten wird
    for_software: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    for_drive: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    for_team: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    # Fehlt die Rolle bei einem Gegenstand dieser Art, zeigt die Liste einen Hinweis
    required_software: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    required_drive: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    required_team: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    # Auch Ansprechpartner von außen (aus dem IT-Budget)
    allow_external: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    # Nicht mehr angebotene Rollen bleiben an bestehenden Einträgen stehen
    offered: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Drive(Base):
    """Ein Laufwerk oder eine Freigabe, z. B. auf einer NAS (von Hand eingetragen)."""

    __tablename__ = "responsibility_drives"
    __table_args__ = (Index("uq_responsibility_drives_name", text("lower(name)"), unique=True),)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    # z. B. \\nas-a\Planung
    path: Mapped[str] = mapped_column(String(260), default="", server_default="")
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Team(Base):
    """Ein Team aus Microsoft Teams (Microsoft-365-Gruppe), von der IT eingetragen."""

    __tablename__ = "responsibility_teams"

    id: Mapped[int] = mapped_column(primary_key=True)
    group_oid: Mapped[str] = mapped_column(String(36), unique=True)
    name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    description: Mapped[str] = mapped_column(String(500), default="", server_default="")
    synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sync_error: Mapped[str] = mapped_column(String(300), default="", server_default="")
    # In Entra nicht mehr gefunden (gelöscht); bleibt stehen, bis die IT es austrägt
    gone: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TeamOwner(Base):
    """Stand des letzten Abgleichs: ein Besitzer des Teams (Person) aus Entra."""

    __tablename__ = "responsibility_team_owners"

    team_id: Mapped[int] = mapped_column(
        ForeignKey("responsibility_teams.id", ondelete="CASCADE"), primary_key=True
    )
    oid: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


class Subject(Base):
    """Ein Gegenstand mit Zuständigkeiten: verweist auf genau eine Software, ein Laufwerk oder
    ein Team."""

    __tablename__ = "responsibility_subjects"
    __table_args__ = (
        CheckConstraint("kind IN ('software', 'laufwerk', 'team')", name="kind"),
        CheckConstraint(
            "(kind = 'software') = (software_id IS NOT NULL) "
            "AND (kind = 'laufwerk') = (drive_id IS NOT NULL) "
            "AND (kind = 'team') = (team_id IS NOT NULL)",
            name="target",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(10))
    software_id: Mapped[int | None] = mapped_column(
        ForeignKey("software.id", ondelete="CASCADE"), unique=True
    )
    drive_id: Mapped[int | None] = mapped_column(
        ForeignKey("responsibility_drives.id", ondelete="CASCADE"), unique=True
    )
    team_id: Mapped[int | None] = mapped_column(
        ForeignKey("responsibility_teams.id", ondelete="CASCADE"), unique=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Responsibility(Base):
    """Wer in welcher Rolle für einen Gegenstand zuständig ist: Stelle, Person oder extern."""

    __tablename__ = "responsibilities"
    __table_args__ = (
        CheckConstraint("kind IN ('intern', 'extern', 'stelle')", name="kind"),
        CheckConstraint(
            "(kind = 'intern' AND oid IS NOT NULL AND budget_contact_id IS NULL "
            "AND inventory_position_id IS NULL) OR "
            "(kind = 'extern' AND oid IS NULL AND budget_contact_id IS NOT NULL "
            "AND inventory_position_id IS NULL) OR "
            "(kind = 'stelle' AND oid IS NULL AND budget_contact_id IS NULL "
            "AND inventory_position_id IS NOT NULL)",
            name="person",
        ),
        Index("uq_responsibilities_intern", "subject_id", "role_id", "oid", unique=True),
        Index(
            "uq_responsibilities_extern", "subject_id", "role_id", "budget_contact_id", unique=True
        ),
        Index(
            "uq_responsibilities_stelle",
            "subject_id",
            "role_id",
            "inventory_position_id",
            unique=True,
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    subject_id: Mapped[int] = mapped_column(
        ForeignKey("responsibility_subjects.id", ondelete="CASCADE"), index=True
    )
    role_id: Mapped[int] = mapped_column(
        ForeignKey("responsibility_roles.id", ondelete="RESTRICT"), index=True
    )
    kind: Mapped[str] = mapped_column(String(8))
    # Intern: Person aus Entra (Objekt-ID klein geschrieben) mit Namen zum Zeitpunkt des Eintrags
    oid: Mapped[str | None] = mapped_column(String(64), index=True)
    name: Mapped[str] = mapped_column(String(160), default="", server_default="")
    # Extern: Ansprechpartner aus dem IT-Budget
    budget_contact_id: Mapped[int | None] = mapped_column(
        ForeignKey("budget_contacts.id", ondelete="RESTRICT"), index=True
    )
    # Stelle: die Person kommt beim Lesen aus der Stelle (unbesetzt: Hinweis)
    inventory_position_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_positions.id", ondelete="RESTRICT"), index=True
    )
    # Person direkt, die beim Umzug auf Stellen keiner Stelle eindeutig zuzuordnen war
    needs_position: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TicketLink(Base):
    """Ein Ticket an einem Laufwerk oder Team (Software verknüpft der Bereich Software)."""

    __tablename__ = "responsibility_ticket_links"
    __table_args__ = (UniqueConstraint("ticket_id", "subject_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    subject_id: Mapped[int] = mapped_column(
        ForeignKey("responsibility_subjects.id", ondelete="CASCADE"), index=True
    )
    ticket_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tickets.id", ondelete="CASCADE"), index=True
    )
    created_by_name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TicketDismissal(Base):
    """„Passt nicht“: Der Vorschlag dieses Gegenstands kommt für das Ticket nicht wieder."""

    __tablename__ = "responsibility_ticket_dismissals"

    ticket_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tickets.id", ondelete="CASCADE"), primary_key=True
    )
    subject_id: Mapped[int] = mapped_column(
        ForeignKey("responsibility_subjects.id", ondelete="CASCADE"), primary_key=True
    )
