"""Tabellen des Bereichs Software im IT-Bestand.

Eine Software ist ein Programm oder Dienst, ein Paket fasst mehrere Bestandteile zusammen
(z. B. eine Suite). Lizenzen hängen an Kontingenten: Eine einzelne Software hat genau eins, ein
Paket beliebig viele. Je Kontingent gibt es eine Nutzerliste, die in der Werkbank gepflegt und
mit Entra-Gruppen abgeglichen wird. Die Werkbank schreibt nichts in Entra.
"""

import uuid
from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from werkbank.db import Base

# Verweise auf Budget, Projekte und Tickets; die Tabellen müssen mit registriert sein.
from werkbank.modules.budget import models as _budget_models  # noqa: F401
from werkbank.modules.projects import models as _projects_models  # noqa: F401
from werkbank.modules.tickets import models as _tickets_models  # noqa: F401

# Lebenszyklus: in Planung, in Einführung, in Betrieb, außer Betrieb
STATUSES: tuple[str, ...] = ("planung", "einfuehrung", "betrieb", "ausser_betrieb")
STATUS_RETIRED = "ausser_betrieb"
# Art der Bereitstellung
KINDS: tuple[str, ...] = ("cloud", "installiert", "server", "sonstiges")
# Woraus die IT die Software bezahlt
BUDGET_LINKS: tuple[str, ...] = ("vertrag", "posten", "keine")
# Lizenzmodell eines Kontingents (wie gezählt wird)
MODELS: tuple[str, ...] = (
    "person",
    "geraet",
    "gleichzeitig",
    "server",
    "unternehmen",
    "verbrauch",
    "kostenlos",
    "oem",
)
# Bezugsart eines Kontingents
ACQUISITIONS: tuple[str, ...] = ("abo", "kauf", "test")
# Zweck einer Entra-Gruppe
GROUP_PURPOSES: tuple[str, ...] = ("lizenz", "sso", "sonstige")
# Art der Verknüpfung mit einem Projekt
PROJECT_LINKS: tuple[str, ...] = ("einfuehrung", "abloesung", "aenderung")


class Software(Base):
    """Ein Programm, ein Dienst oder ein Paket mit Bestandteilen."""

    __tablename__ = "software"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160), unique=True)
    description: Mapped[str] = mapped_column(String(500), default="", server_default="")
    kind: Mapped[str] = mapped_column(String(16), default="cloud", server_default="cloud")
    version: Mapped[str] = mapped_column(String(60), default="", server_default="")
    status: Mapped[str] = mapped_column(String(16), default="betrieb", server_default="betrieb")
    # Paket: mehrere Bestandteile und Kontingente; sonst genau ein Kontingent
    is_package: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    # Hersteller bzw. Anbieter aus der Partnerliste des IT-Budgets
    partner_id: Mapped[int | None] = mapped_column(
        ForeignKey("budget_partners.id", ondelete="RESTRICT"), index=True
    )
    # Eigene Stichwörter für den Vorschlag an Tickets (der Name zählt immer)
    keywords: Mapped[list[str]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    # Verknüpfung mit dem IT-Budget: vertrag, posten, keine; None: noch nicht festgelegt
    budget_link: Mapped[str | None] = mapped_column(String(10))
    contract_id: Mapped[int | None] = mapped_column(
        ForeignKey("budget_contracts.id", ondelete="RESTRICT"), index=True
    )
    budget_item_id: Mapped[int | None] = mapped_column(
        ForeignKey("budget_items.id", ondelete="RESTRICT"), index=True
    )
    # Verweis auf den Eintrag im Passwort-Tresor (nur https), nie der Schlüssel selbst
    vault_url: Mapped[str] = mapped_column(String(300), default="", server_default="")
    customer_number: Mapped[str] = mapped_column(String(60), default="", server_default="")
    note: Mapped[str] = mapped_column(String(1000), default="", server_default="")
    # Anwendungs-ID (App-ID) der Unternehmens-App in Entra, für SSO-Zertifikate
    entra_app_id: Mapped[str] = mapped_column(String(64), default="", server_default="")
    # Außer Betrieb genommen: wann, von wem, abgelöst durch
    retired_on: Mapped[date | None] = mapped_column(Date)
    retired_by_oid: Mapped[str] = mapped_column(String(64), default="", server_default="")
    retired_by_name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    replaced_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("software.id", ondelete="SET NULL")
    )
    # Die Nutzerlisten wurden 12 Monate nach dem Außer-Betrieb-Nehmen geleert (Anzahl bleibt)
    users_cleared_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    users_cleared_count: Mapped[int | None] = mapped_column(Integer)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class SoftwareComponent(Base):
    """Ein Bestandteil eines Pakets (z. B. ein Programm einer Suite), ohne eigene Lizenzen."""

    __tablename__ = "software_components"
    __table_args__ = (UniqueConstraint("software_id", "name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    software_id: Mapped[int] = mapped_column(
        ForeignKey("software.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(120))
    keywords: Mapped[list[str]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    # Kontingente, in denen der Bestandteil enthalten ist (IDs)
    quota_ids: Mapped[list[int]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    # False: wird nicht mehr genutzt, nicht mehr vorgeschlagen und nicht mehr wählbar
    active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # Entfernt, aber in der Doku noch verwiesen: Verweise zeigen dann auf das Paket
    removed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SoftwareQuota(Base):
    """Ein Kontingent: Lizenzmodell, Bezugsart, Menge und Preis je Lizenz."""

    __tablename__ = "software_quotas"
    __table_args__ = (UniqueConstraint("software_id", "name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    software_id: Mapped[int] = mapped_column(
        ForeignKey("software.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(120))
    model: Mapped[str] = mapped_column(String(16), default="person", server_default="person")
    acquisition: Mapped[str] = mapped_column(String(8), default="abo", server_default="abo")
    # Anzahl Lizenzen (Personen, Geräte, Sitzungen, Kerne …); None: ohne feste Menge
    quantity: Mapped[int | None] = mapped_column(Integer)
    # Preis je Lizenz und Jahr, netto in Cent; None: aus dem Vertrag gerechnet bzw. unbekannt
    price_cents: Mapped[int | None] = mapped_column(BigInteger)
    # Gültig bis (Kauf mit Wartung, Testversion); Abos laufen über den Vertrag
    valid_until: Mapped[date | None] = mapped_column(Date)
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # Wer die Nutzerliste führt: hand (in der Werkbank gepflegt) oder gruppe (folgt der Gruppe)
    leader: Mapped[str] = mapped_column(String(8), default="hand", server_default="hand")
    # Nur bei „gruppe“: seit wann die Gruppe leer ist, obwohl Personen in der Liste stehen
    empty_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Hängt die Lizenz nicht an Personen (counting.py): wie viele in Benutzung sind
    used: Mapped[int | None] = mapped_column(Integer)
    used_note: Mapped[str] = mapped_column(String(300), default="", server_default="")
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SoftwareGroup(Base):
    """Eine Entra-Gruppe der Software, z. B. für Lizenzen eines Kontingents oder für SSO."""

    __tablename__ = "software_groups"
    __table_args__ = (UniqueConstraint("software_id", "group_oid"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    software_id: Mapped[int] = mapped_column(
        ForeignKey("software.id", ondelete="CASCADE"), index=True
    )
    # Nur bei Lizenzgruppen: Kontingent, dessen Nutzerliste mit der Gruppe abgeglichen wird
    quota_id: Mapped[int | None] = mapped_column(
        ForeignKey("software_quotas.id", ondelete="SET NULL"), index=True
    )
    group_oid: Mapped[str] = mapped_column(String(36))
    name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    purpose: Mapped[str] = mapped_column(String(8), default="lizenz", server_default="lizenz")
    member_count: Mapped[int | None] = mapped_column(Integer)
    synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sync_error: Mapped[str] = mapped_column(String(300), default="", server_default="")


class SoftwareGroupMember(Base):
    """Stand des letzten Abrufs: ein direktes Mitglied einer Gruppe."""

    __tablename__ = "software_group_members"

    group_id: Mapped[int] = mapped_column(
        ForeignKey("software_groups.id", ondelete="CASCADE"), primary_key=True
    )
    oid: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    upn: Mapped[str] = mapped_column(String(256), default="", server_default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


class SoftwareUser(Base):
    """Eine Person in der Nutzerliste eines Kontingents (in der Werkbank gepflegt)."""

    __tablename__ = "software_users"
    __table_args__ = (UniqueConstraint("quota_id", "oid"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    quota_id: Mapped[int] = mapped_column(
        ForeignKey("software_quotas.id", ondelete="CASCADE"), index=True
    )
    oid: Mapped[str] = mapped_column(String(36), index=True)
    name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    upn: Mapped[str] = mapped_column(String(256), default="", server_default="")
    since: Mapped[date | None] = mapped_column(Date)
    note: Mapped[str] = mapped_column(String(300), default="", server_default="")
    # Stand in Entra beim letzten Abgleich: aktiv, deaktiviert, gast oder geloescht
    entra_state: Mapped[str] = mapped_column(String(12), default="aktiv", server_default="aktiv")
    # Seit wann das Konto in Entra fehlt (gelöscht); nach 30 Tagen fällt der Eintrag weg
    missing_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SoftwareDecision(Base):
    """„Bewusst so lassen“ für eine Abweichung im Abgleich (mit Pflichtgrund)."""

    __tablename__ = "software_decisions"
    __table_args__ = (UniqueConstraint("quota_id", "oid", "kind"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    quota_id: Mapped[int] = mapped_column(
        ForeignKey("software_quotas.id", ondelete="CASCADE"), index=True
    )
    oid: Mapped[str] = mapped_column(String(36))
    # nur_liste, nur_gruppe, deaktiviert, gast
    kind: Mapped[str] = mapped_column(String(12))
    reason: Mapped[str] = mapped_column(String(300))
    decided_by_oid: Mapped[str] = mapped_column(String(64), default="", server_default="")
    decided_by_name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SoftwarePersonChange(Base):
    """Verlauf der Nutzerliste: Zu- und Abgänge und Entscheidungen, 12 Monate."""

    __tablename__ = "software_person_changes"
    __table_args__ = (Index("ix_software_person_changes_quota_at", "quota_id", "at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    quota_id: Mapped[int] = mapped_column(ForeignKey("software_quotas.id", ondelete="CASCADE"))
    oid: Mapped[str] = mapped_column(String(36))
    name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    upn: Mapped[str] = mapped_column(String(256), default="", server_default="")
    # Alle Änderungen eines Abgleichs haben denselben Zeitpunkt
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # zugang, abgang, verschoben_hin, verschoben_weg, bewusst, wieder_offen; ohne Person:
    # folgt_gruppe, von_hand, zahl
    kind: Mapped[str] = mapped_column(String(16))
    # hand, gruppe (Abgleich), umstellung (Ausgangsstand) oder entra (Konto gelöscht)
    source: Mapped[str] = mapped_column(String(12))
    # Grund, Gruppen oder das andere Kontingent
    detail: Mapped[str] = mapped_column(String(300), default="", server_default="")
    by_oid: Mapped[str] = mapped_column(String(64), default="", server_default="")
    by_name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    # Angaben beim Abgang; kommt die Person zurück, bevor er bestätigt ist, gelten sie wieder
    since: Mapped[date | None] = mapped_column(Date)
    note: Mapped[str] = mapped_column(String(300), default="", server_default="")
    # Zu- und Abgänge aus der Gruppe stehen unter „Zu klären“, bis sie jemand bestätigt
    pending: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    confirmed_by_oid: Mapped[str] = mapped_column(String(64), default="", server_default="")
    confirmed_by_name: Mapped[str] = mapped_column(String(256), default="", server_default="")


class SoftwareTicketLink(Base):
    """Ein Ticket an der Software, wahlweise an einem Bestandteil eines Pakets."""

    __tablename__ = "software_ticket_links"
    __table_args__ = (UniqueConstraint("ticket_id", "software_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    software_id: Mapped[int] = mapped_column(
        ForeignKey("software.id", ondelete="CASCADE"), index=True
    )
    component_id: Mapped[int | None] = mapped_column(
        ForeignKey("software_components.id", ondelete="SET NULL"), index=True
    )
    ticket_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tickets.id", ondelete="CASCADE"), index=True
    )
    created_by_name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SoftwareTicketDismissal(Base):
    """„Passt nicht“: Der Vorschlag dieser Software kommt für das Ticket nicht wieder."""

    __tablename__ = "software_ticket_dismissals"

    ticket_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tickets.id", ondelete="CASCADE"), primary_key=True
    )
    software_id: Mapped[int] = mapped_column(
        ForeignKey("software.id", ondelete="CASCADE"), primary_key=True
    )


class SoftwareProjectLink(Base):
    """Verknüpfung mit einem IT-Projekt: Einführung, Ablösung oder Änderung."""

    __tablename__ = "software_project_links"
    __table_args__ = (UniqueConstraint("project_id", "software_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    software_id: Mapped[int] = mapped_column(
        ForeignKey("software.id", ondelete="CASCADE"), index=True
    )
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(12))
    # Nur bei Ablösung: Nachfolger (für den Vorschlag beim Projektabschluss)
    replaced_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("software.id", ondelete="SET NULL")
    )
    # Vorschlag beim Projektabschluss erledigt (übernommen oder bewusst nicht)
    proposal_done: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SoftwareEvidence(Base):
    """Ein Nachweis zur Software (Lizenznachweis, AV-Vertrag, Angebot, Mail …) mit einer Datei."""

    __tablename__ = "software_evidence"

    id: Mapped[int] = mapped_column(primary_key=True)
    software_id: Mapped[int] = mapped_column(
        ForeignKey("software.id", ondelete="CASCADE"), index=True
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
    created_by_name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
