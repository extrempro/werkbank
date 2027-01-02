"""Gemeinsam genutzte Geräte: Wer darf was, und was bleibt geschützt, solange etwas steckt."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_racks import ADMIN, EDITOR, PREFIX, READER, _clean
from tests.test_racks_cables import Net
from tests.xlsx_util import sheet_rows
from werkbank.modules.inventory.models import InventoryDepartment, InventoryRoom
from werkbank.modules.network.models import NetHost, NetSubnet
from werkbank.modules.racks.models import FRAME, RackDevice, RackModel
from werkbank.modules.racks.plan_models import PlanPlace
from werkbank.modules.racks.shared import can_share

PORTS = {"ports": [{"kind": "lwl", "count": 2}]}
PANEL = {"groups": [{"kind": "lwl", "count": 24}]}


def test_only_passive_kinds() -> None:
    for kind in ("blende", "kabelfuehrung", "fachboden", "patchfeld", "kassettenrahmen"):
        assert can_share(kind, False)
    for kind in ("switch", "server", "usv", "leiste", "sonstiges"):
        assert not can_share(kind, False)
    assert can_share("sonstiges", True) and not can_share("leiste", True)


class Shared(Net):
    """Bereich A (pflegt „rack-a“) und B; SW-1 gehört A, SW-2 B, beide im selben Rack. Dazu ein
    gemeinsames Patchfeld und eine gemeinsame Blende."""

    def __init__(self, db: Session, client: Any) -> None:
        super().__init__(db, client)
        self.a, self.b = self.areas()
        self.boss()
        for device, area in ((self.sw[0], self.a), (self.sw[1], self.b)):
            self.bulk([device], "bereich", value=area)
        self.move(self.sw[1], 30)
        self.panel_id = self.device("PF-G", "patchfeld", shared=True, place=self.seat(20))
        self.send("put", f"/geraete/{self.panel_id}/anschluesse", PANEL)
        self.blank = self.device("BL-G", "blende", shared=True, place=self.seat(18))

    def device(self, name: str, kind: str = "server", code: int = 200, **more: Any) -> Any:
        """Auch Arten, zu denen es kein mitgeliefertes Modell gibt"""
        wanted = f"{PREFIX} {kind}"
        found = self.db.scalar(
            select(RackModel.id).where(RackModel.kind == kind).order_by(RackModel.id).limit(1)
        )
        source: dict[str, Any] = {"model_id": found}
        if found is None:
            source = {"new_model": {"name": wanted, "kind": kind}}
        return self.send("post", "/geraete", {"name": name, **source, **more}, code).get("id")

    def boss(self) -> None:
        self.login(ADMIN, "rack-admin")

    def me(self) -> None:
        self.login(READER, "rack-a")

    def seat(self, unit: int, rack: int = 0) -> dict[str, int]:
        return {"rack_id": self.racks[rack], "unit": unit}

    def move(self, device: int, unit: int | None, rack: int = 0, code: int = 200) -> Any:
        place = None if unit is None else self.seat(unit, rack)
        return self.send("put", f"/geraete/{device}/platz", {"place": place}, code)

    def bulk(self, ids: list[int], action: str, step: str = "apply", **more: Any) -> Any:
        body = {"ids": ids, "action": action, **more}
        return self.send("post", f"/geraete/bulk/{step}", body)

    def seen(self, device: int) -> dict[str, Any]:
        return dict(self.send("get", f"/geraete/{device}")["device"])

    def row(self, device: int) -> RackDevice:
        self.db.rollback()
        return self.db.get_one(RackDevice, device)

    def body(self, device: int, **more: Any) -> dict[str, Any]:
        row = self.row(device)
        keys = ("name", "kind", "model", "units", "half_depth", "shared", "area_id")
        return {**{key: getattr(row, key) for key in keys}, **more}


@pytest.fixture
def net(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Shared]:
    _clean(db_session)
    yield Shared(db_session, client_for(make_app(settings_with_key(tmp_path))))
    _clean(db_session)


@pytest.mark.db
def test_everyone_with_an_area_cares(net: Shared) -> None:
    net.me()
    mine = net.device("BL-1", "blende", shared=True, place=net.seat(5))
    for device in (mine, net.blank, net.panel_id):
        seen = net.seen(device)
        assert seen["shared"] and seen["can_edit"] and not seen["locked"]
        assert seen["area"] is None and seen["responsible"] is None
    net.send("put", f"/geraete/{net.blank}", net.body(net.blank, name="BL-neu"))
    net.send("put", f"/geraete/{net.blank}/infos", {"note": "Leihweise"})
    net.send("put", f"/anschluesse/{net.pid(net.panel_id, '1')}", {"label": "Dose 1"})
    # Auch in einen anderen Raum, solange nichts steckt
    net.move(net.blank, 3, rack=1)
    net.move(net.blank, None)
    net.send("delete", f"/geraete/{net.blank}")
    # Ohne Bereich bleibt es beim Lesen
    for roles, who in ((READER, "rack-leser"), (EDITOR, "rack-editor")):
        net.login(roles, who)
        assert not net.seen(net.panel_id)["can_edit"]
        net.device("BL-2", "blende", 403, shared=True)
        net.move(net.panel_id, None, code=403)
        net.send("delete", f"/geraete/{net.panel_id}", None, 403)
        net.send("put", f"/geraete/{net.panel_id}", net.body(net.panel_id), 403)
        net.send("put", f"/anschluesse/{net.pid(net.panel_id, '1')}", {"label": "x"}, 403)


@pytest.mark.db
def test_only_passive_and_without_owner(net: Shared) -> None:
    net.me()
    net.device("SW-9", "switch", 422, shared=True)
    net.device("PDU-9", "leiste", 422, shared=True)
    net.device("BL-9", "blende", 422, shared=True, area_id=net.a)
    net.device("BL-9", "blende", 422)
    # Ein eigenes aktives Gerät wird es auch nachträglich nicht
    switch = net.body(net.sw[0], shared=True, area_id=None)
    net.send("put", f"/geraete/{net.sw[0]}", switch, 422)
    # Das eigene passive darf, wer es pflegt; das fremde nicht
    own = net.device("BL-A", "blende", area_id=net.a)
    net.boss()
    foreign = net.device("BL-B", "blende", area_id=net.b)
    net.me()
    net.send("put", f"/geraete/{own}", net.body(own, shared=True, area_id=None))
    assert net.row(own).shared and net.row(own).area_id is None
    net.send("put", f"/geraete/{foreign}", net.body(foreign, shared=True, area_id=None), 403)
    history = net.send("get", f"/geraete/{own}/verlauf")[0]["changes"]
    assert [(c["feld"], c["vorher"], c["nachher"]) for c in history] == [
        ("Gemeinsam genutzt", "", "ja"),
        ("Bereich", "A", ""),
    ]


@pytest.mark.db
def test_back_into_an_area_only_by_admin(net: Shared) -> None:
    net.me()
    back = net.body(net.blank, shared=False, area_id=net.a)
    net.send("put", f"/geraete/{net.blank}", back, 403)
    # Auch nicht über eine aktive Art
    other = {**back, "kind": "switch", "model": ""}
    net.send("put", f"/geraete/{net.blank}", other, 403)
    net.send("put", f"/geraete/{net.blank}", {**other, "shared": True, "area_id": None}, 422)
    plan = net.bulk([net.blank], "bereich", value=net.a)
    assert plan["affected"] == 0 and net.row(net.blank).shared
    # Eine vor dem Update geöffnete Seite kennt das Feld nicht: Es bleibt dabei
    old = net.body(net.blank, name="BL-alt")
    del old["shared"]
    net.send("put", f"/geraete/{net.blank}", old)
    assert net.row(net.blank).shared
    net.boss()
    net.send("put", f"/geraete/{net.blank}", {**back, "area_id": None}, 422)
    net.send("put", f"/geraete/{net.blank}", back)
    row = net.row(net.blank)
    assert not row.shared and row.area_id == net.a


@pytest.mark.db
def test_plugged_stays_with_admin(net: Shared) -> None:
    net.boss()
    foreign = net.plug(net.pid(net.panel_id, "1"), net.pid(net.sw[1], "SFP 1"), "L-1")
    net.me()
    seen = net.seen(net.panel_id)
    assert seen["can_edit"] and seen["locked"]
    url = f"/geraete/{net.panel_id}"
    for method, path, body in (
        ("put", f"{url}/platz", {"place": None}),
        ("put", f"{url}/platz", {"place": net.seat(5, 1)}),
        ("put", f"{url}/platz", {"place": {"room_id": net.rooms["Server"]}}),
        ("put", f"{url}/anschluesse", {"groups": []}),
        ("put", url, net.body(net.panel_id, kind="blende")),
        ("delete", url, None),
    ):
        assert "gemeinsam genutzt" in net.send(method, path, body, 403)["detail"]
    for action in ("ausbauen", "loeschen"):
        plan = net.bulk([net.panel_id], action, "preview")
        assert plan["affected"] == 0 and "steckt noch" in str(plan["groups"])
        assert net.bulk([net.panel_id], action)["affected"] == 0
    assert net.bulk([net.panel_id], "art", kind="blende")["affected"] == 0
    # Umsetzen im selben Raum löst nichts und geht
    net.move(net.panel_id, 22)
    # Das fremde Kabel bleibt, am gemeinsamen Ende zieht es niemand ab
    net.send("delete", f"/kabel/{foreign}", None, 403)
    net.send("put", f"/kabel/{foreign}", {"label": "x"}, 403)
    assert not net.way(net.pid(net.panel_id, "1"))["cable"]["can_edit"]
    net.boss()
    assert not net.seen(net.panel_id)["locked"]
    net.move(net.panel_id, None)


@pytest.mark.db
def test_cables_need_an_own_end(net: Shared) -> None:
    net.me()
    one, two, three = (net.pid(net.panel_id, str(number)) for number in (1, 2, 3))
    net.plug(one, net.pid(net.sw[1], "SFP 1"), code=403)
    names = [d["name"] for d in net.send("get", f"/anschluesse/{one}/freie")["devices"]]
    assert "SW-1" in names and "SW-2" not in names and "PF-1" not in names
    cable = net.plug(one, net.pid(net.sw[0], "SFP 1"), "L-2")
    assert net.seen(net.panel_id)["locked"]
    net.send("delete", f"/kabel/{cable}")
    assert not net.seen(net.panel_id)["locked"]
    # Zwischen zwei gemeinsamen Geräten darf es jeder, der einen Bereich pflegt
    both = net.plug(two, three, "L-3")
    net.login(EDITOR, "rack-editor")
    net.send("delete", f"/kabel/{both}", None, 403)
    net.me()
    net.send("delete", f"/kabel/{both}")


@pytest.mark.db
def test_shared_panels_on_the_way_of_others(net: Shared) -> None:
    """Zwischen zwei gemeinsamen Feldern zählt, was dahinter hängt"""
    net.boss()
    far = net.device("PF-H", "patchfeld", shared=True, place=net.seat(4, 1))
    net.send("put", f"/geraete/{far}/anschluesse", PANEL)
    near = net.panel_id
    runs = {"name": "S-G", "a_port_id": net.pid(near, "1"), "b_port_id": net.pid(far, "1")}
    net.send("post", "/strecken", {**runs, "count": 2})
    third = net.device("PF-J", "patchfeld", shared=True, place=net.seat(16))
    net.send("put", f"/geraete/{third}/anschluesse", PANEL)
    middle = net.plug(net.pid(near, "1"), net.pid(third, "1"), "MITTE")
    url = f"/kabel/{middle}"

    def editable() -> set[bool]:
        rows = net.send("get", "/kabel")["cables"]
        listed = next(row["can_edit"] for row in rows if row["id"] == middle)
        return {listed, net.way(net.pid(near, "1"))["cable"]["can_edit"]}

    net.me()
    assert editable() == {True}
    net.boss()
    foreign = net.switch("SW-4", 1, area_id=net.b)
    net.plug(net.pid(far, "1"), net.pid(foreign, "SFP 1"))
    net.me()
    assert editable() == {False}
    net.send("delete", url, None, 403)
    net.send("put", url, {"label": "x"}, 403)
    # Hängt am anderen Ende ein eigenes Gerät, ist es auch der eigene Weg
    net.boss()
    net.bulk([foreign], "bereich", value=net.a)
    net.me()
    assert editable() == {True}
    net.send("delete", url)


@pytest.mark.db
def test_access_point_behind_shared_panel(net: Shared) -> None:
    net.me()
    one, two = net.pid(net.panel_id, "5"), net.pid(net.panel_id, "6")
    cable = net.plug(one, two)
    floor = net.db.scalars(select(InventoryRoom.floor_id)).first()
    place = PlanPlace(floor_id=floor, name="AP-G", x=0.5, y=0.5, port_id=one)
    net.db.add(place)
    net.db.commit()
    net.send("delete", f"/kabel/{cable}", None, 403)
    net.db.delete(place)
    net.db.commit()
    net.send("delete", f"/kabel/{cable}")


@pytest.mark.db
def test_room_line_between_shared_stays(net: Shared) -> None:
    net.boss()
    model = {"name": f"{PREFIX} Dose", "kind": "sonstiges", "passive": True, **PORTS}
    place = {"room_id": net.rooms["Büro"]}
    body = {"name": "DOSE", "shared": True, "new_model": model, "place": place}
    outlet = net.send("post", "/geraete", body)["id"]
    port = net.pid(outlet, "1")
    line = {"port_id": port, "panel_port_id": net.pid(net.panel_id, "1")}
    net.me()
    net.send("post", "/leitung", line, 403)
    net.boss()
    net.send("post", "/leitung", line)
    net.me()
    net.send("delete", f"/leitung/{port}", None, 403)
    assert not net.way(port)["line"]["can_edit"]


@pytest.mark.db
def test_addresses_first(net: Shared) -> None:
    """Ältere passive Geräte können noch Adressen haben: erst lösen, dann gemeinsam nutzen"""
    net.me()
    own = net.device("BL-IP", "blende", area_id=net.a)
    subnet = NetSubnet(cidr="10.0.9.0/24", version=4, name="Test", area_id=net.a)
    net.db.add(subnet)
    net.db.flush()
    host = NetHost(subnet_id=subnet.id, address="10.0.9.5", name="x", rack_device_id=own)
    net.db.add(host)
    net.db.commit()
    try:
        net.send("put", f"/geraete/{own}", net.body(own, shared=True, area_id=None), 409)
        assert net.bulk([own], "gemeinsam")["affected"] == 0
    finally:
        net.db.rollback()
        net.db.delete(host)
        net.db.flush()
        net.db.delete(subnet)
        net.db.commit()
    assert net.bulk([own], "gemeinsam")["affected"] == 1


@pytest.mark.db
def test_fixed_lines_and_room_links(net: Shared) -> None:
    """Feste Leitungen zwischen gemeinsamen Feldern nur mit „Verwalten“; beim Anlegen im Raum gilt
    für das Verbinden dasselbe wie beim Stecken von Hand."""
    net.me()
    other = net.device("PF-H", "patchfeld", shared=True, place=net.seat(4, 1))
    net.send("put", f"/geraete/{other}/anschluesse", PANEL)
    line = {
        "name": "S-G",
        "a_port_id": net.pid(net.panel_id, "1"),
        "b_port_id": net.pid(other, "1"),
        "count": 2,
    }
    net.send("post", "/strecken", line, 403)
    net.boss()
    net.send("post", "/strecken", line)
    net.me()
    assert net.seen(other)["locked"]
    net.send("delete", f"/geraete/{other}", None, 403)
    loose = net.device("PF-R", "patchfeld", shared=True)
    net.send("put", f"/geraete/{loose}/anschluesse", PANEL)
    place = {"room_id": net.rooms["Büro"]}
    link = {"way": "direkt", "port_id": net.pid(loose, "1")}
    target = {"target_id": net.pid(net.sw[1], "SFP 2")}
    body = {"place": place, "link": {**link, **target}}
    net.send("put", f"/geraete/{loose}/platz", body, 403)
    net.send("put", f"/geraete/{loose}/platz", {"place": place})
    assert net.row(net.sw[1]).id and net.port(net.sw[1], "SFP 2")["connected"] == ""


@pytest.mark.db
def test_shared_frame(net: Shared) -> None:
    net.boss()
    frame = net.device("KR-G", FRAME, shared=True, place=net.seat(10))
    nic = net.switch("SW-3", 0, area_id=net.b)
    net.me()
    url = f"/geraete/{frame}/kassetten"
    kind = {"cable": "cat6a-utp", "length": 180, "color": "blau"}
    net.send("post", url, {**kind, "slots": [1, 2]})
    first, second = net.send("get", url)["cassettes"]
    net.boss()
    ends = {"port_id": net.pid(net.sw[1], "1"), "other_id": net.pid(nic, "1")}
    net.send("post", "/kabel", {**ends, "cassette_id": first["id"]})
    net.me()
    # Die gesteckte trägt das Kabel anderer, die freie nicht
    change = f"/kassetten/{first['id']}"
    net.send("put", change, {**kind, "label": "X"}, 403)
    net.send("post", f"{change}/tausch", {"label": first["label"]}, 403)
    net.send("delete", f"/geraete/{frame}", None, 403)
    net.send("delete", f"/kassetten/{second['id']}")


@pytest.mark.db
def test_bulk_and_departments(net: Shared) -> None:
    department = InventoryDepartment(name=f"{PREFIX} A")
    net.db.add(department)
    net.db.commit()
    dept = department.id
    net.me()
    own = net.device("BL-A", "blende", area_id=net.a, department_id=dept)
    # Neue gemeinsame brauchen keine Abteilung
    net.device("BL-H", "blende", shared=True)
    ids = [own, net.blank, net.sw[0], net.sw[1]]
    plan = net.bulk(ids, "gemeinsam", "preview")
    assert plan["affected"] == 1 and plan["samples"][0]["before"] == f"A, {PREFIX} A"
    reasons = {g["reason"] for g in plan["groups"] if g["kind"] == "nicht_moeglich"}
    assert len(reasons) == 2
    assert net.bulk(ids, "gemeinsam") == {
        "affected": 1,
        "unchanged": 1,
        "skipped": 2,
        "queued": False,
    }
    row = net.row(own)
    assert row.shared and row.area_id is None and row.department_id is None
    assert net.bulk([own], "abteilung", value=dept)["affected"] == 0
    # Eine aktive Art gibt es gemeinsam auch mit „Verwalten“ nicht
    net.boss()
    assert net.bulk([own], "art", kind="server")["affected"] == 0
    preview = net.bulk([own], "bereich", "preview", value=net.b)
    assert "Abteilung" in preview["warning"] and preview["samples"][0]["after"] == "B"
    net.bulk([own], "bereich", value=net.b)
    assert not net.row(own).shared and net.row(own).area_id == net.b
    table = sheet_rows(net.send("post", "/geraete/export", {"ids": [own, net.blank]}))
    assert "Gemeinsam genutzt" in table[0]
    assert {row[0]: "ja" in row for row in table[1:]} == {"BL-A": False, "BL-G": True}


@pytest.mark.db
def test_new_role_belongs_to_the_own_area(net: Shared) -> None:
    net.me()
    net.device("BL-R", "blende", shared=True, new_role=f"{PREFIX} Abdeckung")
    roles = {role["name"]: role for role in net.send("get", "/modelle")["roles"]}
    role = roles[f"{PREFIX} Abdeckung"]
    assert role["area"]["name"] == "A"
    device = next(d for d in net.send("get", "/geraete")["devices"] if d["name"] == "BL-R")
    net.send("delete", f"/geraete/{device['id']}")
    net.send("delete", f"/rollen/{role['id']}")


@pytest.mark.db
def test_changed_model_waits_for_admin(net: Shared) -> None:
    net.boss()
    net.plug(net.pid(net.panel_id, "1"), net.pid(net.sw[1], "SFP 1"))
    row = net.row(net.panel_id)
    model = net.db.scalars(select(RackModel).where(RackModel.name == row.model)).one()
    row.ports_outdated = True
    net.db.commit()
    net.me()
    found = net.send("get", f"/modelle/{model.id}/geraete")["devices"]
    assert [d["name"] for d in found] == ["PF-G"]
    assert "gemeinsam genutzt" in found[0]["change"]["problem"]


@pytest.mark.db
def test_not_counted_as_forgotten(net: Shared) -> None:
    net.login(["Netz.Admin"], "rack-netz")
    data = net.send("get", "/api/netz/bereiche")
    # SRV-1, PF-1 und PF-2 sind von früher ohne Bereich, die gemeinsamen zählen nicht
    assert data["unassigned_devices"] == 3


@pytest.mark.db
def test_database_keeps_it_unowned(net: Shared) -> None:
    net.db.rollback()
    with pytest.raises(IntegrityError):
        net.db.execute(
            text("UPDATE rack_devices SET area_id = :area WHERE id = :id"),
            {"area": net.a, "id": net.blank},
        )
    net.db.rollback()
