"""Berechtigungen der Werkbank: je Person und Bereich eine Stufe (docs/spec.md, Kapitel 4 und 6.1a).

Wer sich anmelden darf und wer in die Verwaltung darf, entscheiden zwei Gruppen in Entra
(Objekt-IDs in der Konfiguration, geprüft bei der Anmeldung über Graph). Was jemand in den
Bereichen darf, steht in der Datenbank und wird in der Verwaltung gepflegt. Intern bleiben die
bekannten Rollen (core/roles.py) die Bausteine: Jede Stufe steht für eine feste Menge Rollen,
und alle Prüfungen im Code fragen weiterhin nach Rollen.

Die Rollen gelten bei jeder Anfrage aus der Datenbank (load_session), Änderungen wirken sofort.
"""

from collections.abc import Iterable
from dataclasses import dataclass

from werkbank.core.models import User
from werkbank.core.roles import Role, filter_known_roles


@dataclass(frozen=True)
class Level:
    label: str
    roles: frozenset[str]
    # Was die Stufe darf, in ein bis zwei Sätzen („du“, ohne Rollennamen); steht in der
    # Verwaltung unter der Auswahl
    text: str = ""


@dataclass(frozen=True)
class Area:
    key: str
    name: str
    hint: str
    levels: tuple[Level, ...]


NO_ACCESS = "Der Bereich ist nicht zu sehen."


def _levels(*entries: tuple[str, Iterable[str], str]) -> tuple[Level, ...]:
    return (
        Level("Kein Zugriff", frozenset(), NO_ACCESS),
        *(Level(label, frozenset(roles), text) for label, roles, text in entries),
    )


# Reihenfolge wie in der Bereichsleiste. Höhere Stufen schließen die niedrigeren ein.
AREAS: tuple[Area, ...] = (
    Area(
        "tickets",
        "Tickets",
        "Nutzen: Tickets der eigenen Bereiche. Verwalten: Bereiche und Postfächer einrichten.",
        _levels(
            (
                "Nutzen",
                [Role.TICKETS_USER],
                "Öffnet den Bereich. Welche Tickets du siehst und bearbeitest, regelt deine "
                "Rolle je Ticket-Bereich (Bearbeiten oder Bereichsverwaltung); ohne sie siehst "
                "du keine Tickets.",
            ),
            (
                "Verwalten",
                [Role.TICKETS_USER, Role.TICKETS_MANAGER],
                "Zusätzlich legst du Ticket-Bereiche an, änderst Name und Postfach und vergibst "
                "die Bereichsverwaltung. Tickets siehst du dadurch nicht automatisch.",
            ),
        ),
    ),
    Area(
        "doku",
        "Dokumentation",
        "Nutzen: Seiten der eigenen Arbeitsbereiche. Verwalten: Arbeitsbereiche, Papierkorb.",
        _levels(
            (
                "Nutzen",
                [Role.DOKU_USER],
                "Öffnet die Dokumentation. Welche Seiten du siehst und änderst, regeln deine "
                "Arbeitsbereiche und die Rechte einzelner Seiten.",
            ),
            (
                "Verwalten",
                [Role.DOKU_USER, Role.DOKU_ADMIN],
                "Zusätzlich legst du Arbeitsbereiche an, ordnest Personen zu, archivierst und "
                "leerst den Papierkorb. Inhalte siehst du nur, wo du Mitglied bist.",
            ),
        ),
    ),
    Area(
        "bestand",
        "IT-Bestand",
        "Hardware, Stammdaten und Vorgänge ansehen oder pflegen.",
        _levels(
            (
                "Lesen",
                [Role.INVENTORY_READER],
                "Du siehst Hardware mit Verlauf, Standorte, Stammdaten und Vorgänge, änderst aber "
                "nichts.",
            ),
            (
                "Bearbeiten",
                [Role.INVENTORY_READER, Role.INVENTORY_EDITOR],
                "Zusätzlich erfasst und änderst du Hardware, setzt Inventurnummern, musterst "
                "aus und pflegst Stammdaten und Vorgänge. Räume und Grundrisse ändert, wer "
                "„Standorte“ verwalten darf.",
            ),
        ),
    ),
    Area(
        "standorte",
        "Standorte",
        "Lesen: alle Etagen mit Grundriss, ohne Arbeitsplätze, Personen und Geräte. Verwalten: "
        "zusätzlich Standorte, Etagen, Grundrisse und Räume pflegen. Gilt für alle Standorte.",
        _levels(
            (
                "Lesen",
                [Role.LOCATIONS_READER],
                "Du siehst alle Standorte mit Grundriss. Bei Büros steht nur die Raumnummer; "
                "Nutzung, Arbeitsplätze, Personen und Geräte siehst du nicht.",
            ),
            (
                "Verwalten",
                [Role.LOCATIONS_READER, Role.LOCATIONS_ADMIN],
                "Zusätzlich legst du Städte, Standorte, Etagen, Grundrisse und Räume an, änderst "
                "und löschst sie, an allen Standorten. Namen und Nutzung siehst du dafür bei "
                "allen Räumen.",
            ),
        ),
    ),
    Area(
        "software",
        "Software",
        "Lesen: Software mit Lizenzen, Verträgen, Nutzern und Abgleich ansehen. Verwalten: "
        "zusätzlich anlegen, ändern, Nutzerlisten pflegen und außer Betrieb nehmen.",
        _levels(
            (
                "Lesen",
                [Role.SOFTWARE_READER],
                "Du siehst Software mit Lizenzen, Verträgen, Nutzern und Abgleich, änderst aber "
                "nichts.",
            ),
            (
                "Verwalten",
                [Role.SOFTWARE_READER, Role.SOFTWARE_MANAGER],
                "Zusätzlich legst du Software an, änderst sie, pflegst Nutzerlisten und nimmst "
                "Software außer Betrieb.",
            ),
        ),
    ),
    Area(
        "netz",
        "Netz",
        "Lesen: DNS, öffentliche IPs und interne Netze ansehen, dazu die internen Netze "
        "freigegebener Bereiche pflegen. Pflegen: zusätzlich DNS und öffentliche IPs. Verwalten: "
        "alle internen Netze und ihre Bereiche.",
        _levels(
            (
                "Lesen",
                [Role.NETZ_READER],
                "Du siehst DNS-Zonen, den DNS-Abgleich, öffentliche IPs und alle internen Netze. "
                "Interne Netze änderst du nur in Bereichen, die für dich freigegeben sind.",
            ),
            (
                "Pflegen",
                [Role.NETZ_READER, Role.NETZ_EDITOR],
                "Zusätzlich pflegst du Zonen, Einträge und öffentliche IPs, liest Zonendateien "
                "ein und entscheidest Abweichungen des Abgleichs. Interne Netze pflegst du ganz, "
                "solange es keine Bereiche gibt, danach nur in deinen.",
            ),
            (
                "Verwalten",
                [Role.NETZ_READER, Role.NETZ_EDITOR, Role.NETZ_ADMIN],
                "Zusätzlich pflegst du alle internen Netze, legst ihre Bereiche an und gibst sie "
                "Personen oder Profilen frei.",
            ),
        ),
    ),
    Area(
        "racks",
        "Racks & Kabel",
        "Lesen: Racks, Geräte und Anschlüsse ansehen, dazu die Einträge freigegebener Bereiche "
        "pflegen. Pflegen: alle Einträge, solange es keine Bereiche gibt. Verwalten: immer alle.",
        _levels(
            (
                "Lesen",
                [Role.RACKS_READER],
                "Du siehst Racks, Geräte und Anschlüsse, dazu alle Standorte mit Grundriss, ohne "
                "Arbeitsplätze und Personen. Ändern kannst du nur, was zu Bereichen gehört, die "
                "für dich freigegeben sind (gemeinsam mit „Netz“).",
            ),
            (
                "Pflegen",
                [Role.RACKS_READER, Role.RACKS_EDITOR],
                "Zusätzlich legst du Racks und Geräte an und baust um, solange es keine Bereiche "
                "gibt, danach nur in deinen.",
            ),
            (
                "Verwalten",
                [Role.RACKS_READER, Role.RACKS_EDITOR, Role.RACKS_ADMIN],
                "Zusätzlich pflegst du alle Racks und Geräte, änderst Modelle und legst eigene "
                "Felder für Geräte an.",
            ),
        ),
    ),
    Area(
        "geraete",
        "Gerätezuordnung",
        "Neue Windows-Geräte per QR-Code scannen, zur Freigabe senden und freigeben.",
        _levels(
            (
                "Nutzen",
                [Role.DEVICES_ASSOCIATION],
                "Du scannst neue Windows-Geräte per QR-Code, schickst sie zur Freigabe oder "
                "verwirfst sie. Freigeben kannst du mit einem verbundenen Admin-Konto.",
            )
        ),
    ),
    Area(
        "projekte",
        "IT-Projekte",
        "Lesen und Bearbeiten: Projekte, in denen du Mitglied bist oder die für alle offen "
        "sind; Bearbeiten legt zusätzlich Projekte an. Verwalten: alle Projekte.",
        _levels(
            (
                "Lesen",
                [Role.PROJECTS_READER],
                "Du siehst Projekte, in denen du Mitglied bist, und offene Projekte. Was du "
                "darin tun darfst, regeln die Rechte im Projekt.",
            ),
            (
                "Bearbeiten",
                [Role.PROJECTS_READER, Role.PROJECTS_EDITOR],
                "Zusätzlich legst du neue Projekte an und leitest sie. In offenen Projekten "
                "arbeitest du mit.",
            ),
            (
                "Verwalten",
                [Role.PROJECTS_READER, Role.PROJECTS_EDITOR, Role.PROJECTS_ADMIN],
                "Du siehst und verwaltest alle Projekte, auch die nur für Mitglieder.",
            ),
        ),
    ),
    Area(
        "budget",
        "IT-Budget",
        "Verwalten: zusätzlich Rechnungen buchen und Einstellungen festlegen.",
        _levels(
            (
                "Lesen",
                [Role.BUDGET_READER],
                "Du siehst Budget, Posten, Verträge und Rechnungen, änderst aber nichts, zum "
                "Beispiel für Geschäftsführung oder Controlling.",
            ),
            (
                "Bearbeiten",
                [Role.BUDGET_READER, Role.BUDGET_EDITOR],
                "Zusätzlich pflegst du Konten, Budgetposten, Verträge, Partner und Rechnungen. "
                "Buchen darfst du nicht.",
            ),
            (
                "Verwalten",
                [Role.BUDGET_READER, Role.BUDGET_EDITOR, Role.BUDGET_MANAGER],
                "Zusätzlich buchst du Rechnungen, legst Partner zusammen und legst die "
                "Einstellungen des Budgets fest.",
            ),
        ),
    ),
    Area(
        "monitoring",
        "IT-Monitoring",
        "Nutzen: Zabbix nur in den freigegebenen Monitoring-Bereichen. "
        "Verwalten: alle Bereiche, pflegt die Bereiche.",
        _levels(
            (
                "Nutzen",
                [Role.MONITORING_READER],
                "Du siehst in Zabbix nur die Monitoring-Bereiche, die unter Zabbix \u203a Bereiche "
                "für dich freigegeben sind. Solange es keine Bereiche gibt, siehst du alles.",
            ),
            (
                "Verwalten",
                [Role.MONITORING_READER, Role.MONITORING_ADMIN],
                "Du siehst alle Hosts, pflegst die Monitoring-Bereiche und ordnest Geräte dem "
                "IT-Bestand zu.",
            ),
        ),
    ),
    Area(
        "fortigate",
        "FortiGate",
        "Lesen: Policies, Adressen und Dienste der Firewalls. Bearbeiten: zusätzlich abrufen "
        "und über Befunde und Regelwerk entscheiden.",
        _levels(
            (
                "Lesen",
                [Role.FORTIGATE_READER],
                "Du siehst Policies, Adressen und Dienste der Firewalls mit ihren Befunden.",
            ),
            (
                "Bearbeiten",
                [Role.FORTIGATE_READER, Role.FORTIGATE_EDITOR],
                "Zusätzlich rufst du die Firewalls neu ab, begründest Ausnahmen und verteilst die "
                "offenen Punkte im Regelwerk.",
            ),
        ),
    ),
    Area(
        "netbird",
        "NetBird",
        "Nutzen: Peers, Netze, Dienste und Richtlinien nur in den freigegebenen "
        "NetBird-Bereichen (personenbezogen), Bestätigen je Bereich. Verwalten: alle Bereiche, "
        "bestätigt alles und pflegt die Bereiche.",
        _levels(
            (
                "Nutzen",
                [Role.NETBIRD_READER],
                "Du siehst Peers, Netze, Dienste und Richtlinien nur in den NetBird-Bereichen, "
                "die für dich freigegeben sind; dort bestätigst du Änderungen, wenn der Bereich "
                "es erlaubt. Solange es keine Bereiche gibt, siehst du alles.",
            ),
            (
                "Verwalten",
                [Role.NETBIRD_READER, Role.NETBIRD_APPROVER, Role.NETBIRD_ADMIN],
                "Du siehst alles in NetBird, bestätigst alle Änderungen und pflegst die "
                "NetBird-Bereiche.",
            ),
        ),
    ),
    Area(
        "m365",
        "M365-Einstellungen",
        "Lesen schließt die Tenant-Übersicht ein. Prüfen: Änderungen bewerten, Soll-Werte pflegen.",
        _levels(
            (
                "Lesen",
                [Role.CONFIG_READER, Role.TENANT_READER],
                "Du siehst die M365-Einstellungen mit Verlauf und Änderungen sowie die "
                "Tenant-Übersicht, bewertest aber nichts.",
            ),
            (
                "Prüfen",
                [Role.CONFIG_READER, Role.CONFIG_REVIEWER, Role.TENANT_READER],
                "Zusätzlich bewertest du Änderungen, pflegst Beschreibungen und Begründungen "
                "und setzt Soll-Werte.",
            ),
        ),
    ),
    Area(
        "lizenzen",
        "M365-Lizenzen",
        "Lesen: Lizenzverwaltung (Übersicht, Stellen, Kontingente, Pakete, Abgleich) und gekaufte "
        "Lizenzen ansehen, ohne Änderungen. Verwalten: zusätzlich ändern und importieren sowie "
        "Benutzer, Dienststatus und Nutzung im Tenant, ohne Zertifikate und Secrets.",
        _levels(
            (
                "Lesen",
                [Role.LICENSE_READER],
                "Du siehst die Lizenzverwaltung und gekaufte Lizenzen, änderst aber nichts.",
            ),
            (
                "Verwalten",
                [Role.LICENSE_MANAGER],
                "Du änderst und importierst die Lizenzverwaltung und siehst im Tenant Benutzer, "
                "Dienststatus und Nutzung, ohne Zertifikate und Secrets.",
            ),
        ),
    ),
    Area(
        "evergreen",
        "M365-Nachrichtencenter",
        "Neuerungen aus dem Nachrichtencenter (früher Evergreen): Lesen: mit Bewertung ansehen. "
        "Bearbeiten: bewerten, Steckbrief und Rollout pflegen, abschließen.",
        _levels(
            (
                "Lesen",
                [Role.EVERGREEN_READER],
                "Du siehst Neuerungen aus dem Nachrichtencenter mit Bewertung und Notizen, ohne "
                "Aufgaben und Benachrichtigungen.",
            ),
            (
                "Bearbeiten",
                [Role.EVERGREEN_READER, Role.EVERGREEN_EDITOR],
                "Zusätzlich bewertest du Neuerungen, pflegst Steckbrief und Rollout und "
                "schließt sie ab. Neue Einträge erscheinen bei dir als Aufgabe.",
            ),
        ),
    ),
    Area(
        "tools",
        "IT-Tools",
        "Rechner, Generatoren und Konverter.",
        _levels(
            (
                "Nutzen",
                [Role.TOOLS_USER],
                "Du nutzt Rechner, Generatoren und Konverter. Alles rechnet im Browser; "
                "gespeichert werden nur deine Favoriten und dein Verlauf.",
            )
        ),
    ),
)

AREA_BY_KEY: dict[str, Area] = {area.key: area for area in AREAS}

# Abschnitte der Seite Berechtigungen (Reihenfolge), damit die Bereiche nicht als lange Liste
# stehen. Jeder Bereich gehört zu genau einem Abschnitt.
SECTIONS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("Betrieb", ("tickets", "doku", "projekte", "tools")),
    ("Bestand", ("bestand", "standorte", "software", "netz", "racks", "geraete")),
    ("Netz und Monitoring", ("monitoring", "fortigate", "netbird")),
    ("Microsoft 365", ("m365", "lizenzen", "evergreen")),
    ("Finanzen", ("budget",)),
)
SECTION_OF: dict[str, str] = {key: name for name, keys in SECTIONS for key in keys}
# Diese Rolle vergibt nur die Admin-Gruppe in Entra, nie die Verwaltung
ADMIN_ROLE = Role.WERKBANK_ADMIN.value


def levels_from_roles(roles: Iterable[str]) -> dict[str, int]:
    """Höchste Stufe je Bereich, deren Rollen in den gegebenen Rollen vorkommen.

    Eine Stufe zählt, sobald ihre wichtigste Rolle (die zuletzt hinzukommende) vorhanden ist.
    So wird aus der alten App-Rolle „Budget.Manager“ allein die Stufe „Verwalten“.
    """
    present = set(roles)
    result: dict[str, int] = {}
    for area in AREAS:
        for index in range(len(area.levels) - 1, 0, -1):
            level = area.levels[index]
            lower = area.levels[index - 1].roles if index > 1 else frozenset()
            key_roles = level.roles - lower or level.roles
            if key_roles & present:
                result[area.key] = index
                break
    return result


def roles_from_levels(levels: dict[str, int]) -> list[str]:
    """Rollen zu den Stufen. Unbekannte Bereiche und Stufen außerhalb des Bereichs zählen nicht."""
    roles: set[str] = set()
    for key, index in levels.items():
        area = AREA_BY_KEY.get(key)
        if area is not None and 0 <= index < len(area.levels):
            roles |= area.levels[index].roles
    return sorted(roles)


def normalize(roles: Iterable[str]) -> list[str]:
    """Rollen auf ganze Stufen bringen (ohne die Admin-Rolle)."""
    known = [role for role in filter_known_roles(list(roles)) if role != ADMIN_ROLE]
    return roles_from_levels(levels_from_roles(known))


def effective_roles(user: User) -> list[str]:
    """Rollen, mit denen die Person gerade arbeitet: Bereichsrechte und ggf. die Verwaltung."""
    roles = set(user.permissions or [])
    if user.is_admin:
        roles.add(ADMIN_ROLE)
    return sorted(roles)


def set_permissions(user: User, roles: Iterable[str], *, exact: bool = False) -> None:
    """Speichert die Bereichsrechte und hält last_roles (Benachrichtigungen, Audit) aktuell.

    Normal werden die Rollen auf ganze Stufen gebracht. `exact` übernimmt sie unverändert
    (nur Test-Login, damit Tests einzelne Rollen prüfen können).
    """
    if exact:
        user.permissions = [r for r in filter_known_roles(list(roles)) if r != ADMIN_ROLE]
    else:
        user.permissions = normalize(roles)
    user.last_roles = effective_roles(user)
