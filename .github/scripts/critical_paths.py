"""Check that a change to security-critical paths also updates the security record.

Usage: critical_paths.py <pattern file> <changed paths> [<all repository files>]

Path files are NUL-separated (git ... -z) or newline-separated. Patterns: one glob per line,
relative to the repository root; "**" matches any number of directories, "*" any characters
within one name. Lines starting with "#" are comments.

Exit code 1 if a critical path changed and the security record did not, or if a pattern
matches no file of the repository (the list would silently go stale).

Version bumps: every release raises the project's own version in the package manifests and
lock files. A change to one of VERSION_FILES counts as critical unless the file at the merge
base of BASE_SHA and HEAD_SHA (environment) and at HEAD_SHA is the same apart from the
project's own version. Anything else - a dependency, a script, a setting, a file that cannot
be read or parsed, missing SHAs - still counts as critical.
"""

import json
import os
import re
import subprocess
import sys
import tomllib
from collections.abc import Callable
from pathlib import Path
from typing import Any

RECORD = "docs/security/asvs-l2.md"


def to_regex(pattern: str) -> re.Pattern[str]:
    out = ""
    i = 0
    while i < len(pattern):
        if pattern.startswith("**/", i):
            out += "(?:.*/)?"
            i += 3
        elif pattern.startswith("**", i):
            out += ".*"
            i += 2
        elif pattern[i] == "*":
            out += "[^/]*"
            i += 1
        elif pattern[i] == "?":
            out += "[^/]"
            i += 1
        else:
            out += re.escape(pattern[i])
            i += 1
    return re.compile(f"^{out}$")


def load_patterns(path: Path) -> list[tuple[str, re.Pattern[str]]]:
    lines = path.read_text(encoding="utf-8").splitlines()
    return [
        (line.strip(), to_regex(line.strip()))
        for line in lines
        if line.strip() and not line.lstrip().startswith("#")
    ]


def read_paths(path: Path) -> list[str]:
    raw = path.read_text(encoding="utf-8")
    parts = raw.split("\0") if "\0" in raw else raw.splitlines()
    return [part.strip() for part in parts if part.strip()]


def critical(changed: list[str], patterns: list[tuple[str, re.Pattern[str]]]) -> list[str]:
    return [name for name in changed if any(rx.match(name) for _, rx in patterns)]


def _without_npm_version(data: Any) -> Any:
    """package.json / package-lock.json without the project's own version."""
    if not isinstance(data, dict):
        raise ValueError("kein Objekt")
    data = dict(data)
    data.pop("version", None)
    packages = data.get("packages")
    if isinstance(packages, dict) and isinstance(packages.get(""), dict):
        root = dict(packages[""])
        root.pop("version", None)
        data["packages"] = {**packages, "": root}
    return data


def _without_pyproject_version(data: Any) -> Any:
    project = data.get("project")
    if not isinstance(project, dict):
        raise ValueError("kein [project]")
    return {**data, "project": {key: value for key, value in project.items() if key != "version"}}


def _without_uv_version(data: Any) -> Any:
    """uv.lock without the version of the project itself (source editable or virtual ".")."""
    packages = data.get("package")
    if not isinstance(packages, list):
        raise ValueError("keine Pakete")
    own = [{"editable": "."}, {"virtual": "."}]
    return {
        **data,
        "package": [
            {key: value for key, value in entry.items() if key != "version"}
            if isinstance(entry, dict) and entry.get("source") in own
            else entry
            for entry in packages
        ],
    }


def _json(text: str) -> Any:
    return json.loads(text)


def _toml(text: str) -> Any:
    return tomllib.loads(text)


# File name -> (parser, the content without the project's own version)
VERSION_FILES: dict[str, tuple[Callable[[str], Any], Callable[[Any], Any]]] = {
    "package.json": (_json, _without_npm_version),
    "package-lock.json": (_json, _without_npm_version),
    "pyproject.toml": (_toml, _without_pyproject_version),
    "uv.lock": (_toml, _without_uv_version),
}


# Als Tupel in einer Konstante: läuft so auch mit dem Python des Runners (vor 3.14).
PARSE_ERRORS = (ValueError, TypeError, AttributeError, RecursionError)


def _canonical(data: Any) -> str:
    """Typgenauer Vergleich: true, 1 und 1.0 sind verschieden (anders als bei ==)."""
    return json.dumps(data, sort_keys=True, ensure_ascii=True, allow_nan=False, default=_typed)


def _typed(value: Any) -> dict[str, str]:
    """TOML-Datum und -Zeit mit Typkennung, damit sie nicht einem gleich lautenden Text gleichen."""
    return {"__typ__": type(value).__name__, "wert": value.isoformat()}


def only_version_changed(old: str, new: str, name: str) -> bool:
    """True if both texts parse and are equal apart from the project's own version."""
    entry = VERSION_FILES.get(Path(name).name)
    if entry is None:
        return False
    parse, strip = entry
    try:
        return _canonical(strip(parse(old))) == _canonical(strip(parse(new)))
    except PARSE_ERRORS:
        return False


def _git(*args: str) -> str | None:
    """git ohne Shell, Argumente als Liste (SHAs aus dem Workflow, Pfade aus git diff).

    None bei Fehler oder wenn die Ausgabe kein UTF-8 ist (dann zählt die Datei als geändert).
    """
    result = subprocess.run(  # noqa: S603
        ["git", *args],  # noqa: S607
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        return None
    try:
        return result.stdout.decode("utf-8")
    except UnicodeDecodeError:
        return None


# Nur eine normale Datei; ein Symlink (120000) oder ausführbare Datei zählt als geändert.
REGULAR_FILE = "100644"


def _is_regular_file(revision: str, name: str) -> bool:
    listing = _git("-c", "core.quotePath=false", "ls-tree", "-z", revision, "--", name)
    if listing is None:
        return False
    lines = [line for line in listing.split("\0") if line]
    if len(lines) != 1:
        return False
    meta, _, path = lines[0].partition("\t")
    parts = meta.split()
    return len(parts) == 3 and parts[0] == REGULAR_FILE and parts[1] == "blob" and path == name


def version_only(names: list[str]) -> set[str]:
    """Changed files among names whose change is only the project's own version."""
    base, head = os.environ.get("BASE_SHA", ""), os.environ.get("HEAD_SHA", "")
    if not base or not head:
        return set()
    merge_base = _git("merge-base", base, head)
    if merge_base is None:
        return set()
    start = merge_base.strip()
    out: set[str] = set()
    for name in names:
        if Path(name).name not in VERSION_FILES:
            continue
        if not (_is_regular_file(start, name) and _is_regular_file(head, name)):
            continue
        old, new = _git("show", f"{start}:{name}"), _git("show", f"{head}:{name}")
        if old is not None and new is not None and only_version_changed(old, new, name):
            out.add(name)
    return out


def stale(files: list[str], patterns: list[tuple[str, re.Pattern[str]]]) -> list[str]:
    return [text for text, rx in patterns if not any(rx.match(name) for name in files)]


def main() -> int:
    patterns = load_patterns(Path(sys.argv[1]))
    changed = read_paths(Path(sys.argv[2]))
    status = 0
    if len(sys.argv) > 3:
        unused = stale(read_paths(Path(sys.argv[3])), patterns)
        for text in unused:
            print(f"::error::Muster trifft keine Datei: {text}")
        if unused:
            status = 1
    hits = critical(changed, patterns)
    bumped = version_only(hits)
    for name in sorted(bumped):
        print(f"Nur die Version geändert, zählt nicht: {name}")
    hits = [name for name in hits if name not in bumped]
    if not hits:
        print("Keine sicherheitskritischen Pfade geändert.")
        return status
    print("Sicherheitskritische Pfade geändert:")
    for name in hits:
        print(f"  {name}")
    if RECORD in changed:
        print(f"{RECORD} wurde ergänzt.")
        return status
    print(
        f"::error::Sicherheitskritische Pfade geändert, aber {RECORD} nicht ergänzt. "
        "Nachprüfung mit unabhängigem Prüfer durchführen und im Nachweis festhalten."
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())
