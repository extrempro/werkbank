"""Migration 0192: Aus den Nummern an den Netzen werden VLANs."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

NAME = "Test 0192"
# Netz, Name, Nummer, Standort, Bereich
NETS = (
    ("10.91.0.0/24", "Clients A", 20, "a", "eins"),
    ("10.91.1.0/24", "Clients A2", 20, "a", "zwei"),
    ("10.91.2.0/24", "Clients B", 20, "b", "eins"),
    # Eins ohne Standort: Dann gilt die Nummer überall
    ("10.91.3.0/24", "Telefone A", 30, "a", "eins"),
    ("10.91.4.0/24", "Telefone", 30, None, "eins"),
    ("10.91.5.0/24", "Ohne", None, "a", "eins"),
)


def test_numbers_become_entries(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(cfg, "0191")
        assert "net_vlans" not in inspect(engine).get_table_names()
        with engine.begin() as conn:
            city = conn.scalar(
                text("INSERT INTO inventory_cities (name) VALUES (:name) RETURNING id"),
                {"name": NAME},
            )
            sites = {
                key: conn.scalar(
                    text(
                        "INSERT INTO inventory_sites (name, city_id) VALUES (:name, :city) "
                        "RETURNING id"
                    ),
                    {"name": f"{NAME} {key}", "city": city},
                )
                for key in ("a", "b")
            }
            areas = {
                key: conn.scalar(
                    text("INSERT INTO net_areas (name) VALUES (:name) RETURNING id"),
                    {"name": f"{NAME} {key}"},
                )
                for key in ("eins", "zwei")
            }
            for cidr, name, number, site, area in NETS:
                conn.execute(
                    text(
                        "INSERT INTO net_subnets (cidr, version, name, vlan, site_id, area_id) "
                        "VALUES (:cidr, 4, :name, :vlan, :site, :area)"
                    ),
                    {
                        "cidr": cidr,
                        "name": name,
                        "vlan": number,
                        "site": sites.get(site or ""),
                        "area": areas[area],
                    },
                )
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            vlans = conn.execute(
                text("SELECT number, name, site_id, area_id FROM net_vlans ORDER BY number, name")
            ).all()
            # Einziges Netz: Das VLAN heißt wie das Netz; verschiedene Bereiche: keiner
            assert [tuple(row) for row in vlans] == [
                (20, "Clients B", sites["b"], areas["eins"]),
                (20, "VLAN 20", sites["a"], None),
                (30, "VLAN 30", None, areas["eins"]),
            ]
            linked = conn.execute(
                text(
                    "SELECT n.cidr, v.name FROM net_subnets n LEFT JOIN net_vlans v "
                    "ON v.id = n.vlan_id ORDER BY n.cidr"
                )
            ).all()
            assert [row[1] for row in linked] == [
                *("VLAN 20", "VLAN 20", "Clients B", "VLAN 30", "VLAN 30"),
                None,
            ]
        command.downgrade(cfg, "0191")
        with engine.begin() as conn:
            back = conn.scalars(text("SELECT vlan FROM net_subnets ORDER BY cidr")).all()
            assert back == [entry[2] for entry in NETS]
    finally:
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM net_subnets WHERE cidr LIKE '10.91.%'"))
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM net_areas WHERE name LIKE 'Test 0192%'"))
            conn.execute(text("DELETE FROM inventory_sites WHERE name LIKE 'Test 0192%'"))
            conn.execute(text("DELETE FROM inventory_cities WHERE name LIKE 'Test 0192%'"))
        engine.dispose()
