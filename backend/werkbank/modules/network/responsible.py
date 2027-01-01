"""Zuständig für Netze, DNS-Zonen, öffentliche IP-Blöcke, Racks und Geräte ist eine Abteilung aus
den Stammdaten des IT-Bestands.

Eine reine Angabe: Ändern darf, wer den Bereich des Eintrags pflegt (network/areas.py), DNS-Zonen
und öffentliche Blöcke, wer das Netz pflegt; sie haben keinen Bereich. Bis 0.336
stand hier eine Stelle. Einträge, deren Stelle keine Abteilung hatte, zeigen sie weiter, bis
jemand eine Abteilung wählt.
"""

from collections.abc import Iterable
from typing import Annotated, Any, Literal, Protocol

from fastapi import HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_DB_ID, MAX_IDS, BulkResult, Plan
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.departments import DepartmentRef
from werkbank.modules.inventory.models import InventoryDepartment, InventoryPosition
from werkbank.modules.inventory.personnel_list import KEEP


class Ref(BaseModel):
    id: int
    name: str


class ResponsibleOut(BaseModel):
    # Zuständige Abteilung; None nur bei älteren Einträgen, an denen noch eine Stelle steht
    department: DepartmentRef | None
    # Ältere Einträge: Nummer und Bezeichnung der Stelle und die Person darauf (leer: unbesetzt)
    position: str = ""
    name: str = ""
    oid: str | None = None
    # Seite der Stelle nur mit Recht im IT-Bestand
    link: str | None = None


def _position_text(row: InventoryPosition) -> str:
    return f"{row.number} {row.name}"


def _person_text(row: InventoryPosition, inventory: bool) -> str:
    """Person auf der Stelle. Den Namen von Personen ohne Konto (Freitext aus dem Stellenplan)
    sieht nur, wer im IT-Bestand liest; Namen mit Konto stehen auch im Profil."""
    if row.person_oid:
        return row.person_name
    return row.person_text if inventory or not row.person_text else "Person ohne Konto"


class DepartmentIn(BaseModel):
    """Zuständige Abteilung in den Eingaben für Netz, Rack und Gerät."""

    department_id: Annotated[int, Field(ge=1, le=MAX_DB_ID)] | None = None

    @model_validator(mode="before")
    @classmethod
    def no_position(cls, data: Any) -> Any:
        """Eine vor dem Update geöffnete Seite schickt noch die Stelle. Angenommen, nähme das
        Speichern die Abteilung unbemerkt heraus."""
        if isinstance(data, dict) and "position_id" in data:
            raise ValueError("Die Werkbank wurde aktualisiert. Bitte lade die Seite neu.")
        return data


class Assigned(Protocol):
    """Was Netz, Rack und Gerät für „Zuständig“ gemeinsam haben."""

    department_id: Any
    position_id: Any


def department_names(db: Session) -> dict[int, str]:
    """Abteilungen aus den Stammdaten des IT-Bestands, nach Name."""
    return {
        key: name
        for key, name in db.execute(
            select(InventoryDepartment.id, InventoryDepartment.name).order_by(
                func.lower(InventoryDepartment.name), InventoryDepartment.id
            )
        ).all()
    }


def check_department(db: Session, department_id: int | None) -> None:
    # Festhalten, damit die Abteilung nicht gleichzeitig gelöscht wird
    if (
        department_id is not None
        and db.get(InventoryDepartment, department_id, with_for_update=KEEP) is None
    ):
        raise HTTPException(status_code=422, detail="Diese Abteilung gibt es nicht.")


def require_department(db: Session, department_id: int | None) -> None:
    """Netze, VLANs, DNS-Zonen, öffentliche Blöcke, Racks und Geräte brauchen eine zuständige
    Abteilung, sobald es in den Stammdaten eine gibt. Der Server ergänzt sie nicht: Die Vorauswahl
    über den Bereich steht sichtbar in der Maske."""
    if department_id is None and db.scalar(select(InventoryDepartment.id).limit(1)) is not None:
        raise HTTPException(status_code=422, detail="Bitte die zuständige Abteilung wählen.")
    check_department(db, department_id)


def wanted_department(body: DepartmentIn, current: int | None) -> int | None:
    """Fehlt die Angabe (noch offene ältere Seite nach einem Update), bleibt die Abteilung."""
    return body.department_id if "department_id" in body.model_fields_set else current


class DepartmentBulk(BaseModel):
    """Mehrere DNS-Zonen oder Blöcke auf einmal einer Abteilung zuordnen"""

    ids: list[Annotated[int, Field(ge=1, le=MAX_DB_ID)]] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["abteilung"]
    value: Annotated[int, Field(ge=1, le=MAX_DB_ID)] | None = None


class Owned(Protocol):
    """Eintrag, an dem nur eine Abteilung stehen kann, nie eine ältere Stelle"""

    id: Any
    department_id: Any
    updated_by: Any
    updated_by_id: Any


def department_plan[T: Owned](
    db: Session, body: DepartmentBulk, found: Iterable[tuple[T, str]]
) -> Plan:
    """Vorschau zu `found` (Eintrag und Titel); prüft auch die gewählte Abteilung"""
    require_department(db, body.value)
    names = department_names(db)
    plan = Plan()
    rows = list(found)
    known = {row.id for row, _ in rows}
    for missing in dict.fromkeys(body.ids):
        if missing not in known:
            plan.add_blocked(missing, "gibt es nicht mehr")
    for row, title in rows:
        if row.department_id == body.value:
            plan.same.append(row.id)
        else:
            before, after = names.get(row.department_id or 0), names.get(body.value or 0)
            plan.add_change(row.id, title, before or "ohne", after or "ohne")
    return plan


def apply_departments[T: Owned](
    db: Session,
    user: CurrentUser,
    ip: str | None,
    kind: str,
    body: DepartmentBulk,
    plan: Plan,
    found: Iterable[tuple[T, str]],
) -> BulkResult:
    """Abteilung setzen und festhalten, was vorher galt: je 200 Einträge eine Zeile im Audit-Log.
    `kind` ist die Art des Eintrags dort, z. B. „zone“."""
    names, chosen, lines = department_names(db), set(plan.change), []
    for row, title in found:
        if row.id in chosen:
            lines.append(f"{row.id}: {title} (vorher {names.get(row.department_id or 0, 'ohne')})")
            row.department_id = body.value
            row.updated_by = user.display_name[:200]
            row.updated_by_id = user.user_id
    result = plan.result()
    parts = [lines[start : start + 200] for start in range(0, len(lines), 200)] or [[]]
    for number, part in enumerate(parts, start=1):
        write_audit(
            db,
            module="netz",
            action=f"{kind}.mehrfach_abteilung",
            user_id=user.user_id,
            object_type=kind,
            object_id="mehrere",
            ip=ip,
            details={
                "abteilung": body.value,
                "anzahl": result.affected,
                "gleich": result.unchanged,
                **({"teil": f"{number} von {len(parts)}"} if len(parts) > 1 else {}),
                "liste": part,
            },
        )
    db.commit()
    return result


def assign_department(row: Assigned, department_id: int | None) -> None:
    """Neue zuständige Abteilung; erst eine Änderung löst eine ältere Stelle ab."""
    if row.department_id != department_id:
        row.department_id = department_id
        row.position_id = None


def clear_responsible(row: Assigned) -> None:
    """„Zuständige austragen“ nimmt auch eine ältere Stelle heraus."""
    row.department_id = None
    row.position_id = None


def responsible_text(db: Session, row: Assigned) -> str:
    """Zuständige für Verlauf und Vorschau"""
    if row.department_id is not None:
        department = db.get(InventoryDepartment, row.department_id)
        return department.name if department else ""
    position = db.get(InventoryPosition, row.position_id) if row.position_id else None
    return _position_text(position) if position else ""


def responsible_out(
    row: Assigned,
    departments: dict[int, DepartmentRef],
    positions: dict[int, InventoryPosition],
    inventory: bool,
) -> ResponsibleOut | None:
    if row.department_id is not None:
        department = departments.get(row.department_id)
        return ResponsibleOut(department=department) if department else None
    position = positions.get(row.position_id or 0)
    if position is None:
        return None
    return ResponsibleOut(
        department=None,
        position=_position_text(position),
        name=_person_text(position, inventory),
        oid=position.person_oid,
        link=f"/bestand/stellen/{position.id}" if inventory else None,
    )


def responsible_cell(value: ResponsibleOut | None) -> str | None:
    """Zuständige als Text für Excel"""
    if value is None:
        return None
    return value.department.name if value.department else f"Stelle {value.position}"
