"""Eigener Prozess zu ``report_read.py``: PDF von der Standardeingabe, Ergebnis zur Ausgabe."""

import resource
import sys
from pathlib import Path

UNREADABLE = 3


def main() -> int:
    cpu, memory, pages_max, text_max = (int(value) for value in sys.argv[1:5])
    resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu + 1))
    resource.setrlimit(resource.RLIMIT_AS, (memory, memory))
    # Der Prozess liest nur: keine Datei schreiben
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    # Gestartet mit -I: Der Ordner der Anwendung steht sonst nicht im Suchpfad
    sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
    import pypdfium2

    from werkbank.modules.racks.report import read_report
    from werkbank.modules.racks.report_read import pack

    try:
        document = pypdfium2.PdfDocument(sys.stdin.buffer.read())
        if len(document) > pages_max:
            return UNREADABLE
        pages: list[str] = []
        left = text_max
        for page in document:
            text = page.get_textpage().get_text_bounded().replace("\r", "")
            left -= len(text)
            if left < 0:
                return UNREADABLE
            pages.append(text)
        result = pack(read_report(pages))
    except pypdfium2.PdfiumError, MemoryError:
        return UNREADABLE
    sys.stdout.buffer.write(result)
    sys.stdout.buffer.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
