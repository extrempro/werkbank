"""ACL-Simulator: Matrix als Excel.

Der Browser berechnet die Matrix (Personen und Ordner) und schickt nur Pfade, Namen und Stufen.
Der Server baut daraus die Datei. Inhalte landen nicht im Audit-Log, nur die Größe.
"""

from typing import Annotated, Literal

from fastapi import APIRouter, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.tools.account import ToolsUser
from werkbank.modules.tools.acl_schema import MAX_NODES, MAX_PRINCIPALS

router = APIRouter(prefix="/api/tools/acl")

MAX_CELLS = 200_000

LEVELS: dict[str, str] = {
    "none": "Kein Zugriff",
    "traverse": "Durchgehen",
    "list": "Auflisten",
    "read": "Lesen",
    "modify": "Ändern",
    "full": "Vollzugriff",
}

Text = Annotated[str, StringConstraints(min_length=1, max_length=4000, pattern=r"\S")]
Name = Annotated[str, StringConstraints(min_length=1, max_length=120, pattern=r"\S")]
Level = Literal["none", "traverse", "list", "read", "modify", "full"]


class MatrixRowIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    person: Name
    levels: list[Level] = Field(max_length=MAX_NODES)


class MatrixIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    name: Name
    platform: Literal["windows", "linux"]
    network: bool
    folders: list[Text] = Field(min_length=1, max_length=MAX_NODES)
    rows: list[MatrixRowIn] = Field(max_length=MAX_PRINCIPALS)

    @model_validator(mode="after")
    def check_shape(self) -> MatrixIn:
        width = len(self.folders)
        if any(len(row.levels) != width for row in self.rows):
            raise ValueError("Jede Zeile braucht eine Stufe je Ordner.")
        if width * max(len(self.rows), 1) > MAX_CELLS:
            raise ValueError("Die Matrix ist zu groß.")
        return self


def _platform_text(body: MatrixIn) -> str:
    if body.platform == "linux":
        return "Linux"
    return "Windows über das Netz" if body.network else "Windows lokal"


@router.post("/matrix.xlsx")
def export_matrix(body: MatrixIn, request: Request, user: ToolsUser, db: DbDep) -> Response:
    """Ordner als Zeilen, Personen als Spalten, dazu ein Blatt mit den Stufen."""
    header: list[Cell] = ["Ordner", *[row.person for row in body.rows]]
    lines: list[list[Cell]] = [header]
    for index, folder in enumerate(body.folders):
        lines.append([folder, *[LEVELS[row.levels[index]] for row in body.rows]])
    info: list[list[Cell]] = [
        ["Angabe", "Wert"],
        ["Szenario", body.name],
        ["Plattform", _platform_text(body)],
        [LEVELS["none"], "keine der folgenden Stufen"],
        [LEVELS["traverse"], "nur durch den Ordner gehen"],
        [LEVELS["list"], "Inhalt sehen"],
        [LEVELS["read"], "Inhalt sehen und Dateien lesen"],
        [LEVELS["modify"], "anlegen, ändern und löschen"],
        [LEVELS["full"], "dazu Rechte ändern und Besitz übernehmen"],
    ]
    write_audit(
        db,
        module="tools",
        action="tools.acl_matrix_export",
        user_id=user.user_id,
        object_type="acl_matrix",
        ip=request.client.host if request.client else None,
        details={
            "plattform": body.platform,
            "ordner": len(body.folders),
            "personen": len(body.rows),
        },
    )
    db.commit()
    return download([Sheet("Matrix", lines), Sheet("Legende", info)], "acl-matrix.xlsx")
