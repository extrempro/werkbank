"""Tabellen des Bereichs IT-Projekte.

Die Kosten eines Projekts stehen nicht hier: Sie kommen aus den Budgetposten des IT-Budgets,
bei denen das Projekt ausgewählt ist (`budget_items.project_id`).
"""

import uuid
from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from werkbank.db import Base


class Project(Base):
    """Ein IT-Projekt mit Laufzeit und veranschlagtem Budget."""

    __tablename__ = "projects"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160), unique=True)
    description: Mapped[str] = mapped_column(String(500), default="", server_default="")
    # geplant, aktiv, pausiert oder abgeschlossen
    status: Mapped[str] = mapped_column(String(16), default="aktiv", server_default="aktiv")
    starts_on: Mapped[date | None] = mapped_column(Date)
    ends_on: Mapped[date | None] = mapped_column(Date)
    # Veranschlagtes Budget für die ganze Laufzeit (brutto, in Cent); None: nicht hinterlegt
    budget_cents: Mapped[int | None] = mapped_column(BigInteger)
    budget_approved_on: Mapped[date | None] = mapped_column(Date)
    budget_note: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # Eingeschaltete Module (OPTIONAL_MODULES in access.py); die Übersicht ist immer da.
    modules: Mapped[list[str]] = mapped_column(
        JSONB,
        default=lambda: ["budget", "zeitplan", "jour_fixe", "aufgaben", "nachweise", "links"],
        server_default=sql_text(
            '\'["budget", "zeitplan", "jour_fixe", "aufgaben", "nachweise", "links"]\'::jsonb'
        ),
    )
    # Wann und von wem der ursprüngliche Plan des Zeitplans festgehalten wurde
    baseline_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    baseline_by: Mapped[str] = mapped_column(String(256), default="", server_default="")
    # True: nur Mitglieder (und Projekte-Verwaltung) sehen das Projekt.
    # False: alle mit Recht auf IT-Projekte, wie vor den Rechten je Projekt.
    members_only: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=sql_text("true")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class ProjectMember(Base):
    """Eine Person im Projekt (aus Entra) mit Rolle und Rechten je Modul."""

    __tablename__ = "project_members"

    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True
    )
    oid: Mapped[str] = mapped_column(String(64), primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    # „leitung“, „mitarbeit“ oder „lesen“
    role: Mapped[str] = mapped_column(String(16))
    # Je Modul „none“, „read“ oder „write“ (nur für Mitarbeit und Lesen)
    rights: Mapped[dict[str, str]] = mapped_column(
        JSONB, default=dict, server_default=sql_text("'{}'::jsonb")
    )


class ProjectContact(Base):
    """Ein Ansprechpartner im Projekt: intern eine Person aus Entra, extern ein Ansprechpartner
    eines Partners aus dem IT-Budget. Einträge ohne Objekt-ID bzw. Partner stammen aus der
    Zeit, als Ansprechpartner Freitext waren."""

    __tablename__ = "project_contacts"

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    # „intern“ oder „extern“
    kind: Mapped[str] = mapped_column(String(8))
    oid: Mapped[str | None] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(160), default="", server_default="")
    # Rolle im Projekt, z. B. „Projektleitung Dienstleister“
    role: Mapped[str] = mapped_column(String(120), default="", server_default="")
    # Extern: Ansprechpartner im IT-Budget; solange verwendet, lässt er sich dort nicht löschen
    budget_contact_id: Mapped[int | None] = mapped_column(
        ForeignKey("budget_contacts.id", ondelete="RESTRICT"), index=True
    )
    # Nur alte Freitext-Einträge: Kontaktweg als Text
    contact: Mapped[str] = mapped_column(String(200), default="", server_default="")


class ProjectEvidence(Base):
    """Ein Nachweis im Projekt (Angebot, Beauftragung, Mail …) mit einer Datei."""

    __tablename__ = "project_evidence"

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(16))
    title: Mapped[str] = mapped_column(String(160))
    happened_on: Mapped[date] = mapped_column(Date)
    partner_id: Mapped[int | None] = mapped_column(
        ForeignKey("budget_partners.id", ondelete="RESTRICT"), index=True
    )
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    filename: Mapped[str] = mapped_column(String(200))
    key: Mapped[str] = mapped_column(String(64))
    size: Mapped[int] = mapped_column(Integer)
    content_type: Mapped[str] = mapped_column(String(80))
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ProjectLink(Base):
    """Ein wichtiger Link des Projekts (z. B. die Ablage). Nur https-Adressen."""

    __tablename__ = "project_links"

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    label: Mapped[str] = mapped_column(String(120))
    url: Mapped[str] = mapped_column(String(500))


class ProjectTask(Base):
    """Ein Punkt der groben Aufgabenliste. Die eigentlichen Aufgaben laufen in anderen Tools."""

    __tablename__ = "project_tasks"

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    text: Mapped[str] = mapped_column(String(300))
    # Zuständig, als Freitext
    owner: Mapped[str] = mapped_column(String(120), default="", server_default="")
    due_on: Mapped[date | None] = mapped_column(Date)
    done: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ProjectMeeting(Base):
    """Ein Jour-Fixe-Eintrag mit Datum und Protokoll in Markdown."""

    __tablename__ = "project_meetings"

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    held_on: Mapped[date] = mapped_column(Date, index=True)
    title: Mapped[str] = mapped_column(String(160))
    # Protokoll als Markdown; die Oberfläche stellt es nur als Text dar, nie als HTML
    body: Mapped[str] = mapped_column(Text, default="", server_default="")
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class ProjectMeetingFile(Base):
    """Ein PDF-Anhang eines Jour-Fixe-Eintrags. Die Datei liegt unter zufälligem Namen."""

    __tablename__ = "project_meeting_files"

    id: Mapped[int] = mapped_column(primary_key=True)
    meeting_id: Mapped[int] = mapped_column(
        ForeignKey("project_meetings.id", ondelete="CASCADE"), index=True
    )
    # Dateiname zur Anzeige, Schlüssel der Datei in der Ablage, Größe in Bytes
    name: Mapped[str] = mapped_column(String(200))
    key: Mapped[str] = mapped_column(String(64))
    size: Mapped[int] = mapped_column(Integer)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ProjectScheduleItem(Base):
    """Ein Eintrag im Zeitplan: Phase, Vorgang oder Meilenstein (Meilenstein: Beginn = Ende)."""

    __tablename__ = "project_schedule_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    # „phase“, „task“ oder „milestone“
    kind: Mapped[str] = mapped_column(String(10))
    # Phase, zu der ein Vorgang oder Meilenstein gehört
    phase_id: Mapped[int | None] = mapped_column(
        ForeignKey("project_schedule_items.id", ondelete="SET NULL"), index=True
    )
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    title: Mapped[str] = mapped_column(String(160))
    starts_on: Mapped[date] = mapped_column(Date)
    ends_on: Mapped[date] = mapped_column(Date)
    # 0 bis 100; beim Meilenstein 0 oder 100 (erreicht)
    progress: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    owner_oid: Mapped[str | None] = mapped_column(String(64))
    owner_name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    # Beginnt nach dem Ende dieses Eintrags (nur Warnung, nichts verschiebt sich von selbst)
    depends_on_id: Mapped[int | None] = mapped_column(
        ForeignKey("project_schedule_items.id", ondelete="SET NULL")
    )
    # Auch unter „Aufgaben“ geführt
    task_id: Mapped[int | None] = mapped_column(
        ForeignKey("project_tasks.id", ondelete="SET NULL"), index=True
    )
    # Ursprünglicher Plan (beim Festhalten gesetzt)
    base_starts_on: Mapped[date | None] = mapped_column(Date)
    base_ends_on: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
