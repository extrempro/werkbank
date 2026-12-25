"""Split the backend test files into parts that run as parallel CI jobs.

Usage: test_parts.py <test directory> <part> <number of parts>

Prints the test files of the part, one per line. Every file belongs to exactly one part, chosen
by a checksum of its name. New test files are picked up without any upkeep, and a new or changed
file never moves another one: the neighbours of a test only change with the number of parts.

Exit code 1 if the arguments are invalid or the part would be empty (pytest without files
would silently run something else than intended).
"""

import sys
import zlib
from pathlib import Path


def part_of(name: str, parts: int) -> int:
    """The part of a file name, from 1, the same on every machine."""
    return zlib.crc32(name.encode()) % parts + 1


def main() -> int:
    try:
        directory, part, parts = Path(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3])
    except (IndexError, ValueError):
        print(__doc__, file=sys.stderr)
        return 1
    if not 1 <= part <= parts:
        print(f"::error::Teil {part} von {parts} gibt es nicht", file=sys.stderr)
        return 1
    # Dieselben Namen, die pytest von sich aus sammelt
    files = {*directory.rglob("test_*.py"), *directory.rglob("*_test.py")}
    names = sorted(path.as_posix() for path in files if part_of(path.name, parts) == part)
    if not names:
        print(f"::error::Keine Testdateien für Teil {part} von {parts}", file=sys.stderr)
        return 1
    print("\n".join(names))
    return 0


if __name__ == "__main__":
    sys.exit(main())
