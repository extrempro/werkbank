"""Check that a change to security-critical paths also updates the security record.

Usage: critical_paths.py <pattern file> <changed paths> [<all repository files>]

Path files are NUL-separated (git ... -z) or newline-separated. Patterns: one glob per line,
relative to the repository root; "**" matches any number of directories, "*" any characters
within one name. Lines starting with "#" are comments.

Exit code 1 if a critical path changed and the security record did not, or if a pattern
matches no file of the repository (the list would silently go stale).
"""

import re
import sys
from pathlib import Path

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
