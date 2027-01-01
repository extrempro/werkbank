"""Stand einer Stelle zur Personalliste und was an einer Stelle hängt.

Der Abgleich mit der Personalliste setzt bei jeder Stelle, die er in der Liste findet,
`listed_at` auf denselben Zeitpunkt. Der jüngste Wert ist damit der letzte Abgleich; Stellen mit
älterem oder leerem Wert standen dort nicht in der Liste. Stellen mit `outside_list` stehen
absichtlich nicht in der Personalliste (z. B. Funktionskonten, Externe).
"""

from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import (
    InventoryEntry,
    InventoryHardware,
    InventoryIssue,
    InventoryPosition,
    InventoryWorkplacePosition,
)
from werkbank.modules.licensing.models import LicPosition, lic_position_packages

LISTED = "gelistet"
MISSING = "fehlt"
OUTSIDE = "ausserhalb"
# Sperre für alles, was etwas an eine Stelle hängt: hält sie fest, bis es gespeichert ist.
# Untereinander stören sich diese Zugriffe nicht, nur das Löschen (`usage`) wartet.
KEEP: dict[str, bool] = {"read": True, "key_share": True}


def last_list_at(db: Session) -> datetime | None:
    """Zeitpunkt des letzten Abgleichs mit der Personalliste (None: noch keiner)."""
    return db.scalar(select(func.max(InventoryPosition.listed_at)))


def list_status(position: InventoryPosition, last: datetime | None) -> str:
    """„gelistet“, „fehlt“, „ausserhalb“ oder leer (noch kein Abgleich)."""
    if position.outside_list:
        return OUTSIDE
    if last is None:
        return ""
    if position.listed_at is not None and position.listed_at >= last:
        return LISTED
    return MISSING


@dataclass
class Usage:
    hardware: int = 0
    workplaces: int = 0
    issues: int = 0
    entries: int = 0
    packages: int = 0
    responsibilities: int = 0
    accounts: int = 0
    settings: int = 0
    networks: int = 0
    racks: int = 0

    @property
    def blocker(self) -> str:
        """Was das Löschen der Stelle verhindert (leer: kann gelöscht werden).

        Eine Regel für IT-Bestand, Lizenzverwaltung und Personalliste.
        """
        parts = []
        if self.hardware:
            parts.append("Hardware")
        if self.workplaces:
            parts.append("Arbeitsplatz")
        if self.issues:
            parts.append("Ausgabe")
        if self.entries:
            parts.append("Eintritt")
        if self.packages:
            parts.append("Lizenzpakete")
        if self.responsibilities:
            parts.append("Zuständigkeiten")
        if self.accounts:
            parts.append("Konten ohne Stelle")
        if self.settings:
            parts.append("M365-Einstellungen")
        if self.networks:
            parts.append("Netze")
        if self.racks:
            parts.append("Racks oder Geräte in Racks")
        return ", ".join(parts)

    @property
    def refusal(self) -> str:
        """Meldung, wenn jemand die Stelle trotzdem löschen will: was, und wo es sich löst."""
        places = []
        if self.hardware or self.workplaces:
            places.append("Hardware und Arbeitsplätze löst du im IT-Bestand.")
        if self.packages:
            places.append("Pakete nimmst du in der Lizenzverwaltung heraus.")
        if self.responsibilities:
            places.append("In den Zuständigkeiten trägst du eine andere Stelle ein.")
        if self.accounts:
            places.append(
                "In der Lizenzverwaltung unter „Konten ohne Stelle“ wählst du eine andere Stelle."
            )
        if self.settings:
            places.append("An den M365-Einstellungen wählst du unter „Verantwortlich“ eine andere.")
        if self.networks:
            places.append("Bei den Netzen unter „IP-Adressen“ wählst du die zuständige Abteilung.")
        if self.racks:
            places.append("Unter „Racks & Kabel“ wählst du die zuständige Abteilung.")
        if self.entries:
            places.append(
                "Am offenen Eintritt wählst du eine andere Stelle; geht das nicht, etwa bei einer "
                "Nachfolge, sagst du ihn ab."
            )
        if self.issues:
            places.append("Ausgaben bleiben als Nachweis, die Stelle bleibt deshalb bestehen.")
        return " ".join([f"An dieser Stelle hängt noch: {self.blocker}.", *places])


def usage(db: Session, ids: set[int]) -> dict[int, Usage]:
    """Was an den Stellen hängt: Hardware, Arbeitsplätze, Ausgaben, offene Eintritte,
    Pakete, Zuständigkeiten, Netze, Racks und Geräte darin.

    Sperrt die Stellen samt Lizenz-Teil bis zum Ende der Transaktion und zählt erst danach. Wer
    gleichzeitig etwas an die Stelle hängt (`KEEP`), ist entweder schon mitgezählt oder wartet und
    findet die Stelle dann nicht mehr. Reihenfolge der Tabellen wie beim Laden von `LicPosition`.
    """
    result = {position_id: Usage() for position_id in ids}
    if not ids:
        return result
    db.execute(
        select(LicPosition.id)
        .join(LicPosition.stelle)
        .where(LicPosition.inventory_position_id.in_(ids))
        .order_by(LicPosition.id)
        .with_for_update()
    )
    for column, name in (
        (InventoryHardware.position_id, "hardware"),
        (InventoryWorkplacePosition.position_id, "workplaces"),
        (InventoryIssue.position_id, "issues"),
    ):
        rows = db.execute(
            select(column, func.count()).where(column.in_(ids)).group_by(column)
        ).all()
        for position_id, count in rows:
            if position_id is not None:
                setattr(result[position_id], name, int(count))
    packs = db.execute(
        select(LicPosition.inventory_position_id, func.count())
        .join(lic_position_packages, lic_position_packages.c.position_id == LicPosition.id)
        .where(LicPosition.inventory_position_id.in_(ids))
        .group_by(LicPosition.inventory_position_id)
    ).all()
    for position_id, count in packs:
        result[position_id].packages = int(count)
    for position_id, count in db.execute(
        select(InventoryEntry.position_id, func.count())
        .where(InventoryEntry.position_id.in_(ids), InventoryEntry.state == "offen")
        .group_by(InventoryEntry.position_id)
    ).all():
        if position_id is not None:
            result[position_id].entries = int(count)
    # Spät importiert: die Zuständigkeiten hängen selbst an den Stellen
    from werkbank.modules.network.models import NetSubnet
    from werkbank.modules.racks.models import Rack, RackDevice
    from werkbank.modules.responsibilities.positions import entry_usage
    from werkbank.modules.responsibilities.service import position_usage

    for position_id, count in position_usage(db, ids).items():
        result[position_id].responsibilities = count
    for position_id, (accounts, settings) in entry_usage(db, ids).items():
        result[position_id].accounts = accounts
        result[position_id].settings = settings
    # Netze, Racks und Geräte nur, solange dort statt einer Abteilung noch die Stelle steht
    for position_id, count in db.execute(
        select(NetSubnet.position_id, func.count())
        .where(NetSubnet.position_id.in_(ids), NetSubnet.department_id.is_(None))
        .group_by(NetSubnet.position_id)
    ).all():
        if position_id is not None:
            result[position_id].networks = int(count)
    for table in (Rack, RackDevice):
        for position_id, count in db.execute(
            select(table.position_id, func.count())
            .where(table.position_id.in_(ids), table.department_id.is_(None))
            .group_by(table.position_id)
        ).all():
            if position_id is not None:
                result[position_id].racks += int(count)
    return result
