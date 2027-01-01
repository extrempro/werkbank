# ruff: noqa: F811  (Fixtures aus test_tickets)
"""Abteilungen: Liste und Seite je Abteilung, Rechte je Teil, Filter der Stellen und Plätze,
offene Tickets."""

from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.inventory_rooms import room_for_tests
from tests.test_inventory_lists import department, position
from tests.test_inventory_staff import BASE, HEADERS, OID, OID_2, device
from tests.test_inventory_staff import db as staff_db  # noqa: F401
from tests.test_m365_api import client_for
from tests.test_tickets import BASE as TICKETS
from tests.test_tickets import areas, new_ticket  # noqa: F401
from tests.test_tickets import client_for as ticket_client
from tests.xlsx_util import sheet_rows
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryHardware,
    InventoryPosition,
    InventoryWorkplace,
    InventoryWorkplacePurpose,
)
from werkbank.modules.licensing.models import (
    LicAccount,
    LicPackage,
    LicPosition,
    LicQuota,
    LicQuotaMember,
)
from werkbank.modules.m365_config.models import CfgSetting, CfgSettingMeta
from werkbank.modules.network.models import NetIpBlock, NetParent, NetSubnet, NetVlan, NetZone
from werkbank.modules.racks.models import Rack, RackDevice
from werkbank.modules.responsibilities.models import (
    Drive,
    Responsibility,
    ResponsibilityRole,
    Subject,
)
from werkbank.modules.software.models import Software, SoftwareQuota, SoftwareUser
from werkbank.modules.tickets.models import Ticket

pytestmark = pytest.mark.db

NETZ_KEYS = ["netze", "uebergeordnet", "vlans", "zonen", "bloecke"]
RACK_KEYS = ["racks", "geraete"]
OPEN_KEYS = ["software", "laufwerke", "teams"]


def _clear(db: Session) -> None:
    db.rollback()
    for statement in (
        delete(NetSubnet).where(NetSubnet.name.like("Abt-%")),
        delete(NetParent).where(NetParent.name.like("Abt-%")),
        delete(NetVlan).where(NetVlan.name.like("Abt-%")),
        delete(NetZone).where(NetZone.name.like("abt-%")),
        delete(NetIpBlock).where(NetIpBlock.label.like("Abt-%")),
        delete(RackDevice).where(RackDevice.name.like("Abt-%")),
        delete(Rack).where(Rack.name.like("Abt-%")),
        delete(Software).where(Software.name.like("Abt-%")),
        delete(Drive).where(Drive.name.like("Abt-%")),
        delete(LicQuota).where(LicQuota.name.like("Abt-%")),
        delete(LicPosition).where(LicPosition.inventory_position_id.is_not(None)),
        delete(LicPackage).where(LicPackage.name.like("Abt-%")),
        delete(LicAccount).where(LicAccount.name.like("Abt-%")),
        delete(CfgSetting).where(CfgSetting.path.like("abt/%")),
        delete(InventoryHardware),
        delete(InventoryWorkplace),
        delete(InventoryWorkplacePurpose).where(InventoryWorkplacePurpose.name.like("Abt-%")),
    ):
        db.execute(statement)
    db.commit()


@pytest.fixture
def db(staff_db: Session) -> Iterator[Session]:
    _clear(staff_db)
    yield staff_db
    _clear(staff_db)


def _workplace(client: Any, db: Session, **extra: Any) -> int:
    answer = client.post(
        f"{BASE}/workplaces", json={"room_id": room_for_tests(db), **extra}, headers=HEADERS
    )
    assert answer.status_code == 201, answer.text
    return int(answer.json()["id"])


def _inventory(db: Session, editor: Any) -> dict[str, int]:
    """Einkauf und Vertrieb teilen sich einen Arbeitsplatz; der Vertrieb hat einen Pool."""
    buying, sales = department(editor, "Abt Einkauf"), department(editor, "Abt Vertrieb")
    ina = {"oid": OID, "name": "Ina Beispiel", "upn": "ina@example.com"}
    tom = {"oid": OID_2, "name": "Tom Muster", "upn": "tom@example.com"}
    lead = position(editor, "Leitung", department_id=buying, person=ina)
    clerk = position(editor, "Sachbearbeitung", department_id=buying)
    seller = position(editor, "Verkauf", department_id=sales, person=tom)
    bare = position(editor, "Empfang", person=None)
    # Ohne Konto, Arbeitsplatz und Gerät: in der Liste ausgeblendet, zählt deshalb nirgends
    position(editor, "Leer", department_id=buying)
    shared = _workplace(editor, db, shared=True, position_ids=[lead, clerk, seller])
    lone = _workplace(editor, db, position_ids=[bare])
    purpose = InventoryWorkplacePurpose(name="Abt-Zweck")
    db.add(purpose)
    db.commit()
    pool = _workplace(editor, db, pool=True, purpose_id=purpose.id, department_id=sales)
    laptop = device(editor, "Notebook", "Abt-Notebook", position_id=lead)["id"]
    screen = device(editor, "Monitor", "Abt-Monitor", workplace_id=shared)["id"]
    old = device(editor, "Notebook", "Abt-Alt", position_id=lead)["id"]
    db.execute(
        update(InventoryHardware).where(InventoryHardware.id == old).values(status="ausgemustert")
    )
    db.commit()
    return {
        "buying": buying,
        "sales": sales,
        "lead": lead,
        "clerk": clerk,
        "seller": seller,
        "shared": shared,
        "lone": lone,
        "pool": pool,
        "laptop": laptop,
        "screen": screen,
    }


def _duties(db: Session, at: dict[str, int]) -> dict[str, int]:
    buying = at["buying"]
    room = room_for_tests(db)
    # Nach Adresse sortiert, nicht nach Text: 10.9.0.0 vor 10.10.0.0
    later = NetSubnet(cidr="10.10.0.0/24", version=4, name="Abt-Netz B", department_id=buying)
    first = NetSubnet(cidr="10.9.0.0/24", version=4, name="Abt-Netz A", department_id=buying)
    parent = NetParent(cidr="10.0.0.0/8", version=4, name="Abt-Block", department_id=buying)
    vlan = NetVlan(number=3999, name="Abt-VLAN")
    rack = Rack(room_id=room, name="Abt-Rack 1", units=42, department_id=buying)
    zone = NetZone(name="abt-a.example.com", provider="Anbieter A", department_id=buying)
    block = NetIpBlock(cidr="203.0.113.8/29", version=4, label="Abt-Leitung", department_id=buying)
    loose = [
        NetZone(name="abt-b.example.com"),
        NetIpBlock(cidr="198.51.100.8/29", version=4, label="Abt-Leitung B"),
    ]
    db.add_all([later, first, parent, vlan, rack, zone, block, *loose])
    db.flush()
    server = RackDevice(
        name="Abt-Server", kind="server", rack_id=rack.id, unit=1, department_id=buying
    )
    drive = Drive(name="Abt-Laufwerk", path=r"\\nas-a\Abt")
    db.add_all([server, drive])
    db.flush()
    subject = db.scalar(select(Subject).where(Subject.drive_id == drive.id))
    if subject is None:
        subject = Subject(kind="laufwerk", drive_id=drive.id)
        db.add(subject)
        db.flush()
    roles = list(db.scalars(select(ResponsibilityRole).order_by(ResponsibilityRole.position)))[:2]
    for role in roles:
        db.add(
            Responsibility(
                subject_id=subject.id,
                role_id=role.id,
                kind="stelle",
                inventory_position_id=at["clerk"],
            )
        )
    db.commit()
    return {
        "first": first.id,
        "zone": zone.id,
        "parent": parent.id,
        "rack": rack.id,
        "room": room,
        "server": server.id,
        "subject": subject.id,
    }


def test_list_counts_what_departments_use(db: Session) -> None:
    editor = client_for(["Bestand.Editor", "Netz.Reader", "Racks.Reader"], "abteilungen-liste")
    at = _inventory(db, editor)
    _duties(db, at)
    body = editor.get(f"{BASE}/departments").json()
    rows = {row["id"]: row for row in body["items"]}
    buying, sales = rows[at["buying"]], rows[at["sales"]]
    assert (buying["positions"], buying["vacant"]) == (2, 1)
    assert (buying["workplaces"], buying["pool"]) == (1, 0)
    assert (sales["positions"], sales["workplaces"], sales["pool"]) == (1, 1, 1)
    # Das Gerät am geteilten Arbeitsplatz zählt bei beiden, das ausgemusterte nirgends
    assert buying["kinds"] == [{"kind": "Monitor", "count": 1}, {"kind": "Notebook", "count": 1}]
    assert sales["kinds"] == [{"kind": "Monitor", "count": 1}]
    assert buying["duties"] == [
        {"key": "netze", "count": 2},
        {"key": "uebergeordnet", "count": 1},
        {"key": "zonen", "count": 1},
        {"key": "bloecke", "count": 1},
        {"key": "racks", "count": 1},
        {"key": "geraete", "count": 1},
        {"key": "laufwerke", "count": 1},
    ]
    assert body["positions_without"] == 1
    for key in ("vlans", "zonen", "bloecke"):
        assert {"key": key, "count": 1} in body["duties_without"]


def test_page_collects_usage_and_duties(db: Session) -> None:
    editor = client_for(["Bestand.Editor", "Netz.Reader", "Racks.Reader"], "abteilungen-seite")
    at = _inventory(db, editor)
    ids = _duties(db, at)
    page = editor.get(f"{BASE}/departments/{at['buying']}").json()
    assert (page["name"], page["short"] != "") == ("Abt Einkauf", True)
    assert {row["id"] for row in page["positions"]} == {at["lead"], at["clerk"]}
    assert page["hidden"] == 1
    assert [row["id"] for row in page["workplaces"]] == [at["shared"]]
    assert page["pool"] == []
    assert {row["id"] for row in page["devices"]} == {at["laptop"], at["screen"]}
    assert page["shared_devices"] == 1
    duties = {entry["key"]: entry["items"] for entry in page["duties"]}
    assert [item["name"] for item in duties["netze"]] == ["10.9.0.0/24", "10.10.0.0/24"]
    assert duties["netze"][0]["link"] == f"/bestand/netz/netze/{ids['first']}"
    assert duties["uebergeordnet"][0]["link"] == (
        f"/bestand/netz/netze/uebergeordnet/{ids['parent']}"
    )
    assert duties["zonen"] == [
        {
            "name": "abt-a.example.com",
            "sub": "Anbieter A",
            "link": f"/bestand/netz/dns/{ids['zone']}",
        }
    ]
    # Ein Block hat keine eigene Seite
    assert duties["bloecke"] == [
        {
            "name": "203.0.113.8/29",
            "sub": "Abt-Leitung",
            "link": f"/bestand/netz/ips?abteilung={at['buying']}",
        }
    ]
    assert duties["racks"] == [
        {
            "name": "Abt-Rack 1",
            "sub": "42 HE",
            "link": f"/bestand/racks/raum/{ids['room']}?rack={ids['rack']}",
        }
    ]
    assert duties["geraete"][0]["link"] == f"/bestand/racks/geraete/{ids['server']}"
    assert duties["geraete"][0]["sub"].endswith("Rack Abt-Rack 1")
    # Zwei Rollen an einem Laufwerk sind ein Eintrag
    [drive] = duties["laufwerke"]
    assert drive["sub"].count("Sachbearbeitung") == 2
    assert drive["link"] == f"/bestand/zustaendigkeiten?auswahl={ids['subject']}"
    sales = editor.get(f"{BASE}/departments/{at['sales']}").json()
    assert [row["id"] for row in sales["pool"]] == [at["pool"]]
    assert sales["duties"] == []
    assert editor.get(f"{BASE}/departments/999999").status_code == 404


def test_rights_hide_whole_parts(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "abteilungen-rechte")
    at = _inventory(db, editor)
    _duties(db, at)
    path = f"{BASE}/departments/{at['buying']}"

    def seen(*roles: str) -> dict[str, Any]:
        reader = client_for(["Bestand.Reader", *roles], f"abt-{'-'.join(roles) or 'nur'}")
        answer = reader.get(path)
        assert answer.status_code == 200, answer.text
        listed = reader.get(f"{BASE}/departments").json()
        row = next(entry for entry in listed["items"] if entry["id"] == at["buying"])
        # Auch die Anzahl verrät nichts, in der Zeile und unter der Liste
        counted = {entry["key"] for entry in [*row["duties"], *listed["duties_without"]]}
        assert counted <= set(answer.json()["duty_keys"])
        return dict(answer.json())

    plain = seen()
    assert plain["duty_keys"] == OPEN_KEYS
    assert [entry["key"] for entry in plain["duties"]] == ["laufwerke"]
    assert (plain["quotas"], plain["software"]) == (None, None)
    assert seen("Netz.Reader")["duty_keys"] == [*NETZ_KEYS, *OPEN_KEYS]
    assert seen("Racks.Reader")["duty_keys"] == [*RACK_KEYS, *OPEN_KEYS]
    assert seen("Software.Reader")["software"] == []
    assert seen("Lizenzen.Leser")["quotas"] == []
    for other in (["Netz.Reader"], ["Software.Reader"]):
        stranger = client_for(other, f"abt-fremd-{len(other)}-{''.join(other)}")
        assert stranger.get(path).status_code == 403
        assert stranger.get(f"{BASE}/departments").status_code == 403


def test_accounts_and_settings_count_through_the_position(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "abteilungen-eintraege")
    at = _inventory(db, editor)
    bare = db.scalar(select(InventoryPosition.id).where(InventoryPosition.name == "Empfang"))
    account = LicAccount(oid="abt-1", name="Abt-Konto", responsible_position_id=at["clerk"])
    # Stelle ohne Abteilung: zählt nirgends
    loose = LicAccount(oid="abt-2", name="Abt-Konto B", responsible_position_id=bare)
    # Hat selbst eine Stelle und steht deshalb nicht mehr unter „Konten ohne Stelle“
    placed = LicAccount(oid=OID, name="Abt-Konto C", responsible_position_id=at["clerk"])
    setting = CfgSetting(
        path="abt/x/wert", workload="abt", area="x", object_id="x", property="wert", source="abt"
    )
    db.add_all([account, loose, placed, setting])
    db.flush()
    db.add(CfgSettingMeta(setting_id=setting.id, owner_position_id=at["clerk"]))
    db.commit()
    path = f"{BASE}/departments/{at['buying']}"

    def duties(*roles: str) -> dict[str, Any]:
        reader = client_for(["Bestand.Reader", *roles], f"abt-eintrag-{'-'.join(roles) or 'nur'}")
        page = reader.get(path).json()
        listed = reader.get(f"{BASE}/departments").json()
        row = next(entry for entry in listed["items"] if entry["id"] == at["buying"])
        assert {entry["key"]: entry["count"] for entry in row["duties"]} == {
            entry["key"]: len(entry["items"]) for entry in page["duties"]
        }
        keys = {"konten", "einstellungen"}
        assert not keys & {entry["key"] for entry in listed["duties_without"]}
        assert {entry["key"] for entry in page["duties"]} <= set(page["duty_keys"])
        return {entry["key"]: entry["items"] for entry in page["duties"]}

    konten = {
        "name": "Abt-Konto",
        "sub": "zuständig: Sachbearbeitung",
        "link": f"/m365/lizenzverwaltung/konten?auswahl={account.id}",
    }
    einstellung = {
        "name": "abt/x/wert",
        "sub": "verantwortlich: Sachbearbeitung",
        "link": f"/m365/einstellungen/{setting.id}",
    }
    assert duties() == {}
    assert duties("Lizenzen.Leser") == {"konten": [konten]}
    assert duties("Config.Reader") == {"einstellungen": [einstellung]}


def test_licenses_and_software(db: Session) -> None:
    editor = client_for(
        ["Bestand.Editor", "Software.Reader", "Lizenzen.Leser"], "abteilungen-lizenzen"
    )
    at = _inventory(db, editor)
    base, extra = (
        LicPackage(name="Abt-Basis", kind="basis", group_oid="abt-1", group_name="Gruppe 1"),
        LicPackage(name="Abt-Zusatz", kind="zusatz", group_oid="abt-2", group_name="Gruppe 2"),
    )
    db.add_all([base, extra])
    db.flush()
    quota = LicQuota(department_id=at["sales"], name="Abt-Kontingent", package_id=base.id, amount=5)
    db.add(quota)
    db.flush()
    db.add(LicQuotaMember(quota_id=quota.id, person_oid=OID_2))
    planned = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == at["lead"]))
    if planned is None:
        planned = LicPosition(inventory_position_id=at["lead"])
        db.add(planned)
    planned.packages = [extra, base]
    known = Software(name="Abt-Programm A")
    gone = Software(name="Abt-Programm B", status="ausser_betrieb")
    db.add_all([known, gone])
    db.flush()
    priced = SoftwareQuota(software_id=known.id, name="Voll", price_cents=12_000)
    unpriced = SoftwareQuota(software_id=known.id, name="Lesen")
    retired = SoftwareQuota(software_id=gone.id, name="Alt", price_cents=1)
    db.add_all([priced, unpriced, retired])
    db.flush()
    db.add_all(
        [
            SoftwareUser(quota_id=priced.id, oid=OID),
            SoftwareUser(quota_id=unpriced.id, oid=OID),
            SoftwareUser(quota_id=priced.id, oid=OID_2),
            SoftwareUser(quota_id=retired.id, oid=OID),
        ]
    )
    db.commit()

    buying = editor.get(f"{BASE}/departments/{at['buying']}").json()
    packages = {row["id"]: row["packages"] for row in buying["positions"]}
    assert packages[at["lead"]] == {"names": ["Abt-Basis", "Abt-Zusatz"], "quota": False}
    assert packages[at["clerk"]] == {"names": [], "quota": False}
    assert buying["packages"] == [
        {"name": "Abt-Basis", "count": 1},
        {"name": "Abt-Zusatz", "count": 1},
    ]
    assert buying["quotas"] == []
    # Eine Person mit zwei Lizenzen; die ohne Preis fehlt in der Summe und wird gemeldet
    assert buying["software"] == [
        {
            "id": known.id,
            "name": "Abt-Programm A",
            "persons": 1,
            "price_cents": None,
            "cents": 12_000,
            "incomplete": True,
        }
    ]
    sales = editor.get(f"{BASE}/departments/{at['sales']}").json()
    assert sales["positions"][0]["packages"] == {"names": ["Abt-Basis"], "quota": True}
    assert sales["packages"] == []
    assert sales["quotas"] == [
        {
            "id": quota.id,
            "name": "Abt-Kontingent",
            "package": "Abt-Basis",
            "amount": 5,
            "used": 1,
        }
    ]
    assert (sales["software"][0]["price_cents"], sales["software"][0]["cents"]) == (12_000, 12_000)
    assert sales["software"][0]["incomplete"] is False

    # Ausgeblendete Stellen zählen bei den Paketen mit
    hidden = db.scalar(
        select(InventoryPosition).where(
            InventoryPosition.department_id == at["buying"],
            InventoryPosition.id.not_in([at["lead"], at["clerk"]]),
        )
    )
    assert hidden is not None
    spare = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == hidden.id))
    if spare is None:
        spare = LicPosition(inventory_position_id=hidden.id)
        db.add(spare)
    spare.packages = [base]
    # Steht die Person zuerst in einem Kontingent ohne Paket, gilt wie an der Stelle dieses
    empty = LicQuota(department_id=at["sales"], name="Abt-Ohne Paket", amount=1)
    db.add(empty)
    db.flush()
    db.execute(delete(LicQuotaMember).where(LicQuotaMember.person_oid == OID_2))
    db.add(LicQuotaMember(quota_id=empty.id, person_oid=OID_2))
    db.flush()
    db.add(LicQuotaMember(quota_id=quota.id, person_oid=OID_2))
    db.commit()
    buying = editor.get(f"{BASE}/departments/{at['buying']}").json()
    assert {"name": "Abt-Basis", "count": 2} in buying["packages"]
    sales = editor.get(f"{BASE}/departments/{at['sales']}").json()
    assert sales["positions"][0]["packages"] == {"names": [], "quota": False}
    license_ = editor.get(f"{BASE}/positions/{sales['positions'][0]['id']}/license").json()
    assert license_["planned_package"] is None


def test_lists_filter_by_department(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "abteilungen-filter")
    at = _inventory(db, editor)

    def found(path: str, **params: Any) -> set[int]:
        answer = editor.get(f"{BASE}/{path}", params=params)
        assert answer.status_code == 200, answer.text
        return {entry["id"] for entry in answer.json()["items"]}

    assert found("positions", department=at["buying"]) == {at["lead"], at["clerk"]}
    assert at["lead"] not in found("positions", department=0)
    assert len(found("positions", department=0)) == 1
    assert found("workplaces", department=at["buying"]) == {at["shared"]}
    assert found("workplaces", department=at["sales"]) == {at["shared"], at["pool"]}
    assert found("workplaces", department=0) == {at["lone"]}
    for path in ("positions", "workplaces"):
        bad = editor.get(f"{BASE}/{path}", params={"department": -1})
        assert bad.status_code == 422
        sheet = editor.post(
            f"{BASE}/{path}/export", json={"department": at["buying"]}, headers=HEADERS
        )
        assert sheet.status_code == 200, sheet.text
        assert len(sheet_rows(sheet.content)) == 1 + len(found(path, department=at["buying"]))


def test_search_finds_departments(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "abteilungen-suche")
    number = department(editor, "Abt Einkauf")
    short = db.scalar(select(InventoryDepartment.short).where(InventoryDepartment.id == number))
    for query in ("abt eink", short):
        hits = editor.get("/api/search", params={"q": query}).json()["hits"]
        assert f"/bestand/abteilungen/{number}" in {row["link"] for row in hits}
    stranger = client_for(["Software.Reader"], "abteilungen-suche-fremd")
    hits = stranger.get("/api/search", params={"q": "abt eink"}).json()["hits"]
    assert not [row for row in hits if row["link"].startswith("/bestand/abteilungen")]


def test_open_tickets_of_a_department(db: Session, areas: dict[str, int]) -> None:
    team = InventoryDepartment(name="Abt Tickets", color="blau", short="ATK")
    db.add(team)
    db.flush()
    db.add(
        InventoryPosition(
            number="ABT-T1",
            name="Empfang",
            department_id=team.id,
            person_name="K. Probe",
            person_upn="K.Probe@example.com",
        )
    )
    db.commit()
    path = f"{TICKETS}/by-department/{team.id}"
    reader_roles = ["Tickets.Nutzer", "Bestand.Reader"]
    plain = ticket_client("Max Muster")
    mine = new_ticket(plain, areas["it"], reporter_mail="k.probe@example.com")
    assert plain.get(path).status_code == 403
    reader = ticket_client("Max Muster", reader_roles)
    done = new_ticket(reader, areas["it"], reporter_mail="k.probe@example.com")
    new_ticket(reader, areas["it"], reporter_mail="niemand@example.com")
    db.execute(update(Ticket).where(Ticket.number == done["number"]).values(status="closed"))
    db.commit()
    seen = reader.get(path).json()
    assert [(row["number"], row["person"]) for row in seen["items"]] == [
        (mine["number"], "K. Probe")
    ]
    assert (seen["open"], seen["total"], seen["hidden"]) == (1, 1, 0)
    # Fremde Bereiche nur als Anzahl, das erledigte fehlt auch dort
    foreign = ticket_client("Hans Haus", reader_roles)
    assert foreign.get(path).json() == {"items": [], "hidden": 1, "open": 0, "total": 0}
    assert reader.get(f"{TICKETS}/by-department/999999").status_code == 404
