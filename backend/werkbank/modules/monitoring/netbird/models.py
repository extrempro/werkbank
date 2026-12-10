"""Tabellen für NetBird. Die Werkbank liest NetBird nur; gespeichert werden der jüngste Stand
und Tageswerte für die Verläufe (90 Tage)."""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    SmallInteger,
    String,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from werkbank.db import Base


class NbState(Base):
    """Jüngster Stand (immer genau eine Zeile, id 1)."""

    __tablename__ = "mon_nb_state"

    id: Mapped[int] = mapped_column(primary_key=True)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    data: Mapped[dict[str, Any]] = mapped_column(JSONB)


class NbRun(Base):
    """Ein Abruf: gelungen oder mit Fehler."""

    __tablename__ = "mon_nb_runs"

    id: Mapped[int] = mapped_column(primary_key=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    ok: Mapped[bool] = mapped_column(Boolean)
    error: Mapped[str | None] = mapped_column(String(500))


class NbDaily(Base):
    """Höchstzahl gleichzeitig verbundener Peers je Tag (Ortszeit)."""

    __tablename__ = "mon_nb_daily"

    day: Mapped[date] = mapped_column(Date, primary_key=True)
    max_connected: Mapped[int] = mapped_column(Integer, default=0)
    total: Mapped[int] = mapped_column(Integer, default=0)


class NbPeerDay(Base):
    """Ein Peer war an diesem Tag (Ortszeit) mindestens einmal verbunden."""

    __tablename__ = "mon_nb_peer_days"

    peer_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True, index=True)


class NbEvent(Base):
    """Ein Eintrag aus dem Ereignisprotokoll von NetBird (90 Tage)."""

    __tablename__ = "mon_nb_events"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    code: Mapped[str] = mapped_column(String(80))
    category: Mapped[str] = mapped_column(String(20), index=True)
    activity: Mapped[str] = mapped_column(String(255))
    target_id: Mapped[str] = mapped_column(String(64), index=True)
    initiator: Mapped[str] = mapped_column(String(255))
    initiator_id: Mapped[str] = mapped_column(String(255))
    meta: Mapped[dict[str, Any]] = mapped_column(JSONB)


class NbPolicySeen(Base):
    """Beobachteter Stand einer Richtlinie: wann zuletzt geändert, seit wann deaktiviert."""

    __tablename__ = "mon_nb_policies_seen"

    policy_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64))
    first_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    disabled_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class NbHint(Base):
    """Offener Hinweis; verschwindet, sobald er nicht mehr zutrifft (für die Glocke)."""

    __tablename__ = "mon_nb_hints"

    key: Mapped[str] = mapped_column(String(300), primary_key=True)
    level: Mapped[str] = mapped_column(String(10))
    title: Mapped[str] = mapped_column(String(300))
    link: Mapped[str] = mapped_column(String(300))
    since: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class NbBlock(Base):
    """Von CrowdSec abgewiesene (oder im Modus „beobachten“ markierte) Anfragen je Dienst und
    Stunde, gezählt aus dem Zugriffsprotokoll des Reverse Proxy (7 Tage, ohne Adressen)."""

    __tablename__ = "mon_nb_blocks"

    service_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    hour: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True, index=True)
    observe: Mapped[bool] = mapped_column(Boolean, primary_key=True)
    count: Mapped[int] = mapped_column(Integer, default=0)


class NbCheck(Base):
    """Ein HTTPS-Abruf eines Dienstes am Reverse Proxy (für die Verfügbarkeit über 30 Tage)."""

    __tablename__ = "mon_nb_checks"

    id: Mapped[int] = mapped_column(primary_key=True)
    service_id: Mapped[str] = mapped_column(String(64), index=True)
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    ok: Mapped[bool] = mapped_column(Boolean)
    status_code: Mapped[int | None] = mapped_column(SmallInteger)
    ms: Mapped[int | None] = mapped_column(Integer)


class NbChange(Base):
    """Erkannte Änderung an einer überwachten Gruppe oder Policy (Phase 5).

    Bestätigung (Person, Zeitpunkt, Kommentar) ist danach nicht mehr änderbar.
    """

    __tablename__ = "mon_nb_changes"

    id: Mapped[int] = mapped_column(primary_key=True)
    detected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    # group | policy
    kind: Mapped[str] = mapped_column(String(10))
    object_id: Mapped[str] = mapped_column(String(64), index=True)
    object_name: Mapped[str] = mapped_column(String(255))
    # angelegt | geaendert | geloescht | aktiviert | deaktiviert | umbenannt | mitglieder
    action: Mapped[str] = mapped_column(String(20))
    summary: Mapped[str] = mapped_column(String(300))
    # [[Feld, vorher, nachher, geändert]]
    fields: Mapped[list[Any]] = mapped_column(JSONB)
    initiator: Mapped[str] = mapped_column(String(300))
    # person | scim | unbekannt
    initiator_kind: Mapped[str] = mapped_column(String(10))
    via: Mapped[str] = mapped_column(String(200))
    # fremde_gruppe | von_hand | ""
    flag: Mapped[str] = mapped_column(String(20), default="")
    flag_text: Mapped[str] = mapped_column(String(300), default="")
    critical: Mapped[bool] = mapped_column(Boolean, default=False)
    reported: Mapped[bool] = mapped_column(Boolean, default=False)
    notified: Mapped[str] = mapped_column(String(200), default="")
    # offen | bestaetigt | automatisch
    status: Mapped[str] = mapped_column(String(12), index=True)
    confirmed_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    confirmed_by_name: Mapped[str] = mapped_column(String(200), default="")
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    comment: Mapped[str] = mapped_column(String(500), default="")
    # Zeitraum (letzter Abruf bis erkannt) und betroffene Peers, für „Ereignisse im Zeitraum“
    window_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    member_ids: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default="[]")


class NbArea(Base):
    """NetBird-Bereich: Gruppen aus NetBird, die eine Abteilung sieht
    (spec.md 8b, „NetBird-Bereiche“).

    ``groups`` [{id, name}] der direkt gewählten Gruppen (nie „All“), ``prefixes`` Präfixe der
    Gruppennamen (auch für später angelegte Gruppen); ``all_groups`` umfasst alle Peers. Ein Peer
    gehört zu jedem Bereich, in dem eine seiner Gruppen liegt. Gewählte Gruppen und Präfixe
    bestimmen zugleich, welche Gruppen die Werkbank auf Änderungen überwacht.
    """

    __tablename__ = "mon_nb_areas"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    all_groups: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    groups: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    prefixes: Mapped[list[Any]] = mapped_column(JSONB, default=list, server_default="[]")
    # Präfixe der Policy-Namen: solche Policies gehören zum Bereich und werden überwacht
    policy_prefixes: Mapped[list[Any]] = mapped_column(JSONB, default=list, server_default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class NbAreaGrant(Base):
    """Freigabe eines NetBird-Bereichs an eine Person oder ein Berechtigungsprofil.

    ``role`` lesen oder bestaetigen; ``others``: andere Bereiche einsehen (nur lesend, Peers nur
    mit Namen).
    """

    __tablename__ = "mon_nb_area_grants"
    __table_args__ = (
        CheckConstraint(
            "(user_id IS NULL) <> (profile_id IS NULL)", name="ck_mon_nb_area_grants_target"
        ),
        UniqueConstraint("area_id", "user_id", name="uq_mon_nb_area_grants_user"),
        UniqueConstraint("area_id", "profile_id", name="uq_mon_nb_area_grants_profile"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    area_id: Mapped[int] = mapped_column(
        ForeignKey("mon_nb_areas.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    profile_id: Mapped[int | None] = mapped_column(
        ForeignKey("permission_profiles.id", ondelete="CASCADE"), index=True
    )
    role: Mapped[str] = mapped_column(String(16))
    others: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
