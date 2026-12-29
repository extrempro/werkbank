"""Switch-Stacks: anlegen, ändern, auflösen, Rechte je Gerät, Import und NetBox."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_exchange import ALL, Exchange, _clean_all
from tests.test_exchange_netbox_api import (
    CONFIG,
    FakeNetbox,
    Live,
    _device,
    live,  # noqa: F401 (Fixture)
    nobody,
    text,
)
from tests.test_racks import ADMIN, EDITOR, PREFIX, READER, World, _clean
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.modules.exchange.csvfile import read_csv
from werkbank.modules.exchange.netbox import source_of
from werkbank.modules.exchange.netbox_fetch import fetch, search
from werkbank.modules.exchange.numbers import Known, KnownStack
from werkbank.modules.exchange.stacks import find_stacks, name_members
from werkbank.modules.network.models import NetHost, NetSubnet
from werkbank.modules.racks.models import RackDevice, RackHistory, RackStack


class Stacks(World):
    def member(self, device: int, number: int, master: bool = False) -> dict[str, Any]:
        return {"device_id": device, "number": number, "master": master}

    def switches(self, *names: str) -> list[int]:
        return [self.device(name, "switch") for name in names]

    def stack(self, name: str, *devices: int, code: int = 200) -> Any:
        """Stack mit den Nummern ab 1, der erste ist der Master"""
        members = [self.member(id_, at, at == 1) for at, id_ in enumerate(devices, 1)]
        return self.send("post", "/stack", {"name": name, "members": members}, code)

    def change(self, stack: int, name: str, *members: dict[str, Any], code: int = 200) -> Any:
        self.db.rollback()
        rows = self.db.scalars(select(RackDevice).where(RackDevice.stack_id == stack))
        old = [self.member(row.id, row.stack_no or 0, row.stack_master) for row in rows]
        now = self.db.scalar(select(RackStack.name).where(RackStack.id == stack))
        known = {"name": now or "", "members": old}
        body = {"name": name, "members": list(members), "known": known}
        return self.send("put", f"/stack/{stack}", body, code)

    def shown(self, device: int) -> list[tuple[str, int, bool]]:
        stack = self.send("get", f"/geraete/{device}")["stack"]
        return [(m["name"], m["number"], m["master"]) for m in stack["members"]] if stack else []

    def count(self) -> int:
        self.db.rollback()
        return int(self.db.scalar(select(func.count()).select_from(RackStack)) or 0)


@pytest.fixture
def world(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Stacks]:
    _clean(db_session)
    yield Stacks(db_session, client_for(make_app(settings_with_key(tmp_path))))
    _clean(db_session)


@pytest.fixture
def ex(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Exchange]:
    _clean_all(db_session)
    yield Exchange(db_session, client_for(make_app(settings_with_key(tmp_path))))
    _clean_all(db_session)


# --- Seiten -----------------------------------------------------------------------------------


@pytest.mark.db
def test_create_change_dissolve(world: Stacks) -> None:
    world.login(EDITOR)
    rack, far = world.rack(), world.rack("B1", "Verteiler")
    a, b, c = world.switches("sw-1", "sw-2", "sw-3")
    # Mitglieder dürfen mit Abstand und in verschiedenen Räumen stehen
    for device, place, unit in ((a, rack, 40), (b, rack, 12), (c, far, 3)):
        body = {"place": {"rack_id": place, "unit": unit, "side": "vorn"}}
        world.send("put", f"/geraete/{device}/platz", body)
    before = world.db.scalar(select(func.max(AuditLog.id))) or 0
    stack = world.stack("Stack A", a, b)["id"]
    assert world.shown(b) == [("sw-1", 1, True), ("sw-2", 2, False)]
    # Nummern und Master tauschen, eins kommt dazu; ab 0 zählen geht auch
    members = [world.member(a, 2), world.member(b, 1, True), world.member(c, 0)]
    world.change(stack, "Stack B", *members)
    assert world.shown(a) == [("sw-3", 0, False), ("sw-2", 1, True), ("sw-1", 2, False)]
    rooms = {m["name"]: (m["room"], m["unit"]) for m in _stack(world, a)["members"]}
    assert rooms == {"sw-1": ("Server", 40), "sw-2": ("Server", 12), "sw-3": ("Verteiler", 3)}

    row = next(r for r in world.send("get", "/geraete")["devices"] if r["name"] == "sw-1")
    assert row["stack"] == {
        "id": stack,
        "name": "Stack B",
        "number": 2,
        "master": False,
        "count": 3,
    }
    room = world.send("get", f"/raum/{world.rooms['Server']}")
    mounted = next(entry for entry in room["racks"] if entry["rack"]["id"] == rack)["devices"]
    assert {device["stack"]["number"] for device in mounted} == {1, 2}
    # Verlauf je Gerät, ein Eintrag im Audit-Log je Vorgang
    last = world.db.scalars(
        select(RackHistory).where(RackHistory.device_id == a).order_by(RackHistory.id.desc())
    ).first()
    assert last is not None and "Stack B, Mitglied 2" in str(last.changes)
    actions = list(
        world.db.scalars(
            select(AuditLog.action)
            .where(
                AuditLog.object_type == "rack_stack",
                AuditLog.object_id == str(stack),
                # Migrationstests legen die Tabelle neu an, dann beginnen die Nummern von vorn
                AuditLog.id > before,
            )
            .order_by(AuditLog.id)
        )
    )
    assert actions == ["rack_stack.angelegt", "rack_stack.geaendert"]
    world.send("delete", f"/stack/{stack}")
    assert world.shown(a) == [] and world.count() == 0
    assert world.send("get", f"/geraete/{a}")["device"]["name"] == "sw-1"
    world.send("get", f"/stack/{stack}", code=404)
    world.send("delete", f"/stack/{stack}", code=404)


def _stack(world: Stacks, device: int) -> Any:
    return world.send("get", f"/geraete/{device}")["stack"]


@pytest.mark.db
def test_rules(world: Stacks) -> None:
    world.login(EDITOR)
    a, b, c, d = world.switches("sw-1", "sw-2", "sw-3", "sw-4")
    server = world.device("srv-1")
    stack = world.stack("Stack A", a, b)["id"]
    world.stack("stack a", c, d, code=409)
    assert "gehört schon zum Stack" in world.stack("Stack B", b, c, code=409)["detail"]
    assert "kein Switch" in world.stack("Stack B", c, server, code=422)["detail"]
    world.stack("Stack B", c, code=422)
    world.stack("  ", c, d, code=422)

    def create(*members: dict[str, Any], code: int = 422) -> Any:
        return world.send("post", "/stack", {"name": "Stack B", "members": members}, code)

    create(world.member(c, 1), world.member(d, 2))
    create(world.member(c, 1, True), world.member(d, 1))
    create(world.member(c, 1, True), world.member(d, 2, True))
    create(world.member(c, 1, True), world.member(c, 2))
    create(world.member(c, 1, True), world.member(d, 256))
    create(world.member(c, 1, True), world.member(99_999_999, 2), code=409)
    assert world.count() == 1
    # Aus zwei wird nicht eins und nicht keins; auflösen geht extra
    world.change(stack, "Stack A", world.member(a, 1, True), code=422)
    world.change(stack, "Stack A", code=422)
    world.change(stack, "Stack A", world.member(a, 1), world.member(b, 2), code=422)
    # Inzwischen kam eins dazu
    body = {
        "name": "Stack A",
        "members": [world.member(a, 1, True), world.member(c, 2)],
        "known": {"name": "Stack A", "members": [world.member(a, 1, True)]},
    }
    assert "inzwischen" in world.send("put", f"/stack/{stack}", body, 409)["detail"]
    # Dieselben Mitglieder, aber Name, Nummer oder Master hat jemand geändert
    old = [world.member(a, 1, True), world.member(b, 2)]
    for known in (
        {"name": "Anders", "members": old},
        {"name": "Stack A", "members": [world.member(a, 1, True), world.member(b, 3)]},
        {"name": "Stack A", "members": [world.member(a, 1), world.member(b, 2, True)]},
    ):
        body = {"name": "Neu", "members": old, "known": known}
        assert "inzwischen" in world.send("put", f"/stack/{stack}", body, 409)["detail"]
    # Im Stack bleibt ein Switch ein Switch
    change = {"name": "sw-1", "kind": "server", "units": 1}
    assert "gehört zu einem Stack" in world.send("put", f"/geraete/{a}", change, 409)["detail"]
    choices = world.send("get", "/auswahl/stack-switches")
    assert [choice["label"] for choice in choices] == ["sw-3", "sw-4"]
    assert world.send("get", "/auswahl/stacks?q=STACK")[0]["detail"] == "2 Mitglieder"
    assert world.send("get", "/auswahl/stacks?q=%25") == []


@pytest.mark.db
def test_members_may_be_deleted(world: Stacks) -> None:
    world.login(EDITOR)
    a, b, c = world.switches("sw-1", "sw-2", "sw-3")
    stack = world.stack("Stack A", a, b)["id"]
    world.send("delete", f"/geraete/{a}")
    # Ohne Master und allein: So lässt sich der Stack weiter bearbeiten
    assert world.shown(b) == [("sw-2", 2, False)]
    world.change(stack, "Stack A", world.member(b, 2), world.member(c, 1))
    world.change(stack, "Stack A", world.member(b, 2), world.member(c, 1, True))
    world.send("delete", f"/geraete/{b}")
    assert world.count() == 1
    world.send("delete", f"/geraete/{c}")
    assert world.count() == 0
    assert _last_audit(world, "rack_stack.aufgeloest")["name"] == "Stack A"


def _last_audit(world: Stacks, action: str) -> Any:
    query = select(AuditLog.details).where(AuditLog.action == action)
    return world.db.scalars(query.order_by(AuditLog.id.desc()).limit(1)).one()


@pytest.mark.db
def test_bulk_delete_names_the_stack(world: Stacks) -> None:
    world.login(EDITOR)
    a, b = world.switches("sw-1", "sw-2")
    world.stack("Stack A", a, b)
    body = {"ids": [a, b], "action": "loeschen"}
    preview = world.send("post", "/geraete/bulk/preview", body)
    assert "Stack A, Mitglied 1, Master" in str(preview)
    world.send("post", "/geraete/bulk/apply", body)
    assert world.count() == 0
    assert "sw-1 (Stack A, Mitglied 1, Master)" in str(
        _last_audit(world, "rack_geraet.mehrfach_loeschen")
    )
    assert _last_audit(world, "rack_stack.aufgeloest")["name"] == "Stack A"


@pytest.mark.db
def test_way_out_of_a_mixed_stack(world: Stacks) -> None:
    """Eigene Switches gehen immer heraus, auch wenn nur fremde bleiben"""
    area_a, area_b = world.areas()
    world.login(ADMIN, "rack-admin")
    a1, a2 = (world.device(f"a-{n}", "switch", area_id=area_a) for n in (1, 2))
    b1, b2 = (world.device(f"b-{n}", "switch", area_id=area_b) for n in (1, 2))
    stack = world.stack("Gemischt", a1, a2, b1)["id"]
    world.login(READER, "rack-a")
    # Solange der eigene Master bleibt, braucht der Stack einen
    all_three = (world.member(a1, 1), world.member(a2, 2), world.member(b1, 3))
    world.change(stack, "Gemischt", *all_three, code=422)
    # Der Master geht, fremde darf A nicht dazu machen
    world.change(stack, "Gemischt", world.member(a2, 2), world.member(b1, 3, True), code=403)
    world.change(stack, "Gemischt", world.member(a2, 2), world.member(b1, 3))
    world.change(stack, "Gemischt", world.member(b1, 3))
    assert world.shown(b1) == [("b-1", 3, False)] and world.shown(a1) == []
    world.login(ADMIN, "rack-admin")
    world.change(stack, "Gemischt", world.member(b1, 3), world.member(b2, 4, True))
    # Wer alle pflegt, löst auf, statt einen übrig zu lassen
    world.change(stack, "Gemischt", world.member(b2, 4, True), code=422)


@pytest.mark.db
def test_only_own_devices(world: Stacks) -> None:
    area_a, area_b = world.areas()
    world.login(ADMIN, "rack-admin")
    a1, a2, a3 = (world.device(f"a-{n}", "switch", area_id=area_a) for n in (1, 2, 3))
    b1, b2, b3 = (world.device(f"b-{n}", "switch", area_id=area_b) for n in (1, 2, 3))
    foreign = world.stack("Stack B", b1, b2)["id"]
    own = world.stack("Stack A", a1, a2)["id"]

    world.login(READER, "rack-a")
    assert [c["label"] for c in world.send("get", "/auswahl/stack-switches")] == ["a-3"]
    world.stack("Neu", a3, b3, code=403)
    base = (world.member(b1, 1, True), world.member(b2, 2))
    # Eigenes Gerät in fremden Stack: ja. Alles, was dort andere Geräte ändert: nein
    world.change(foreign, "Stack B", *base, world.member(a3, 3))
    three = (*base, world.member(a3, 3))
    world.change(foreign, "Anders", *three, code=403)
    world.change(foreign, "Stack B", world.member(b1, 1, True), world.member(a3, 3), code=403)
    swapped = (world.member(b1, 1), world.member(b2, 2), world.member(a3, 3, True))
    world.change(foreign, "Stack B", *swapped, code=403)
    world.change(foreign, "Stack B", *three, world.member(b3, 4), code=403)
    world.send("delete", f"/stack/{foreign}", code=403)
    assert world.shown(b1) == [("b-1", 1, True), ("b-2", 2, False), ("a-3", 3, False)]
    edit = {m["name"]: m["can_edit"] for m in _stack(world, b1)["members"]}
    assert edit == {"b-1": False, "b-2": False, "a-3": True}
    world.change(foreign, "Stack B", *base)
    world.send("delete", f"/stack/{own}")

    # Wer nichts pflegt, sieht den Stack, ändert aber nichts
    world.login(READER, "rack-leser")
    assert len(world.shown(b1)) == 2
    world.stack("Neu", a1, a2, code=403)
    world.change(foreign, "Stack B", *base, code=403)
    world.send("delete", f"/stack/{foreign}", code=403)
    world.send("get", "/auswahl/stack-switches", code=403)
    world.send("get", "/auswahl/stacks", code=403)
    world.login(["Netz.Reader"], "rack-fremd")
    world.send("get", f"/stack/{foreign}", code=403)


@pytest.mark.db
def test_address_only_with_netz(world: Stacks) -> None:
    world.login([*EDITOR, "Netz.Reader", "Netz.Editor", "Netz.Admin"])
    a, b = world.switches("sw-1", "sw-2")
    stack = world.stack("Stack A", a, b)["id"]
    subnet = NetSubnet(cidr="10.0.0.0/24", version=4, name="Server")
    world.db.add(subnet)
    world.db.flush()
    host = NetHost(subnet_id=subnet.id, address="10.0.0.5", name="stack-a", rack_device_id=a)
    world.db.add(host)
    world.db.flush()
    world.db.execute(update(RackDevice).where(RackDevice.id == a).values(host_id=host.id))
    world.db.commit()
    members = world.send("get", f"/stack/{stack}")["members"]
    assert [m["address"] for m in members] == ["10.0.0.5", ""]
    world.login(READER, "rack-leser")
    assert "10.0.0.5" not in str(world.send("get", f"/stack/{stack}"))
    assert "10.0.0.5" not in str(_stack(world, b))


@pytest.mark.db
def test_database_keeps_the_rules(world: Stacks) -> None:
    world.login(EDITOR)
    a, b, c = world.switches("sw-1", "sw-2", "sw-3")
    stack = world.stack("Stack A", a, b)["id"]
    for device, values in (
        (b, {"stack_no": 1}),
        (b, {"stack_master": True}),
        (b, {"stack_no": None}),
        (b, {"stack_no": 256}),
        (c, {"stack_master": True}),
        (c, {"stack_id": stack}),
    ):
        with pytest.raises(IntegrityError):
            world.db.execute(update(RackDevice).where(RackDevice.id == device).values(**values))
        world.db.rollback()


@pytest.mark.db
def test_excel(world: Stacks) -> None:
    world.login(EDITOR)
    world.stack("Stack A", *world.switches("sw-1", "sw-2"))
    rows = sheet_rows(world.send("post", "/geraete/export", {"ids": None}))
    assert "Nummer im Stack" in rows[0]
    first = next(row for row in rows if row[0] == "sw-1")
    at = first.index("Stack A")
    assert first[at : at + 3] == ["Stack A", "1", "ja"]


# --- Import und Export ------------------------------------------------------------------------

DEVICES = (
    "Gerät;Modell;Stack;Stack-Nummer;Stack-Master\n"
    "sw-1;{0};Stack A;1;ja\n"
    "sw-2;{0};stack a;2;\n"
    "sw-3;{0};;;\n"
)


@pytest.mark.db
def test_import(ex: Exchange) -> None:
    ex.login(ALL)
    model = f"{PREFIX} Switch"
    ex.apply(f"Modell;Art\n{model};Switch\n")
    result = ex.apply(DEVICES.format(model))
    assert not [row for row in result["rows"] if row["status"] == "fehler"], result["rows"]
    assert ex.count(RackStack) == 1
    line = next(line for line in ex.lines("geraete") if ";sw-2;" in line)
    assert ";Stack A;2;nein;" in line
    # Noch einmal: nichts zu tun, auch mit anderer Schreibweise und aus dem eigenen Export
    assert ex.preview(DEVICES.format(model))["rows"] == []
    assert ex.preview(ex.export("geraete"))["rows"] == []

    def change(*rows: str) -> dict[str, Any]:
        head = "Gerät;Stack;Stack-Nummer;Stack-Master\n"
        out = ex.apply(head + "".join(f"{row}\n" for row in rows))
        return {row["title"]: row["reason"] for row in out["rows"] if row["status"] == "fehler"}

    def failed(*rows: str) -> str:
        head = "Gerät;Stack;Stack-Nummer;Stack-Master\n"
        found = ex.preview(head + "".join(f"{row}\n" for row in rows))["rows"]
        return str(next(row["reason"] for row in found if row["status"] == "fehler"))

    assert "hat schon sw-1 die Nummer 1" in failed("sw-3;Stack A;1;")
    assert "ist schon sw-1 der Master" in failed("sw-3;Stack A;3;ja")
    assert "fehlt die Nummer" in failed("sw-3;Stack A;;")
    assert "fehlt der Stack" in failed("sw-3;;3;")
    assert "Möglich: 0 bis 255" in failed("sw-3;Stack A;256;")
    # Master wechseln, auch wenn die Zeilen verkehrt herum stehen
    assert change("sw-2;Stack A;2;ja", "sw-1;Stack A;1;nein") == {}
    # Heraus und in einen neuen; dort nicht von selbst wieder Master
    assert change("sw-2;Stack B;2;", "sw-1;;;") == {}
    ex.db.rollback()
    names = {row.name for row in ex.db.scalars(select(RackStack))}
    row = ex.db.scalars(select(RackDevice).where(RackDevice.name == "sw-2")).one()
    assert names == {"Stack B"} and row.stack_master is False and row.stack_no == 2
    # Andere Art und zugleich heraus geht, andere Art im Stack nicht
    assert ex.preview("Gerät;Art\nsw-2;Server\n")["rows"][0]["status"] == "fehler"
    assert ex.apply("Gerät;Art;Stack\nsw-2;Server;\n")["rows"][0]["status"] == "geaendert"
    assert ex.count(RackStack) == 0


# --- NetBox -----------------------------------------------------------------------------------


def _chassis(
    netbox: FakeNetbox, *members: tuple[int, int], number: int = 7, name: str = "Stack A"
) -> None:
    """Macht Geräte zu einem „Virtual Chassis“; das erste ist der Master"""
    stack = {
        "id": number,
        "name": name,
        "master": {"id": members[0][0]},
        "member_count": len(members),
    }
    for device, position in members:
        row = next(row for row in netbox.data["devices"] if row["id"] == device)
        row |= {"virtual_chassis": stack, "vc_position": position}


def _nameless(netbox: FakeNetbox, device: int, display: str) -> None:
    for kind in ("interfaces", "front", "rear"):
        for row in netbox.data[kind]:
            if row["device"]["id"] == device:
                row["device"] |= {"name": None, "display": display}
    row = next(row for row in netbox.data["devices"] if row["id"] == device)
    row |= {"name": None, "display": display}


def test_fetch_whole_stack() -> None:
    netbox = FakeNetbox()
    _chassis(netbox, (1, 1), (2, 2))
    _nameless(netbox, 2, "Stack A:2 (2)")
    alone = fetch(netbox, CONFIG, "geraete", [1], nobody)
    assert alone.counts["Geräte"] == 1
    assert any("aus diesen Stacks: Stack A." in n and "Stack A:2" in n for n in alone.notes)
    whole = fetch(netbox, CONFIG, "geraete", [1], nobody, whole_stacks=True)
    assert whole.counts["Geräte"] == 2 and whole.counts["Racks"] == 2
    assert not any("Nicht dabei" in note for note in whole.notes)
    devices = text(whole.files["netbox_geraete.csv"])
    assert ";Stack A;1;7;true;" in devices and ";Stack A:2;" in devices
    assert ";Stack A;2;7;" in devices
    # Der Name steht auch an seinen Anschlüssen
    assert ";Stack A:2;2;" in text(whole.files["netbox_schnittstellen.csv"])
    # Ein Rack bringt nur, was darin steht
    rack = fetch(netbox, CONFIG, "racks", [1], nobody, whole_stacks=True)
    assert rack.counts["Geräte"] == 2 and any("Nicht dabei" in note for note in rack.notes)
    hits = search(netbox, CONFIG, "geraete", "").hits
    assert hits[0].stack == (7, "Stack A", 2) and hits[1].label == "Stack A:2"
    assert hits[2].stack is None
    # In der Werkbank heißt der Stack anders
    known = Known(stack_by_number={2: "Kern"})
    renamed = fetch(netbox, CONFIG, "geraete", [1], known)
    assert ";Stack A;1;7;true;Kern" in text(renamed.files["netbox_geraete.csv"])
    # Seine Geräte stehen hier in zwei Stacks: Das Gerät kommt ohne
    _chassis(netbox, (1, 1), (2, 2), (3, 3))
    names = {2: "Alt", 3: "Neu"}
    split = Known(
        stacks={name.lower(): KnownStack(name, {1}) for name in names.values()},
        stack_by_number=names,
    )
    files = fetch(netbox, CONFIG, "geraete", [1], split).files
    source = source_of(read_csv("netbox_geraete.csv", files["netbox_geraete.csv"]))
    assert source is not None
    found = find_stacks(source, split, lambda row: "Switch")
    assert found.cells == {} and "nicht eindeutig: Stack A." in found.notes[0]


def _rows(*rows: str) -> Any:
    head = "ID;Name;Site;Rack;Role;Type;Virtual Chassis;VC Position\n"
    file = read_csv("netbox_devices.csv", (head + "".join(f"{r}\n" for r in rows)).encode())
    source = source_of(file)
    assert source is not None
    return source


def test_only_what_is_clear() -> None:
    """Aus dem CSV-Export: ohne Nummer des Stacks und ohne Master"""
    source = _rows(
        "1;sw-1;A;;Switch;T;Stack A;1",
        "2;;A;;Switch;T;Stack A;2",
        "3;sw-3;A;;Switch;T;Stack B;1",
        "4;sw-4;A;;Switch;T;Stack B;1",
        "5;srv;A;;Server;T;Stack C;1",
        "6;sw-6;A;;Switch;T;Stack D;1",
        "7;sw-7;A;;Switch;T;Stack D;x",
        "8;sw-8;A;;Switch;T;Stack E;4",
    )
    name_members([source])
    assert source.rows[1][1]["name"] == "Stack A:2"
    known = Known(
        # „Stack D“ heißt nur zufällig wie einer von hier
        stacks={"stack d": KnownStack("Stack D", {5}, True), "kern": KnownStack("Kern", {1}, True)},
        stack_of={"sw-1": "Kern"},
    )
    found = find_stacks(source, known, lambda row: row["role"])
    # sw-1 steht schon in „Kern“ und bleibt, das zweite Gerät kommt dort dazu
    assert found.cells == {3: ["Kern", "2", ""], 9: ["Stack E", "4", ""]}
    notes = " ".join(found.notes)
    assert "Ohne Stack kommen: srv. In" in notes
    assert "nicht eindeutig: Stack B, Stack D." in notes
    # Mit Nummer des Stacks aus NetBox ist er eindeutig, nur die Nummern passen nicht
    for _, row in source.rows:
        row["vc_id"] = row["vc"][-1]
    del known.stacks["stack d"]
    notes = " ".join(find_stacks(source, known, lambda row: row["role"]).notes)
    assert "Ohne Stack kommen: sw-3, sw-4, sw-7. Ihre" in notes
    assert "der Master ist, steht nicht in der Datei" in notes
    # Zwei Stacks mit demselben Namen: Welcher gemeint ist, bliebe geraten
    known.stack_of["sw-3"] = "Kern"
    found = find_stacks(source, known, lambda row: "Switch")
    assert 3 not in found.cells and 5 not in found.cells
    assert any("nicht eindeutig: Stack A, Stack B" in note for note in found.notes)


@pytest.mark.db
def test_netbox_brings_stacks(live: Live) -> None:  # noqa: F811
    live.login(ALL)
    # Schon früher geholt, ohne Stack
    live.take(live.fetch("racks", 1))
    _chassis(live.netbox, (1, 1), (2, 2))
    _nameless(live.netbox, 2, "Stack A:2 (2)")
    body = {"art": "geraete", "ids": [1], "whole_stacks": True}
    fetched = live.post("/netbox/holen", body)
    files = [{"name": file["name"], "data": file["data"]} for file in fetched["files"]]
    preview = live.post("/import/preview", {"files": files, "rooms": {}})
    rows = {row["title"]: row for row in preview["rows"] if row["table"] == "geraete"}
    assert rows["sw-1"]["held"] is True and rows["sw-1"]["status"] == "geaendert"
    assert rows["Stack A:2"]["status"] == "neu"
    live.take(fetched)
    first, second = _device(live, "sw-1"), _device(live, "Stack A:2")
    assert first.stack_id == second.stack_id is not None
    assert (first.stack_no, first.stack_master) == (1, True)
    assert (second.stack_no, second.stack_master) == (2, False)
    # Umbenannt und umnummeriert: Beim nächsten Holen bleibt, was hier steht
    live.db.execute(update(RackStack).values(name="Kern"))
    live.db.execute(update(RackDevice).where(RackDevice.id == second.id).values(stack_no=5))
    live.db.commit()
    again = live.take(live.post("/netbox/holen", body))
    assert again["rows"] == [] and live.count(RackStack) == 1
    hit = live.send("get", "/api/austausch/netbox/suche?art=geraete&q=sw-1")["items"][0]
    assert hit["stack"] == {"id": 7, "name": "Stack A", "count": 2}
