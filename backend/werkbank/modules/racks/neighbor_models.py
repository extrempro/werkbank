"""Gelesene Nachbarn der Switches (spec.md 8d): Welcher Anschluss meldet wen am anderen Ende?

Steht für sich und ändert an Kabeln und Anschlüssen nichts. Zu welchem Rack-Gerät ein Stand
gehört, sagt `RackVlanSource`: Art und Schlüssel sind dieselben wie bei den gelesenen VLANs.
"""

from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from werkbank.db import Base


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
