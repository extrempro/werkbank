"""Personalliste lesen (für den Abgleich mit dem gemeinsamen Stellenplan, `inventory.staff_import`).

Die Datei wird nicht gespeichert: Blätter und Zeilen gehen an den Browser zurück, Vorschau und
Übernehmen bekommen sie wieder.
"""

from fastapi import HTTPException, Request, status

from werkbank.modules.budget.xlsx_read import XlsxError, read_sheets
from werkbank.modules.licensing.importer import Table, sheet_table, suggest_roles

FILE_MAX_BYTES = 10 * 1024 * 1024
XLSX_TYPES = {
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/octet-stream",
}


def check_file_type(request: Request) -> None:
    """Vor dem Lesen der Datei: nur Excel"""
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type not in XLSX_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Nur Excel-Dateien (.xlsx)."
        )


def parse_personnel_file(data: bytes) -> list[tuple[Table, list[str]]]:
    """Alle sichtbaren Blätter der Personalliste (wird nicht gespeichert). Je Blatt mit Kopfzeile
    und Zeilen: Tabelle und vorgeschlagene Spaltenrollen."""
    try:
        sheets = read_sheets(data)
    except XlsxError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(error)
        ) from error
    result: list[tuple[Table, list[str]]] = []
    for name, sheet in sheets:
        table = sheet_table(name, sheet)
        if table is None or not table.rows:
            continue
        result.append((table, suggest_roles(table.headers)))
    if not result:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="In der Datei steht kein Blatt mit einer Kopfzeile und Zeilen darunter.",
        )
    return result
