"""Prüfskript für sicherheitskritische Pfade: nur die eigene Version geändert zählt nicht."""

import importlib.util
import json
import subprocess
from pathlib import Path
from types import ModuleType

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / ".github" / "scripts" / "critical_paths.py"


def load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("critical_paths", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


paths = load()


def npm(version: str, **deps: str) -> str:
    return json.dumps({"name": "beispiel", "version": version, "dependencies": deps})


def lock(version: str, dep: str = "1.0.0") -> str:
    return json.dumps(
        {
            "name": "beispiel",
            "version": version,
            "lockfileVersion": 3,
            "packages": {
                "": {"name": "beispiel", "version": version},
                "node_modules/paket": {"version": dep, "integrity": f"sha512-{dep}"},
            },
        }
    )


def pyproject(version: str, dep: str = "paket>=1") -> str:
    return f'[project]\nname = "beispiel"\nversion = "{version}"\ndependencies = ["{dep}"]\n'


def uv_lock(version: str, dep: str = "1.0.0", source: str = 'editable = "."') -> str:
    return (
        "version = 1\n\n"
        f'[[package]]\nname = "beispiel"\nversion = "{version}"\nsource = {{ {source} }}\n\n'
        f'[[package]]\nname = "paket"\nversion = "{dep}"\n'
        'source = { registry = "https://pypi.org/simple" }\n'
    )


def test_only_the_own_version_does_not_count() -> None:
    check = paths.only_version_changed
    assert check(npm("1.0.0", a="^1"), npm("1.1.0", a="^1"), "frontend/package.json")
    assert check(lock("1.0.0"), lock("1.1.0"), "e2e/package-lock.json")
    assert check(pyproject("1.0.0"), pyproject("1.1.0"), "backend/pyproject.toml")
    assert check(uv_lock("1.0.0"), uv_lock("1.1.0"), "backend/uv.lock")
    assert check(
        uv_lock("1.0.0", source='virtual = "."'),
        uv_lock("1.1.0", source='virtual = "."'),
        "backend/uv.lock",
    )


def test_dependencies_and_everything_else_still_count() -> None:
    check = paths.only_version_changed
    assert not check(npm("1.0.0", a="^1"), npm("1.1.0", a="^2"), "frontend/package.json")
    assert not check(npm("1.0.0", a="^1"), npm("1.0.0", a="^1", b="^1"), "package.json")
    assert not check(lock("1.0.0"), lock("1.1.0", dep="1.0.1"), "package-lock.json")
    assert not check(pyproject("1.0.0"), pyproject("1.1.0", "paket>=2"), "pyproject.toml")
    # Die Version eines fremden Pakets im Lockfile ist keine eigene Version.
    assert not check(uv_lock("1.0.0"), uv_lock("1.0.0", dep="1.0.1"), "uv.lock")
    assert not check(
        uv_lock("1.0.0", source='registry = "https://pypi.org/simple"'),
        uv_lock("1.1.0", source='registry = "https://pypi.org/simple"'),
        "uv.lock",
    )
    # Nicht lesbar, andere Datei oder kein bekanntes Format: zählt.
    assert not check("{", npm("1.0.0"), "package.json")
    assert not check("[]", "[]", "package.json")
    assert not check(pyproject("1.0.0"), "kaputt =", "pyproject.toml")
    assert not check("a", "a", "Dockerfile")


def test_without_shas_nothing_is_skipped(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("BASE_SHA", raising=False)
    monkeypatch.delenv("HEAD_SHA", raising=False)
    assert paths.version_only(["frontend/package.json"]) == set()


def test_types_are_compared_exactly() -> None:
    check = paths.only_version_changed
    old = json.dumps({"version": "1.0.0", "private": True})
    assert not check(old, json.dumps({"version": "1.1.0", "private": 1}), "package.json")
    assert not check(
        '[project]\nversion = "1"\nflag = true\n',
        '[project]\nversion = "2"\nflag = 1\n',
        "pyproject.toml",
    )
    # Zu tief verschachtelt: zählt als geändert, kein Absturz.
    deep = '{"version": "1", "a": ' + "[" * 100_000 + "]" * 100_000 + "}"
    assert not check(deep, deep.replace('"1"', '"2"', 1), "package.json")


def git(repo: Path, *args: str) -> str:
    result = subprocess.run(  # noqa: S603
        ["git", "-C", str(repo), *args],  # noqa: S607
        capture_output=True,
        text=True,
        check=True,
    )
    return result.stdout.strip()


@pytest.fixture
def repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    git(tmp_path, "init", "-q", "-b", "main")
    git(tmp_path, "config", "user.email", "test@example.com")
    git(tmp_path, "config", "user.name", "Test")
    git(tmp_path, "config", "core.symlinks", "true")
    (tmp_path / "app").mkdir()
    (tmp_path / "app" / "package.json").write_text(npm("1.0.0", a="^1"), encoding="utf-8")
    git(tmp_path, "add", "-A")
    git(tmp_path, "commit", "-q", "-m", "basis")
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("BASE_SHA", git(tmp_path, "rev-parse", "HEAD"))
    return tmp_path


def commit(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "aenderung")
    monkeypatch.setenv("HEAD_SHA", git(repo, "rev-parse", "HEAD"))


def test_version_bump_in_a_regular_file_is_skipped(
    repo: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (repo / "app" / "package.json").write_text(npm("1.1.0", a="^1"), encoding="utf-8")
    commit(repo, monkeypatch)
    assert paths.version_only(["app/package.json"]) == {"app/package.json"}


def test_symlink_and_mode_change_count(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Ein Symlink, dessen Ziel wie der alte Inhalt aussieht, ist keine reine Versionsänderung.
    target = npm("1.0.0", a="^1")
    (repo / "app" / "package.json").unlink()
    (repo / "app" / "package.json").symlink_to(target.replace("/", "_"))
    commit(repo, monkeypatch)
    assert paths.version_only(["app/package.json"]) == set()

    (repo / "app" / "package.json").unlink()
    (repo / "app" / "package.json").write_text(npm("1.0.0", a="^1"), encoding="utf-8")
    (repo / "app" / "package.json").chmod(0o755)
    commit(repo, monkeypatch)
    monkeypatch.setenv("BASE_SHA", git(repo, "rev-parse", "HEAD~1"))
    assert paths.version_only(["app/package.json"]) == set()


def test_invalid_utf8_counts(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    (repo / "app" / "package.json").write_bytes(b'{"version": "1.1.0", "a": "\xff"}')
    commit(repo, monkeypatch)
    assert paths.version_only(["app/package.json"]) == set()


def test_toml_dates_differ_from_text() -> None:
    old = '[project]\nversion = "1"\nd = 1979-05-27\n'
    assert not paths.only_version_changed(
        old, '[project]\nversion = "2"\nd = "1979-05-27"\n', "pyproject.toml"
    )
    assert paths.only_version_changed(old, old.replace('"1"', '"2"'), "pyproject.toml")
