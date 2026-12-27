"""Setzt ein PDF in einem eigenen Prozess (aufgerufen von pdf.py, nie importiert).

Der Prozess bekommt keine Umgebungsvariablen der Werkbank, hat feste Grenzen für Rechenzeit,
Speicher und Dateigröße und liest nur seinen Arbeitsordner. Aufruf: render.py ORDNER pdf|png
"""

import contextlib
import json
import os
import resource
import sys
from pathlib import Path
from typing import Literal

CPU_SECONDS = 60
# Der Container hat 1 GB, die Werkbank selbst braucht davon etwa 250 MB
MEMORY = 700 * 1024**2
FILE_SIZE = 200 * 1024**2
PREVIEW_PPI = 80


def main() -> None:
    folder = Path(sys.argv[1])
    form: Literal["pdf", "png"] = "pdf" if sys.argv[2] == "pdf" else "png"
    resource.setrlimit(resource.RLIMIT_CPU, (CPU_SECONDS, CPU_SECONDS))
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY, MEMORY))
    resource.setrlimit(resource.RLIMIT_FSIZE, (FILE_SIZE, FILE_SIZE))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    # Wird im Container der Speicher knapp, soll dieser Prozess enden und nicht die Werkbank
    with contextlib.suppress(OSError):
        Path("/proc/self/oom_score_adj").write_text("1000", encoding="ascii")
    # Wenige Threads: Jeder bekommt eigenen Speicher, und die Werkbank soll weiter antworten
    os.environ["RAYON_NUM_THREADS"] = "2"
    import typst

    fonts = typst.Fonts(
        include_system_fonts=False,
        include_embedded_fonts=False,
        font_paths=[str(Path(__file__).parent / "fonts")],
    )

    def compile_file(name: str, target: Literal["pdf", "png"]) -> bytes | list[bytes]:
        # Mehrere Seiten kommen bei PNG als Liste, anders als die Typangaben des Pakets sagen
        result: bytes | list[bytes] = typst.compile(
            str(folder / name),
            root=str(folder),
            font_paths=fonts,
            ignore_system_fonts=True,
            format=target,
            ppi=PREVIEW_PPI if target == "png" else None,
        )
        return result

    def readable(name: str) -> bool:
        """Lässt sich das Bild lesen? Geprüft ist beim Hochladen nur sein Anfang."""
        (folder / "bild.typ").write_text(f'#image("{name}")', encoding="utf-8")
        try:
            compile_file("bild.typ", "pdf")
        except typst.TypstError:
            return False
        return True

    try:
        result = compile_file("vorlage.typ", form)
    except typst.TypstError:
        # Ein beschädigtes Bild soll nicht die ganze Datei verhindern
        data = json.loads((folder / "daten.json").read_text(encoding="utf-8"))
        broken = {path.name for path in folder.glob("bild-*") if not readable(path.name)}
        if not broken:
            raise

        def drop(value: object) -> None:
            if isinstance(value, dict):
                if value.get("file") in broken:
                    value["file"] = None
                for child in value.values():
                    drop(child)
            elif isinstance(value, list):
                for child in value:
                    drop(child)

        drop(data["pages"])
        if data["logo"] in broken:
            data["logo"] = None
        (folder / "daten.json").write_text(json.dumps(data), encoding="utf-8")
        result = compile_file("vorlage.typ", form)
    if form == "pdf":
        (folder / "seite.pdf").write_bytes(
            b"".join([result] if isinstance(result, bytes) else result)
        )
        return
    for index, page in enumerate([result] if isinstance(result, bytes) else result, start=1):
        (folder / f"seite-{index:04}.png").write_bytes(page)


if __name__ == "__main__":
    main()
