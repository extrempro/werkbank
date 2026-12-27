"""Vorlagen für Eintritte: Aufgaben, Bereich, Frist. Ändern nur ``Bestand.Editor``."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.validation import plain_line
from werkbank.modules.inventory.api import Editor, ObjectId, _audit
from werkbank.modules.inventory.entries import SOFTWARE, STEPS_MAX, TemplateStep, step_problem
from werkbank.modules.inventory.entry_links import quota_infos
from werkbank.modules.inventory.exits_api import INVENTORY
from werkbank.modules.inventory.models import InventoryEntryTemplate

router = APIRouter(prefix="/api/inventory/entry-templates")

# Beim Anlegen wählt auch die Lizenzverwaltung eine Vorlage
Reader = Annotated[CurrentUser, Depends(require_roles(*INVENTORY, Role.LICENSE_MANAGER))]
TEMPLATES_MAX = 50


class TemplateIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    steps: list[TemplateStep] = Field(min_length=1, max_length=STEPS_MAX)
    # Nur beim Anlegen einer Kopie: Vorlage, deren Mail mitkommt
    mail_from: int | None = Field(default=None, ge=1, le=2_147_483_647)

    @field_validator("name")
    @classmethod
    def plain(cls, value: str) -> str:
        return plain_line(value, required=True)


class TemplateOut(BaseModel):
    id: int
    name: str
    steps: list[TemplateStep]
    # Es geht eine Mail am ersten Tag hinaus
    has_mail: bool = False


class TemplateListOut(BaseModel):
    templates: list[TemplateOut]


class QuotaChoiceOut(BaseModel):
    """Software, die eine Vorlage aufnehmen kann: ein Kontingent mit Personenliste."""

    id: int
    title: str


def templates_out(db: Session) -> list[TemplateOut]:
    rows = db.scalars(select(InventoryEntryTemplate).order_by(InventoryEntryTemplate.id))
    return [_out(row) for row in rows]


def _out(row: InventoryEntryTemplate) -> TemplateOut:
    out = TemplateOut.model_validate(row, from_attributes=True)
    out.has_mail = bool(row.mail)
    return out


def _load(db: Session, template_id: int) -> InventoryEntryTemplate:
    row = db.get(InventoryEntryTemplate, template_id, with_for_update=True)
    if row is None:
        raise HTTPException(status_code=404, detail="Diese Vorlage gibt es nicht mehr.")
    return row


def _lock(db: Session) -> None:
    """Eine Reihe für alle Änderungen: So bleibt der Name eindeutig und eine Vorlage übrig."""
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext("inventar:eintrittsvorlagen"))))


def _check(db: Session, body: TemplateIn, own_id: int | None) -> None:
    problem = step_problem(body.steps)
    if problem:
        raise HTTPException(status_code=422, detail=problem)
    known = quota_infos(db, [step.quota_id for step in body.steps if step.quota_id is not None])
    for step in body.steps:
        if step.kind != SOFTWARE:
            continue
        if step.quota_id not in known:
            raise HTTPException(
                status_code=422,
                detail=f"„{step.title}“: Das Kontingent gibt es nicht mehr.",
            )
        step.title = known[step.quota_id].title
    _lock(db)
    twin = db.scalar(
        select(InventoryEntryTemplate.id).where(
            func.lower(InventoryEntryTemplate.name) == func.lower(body.name)
        )
    )
    if twin is not None and twin != own_id:
        raise HTTPException(status_code=409, detail="Eine Vorlage mit diesem Namen gibt es schon.")


@router.get("")
def list_templates(user: Reader, db: DbDep) -> TemplateListOut:
    return TemplateListOut(templates=templates_out(db))


@router.get("/software")
def software_choices(user: Editor, db: DbDep) -> list[QuotaChoiceOut]:
    """Nur Namen: Vorlagen pflegt der IT-Bestand, die Software selbst hat eigene Rechte."""
    return [QuotaChoiceOut(id=row.id, title=row.title) for row in quota_infos(db).values()]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_template(request: Request, body: TemplateIn, user: Editor, db: DbDep) -> TemplateOut:
    _check(db, body, None)
    if (db.scalar(select(func.count(InventoryEntryTemplate.id))) or 0) >= TEMPLATES_MAX:
        raise HTTPException(
            status_code=409, detail=f"Mehr als {TEMPLATES_MAX} Vorlagen geht nicht."
        )
    source = db.get(InventoryEntryTemplate, body.mail_from) if body.mail_from else None
    row = InventoryEntryTemplate(
        name=body.name,
        steps=[step.model_dump() for step in body.steps],
        mail=source.mail if source else {},
    )
    db.add(row)
    db.flush()
    _audit(
        db,
        request,
        user,
        "eintrittsvorlage_angelegt",
        "eintrittsvorlage",
        row.id,
        {"aufgaben": len(body.steps)},
    )
    db.commit()
    return _out(row)


@router.put("/{template_id}")
def update_template(
    request: Request, template_id: ObjectId, body: TemplateIn, user: Editor, db: DbDep
) -> TemplateOut:
    """Gilt für neue Eintritte; laufende behalten ihre Aufgaben."""
    _check(db, body, template_id)
    row = _load(db, template_id)
    row.name = body.name
    row.steps = [step.model_dump() for step in body.steps]
    _audit(
        db,
        request,
        user,
        "eintrittsvorlage_geaendert",
        "eintrittsvorlage",
        row.id,
        {"aufgaben": len(body.steps)},
    )
    db.commit()
    return _out(row)


@router.delete("/{template_id}")
def delete_template(
    request: Request, template_id: ObjectId, user: Editor, db: DbDep
) -> TemplateListOut:
    _lock(db)
    row = _load(db, template_id)
    if db.scalar(select(func.count(InventoryEntryTemplate.id))) == 1:
        raise HTTPException(
            status_code=409, detail="Die letzte Vorlage bleibt, sonst ginge kein Eintritt mehr."
        )
    db.delete(row)
    _audit(db, request, user, "eintrittsvorlage_geloescht", "eintrittsvorlage", template_id)
    db.commit()
    return TemplateListOut(templates=templates_out(db))
