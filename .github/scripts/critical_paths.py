"""Check that a change to security-critical paths also updates the security record.

Usage: critical_paths.py <pattern file> <file with changed paths, one per line>

Patterns: one glob per line, relative to the repository root; "**" matches any number of
directories, "*" any characters within one name. Lines starting with "#" are comments.
Exit code 1 if a critical path changed and the security record did not.
"""

import re
import sys
from pathlib import Path

RECORD = "docs/security/asvs-l2.md"


def to_regex(pattern: str) -> re.Pattern[str]:
    out = ""
    i = 0
    while i < len(pattern):
        if pattern.startswith("**", i):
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


def load_patterns(path: Path) -> list[re.Pattern[str]]:
    lines = path.read_text(encoding="utf-8").splitlines()
    return [to_regex(line.strip()) for line in lines if line.strip() and not line.startswith("#")]


def critical(changed: list[str], patterns: list[re.Pattern[str]]) -> list[str]:
    return [name for name in changed if any(p.match(name) for p in patterns)]


def main() -> int:
    patterns = load_patterns(Path(sys.argv[1]))
    changed = [line.strip() for line in Path(sys.argv[2]).read_text().splitlines() if line.strip()]
    hits = critical(changed, patterns)
    if not hits:
        print("Keine sicherheitskritischen Pfade geändert.")
        return 0
    print("Sicherheitskritische Pfade geändert:")
    for name in hits:
        print(f"  {name}")
    if RECORD in changed:
        print(f"{RECORD} wurde ergänzt.")
        return 0
    print(
        f"::error::Sicherheitskritische Pfade geändert, aber {RECORD} nicht ergänzt. "
        "Nachprüfung mit unabhängigem Prüfer durchführen und im Nachweis festhalten."
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())
