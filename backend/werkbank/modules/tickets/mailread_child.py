"""Eigener Prozess zu ``mailread.py``: Mail von der Standardeingabe, Ergebnis zur Ausgabe."""

import resource
import sys
from pathlib import Path


def main() -> int:
    cpu, memory = int(sys.argv[1]), int(sys.argv[2])
    resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu + 1))
    resource.setrlimit(resource.RLIMIT_AS, (memory, memory))
    # Gestartet mit -I: Der Ordner der Anwendung steht sonst nicht im Suchpfad
    sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
    from werkbank.modules.tickets.mailparse import MailUnreadableError, parse
    from werkbank.modules.tickets.mailread import EXIT_UNREADABLE, pack

    raw = sys.stdin.buffer.read()
    try:
        result = pack(parse(raw))
    except MailUnreadableError, MemoryError:
        return EXIT_UNREADABLE
    sys.stdout.buffer.write(result)
    sys.stdout.buffer.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
