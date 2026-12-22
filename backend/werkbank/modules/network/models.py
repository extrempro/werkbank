"""Tabellen des Bereichs Netz im IT-Bestand: DNS-Zonen und ihre Einträge (Soll).

Die Werkbank führt, wie die Zonen aussehen sollen. Der Abgleich (monitoring/dns_check.py) fragt
das DNS und vergleicht; er schreibt nie beim DNS-Anbieter. Namen von Einträgen stehen wie in
einer Zonendatei: „@“ für die Zonenspitze, ohne Punkt am Ende relativ zur Zone, mit Punkt
absolut.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from werkbank.db import Base

# Verweis auf Verträge im IT-Budget; die Tabelle muss mit registriert sein.
from werkbank.modules.budget import models as _budget_models  # noqa: F401

# Art der Zone
KIND_PUBLIC = "oeffentlich"
KIND_INTERNAL = "intern"
KINDS: tuple[str, ...] = (KIND_PUBLIC, KIND_INTERNAL)
# Worüber der Abgleich prüft: öffentlicher Resolver, interne DNS-Server oder gar nicht
CHECK_PUBLIC = "oeffentlich"
# Über die internen DNS-Server aus der Verwaltung (z. B. Domänencontroller)
CHECK_INTERNAL = "intern"
CHECK_NONE = "keine"
CHECKS: tuple[str, ...] = (CHECK_PUBLIC, CHECK_INTERNAL, CHECK_NONE)

NAME_MAX = 253
VALUE_MAX = 4000


class NetZone(Base):
    """Eine DNS-Zone, z. B. example.com oder eine Reverse-Zone."""

    __tablename__ = "net_zones"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # klein, ohne Punkt am Ende
    name: Mapped[str] = mapped_column(String(NAME_MAX), unique=True)
    kind: Mapped[str] = mapped_column(String(12), default=KIND_PUBLIC)
    check: Mapped[str] = mapped_column(String(12), default=CHECK_PUBLIC)
    provider: Mapped[str] = mapped_column(String(120), default="", server_default="")
    contract_id: Mapped[int | None] = mapped_column(
        ForeignKey("budget_contracts.id", ondelete="SET NULL"), index=True
    )
    default_ttl: Mapped[int | None] = mapped_column(Integer)
    note: Mapped[str] = mapped_column(Text, default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # Konto der Person (für Avatar und Profil); leer nach Import oder gelöschtem Konto
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class NetRecord(Base):
    """Ein Eintrag einer Zone (Soll)."""

    __tablename__ = "net_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    zone_id: Mapped[int] = mapped_column(ForeignKey("net_zones.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(NAME_MAX))
    type: Mapped[str] = mapped_column(String(12))
    value: Mapped[str] = mapped_column(Text)
    # Leer: TTL der Zone
    ttl: Mapped[int | None] = mapped_column(Integer)
    # Nicht aktiv: soll öffentlich gerade nicht stehen (der Abgleich meldet, wenn doch)
    active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    # Ohne Prüfung: nur dokumentiert, der Abgleich fragt den Eintrag nicht ab
    checked: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    note: Mapped[str] = mapped_column(String(300), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # Konto der Person (für Avatar und Profil); leer nach Import oder gelöschtem Konto
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
