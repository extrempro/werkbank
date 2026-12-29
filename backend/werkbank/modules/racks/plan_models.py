"""Tabellen für Geräte auf dem Grundriss, heute Access Points.

Der Platz (Name, Lage, Bereich, Anschluss, Verlauf) und das Gerät (Seriennummer) sind getrennt:
Beim Tausch bleibt der Platz mit seinem Verlauf, nur das Gerät wechselt.
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from werkbank.db import Base

ACCESS_POINT = "access_point"
# Stand eines Geräts aus der FortiGate; von Hand eingetragene haben keinen
ONLINE, OFFLINE, MISSING, UNKNOWN = "online", "offline", "fehlt", "unbekannt"
FORTIGATE, BY_HAND = "fortigate", "hand"
NAME_MAX = 40
NOTE_MAX = 1000


class PlanDevice(Base):
    """Ein Gerät, das auf einem Platz sitzen kann. Aus der FortiGate gelesen, sonst von Hand."""

    __tablename__ = "plan_devices"
    __table_args__ = (
        CheckConstraint("source IN ('fortigate', 'hand')", name="source_known"),
        CheckConstraint(
            "state IN ('', 'online', 'offline', 'fehlt', 'unbekannt')", name="state_known"
        ),
        Index(
            "uq_plan_devices_serial",
            sql_text("lower(serial)"),
            unique=True,
            postgresql_where=sql_text("serial <> ''"),
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(20), default=ACCESS_POINT, server_default=ACCESS_POINT)
    # Name in der FortiGate; der Platz hat seinen eigenen
    name: Mapped[str] = mapped_column(String(80), default="", server_default="")
    model: Mapped[str] = mapped_column(String(80), default="", server_default="")
    serial: Mapped[str] = mapped_column(String(80), default="", server_default="")
    firmware: Mapped[str] = mapped_column(String(80), default="", server_default="")
    source: Mapped[str] = mapped_column(String(10))
    fortigate_id: Mapped[int | None] = mapped_column(
        ForeignKey("mon_fg_devices.id", ondelete="SET NULL"), index=True
    )
    state: Mapped[str] = mapped_column(String(10), default="", server_default="")
    # Betrieb und SSIDs laut FortiGate (monitoring/fortigate/wlan.py); None: nie gelesen.
    # Nur auf Verlangen (`undefer`), die meisten Seiten brauchen es nicht
    wlan: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True), deferred=True)
    # Zuletzt in der FortiGate gesehen
    seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PlanSsid(Base):
    """Eine SSID, die eine FortiGate ihren Access Points vorgibt; ohne Zugangsdaten."""

    __tablename__ = "plan_ssids"
    __table_args__ = (UniqueConstraint("fortigate_id", "name", name="uq_plan_ssids_name"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    fortigate_id: Mapped[int] = mapped_column(ForeignKey("mon_fg_devices.id", ondelete="CASCADE"))
    # Name des Eintrags in der FortiGate; `ssid` ist, was die Geräte sehen
    name: Mapped[str] = mapped_column(String(80))
    ssid: Mapped[str] = mapped_column(String(80))
    # Der Access Point gibt sie selbst ins Netz; sonst Tunnel zur FortiGate
    bridge: Mapped[bool] = mapped_column(Boolean)
    # 0: ohne Kennzeichnung
    vlan: Mapped[int] = mapped_column(Integer)
    pool: Mapped[list[int]] = mapped_column(JSONB, default=list)
    # RADIUS kann bei der Anmeldung ein anderes VLAN vergeben
    radius: Mapped[bool] = mapped_column(Boolean)
    # VLANs, die dafür schon in der FortiGate einen Namen haben
    named: Mapped[list[int]] = mapped_column(JSONB, default=list)
    schedule: Mapped[str] = mapped_column(String(80), default="", server_default="")
    # Von Hand hinterlegt: diese VLANs vergibt RADIUS. None: noch nicht hinterlegt
    radius_vlans: Mapped[list[int] | None] = mapped_column(JSONB(none_as_null=True))
    radius_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    radius_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    radius_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class PlanGateSite(Base):
    """Standort, den eine FortiGate mit Access Points versorgt, von Hand gewählt. Ohne Zeile gilt,
    was die Werkbank selbst erkennt (access_point_sites.py)."""

    __tablename__ = "plan_gate_sites"
    __table_args__ = (UniqueConstraint("fortigate_id", "site_id", name="uq_plan_gate_sites_site"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    fortigate_id: Mapped[int] = mapped_column(ForeignKey("mon_fg_devices.id", ondelete="CASCADE"))
    site_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_sites.id", ondelete="CASCADE"), index=True
    )
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class PlanPlace(Base):
    """Ein Platz auf einer Etage. Die Lage steht in Prozent des ungedrehten Grundrisses; ohne
    Grundriss fehlt sie."""

    __tablename__ = "plan_places"
    __table_args__ = (
        CheckConstraint("(x IS NULL) = (y IS NULL)", name="position_complete"),
        CheckConstraint("x BETWEEN 0 AND 100 AND y BETWEEN 0 AND 100", name="position_range"),
        Index("uq_plan_places_name", sql_text("lower(name)"), unique=True),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(20), default=ACCESS_POINT, server_default=ACCESS_POINT)
    name: Mapped[str] = mapped_column(String(NAME_MAX))
    floor_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_floors.id", ondelete="RESTRICT"), index=True
    )
    x: Mapped[float | None] = mapped_column(Float)
    y: Mapped[float | None] = mapped_column(Float)
    area_id: Mapped[int | None] = mapped_column(
        ForeignKey("net_areas.id", ondelete="RESTRICT"), index=True
    )
    # Anschluss am Patchfeld, auf dem die Dose dieses Platzes aufgelegt ist
    port_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_ports.id", ondelete="SET NULL"), unique=True
    )
    needs_poe: Mapped[bool] = mapped_column(Boolean, default=True, server_default=sql_text("true"))
    note: Mapped[str] = mapped_column(String(NOTE_MAX), default="", server_default="")
    device_id: Mapped[int | None] = mapped_column(
        ForeignKey("plan_devices.id", ondelete="SET NULL"), unique=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class PlanPlaceHistory(Base):
    """Verlauf eines Platzes (geht mit ihm)."""

    __tablename__ = "plan_place_history"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    place_id: Mapped[int] = mapped_column(
        ForeignKey("plan_places.id", ondelete="CASCADE"), index=True
    )
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # „angelegt“ oder „geaendert“
    action: Mapped[str] = mapped_column(String(20))
    # [{"feld": "Gerät", "vorher": "…", "nachher": "…"}]
    changes: Mapped[list[dict[str, str]]] = mapped_column(JSONB, default=list)
    by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
