"""Aufteilung der Backend-Tests auf parallele CI-Jobs: kein Test fehlt, keiner läuft doppelt."""

import importlib.util
import re
import subprocess
import sys
from pathlib import Path
from types import ModuleType

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / ".github" / "scripts" / "test_parts.py"
TESTS = Path(__file__).resolve().parent


def load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("ci_test_parts", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ci = load()


def run(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603
        [sys.executable, str(SCRIPT), *args], capture_output=True, text=True, check=False
    )


@pytest.mark.parametrize("parts", [1, 2, 3, 7])
def test_every_test_file_in_exactly_one_part(parts: int) -> None:
    found: list[str] = []
    for part in range(1, parts + 1):
        result = run(str(TESTS), str(part), str(parts))
        assert result.returncode == 0
        found += result.stdout.splitlines()
    assert sorted(found) == sorted(path.as_posix() for path in TESTS.rglob("test_*.py"))


def test_a_new_file_does_not_move_others(tmp_path: Path) -> None:
    for name in ("a", "b", "c", "d", "e"):
        (tmp_path / f"test_{name}.py").touch()
    before = [run(str(tmp_path), str(part), "2").stdout.splitlines() for part in (1, 2)]
    (tmp_path / "test_aa.py").write_text("x = 1\n" * 1000)
    after = [run(str(tmp_path), str(part), "2").stdout.splitlines() for part in (1, 2)]
    new = (tmp_path / "test_aa.py").as_posix()
    assert before == [[name for name in names if name != new] for names in after]


def test_ci_lists_every_part_once() -> None:
    """Fehlt eine Zahl in der Liste oder steht sie doppelt, liefe ein Teil der Tests nie."""
    workflow = (SCRIPT.parents[1] / "workflows" / "ci.yml").read_text(encoding="utf-8")
    lists = re.findall(r"^ +part: \[([\d, ]+)\]$", workflow, re.MULTILINE)
    assert len(lists) == 2
    for text in lists:
        numbers = [int(number) for number in text.split(",")]
        assert numbers == list(range(1, len(numbers) + 1))


@pytest.mark.parametrize("args", [[], ["x"], ["1", "a"], ["0", "3"], ["4", "3"], ["1", "0"]])
def test_invalid_arguments_fail(args: list[str]) -> None:
    result = run(str(TESTS), *args)
    assert result.returncode == 1
    assert result.stdout == ""


def test_empty_part_fails(tmp_path: Path) -> None:
    (tmp_path / "test_a.py").touch()
    part = ci.part_of("test_a.py", 2)
    assert run(str(tmp_path), str(part), "2").returncode == 0
    assert run(str(tmp_path), str(3 - part), "2").returncode == 1
