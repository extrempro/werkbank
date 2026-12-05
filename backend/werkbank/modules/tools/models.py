"""Tabellen der IT-Tools: Favoriten, zuletzt genutzte Tools und Verlauf je Konto."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from werkbank.db import Base


class ToolPrefs(Base):
    """Favoriten, zuletzt genutzte Tools und ob der Verlauf gespeichert wird (je Person)."""

    __tablename__ = "tool_prefs"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    # Kennungen der Tools, z. B. ["cidr", "uuid"]
    favorites: Mapped[list[str]] = mapped_column(JSONB, default=list)
    recent: Mapped[list[str]] = mapped_column(JSONB, default=list)
    history_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class ToolHistory(Base):
    """Einstellungen eines Tools, wie sie in der Adresszeile stehen (nie Geheimnisse oder Texte)."""

    __tablename__ = "tool_history"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    tool: Mapped[str] = mapped_column(String(60))
    params: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    summary: Mapped[str] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class AclScenario(Base):
    """Gespeichertes Szenario des ACL-Simulators, nur für die eigene Person sichtbar."""

    __tablename__ = "acl_scenarios"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(120))
    platform: Mapped[str] = mapped_column(String(8))
    content: Mapped[dict[str, Any]] = mapped_column(JSONB)
    # zählt jede Speicherung; schützt vor dem Überschreiben aus einem zweiten Fenster
    revision: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AclScenarioVersion(Base):
    """Frühere Stände eines Szenarios (die letzten 20)."""

    __tablename__ = "acl_scenario_versions"

    id: Mapped[int] = mapped_column(primary_key=True)
    scenario_id: Mapped[int] = mapped_column(
        ForeignKey("acl_scenarios.id", ondelete="CASCADE"), index=True
    )
    revision: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(String(120))
    content: Mapped[dict[str, Any]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AclOwnerState(Base):
    """Stand des Entra-Kontos einer Person mit gespeicherten Szenarien (fürs Aufräumen)."""

    __tablename__ = "acl_owner_states"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    # gesetzt, solange das Konto deaktiviert ist
    inactive_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
