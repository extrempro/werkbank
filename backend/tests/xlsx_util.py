"""Hilfen zum Lesen der Excel-Exporte in Tests (nur Inline-Text und Zahlen)."""

import io
import re
import zipfile
from xml.sax.saxutils import unescape

_ROW = re.compile(r"<row [^>]*>(.*?)</row>", re.S)
_CELL = re.compile(r'<c r="([A-Z]+)\d+"[^>]*>(?:<is><t[^>]*>(.*?)</t></is>|<v>(.*?)</v>)</c>', re.S)


def sheet_rows(content: bytes, sheet: int = 1) -> list[list[str]]:
    """Zeilen eines Blatts als Texte; leere Zellen fehlen (keine Lücken)."""
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        xml = archive.read(f"xl/worksheets/sheet{sheet}.xml").decode()
    return [
        [unescape(text or number) for _ref, text, number in _CELL.findall(row)]
        for row in _ROW.findall(xml)
    ]
