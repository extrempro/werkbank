"""Migration 0215: Farbe je Standort, Standort am öffentlichen Block."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from tests.conftest import BACKEND_DIR
from werkbank.core.palette import PALETTE

pytestmark = pytest.mark.db

# Nicht genutzter Adressbereich, damit der Test nichts anderes trifft
CIDR = "198.51.100.248/29"


def test_existing_sites_get_colors_and_blocks_stay_without(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    # Absteigend angelegt: Es zählt der Name, nicht die Reihenfolge der Anlage
    names = [f"Farbe {step:02}" for step in range(len(PALETTE) + 1)]
    away = [
        text("DELETE FROM net_ip_blocks WHERE cidr = :cidr").bindparams(cidr=CIDR),
        text("DELETE FROM inventory_sites WHERE name LIKE 'Farbe %'"),
        text("DELETE FROM inventory_cities WHERE name = 'Farbe-Stadt'"),
    ]
    try:
        command.downgrade(cfg, "0214")
        with engine.begin() as conn:
            assert conn.scalar(text("SELECT count(*) FROM inventory_sites")) == 0
            city = conn.scalar(
                text("INSERT INTO inventory_cities (name) VALUES ('Farbe-Stadt') RETURNING id")
            )
            for name in reversed(names):
                conn.execute(
                    text("INSERT INTO inventory_sites (city_id, name) VALUES (:city, :name)"),
                    {"city": city, "name": name},
                )
            conn.execute(
                text("INSERT INTO net_ip_blocks (cidr, version) VALUES (:cidr, 4)"), {"cidr": CIDR}
            )
        command.upgrade(cfg, "head")
        with engine.connect() as conn:
            colors = conn.scalars(text("SELECT color FROM inventory_sites ORDER BY name")).all()
            site = conn.execute(
                text("SELECT site_id FROM net_ip_blocks WHERE cidr = :cidr"), {"cidr": CIDR}
            ).one()
        assert colors == [*PALETTE, PALETTE[0]]
        assert site == (None,)
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            for statement in away:
                conn.execute(statement)
        engine.dispose()
