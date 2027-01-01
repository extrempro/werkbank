"""Globale Suche in den übrigen Bereichen: Treffer, Links und Rechte je Art."""

from collections.abc import Iterator
from datetime import date
from typing import Any

import pytest
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.test_doku import client_for, oid_of
from tests.test_search_areas import ask
from werkbank.core.sessions import now_utc
from werkbank.db import Base
from werkbank.modules.budget.models import (
    BudgetAccount,
    BudgetContract,
    BudgetInvoice,
    BudgetInvoiceLine,
    BudgetItem,
    BudgetPartner,
)
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryEntry,
    InventoryEntryTask,
    InventoryExit,
    InventoryExitPart,
    InventoryHardware,
    InventoryIssue,
    InventoryIssueItem,
    InventoryKind,
    InventoryLoan,
    InventoryLoanItem,
    InventoryPosition,
    InventoryReturn,
    InventoryReturnItem,
)
from werkbank.modules.licensing.models import LicAccount, LicPackage, LicQuota, LicQuotaMember
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgSnapshot
from werkbank.modules.monitoring.netbird.models import NbArea, NbAreaGrant, NbState
from werkbank.modules.monitoring.zabbix.models import ZbxArea, ZbxAreaGrant, ZbxHost
from werkbank.modules.projects.models import Project, ProjectMeeting, ProjectMember, ProjectTask
from werkbank.modules.responsibilities.models import Drive, Subject
from werkbank.modules.tenant.models import TenantCredential, TenantLicense
from werkbank.modules.tickets.models import Ticket, TicketArea, TicketAreaGrant

WORD = "quittenbaum"
PERSON = f"Pia {WORD.capitalize()}"
GUID = "00000000-0000-4000-8000-00000000000"
FG_CONFIG = {
    "policies": [
        {
            "id": 7,
            "name": f"{WORD} raus",
            "srcaddr": [f"{WORD}-netz"],
            "dstaddr": ["all"],
            "service": [f"{WORD}-dienst"],
        }
    ],
    "addresses": [
        {"name": f"{WORD}-netz", "type": "ipmask", "value": "10.99.0.0/24"},
    ],
    "services": [{"name": f"{WORD}-dienst", "protocol": "TCP/UDP/SCTP", "tcp": ["8123"]}],
}
NB_DATA = {
    "users": [{"id": "u1", "name": PERSON}],
    "groups": [],
    "peers": [{"id": "p1", "name": "notebook-1", "user_id": "u1", "ip": "100.64.0.9"}],
    "networks": [
        {
            "id": "n1",
            "name": f"{WORD}-büro",
            "resources": [{"id": "r1", "address": "10.98.0.0/24", "enabled": True}],
        }
    ],
    "services": [
        {"id": "s1", "name": "x", "domain": f"{WORD}.example.com", "enabled": True, "targets": []}
    ],
    "policies": [{"id": "o1", "name": f"{WORD}-regel", "rules": []}],
}


class Rows:
    """Legt Zeilen an und räumt sie in umgekehrter Reihenfolge wieder weg."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.made: list[tuple[type[Base], Any]] = []

    def add[T: Base](self, row: T) -> T:
        self.db.add(row)
        self.db.flush()
        key = row.__mapper__.primary_key_from_instance(row)
        self.made.append((type(row), key[0]))
        return row

    def clean(self) -> None:
        self.db.rollback()
        for model, key in reversed(self.made):
            column = model.__mapper__.primary_key[0]
            self.db.execute(delete(model).where(column == key))
        self.db.commit()


def _budget(rows: Rows) -> None:
    partner = rows.add(BudgetPartner(name=f"{WORD} GmbH", customer_number="KD-77"))
    account = rows.add(BudgetAccount(number="4711", name=f"{WORD} Wartung", kind="laufend"))
    item = rows.add(
        BudgetItem(
            account_id=account.id,
            name="Pflege Fachverfahren",
            start_year=2026,
            number_year=2026,
            number_seq=9911,
        )
    )
    rows.add(
        BudgetContract(
            title="Wartungsvertrag",
            number="WV-88",
            partner_id=partner.id,
            starts_on=date(2026, 1, 1),
            net_cents=100,
            amount_cents=119,
            interval="jaehrlich",
        )
    )
    invoice = rows.add(
        BudgetInvoice(
            invoicer_id=partner.id,
            number="RE-5",
            internal_number="IN-2026-5",
            invoice_date=date(2026, 5, 4),
            net_cents=100,
            gross_cents=119,
            status="gebucht",
        )
    )
    rows.add(
        BudgetInvoiceLine(
            invoice_id=invoice.id,
            position=0,
            item_id=item.id,
            net_cents=100,
            tax_rate_bp=1900,
            gross_cents=119,
            description="Hotline zeisig",
        )
    )


def _processes(rows: Rows) -> InventoryPosition:
    kind = rows.db.scalars(select(InventoryKind)).first()
    if kind is None:
        kind = rows.add(InventoryKind(name="Notebook"))
    device = rows.add(InventoryHardware(kind_id=kind.id, name="Notebook 9", serial="SN-ZEISIG"))
    position = rows.add(
        InventoryPosition(number="ST-Q1", name="Sachbearbeitung", person_name=PERSON)
    )
    person: dict[str, Any] = {"person_oid": f"{GUID}1", "person_name": PERSON}
    issue = rows.add(
        InventoryIssue(
            number="AU-Q1",
            position_id=position.id,
            reason="neu",
            confirm_method="link",
            state="uebergeben",
            **person,
        )
    )
    rows.add(InventoryIssueItem(issue_id=issue.id, hardware_id=device.id, active=False))
    loan = rows.add(
        InventoryLoan(
            number="VL-Q1", issued_on=date(2026, 5, 1), due_on=date(2026, 5, 9), note="", **person
        )
    )
    rows.add(
        InventoryLoanItem(loan_id=loan.id, hardware_id=device.id, returned_on=date(2026, 5, 2))
    )
    back = rows.add(
        InventoryReturn(number="RG-Q1", reason="manuell", state="abgeschlossen", **person)
    )
    rows.add(InventoryReturnItem(return_id=back.id, hardware_id=device.id, state="lager"))
    entry = rows.add(
        InventoryEntry(
            first_name="Pia", last_name=WORD.capitalize(), first_day=date(2026, 6, 1), state="offen"
        )
    )
    rows.add(InventoryEntryTask(entry_id=entry.id, kind="software", title="x", area="software"))
    rows.add(
        InventoryExit(
            reason="deaktiviert",
            since=now_utc(),
            state="kein_austritt",
            parts=[InventoryExitPart(kind="geraete", done_at=now_utc())],
            **{**person, "person_oid": f"{GUID}2"},
        )
    )
    return position


def _licensing(rows: Rows) -> None:
    department = rows.add(InventoryDepartment(name=f"{WORD} Abteilung"))
    package = rows.add(LicPackage(name=f"{WORD} Basis", group_oid=f"{GUID}3", group_name="G-1"))
    quota = rows.add(
        LicQuota(department_id=department.id, name="Aushilfen", package_id=package.id, amount=2)
    )
    rows.add(LicQuotaMember(quota_id=quota.id, person_oid=f"{GUID}4", person_name=PERSON))
    rows.add(LicAccount(oid=f"{GUID}5", name=f"svc {WORD}", upn=f"svc-{WORD}@example.com"))
    rows.add(TenantLicense(sku_id=f"{WORD}-sku", part_number=f"{WORD}_PLAN", total=5, consumed=2))
    rows.add(
        TenantCredential(
            owner_kind="app",
            owner_id=f"{WORD}-app",
            owner_name=f"{WORD} Anwendung",
            kind="secret",
            key_id="k1",
        )
    )


def _monitoring(rows: Rows) -> None:
    for model in (ZbxAreaGrant, ZbxArea, NbAreaGrant, NbArea, NbState):
        rows.db.execute(delete(model))
    rows.add(
        ZbxHost(
            hostid="990001",
            host="srv-q",
            name=f"srv-{WORD}",
            interfaces=[{"address": "10.99.0.5"}],
            groups=[{"id": "77", "name": "Server"}],
        )
    )
    rows.add(NbState(id=1, fetched_at=now_utc(), data=NB_DATA))
    device = rows.add(
        FgDevice(name=f"fw-{WORD}", url="https://fw.example.com", token_encrypted="x")  # noqa: S106
    )
    rows.add(
        FgSnapshot(
            device_id=device.id, taken_at=now_utc(), seen_at=now_utc(), digest="d", data=FG_CONFIG
        )
    )


@pytest.fixture
def world(db_session: Session) -> Iterator[Rows]:
    rows = Rows(db_session)
    _budget(rows)
    _processes(rows)
    _licensing(rows)
    _monitoring(rows)
    drive = rows.add(Drive(name=f"{WORD} Ablage", path="\\\\nas.example.com\\ablage"))
    rows.add(Subject(kind="laufwerk", drive_id=drive.id))
    area = rows.add(TicketArea(name=f"Service {WORD}"))
    other = rows.add(TicketArea(name="Service zwei"))
    for number, target in ((991001, area), (991002, other)):
        rows.add(
            Ticket(
                number=number,
                area_id=target.id,
                subject=f"Drucker {WORD}",
                reporter_name="Max Melder",
                channel="mail",
            )
        )
    rows.add(
        TicketAreaGrant(
            area_id=area.id, role="edit", kind="person", oid=oid_of("Tim Ticket"), name="Tim"
        )
    )
    db_session.commit()
    yield rows
    rows.clean()


def found(roles: list[str], query: str = WORD, name: str = "Ina Beispiel") -> dict[str, list[str]]:
    """Art → Links der Treffer, die nicht aus älteren Zeilen anderer Tests stammen."""
    result: dict[str, list[str]] = {}
    data = ask(client_for(name, roles), query)
    assert data["incomplete"] is False
    for hit in data["hits"]:
        result.setdefault(hit["kind"], []).append(hit["link"])
    return result


@pytest.mark.db
@pytest.mark.parametrize(
    ("roles", "kinds"),
    [
        (["Budget.Reader"], {"Vertrag", "Rechnung", "Partner", "Konto"}),
        # Der Eintritt hat nur eine Aufgabe der Software, der Austritt nur einen Teil des Bestands
        (
            ["Bestand.Reader"],
            {"Abteilung", "Stelle", "Zuständigkeit", "Ausgabe", "Rückgabe", "Verleih", "Austritt"},
        ),
        (["Software.Reader"], {"Zuständigkeit", "Eintritt"}),
        (
            ["Lizenzen.Leser"],
            {"Lizenzpaket", "Kontingent", "Stelle", "Konto ohne Stelle", "Gekaufte Lizenz"},
        ),
        (["Tenant.Reader"], {"Zugangsdaten"}),
        (["Monitoring.Reader"], {"Host"}),
        (["NetBird.Reader"], {"Peer", "Netz", "Dienst", "Richtlinie"}),
        (["FortiGate.Reader"], {"Policy", "Adresse", "Dienst"}),
        # Reine Berichte, fremde Rollen und Tickets ohne Bereich: nichts
        (["Monitoring.Berichte"], set()),
        (["Tickets.Nutzer"], set()),
        (["Projekte.Reader", "Racks.Reader", "Netz.Reader", "Evergreen.Reader"], set()),
    ],
)
def test_each_role_finds_only_its_area(world: Rows, roles: list[str], kinds: set[str]) -> None:
    assert set(found(roles)) == kinds


@pytest.mark.db
def test_links_and_fields(world: Rows) -> None:
    ids = {model.__name__: key for model, key in world.made}
    budget = ["Budget.Reader"]
    assert found(budget, "WV-88")["Vertrag"] == [f"/budget/vertraege/{ids['BudgetContract']}"]
    assert found(budget, "zeisig") == {"Rechnung": [f"/budget/rechnungen/{ids['BudgetInvoice']}"]}
    assert "Rechnung" in found(budget, "IN-2026-5")
    assert found(budget, "KD-77") == {"Partner": [f"/budget/partner/{ids['BudgetPartner']}"]}
    assert found(budget, "4711")["Konto"] == [f"/budget/konten?auswahl={ids['BudgetAccount']}"]
    # Vorgänge auch über das Gerät, in Kombination mit der Person
    stock = found(["Bestand.Reader"], f"zeisig {WORD}")
    assert stock == {
        "Ausgabe": [f"/bestand/ausgaben/{ids['InventoryIssue']}"],
        "Rückgabe": [f"/bestand/rueckgaben/{ids['InventoryReturn']}"],
        "Verleih": [f"/bestand/verleih/{ids['InventoryLoan']}"],
    }
    entry = f"/bestand/eintritte?auswahl={ids['InventoryEntry']}"
    assert found(["Software.Reader"], f"{WORD} pia")["Eintritt"] == [entry]
    assert found(["Bestand.Reader"], "nas.example.com ablage")["Zuständigkeit"] == [
        f"/bestand/zustaendigkeiten?auswahl={ids['Subject']}"
    ]


@pytest.mark.db
def test_position_appears_once_with_both_roles(world: Rows) -> None:
    links = found(["Bestand.Reader", "Lizenzen.Leser"], PERSON)["Stelle"]
    assert len(links) == 1
    assert links[0].startswith("/bestand/stellen/")


@pytest.mark.db
def test_tickets_only_in_own_areas(world: Rows) -> None:
    roles = ["Tickets.Nutzer"]
    own = ["/tickets/991001"]
    for query in (WORD, "991001", "T-991001", "drucker melder"):
        assert found(roles, query, "Tim Ticket") == {"Ticket": own}, query
    assert found(roles, "991002", "Tim Ticket") == {}
    # Die Verwaltung der Tickets gibt allein keinen Zugriff, und ohne Stufe zählt der Bereich nicht
    assert "Ticket" not in found(["Tickets.Verwaltung"])
    assert found(["Racks.Reader"], WORD, "Tim Ticket") == {}


@pytest.mark.db
def test_monitoring_areas_limit_hosts_and_peers(world: Rows) -> None:
    """Sobald es Bereiche gibt, sieht ohne Freigabe niemand mehr etwas."""
    world.add(ZbxArea(name=f"Anderer {WORD}", groups=[]))
    world.add(NbArea(name=f"Anderer {WORD}", groups=[]))
    world.db.commit()
    assert found(["Monitoring.Reader"]) == {}
    assert found(["NetBird.Reader"]) == {}
    assert set(found(["Monitoring.Reader", "Monitoring.Admin"])) == {"Host"}


@pytest.mark.db
def test_fortigate_understands_addresses_and_ports(world: Rows) -> None:
    roles = ["FortiGate.Reader"]
    hit = found(roles, "10.99.0.77")
    assert set(hit) == {"Policy", "Adresse"}
    assert hit["Policy"][0].endswith(f"&q=%237&auswahl=fw-{WORD}%3A7")
    assert "Dienst" in found(roles, "8123")


@pytest.mark.db
def test_feedback_own_or_all(world: Rows) -> None:
    writer = client_for("Rita Rueck", ["Racks.Reader"])
    sent = writer.post(
        "/api/feedback",
        json={"kind": "idee", "text": f"Bitte {WORD} größer anzeigen", "page": "/start"},
    )
    assert sent.status_code in (200, 201), sent.text
    assert found(["Racks.Reader"], WORD, "Rita Rueck") == {"Rückmeldung": ["/konto/rueckmeldungen"]}
    assert found(["Racks.Reader"]) == {}
    admin = found(["Werkbank.Admin"], "größer rita")["Rückmeldung"]
    assert admin[0].startswith("/verwaltung/rueckmeldungen/")


@pytest.mark.db
def test_inactive_rows_of_tenant_stay_hidden(world: Rows) -> None:
    world.db.execute(update(TenantCredential).values(active=False))
    world.db.commit()
    assert found(["Tenant.Reader"]) == {}


@pytest.mark.db
def test_project_parts_need_their_right(world: Rows) -> None:
    project = world.add(Project(name="Umzug", members_only=True, modules=["aufgaben", "jour_fixe"]))
    world.add(ProjectTask(project_id=project.id, text=f"{WORD} pflanzen", owner="Max"))
    world.add(
        ProjectMeeting(
            project_id=project.id, title="Woche 3", body=f"Der {WORD}", held_on=date(2026, 5, 4)
        )
    )
    member = ProjectMember(
        project_id=project.id, oid=oid_of("Paula Projekt"), name="Paula", role="lesen"
    )
    world.db.add(member)
    world.db.commit()
    roles, link = ["Projekte.Reader"], [f"/projekte/{project.id}"]
    assert found(roles) == {}
    both = {"Projektaufgabe": link, "Jour fixe": link}
    assert found(roles, WORD, "Paula Projekt") == both
    # Das Recht für einen Teil fehlt, danach ist der Teil im Projekt ausgeschaltet
    member.rights = {"jour_fixe": "none"}
    world.db.commit()
    assert found(roles, WORD, "Paula Projekt") == {"Projektaufgabe": link}
    project.modules = []
    world.db.commit()
    assert found(roles, WORD, "Paula Projekt") == {}
