"""Lizenzverwaltung: jede Regel der Abweichungen einzeln, mit Schlüssel und Einzelheiten.

Die Schlüssel stehen in `lic_deviations_seen` („bewusst so gelassen“, schon gemeldet). Ändern sie
sich, gelten entschiedene Abweichungen wieder als offen.
"""

from collections.abc import Iterator
from datetime import UTC, datetime

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_licensing import SKU_E3, SKU_F3, dept
from tests.test_licensing import db as licensing_db  # noqa: F401
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.licensing.deviations import Deviation, compute
from werkbank.modules.licensing.models import (
    LicAccount,
    LicGroupMember,
    LicPackage,
    LicPosition,
    LicQuota,
    LicQuotaMember,
)

NOW = datetime(2026, 12, 1, tzinfo=UTC)
INA = "aaaaaaaa-0000-0000-0000-000000000001"

pytestmark = pytest.mark.db


class Plan:
    """Legt Pakete, Stellen, Kontingente und Mitglieder direkt in der Datenbank an."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.department = dept(db, "Regeln")

    def pack(self, name: str, kind: str = "basis", sku: str = SKU_E3, read: bool = True) -> int:
        row = LicPackage(
            name=name,
            group_oid=f"gruppe-{name}"[:36],
            group_name=name,
            kind=kind,
            sku_id=sku,
            fetched_at=NOW if read else None,
            members=0 if read else None,
        )
        self.db.add(row)
        self.db.flush()
        return row.id

    def position(self, number: str, *packs: int, person: str | None = INA) -> int:
        stelle = InventoryPosition(
            number=number, name="Technik", person_oid=person, person_name="Ina" if person else ""
        )
        self.db.add(stelle)
        self.db.flush()
        row = self.db.scalars(
            select(LicPosition).where(LicPosition.inventory_position_id == stelle.id)
        ).one()
        row.packages = [pack for pid in packs if (pack := self.db.get(LicPackage, pid))]
        self.db.flush()
        return row.id

    def member(self, *packs: int, oid: str = INA, enabled: bool = True) -> None:
        for pack in packs:
            self.db.add(LicGroupMember(package_id=pack, oid=oid, name="Ina", enabled=enabled))

    def quota(self, pack: int | None, amount: int = 1) -> int:
        row = LicQuota(
            department_id=self.department, name="Aushilfen", package_id=pack, amount=amount
        )
        self.db.add(row)
        self.db.flush()
        return row.id

    def join(self, quota: int, oid: str = INA, guest: bool = False, gone: bool = False) -> None:
        self.db.add(
            LicQuotaMember(
                quota_id=quota,
                person_oid=oid,
                person_name="Ina",
                is_guest=guest,
                missing_since=NOW if gone else None,
            )
        )

    def found(self) -> list[Deviation]:
        self.db.commit()
        self.db.expire_all()
        return compute(self.db)

    def details(self) -> dict[str, str]:
        return {item.key: item.detail for item in self.found()}


@pytest.fixture
def plan(licensing_db: Session) -> Iterator[Plan]:  # noqa: F811
    licensing_db.execute(delete(LicAccount))
    licensing_db.commit()
    yield Plan(licensing_db)
    licensing_db.rollback()
    licensing_db.execute(delete(LicAccount))
    licensing_db.commit()


def test_nothing_to_report(plan: Plan) -> None:
    full, extra = plan.pack("E3"), plan.pack("Visio", "zusatz")
    plan.position("R-1", full, extra)
    plan.position("R-2", full, person=None)
    plan.member(full, extra)
    assert plan.found() == []


def test_position_without_plan(plan: Plan) -> None:
    full = plan.pack("E3")
    first, second = plan.position("R-1"), plan.position("R-2")
    plan.member(full)
    found = [item for item in plan.found() if item.kind == "ohne_plan"]
    assert {(item.key, item.detail, item.position_id) for item in found} == {
        (
            f"ohne_plan:{row}:{INA}",
            f"Stelle {number} Technik plant keine Lizenz, Person ist in E3",
            row,
        )
        for row, number in ((first, "R-1"), (second, "R-2"))
    }
    # Eine Stelle plant etwas: Die andere ohne Plan ist dann in Ordnung
    row = plan.db.get(LicPosition, second)
    pack = plan.db.get(LicPackage, full)
    assert row is not None and pack is not None
    row.packages = [pack]
    assert {item.kind for item in plan.found()} == {"doppelte_stelle"}


def test_position_not_in_group(plan: Plan) -> None:
    full, limited, unread = plan.pack("E3"), plan.pack("F3"), plan.pack("Neu", "zusatz", read=False)
    row = plan.position("R-1", full, unread)
    # Zum Paket ohne gelesene Mitglieder lässt sich noch nichts sagen
    assert plan.details() == {
        f"nicht_in_gruppe:{row}:{INA}:{full}": "Stelle R-1 Technik plant „E3“"
    }
    plan.member(limited)
    found = plan.found()
    assert [(item.key, item.detail, item.package_id) for item in found] == [
        (f"anderes_paket:{row}:{INA}:{full}", "Geplant „E3“, in F3", full)
    ]


def test_group_members(plan: Plan) -> None:
    full, limited = plan.pack("E3"), plan.pack("F3")
    plan.member(full, limited, enabled=False)
    assert plan.details() == {
        f"ohne_stelle:{INA}": "In E3, F3",
        f"deaktiviert:{INA}": "In E3, F3",
        f"mehrere_pakete:{INA}": "E3, F3",
    }
    # Ein Konto des Tenants ohne Stelle klärt man nur unter „Konten ohne Stelle“
    plan.db.add(LicAccount(oid=INA, name="Ina"))
    assert plan.found() == []
    row = plan.position("R-1", full, limited)
    assert {(item.kind, item.position_id) for item in plan.found()} == {
        ("deaktiviert", row),
        ("mehrere_pakete", row),
    }


def test_unplanned_group(plan: Plan) -> None:
    full, visio, project = plan.pack("E3"), plan.pack("Visio", "zusatz"), plan.pack("P1", "zusatz")
    row = plan.position("R-1", full)
    plan.member(full, project, visio)
    found = plan.found()
    assert [(item.key, item.detail) for item in found] == [
        (f"ungeplant:{INA}:{visio},{project}", "In P1, Visio, geplant E3")
    ]
    assert (found[0].package_id, found[0].position_id) == (visio, row)
    # Fehlt zugleich ein geplantes Paket, ist es nur „anderes Paket“
    plan.db.execute(delete(LicGroupMember).where(LicGroupMember.package_id == full))
    assert [item.kind for item in plan.found()] == ["anderes_paket"]


def test_several_places(plan: Plan) -> None:
    row = plan.position("R-1")
    plan.position("R-2")
    quota = plan.quota(None, amount=5)
    plan.join(quota)
    found = plan.found()
    assert [(item.key, item.level, item.detail) for item in found] == [
        (f"doppelte_stelle:{INA}", "hinweis", "Technik, Technik, Kontingent Aushilfen")
    ]
    assert (found[0].position_id, found[0].quota_id) == (row, quota)


def test_quota_members(plan: Plan) -> None:
    full, limited = plan.pack("E3"), plan.pack("F3")
    quota = plan.quota(full, amount=3)
    plan.join(quota)
    assert plan.details() == {
        f"nicht_in_gruppe:k{quota}:{INA}:{full}": "Kontingent Aushilfen plant „E3“"
    }
    plan.member(limited)
    assert plan.details() == {
        f"anderes_paket:k{quota}:{INA}:{full}": "Kontingent Aushilfen plant „E3“, in F3"
    }
    # In einer anderen Gruppe, die eine Stelle plant: Es fehlt nur das Paket des Kontingents
    plan.position("R-1", limited)
    assert plan.details() == {
        f"nicht_in_gruppe:k{quota}:{INA}:{full}": "Kontingent Aushilfen plant „E3“, in F3",
        f"doppelte_stelle:{INA}": "Technik, Kontingent Aushilfen",
    }


def test_quota_guests_and_deleted_accounts(plan: Plan) -> None:
    full = plan.pack("E3")
    quota = plan.quota(full, amount=3)
    other, gone = INA[:-1] + "2", INA[:-1] + "3"
    plan.join(quota, guest=True)
    plan.join(quota, oid=other, guest=True)
    # Gelöschte Konten fallen von selbst weg
    plan.join(quota, oid=gone, gone=True)
    plan.member(full, oid=other)
    text = "Kontingent Aushilfen, in Entra kein Mitglied mehr, sondern Gast"
    assert plan.details() == {
        f"jetzt_gast:k{quota}:{INA}": f"{text}, nicht in der Gruppe des Pakets",
        f"jetzt_gast:k{quota}:{other}": text,
    }


def test_amounts(plan: Plan) -> None:
    full, f3 = plan.pack("E3"), plan.pack("F3", sku=SKU_F3)
    quota = plan.quota(full, amount=1)
    for number in range(1, 3):
        oid = f"{INA[:-1]}{number}"
        plan.join(quota, oid=oid)
        plan.member(full, oid=oid)
    # Gekauft sind 10 mal E3 und 5 mal F3; freie Stellen zählen mit
    for number in range(6):
        plan.position(f"R-{number}", f3, person=None)
    found = plan.found()
    assert [(item.key, item.detail) for item in found] == [
        (f"kontingent_voll:{quota}", "2 Personen, vorgesehen 1"),
        (f"ueberplant:{SKU_F3}", "6 geplant, 5 gekauft"),
    ]
