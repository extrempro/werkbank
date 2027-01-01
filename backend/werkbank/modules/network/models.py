"""Tabellen des Bereichs Netz im IT-Bestand: DNS-Zonen mit Einträgen (Soll), öffentliche
IP-Adressen und interne Netze mit ihren Adressen und Bereichen.

Die Werkbank führt, wie die Zonen aussehen sollen. Der Abgleich (monitoring/dns_check.py) fragt
das DNS und vergleicht; er schreibt nie beim DNS-Anbieter. Namen von Einträgen stehen wie in
einer Zonendatei: „@“ für die Zonenspitze, ohne Punkt am Ende relativ zur Zone, mit Punkt
absolut.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from werkbank.db import Base

# Verweis auf Verträge im IT-Budget und Software; die Tabellen müssen mit registriert sein.
from werkbank.modules.budget import models as _budget_models  # noqa: F401

# Standorte, Stellen und Hardware aus dem IT-Bestand (interne Netze)
from werkbank.modules.inventory import models as _inventory_models  # noqa: F401
from werkbank.modules.software import models as _software_models  # noqa: F401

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
    # Zuständige Abteilung: reine Angabe, Rechte entstehen daraus nicht
    department_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="RESTRICT"), index=True
    )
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


# --- Öffentliche IP-Adressen ------------------------------------------------------------------

# Wofür eine Adresse genutzt wird; nicht eingetragene Adressen eines Blocks sind frei
PURPOSES: tuple[str, ...] = ("nat", "dienst", "gateway", "vpn", "mail", "reserviert", "sonstiges")
PURPOSE_TEXT = {
    "nat": "NAT auf internen Dienst",
    "dienst": "Dienst direkt",
    "gateway": "Gateway",
    "vpn": "VPN",
    "mail": "Mail",
    "reserviert": "reserviert",
    "sonstiges": "sonstiges",
}


class NetIpBlock(Base):
    """Ein Adressblock vom Provider, z. B. 203.0.113.8/29 oder 2001:db8:100::/48."""

    __tablename__ = "net_ip_blocks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # Netz in einheitlicher Schreibweise (ipaddress), eindeutig
    cidr: Mapped[str] = mapped_column(String(50), unique=True)
    version: Mapped[int] = mapped_column(Integer)
    # z. B. „Leitung Standort A“
    label: Mapped[str] = mapped_column(String(120), default="", server_default="")
    provider: Mapped[str] = mapped_column(String(120), default="", server_default="")
    contract_id: Mapped[int | None] = mapped_column(
        ForeignKey("budget_contracts.id", ondelete="SET NULL"), index=True
    )
    # Freiwillig: an welchem Standort der Block anliegt
    site_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_sites.id", ondelete="RESTRICT"), index=True
    )
    # Zuständige Abteilung: reine Angabe, Rechte entstehen daraus nicht
    department_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="RESTRICT"), index=True
    )
    note: Mapped[str] = mapped_column(Text, default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class NetIpAddress(Base):
    """Eine vergebene Adresse eines Blocks mit Zweck."""

    __tablename__ = "net_ip_addresses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    block_id: Mapped[int] = mapped_column(
        ForeignKey("net_ip_blocks.id", ondelete="CASCADE"), index=True
    )
    # einheitliche Schreibweise, eindeutig
    address: Mapped[str] = mapped_column(String(45), unique=True)
    purpose: Mapped[str] = mapped_column(String(20))
    # Dienst oder Software, z. B. „Webauftritt“
    service: Mapped[str] = mapped_column(String(120), default="", server_default="")
    # Ziel im eigenen Netz, z. B. „Webserver in der DMZ“
    target: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # Software aus dem IT-Bestand; zuständig sind die aus deren Zuständigkeiten
    software_id: Mapped[int | None] = mapped_column(
        ForeignKey("software.id", ondelete="SET NULL"), index=True
    )
    # Rack-Gerät, dem die Adresse gehört, und auf Wunsch der Anschluss (device_links.py)
    rack_device_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_devices.id", ondelete="SET NULL"), index=True
    )
    rack_port_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_ports.id", ondelete="SET NULL"), index=True
    )
    note: Mapped[str] = mapped_column(String(1000), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class NetIpExternal(Base):
    """Bestätigt: ein Eintrag einer öffentlichen Zone zeigt bewusst auf eine fremde Adresse
    (Hoster, Cloud). Schlüssel „Name|Adresse“; ändert sich einer davon, ist es neu zu prüfen."""

    __tablename__ = "net_ip_external"

    key: Mapped[str] = mapped_column(String(320), primary_key=True)
    reason: Mapped[str] = mapped_column(String(500))
    accepted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    accepted_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    accepted_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class NetIpHistory(Base):
    """Verlauf einer öffentlichen oder internen Adresse: eintragen, ändern, freigeben. Nach der
    Adresse (nicht der Kennung), damit der Verlauf ein Freigeben und neues Eintragen überdauert.
    Nur einzelne Adressen; der Verlauf eines Netzes steht in `net_subnet_history`."""

    __tablename__ = "net_ip_history"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    address: Mapped[str] = mapped_column(String(45), index=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # „eingetragen“, „geaendert“, „freigegeben“
    action: Mapped[str] = mapped_column(String(20))
    # [{"feld": "Zweck", "vorher": "…", "nachher": "…"}]
    changes: Mapped[list[dict[str, str]]] = mapped_column(JSONB, default=list)
    by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


# --- Interne Netze ----------------------------------------------------------------------------

# Art einer eingetragenen Adresse; nicht eingetragene Adressen eines Netzes sind frei
HOST_KINDS: tuple[str, ...] = ("vergeben", "gateway", "reserviert")
VLAN_MAX = 4094


class NetArea(Base):
    """Bereich (z. B. eine Abteilung), der seine internen Netze selbst pflegt. Regelt nur das
    Pflegen: Lesen darf alles, wer das Recht „Netz“ hat."""

    __tablename__ = "net_areas"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    note: Mapped[str] = mapped_column(String(300), default="", server_default="")
    # Vorauswahl unter „Zuständig“ für neue Einträge; vorhandene ändern sich nie mit
    department_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="RESTRICT"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class NetAreaGrant(Base):
    """Wer einen Bereich pflegt: eine Person oder ein Berechtigungsprofil. Wirkt nur zusammen
    mit dem Recht „Netz“ (mindestens Lesen)."""

    __tablename__ = "net_area_grants"
    __table_args__ = (
        CheckConstraint(
            "(user_id IS NULL) <> (profile_id IS NULL)", name="ck_net_area_grants_target"
        ),
        UniqueConstraint("area_id", "user_id", name="uq_net_area_grants_user"),
        UniqueConstraint("area_id", "profile_id", name="uq_net_area_grants_profile"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    area_id: Mapped[int] = mapped_column(ForeignKey("net_areas.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    profile_id: Mapped[int | None] = mapped_column(
        ForeignKey("permission_profiles.id", ondelete="CASCADE"), index=True
    )


class NetVlan(Base):
    """Ein VLAN. Eine Nummer gibt es je Standort höchstens einmal; ohne Standort gilt es überall,
    dann gibt es sie an keinem Standort noch einmal (vlans.py)."""

    __tablename__ = "net_vlans"
    __table_args__ = (
        CheckConstraint("number BETWEEN 1 AND 4094", name="ck_net_vlans_number"),
        UniqueConstraint(
            "number", "site_id", name="uq_net_vlans_number_site", postgresql_nulls_not_distinct=True
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    number: Mapped[int] = mapped_column(Integer)
    # z. B. „Arbeitsplätze“
    name: Mapped[str] = mapped_column(String(120))
    # Schlüssel aus core/palette.py; daran findet man das VLAN an den Anschlüssen wieder
    color: Mapped[str] = mapped_column(String(12), default="blau", server_default="blau")
    note: Mapped[str] = mapped_column(Text, default="", server_default="")
    # Leer: überall
    site_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_sites.id", ondelete="RESTRICT"), index=True
    )
    area_id: Mapped[int | None] = mapped_column(
        ForeignKey("net_areas.id", ondelete="RESTRICT"), index=True
    )
    # Zuständige Abteilung: reine Angabe, Rechte gibt nur der Bereich
    department_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="RESTRICT"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class NetSubnet(Base):
    """Ein internes Netz, z. B. 10.0.0.0/24. Netze überschneiden sich nie, auch nicht mit den
    öffentlichen Blöcken; eine Adresse gehört so immer zu genau einem Netz."""

    __tablename__ = "net_subnets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # Netz in einheitlicher Schreibweise (ipaddress), eindeutig
    cidr: Mapped[str] = mapped_column(String(50), unique=True)
    version: Mapped[int] = mapped_column(Integer)
    # z. B. „Clients Etage 1“
    name: Mapped[str] = mapped_column(String(120))
    vlan_id: Mapped[int | None] = mapped_column(
        ForeignKey("net_vlans.id", ondelete="SET NULL"), index=True
    )
    # Dynamisch vergebener Bereich (DHCP), von und bis; beide oder keins
    dhcp_from: Mapped[str] = mapped_column(String(45), default="", server_default="")
    dhcp_to: Mapped[str] = mapped_column(String(45), default="", server_default="")
    note: Mapped[str] = mapped_column(Text, default="", server_default="")
    area_id: Mapped[int | None] = mapped_column(
        ForeignKey("net_areas.id", ondelete="RESTRICT"), index=True
    )
    site_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_sites.id", ondelete="RESTRICT"), index=True
    )
    # Zuständige Abteilung: reine Angabe, Rechte gibt nur der Bereich
    department_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="RESTRICT"), index=True
    )
    # Frühere zuständige Stelle (bis 0.336); zählt nur, solange keine Abteilung gewählt ist
    position_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_positions.id", ondelete="SET NULL"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class NetParent(Base):
    """Ein übergeordnetes Netz, z. B. 10.0.0.0/16: gliedert die Netze darin und nimmt selbst keine
    Adressen auf (parents.py)."""

    __tablename__ = "net_parents"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # Netz in einheitlicher Schreibweise (ipaddress), eindeutig
    cidr: Mapped[str] = mapped_column(String(50), unique=True)
    version: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(String(120))
    note: Mapped[str] = mapped_column(Text, default="", server_default="")
    # Wer das übergeordnete Netz pflegt; für die Netze darin zählt ihr eigener Bereich
    area_id: Mapped[int | None] = mapped_column(
        ForeignKey("net_areas.id", ondelete="RESTRICT"), index=True
    )
    site_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_sites.id", ondelete="RESTRICT"), index=True
    )
    # Zuständige Abteilung: reine Angabe, Rechte gibt nur der Bereich
    department_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="RESTRICT"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class NetHost(Base):
    """Eine vergebene oder reservierte Adresse eines internen Netzes."""

    __tablename__ = "net_hosts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    subnet_id: Mapped[int] = mapped_column(
        ForeignKey("net_subnets.id", ondelete="CASCADE"), index=True
    )
    # einheitliche Schreibweise, eindeutig
    address: Mapped[str] = mapped_column(String(45), unique=True)
    # Wer oder was die Adresse nutzt, z. B. „drucker-01“
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(20), default="vergeben", server_default="vergeben")
    # Gerät aus dem IT-Bestand
    hardware_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_hardware.id", ondelete="SET NULL"), index=True
    )
    # Rack-Gerät, dem die Adresse gehört, und auf Wunsch der Anschluss (device_links.py)
    rack_device_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_devices.id", ondelete="SET NULL"), index=True
    )
    rack_port_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_ports.id", ondelete="SET NULL"), index=True
    )
    # Wofür, frei gewählt, z. B. „Verwaltung“ oder „Backup“
    purpose: Mapped[str] = mapped_column(String(60), default="", server_default="")
    note: Mapped[str] = mapped_column(String(1000), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class NetSubnetHistory(Base):
    """Verlauf eines internen Netzes: anlegen und ändern (geht mit dem Netz)."""

    __tablename__ = "net_subnet_history"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    subnet_id: Mapped[int] = mapped_column(
        ForeignKey("net_subnets.id", ondelete="CASCADE"), index=True
    )
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # „angelegt“, „geaendert“
    action: Mapped[str] = mapped_column(String(20))
    # [{"feld": "VLAN", "vorher": "…", "nachher": "…"}]
    changes: Mapped[list[dict[str, str]]] = mapped_column(JSONB, default=list)
    by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
