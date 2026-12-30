"""Gelesene Nachbarn der Switches und was Menschen am Netzplan festlegen (spec.md 8d).

Welcher Anschluss meldet wen am anderen Ende?

Steht für sich und ändert an Kabeln und Anschlüssen nichts. Zu welchem Rack-Gerät ein Stand
gehört, sagt `RackVlanSource`: Art und Schlüssel sind dieselben wie bei den gelesenen VLANs.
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

# So lang liest das IT-Monitoring einen Namen höchstens ein
TUNNEL_NAME = 255


class RackNeighborReading(Base):
    """Was eine Quelle zuletzt zu den Nachbarn eines Switches gemeldet hat"""

    __tablename__ = "rack_neighbor_readings"
    __table_args__ = (UniqueConstraint("kind", "key", name="uq_rack_neighbor_readings_key"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # zabbix oder fortigate
    kind: Mapped[str] = mapped_column(String(10))
    # Host-ID in Zabbix bzw. Seriennummer des Switches
    key: Mapped[str] = mapped_column(String(80))
    fortigate_id: Mapped[int | None] = mapped_column(
        ForeignKey("mon_fg_devices.id", ondelete="SET NULL"), index=True
    )
    # {"self": {chassis, name}, "ports": [[anschluss, kennung]], "omitted": zahl,
    #  "neighbors": [{port, chassis, port_id, port_desc, name, caps}]}
    data: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=sql_text("'{}'::jsonb")
    )
    complete: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    # Warum es gerade keinen neuen Stand gibt; leer: alles in Ordnung
    note: Mapped[str] = mapped_column(String(200), default="", server_default="")
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class RackNeighborDecision(Base):
    """Was jemand zu einem Punkt „zu klären“ im Netzplan entschieden hat. `active`: gilt als
    „bewusst so gelassen“ bzw. bei „direkt“ als direkte Leitung, solange der Fingerabdruck
    derselbe ist."""

    __tablename__ = "rack_neighbor_decisions"
    __table_args__ = (
        Index(
            "uq_rack_neighbor_decisions_active",
            "device_id",
            "port",
            "value",
            unique=True,
            postgresql_where=sql_text("active"),
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    device_id: Mapped[int] = mapped_column(
        ForeignKey("rack_devices.id", ondelete="CASCADE"), index=True
    )
    # Anschluss, wie der Switch ihn nennt; er muss in der Werkbank nicht eingetragen sein
    port: Mapped[str] = mapped_column(String(80))
    # uebernommen, gelassen, geoeffnet, direkt oder firewall
    action: Mapped[str] = mapped_column(String(12))
    value: Mapped[str] = mapped_column(String(64))
    entered: Mapped[str] = mapped_column(String(300), default="", server_default="")
    found: Mapped[str] = mapped_column(String(300), default="", server_default="")
    # Woraus das Gelesene stammt: Seinen Namen sieht nur, wer die Quelle sehen darf
    source: Mapped[str] = mapped_column(String(10))
    source_key: Mapped[str] = mapped_column(String(80))
    reason: Mapped[str] = mapped_column(String(500), default="", server_default="")
    active: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class RackPlanOffset(Base):
    """Von Hand verschobenes Gerät im Netzplan, gegenüber der automatischen Anordnung; für alle
    gleich"""

    __tablename__ = "rack_plan_offsets"
    __table_args__ = (
        CheckConstraint("(device_id IS NULL) <> (stack_id IS NULL)", name="one_target"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    device_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_devices.id", ondelete="CASCADE"), unique=True
    )
    stack_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_stacks.id", ondelete="CASCADE"), unique=True
    )
    x: Mapped[int] = mapped_column(Integer)
    y: Mapped[int] = mapped_column(Integer)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class RackTunnelPeer(Base):
    """Gegenseite eines IPsec-Tunnels, die sich aus der Konfiguration nicht ergibt. Ohne `peer_id`:
    gehört nicht zu uns, z. B. ein Dienstleister."""

    __tablename__ = "rack_tunnel_peers"
    __table_args__ = (
        UniqueConstraint("fortigate_id", "tunnel", name="uq_rack_tunnel_peers_tunnel"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    fortigate_id: Mapped[int] = mapped_column(ForeignKey("mon_fg_devices.id", ondelete="CASCADE"))
    tunnel: Mapped[str] = mapped_column(String(TUNNEL_NAME))
    peer_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_devices.id", ondelete="CASCADE"), index=True
    )
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class RackTunnelWay(Base):
    """Worüber ein IPsec-Tunnel läuft, wenn die Adressen es falsch oder gar nicht sagen. Gilt für
    beide Enden; das jüngere geht vor."""

    __tablename__ = "rack_tunnel_ways"
    __table_args__ = (
        UniqueConstraint("fortigate_id", "tunnel", name="uq_rack_tunnel_ways_tunnel"),
        CheckConstraint("way IN ('internet', 'eigen')", name="known_way"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    fortigate_id: Mapped[int] = mapped_column(ForeignKey("mon_fg_devices.id", ondelete="CASCADE"))
    tunnel: Mapped[str] = mapped_column(String(TUNNEL_NAME))
    # internet; eigen: eigene Leitung, z. B. eine Standleitung
    way: Mapped[str] = mapped_column(String(10))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
