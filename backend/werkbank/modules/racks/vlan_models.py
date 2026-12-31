"""Gelesene VLANs der Switches und der Abgleich mit dem Eingetragenen (spec.md 8d).

Gelesenes steht für sich. An die Anschlüsse kommt es von selbst nur bei Switches, die jemand auf
„automatisch“ umgestellt hat (`RackDevice.vlans_auto`, vlan_auto.py). Ein Switch oder ein ganzer
Stack hat höchstens eine Quelle, eine Quelle gehört zu höchstens einem Switch oder Stack.
"""

import uuid
from datetime import datetime
from typing import Any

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
)
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from werkbank.db import Base

# Woher die VLANs eines Anschlusses kommen; leer: vom Switch gelesen
HELD = "fest"
RADIUS = "radius"

ZABBIX = "zabbix"
FORTIGATE = "fortigate"


class RackVlanReading(Base):
    """Was eine Quelle zuletzt zu einem Switch gemeldet hat"""

    __tablename__ = "rack_vlan_readings"
    __table_args__ = (UniqueConstraint("kind", "key", name="uq_rack_vlan_readings_key"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # zabbix oder fortigate
    kind: Mapped[str] = mapped_column(String(10))
    # Host-ID in Zabbix bzw. Seriennummer des Switches
    key: Mapped[str] = mapped_column(String(80))
    name: Mapped[str] = mapped_column(String(255), default="", server_default="")
    serial: Mapped[str] = mapped_column(String(80), default="", server_default="")
    fortigate_id: Mapped[int | None] = mapped_column(
        ForeignKey("mon_fg_devices.id", ondelete="SET NULL"), index=True
    )
    # {"vlans": [[nummer, name]], "ports": [{port, untagged, tagged, all, lag, skip}]}
    data: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=sql_text("'{}'::jsonb")
    )
    complete: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    # Warum es gerade keinen neuen Stand gibt; leer: alles in Ordnung
    note: Mapped[str] = mapped_column(String(200), default="", server_default="")
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class RackVlanSource(Base):
    """Woraus die VLANs eines Switches oder Stacks gelesen werden. Ohne `reading_id`: Eine Person
    will hier keine Quelle, die Werkbank verknüpft dann auch nicht von selbst."""

    __tablename__ = "rack_vlan_sources"
    __table_args__ = (
        CheckConstraint("(device_id IS NULL) <> (stack_id IS NULL)", name="one_target"),
        CheckConstraint("reading_id IS NOT NULL OR NOT auto", name="auto_has_reading"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    device_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_devices.id", ondelete="CASCADE"), unique=True
    )
    stack_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_stacks.id", ondelete="CASCADE"), unique=True
    )
    reading_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_vlan_readings.id", ondelete="CASCADE"), unique=True
    )
    # Über die Seriennummer gefunden; bleibt nur, solange sie passt
    auto: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class RackVlanPortLink(Base):
    """Von Hand zugeordneter Anschluss, wenn der gelesene Name nicht eindeutig passt"""

    __tablename__ = "rack_vlan_port_links"

    source_id: Mapped[int] = mapped_column(
        ForeignKey("rack_vlan_sources.id", ondelete="CASCADE"), primary_key=True
    )
    # Name, wie ihn der Switch meldet, z. B. „1/1/49“
    read_port: Mapped[str] = mapped_column(String(80), primary_key=True)
    port_id: Mapped[int] = mapped_column(
        ForeignKey("rack_ports.id", ondelete="CASCADE"), unique=True
    )


class RackVlanFinding(Base):
    """Offene Abweichung an einem Anschluss, seit wann. Dient Glocke und Aufgaben."""

    __tablename__ = "rack_vlan_findings"

    port_id: Mapped[int] = mapped_column(
        ForeignKey("rack_ports.id", ondelete="CASCADE"), primary_key=True
    )
    # Fingerabdruck aus Eingetragenem und Gelesenem
    value: Mapped[str] = mapped_column(String(64))
    since: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # Von einer Person wieder geöffnet: steht in den Aufgaben, die Glocke meldet sie nicht noch mal
    quiet: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))


class RackVlanDecision(Base):
    """Was jemand zu einer Abweichung entschieden hat. `active`: gilt als „bewusst so gelassen“,
    solange der Fingerabdruck derselbe ist."""

    __tablename__ = "rack_vlan_decisions"
    __table_args__ = (
        Index(
            "uq_rack_vlan_decisions_active",
            "port_id",
            unique=True,
            postgresql_where=sql_text("active"),
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    port_id: Mapped[int] = mapped_column(
        ForeignKey("rack_ports.id", ondelete="CASCADE"), index=True
    )
    # uebernommen, gelassen, geoeffnet oder geloest
    action: Mapped[str] = mapped_column(String(12))
    value: Mapped[str] = mapped_column(String(64))
    entered: Mapped[str] = mapped_column(String(300), default="", server_default="")
    found: Mapped[str] = mapped_column(String(300), default="", server_default="")
    reason: Mapped[str] = mapped_column(String(500), default="", server_default="")
    active: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class RackVlanPort(Base):
    """Was an einem Anschluss eines umgestellten Switches vom Üblichen abweicht. Ohne Zeile gilt:
    Die VLANs kommen vom Switch. Bleibt stehen, wenn der Switch zurück auf Pflege von Hand geht,
    damit eine neue Umstellung wieder damit beginnt."""

    __tablename__ = "rack_vlan_ports"
    __table_args__ = (CheckConstraint("mode IN ('', 'fest', 'radius')", name="mode"),)

    port_id: Mapped[int] = mapped_column(
        ForeignKey("rack_ports.id", ondelete="CASCADE"), primary_key=True
    )
    mode: Mapped[str] = mapped_column(String(10), default="", server_default="")
    reason: Mapped[str] = mapped_column(String(500), default="", server_default="")
    at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    # Gelesene Nummern ohne passendes VLAN: {"untagged": 99, "tagged": "30,40-42"}
    missing: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    # Zeitpunkte der letzten Wechsel, für die Frage nach RADIUS
    moves: Mapped[list[str]] = mapped_column(
        JSONB, default=list, server_default=sql_text("'[]'::jsonb")
    )
    # Die Frage ist mit „Nein“ beantwortet
    no_radius: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )
