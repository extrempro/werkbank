"""Migration 0211: Steckerform auch an LWL-Anschlüssen."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

NAME = "Test 0211"
LIST = (
    '[{"kind": "lwl", "prefix": "Uplink", "plug": "SFP", "count": 4},'
    ' {"kind": "strom", "prefix": "Netzteil", "plug": "C14", "count": 1}]'
)


def test_forms_go_and_ports_stay(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])

    def run(query: str, **values: object) -> None:
        with engine.begin() as conn:
            conn.execute(text(query), {"name": NAME, **values})

    def read(query: str) -> object:
        with engine.connect() as conn:
            return conn.scalar(text(query), {"name": NAME})

    group = "SELECT plug FROM rack_port_groups WHERE prefix = :name"
    change = "UPDATE rack_port_groups SET plug = :plug WHERE prefix = :name"
    forms = (
        "SELECT jsonb_path_query_array({}, '$[*].plug') FROM rack_models m {} WHERE name = :name"
    )
    ports = forms.format("ports", "")
    layout = forms.format("layout", "JOIN rack_model_photos p ON p.model_id = m.id")
    former = (
        "SELECT jsonb_path_query_array(ports, '$[*].plug') FROM rack_model_names"
        " WHERE merged_as = :name"
    )
    former_layout = (
        "SELECT jsonb_path_query_array(p.layout, '$[*].plug') FROM rack_model_name_photos p"
        " JOIN rack_model_names n ON n.id = p.name_id WHERE n.merged_as = :name"
    )
    try:
        command.downgrade(cfg, "0210")
        run(
            "INSERT INTO rack_devices (name, kind, units, area_id)"
            " VALUES (:name, 'switch', 1, NULL)"
        )
        run(
            "INSERT INTO rack_port_groups (device_id, kind, prefix, side, rows, sort)"
            " SELECT id, 'lwl', CAST(:name AS text), 'vorn', 1, 0"
            " FROM rack_devices WHERE name = :name"
        )
        with pytest.raises(IntegrityError):
            run(change, plug="LC")
        command.upgrade(cfg, "0211")
        assert read(group) == ""
        run(change, plug="LC")
        with pytest.raises(IntegrityError):
            run(change, plug="C13")
        run(
            "INSERT INTO rack_models (name, kind, units, half_depth, ports)"
            " VALUES (:name, 'switch', 1, false, CAST(:ports AS jsonb))",
            ports=LIST,
        )
        run(
            "INSERT INTO rack_model_photos"
            " (model_id, side, content_type, data, etag, width, height, layout)"
            " SELECT id, 'vorn', 'image/webp', '', 'x', 1, 1, CAST(:layout AS jsonb)"
            " FROM rack_models WHERE name = :name",
            layout=LIST,
        )
        # Zum Trennen gemerkte Angaben eines zusammengelegten Modells
        run(
            "INSERT INTO rack_model_names (model_id, name, merged_as, ports)"
            " SELECT id, 'Test 0211 alt', name, ports FROM rack_models WHERE name = :name"
        )
        run(
            "INSERT INTO rack_model_name_photos"
            " (name_id, side, content_type, data, etag, width, height, layout)"
            " SELECT id, 'vorn', 'image/webp', '', 'x', 1, 1, ports"
            " FROM rack_model_names WHERE merged_as = :name"
        )
        command.downgrade(cfg, "0210")
        assert read(group) == ""
        # Die Form bei Strom kannte schon die Version davor
        assert read(ports) == read(layout) == ["", "C14"]
        assert read(former) == read(former_layout) == ["", "C14"]
    finally:
        command.upgrade(cfg, "head")
        run("DELETE FROM rack_devices WHERE name = :name")
        run("DELETE FROM rack_models WHERE name = :name")
        engine.dispose()
