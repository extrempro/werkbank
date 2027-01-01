"""Verweise auf Objekte der Werkbank und Live-Bausteine in der Dokumentation (spec.md 8f, D3).

Im Inhalt einer Seite stehen nur Art und Kennung eines Objekts (Baustein `werkbankRef`) bzw. die
Einstellungen eines Live-Bausteins (`liveBlock`), nie Titel oder Stand. Beides holt die Seite
beim Anzeigen vom Server, mit den Rechten der Person, die die Seite gerade liest. Ohne Rechte im
jeweiligen Bereich gibt es nur „kein Zugriff“, keine Angaben zum Objekt.
"""

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, timedelta
from typing import TYPE_CHECKING, Any

from sqlalchemy import cast, func, literal, or_, select
from sqlalchemy.dialects.postgresql import JSONB, JSONPATH
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.bulk import MAX_DB_ID
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.doku.content import LIVE_KINDS, REF_ID, REF_KINDS
from werkbank.modules.doku.live_people import ContactInfo, contact_infos
from werkbank.modules.inventory.people import PersonLookup

if TYPE_CHECKING:
    from werkbank.modules.inventory.models import InventoryHardware

# Kennung eines Verweises immer als Ziffernfolge (Ticket über seine Nummer)
LIVE_MONTHS = (3, 6, 12)
# Trenner in Pfaden („Standort > Etage > Raum“ mit einfachem Winkel)
SEP = " \u203a "
__all__ = ["LIVE_KINDS", "REF_KINDS"]
LIVE_ROWS = 15
SEARCH_HITS = 8

KIND_LABELS = {
    "ticket": "Ticket",
    "hardware": "Gerät",
    "stelle": "Stelle",
    "arbeitsplatz": "Arbeitsplatz",
    "raum": "Raum",
    "projekt": "IT-Projekt",
    "vertrag": "Vertrag",
    "software": "Software",
    "bestandteil": "Bestandteil einer Software",
    "laufwerk": "Laufwerk",
    "team": "Team",
    "zone": "DNS-Zone",
    "dnseintrag": "DNS-Eintrag",
    "ip": "Öffentliche IP-Adresse",
    "abteilung": "Abteilung",
}

TICKET_STATUS = {
    "new": "Neu",
    "in_progress": "In Arbeit",
    "waiting": "Wartet",
    "reminder": "Erinnerung",
    "solved": "Gelöst",
    "closed": "Geschlossen",
    "merged": "Zusammengeführt",
}
PROJECT_STATUS = {
    "geplant": "geplant",
    "aktiv": "aktiv",
    "pausiert": "pausiert",
    "abgeschlossen": "abgeschlossen",
}

INVENTORY_ROLES = (Role.INVENTORY_READER, Role.INVENTORY_EDITOR)
PROJECT_ROLES = (Role.PROJECTS_READER, Role.PROJECTS_EDITOR)
BUDGET_ROLES = (Role.BUDGET_READER, Role.BUDGET_EDITOR, Role.BUDGET_MANAGER)
NETZ_ROLES = (Role.NETZ_READER, Role.NETZ_EDITOR)
NETZ_KINDS = ("zone", "dnseintrag", "ip", "dns")


def _pairs(rows: Any) -> dict[Any, Any]:
    """Zeilen aus zwei Spalten als Wörterbuch (dict() hielte das Ergebnis für eine Abbildung)."""
    return {key: value for key, value in rows}


def valid_ref_id(value: object) -> bool:
    return isinstance(value, str) and REF_ID.fullmatch(value) is not None


@dataclass
class Rights:
    """Was die lesende Person in den anderen Bereichen sehen darf."""

    user: CurrentUser
    oid: str
    db: Session
    settings: Settings
    _ticket_areas: set[int] | None = None
    _projects: set[int] | None = None

    @property
    def inventory(self) -> bool:
        return self.user.has_any_role(*INVENTORY_ROLES)

    @property
    def projects(self) -> bool:
        return self.user.has_any_role(*PROJECT_ROLES)

    @property
    def project_ids(self) -> set[int]:
        """Projekte, die die Person sieht (Rechte je Projekt, erst bei Bedarf ermittelt)."""
        if self._projects is None:
            from werkbank.modules.projects.access import visible_projects

            self._projects = set(visible_projects(self.db, self.user)) if self.projects else set()
        return self._projects

    @property
    def budget(self) -> bool:
        return self.user.has_any_role(*BUDGET_ROLES)

    @property
    def ticket_areas(self) -> set[int]:
        """Ticket-Bereiche mit Leserecht (erst bei Bedarf über die Gruppen ermittelt)."""
        if self._ticket_areas is None:
            from werkbank.modules.tickets.access import area_roles, group_source

            self._ticket_areas = (
                set(
                    area_roles(
                        self.db, self.settings, group_source(self.db, self.settings), self.oid
                    )
                )
                if self.oid
                else set()
            )
        return self._ticket_areas

    def allowed(self, kind: str) -> bool:
        if kind == "ticket" or kind == "tickets":
            return bool(self.ticket_areas)
        if kind in ("hardware", "stelle", "arbeitsplatz", "raum", "geraete", "abteilung"):
            return self.inventory
        if kind == "projekt":
            return self.projects
        if kind in ("vertrag", "vertraege"):
            return self.budget
        if kind in NETZ_KINDS:
            return self.netz
        if kind in ("geraet", "rack", "netz"):
            # Wie auf den Seiten von „Racks & Kabel“ bzw. der internen Netze
            from werkbank.modules.doku.live_racks import may_see

            return may_see(self.user, kind)
        if kind == "softwarekarte":
            return self.software
        if kind in ("laufwerk", "team", "zustaendigkeiten"):
            # Zuständigkeiten sieht nur die IT (wie im IT-Bestand)
            return self.inventory or self.software
        # Software: den Namen sieht jede Person, die die Seite sieht (entschieden); Angaben zur
        # Software nur mit „Software lesen“
        return kind in ("software", "bestandteil")

    @property
    def netz(self) -> bool:
        return self.user.has_any_role(*NETZ_ROLES)

    @property
    def software(self) -> bool:
        return self.user.has_any_role(Role.SOFTWARE_READER, Role.SOFTWARE_MANAGER)


@dataclass
class RefOut:
    kind: str
    id: str
    allowed: bool
    found: bool = False
    title: str = ""
    status: str = ""
    detail: str = ""
    href: str = ""

    def as_dict(self) -> dict[str, Any]:
        return self.__dict__.copy()


# --- Standorte -----------------------------------------------------------------------------


def room_paths(db: Session, room_ids: set[int]) -> dict[int, tuple[str, int]]:
    """Raum → (Pfad aus Standort, Abschnitt, Etage und Raum; Etage) für die Anzeige."""
    from werkbank.modules.inventory.models import (
        InventoryFloor,
        InventoryRoom,
        InventorySection,
        InventorySite,
    )

    if not room_ids:
        return {}
    rows = db.execute(
        select(
            InventoryRoom.id,
            InventoryRoom.name,
            InventoryFloor.id,
            InventoryFloor.name,
            InventorySection.name,
            InventorySite.name,
        )
        .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        .join(InventorySite, InventorySite.id == InventorySection.site_id)
        .where(InventoryRoom.id.in_(room_ids))
    ).all()
    return {
        room_id: (SEP.join((site, section, floor, room)), floor_id)
        for room_id, room, floor_id, floor, section, site in rows
    }


# --- Einzelne Verweise ---------------------------------------------------------------------


def _resolve_ticket(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    from werkbank.modules.tickets.models import Ticket

    rows = rights.db.scalars(select(Ticket).where(Ticket.number.in_(ids))).all()
    result: dict[str, RefOut] = {}
    for t in rows:
        if t.area_id not in rights.ticket_areas:
            continue
        result[str(t.number)] = RefOut(
            "ticket",
            str(t.number),
            True,
            True,
            f"T-{t.number} · {t.subject}",
            TICKET_STATUS.get(t.status, t.status),
            t.assignee_name or "niemand zuständig",
            f"/tickets/{t.number}",
        )
    return result


def _hardware_words(row: InventoryHardware) -> tuple[str, str]:
    """Kennung und Name eines Geräts; der Hostname steht nicht in beiden."""
    if row.inventory_no:
        return row.inventory_no, row.label
    return row.hostname or f"#{row.id}", row.name


def _resolve_hardware(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    from werkbank.modules.inventory.models import InventoryHardware, InventoryWorkplace

    rows = rights.db.scalars(select(InventoryHardware).where(InventoryHardware.id.in_(ids))).all()
    workplace_rooms = _pairs(
        rights.db.execute(
            select(InventoryWorkplace.id, InventoryWorkplace.room_id).where(
                InventoryWorkplace.id.in_({h.workplace_id for h in rows if h.workplace_id})
            )
        )
    )
    rooms = {h.id: h.room_id or workplace_rooms.get(h.workplace_id or 0) for h in rows}
    paths = room_paths(rights.db, {r for r in rooms.values() if r})
    result: dict[str, RefOut] = {}
    for h in rows:
        room = rooms.get(h.id)
        number, title = _hardware_words(h)
        result[str(h.id)] = RefOut(
            "hardware",
            str(h.id),
            True,
            True,
            f"{number} · {title}",
            "in Betrieb" if h.status == "aktiv" else "ausgemustert",
            paths[room][0] if room and room in paths else "ohne Standort",
            f"/bestand/hardware/{h.id}",
        )
    return result


def _resolve_position(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    from werkbank.modules.inventory.models import InventoryPosition

    rows = rights.db.scalars(select(InventoryPosition).where(InventoryPosition.id.in_(ids))).all()
    return {
        str(p.id): RefOut(
            "stelle",
            str(p.id),
            True,
            True,
            f"{p.number} · {p.name}",
            "besetzt" if p.person_oid else "frei",
            p.person_name or "",
            f"/bestand/stellen/{p.id}",
        )
        for p in rows
    }


def _resolve_department(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    from werkbank.modules.inventory.models import InventoryDepartment

    rows = rights.db.scalars(
        select(InventoryDepartment).where(InventoryDepartment.id.in_(ids))
    ).all()
    return {
        str(row.id): RefOut(
            "abteilung",
            str(row.id),
            True,
            True,
            row.name,
            "",
            "",
            f"/bestand/abteilungen/{row.id}",
        )
        for row in rows
    }


def _resolve_workplace(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    from werkbank.modules.inventory.models import InventoryWorkplace

    rows = rights.db.scalars(select(InventoryWorkplace).where(InventoryWorkplace.id.in_(ids))).all()
    paths = room_paths(rights.db, {w.room_id for w in rows if w.room_id})
    return {
        str(w.id): RefOut(
            "arbeitsplatz",
            str(w.id),
            True,
            True,
            f"Arbeitsplatz {w.number}",
            "Pool" if w.pool else ("geteilt" if w.shared else "einzeln"),
            paths[w.room_id][0] if w.room_id and w.room_id in paths else "ohne Raum",
            f"/bestand/arbeitsplaetze/{w.id}",
        )
        for w in rows
    }


def _resolve_room(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    paths = room_paths(rights.db, set(ids))
    return {
        str(room_id): RefOut(
            "raum",
            str(room_id),
            True,
            True,
            path.split(SEP)[-1],
            "",
            path,
            f"/bestand/standorte/etage/{floor_id}/raum/{room_id}",
        )
        for room_id, (path, floor_id) in paths.items()
    }


def _project_state(db: Session, project_ids: list[int]) -> dict[int, tuple[int, int, date | None]]:
    """Projekt → (erledigte Aufgaben, alle Aufgaben, nächster Jour Fixe)."""
    from werkbank.modules.projects.models import ProjectMeeting, ProjectTask

    tasks: dict[int, tuple[int, int]] = {}
    for project_id, done, count in db.execute(
        select(ProjectTask.project_id, ProjectTask.done, func.count())
        .where(ProjectTask.project_id.in_(project_ids))
        .group_by(ProjectTask.project_id, ProjectTask.done)
    ):
        finished, total = tasks.get(project_id, (0, 0))
        tasks[project_id] = (finished + (count if done else 0), total + count)
    today = now_utc().date()
    meetings = _pairs(
        db.execute(
            select(ProjectMeeting.project_id, func.min(ProjectMeeting.held_on))
            .where(ProjectMeeting.project_id.in_(project_ids), ProjectMeeting.held_on >= today)
            .group_by(ProjectMeeting.project_id)
        )
    )
    return {pid: (*tasks.get(pid, (0, 0)), meetings.get(pid)) for pid in project_ids}


def _resolve_project(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    from werkbank.modules.projects.models import Project

    allowed = [pid for pid in ids if pid in rights.project_ids]
    rows = rights.db.scalars(select(Project).where(Project.id.in_(allowed))).all()
    state = _project_state(rights.db, [p.id for p in rows])
    result: dict[str, RefOut] = {}
    for p in rows:
        done, total, _ = state[p.id]
        result[str(p.id)] = RefOut(
            "projekt",
            str(p.id),
            True,
            True,
            p.name,
            PROJECT_STATUS.get(p.status, p.status),
            f"{done} von {total} Aufgaben erledigt" if total else "keine Aufgaben",
            f"/projekte/{p.id}",
        )
    return result


def _contract_deadline_text(deadline: date | None, cancelled_to: date | None) -> str:
    if cancelled_to is not None:
        return f"gekündigt zum {cancelled_to:%d.%m.%Y}"
    if deadline is None:
        return "ohne Kündigungsfrist"
    return f"Kündigung bis {deadline:%d.%m.%Y}"


def _resolve_contract(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    from werkbank.modules.budget.contracts import notice_deadline
    from werkbank.modules.budget.models import BudgetContract, BudgetPartner

    rows = rights.db.execute(
        select(BudgetContract, BudgetPartner.name)
        .join(BudgetPartner, BudgetPartner.id == BudgetContract.partner_id)
        .where(BudgetContract.id.in_(ids))
    ).all()
    today = now_utc().date()
    return {
        str(c.id): RefOut(
            "vertrag",
            str(c.id),
            True,
            True,
            c.title,
            _contract_deadline_text(notice_deadline(c, today), c.cancelled_to),
            partner,
            f"/budget/vertraege/{c.id}",
        )
        for c, partner in rows
    }


SOFTWARE_STATUS = {
    "planung": "in Planung",
    "einfuehrung": "In Einführung",
    "betrieb": "in Betrieb",
    "ausser_betrieb": "außer Betrieb",
}


def _resolve_software(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    from werkbank.modules.software.models import Software

    rows = rights.db.scalars(select(Software).where(Software.id.in_(ids))).all()
    full = rights.software
    return {
        str(row.id): RefOut(
            "software",
            str(row.id),
            True,
            True,
            row.name,
            SOFTWARE_STATUS.get(row.status, row.status) if full else "",
            ("Paket" if row.is_package else "") if full else "",
            f"/bestand/software/{row.id}" if full else "",
        )
        for row in rows
    }


def _resolve_component(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    from werkbank.modules.software.models import Software, SoftwareComponent

    rows = rights.db.execute(
        select(SoftwareComponent, Software)
        .join(Software, Software.id == SoftwareComponent.software_id)
        .where(SoftwareComponent.id.in_(ids))
    ).all()
    full = rights.software
    return {
        str(component.id): RefOut(
            "bestandteil",
            str(component.id),
            True,
            True,
            # Entfernte Bestandteile: Der Verweis zeigt auf das Paket
            software.name
            if component.removed_at is not None
            else f"{software.name}: {component.name}",
            ("" if component.active else "nicht mehr genutzt")
            if full and component.removed_at is None
            else "",
            ("Paket" if component.removed_at is not None else "Bestandteil") if full else "",
            f"/bestand/software/{software.id}" if full else "",
        )
        for component, software in rows
    }


def _subject_path(subject_id: int) -> str:
    return f"/bestand/zustaendigkeiten?auswahl={subject_id}"


def _resolve_responsibility(kind: str) -> Callable[[Rights, list[int]], dict[str, RefOut]]:
    """Laufwerk oder Team aus den Zuständigkeiten; Kennung ist die des Eintrags."""

    def resolve_kind(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
        from werkbank.modules.responsibilities.models import Drive, Subject, Team

        result: dict[str, RefOut] = {}
        if kind == "laufwerk":
            for subject_id, name, path in rights.db.execute(
                select(Subject.id, Drive.name, Drive.path)
                .join(Drive, Drive.id == Subject.drive_id)
                .where(Subject.id.in_(ids))
            ):
                result[str(subject_id)] = RefOut(
                    kind, str(subject_id), True, True, name, "", path, _subject_path(subject_id)
                )
        else:
            for subject_id, name, gone in rights.db.execute(
                select(Subject.id, Team.name, Team.gone)
                .join(Team, Team.id == Subject.team_id)
                .where(Subject.id.in_(ids))
            ):
                result[str(subject_id)] = RefOut(
                    kind,
                    str(subject_id),
                    True,
                    True,
                    name,
                    "in Entra nicht mehr vorhanden" if gone else "",
                    "Team",
                    _subject_path(subject_id),
                )
        return result

    return resolve_kind


# --- Netz ----------------------------------------------------------------------------------

# Stand eines DNS-Eintrags wie in der Zone (network/api.STATUS_TEXT)
DNS_STATUS = {
    "ok": "stimmt",
    "abweichend": "abweichend",
    "fehlt": "fehlt",
    "fehler": "Fehler bei der Abfrage",
    "inaktiv": "nicht aktiv",
    "ohne_pruefung": "ohne Prüfung",
    "uebernommen": "übernommen, noch nicht neu geprüft",
    "offen": "noch nicht geprüft",
}


def _record_key(record: Any, zone: Any, status: dict[str, tuple[str, bool]]) -> str:
    """Stand eines Eintrags als fester Wert (DNS_STATUS); „akzeptiert“: bewusst so gelassen."""
    from werkbank.modules.monitoring.compare import CHECKED_TYPES
    from werkbank.modules.network.models import CHECK_NONE
    from werkbank.modules.network.service import key_of

    if zone.check == CHECK_NONE or not record.checked or record.type not in CHECKED_TYPES:
        return "ohne_pruefung"
    state, accepted = status.get(key_of(record, zone.name), ("offen", False))
    return "akzeptiert" if accepted else state


def _record_state(record: Any, zone: Any, status: dict[str, tuple[str, bool]]) -> str:
    """Stand eines Eintrags aus dem letzten Abgleich als Text."""
    from werkbank.modules.network.service import key_of

    if _record_key(record, zone, status) == "ohne_pruefung":
        return DNS_STATUS["ohne_pruefung"]
    state, accepted = status.get(key_of(record, zone.name), ("offen", False))
    text = DNS_STATUS.get(state, state)
    return f"{text} (bewusst so gelassen)" if accepted else text


def _resolve_zone(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    from werkbank.modules.monitoring.compare import PROBLEMS
    from werkbank.modules.network.models import CHECK_NONE, KIND_INTERNAL, NetRecord, NetZone
    from werkbank.modules.network.service import key_of, status_by_key

    zones = rights.db.scalars(select(NetZone).where(NetZone.id.in_(ids))).all()
    status = status_by_key(rights.db)
    result: dict[str, RefOut] = {}
    for zone in zones:
        problems = 0
        if zone.check != CHECK_NONE:
            keys = {
                key_of(record, zone.name)
                for record in rights.db.scalars(
                    select(NetRecord).where(NetRecord.zone_id == zone.id)
                )
                if record.checked
            }
            problems = sum(
                1
                for key in keys
                if status.get(key, ("", False))[0] in PROBLEMS and not status[key][1]
            )
        result[str(zone.id)] = RefOut(
            "zone",
            str(zone.id),
            True,
            True,
            zone.name,
            "ohne Prüfung"
            if zone.check == CHECK_NONE
            else (f"{problems} Abweichungen" if problems != 1 else "1 Abweichung")
            if problems
            else "stimmt",
            "interne Zone" if zone.kind == KIND_INTERNAL else "öffentliche Zone",
            f"/bestand/netz/dns/{zone.id}",
        )
    return result


def _resolve_record(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    from werkbank.modules.network.models import NetRecord, NetZone
    from werkbank.modules.network.service import fqdn_of, status_by_key

    rows = rights.db.execute(
        select(NetRecord, NetZone)
        .join(NetZone, NetZone.id == NetRecord.zone_id)
        .where(NetRecord.id.in_(ids))
    ).all()
    status = status_by_key(rights.db) if rows else {}
    return {
        str(record.id): RefOut(
            "dnseintrag",
            str(record.id),
            True,
            True,
            f"{fqdn_of(record.name, zone.name)} · {record.type}",
            _record_state(record, zone, status) if record.active else DNS_STATUS["inaktiv"],
            record.value[:120],
            f"/bestand/netz/dns/{zone.id}?auswahl={record.id}",
        )
        for record, zone in rows
    }


def _resolve_ip(rights: Rights, ids: list[int]) -> dict[str, RefOut]:
    from werkbank.modules.network.models import PURPOSE_TEXT, NetIpAddress, NetIpBlock

    rows = rights.db.execute(
        select(NetIpAddress, NetIpBlock.cidr)
        .join(NetIpBlock, NetIpBlock.id == NetIpAddress.block_id)
        .where(NetIpAddress.id.in_(ids))
    ).all()
    return {
        str(item.id): RefOut(
            "ip",
            str(item.id),
            True,
            True,
            item.address,
            item.service or PURPOSE_TEXT.get(item.purpose, item.purpose),
            f"{PURPOSE_TEXT.get(item.purpose, item.purpose)} · Block {cidr}",
            f"/bestand/netz/ips?auswahl=ip-{item.id}",
        )
        for item, cidr in rows
    }


RESOLVERS: dict[str, Callable[[Rights, list[int]], dict[str, RefOut]]] = {
    "ticket": _resolve_ticket,
    "hardware": _resolve_hardware,
    "stelle": _resolve_position,
    "arbeitsplatz": _resolve_workplace,
    "raum": _resolve_room,
    "projekt": _resolve_project,
    "vertrag": _resolve_contract,
    "software": _resolve_software,
    "bestandteil": _resolve_component,
    "laufwerk": _resolve_responsibility("laufwerk"),
    "team": _resolve_responsibility("team"),
    "zone": _resolve_zone,
    "dnseintrag": _resolve_record,
    "ip": _resolve_ip,
    "abteilung": _resolve_department,
}


def resolve(rights: Rights, refs: list[tuple[str, str]]) -> list[RefOut]:
    """Verweise mit Stand, je nach Rechten der Person. Reihenfolge wie angefragt."""
    by_kind: dict[str, set[int]] = {}
    for kind, ref_id in refs:
        # Größere Kennungen gibt es nur bei Tickets; die anderen Spalten fassen sie nicht
        if (
            kind in RESOLVERS
            and valid_ref_id(ref_id)
            and (kind == "ticket" or int(ref_id) <= MAX_DB_ID)
        ):
            by_kind.setdefault(kind, set()).add(int(ref_id))
    found: dict[tuple[str, str], RefOut] = {}
    for kind, ids in by_kind.items():
        if not rights.allowed(kind):
            continue
        for ref_id, out in RESOLVERS[kind](rights, sorted(ids)).items():
            found[(kind, ref_id)] = out
    result = []
    for kind, ref_id in refs:
        hit = found.get((kind, ref_id))
        if hit is not None:
            result.append(hit)
        else:
            # Ohne Recht: nichts über das Objekt verraten, auch nicht, ob es existiert
            allowed = kind in RESOLVERS and rights.allowed(kind)
            result.append(RefOut(kind, ref_id, allowed, False))
    return result


# --- Suche beim Einfügen -------------------------------------------------------------------


def _like(query: str) -> str:
    escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def search(rights: Rights, kind: str, query: str) -> list[RefOut]:
    """Kandidaten für einen Verweis (nur mit Rechten im Bereich)."""
    from werkbank.modules.budget.models import BudgetContract
    from werkbank.modules.inventory.models import (
        InventoryDepartment,
        InventoryHardware,
        InventoryPosition,
        InventoryRoom,
        InventoryWorkplace,
    )
    from werkbank.modules.projects.models import Project
    from werkbank.modules.tickets.models import Ticket

    # Postgres nimmt kein NUL-Zeichen an
    query = " ".join(query.replace("\x00", " ").split())[:60]
    if not query or kind not in RESOLVERS or not rights.allowed(kind):
        return []
    like = _like(query)
    digits = query.removeprefix("T-").removeprefix("t-")
    db = rights.db
    ids: list[int]
    if kind == "ticket":
        stmt = select(Ticket.number).where(Ticket.area_id.in_(rights.ticket_areas))
        cond: Any = Ticket.subject.ilike(like)
        if digits.isascii() and digits.isdigit() and len(digits) <= 12:
            cond = or_(cond, Ticket.number == int(digits))
        ids = list(db.scalars(stmt.where(cond).order_by(Ticket.number.desc()).limit(SEARCH_HITS)))
    elif kind == "hardware":
        ids = list(
            db.scalars(
                select(InventoryHardware.id)
                .where(
                    or_(
                        InventoryHardware.name.ilike(like),
                        InventoryHardware.inventory_no.ilike(like),
                        InventoryHardware.hostname.ilike(like),
                        InventoryHardware.serial.ilike(like),
                    )
                )
                .order_by(InventoryHardware.status, InventoryHardware.label)
                .limit(SEARCH_HITS)
            )
        )
    elif kind == "stelle":
        ids = list(
            db.scalars(
                select(InventoryPosition.id)
                .where(
                    or_(
                        InventoryPosition.number.ilike(like),
                        InventoryPosition.former_numbers.ilike(like),
                        InventoryPosition.name.ilike(like),
                        InventoryPosition.person_name.ilike(like),
                    )
                )
                .order_by(InventoryPosition.number)
                .limit(SEARCH_HITS)
            )
        )
    elif kind == "abteilung":
        ids = list(
            db.scalars(
                select(InventoryDepartment.id)
                .where(
                    or_(InventoryDepartment.name.ilike(like), InventoryDepartment.short.ilike(like))
                )
                .order_by(func.lower(InventoryDepartment.name))
                .limit(SEARCH_HITS)
            )
        )
    elif kind == "arbeitsplatz":
        ids = list(
            db.scalars(
                select(InventoryWorkplace.id)
                .where(
                    or_(
                        InventoryWorkplace.number.ilike(like),
                        InventoryWorkplace.former_numbers.ilike(like),
                    )
                )
                .order_by(InventoryWorkplace.number)
                .limit(SEARCH_HITS)
            )
        )
    elif kind == "raum":
        ids = list(
            db.scalars(
                select(InventoryRoom.id)
                .where(or_(InventoryRoom.name.ilike(like), InventoryRoom.description.ilike(like)))
                .order_by(InventoryRoom.name)
                .limit(SEARCH_HITS)
            )
        )
    elif kind == "projekt":
        ids = list(
            db.scalars(
                select(Project.id)
                .where(Project.name.ilike(like), Project.id.in_(rights.project_ids))
                .order_by(Project.name)
                .limit(SEARCH_HITS)
            )
        )
    elif kind == "software":
        from werkbank.modules.software.models import STATUS_RETIRED, Software

        ids = list(
            db.scalars(
                select(Software.id)
                .where(Software.name.ilike(like), Software.status != STATUS_RETIRED)
                .order_by(Software.name)
                .limit(SEARCH_HITS)
            )
        )
    elif kind == "bestandteil":
        from werkbank.modules.software.models import Software, SoftwareComponent

        ids = list(
            db.scalars(
                select(SoftwareComponent.id)
                .join(Software, Software.id == SoftwareComponent.software_id)
                .where(
                    or_(SoftwareComponent.name.ilike(like), Software.name.ilike(like)),
                    SoftwareComponent.active.is_(True),
                    SoftwareComponent.removed_at.is_(None),
                )
                .order_by(Software.name, SoftwareComponent.name)
                .limit(SEARCH_HITS)
            )
        )
    elif kind == "laufwerk":
        from werkbank.modules.responsibilities.models import Drive, Subject

        ids = list(
            db.scalars(
                select(Subject.id)
                .join(Drive, Drive.id == Subject.drive_id)
                .where(or_(Drive.name.ilike(like), Drive.path.ilike(like)))
                .order_by(Drive.name)
                .limit(SEARCH_HITS)
            )
        )
    elif kind == "zone":
        from werkbank.modules.network.models import NetZone

        ids = list(
            db.scalars(
                select(NetZone.id)
                .where(NetZone.name.ilike(like))
                .order_by(NetZone.name)
                .limit(SEARCH_HITS)
            )
        )
    elif kind == "dnseintrag":
        from werkbank.modules.network.models import NetRecord, NetZone

        # „www.example.com“ findet den Eintrag „www“ der Zone „example.com“
        name_part, _, zone_part = query.lower().partition(".")
        cond = or_(
            NetRecord.name.ilike(like),
            NetRecord.value.ilike(like),
            NetZone.name.ilike(like),
        )
        if zone_part:
            cond = or_(
                cond,
                (NetRecord.name == name_part) & NetZone.name.ilike(_like(zone_part)),
            )
        ids = list(
            db.scalars(
                select(NetRecord.id)
                .join(NetZone, NetZone.id == NetRecord.zone_id)
                .where(cond)
                .order_by(NetZone.name, NetRecord.name, NetRecord.type)
                .limit(SEARCH_HITS)
            )
        )
    elif kind == "ip":
        from werkbank.modules.network.models import NetIpAddress

        ids = list(
            db.scalars(
                select(NetIpAddress.id)
                .where(
                    or_(
                        NetIpAddress.address.ilike(like),
                        NetIpAddress.service.ilike(like),
                        NetIpAddress.target.ilike(like),
                    )
                )
                .order_by(NetIpAddress.address)
                .limit(SEARCH_HITS)
            )
        )
    elif kind == "team":
        from werkbank.modules.responsibilities.models import Subject, Team

        ids = list(
            db.scalars(
                select(Subject.id)
                .join(Team, Team.id == Subject.team_id)
                .where(Team.name.ilike(like), Team.gone.is_(False))
                .order_by(Team.name)
                .limit(SEARCH_HITS)
            )
        )
    else:
        ids = list(
            db.scalars(
                select(BudgetContract.id)
                .where(or_(BudgetContract.title.ilike(like), BudgetContract.number.ilike(like)))
                .order_by(BudgetContract.title)
                .limit(SEARCH_HITS)
            )
        )
    return resolve(rights, [(kind, str(i)) for i in ids])


# --- Live-Bausteine ------------------------------------------------------------------------


@dataclass
class LiveOut:
    kind: str
    allowed: bool
    title: str = ""
    rows: list[dict[str, Any]] | None = None
    project: dict[str, Any] | None = None
    # Gerätekarte, Rackansicht und Zahlen eines Netzes (live_racks.py)
    device: dict[str, Any] | None = None
    rack: dict[str, Any] | None = None
    subnet: dict[str, Any] | None = None
    # Softwarekarte (live_software.py)
    software: dict[str, Any] | None = None
    note: str = ""
    # Alle Treffer; `rows` zeigt höchstens LIVE_ROWS davon
    total: int = 0
    # Seite des Bereichs, der Zone, des Projekts oder des Eintrags
    href: str = ""

    def as_dict(self) -> dict[str, Any]:
        return self.__dict__.copy()


def int_or_none(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else None


def _total(db: Session, stmt: Any) -> int:
    """Zahl aller Treffer einer Abfrage ohne Sortierung und Grenze."""
    return db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0


def live_data(rights: Rights, attrs: dict[str, Any], lookup: PersonLookup) -> LiveOut:
    """Daten eines Live-Bausteins mit den Rechten der lesenden Person. `lookup` holt Mail und
    Telefon interner Ansprechpartner aus Entra."""
    kind = str(attrs.get("kind") or "")
    if kind not in LIVE_KINDS:
        return LiveOut(kind, False, note="Unbekannter Baustein.")
    if not rights.allowed(kind):
        return LiveOut(kind, False)
    if kind == "tickets":
        return _live_tickets(rights, attrs)
    if kind == "geraete":
        return _live_devices(rights, attrs)
    if kind == "projekt":
        return _live_project(rights, attrs)
    if kind == "zustaendigkeiten":
        return _live_responsibilities(rights, attrs, lookup)
    if kind == "dns":
        return _live_dns(rights, attrs)
    if kind in ("geraet", "rack", "netz"):
        from werkbank.modules.doku import live_racks

        show = {
            "geraet": live_racks.live_device,
            "rack": live_racks.live_rack,
            "netz": live_racks.live_subnet,
        }
        return show[kind](rights, attrs)
    if kind == "softwarekarte":
        from werkbank.modules.doku.live_software import live_software

        return live_software(rights, attrs)
    return _live_contracts(rights, attrs)


def _live_tickets(rights: Rights, attrs: dict[str, Any]) -> LiveOut:
    from werkbank.modules.tickets.models import OPEN_STATUSES, Ticket, TicketArea

    areas = rights.ticket_areas
    area = int_or_none(attrs.get("area"))
    if area is not None:
        areas = areas & {area}
    stmt = select(Ticket).where(Ticket.area_id.in_(areas))
    if attrs.get("status") != "alle":
        stmt = stmt.where(Ticket.status.in_(OPEN_STATUSES))
    query = str(attrs.get("q") or "").strip()[:60]
    if query:
        stmt = stmt.where(Ticket.subject.ilike(_like(query)))
    rows = rights.db.scalars(stmt.order_by(Ticket.updated_at.desc()).limit(LIVE_ROWS)).all()
    names = _pairs(rights.db.execute(select(TicketArea.id, TicketArea.name)))
    parts = [names.get(area, "Bereich") if area else "alle deine Bereiche"]
    parts.append("alle Status" if attrs.get("status") == "alle" else "offen")
    if query:
        parts.append(f"Stichwort „{query}“")
    return LiveOut(
        "tickets",
        True,
        " · ".join(parts),
        [
            {
                "number": f"T-{t.number}",
                "title": t.subject,
                "status": TICKET_STATUS.get(t.status, t.status),
                "state": t.status,
                "who": t.assignee_name,
                # Zuständige Person: Avatar und Profil (design.md „Personen anzeigen“)
                "who_oid": t.assignee_oid,
                "href": f"/tickets/{t.number}",
            }
            for t in rows
        ],
        total=_total(rights.db, stmt.with_only_columns(Ticket.id)),
        href=f"/tickets?ansicht={'all' if attrs.get('status') == 'alle' else 'open'}",
    )


def _room_name(paths: dict[int, tuple[str, int]], room: int | None) -> str:
    return paths[room][0].split(SEP)[-1] if room and room in paths else "ohne Standort"


def _live_devices(rights: Rights, attrs: dict[str, Any]) -> LiveOut:
    from werkbank.modules.inventory.models import (
        InventoryHardware,
        InventoryKind,
        InventoryRoom,
        InventoryWorkplace,
    )

    db = rights.db
    room = int_or_none(attrs.get("room"))
    floor = int_or_none(attrs.get("floor"))
    hw_kind = int_or_none(attrs.get("hwkind"))
    rooms: set[int] | None = None
    if room is not None:
        rooms = {room}
    elif floor is not None:
        rooms = set(db.scalars(select(InventoryRoom.id).where(InventoryRoom.floor_id == floor)))
    stmt = (
        select(InventoryHardware, InventoryKind.name, InventoryWorkplace.room_id)
        .join(InventoryKind, InventoryKind.id == InventoryHardware.kind_id)
        .outerjoin(InventoryWorkplace, InventoryWorkplace.id == InventoryHardware.workplace_id)
        .where(InventoryHardware.status == "aktiv")
    )
    if rooms is not None:
        stmt = stmt.where(
            or_(InventoryHardware.room_id.in_(rooms), InventoryWorkplace.room_id.in_(rooms))
        )
    if hw_kind is not None:
        stmt = stmt.where(InventoryHardware.kind_id == hw_kind)
    rows = db.execute(stmt.order_by(InventoryHardware.label).limit(LIVE_ROWS)).all()
    paths = room_paths(db, {r for h, _, w in rows for r in (h.room_id, w) if r})
    title_parts: list[str] = []
    if room is not None and room in paths:
        title_parts.append(paths[room][0])
    elif floor is not None:
        floor_path = next((p for p, f in paths.values() if f == floor), "")
        title_parts.append(floor_path.rsplit(SEP, 1)[0] if floor_path else "eine Etage")
    if hw_kind is not None:
        kind_name = db.scalar(select(InventoryKind.name).where(InventoryKind.id == hw_kind))
        title_parts.append(kind_name or "eine Art")
    return LiveOut(
        "geraete",
        True,
        " · ".join(title_parts) or "alle Geräte",
        [
            {
                "number": _hardware_words(h)[0],
                "title": _hardware_words(h)[1],
                "status": kind_name,
                "who": _room_name(paths, h.room_id or w),
                "href": f"/bestand/hardware/{h.id}",
            }
            for h, kind_name, w in rows
        ],
        total=_total(db, stmt.with_only_columns(InventoryHardware.id)),
        href="/bestand/hardware",
    )


def _live_project(rights: Rights, attrs: dict[str, Any]) -> LiveOut:
    from werkbank.modules.projects.models import Project, ProjectTask

    project_id = int_or_none(attrs.get("project"))
    project = (
        rights.db.get(Project, project_id)
        if project_id and project_id in rights.project_ids
        else None
    )
    if project is None:
        return LiveOut("projekt", True, note="Kein Projekt gewählt oder das Projekt gibt es nicht.")
    done, total, meeting = _project_state(rights.db, [project.id])[project.id]
    open_tasks = rights.db.scalars(
        select(ProjectTask)
        .where(ProjectTask.project_id == project.id, ProjectTask.done.is_(False))
        .order_by(ProjectTask.due_on.is_(None), ProjectTask.due_on, ProjectTask.id)
        .limit(5)
    ).all()
    today = now_utc().date()
    return LiveOut(
        "projekt",
        True,
        project.name,
        href=f"/projekte/{project.id}",
        project={
            "status": PROJECT_STATUS.get(project.status, project.status),
            "state": project.status,
            "done": done,
            "total": total,
            "meeting": meeting.isoformat() if meeting else None,
            "href": f"/projekte/{project.id}",
            "tasks": [
                {
                    "text": t.text,
                    "due": t.due_on.isoformat() if t.due_on else None,
                    "overdue": t.due_on is not None and t.due_on < today,
                }
                for t in open_tasks
            ],
        },
    )


def days_text(days: int) -> str:
    return {0: "heute", 1: "morgen"}.get(days, f"in {days} Tagen")


def _live_contracts(rights: Rights, attrs: dict[str, Any]) -> LiveOut:
    from werkbank.modules.budget.contracts import notice_deadline
    from werkbank.modules.budget.models import BudgetContract, BudgetPartner

    months = int(attrs["months"]) if attrs.get("months") in LIVE_MONTHS else 6
    today = now_utc().date()
    until = today + timedelta(days=31 * int(months))
    rows = []
    for contract, partner in rights.db.execute(
        select(BudgetContract, BudgetPartner.name).join(
            BudgetPartner, BudgetPartner.id == BudgetContract.partner_id
        )
    ):
        deadline = notice_deadline(contract, today)
        if deadline is not None and today <= deadline <= until:
            rows.append((deadline, contract, partner))
    rows.sort(key=lambda item: item[0])
    return LiveOut(
        "vertraege",
        True,
        f"Kündigungstermine der nächsten {months} Monate",
        [
            {
                "number": f"{deadline:%d.%m.%Y}",
                "title": contract.title,
                "status": days_text((deadline - today).days),
                "date": deadline.isoformat(),
                "days": (deadline - today).days,
                "who": partner,
                "href": f"/budget/vertraege/{contract.id}",
            }
            for deadline, contract, partner in rows[:LIVE_ROWS]
        ],
        total=len(rows),
        href="/budget/vertraege",
    )


def _live_responsibilities(rights: Rights, attrs: dict[str, Any], lookup: PersonLookup) -> LiveOut:
    """Ansprechpartner einer Software, eines Laufwerks oder eines Teams: intern Besitzer und
    Zuständige mit Mail und Telefon aus Entra, extern die am Eintrag stehenden Kontakte aus dem
    IT-Budget. Notiz und Mobilnummer eines Kontakts kommen hier nie vor."""
    from werkbank.modules.responsibilities.api import _subjects

    subject_id = int_or_none(attrs.get("subject"))
    found = _subjects(rights.db, rights.user, {subject_id}) if subject_id else []
    if not found:
        return LiveOut(
            "zustaendigkeiten", True, note="Kein Eintrag gewählt oder den Eintrag gibt es nicht."
        )
    out = found[0][1]
    href = _subject_path(out.id)
    oids = [owner.oid for owner in out.owners if owner.enabled]
    oids += [person.oid for person in out.people if person.kind != "extern" and person.oid]
    infos = contact_infos(rights.db, oids, lookup)
    rows: list[dict[str, Any]] = []
    for owner in out.owners:
        info = infos.get(owner.oid.lower(), ContactInfo())
        rows.append(
            {
                "number": "Besitzer · Entra",
                "title": "",
                "status": "" if owner.enabled else "Konto deaktiviert",
                "who": owner.name,
                "who_oid": owner.oid,
                "email": info.email,
                "phone": info.phone,
                "href": href,
            }
        )
    externals = _external_details(rights.db, {p.budget_contact_id for p in out.people})
    for person in out.people:
        rows.append(
            _external_row(person, externals.get(person.budget_contact_id or 0, {}), href)
            if person.kind == "extern"
            else _internal_row(person, infos.get((person.oid or "").lower(), ContactInfo()), href)
        )
    kind_label = {"software": "Software", "laufwerk": "Laufwerk", "team": "Team"}[out.kind]
    return LiveOut(
        "zustaendigkeiten",
        True,
        f"{kind_label}: {out.title}",
        rows,
        note=" · ".join(out.hints),
        total=len(rows),
        href=href,
    )


def _internal_row(person: Any, info: ContactInfo, href: str) -> dict[str, Any]:
    return {
        "number": person.role,
        "title": f"Stelle {person.position_label}" if person.kind == "stelle" else "",
        "status": "",
        "who": person.name or ("unbesetzt" if person.vacant else ""),
        "who_oid": person.oid,
        "who_external": False,
        "vacant": person.vacant,
        "email": info.email,
        "phone": info.phone,
        "href": href,
    }


def _external_row(person: Any, details: dict[str, Any], href: str) -> dict[str, Any]:
    return {
        "number": person.role,
        "title": person.partner_name,
        # Für noch offene Fenster mit älterer Version
        "status": " · ".join(v for v in (person.email, person.phone) if v),
        "who": person.name,
        "who_oid": None,
        "who_external": True,
        "function": person.function,
        "email": person.email,
        "phone": person.phone,
        "topics": details.get("topics", []),
        "primary": details.get("primary", False),
        "former": details.get("former", False),
        "hours": details.get("hours", ""),
        "href": href,
    }


def _external_details(db: Session, contact_ids: set[int | None]) -> dict[int, dict[str, Any]]:
    """Themen, Hauptkontakt, „früher“ und Zeiten je Kontakt; bewusst ohne Notiz, Mobilnummer
    und Link."""
    from werkbank.modules.budget.contacts import CONTACT_TOPICS
    from werkbank.modules.budget.models import BudgetContact

    ids = {i for i in contact_ids if i}
    if not ids:
        return {}
    return {
        contact_id: {
            "topics": [CONTACT_TOPICS[t] for t in topics or [] if t in CONTACT_TOPICS],
            "primary": primary,
            "former": not active,
            "hours": hours,
        }
        for contact_id, topics, primary, active, hours in db.execute(
            select(
                BudgetContact.id,
                BudgetContact.topics,
                BudgetContact.is_primary,
                BudgetContact.active,
                BudgetContact.hours,
            ).where(BudgetContact.id.in_(ids))
        )
    }


def _live_dns(rights: Rights, attrs: dict[str, Any]) -> LiveOut:
    """Einträge einer DNS-Zone mit Stand aus dem letzten Abgleich, gefiltert nach Typ und Name."""
    from werkbank.modules.doku.content import LIVE_DNS_TYPES
    from werkbank.modules.network.models import NetRecord, NetZone
    from werkbank.modules.network.service import status_by_key

    zone_id = int_or_none(attrs.get("zone"))
    zone = rights.db.get(NetZone, zone_id) if zone_id else None
    if zone is None:
        return LiveOut("dns", True, note="Keine Zone gewählt oder die Zone gibt es nicht.")
    stmt = select(NetRecord).where(NetRecord.zone_id == zone.id)
    rtype = attrs.get("rtype")
    if rtype in LIVE_DNS_TYPES:
        stmt = stmt.where(NetRecord.type == rtype)
    query = str(attrs.get("q") or "").strip()[:60]
    if query:
        stmt = stmt.where(NetRecord.name.ilike(_like(query)))
    records = rights.db.scalars(
        stmt.order_by(NetRecord.name != "@", NetRecord.name, NetRecord.type, NetRecord.id)
    ).all()
    status = status_by_key(rights.db)
    parts = [zone.name]
    if rtype in LIVE_DNS_TYPES:
        parts.append(f"Typ {rtype}")
    if query:
        parts.append(f"Name „{query}“")
    href = f"/bestand/netz/dns/{zone.id}"
    return LiveOut(
        "dns",
        True,
        " · ".join(parts),
        [
            {
                "number": record.name,
                "title": record.value[:300],
                "status": _record_state(record, zone, status)
                if record.active
                else DNS_STATUS["inaktiv"],
                "state": _record_key(record, zone, status) if record.active else "inaktiv",
                "who": record.type,
                "href": f"{href}?auswahl={record.id}",
            }
            for record in records[:LIVE_ROWS]
        ],
        note=f"{len(records) - LIVE_ROWS} weitere in der Zone" if len(records) > LIVE_ROWS else "",
        total=len(records),
        href=href,
    )


def live_options(rights: Rights) -> dict[str, Any]:
    """Auswahl für die Einstellungen der Live-Bausteine, je nach Rechten."""
    from werkbank.modules.inventory.models import (
        InventoryFloor,
        InventoryKind,
        InventoryRoom,
        InventorySection,
        InventorySite,
    )
    from werkbank.modules.projects.models import Project
    from werkbank.modules.tickets.models import TicketArea

    db = rights.db
    result: dict[str, Any] = {
        "areas": [],
        "floors": [],
        "kinds": [],
        "projects": [],
        "subjects": [],
        "zones": [],
    }
    if rights.ticket_areas:
        result["areas"] = [
            {"id": i, "name": n}
            for i, n in db.execute(
                select(TicketArea.id, TicketArea.name)
                .where(TicketArea.id.in_(rights.ticket_areas))
                .order_by(TicketArea.name)
            )
        ]
    if rights.inventory:
        rooms: dict[int, list[dict[str, Any]]] = {}
        for room_id, floor_id, name in db.execute(
            select(InventoryRoom.id, InventoryRoom.floor_id, InventoryRoom.name).order_by(
                InventoryRoom.name
            )
        ):
            rooms.setdefault(floor_id, []).append({"id": room_id, "name": name})
        result["floors"] = [
            {"id": fid, "name": SEP.join((site, section, floor)), "rooms": rooms.get(fid, [])}
            for fid, floor, section, site in db.execute(
                select(
                    InventoryFloor.id,
                    InventoryFloor.name,
                    InventorySection.name,
                    InventorySite.name,
                )
                .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
                .join(InventorySite, InventorySite.id == InventorySection.site_id)
                .order_by(InventorySite.name, InventorySection.name, InventoryFloor.name)
            )
        ]
        result["kinds"] = [
            {"id": i, "name": n}
            for i, n in db.execute(
                select(InventoryKind.id, InventoryKind.name).order_by(InventoryKind.name)
            )
        ]
    if rights.projects:
        result["projects"] = [
            {"id": i, "name": n}
            for i, n in db.execute(select(Project.id, Project.name).order_by(Project.name))
            if i in rights.project_ids
        ]
    if rights.netz:
        from werkbank.modules.network.models import NetZone

        result["zones"] = [
            {"id": i, "name": n}
            for i, n in db.execute(select(NetZone.id, NetZone.name).order_by(NetZone.name))
        ]
    if rights.allowed("zustaendigkeiten"):
        from werkbank.modules.responsibilities.models import Drive, Subject, Team
        from werkbank.modules.software.models import Software

        labels = {"software": "Software", "laufwerk": "Laufwerk", "team": "Team"}
        result["subjects"] = sorted(
            (
                {"id": i, "name": f"{labels[k]}: {n}"}
                for i, k, n in db.execute(
                    select(
                        Subject.id,
                        Subject.kind,
                        func.coalesce(Software.name, Drive.name, Team.name),
                    )
                    .outerjoin(Software, Software.id == Subject.software_id)
                    .outerjoin(Drive, Drive.id == Subject.drive_id)
                    .outerjoin(Team, Team.id == Subject.team_id)
                )
            ),
            key=lambda entry: str(entry["name"]).casefold(),
        )
    from werkbank.modules.doku.live_racks import live_choices
    from werkbank.modules.doku.live_software import software_choices

    return {**result, **live_choices(rights), "software": software_choices(rights)}


# --- Rückverweise --------------------------------------------------------------------------


def referencing_pages(
    db: Session, kind: str, ref_id: str, *, with_responsibilities: bool = True
) -> list[uuid.UUID]:
    """Seiten (nicht im Papierkorb), die auf das Objekt verweisen; ein Projekt auch über den
    Live-Baustein „Projektstand“, ein Eintrag der Zuständigkeiten (auch über seine Software)
    über den Live-Baustein „Ansprechpartner“, aber nur mit `with_responsibilities` (sonst
    verriete die Liste Personen ohne Recht, ob es einen Eintrag gibt), eine Software auch über
    die „Softwarekarte“. Rechte prüft der Aufrufer."""
    from werkbank.modules.doku.models import DokuPage

    if kind not in RESOLVERS or not valid_ref_id(ref_id):
        return []
    path = '$.** ? (@.type == "werkbankRef" && @.attrs.kind == $kind && @.attrs.id == $id)'
    variables: dict[str, Any] = {"kind": kind, "id": ref_id}
    exists = func.jsonb_path_exists(
        DokuPage.content, cast(literal(path), JSONPATH), literal(variables, type_=JSONB)
    )
    cond: Any = exists
    if kind == "projekt":
        live = (
            '$.** ? (@.type == "liveBlock" && @.attrs.kind == "projekt" && @.attrs.project == $n)'
        )
        cond = or_(
            exists,
            func.jsonb_path_exists(
                DokuPage.content,
                cast(literal(live), JSONPATH),
                literal({"n": int(ref_id)}, type_=JSONB),
            ),
        )
    if kind == "zone":
        live = '$.** ? (@.type == "liveBlock" && @.attrs.kind == "dns" && @.attrs.zone == $n)'
        cond = or_(
            cond,
            func.jsonb_path_exists(
                DokuPage.content,
                cast(literal(live), JSONPATH),
                literal({"n": int(ref_id)}, type_=JSONB),
            ),
        )
    subject_id: int | None = None
    if with_responsibilities and kind in ("laufwerk", "team"):
        subject_id = int(ref_id)
    elif with_responsibilities and kind == "software":
        from werkbank.modules.responsibilities.models import Subject

        subject_id = db.scalar(select(Subject.id).where(Subject.software_id == int(ref_id)))
    if subject_id is not None:
        # Live-Baustein „Zuständigkeiten“ für diesen Eintrag
        live_path = (
            '$.** ? (@.type == "liveBlock" && @.attrs.kind == "zustaendigkeiten"'
            " && @.attrs.subject == $n)"
        )
        cond = or_(
            cond,
            func.jsonb_path_exists(
                DokuPage.content,
                cast(literal(live_path), JSONPATH),
                literal({"n": subject_id}, type_=JSONB),
            ),
        )
    if kind == "software":
        live = (
            '$.** ? (@.type == "liveBlock" && @.attrs.kind == "softwarekarte"'
            " && @.attrs.software == $n)"
        )
        cond = or_(
            cond,
            func.jsonb_path_exists(
                DokuPage.content,
                cast(literal(live), JSONPATH),
                literal({"n": int(ref_id)}, type_=JSONB),
            ),
        )
        # Eine Software zählt auch die Verweise auf ihre Bestandteile mit
        from werkbank.modules.software.models import SoftwareComponent

        part_ids = [
            str(i)
            for i in db.scalars(
                select(SoftwareComponent.id).where(SoftwareComponent.software_id == int(ref_id))
            )
        ]
        for part_id in part_ids:
            cond = or_(
                cond,
                func.jsonb_path_exists(
                    DokuPage.content,
                    cast(literal(path), JSONPATH),
                    literal({"kind": "bestandteil", "id": part_id}, type_=JSONB),
                ),
            )
    return list(
        db.scalars(
            select(DokuPage.id)
            .where(DokuPage.deleted_at.is_(None), cond)
            .order_by(DokuPage.updated_at.desc())
            .limit(200)
        )
    )
