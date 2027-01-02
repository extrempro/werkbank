"""Tabellen des Bereichs „Racks & Kabel“: Racks, Geräte darin, ihre Anschlüsse und Modelle.

Ein Gerät im Rack ist ein eigener Eintrag. Es kann mit einem Gerät aus dem IT-Bestand verknüpft
sein (Server, Switch); Patchfelder und Steckdosenleisten brauchen dort keinen.
"""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    ARRAY,
    Boolean,
    CheckConstraint,
    ColumnElement,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, validates

from werkbank.core.floor_points import forget_point
from werkbank.db import Base

# Art eines Geräts: Schlüssel → Bezeichnung
KINDS: dict[str, str] = {
    "server": "Server",
    "switch": "Switch",
    "router": "Router",
    "firewall": "Firewall",
    "speicher": "NAS oder Speicher",
    "usv": "USV",
    "leiste": "Steckdosenleiste",
    "patchfeld": "Patchfeld",
    "kassettenrahmen": "Kassettenrahmen",
    "kabelfuehrung": "Kabelführung",
    "fachboden": "Fachboden",
    "blende": "Blende",
    "sonstiges": "Sonstiges",
}
# Art eines Anschlusses; jede andere Bezeichnung ist eine eigene Art
PORT_KINDS: dict[str, str] = {
    "kupfer": "Kupfer (RJ45)",
    "lwl": "LWL",
    "stacking": "Stacking",
    "strom": "Strom",
}
# Ergeben nur in einem Rack Sinn; alles andere kann auch ohne Rack in einem Raum stehen
RACK_ONLY = ("blende", "kabelfuehrung", "fachboden", "kassettenrahmen")
SIDES: dict[str, str] = {"vorn": "vorn", "hinten": "hinten"}
# Seitlich neben den Höheneinheiten; so gemeint, wie man es sieht, wenn man vor der Seite des Racks
# steht, an der die Leiste hängt. Leer: Das Gerät sitzt in Höheneinheiten
EDGES: dict[str, str] = {"links": "links", "rechts": "rechts"}
# Was sich seitlich einbauen lässt, und wie viele davon nebeneinander passen
UPRIGHT = "leiste"
UPRIGHT_MAX = 4
UNITS_MAX = 60
# Höheneinheiten in halben Schritten
Half = Numeric(3, 1, asdecimal=False)
PORTS_MAX = 96
# Größte Nummer eines Mitglieds im Stack; manche Hersteller zählen ab 0
STACK_NO_MAX = 255
FIELD_TYPES: tuple[str, ...] = ("text", "datum")
# Rahmen für Kassetten mit ausziehbarem Patchkabel und seine Plätze
FRAME = "kassettenrahmen"
SLOTS = 24
# Kabel einer Kassette: Schlüssel → Art der Anschlüsse und Bezeichnung
CASSETTE_CABLES: dict[str, tuple[str, str]] = {
    "cat6a-utp": ("kupfer", "Cat.6a UTP"),
    "cat6a-stp": ("kupfer", "Cat.6a STP"),
    "om4-lc-lc": ("lwl", "OM4, LC auf LC"),
    "om4-lc-sc": ("lwl", "OM4, LC auf SC"),
    "os2-lc-lc": ("lwl", "OS2, LC auf LC"),
    "os2-lc-sc": ("lwl", "OS2, LC auf SC"),
}
# Länge in Zentimetern → so viele Höheneinheiten weit reicht sie laut Hersteller
CASSETTE_REACH: dict[int, int] = {80: 8, 180: 30, 250: 46}
CABLE_COLORS: dict[str, str] = {
    "blau": "Blau",
    "gelb": "Gelb",
    "gruen": "Grün",
    "rot": "Rot",
    "weiss": "Weiß",
    "schwarz": "Schwarz",
    "violett": "Violett",
    "grau": "Grau",
}


class RackModel(Base):
    """Vorlage je Modell: Höhe, Tiefe und Anschlüsse. Neue Geräte bekommen sie als Kopie; wer
    das Modell später ändert, ändert vorhandene Geräte nicht."""

    __tablename__ = "rack_models"
    __table_args__ = (
        CheckConstraint(f"units BETWEEN 0.5 AND {UNITS_MAX}", name="units_range"),
        CheckConstraint("units * 2 = trunc(units * 2)", name="units_half"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    kind: Mapped[str] = mapped_column(String(20))
    # Nur bei „Sonstiges“ von Bedeutung: ohne eigene Technik (activity.py)
    passive: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    # In halben Höheneinheiten, z. B. 1,5
    units: Mapped[float] = mapped_column(Half, default=1, server_default="1")
    # Halbe Tiefe: die andere Seite des Racks bleibt frei
    half_depth: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )
    # [{"kind", "prefix", "count", "side", "rows", "poe", "flow", "plug"}]
    ports: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=sql_text("'[]'::jsonb")
    )
    # Passendes Modell aus dem IT-Bestand; Geräte von dort bekommen diese Vorlage vorgeschlagen
    inventory_model_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_models.id", ondelete="SET NULL"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class RackModelPhoto(Base):
    """Freiwilliges Foto eines Modells von vorn oder hinten (PNG, JPEG oder WebP; nie SVG)."""

    __tablename__ = "rack_model_photos"
    __table_args__ = (CheckConstraint("side IN ('vorn', 'hinten')", name="side_known"),)

    model_id: Mapped[int] = mapped_column(
        ForeignKey("rack_models.id", ondelete="CASCADE"), primary_key=True
    )
    side: Mapped[str] = mapped_column(String(6), primary_key=True)
    content_type: Mapped[str] = mapped_column(String(32))
    data: Mapped[bytes] = mapped_column(LargeBinary)
    etag: Mapped[str] = mapped_column(String(32))
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    # Wo auf dem Foto welcher Anschluss sitzt (photo_layout.py):
    # [{"prefix", "holes": [[x, y, Breite, Höhe] je Nummer, als Anteil des Bildes]}]
    layout: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=sql_text("'[]'::jsonb")
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class RackModelName(Base):
    """Früherer Name eines Modells. Mit `kind` ein ganzes Modell, das beim Zusammenlegen darin
    aufgegangen ist und sich wieder trennen lässt; ohne nur der Name, den es vorher hatte."""

    __tablename__ = "rack_model_names"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    model_id: Mapped[int] = mapped_column(
        ForeignKey("rack_models.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(80))
    # So hieß das bleibende Modell danach; diesen Namen tragen die Geräte seitdem
    merged_as: Mapped[str] = mapped_column(String(80))
    # Kam mit diesem Modell dazu und geht beim Trennen wieder mit
    part_of_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_model_names.id", ondelete="SET NULL"), index=True
    )
    kind: Mapped[str | None] = mapped_column(String(20))
    passive: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    units: Mapped[float] = mapped_column(Half, default=1, server_default="1")
    half_depth: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )
    ports: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=sql_text("'[]'::jsonb")
    )
    inventory_model_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_models.id", ondelete="SET NULL"), index=True
    )
    # Kennungen der Geräte, die dieses Modell hatten
    devices: Mapped[list[int]] = mapped_column(
        JSONB, default=list, server_default=sql_text("'[]'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class RackModelNamePhoto(Base):
    """Fotos eines aufgegangenen Modells, bis es wieder getrennt wird"""

    __tablename__ = "rack_model_name_photos"
    __table_args__ = (CheckConstraint("side IN ('vorn', 'hinten')", name="side_known"),)

    name_id: Mapped[int] = mapped_column(
        ForeignKey("rack_model_names.id", ondelete="CASCADE"), primary_key=True
    )
    side: Mapped[str] = mapped_column(String(6), primary_key=True)
    content_type: Mapped[str] = mapped_column(String(32))
    data: Mapped[bytes] = mapped_column(LargeBinary)
    etag: Mapped[str] = mapped_column(String(32))
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    layout: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=sql_text("'[]'::jsonb")
    )


class Rack(Base):
    """Ein Rack in einem Raum der Standorte. Höheneinheiten zählen von unten."""

    __tablename__ = "racks"
    __table_args__ = (
        CheckConstraint(f"units BETWEEN 1 AND {UNITS_MAX}", name="units_range"),
        Index("uq_racks_room_name", "room_id", sql_text("lower(name)"), unique=True),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    room_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_rooms.id", ondelete="RESTRICT"), index=True
    )
    name: Mapped[str] = mapped_column(String(40))
    units: Mapped[int] = mapped_column(Integer)
    # Platz im Raum von links; None: noch nicht geordnet, steht dann nach Namen am Ende
    position: Mapped[int | None] = mapped_column(Integer)
    note: Mapped[str] = mapped_column(String(1000), default="", server_default="")
    area_id: Mapped[int | None] = mapped_column(
        ForeignKey("net_areas.id", ondelete="RESTRICT"), index=True
    )
    # Zuständige Abteilung: reine Angabe, Rechte gibt nur der Bereich
    department_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="RESTRICT"), index=True
    )
    # Frühere zuständige Stelle (bis 0.336); zählt nur, solange keine Abteilung gewählt ist
    position_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_positions.id", ondelete="SET NULL"), index=True
    )
    # Nummer aus NetBox, falls von dort geholt (exchange/numbers.py)
    netbox_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class RackDevice(Base):
    """Ein Gerät: eingebaut in einem Rack, ohne Rack in einem Raum oder (noch) ohne Platz."""

    __tablename__ = "rack_devices"
    __table_args__ = (
        # Im Rack sitzt ein Gerät entweder in Höheneinheiten oder seitlich
        CheckConstraint(
            "CASE WHEN rack_id IS NULL THEN unit IS NULL AND edge = ''"
            " ELSE (unit IS NULL) = (edge <> '') END",
            name="place_complete",
        ),
        CheckConstraint(
            "CASE WHEN room_id IS NULL THEN spot = '' ELSE rack_id IS NULL END",
            name="room_alone",
        ),
        CheckConstraint(
            "(point_x IS NULL) = (point_y IS NULL) AND (point_x IS NULL OR room_id IS NOT NULL)",
            name="point_in_room",
        ),
        CheckConstraint(
            "NOT shared OR (area_id IS NULL AND department_id IS NULL AND position_id IS NULL)",
            name="shared_unowned",
        ),
        CheckConstraint("edge IN ('', 'links', 'rechts')", name="edge_known"),
        CheckConstraint(f"units BETWEEN 0.5 AND {UNITS_MAX}", name="units_range"),
        CheckConstraint("units * 2 = trunc(units * 2)", name="units_half"),
        CheckConstraint("unit * 2 = trunc(unit * 2)", name="unit_half"),
        CheckConstraint("side IN ('vorn', 'hinten')", name="side_known"),
        Index("uq_rack_devices_name", sql_text("lower(name)"), unique=True),
        UniqueConstraint("stack_id", "stack_no", name="uq_rack_devices_stack_no"),
        Index(
            "uq_rack_devices_stack_master",
            "stack_id",
            unique=True,
            postgresql_where=sql_text("stack_master"),
        ),
        CheckConstraint(
            "(stack_id IS NULL) = (stack_no IS NULL)"
            " AND (stack_id IS NOT NULL OR NOT stack_master)",
            name="stack_complete",
        ),
        CheckConstraint(f"stack_no BETWEEN 0 AND {STACK_NO_MAX}", name="stack_no_range"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    kind: Mapped[str] = mapped_column(String(20), index=True)
    # Nur bei „Sonstiges“ von Bedeutung: ohne eigene Technik (activity.py)
    passive: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    # Gemeinsam genutzt: niemand ist zuständig, pflegen darf es jeder mit einem Bereich (shared.py)
    shared: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    # Bezeichnung des Modells; bei verknüpften Geräten steht zusätzlich das aus dem Bestand
    model: Mapped[str] = mapped_column(String(120), default="", server_default="")
    # Das Modell hat seither andere Anschlüsse bekommen, das Gerät noch nicht (model_devices.py)
    ports_outdated: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )
    # Aufgabe des Geräts aus den Stammdaten des IT-Bestands (roles.py)
    role_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_rack_roles.id", ondelete="RESTRICT"), index=True
    )
    # In halben Höheneinheiten, z. B. 1,5
    units: Mapped[float] = mapped_column(Half, default=1, server_default="1")
    half_depth: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )
    rack_id: Mapped[int | None] = mapped_column(
        ForeignKey("racks.id", ondelete="RESTRICT"), index=True
    )
    # Raum, in dem es ohne Rack steht; im Rack gilt dessen Raum (device_room)
    room_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_rooms.id", ondelete="RESTRICT"), index=True
    )
    # Wo im Raum, z. B. „Regal links“; nur mit `room_id`
    spot: Mapped[str] = mapped_column(String(80), default="", server_default="")
    # Punkt auf dem Grundriss in Prozent des Raums, wie bei den Arbeitsplätzen; nur mit Raum
    point_x: Mapped[float | None] = mapped_column(Float)
    point_y: Mapped[float | None] = mapped_column(Float)
    # Unterste Höheneinheit; 12,5 heißt: ab der oberen Hälfte von HE 12
    unit: Mapped[float | None] = mapped_column(Half)
    # Seite des Racks, an der das Gerät sitzt
    side: Mapped[str] = mapped_column(String(6), default="vorn", server_default="vorn")
    # „links“ oder „rechts“: senkrecht neben den Höheneinheiten (EDGES), dann ohne `unit`
    edge: Mapped[str] = mapped_column(String(6), default="", server_default="")
    area_id: Mapped[int | None] = mapped_column(
        ForeignKey("net_areas.id", ondelete="RESTRICT"), index=True
    )
    # Zuständige Abteilung: reine Angabe, Rechte gibt nur der Bereich
    department_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_departments.id", ondelete="RESTRICT"), index=True
    )
    # Frühere zuständige Stelle (bis 0.336); zählt nur, solange keine Abteilung gewählt ist
    position_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_positions.id", ondelete="SET NULL"), index=True
    )
    # Dasselbe Gerät im IT-Bestand (höchstens ein Eintrag hier je Gerät dort)
    hardware_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_hardware.id", ondelete="SET NULL"), unique=True
    )
    # Nummer aus NetBox, falls von dort geholt (exchange/numbers.py)
    netbox_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    # Switch-Stack (stacks.py): Nummer des Mitglieds, höchstens ein Master je Stack
    stack_id: Mapped[int | None] = mapped_column(ForeignKey("rack_stacks.id", ondelete="RESTRICT"))
    stack_no: Mapped[int | None] = mapped_column(Integer)
    stack_master: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )
    # Nur ohne Verknüpfung; sonst gilt die Seriennummer aus dem IT-Bestand
    serial: Mapped[str] = mapped_column(String(80), default="", server_default="")
    # Verwaltungsadresse; die übrigen Adressen verweisen auf das Gerät (network/device_links.py)
    host_id: Mapped[int | None] = mapped_column(
        ForeignKey("net_hosts.id", ondelete="SET NULL"), index=True
    )
    firmware: Mapped[str] = mapped_column(String(80), default="", server_default="")
    # Tag, an dem die Firmware zuletzt eingetragen wurde
    firmware_on: Mapped[date | None] = mapped_column(Date)
    maintenance_until: Mapped[date | None] = mapped_column(Date)
    # Nur Switches: Gelesene VLANs kommen von selbst an die Anschlüsse (vlan_auto.py), und bis zu
    # welchem gelesenen Stand das geschehen ist
    vlans_auto: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )
    # Für welche Quelle das gilt (vlan_compare.py, `source_key`): Eine andere hat niemand geprüft
    vlans_source: Mapped[str] = mapped_column(String(100), default="", server_default="")
    vlans_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    note: Mapped[str] = mapped_column(Text, default="", server_default="")
    # Eigene Felder: Kennung des Felds (als Text) → Wert
    fields: Mapped[dict[str, str]] = mapped_column(
        JSONB, default=dict, server_default=sql_text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )

    @validates("room_id")
    def _forget_point(self, _key: str, value: int | None) -> int | None:
        """In einem anderen Raum oder im Rack passt der Punkt nicht mehr."""
        if value != self.room_id:
            forget_point(self)
        return value


# Raum eines Geräts, für Abfragen mit `outerjoin` auf sein Rack
device_room: ColumnElement[Any] = func.coalesce(Rack.room_id, RackDevice.room_id)


class RackStack(Base):
    """Switches, die zusammen wie einer arbeiten. Jeder bleibt ein eigenes Gerät mit eigenem Platz;
    ein Stack ohne Mitglieder verschwindet."""

    __tablename__ = "rack_stacks"
    __table_args__ = (Index("uq_rack_stacks_name", sql_text("lower(name)"), unique=True),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class RackPortGroup(Base):
    """Gleichartige Anschlüsse eines Geräts, z. B. 48 Kupferports vorn in zwei Reihen."""

    __tablename__ = "rack_port_groups"
    __table_args__ = (
        CheckConstraint(
            "flow = '' OR (flow IN ('eingang', 'ausgang') AND kind = 'strom')", name="flow_known"
        ),
        # Bei Strom steht mit der Steckerform die Richtung fest (supply.py)
        CheckConstraint(
            "plug = '' OR (kind = 'strom' AND ("
            "(plug IN ('C13', 'C19', 'Schuko') AND flow = 'ausgang')"
            " OR (plug IN ('C14', 'C20') AND flow = 'eingang')))"
            " OR (kind = 'lwl' AND flow = ''"
            " AND plug IN ('SFP', 'QSFP', 'LC', 'SC', 'ST', 'E2000', 'MPO'))",
            name="plug_known",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    device_id: Mapped[int] = mapped_column(
        ForeignKey("rack_devices.id", ondelete="CASCADE"), index=True
    )
    sort: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # kupfer, lwl, strom oder eine eigene Art als Text
    kind: Mapped[str] = mapped_column(String(30))
    # Vor der Nummer, z. B. „SFP“; leer: nur die Nummer. Je Gerät eindeutig (devices.py)
    prefix: Mapped[str] = mapped_column(String(20), default="", server_default="")
    side: Mapped[str] = mapped_column(String(6), default="vorn", server_default="vorn")
    rows: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    # Nur bei Strom: „eingang“, „ausgang“ oder leer, nicht angegeben (supply.py)
    flow: Mapped[str] = mapped_column(String(8), default="", server_default="")
    # Nur bei Strom und LWL: Steckerform, z. B. „C19“ oder „LC“; leer: nicht angegeben
    plug: Mapped[str] = mapped_column(String(10), default="", server_default="")


FIBER_KNOWN = "fiber IN ('', 'os2', 'os1', 'om5', 'om4', 'om3', 'om2', 'om1')"


class RackCable(Base):
    """Ein gestecktes Kabel. Seine beiden Enden sind die Anschlüsse mit dieser `cable_id`."""

    __tablename__ = "rack_cables"
    __table_args__ = (CheckConstraint(FIBER_KNOWN, name="fiber_known"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # Was auf dem Kabel steht, z. B. „L-001“
    label: Mapped[str] = mapped_column(String(40), default="", server_default="")
    # Fasertyp bei LWL (fiber.py); leer: nicht angegeben oder aus einer Kassette
    fiber: Mapped[str] = mapped_column(String(4), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    created_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class RackCassette(Base):
    """Kassette in einem Rahmen: ein Patchkabel, das zwischen zwei Anschlüssen steckt oder
    eingezogen ist. Einen eigenen Anschluss hat sie nicht; im Weg ist sie das Kabel selbst."""

    __tablename__ = "rack_cassettes"
    __table_args__ = (
        UniqueConstraint("device_id", "slot", name="uq_rack_cassettes_slot"),
        CheckConstraint(f"slot BETWEEN 1 AND {SLOTS}", name="slot_range"),
        CheckConstraint("NOT defect OR cable_id IS NULL", name="defect_free"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("rack_devices.id", ondelete="CASCADE"))
    # Platz im Rahmen, von links ab 1
    slot: Mapped[int] = mapped_column(Integer)
    # Schlüssel aus CASSETTE_CABLES; daraus ergibt sich die Art der Anschlüsse
    cable: Mapped[str] = mapped_column(String(12))
    # In Zentimetern (CASSETTE_REACH)
    length: Mapped[int] = mapped_column(Integer)
    color: Mapped[str] = mapped_column(String(10))
    # Nummer auf dem Etikett; sie bleibt beim Trennen. Solange die Kassette steckt, heißt ihr
    # Kabel genauso (cassette_link.py)
    label: Mapped[str] = mapped_column(String(40), default="", server_default="")
    # Wird beim Verbinden nicht angeboten
    defect: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    # Leer: eingezogen
    cable_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_cables.id", ondelete="SET NULL"), unique=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    @property
    def kind(self) -> str:
        """kupfer oder lwl"""
        return CASSETTE_CABLES[self.cable][0]


class RackRun(Base):
    """Eine feste Leitung: verlegt zwischen zwei Patchfeldern, meist in verschiedenen Räumen.
    Welche Anschlüsse zusammengehören, sagen `run_id` und `run_no` an den Anschlüssen."""

    __tablename__ = "rack_runs"
    __table_args__ = (
        CheckConstraint("a_device_id <> b_device_id", name="two_devices"),
        CheckConstraint(FIBER_KNOWN, name="fiber_known"),
        Index("uq_rack_runs_name", sql_text("lower(name)"), unique=True),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(40))
    # Art der Anschlüsse an beiden Enden
    kind: Mapped[str] = mapped_column(String(30))
    # Fasertyp bei LWL (fiber.py); leer: nicht angegeben
    fiber: Mapped[str] = mapped_column(String(4), default="", server_default="")
    # Anzahl der Faserpaare oder Verlegekabel
    count: Mapped[int] = mapped_column(Integer)
    a_device_id: Mapped[int] = mapped_column(
        ForeignKey("rack_devices.id", ondelete="RESTRICT"), index=True
    )
    b_device_id: Mapped[int] = mapped_column(
        ForeignKey("rack_devices.id", ondelete="RESTRICT"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class RackRunTest(Base):
    """Prüfprotokoll einer festen Leitung: eine Messung mit ihrem Bericht als Datei"""

    __tablename__ = "rack_run_tests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("rack_runs.id", ondelete="CASCADE"), index=True)
    measured_on: Mapped[date] = mapped_column(Date)
    # Firma oder Person, freier Text
    measured_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    passed: Mapped[bool] = mapped_column(Boolean)
    # Leer: gilt für die ganze Leitung
    numbers: Mapped[list[int]] = mapped_column(ARRAY(Integer), default=list, server_default="{}")
    # Nicht bestanden und hier Nummern: nur diese haben Mängel. Leer: alle, für die es gilt
    faults: Mapped[list[int]] = mapped_column(ARRAY(Integer), default=list, server_default="{}")
    # Aus dem PDF gelesene Messwerte je Faser (run_tests.Readings); leer: von Hand eingetragen
    readings: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    filename: Mapped[str] = mapped_column(String(200))
    key: Mapped[str] = mapped_column(String(32))
    size: Mapped[int] = mapped_column(Integer)
    content_type: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    created_by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class RackPort(Base):
    """Ein Anschluss. Der Name ergibt sich aus der Gruppe und der Nummer („SFP 1“)."""

    __tablename__ = "rack_ports"
    __table_args__ = (
        UniqueConstraint("group_id", "number", name="uq_rack_ports_group_number"),
        CheckConstraint("(run_id IS NULL) = (run_no IS NULL)", name="run_complete"),
        CheckConstraint(
            "panel_port_id IS NULL OR (cable_id IS NULL AND run_id IS NULL)", name="panel_alone"
        ),
        CheckConstraint("poe IN ('', 'liefert', 'braucht')", name="poe_role"),
        CheckConstraint(
            "poe_standard IN ('', 'af', 'at', 'bt') AND (poe <> '' OR poe_standard = '')",
            name="poe_standard",
        ),
        Index("ix_rack_ports_run", "run_id", "run_no"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    group_id: Mapped[int] = mapped_column(
        ForeignKey("rack_port_groups.id", ondelete="CASCADE"), index=True
    )
    number: Mapped[int] = mapped_column(Integer)
    # Beschriftung, z. B. „Uplink“
    label: Mapped[str] = mapped_column(String(80), default="", server_default="")
    # Strom über das Kabel: „liefert“, „braucht“ oder leer; Standard freiwillig (poe.py)
    poe: Mapped[str] = mapped_column(String(10), default="", server_default="")
    poe_standard: Mapped[str] = mapped_column(String(4), default="", server_default="")
    # Vorn gestecktes Kabel; höchstens eins je Anschluss
    cable_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_cables.id", ondelete="SET NULL"), index=True
    )
    # Hinten fest aufgelegt (nur Patchfelder): feste Leitung und Nummer darin, ab 1
    run_id: Mapped[int | None] = mapped_column(ForeignKey("rack_runs.id", ondelete="RESTRICT"))
    run_no: Mapped[int | None] = mapped_column(Integer)
    # Nur an Geräten ohne Rack: Anschluss am Patchfeld, an dem die Leitung aus dem Raum hinten
    # aufgelegt ist (room_lines.py); je Anschluss dort höchstens eine
    panel_port_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_ports.id", ondelete="SET NULL"), unique=True
    )
    # VLANs, nur an Switches (port_vlans.py): das eine ohne Kennzeichnung (untagged) und ob der
    # Anschluss alle weitergibt; einzelne tagged stehen in `rack_port_vlans`
    vlan_id: Mapped[int | None] = mapped_column(
        ForeignKey("net_vlans.id", ondelete="RESTRICT"), index=True
    )
    vlan_all: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sql_text("false"))
    # Das untagged kam von selbst über den Uplink, am Switch stand VLAN 1 (vlan_uplink.py)
    vlan_uplink: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sql_text("false")
    )


class RackPortVlan(Base):
    """Ein VLAN, das ein Anschluss tagged weitergibt; nie zugleich sein untagged"""

    __tablename__ = "rack_port_vlans"

    port_id: Mapped[int] = mapped_column(
        ForeignKey("rack_ports.id", ondelete="CASCADE"), primary_key=True
    )
    vlan_id: Mapped[int] = mapped_column(
        ForeignKey("net_vlans.id", ondelete="RESTRICT"), primary_key=True, index=True
    )


class RackField(Base):
    """Eigenes Feld für Geräte bestimmter Arten, z. B. „Support-Nummer“. Nie Zugangsdaten."""

    __tablename__ = "rack_fields"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(60), unique=True)
    # text oder datum
    type: Mapped[str] = mapped_column(String(10), default="text", server_default="text")
    kinds: Mapped[list[str]] = mapped_column(
        JSONB, default=list, server_default=sql_text("'[]'::jsonb")
    )


class RackHistory(Base):
    """Verlauf eines Racks oder Geräts (geht mit dem Eintrag). Genau eins ist gesetzt."""

    __tablename__ = "rack_history"
    __table_args__ = (
        CheckConstraint("(rack_id IS NULL) <> (device_id IS NULL)", name="one_target"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    rack_id: Mapped[int | None] = mapped_column(
        ForeignKey("racks.id", ondelete="CASCADE"), index=True
    )
    device_id: Mapped[int | None] = mapped_column(
        ForeignKey("rack_devices.id", ondelete="CASCADE"), index=True
    )
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # „gelesen“ (vom Switch): die Änderung liegt zwischen `read_from` und `at`
    read_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # „angelegt“, „geaendert“, „kabel“ (Kabel und feste Leitungen), „gelesen“
    action: Mapped[str] = mapped_column(String(20))
    # [{"feld": "Platz", "vorher": "…", "nachher": "…"}]
    changes: Mapped[list[dict[str, str]]] = mapped_column(JSONB, default=list)
    by: Mapped[str] = mapped_column(String(200), default="", server_default="")
    by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
