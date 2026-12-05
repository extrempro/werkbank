"""ACL-Simulator: eigene Szenarien speichern, Verlauf und Aufräumen.

Jede Person sieht nur ihre eigenen Szenarien; fremde Kennungen ergeben 404. Der Inhalt wird
mit derselben Prüfung wie im Browser geprüft (``acl_schema``) und landet nie im Log oder im
Audit-Log, dort stehen nur Kennung, Größe und Plattform.

Aufräumen (täglich, nur mit eingerichteter Verbindung zu Entra): Szenarien gelöschter Konten
sofort, deaktivierter Konten nach 30 Tagen. Ist Entra nicht erreichbar, ändert der Lauf nichts.
"""

import logging
import uuid
from datetime import datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Path, Request, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep
from werkbank.core.models import User
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.people import PeopleError, PersonLookup, graph_person_lookup
from werkbank.modules.tools.account import ToolsUser
from werkbank.modules.tools.acl_schema import ScenarioError, validate_scenario
from werkbank.modules.tools.models import AclOwnerState, AclScenario, AclScenarioVersion

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/tools/acl/scenarios")

MAX_SCENARIOS = 100
MAX_VERSIONS = 20
INACTIVE_DAYS = 30

CLEANUP_JOB = "acl_szenarien_aufraeumen"
CLEANUP_INTERVAL = timedelta(days=1)

ScenarioId = Annotated[int, Path(ge=1)]
VersionId = Annotated[int, Path(ge=1)]


class ScenarioIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: dict[str, Any]
    # Stand, auf dem die Änderung beruht; fehlt nur beim Anlegen
    revision: int | None = Field(default=None, ge=1)


class ScenarioSummary(BaseModel):
    id: int
    name: str
    platform: str
    revision: int
    updated_at: datetime


class ScenarioOut(ScenarioSummary):
    content: dict[str, Any]


class VersionOut(BaseModel):
    id: int
    revision: int
    name: str
    created_at: datetime


class DeletedOut(BaseModel):
    deleted: bool


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")


def _own(db: Session, user: ToolsUser, scenario_id: int) -> AclScenario:
    row = db.get(AclScenario, scenario_id)
    if row is None or row.user_id != user.user_id:
        raise _not_found()
    return row


def _checked(content: dict[str, Any]) -> dict[str, Any]:
    try:
        return validate_scenario(content)
    except ScenarioError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"errors": error.errors},
        ) from None


def _summary(row: AclScenario) -> ScenarioSummary:
    return ScenarioSummary(
        id=row.id,
        name=row.name,
        platform=row.platform,
        revision=row.revision,
        updated_at=row.updated_at,
    )


def _out(row: AclScenario) -> ScenarioOut:
    return ScenarioOut(**_summary(row).model_dump(), content=row.content)


def _version(db: Session, row: AclScenario, now: datetime) -> None:
    db.add(
        AclScenarioVersion(
            scenario_id=row.id,
            revision=row.revision,
            name=row.name,
            content=row.content,
            created_at=now,
        )
    )
    db.flush()
    keep = select(AclScenarioVersion.id).where(AclScenarioVersion.scenario_id == row.id)
    keep = keep.order_by(AclScenarioVersion.revision.desc()).limit(MAX_VERSIONS)
    db.execute(
        delete(AclScenarioVersion).where(
            AclScenarioVersion.scenario_id == row.id,
            AclScenarioVersion.id.not_in(keep.scalar_subquery()),
        )
    )


def _audit(
    db: Session, request: Request, user: ToolsUser, action: str, row: AclScenario | int
) -> None:
    details: dict[str, Any] = {}
    object_id = row if isinstance(row, int) else row.id
    if isinstance(row, AclScenario):
        details = {"plattform": row.platform, "stand": row.revision}
    write_audit(
        db,
        module="tools",
        action=f"tools.acl_szenario_{action}",
        user_id=user.user_id,
        object_type="acl_szenario",
        object_id=str(object_id),
        ip=request.client.host if request.client else None,
        details=details,
    )


def _apply(row: AclScenario, content: dict[str, Any]) -> None:
    row.content = content
    row.name = str(content["name"])
    row.platform = str(content["platform"])


@router.get("")
def list_scenarios(user: ToolsUser, db: DbDep) -> list[ScenarioSummary]:
    rows = db.scalars(
        select(AclScenario)
        .where(AclScenario.user_id == user.user_id)
        .order_by(AclScenario.updated_at.desc(), AclScenario.id.desc())
    ).all()
    return [_summary(row) for row in rows]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_scenario(body: ScenarioIn, request: Request, user: ToolsUser, db: DbDep) -> ScenarioOut:
    content = _checked(body.content)
    count = db.scalar(
        select(func.count()).select_from(AclScenario).where(AclScenario.user_id == user.user_id)
    )
    if (count or 0) >= MAX_SCENARIOS:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Du hast schon {MAX_SCENARIOS} Szenarien. Lösche zuerst eines.",
        )
    now = now_utc()
    row = AclScenario(user_id=user.user_id, revision=1, created_at=now, updated_at=now)
    _apply(row, content)
    db.add(row)
    db.flush()
    _version(db, row, now)
    _audit(db, request, user, "angelegt", row)
    db.commit()
    return _out(row)


@router.get("/{scenario_id}")
def get_scenario(user: ToolsUser, db: DbDep, scenario_id: ScenarioId) -> ScenarioOut:
    return _out(_own(db, user, scenario_id))


@router.put("/{scenario_id}")
def save_scenario(
    body: ScenarioIn,
    request: Request,
    user: ToolsUser,
    db: DbDep,
    scenario_id: ScenarioId,
) -> ScenarioOut:
    row = _own(db, user, scenario_id)
    content = _checked(body.content)
    if body.revision != row.revision:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Das Szenario wurde inzwischen an anderer Stelle gespeichert. "
            "Lade es neu oder speichere unter neuem Namen.",
        )
    now = now_utc()
    _apply(row, content)
    row.revision += 1
    row.updated_at = now
    _version(db, row, now)
    _audit(db, request, user, "gespeichert", row)
    db.commit()
    return _out(row)


@router.get("/{scenario_id}/versions")
def list_versions(user: ToolsUser, db: DbDep, scenario_id: ScenarioId) -> list[VersionOut]:
    row = _own(db, user, scenario_id)
    versions = db.scalars(
        select(AclScenarioVersion)
        .where(AclScenarioVersion.scenario_id == row.id)
        .order_by(AclScenarioVersion.revision.desc())
    ).all()
    return [
        VersionOut(id=v.id, revision=v.revision, name=v.name, created_at=v.created_at)
        for v in versions
    ]


@router.post("/{scenario_id}/versions/{version_id}/restore")
def restore_version(
    request: Request,
    user: ToolsUser,
    db: DbDep,
    scenario_id: ScenarioId,
    version_id: VersionId,
) -> ScenarioOut:
    row = _own(db, user, scenario_id)
    version = db.get(AclScenarioVersion, version_id)
    if version is None or version.scenario_id != row.id:
        raise _not_found()
    if version.revision == row.revision:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Das ist schon der aktuelle Stand."
        )
    now = now_utc()
    _apply(row, _checked(version.content))
    row.revision += 1
    row.updated_at = now
    _version(db, row, now)
    _audit(db, request, user, "zurueckgeholt", row)
    db.commit()
    return _out(row)


@router.delete("/{scenario_id}")
def delete_scenario(
    request: Request, user: ToolsUser, db: DbDep, scenario_id: ScenarioId
) -> DeletedOut:
    row = _own(db, user, scenario_id)
    db.delete(row)
    _audit(db, request, user, "geloescht", scenario_id)
    db.commit()
    return DeletedOut(deleted=True)


# --- Aufräumen ---------------------------------------------------------------------------


def cleanup_scenarios(db: Session, lookup: PersonLookup, now: datetime | None = None) -> int:
    """Löscht Szenarien gelöschter Konten sofort und deaktivierter nach 30 Tagen.

    Gibt die Zahl gelöschter Szenarien zurück. Bei einem Fehler von Entra bleibt alles, wie es ist.
    """
    now = now or now_utc()
    owners = db.execute(
        select(User.id, User.entra_oid)
        .where(User.id.in_(select(AclScenario.user_id).distinct()))
        .order_by(User.id)
    ).all()
    removed = 0
    for user_id, oid in owners:
        try:
            person = lookup(oid)
        except PeopleError:
            logger.warning("ACL-Szenarien: Entra nicht erreichbar, Aufräumen übersprungen")
            db.rollback()
            return 0
        state = db.get(AclOwnerState, user_id)
        if state is None:
            state = AclOwnerState(user_id=user_id, checked_at=now)
            db.add(state)
        state.checked_at = now
        if person is not None and person.enabled:
            state.inactive_since = None
            continue
        if person is not None and state.inactive_since is None:
            state.inactive_since = now
        due = person is None or (
            state.inactive_since is not None
            and now - state.inactive_since >= timedelta(days=INACTIVE_DAYS)
        )
        if due:
            removed += _remove_all(
                db, user_id, "konto_geloescht" if person is None else "konto_deaktiviert"
            )
    db.commit()
    return removed


def _remove_all(db: Session, user_id: uuid.UUID, reason: str) -> int:
    result = db.execute(delete(AclScenario).where(AclScenario.user_id == user_id))
    count = int(getattr(result, "rowcount", 0) or 0)
    if count:
        write_audit(
            db,
            module="tools",
            action="tools.acl_szenarien_aufgeraeumt",
            object_type="person",
            object_id=str(user_id),
            details={"anzahl": count, "grund": reason},
        )
    return count


def cleanup_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    """Täglicher Auftrag; nur mit eingerichteter Verbindung zu Entra."""
    try:
        lookup = graph_person_lookup(settings)
    except PeopleError:
        return
    cleanup_scenarios(db, lookup)
