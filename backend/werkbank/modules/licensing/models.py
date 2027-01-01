"""Datenmodell der Lizenzverwaltung.

Ein Paket ist eine Lizenzgruppe in Entra (gruppenbasierte Lizenzierung, z. B. „E3 full“).
Je Stelle des gemeinsamen Stellenplans werden die geplanten Pakete gepflegt (höchstens ein
Basispaket wie E3 oder F3, dazu beliebig viele Zusatzpakete wie Entra ID P2). Die Werkbank
schreibt nichts in Entra; sie liest Gruppen und Mitglieder nur, um Plan und Stand abzugleichen.
"""

import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    UniqueConstraint,
    Uuid,
    event,
    func,
)
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, Session, mapped_column, relationship

from werkbank.db import Base
from werkbank.modules.inventory.models import InventoryPosition


class LicPackage(Base):
    """Ein Lizenzpaket: eine Entra-Gruppe, die eine Lizenz mit bestimmten Diensten zuweist."""

    __tablename__ = "lic_packages"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    note: Mapped[str] = mapped_column(String(300), default="", server_default="")
    # „basis“ (z. B. E3, F3; höchstens eines je Stelle) oder „zusatz“ (z. B. Entra ID P2)
    kind: Mapped[str] = mapped_column(String(10), default="basis", server_default="basis")
    # Entra-Gruppe (Objekt-ID) und ihr Name beim letzten Abruf
    group_oid: Mapped[str] = mapped_column(String(36), unique=True)
    group_name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    # Lizenz, die die Gruppe zuweist (SKU); leer, wenn die Gruppe keine zuweist
    sku_id: Mapped[str] = mapped_column(String(64), default="", server_default="")
    # Dienste der Lizenz: [{"plan": "EXCHANGE_S_ENTERPRISE", "name": "Exchange", "on": true}]
    services: Mapped[list[dict[str, object]]] = mapped_column(
        JSONB, default=list, server_default=sql_text("'[]'::jsonb")
    )
    # Mitglieder der Gruppe beim letzten Abruf (direkte Mitglieder, Personen)
    members: Mapped[int | None] = mapped_column(Integer)
    sort: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Fehler beim letzten Abruf der Gruppe (z. B. gelöscht oder keine Berechtigung)
    fetch_error: Mapped[str] = mapped_column(String(300), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# Geplante Pakete je Stelle
lic_position_packages = Table(
    "lic_position_packages",
    Base.metadata,
    Column(
        "position_id",
        Integer,
        ForeignKey("lic_positions.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "package_id",
        Integer,
        ForeignKey("lic_packages.id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    ),
)


class LicPosition(Base):
    """Lizenz-Teil einer Stelle im gemeinsamen Stellenplan: geplante Pakete und Gruppe.

    Zu jeder Stelle (`InventoryPosition`) gibt es genau einen Lizenz-Teil; er entsteht mit der
    Stelle (siehe `_add_license_parts`). Bezeichnung, Abteilung, Person und Notiz gehören der
    gemeinsamen Stelle; die Eigenschaften hier lesen und schreiben sie dort.
    """

    __tablename__ = "lic_positions"

    id: Mapped[int] = mapped_column(primary_key=True)
    inventory_position_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_positions.id", ondelete="CASCADE"), unique=True
    )
    stelle: Mapped[InventoryPosition] = relationship(lazy="joined", innerjoin=True)
    # Gruppe wie in der früheren Liste (z. B. „A“)
    group_label: Mapped[str] = mapped_column(String(40), default="", server_default="")
    # Geplante Pakete; leer = keine Lizenz
    packages: Mapped[list[LicPackage]] = relationship(
        secondary=lic_position_packages, lazy="selectin", order_by=LicPackage.id
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    @property
    def package_ids(self) -> list[int]:
        return [pack.id for pack in self.packages]

    # Felder der gemeinsamen Stelle
    @property
    def number(self) -> str:
        return self.stelle.number

    @property
    def title(self) -> str:
        return self.stelle.name

    @title.setter
    def title(self, value: str) -> None:
        self.stelle.name = value

    @property
    def staff_group(self) -> str:
        return self.stelle.staff_group

    @staff_group.setter
    def staff_group(self, value: str) -> None:
        self.stelle.staff_group = value

    @property
    def department_id(self) -> int | None:
        return self.stelle.department_id

    @department_id.setter
    def department_id(self, value: int | None) -> None:
        self.stelle.department_id = value

    @property
    def person_oid(self) -> str | None:
        return self.stelle.person_oid

    @person_oid.setter
    def person_oid(self, value: str | None) -> None:
        self.stelle.person_oid = value

    @property
    def person_name(self) -> str:
        return self.stelle.person_name

    @person_name.setter
    def person_name(self, value: str) -> None:
        self.stelle.person_name = value

    @property
    def person_upn(self) -> str:
        return self.stelle.person_upn

    @person_upn.setter
    def person_upn(self, value: str) -> None:
        self.stelle.person_upn = value

    @property
    def person_text(self) -> str:
        return self.stelle.person_text

    @person_text.setter
    def person_text(self, value: str) -> None:
        self.stelle.person_text = value

    @property
    def note(self) -> str:
        return self.stelle.note

    @note.setter
    def note(self, value: str) -> None:
        self.stelle.note = value


@event.listens_for(Session, "before_flush")
def _add_license_parts(session: Session, _context: object, _instances: object) -> None:
    """Jede neue Stelle bekommt ihren Lizenz-Teil, egal welcher Bereich sie anlegt."""
    taken = {item.stelle for item in session.new if isinstance(item, LicPosition)}
    for item in list(session.new):
        if isinstance(item, InventoryPosition) and item not in taken:
            session.add(LicPosition(stelle=item))


class LicPositionEvent(Base):
    """Verlauf einer Stelle: was sich wann geändert hat (ohne Werte von Personen)."""

    __tablename__ = "lic_position_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    position_id: Mapped[int] = mapped_column(
        ForeignKey("lic_positions.id", ondelete="CASCADE"), index=True
    )
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    user_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    text: Mapped[str] = mapped_column(String(300))
    # True bei Änderungen aus einem Import
    imported: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))


class LicGroupMember(Base):
    """Direktes Mitglied (Person) einer Paketgruppe beim letzten Abgleich."""

    __tablename__ = "lic_group_members"

    package_id: Mapped[int] = mapped_column(
        ForeignKey("lic_packages.id", ondelete="CASCADE"), primary_key=True
    )
    oid: Mapped[str] = mapped_column(String(36), primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    upn: Mapped[str] = mapped_column(String(200), default="", server_default="")
    given_name: Mapped[str] = mapped_column(String(100), default="", server_default="")
    surname: Mapped[str] = mapped_column(String(100), default="", server_default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default=sql_text("true"))


class LicDeviationSeen(Base):
    """Seit wann eine Abweichung besteht; für „neu“ und damit jede nur einmal gemeldet wird."""

    __tablename__ = "lic_deviations_seen"

    key: Mapped[str] = mapped_column(String(200), primary_key=True)
    first_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # Beim ersten Abgleich gefunden: Ausgangsstand, wird nicht gemeldet
    baseline: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    # „Bewusst so lassen“: wer, wann, warum und zu welchem Stand (Einzelheiten). Ändern sich die
    # Einzelheiten, gilt die Abweichung wieder als offen.
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    accepted_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    accepted_reason: Mapped[str] = mapped_column(String(300), default="", server_default="")
    accepted_detail: Mapped[str] = mapped_column(String(500), default="", server_default="")


class LicQuota(Base):
    """Kontingent einer Abteilung: feste Menge eines Pakets für Personen ohne eigene Stelle."""

    __tablename__ = "lic_quotas"

    id: Mapped[int] = mapped_column(primary_key=True)
    department_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="RESTRICT"), index=True
    )
    name: Mapped[str] = mapped_column(String(120))
    package_id: Mapped[int | None] = mapped_column(
        ForeignKey("lic_packages.id", ondelete="SET NULL"), index=True
    )
    amount: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    note: Mapped[str] = mapped_column(String(300), default="", server_default="")
    sort: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class LicQuotaMember(Base):
    """Person aus Entra, die einem Kontingent zugeordnet ist."""

    __tablename__ = "lic_quota_members"
    __table_args__ = (UniqueConstraint("quota_id", "person_oid"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    quota_id: Mapped[int] = mapped_column(
        ForeignKey("lic_quotas.id", ondelete="CASCADE"), index=True
    )
    person_oid: Mapped[str] = mapped_column(String(36), index=True)
    person_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    person_upn: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # Seit wann das Konto in Entra fehlt (gelöscht); nach 30 Tagen fällt der Eintrag weg
    missing_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # In Entra vom Mitglied zum Gast geworden: bleibt stehen, bis jemand entscheidet
    is_guest: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    added_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    added_by: Mapped[str] = mapped_column(String(200), default="", server_default="")


class LicCase(Base):
    """Vorgang aus dem Abgleich mit der Personalliste: etwas, das jemand entscheiden muss.

    Arten: „person“ (Person nicht eindeutig in Entra, Name steht vorläufig als Text auf der
    Stelle), „bezeichnung“ (Beschäftigungsgruppe leer, Bezeichnung vorläufig aus der Kostenstelle),
    „nicht_in_liste“ (Person auf der Stelle steht nicht in der Personalliste). Je Stelle und Art
    höchstens ein offener Vorgang; ein neuer Abgleich aktualisiert ihn statt einen zweiten
    anzulegen.
    """

    __tablename__ = "lic_cases"
    __table_args__ = (
        Index(
            "uq_lic_cases_open",
            "position_id",
            "kind",
            unique=True,
            postgresql_where=sql_text("status = 'offen'"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    position_id: Mapped[int] = mapped_column(
        ForeignKey("lic_positions.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(10), default="offen", server_default="offen")
    # Angaben aus der Liste: Name, Ergebnis des Abgleichs, Vorschläge aus Entra,
    # vorläufige Bezeichnung, Kostenstelle
    detail: Mapped[dict[str, object]] = mapped_column(JSONB, default=dict, server_default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    resolution: Mapped[str] = mapped_column(String(300), default="", server_default="")


class LicNameLink(Base):
    """Gemerkte Zuordnung: ein Name aus der Personalliste gehört zu dieser Person in Entra.

    Entsteht, wenn jemand in einem Vorgang eine Person von Hand wählt; beim nächsten Abgleich ist
    der Name dann eindeutig. Gilt für alle Abgleiche mit der Personalliste.
    """

    __tablename__ = "lic_name_links"

    id: Mapped[int] = mapped_column(primary_key=True)
    # Name aus der Liste, normalisiert und ohne Vorsatzwörter (`importer.name_key`)
    key: Mapped[str] = mapped_column(String(200), unique=True)
    list_name: Mapped[str] = mapped_column(String(200))
    person_oid: Mapped[str] = mapped_column(String(36))
    person_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    person_upn: Mapped[str] = mapped_column(String(200), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    created_by: Mapped[str] = mapped_column(String(200), default="", server_default="")


class LicAccountKind(Base):
    """Art eines Kontos ohne Stelle (einstellbar), mit Namensmustern für Vorschläge."""

    __tablename__ = "lic_account_kinds"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    # Muster für den Anmeldenamen vor dem @ oder den Anzeigenamen, * und ? als Platzhalter
    patterns: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default="[]")
    sort: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class LicAccount(Base):
    """Konto (Mitglied) des Tenants beim letzten Abgleich, mit der Einordnung als Konto ohne Stelle.

    Ein Konto ohne Stelle hat weder eine Stelle im Stellenplan noch einen Platz in einem
    Kontingent. Die Einordnung sagt, was es ist (Art), warum es so bleibt und wer zuständig ist.
    """

    __tablename__ = "lic_accounts"
    __table_args__ = (
        CheckConstraint(
            "responsible_position_id IS NULL OR responsible_oid IS NULL", name="zustaendig"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    oid: Mapped[str] = mapped_column(String(36), unique=True)
    name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    upn: Mapped[str] = mapped_column(String(200), default="", server_default="")
    mail: Mapped[str] = mapped_column(String(200), default="", server_default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default=sql_text("true"))
    first_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # Beim ersten Lesen schon da: wird nicht in der Glocke gemeldet
    baseline: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    kind_id: Mapped[int | None] = mapped_column(
        ForeignKey("lic_account_kinds.id", ondelete="RESTRICT"), index=True
    )
    reason: Mapped[str] = mapped_column(String(300), default="", server_default="")
    # Zuständige Stelle; die Person kommt beim Lesen aus dem Stellenplan
    responsible_position_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_positions.id", ondelete="RESTRICT"), index=True
    )
    # Person direkt: nur noch Altbestand, der keiner Stelle eindeutig zuzuordnen war
    responsible_oid: Mapped[str | None] = mapped_column(String(36))
    responsible_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    recheck_on: Mapped[date | None] = mapped_column(Date)
    license_wanted: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )
    # Welches Paket das Konto haben soll; zählt als geplant. Leer trotz `license_wanted`: aus der
    # Zeit, als es nur ja oder nein gab, oder das Paket wurde gelöscht
    license_package_id: Mapped[int | None] = mapped_column(
        ForeignKey("lic_packages.id", ondelete="SET NULL"), index=True
    )
    classified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    classified_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    classified_by_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)

    kind: Mapped[LicAccountKind | None] = relationship(lazy="joined")


class LicAccountEvent(Base):
    """Verlauf der Einordnung eines Kontos."""

    __tablename__ = "lic_account_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(
        ForeignKey("lic_accounts.id", ondelete="CASCADE"), index=True
    )
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    user_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    text: Mapped[str] = mapped_column(String(300))
