"""Tabellen für FortiGate. Die Werkbank liest die Firewalls nur; gespeichert wird die
Konfiguration je Gerät (nur wenn sie sich geändert hat) und der letzte Laufzeitstand."""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import BigInteger, Boolean, Date, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from werkbank.db import Base


class FgDevice(Base):
    """Eine FortiGate (bei HA: der Cluster mit seiner Cluster-Adresse)."""

    __tablename__ = "mon_fg_devices"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    # https-Adresse der Verwaltung, z. B. https://fw-edge.example.com
    url: Mapped[str] = mapped_column(String(300))
    # API-Token des Nur-Lese-Benutzers, verschlüsselt (core/app_settings.encrypt_secret)
    token_encrypted: Mapped[str] = mapped_column(Text)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    # Letzter Laufzeitstand: Version, HA, Treffer je Policy (nur der jüngste, kein Verlauf)
    runtime: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    runtime_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Bestätigtes Zertifikat (PEM) und sein Fingerabdruck SHA-256; geht vor dem CA-Zertifikat
    cert_pem: Mapped[str | None] = mapped_column(Text)
    cert_sha256: Mapped[str | None] = mapped_column(String(64))
    cert_pinned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class FgSnapshot(Base):
    """Konfiguration eines Geräts zu einem Zeitpunkt. Ein neuer Eintrag nur bei Änderung."""

    __tablename__ = "mon_fg_snapshots"

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(
        ForeignKey("mon_fg_devices.id", ondelete="CASCADE"), index=True
    )
    taken_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    # Zuletzt gesehen, solange sich nichts ändert
    seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # SHA-256 der Konfiguration (normalisiert), um Änderungen zu erkennen
    digest: Mapped[str] = mapped_column(String(64))
    data: Mapped[dict[str, Any]] = mapped_column(JSONB)
    # „Geändert von“ aus dem FortiAnalyzer: {"events": […]} oder {"error": "…"}; None ohne FAZ
    analyzer: Mapped[dict[str, Any] | None] = mapped_column(JSONB)


class FgRun(Base):
    """Ein Abruf eines Geräts: gelungen oder mit Fehler."""

    __tablename__ = "mon_fg_runs"

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(
        ForeignKey("mon_fg_devices.id", ondelete="CASCADE"), index=True
    )
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    ok: Mapped[bool] = mapped_column(Boolean)
    error: Mapped[str | None] = mapped_column(String(500))
    # Neuer Stand der Konfiguration? (sonst nur geprüft)
    changed: Mapped[bool] = mapped_column(Boolean, default=False)
    snapshot_id: Mapped[int | None] = mapped_column(
        ForeignKey("mon_fg_snapshots.id", ondelete="SET NULL")
    )


class FgUnused(Base):
    """Seit wann ein Objekt auf einem Gerät unbenutzt ist (eigene Beobachtung, nicht rückwirkend).

    Fällt nicht unter die Aufbewahrung: Der Eintrag bleibt, solange das Objekt existiert und
    unbenutzt ist, und verschwindet, sobald es genutzt oder gelöscht wird."""

    __tablename__ = "mon_fg_unused"

    device_id: Mapped[int] = mapped_column(
        ForeignKey("mon_fg_devices.id", ondelete="CASCADE"), primary_key=True
    )
    kind: Mapped[str] = mapped_column(String(20), primary_key=True)
    name: Mapped[str] = mapped_column(String(255), primary_key=True)
    since: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class FgFinding(Base):
    """Seit wann ein Befund besteht (für „seit“ und die Glocke). Verschwindet ein Befund, fällt
    der Eintrag weg; taucht er wieder auf, gilt er als neu."""

    __tablename__ = "mon_fg_findings"

    # „Gerät|Regel|Gegenstand“, siehe findings.Finding.key
    key: Mapped[str] = mapped_column(String(600), primary_key=True)
    device: Mapped[str] = mapped_column(String(80), index=True)
    code: Mapped[str] = mapped_column(String(40))
    severity: Mapped[str] = mapped_column(String(10))
    first_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class FgException(Base):
    """Bewusst hingenommener Befund mit Begründung. Fällt weg, wenn die Frist abläuft oder sich
    der Gegenstand ändert (anderer Fingerabdruck)."""

    __tablename__ = "mon_fg_exceptions"

    id: Mapped[int] = mapped_column(primary_key=True)
    # Wie FgFinding.key
    key: Mapped[str] = mapped_column(String(600), unique=True)
    device: Mapped[str] = mapped_column(String(80))
    code: Mapped[str] = mapped_column(String(40))
    subject: Mapped[str] = mapped_column(String(500))
    label: Mapped[str] = mapped_column(String(300))
    digest: Mapped[str] = mapped_column(String(64))
    reason: Mapped[str] = mapped_column(String(500))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class FgRuleState(Base):
    """Stand einer Policy im Regelwerk: neu oder Altbestand, wer sich bis wann kümmert, Ausnahme.

    Ein Eintrag je Policy eines Geräts mit Vorlage (`policy_id` 0: Punkte am Gerät selbst). Er
    verschwindet mit der Policy. Die Punkte selbst rechnet rulecheck.py jedes Mal neu; `codes`
    ist der Stand der letzten Prüfung für Startseite und Glocke."""

    __tablename__ = "mon_fg_rule_states"

    device_id: Mapped[int] = mapped_column(
        ForeignKey("mon_fg_devices.id", ondelete="CASCADE"), primary_key=True
    )
    policy_id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    # Fingerabdruck der Policy (rulecheck.rule_digest)
    digest: Mapped[str] = mapped_column(String(64))
    # Seit dem Start weder neu noch geändert
    legacy: Mapped[bool] = mapped_column(Boolean)
    # Wann die Policy neu dazukam oder sich zuletzt geändert hat; leer beim Altbestand
    changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    codes: Mapped[list[str]] = mapped_column(JSONB, default=list)
    open_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    owner_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), index=True
    )
    due_on: Mapped[date | None] = mapped_column(Date)
    # Bewusst so gelassen: gilt für diesen Fingerabdruck und diese Punkte
    kept_reason: Mapped[str | None] = mapped_column(String(300))
    kept_digest: Mapped[str | None] = mapped_column(String(64))
    kept_codes: Mapped[list[str] | None] = mapped_column(JSONB(none_as_null=True))
    kept_until: Mapped[date | None] = mapped_column(Date)
    kept_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    kept_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Verlauf: [{"at", "user_id", "text"}], neueste zuletzt, begrenzt
    history: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
