"""Tabellen des Bereichs IT-Bestand.

Hardware wird nie gelöscht, sondern ausgemustert: Inventurnummer, Seriennummer und Verlauf
bleiben so für Inventur und Nachweise erhalten.
"""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    and_,
    case,
    func,
    select,
)
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship, validates
from sqlalchemy.sql.elements import ColumnElement

from werkbank.core.floor_points import forget_point
from werkbank.db import Base

# Rechner: Sie heißen in Listen und auf ihrer Seite nach dem Hostnamen (InventoryHardware.label)
COMPUTER_KINDS = ("Notebook", "PC")


class InventoryKind(Base):
    """Eine Hardware-Art, z. B. Notebook oder Monitor (Stammdaten)."""

    __tablename__ = "inventory_kinds"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    # Geräte dieser Art haben einen Datenträger: Beim Ausmustern muss das Löschen
    # oder Vernichten bestätigt werden.
    has_storage: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )
    # Nutzungsdauer in Jahren: danach ist ein Gerät zur Erneuerung fällig (Statistik)
    lifetime_years: Mapped[int | None] = mapped_column(Integer)


class InventoryMaker(Base):
    """Ein Hersteller (Stammdaten)."""

    __tablename__ = "inventory_makers"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)


class InventoryModel(Base):
    """Ein Modell eines Herstellers (Stammdaten)."""

    __tablename__ = "inventory_models"
    __table_args__ = (UniqueConstraint("maker_id", "name", name="uq_inventory_models_maker_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    maker_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_makers.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(120))
    # Technische Daten aus Lenovo PSREF (nur Lenovo-Rechner mit MTM), gespeichert je Modell
    psref_name: Mapped[str] = mapped_column(String(160), default="", server_default="")
    psref_url: Mapped[str] = mapped_column(String(300), default="", server_default="")
    # Liste aus {"name", "value"}
    psref_specs: Mapped[list[dict[str, str]] | None] = mapped_column(JSONB)
    # ok, nicht_gefunden oder fehler; leer: noch nie abgefragt
    psref_status: Mapped[str] = mapped_column(String(16), default="", server_default="")
    # Grund des letzten Fehlers (leer, wenn der letzte Abruf geklappt hat)
    psref_error: Mapped[str] = mapped_column(String(300), default="", server_default="")
    psref_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Maschinentyp-Modell aus der Lenovo Support-API, wenn der Name keins ist (z. B. Monitore)
    psref_mtm: Mapped[str] = mapped_column(String(16), default="", server_default="")


class InventoryRetireReason(Base):
    """Ein Grund fürs Ausmustern (Stammdaten)."""

    __tablename__ = "inventory_retire_reasons"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)


class InventoryCity(Base):
    """Eine Stadt, oberste Ebene der Standorte."""

    __tablename__ = "inventory_cities"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)


class InventorySite(Base):
    """Ein Standort in einer Stadt, z. B. ein Gebäudekomplex."""

    __tablename__ = "inventory_sites"
    __table_args__ = (UniqueConstraint("city_id", "name", name="uq_inventory_sites_city_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    city_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_cities.id", ondelete="RESTRICT"), index=True
    )
    name: Mapped[str] = mapped_column(String(80))
    # Schlüssel aus core/palette.py, für die Marke des Standorts in den Netz-Listen
    color: Mapped[str] = mapped_column(String(12), default="blau", server_default="blau")


class InventorySection(Base):
    """Ein Gebäudeabschnitt eines Standorts."""

    __tablename__ = "inventory_sections"
    __table_args__ = (UniqueConstraint("site_id", "name", name="uq_inventory_sections_site_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    site_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_sites.id", ondelete="RESTRICT"), index=True
    )
    name: Mapped[str] = mapped_column(String(80))


class InventoryFloor(Base):
    """Eine Etage eines Gebäudeabschnitts; optional mit Grundriss."""

    __tablename__ = "inventory_floors"
    __table_args__ = (
        UniqueConstraint("section_id", "name", name="uq_inventory_floors_section_name"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    section_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_sections.id", ondelete="RESTRICT"), index=True
    )
    name: Mapped[str] = mapped_column(String(80))
    # Reihenfolge innerhalb des Abschnitts, z. B. -1 Keller, 0 Erdgeschoss
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class InventoryFloorPlan(Base):
    """Der Grundriss einer Etage als Bild (PNG, JPEG oder WebP; nie SVG)."""

    __tablename__ = "inventory_floor_plans"
    __table_args__ = (CheckConstraint("rotation IN (0, 90, 180, 270)", name="rotation_quarter"),)

    floor_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_floors.id", ondelete="CASCADE"), primary_key=True
    )
    content_type: Mapped[str] = mapped_column(String(32))
    data: Mapped[bytes] = mapped_column(LargeBinary)
    etag: Mapped[str] = mapped_column(String(32))
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    # Drehung beim Anzeigen im Uhrzeigersinn (0, 90, 180, 270). Das Bild bleibt unverändert;
    # Räume und Plätze sind in Prozent des ungedrehten Bilds gespeichert.
    rotation: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class InventoryRoom(Base):
    """Ein Raum auf einer Etage. Lage in Prozent des Grundrisses, als Rechteck oder mit Ecken."""

    __tablename__ = "inventory_rooms"
    __table_args__ = (UniqueConstraint("floor_id", "name", name="uq_inventory_rooms_floor_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    floor_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_floors.id", ondelete="RESTRICT"), index=True
    )
    name: Mapped[str] = mapped_column(String(80))
    # freiwillig: Nutzung oder Beschreibung, z. B. „Besprechung“ oder „Technik“
    description: Mapped[str] = mapped_column(String(120), default="", server_default="")
    # Technikraum: „serverraum“ oder „verteiler“ (Etagenverteiler); „flur“; leer: sonstiger Raum.
    # Nur in Technikräumen stehen Racks, darum immer über room_kinds.is_tech fragen
    kind: Mapped[str] = mapped_column(String(12), default="", server_default="")
    x: Mapped[float] = mapped_column(Float)
    y: Mapped[float] = mapped_column(Float)
    w: Mapped[float] = mapped_column(Float)
    h: Mapped[float] = mapped_column(Float)
    # Vieleck: Ecken der Reihe nach, x bis h ist dann das umschließende Rechteck; leer: Rechteck
    corners: Mapped[list[list[float]] | None] = mapped_column(JSONB(none_as_null=True))


class InventoryHardware(Base):
    """Ein Gerät im Bestand."""

    __tablename__ = "inventory_hardware"
    __table_args__ = (
        # Inventurnummer eindeutig, sobald eine eingetragen ist
        Index(
            "uq_inventory_hardware_inventory_no",
            "inventory_no",
            unique=True,
            postgresql_where=sql_text("inventory_no IS NOT NULL"),
        ),
        CheckConstraint("position_id IS NULL OR workplace_id IS NULL", name="one_holder"),
        CheckConstraint(
            "(point_x IS NULL) = (point_y IS NULL) AND (point_x IS NULL OR room_id IS NOT NULL)",
            name="point_in_room",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    kind_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_kinds.id", ondelete="RESTRICT"), index=True
    )
    model_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_models.id", ondelete="RESTRICT"), index=True
    )
    # Bezeichnung, z. B. „Notebook 14 Zoll“
    name: Mapped[str] = mapped_column(String(160))
    serial: Mapped[str] = mapped_column(String(80), default="", server_default="")
    inventory_no: Mapped[str | None] = mapped_column(String(40))
    hostname: Mapped[str] = mapped_column(String(80), default="", server_default="")
    # Raum, in dem das Gerät steht (z. B. Lager oder Besprechungsraum)
    room_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_rooms.id", ondelete="RESTRICT"), index=True
    )
    # Punkt auf dem Grundriss in Prozent des Raums, wie bei den Arbeitsplätzen; nur mit Raum
    point_x: Mapped[float | None] = mapped_column(Float)
    point_y: Mapped[float | None] = mapped_column(Float)
    # Zugeordnet zu einer Stelle oder einem Arbeitsplatz (höchstens eins von beiden)
    position_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_positions.id", ondelete="RESTRICT"), index=True
    )
    workplace_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_workplaces.id", ondelete="RESTRICT"), index=True
    )
    # Übergabezeit (successions.py): gehört der Nachfolge, nicht der Person an der Stelle
    owner_oid: Mapped[str | None] = mapped_column(String(36), index=True)
    owner_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # Gerät in NinjaOne (ID) mit den zuletzt gelesenen Kenndaten
    ninja_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    ninja_facts: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    # zuletzt im Abgleich gesehen; seit wann es in NinjaOne fehlt
    ninja_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ninja_missing_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Monitor: Rechner, an dem er laut Custom Field in NinjaOne zuletzt hing
    connected_to_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_hardware.id", ondelete="SET NULL"), index=True
    )
    # Anschaffungsdatum (von Hand); Grundlage für das Alter in der Statistik
    purchased_on: Mapped[date | None] = mapped_column(Date)
    # Herkunft: von Hand erfasst („manuell“) oder aus NinjaOne („ninja“)
    source: Mapped[str] = mapped_column(String(16), default="manuell", server_default="manuell")
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    # aktiv oder ausgemustert
    status: Mapped[str] = mapped_column(
        String(16), default="aktiv", server_default="aktiv", index=True
    )
    retired_on: Mapped[date | None] = mapped_column(Date)
    retire_reason_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_retire_reasons.id", ondelete="RESTRICT")
    )
    # entsorgt, abgegeben, leasing oder hersteller
    retire_whereabouts: Mapped[str | None] = mapped_column(String(16))
    # Datenträger gelöscht oder vernichtet (bestätigt beim Ausmustern)
    retire_wiped: Mapped[bool | None] = mapped_column(Boolean)
    retire_note: Mapped[str] = mapped_column(String(300), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Name der Art; nur lesen, für den Anzeigenamen
    kind_name: Mapped[str | None] = column_property(
        select(InventoryKind.name)
        .where(InventoryKind.id == kind_id)
        .correlate_except(InventoryKind)
        .scalar_subquery()
    )

    @hybrid_property
    def label(self) -> str:
        """Anzeigename: bei PCs und Notebooks der Hostname, sonst die Bezeichnung.

        Berechnet statt gespeichert, damit ein neuer Hostname aus NinjaOne sofort gilt und
        eigene Bezeichnungen erhalten bleiben.
        """
        return self.hostname if self.hostname and self.kind_name in COMPUTER_KINDS else self.name

    @label.inplace.expression
    @classmethod
    def _label_expression(cls) -> ColumnElement[str]:
        return case(
            (and_(cls.hostname != "", cls.kind_name.in_(COMPUTER_KINDS)), cls.hostname),
            else_=cls.name,
        )

    @property
    def full_label(self) -> str:
        """Hostname und Bezeichnung zusammen, für alle, die den Hostnamen nicht kennen."""
        return self.name if self.label == self.name else f"{self.label} · {self.name}"

    @validates("position_id")
    def _forget_owner(self, _key: str, value: int | None) -> int | None:
        """An einer anderen Stelle gilt der Vermerk zur Nachfolge nicht mehr."""
        if value != self.position_id:
            self.owner_oid, self.owner_name = None, ""
            forget_point(self)
        return value

    @validates("room_id", "workplace_id")
    def _forget_point(self, key: str, value: int | None) -> int | None:
        """In einem anderen Raum passt der Punkt nicht mehr; am Arbeitsplatz gilt dessen Punkt."""
        if value != getattr(self, key):
            forget_point(self)
        return value


class InventoryEvent(Base):
    """Ein Eintrag im Verlauf eines Geräts, einer Stelle, eines Arbeitsplatzes oder Vorgangs.

    Der Text entsteht in der Werkbank selbst (Notizen schreiben Bearbeiter). Genau eins der
    vier Ziele ist gesetzt.
    """

    __tablename__ = "inventory_events"
    __table_args__ = (
        CheckConstraint(
            "(hardware_id IS NOT NULL)::int + (position_id IS NOT NULL)::int"
            " + (workplace_id IS NOT NULL)::int + (case_id IS NOT NULL)::int = 1",
            name="one_target",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    hardware_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_hardware.id", ondelete="CASCADE"), index=True
    )
    position_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_positions.id", ondelete="CASCADE"), index=True
    )
    workplace_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_workplaces.id", ondelete="CASCADE"), index=True
    )
    case_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_cases.id", ondelete="CASCADE"), index=True
    )
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    # None: von der Werkbank selbst (z. B. ein Abgleich)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    text: Mapped[str] = mapped_column(String(400))


class InventoryWorkplacePurpose(Base):
    """Zweck eines Pool-Arbeitsplatzes, z. B. Desk-Sharing oder Schulung (Stammdaten)."""

    __tablename__ = "inventory_workplace_purposes"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)


class InventoryRackRole(Base):
    """Rolle eines Rack-Geräts, z. B. „Core-Switch“ (Stammdaten). Kein Zugriffsrecht."""

    __tablename__ = "inventory_rack_roles"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    # Schlüssel aus core/palette.py, der Name steht immer daneben
    color: Mapped[str] = mapped_column(String(12), default="blau", server_default="blau")
    # Bereich, der sie angelegt hat und sie unbenutzt löschen darf (racks/roles.py)
    area_id: Mapped[int | None] = mapped_column(
        ForeignKey("net_areas.id", ondelete="SET NULL"), index=True
    )


class InventoryDepartment(Base):
    """Eine Abteilung, der Stellen angehören (Stammdaten)."""

    __tablename__ = "inventory_departments"
    __table_args__ = (
        Index(
            "uq_inventory_departments_short",
            "short",
            unique=True,
            postgresql_where=sql_text("short <> ''"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    # Schlüssel aus core/palette.py, der Name steht immer daneben
    color: Mapped[str] = mapped_column(String(12), default="blau", server_default="blau")
    # Kürzel auf der Marke, ein bis drei Zeichen; angelegt wird über departments.new_department
    short: Mapped[str] = mapped_column(String(3), default="", server_default="")


class InventoryDepartmentAlias(Base):
    """Gemerkt: eine Kostenstelle aus der Personalliste entspricht dieser Abteilung.

    Entsteht beim Abgleich mit der Personalliste, wenn jemand „Entspricht Abteilung …“ wählt.
    """

    __tablename__ = "inventory_department_aliases"

    id: Mapped[int] = mapped_column(primary_key=True)
    # Bezeichnung der Kostenstelle, normalisiert (`licensing.importer.normalize`)
    key: Mapped[str] = mapped_column(String(200), unique=True)
    list_name: Mapped[str] = mapped_column(String(200))
    department_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="CASCADE"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    created_by: Mapped[str] = mapped_column(String(200), default="", server_default="")


class InventoryNumberRange(Base):
    """Nummernkreis: Präfix und nächste Zahl, z. B. für Stellen „ST-“ und 12 → „ST-012“."""

    __tablename__ = "inventory_number_ranges"

    # stelle, arbeitsplatz, vorgang oder verleih
    key: Mapped[str] = mapped_column(String(16), primary_key=True)
    prefix: Mapped[str] = mapped_column(String(10))
    next_value: Mapped[int] = mapped_column(Integer, default=1, server_default="1")


class InventoryPosition(Base):
    """Eine Stelle im gemeinsamen Stellenplan. Die Person stammt aus Entra oder ist nur Text.

    IT-Bestand und Lizenzverwaltung teilen sich die Stelle: Hardware und Arbeitsplätze hängen
    hier an (IT-Bestand), geplante Pakete am Lizenz-Teil (`licensing.models.LicPosition`, 1:1).
    """

    __tablename__ = "inventory_positions"

    id: Mapped[int] = mapped_column(primary_key=True)
    number: Mapped[str] = mapped_column(String(20), unique=True)
    # Frühere Nummern nach neuem Präfix, mit Leerzeichen getrennt; nur für die Suche
    former_numbers: Mapped[str] = mapped_column(Text, default="", server_default="")
    name: Mapped[str] = mapped_column(String(120))
    department_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="RESTRICT"), index=True
    )
    # Person aus Entra (Objekt-ID, Name und Anmeldename zum Zeitpunkt der Auswahl)
    person_oid: Mapped[str | None] = mapped_column(String(36), index=True)
    person_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    person_upn: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # Name ohne Konto in Entra (z. B. aus der Personalliste); nur gesetzt, wenn person_oid leer ist
    person_text: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # „Kein Eintritt nötig“ für diesen Namen, als Prüfsumme (entry_links.name_mark)
    entry_declined: Mapped[str] = mapped_column(String(64), default="", server_default="")
    # Beschäftigungsgruppe aus der Personalliste
    staff_group: Mapped[str] = mapped_column(String(120), default="", server_default="")
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    # Zuletzt beim Abgleich mit der Personalliste gefunden (leer: noch nie)
    listed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Steht absichtlich nicht in der Personalliste (z. B. Funktionskonto, Externe)
    outside_list: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class InventoryPositionReview(Base):
    """Vorgang „Zusammenführung prüfen“ aus dem Zusammenlegen der Stellenpläne.

    Arten: „gleiche_person“ (eine Person auf mehreren Stellen), „kostenstelle“ (Kostenstelle
    ohne passende Abteilung), „kontingente“ (Kontingente einer früheren Organisation an einer
    neu angelegten Abteilung), „verknuepfung“ (von Hand verknüpfte Stellen mit verschiedenen
    Personen). Gelöscht wird dabei nichts; die Entscheidung trifft ein Mensch.
    """

    __tablename__ = "inventory_position_reviews"

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(10), default="offen", server_default="offen")
    # Betroffene Stellen (IDs) und Abteilung
    position_ids: Mapped[list[int]] = mapped_column(
        JSONB, default=list, server_default=sql_text("'[]'::jsonb")
    )
    department_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="SET NULL"), index=True
    )
    # Angaben zum Zeitpunkt des Zusammenlegens, z. B. Kostenstelle, frühere Organisation, Person
    detail: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    resolution: Mapped[str] = mapped_column(String(300), default="", server_default="")


class InventoryKit(Base):
    """Vorlage für die Ausstattung eines Arbeitsplatzes (Stammdaten)."""

    __tablename__ = "inventory_kits"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)


class InventoryKitRow(Base):
    """Eine Zeile einer Vorlage: Bezeichnung, passende Arten und Anzahl."""

    __tablename__ = "inventory_kit_rows"

    id: Mapped[int] = mapped_column(primary_key=True)
    kit_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_kits.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    label: Mapped[str] = mapped_column(String(80))
    count: Mapped[int] = mapped_column(Integer, default=1, server_default="1")


class InventoryKitRowKind(Base):
    """Eine Hardware-Art, die zu einer Zeile der Vorlage passt."""

    __tablename__ = "inventory_kit_row_kinds"

    row_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_kit_rows.id", ondelete="CASCADE"), primary_key=True
    )
    kind_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_kinds.id", ondelete="RESTRICT"), primary_key=True, index=True
    )


class InventoryWorkplace(Base):
    """Ein Arbeitsplatz in einem Raum: einzeln (eine Stelle) oder geteilt (mehrere)."""

    __tablename__ = "inventory_workplaces"

    id: Mapped[int] = mapped_column(primary_key=True)
    number: Mapped[str] = mapped_column(String(20), unique=True)
    # Frühere Nummern nach neuem Präfix, mit Leerzeichen getrennt; nur für die Suche
    former_numbers: Mapped[str] = mapped_column(Text, default="", server_default="")
    # früher freiwillige Bezeichnung; wird nicht mehr gepflegt oder angezeigt
    name: Mapped[str] = mapped_column(String(80), default="", server_default="")
    room_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_rooms.id", ondelete="RESTRICT"), index=True
    )
    # Platz im Raum in Prozent der Raumbreite und -höhe (0 bis 100); leer = nicht gesetzt
    spot_x: Mapped[float | None] = mapped_column(Float)
    spot_y: Mapped[float | None] = mapped_column(Float)
    shared: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    # Pool-Arbeitsplatz: gehört absichtlich keiner Stelle; mit Zweck, Abteilung freiwillig
    pool: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    purpose_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_workplace_purposes.id", ondelete="RESTRICT"), index=True
    )
    department_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="RESTRICT"), index=True
    )
    kit_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_kits.id", ondelete="RESTRICT"), index=True
    )
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class InventoryWorkplacePosition(Base):
    """Welche Stellen einen Arbeitsplatz nutzen."""

    __tablename__ = "inventory_workplace_positions"

    workplace_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_workplaces.id", ondelete="CASCADE"), primary_key=True
    )
    position_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_positions.id", ondelete="CASCADE"), primary_key=True, index=True
    )


class InventoryCase(Base):
    """Ein Vorgang im Eingang des IT-Bestands, z. B. ein neues Gerät in NinjaOne.

    Status: neu, arbeit (in Bearbeitung) oder fertig. Die Kenndaten zum Zeitpunkt des Anlegens
    stehen in `facts`, damit der Vorgang auch später noch lesbar ist.
    """

    __tablename__ = "inventory_cases"

    id: Mapped[int] = mapped_column(primary_key=True)
    number: Mapped[str] = mapped_column(String(20), unique=True)
    # neu (neues Gerät in NinjaOne) oder weg (nicht mehr in NinjaOne)
    kind: Mapped[str] = mapped_column(String(16), index=True)
    status: Mapped[str] = mapped_column(String(16), default="neu", server_default="neu", index=True)
    title: Mapped[str] = mapped_column(String(200))
    ninja_id: Mapped[int | None] = mapped_column(Integer, index=True)
    hardware_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_hardware.id", ondelete="SET NULL"), index=True
    )
    # Hinweis „möglicherweise dasselbe Gerät“ (gleicher Hostname)
    hint_hardware_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_hardware.id", ondelete="SET NULL")
    )
    facts: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    assignee_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    decision: Mapped[str] = mapped_column(String(32), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class InventoryNinjaIgnore(Base):
    """Geräte aus NinjaOne, die nicht in den Bestand sollen (z. B. Testgeräte)."""

    __tablename__ = "inventory_ninja_ignored"

    ninja_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    hostname: Mapped[str] = mapped_column(String(80), default="", server_default="")
    serial: Mapped[str] = mapped_column(String(80), default="", server_default="")
    ignored_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    ignored_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class InventorySyncRun(Base):
    """Ein Lauf des Abgleichs mit NinjaOne mit seinen Zahlen."""

    __tablename__ = "inventory_sync_runs"

    id: Mapped[int] = mapped_column(primary_key=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # ok oder fehlgeschlagen
    status: Mapped[str] = mapped_column(String(16))
    devices: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    updated: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    new_cases: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    missing_cases: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    error: Mapped[str] = mapped_column(Text, default="", server_default="")


class InventoryMonitorIgnore(Base):
    """Monitore aus dem Custom Field, die nicht in den Bestand sollen (nach Seriennummer)."""

    __tablename__ = "inventory_monitor_ignored"

    # Seriennummer in Kleinbuchstaben
    serial: Mapped[str] = mapped_column(String(80), primary_key=True)
    model: Mapped[str] = mapped_column(String(120), default="", server_default="")
    ignored_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    ignored_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class InventoryLoan(Base):
    """Ein Verleih: ein oder mehrere Geräte an eine Person aus Entra, mit Rückgabedatum.

    Die Person bekommt Nachrichten nur mit Verleihnummer und Datum (Mail und Teams).
    """

    __tablename__ = "inventory_loans"

    id: Mapped[int] = mapped_column(primary_key=True)
    number: Mapped[str] = mapped_column(String(20), unique=True)
    person_oid: Mapped[str] = mapped_column(String(36), index=True)
    person_name: Mapped[str] = mapped_column(String(200))
    person_upn: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # Zieladresse für Mail und Teams, vom Server aus Entra gelesen
    person_mail: Mapped[str] = mapped_column(String(200), default="", server_default="")
    issued_on: Mapped[date] = mapped_column(Date)
    due_on: Mapped[date] = mapped_column(Date, index=True)
    # gesetzt, wenn alle Geräte zurück sind
    returned_on: Mapped[date | None] = mapped_column(Date, index=True)
    note: Mapped[str] = mapped_column(String(300), default="", server_default="")
    reminded_on: Mapped[date | None] = mapped_column(Date)
    overdue_notified_on: Mapped[date | None] = mapped_column(Date)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class InventoryLoanItem(Base):
    """Ein Gerät in einem Verleih; ``returned_on`` gesetzt heißt: zurück."""

    __tablename__ = "inventory_loan_items"
    __table_args__ = (
        UniqueConstraint("loan_id", "hardware_id", name="uq_inventory_loan_items_loan_hardware"),
        # Ein Gerät ist höchstens einmal gleichzeitig verliehen
        Index(
            "uq_inventory_loan_items_open",
            "hardware_id",
            unique=True,
            postgresql_where=sql_text("returned_on IS NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    loan_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_loans.id", ondelete="CASCADE"), index=True
    )
    hardware_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_hardware.id", ondelete="CASCADE"), index=True
    )
    returned_on: Mapped[date | None] = mapped_column(Date)
    returned_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class InventoryLoanMessage(Base):
    """Nachricht an die ausleihende Person (Ausgabe, Erinnerung, überfällig, Rückgabe).

    Der Auftrag ``bestand.verleih`` verschickt sie; der Text entsteht erst beim Versand und
    enthält nur Verleihnummer und Datum.
    """

    __tablename__ = "inventory_loan_messages"

    id: Mapped[int] = mapped_column(primary_key=True)
    loan_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_loans.id", ondelete="CASCADE"), index=True
    )
    # ausgabe, erinnerung, ueberfaellig, rueckgabe
    kind: Mapped[str] = mapped_column(String(16))
    # mail oder teams
    channel: Mapped[str] = mapped_column(String(8))
    # offen, gesendet, fehler (aufgegeben), aus (Kanal nicht eingerichtet)
    status: Mapped[str] = mapped_column(String(10), default="offen", server_default="offen")
    attempts: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    error: Mapped[str] = mapped_column(String(200), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class InventoryPersonState(Base):
    """Zuletzt gesehener Stand einer Person aus Entra (Abgleich jede Stunde).

    ``inactive_since`` ist gesetzt, solange das Konto deaktiviert oder gelöscht ist; Vorgänge
    „Person nicht mehr aktiv“ entstehen einmal je Zeitraum und Stelle bzw. Verleih.
    """

    __tablename__ = "inventory_person_states"

    oid: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    upn: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # aktiv, deaktiviert oder geloescht
    state: Mapped[str] = mapped_column(String(12), default="aktiv", server_default="aktiv")
    inactive_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class InventoryExit(Base):
    """Austritt: alles, was an einer Person mit inaktivem Konto hängt, in einem Vorgang.

    Je Person und Zeitraum der Inaktivität höchstens einer; ``over`` ist gesetzt, sobald das
    Konto wieder aktiv ist. Was noch offen ist, rechnet `exits.py` aus dem Bestand; die Teile
    halten fest, was es gab und wer es wann erledigt hat.
    """

    __tablename__ = "inventory_exits"
    __table_args__ = (
        Index(
            "uq_inventory_exits_running",
            "person_oid",
            unique=True,
            postgresql_where=sql_text("NOT over"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    person_oid: Mapped[str] = mapped_column(String(36), index=True)
    person_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    person_upn: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # deaktiviert oder geloescht
    reason: Mapped[str] = mapped_column(String(12))
    since: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # offen, abgeschlossen, kein_austritt oder wieder_aktiv
    state: Mapped[str] = mapped_column(
        String(16), default="offen", server_default="offen", index=True
    )
    over: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    # Grund bei „Kein Austritt“
    note: Mapped[str] = mapped_column(String(300), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    parts: Mapped[list[InventoryExitPart]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, lazy="selectin"
    )


class InventoryExitPart(Base):
    """Ein Teil des Austritts: stelle, geraete, lizenz, kontingent oder software."""

    __tablename__ = "inventory_exit_parts"

    exit_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_exits.id", ondelete="CASCADE"), primary_key=True
    )
    kind: Mapped[str] = mapped_column(String(12), primary_key=True)
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Leer: Die Werkbank hat es beim Abgleich erkannt
    done_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # Teil „stelle“: IDs der Stellen, die vorerst besetzt bleiben
    kept: Mapped[list[int]] = mapped_column(JSONB, default=list, server_default=sql_text("'[]'"))


class InventoryEntryTemplate(Base):
    """Vorlage für Eintritte: welche Aufgaben entstehen, wer sie erledigt und bis wann.

    ``steps``: Liste aus ``entries.TemplateStep`` in der gewünschten Reihenfolge. Ein Eintritt
    übernimmt sie beim Anlegen; spätere Änderungen gelten nur für neue.
    """

    __tablename__ = "inventory_entry_templates"
    __table_args__ = (
        Index("uq_inventory_entry_templates_name", sql_text("lower(name)"), unique=True),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    steps: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=sql_text("'[]'")
    )
    # Mail am ersten Tag (``entry_mails.MailPlan``); leer: keine
    mail: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=sql_text("'{}'")
    )


class InventoryMailPage(Base):
    """Seite der Dokumentation, die in Mails an neue Personen darf, in genau diesem Stand.

    ``version_id`` ist eine benannte Version: Sie bleibt immer, und mit ihr die Bilder darin.
    """

    __tablename__ = "inventory_mail_pages"

    page_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("doku_pages.id", ondelete="CASCADE"), primary_key=True
    )
    version_id: Mapped[int] = mapped_column(
        ForeignKey("doku_versions.id", ondelete="CASCADE"), index=True
    )
    approved_by_oid: Mapped[str] = mapped_column(String(64), default="", server_default="")
    approved_by_name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    approved_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class InventoryEntry(Base):
    """Eintritt: was die IT für eine neue Person zu erledigen hat, über alle Bereiche.

    Vorname und Nachname getrennt, weil sich ein ganzer Name nicht sicher teilen lässt.
    ``person_oid`` ist leer, bis jemand das Konto in Entra bestätigt hat; bis dahin steht an der
    Stelle nur der Name (``InventoryPosition.person_text``).
    """

    __tablename__ = "inventory_entries"

    id: Mapped[int] = mapped_column(primary_key=True)
    first_name: Mapped[str] = mapped_column(String(80))
    last_name: Mapped[str] = mapped_column(String(110))
    first_day: Mapped[date] = mapped_column(Date)
    # Nachfolge an einer besetzten Stelle (successions.py): wer dort beim Anlegen stand und der
    # letzte Tag dieser Person
    succession: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )
    replaces_oid: Mapped[str | None] = mapped_column(String(36))
    replaces_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    leave_on: Mapped[date | None] = mapped_column(Date)
    # Leer nur, wenn es die Stelle nicht mehr gibt (mit offenem Eintritt nicht löschbar)
    position_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_positions.id", ondelete="SET NULL"), index=True
    )
    # Führungskraft aus Entra, freiwillig
    lead_oid: Mapped[str | None] = mapped_column(String(36))
    lead_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    person_oid: Mapped[str | None] = mapped_column(String(36), index=True)
    person_upn: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # Name der Vorlage beim Anlegen
    template_name: Mapped[str] = mapped_column(String(80), default="", server_default="")
    # offen, abgeschlossen oder abgesagt
    state: Mapped[str] = mapped_column(
        String(16), default="offen", server_default="offen", index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Mail am ersten Tag, beim Anlegen aus der Vorlage übernommen; leer: keine
    mail: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=sql_text("'{}'")
    )
    # Leer (noch nicht), laeuft, gesendet oder fehler; ``mail_at``: Zeitpunkt dieses Stands
    mail_state: Mapped[str] = mapped_column(String(12), default="", server_default="")
    mail_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    mail_tries: Mapped[int] = mapped_column(Integer, default=0, server_default=sql_text("0"))
    mail_to: Mapped[str] = mapped_column(String(320), default="", server_default="")
    mail_error: Mapped[str] = mapped_column(String(300), default="", server_default="")
    # Verschickter Text zum Nachlesen
    mail_text: Mapped[str] = mapped_column(Text, default="", server_default="")
    # Damit eine Antwort im neuen Ticket den Bezug zum Eintritt bekommt
    mail_message_id: Mapped[str] = mapped_column(String(300), default="", server_default="")
    # Info an die Führungskraft, von Hand verschickt
    # Leer, laeuft, gesendet oder unklar; ``lead_mail_at``: Zeitpunkt dieses Stands
    lead_state: Mapped[str] = mapped_column(String(12), default="", server_default="")
    lead_mail_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    lead_message_id: Mapped[str] = mapped_column(String(300), default="", server_default="")

    @property
    def number(self) -> str:
        """Kennung ohne Namen, z. B. in Tickets."""
        return f"E-{self.id}"

    tasks: Mapped[list[InventoryEntryTask]] = relationship(
        cascade="all, delete-orphan",
        passive_deletes=True,
        lazy="selectin",
        order_by="InventoryEntryTask.sort, InventoryEntryTask.id",
    )


class InventoryEntryTask(Base):
    """Eine Aufgabe eines Eintritts. ``kind``: siehe ``entries.Kind``, dazu „wechsel“."""

    __tablename__ = "inventory_entry_tasks"

    id: Mapped[int] = mapped_column(primary_key=True)
    entry_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_entries.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(12))
    title: Mapped[str] = mapped_column(String(120))
    # Kennung der Aufgabe in der Vorlage, für Teile der Mail, die an ihr hängen
    step: Mapped[str] = mapped_column(String(40), default="", server_default="")
    # bestand, lizenz oder software
    area: Mapped[str] = mapped_column(String(12))
    # Fällig so viele Arbeitstage vor dem ersten Tag; bei ergänzten Aufgaben gilt due_on
    days: Mapped[int] = mapped_column(Integer, default=0, server_default=sql_text("0"))
    due_on: Mapped[date | None] = mapped_column(Date)
    needs_account: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )
    sort: Mapped[int] = mapped_column(Integer, default=0, server_default=sql_text("0"))
    # Nur bei „software“: Kontingent, auf dessen Nutzerliste die Person soll
    quota_id: Mapped[int | None] = mapped_column(
        ForeignKey("software_quotas.id", ondelete="SET NULL"), index=True
    )
    # Von Hand wieder geöffnet: Die Werkbank hakt sie nicht mehr selbst ab
    reopened: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Leer: von der Werkbank selbst erledigt
    done_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    done_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class InventoryEntryEvent(Base):
    """Verlauf eines Eintritts. ``area`` ist gesetzt, wenn ihn nur dieser Bereich lesen darf."""

    __tablename__ = "inventory_entry_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    entry_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_entries.id", ondelete="CASCADE"), index=True
    )
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    user_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    area: Mapped[str] = mapped_column(String(12), default="", server_default="")
    text: Mapped[str] = mapped_column(String(400))


class InventoryAccessory(Base):
    """Zubehör, das bei einer Ausgabe zu einer Geräteart vorgeschlagen wird (Stammdaten)."""

    __tablename__ = "inventory_accessories"
    __table_args__ = (
        UniqueConstraint("kind_id", "name", name="uq_inventory_accessories_kind_name"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    kind_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_kinds.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(80))


class InventoryChecklistTemplate(Base):
    """Punkt einer Checkliste für die Vorbereitung einer Ausgabe (Stammdaten).

    Gilt entweder für einen Anlass (``reason``: neu, ersatz, zusatz) oder für eine Geräteart.
    """

    __tablename__ = "inventory_checklist_templates"
    __table_args__ = (
        CheckConstraint("(reason IS NULL) <> (kind_id IS NULL)", name="reason_or_kind"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    reason: Mapped[str | None] = mapped_column(String(16))
    kind_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_kinds.id", ondelete="CASCADE"), index=True
    )
    label: Mapped[str] = mapped_column(String(160))
    sort: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class InventoryIssue(Base):
    """Eine Ausgabe: Geräte dauerhaft an eine Person an ihrer Stelle, mit Übergabeprotokoll.

    Ablauf: vorbereitung → bereit (Nachricht an die Person) → uebergeben; oder abgebrochen.
    Bestätigt wird mit Unterschrift (bzw. getipptem Namen) bei der IT oder über einen
    Einmal-Link ohne Anmeldung; vom Link speichert die Werkbank nur den Hash.
    """

    __tablename__ = "inventory_issues"

    id: Mapped[int] = mapped_column(primary_key=True)
    number: Mapped[str] = mapped_column(String(20), unique=True)
    person_oid: Mapped[str] = mapped_column(String(36), index=True)
    person_name: Mapped[str] = mapped_column(String(200))
    person_upn: Mapped[str] = mapped_column(String(200), default="", server_default="")
    person_mail: Mapped[str] = mapped_column(String(200), default="", server_default="")
    position_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_positions.id", ondelete="RESTRICT"), index=True
    )
    # neu, ersatz, zusatz
    reason: Mapped[str] = mapped_column(String(16))
    # vorbereitung, bereit, uebergeben, abgebrochen
    state: Mapped[str] = mapped_column(
        String(16), default="vorbereitung", server_default="vorbereitung", index=True
    )
    # neuwertig, gebraucht, maengel
    condition: Mapped[str] = mapped_column(
        String(16), default="neuwertig", server_default="neuwertig"
    )
    condition_note: Mapped[str] = mapped_column(String(300), default="", server_default="")
    attach_rules: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    notify_teams: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    # unterschrift oder link
    confirm_method: Mapped[str] = mapped_column(String(16))
    pickup_place: Mapped[str] = mapped_column(String(120), default="", server_default="")
    pickup_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    token_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    token_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Bestätigung: Unterschrift als PNG oder getippter Name, Regeln wie bestätigt
    signature_png: Mapped[bytes | None] = mapped_column(LargeBinary)
    signed_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    rules_text: Mapped[str] = mapped_column(Text, default="", server_default="")
    confirmed_via: Mapped[str] = mapped_column(String(16), default="", server_default="")
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    handed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    ready_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    handed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class InventoryIssueItem(Base):
    """Ein Gerät einer Ausgabe mit dem gewählten Zubehör (Namen zum Zeitpunkt der Ausgabe)."""

    __tablename__ = "inventory_issue_items"
    __table_args__ = (
        UniqueConstraint("issue_id", "hardware_id", name="uq_inventory_issue_items_issue_hardware"),
        # Ein Gerät steckt höchstens in einer laufenden Ausgabe
        Index(
            "uq_inventory_issue_items_active",
            "hardware_id",
            unique=True,
            postgresql_where=sql_text("active"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    issue_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_issues.id", ondelete="CASCADE"), index=True
    )
    hardware_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_hardware.id", ondelete="CASCADE"), index=True
    )
    accessories: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default="[]")
    # solange die Ausgabe läuft (vorbereitung oder bereit)
    active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")


class InventoryIssueTask(Base):
    """Punkt der Checkliste einer Ausgabe; ``done_at`` gesetzt heißt: erledigt."""

    __tablename__ = "inventory_issue_tasks"

    id: Mapped[int] = mapped_column(primary_key=True)
    issue_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_issues.id", ondelete="CASCADE"), index=True
    )
    hardware_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_hardware.id", ondelete="SET NULL")
    )
    label: Mapped[str] = mapped_column(String(160))
    sort: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    done_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class InventoryIssueMessage(Base):
    """Nachricht an die Person einer Ausgabe (bereit zur Abholung), per Mail oder Teams."""

    __tablename__ = "inventory_issue_messages"

    id: Mapped[int] = mapped_column(primary_key=True)
    issue_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_issues.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(16))
    channel: Mapped[str] = mapped_column(String(8))
    status: Mapped[str] = mapped_column(String(10), default="offen", server_default="offen")
    attempts: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    error: Mapped[str] = mapped_column(String(200), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class InventoryReturn(Base):
    """Eine Rückgabe aller Geräte einer Person (Stellen und offene Verleihe).

    Entsteht von Hand oder automatisch, wenn Entra das Konto deaktiviert (``reason``
    austritt oder manuell). offen → abgeschlossen.
    """

    __tablename__ = "inventory_returns"

    id: Mapped[int] = mapped_column(primary_key=True)
    number: Mapped[str] = mapped_column(String(20), unique=True)
    person_oid: Mapped[str] = mapped_column(String(36), index=True)
    person_name: Mapped[str] = mapped_column(String(200))
    reason: Mapped[str] = mapped_column(String(16))
    state: Mapped[str] = mapped_column(
        String(16), default="offen", server_default="offen", index=True
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    closed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class InventoryReturnItem(Base):
    """Ein Gerät einer Rückgabe und was damit passiert."""

    __tablename__ = "inventory_return_items"
    __table_args__ = (
        UniqueConstraint(
            "return_id", "hardware_id", name="uq_inventory_return_items_return_hardware"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    return_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_returns.id", ondelete="CASCADE"), index=True
    )
    hardware_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_hardware.id", ondelete="CASCADE"), index=True
    )
    # Herkunft: Stelle oder Verleih
    position_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_positions.id", ondelete="SET NULL")
    )
    loan_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_loans.id", ondelete="SET NULL")
    )
    # offen, zurueck, fehlt
    state: Mapped[str] = mapped_column(String(10), default="offen", server_default="offen")
    # in_ordnung, maengel, defekt
    condition: Mapped[str] = mapped_column(
        String(16), default="in_ordnung", server_default="in_ordnung"
    )
    room_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_rooms.id", ondelete="SET NULL")
    )
    accessories_ok: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    wiped: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class InventoryTicketLink(Base):
    """Ein Ticket an Verleih, Ausgabe, Rückgabe oder Eintritt (spec.md, IT-Bestand).

    ``kind`` verleih, ausgabe, rueckgabe oder eintritt; ``object_id`` die ID des
    Vorgangs. Wird das Ticket gelöscht (Aufbewahrung), fällt die Verknüpfung mit weg.
    """

    __tablename__ = "inventory_ticket_links"
    __table_args__ = (
        UniqueConstraint("kind", "object_id", "ticket_id", name="uq_inventory_ticket_links"),
        Index("ix_inventory_ticket_links_object", "kind", "object_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(16))
    object_id: Mapped[int] = mapped_column(Integer)
    ticket_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tickets.id", ondelete="CASCADE"), index=True
    )
    created_by_name: Mapped[str] = mapped_column(String(256), default="", server_default="")
    # Objekt-ID aus Entra (Avatar und Profil)
    created_by_oid: Mapped[str] = mapped_column(String(64), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class InventoryWarranty(Base):
    """Garantie eines Geräts laut Lenovo Support-API (ein Eintrag je Gerät, letzter Abruf)."""

    __tablename__ = "inventory_warranties"

    hardware_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_hardware.id", ondelete="CASCADE"), primary_key=True
    )
    # ok, nicht_gefunden, mehrdeutig oder fehler
    status: Mapped[str] = mapped_column(String(16))
    in_warranty: Mapped[bool | None] = mapped_column(Boolean)
    # Spätestes Ende aller Garantien (für Liste, Filter und Sortierung)
    ends_on: Mapped[date | None] = mapped_column(Date, index=True)
    shipped_on: Mapped[date | None] = mapped_column(Date)
    purchased_on: Mapped[date | None] = mapped_column(Date)
    country: Mapped[str] = mapped_column(String(80), default="", server_default="")
    # Maschinentyp-Modell aus der Produkt-ID, leer wenn keins erkennbar
    mtm: Mapped[str] = mapped_column(String(16), default="", server_default="")
    # Produkt laut Lenovo, wie geliefert (Garantie- oder Produktabfrage), zur Kontrolle
    product: Mapped[str] = mapped_column(String(200), default="", server_default="")
    # Warum kein Maschinentyp-Modell ermittelt werden konnte; leer, wenn es klappte
    mtm_error: Mapped[str] = mapped_column(String(300), default="", server_default="")
    # Liste aus {"name", "type", "start", "end"}
    entries: Mapped[list[dict[str, str]] | None] = mapped_column(JSONB)
    error: Mapped[str] = mapped_column(String(300), default="", server_default="")
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
