"""Migration 0209: „Stacking“ ist eine feste Art, frühere Schreibweisen zählen dazu."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

NAME = "Test 0209"
PORTS = (
    '[{"kind": "kupfer", "prefix": "", "count": 24, "poe": {"role": "liefert"}},'
    ' {"kind": "STACKING", "prefix": "Stack", "count": 2, "poe": {"role": "liefert"}}]'
)
LAYOUT = '[{"kind": "Stacking", "prefix": "Stack", "holes": []}, {"kind": "Konsole"}]'


def test_own_kind_becomes_known(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])

    def run(query: str, **values: object) -> None:
        with engine.begin() as conn:
            conn.execute(text(query), {"name": NAME, **values})

    def read(query: str) -> object:
        with engine.connect() as conn:
            return conn.scalar(text(query), {"name": NAME})

    def model_kinds() -> object:
        return read(
            "SELECT jsonb_path_query_array(ports, '$[*].kind') FROM rack_models WHERE name = :name"
        )

    group = "SELECT kind FROM rack_port_groups WHERE prefix = :name"
    port = (
        "SELECT p.poe || p.poe_standard FROM rack_ports p"
        " JOIN rack_port_groups g ON g.id = p.group_id WHERE g.prefix = :name"
    )
    layout = (
        "SELECT layout FROM rack_model_photos p"
        " JOIN rack_models m ON m.id = p.model_id WHERE m.name = :name"
    )
    try:
        command.downgrade(cfg, "0208")
        run(
            "INSERT INTO rack_devices (name, kind, units, area_id)"
            " VALUES (:name, 'switch', 1, NULL)"
        )
        run(
            "INSERT INTO rack_port_groups (device_id, kind, prefix, side, rows, sort)"
            " SELECT id, 'stackING', CAST(:name AS text), 'hinten', 1, 0"
            " FROM rack_devices WHERE name = :name"
        )
        run(
            "INSERT INTO rack_devices (name, kind, units, area_id)"
            " VALUES (CAST(:name AS text) || ' B', 'switch', 1, NULL)"
        )
        run(
            "INSERT INTO rack_runs (name, kind, count, a_device_id, b_device_id)"
            " SELECT a.name, 'STACKING', 1, a.id, b.id FROM rack_devices a, rack_devices b"
            " WHERE a.name = :name AND b.name = CAST(:name AS text) || ' B'"
        )
        run(
            "INSERT INTO rack_ports (group_id, number, poe, poe_standard)"
            " SELECT id, 1, 'liefert', 'at' FROM rack_port_groups WHERE prefix = :name"
        )
        run(
            "INSERT INTO rack_models (name, kind, units, half_depth, ports)"
            " VALUES (:name, 'switch', 1, false, CAST(:ports AS jsonb))",
            ports=PORTS,
        )
        run(
            "INSERT INTO rack_model_photos"
            " (model_id, side, content_type, data, etag, width, height, layout)"
            " SELECT id, 'hinten', 'image/webp', '', 'x', 1, 1, CAST(:layout AS jsonb)"
            " FROM rack_models WHERE name = :name",
            layout=LAYOUT,
        )
        command.upgrade(cfg, "0209")
        assert read(group) == "stacking"
        assert read("SELECT kind FROM rack_runs WHERE name = :name") == "stacking"
        assert read(port) == ""
        assert model_kinds() == ["kupfer", "stacking"]
        # PoE bleibt am Kupfer
        poe = "SELECT jsonb_path_query_array(ports, '$[*].poe') FROM rack_models WHERE name = :name"
        assert read(poe) == [{"role": "liefert"}, None]
        assert read(layout) == [
            {"kind": "stacking", "prefix": "Stack", "holes": []},
            {"kind": "Konsole"},
        ]
        command.downgrade(cfg, "0208")
        assert read(group) == "Stacking"
        assert model_kinds() == ["kupfer", "Stacking"]
    finally:
        command.upgrade(cfg, "head")
        run("DELETE FROM rack_runs WHERE name = :name")
        run("DELETE FROM rack_devices WHERE starts_with(name, :name)")
        run("DELETE FROM rack_models WHERE name = :name")
        engine.dispose()
