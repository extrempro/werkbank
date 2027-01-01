"""Mehrfachaktionen ab 500 Einträgen im Hintergrund (design.md „Mehrfachbearbeitung und Export“).

Jede Liste mit Mehrfachaktion trägt ihre Ausführung mit `register_bulk` ein: dieselbe Funktion
läuft sofort (unter 500 Einträgen, die sich ändern) oder als Auftrag im Worker. Der Auftrag
führt sie mit den Rechten der Person aus, die ihn gestartet hat (frisch aus der Datenbank), und
meldet das Ergebnis über die Glocke, mit den Gründen für Übersprungenes.
"""

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, ValidationError
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.bulk import BulkResult, Plan
from werkbank.core.locks import busy_as_503
from werkbank.core.models import NotificationKind, User
from werkbank.core.notifications import Event, dispatch
from werkbank.core.permissions import effective_roles
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.worker.jobs import enqueue

# Ab so vielen Einträgen, die sich ändern, läuft die Aktion im Hintergrund
BACKGROUND_FROM = 500
BULK_JOB = "kern.mehrfachaktion"

Runner = Callable[[Session, Settings, CurrentUser, Any, str | None], BulkResult]


@dataclass(frozen=True)
class BulkRunner:
    run: Runner
    model: type[BaseModel]
    # Einzahl und Mehrzahl für die Meldung, z. B. („Stelle“, „Stellen“)
    noun: tuple[str, str]
    # Liste, zu der die Meldung führt
    link: str
    # Rollen, von denen die Person mindestens eine braucht (im Hintergrund erneut geprüft)
    roles: tuple[str, ...]


RUNNERS: dict[str, BulkRunner] = {}


def register_bulk(
    name: str,
    model: type[BaseModel],
    noun: tuple[str, str],
    link: str,
    roles: tuple[str, ...],
) -> Callable[[Runner], Runner]:
    def wrap(run: Runner) -> Runner:
        RUNNERS[name] = BulkRunner(run=run, model=model, noun=noun, link=link, roles=roles)
        return run

    return wrap


def run_bulk(
    db: Session,
    settings: Settings,
    name: str,
    user: CurrentUser,
    body: BaseModel,
    ip: str | None,
    plan: Plan,
) -> BulkResult:
    """Sofort ausführen oder ab BACKGROUND_FROM Änderungen als Auftrag eintragen."""
    runner = RUNNERS[name]
    if len(plan.change) < BACKGROUND_FROM:
        with busy_as_503(db):
            return runner.run(db, settings, user, body, ip)
    enqueue(
        db,
        BULK_JOB,
        payload={
            "runner": name,
            "user_id": str(user.user_id),
            "body": body.model_dump(mode="json"),
            "ip": ip,
            "reasons": {reason: len(ids) for reason, ids in plan.blocked.items()},
        },
    )
    db.commit()
    result = plan.result()
    result.queued = True
    return result


def _actor(db: Session, user_id: uuid.UUID) -> CurrentUser | None:
    """Die Person mit ihren aktuellen Rechten; None, wenn es das Konto nicht mehr gibt."""
    user = db.get(User, user_id)
    if user is None:
        return None
    now = now_utc()
    return CurrentUser(
        user_id=user.id,
        session_id=uuid.UUID(int=0),
        display_name=user.display_name,
        email=user.email,
        roles=tuple(effective_roles(user)),
        authenticated_at=now,
        expires_at=now + timedelta(minutes=5),
    )


def _title(runner: BulkRunner, result: BulkResult, reasons: dict[str, int]) -> str:
    one, many = runner.noun
    noun = one if result.affected == 1 else many
    text = f"Mehrfachaktion fertig: {result.affected} {noun} geändert"
    if result.unchanged:
        text += f", {result.unchanged} schon so"
    if result.skipped:
        why = "; ".join(f"{count}: {reason}" for reason, count in reasons.items())
        text += f", {result.skipped} übersprungen" + (f" ({why})" if why else "")
    return text[:300]


def bulk_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    """Auftrag im Worker: Mehrfachaktion ausführen und über die Glocke melden."""
    runner = RUNNERS.get(str(payload.get("runner", "")))
    if runner is None:
        raise ValueError(f"Unbekannte Mehrfachaktion: {payload.get('runner')}")
    user_id = uuid.UUID(str(payload["user_id"]))
    actor = _actor(db, user_id)
    if actor is None:
        return
    if not actor.has_any_role(*runner.roles):
        # Rechte inzwischen entzogen: nichts ausführen, aber Bescheid geben
        _notify(
            db,
            runner,
            user_id,
            "Mehrfachaktion nicht ausgeführt: Dir fehlt inzwischen das Recht dazu.",
        )
        return
    try:
        body = runner.model.model_validate(payload["body"])
    except ValidationError:
        # Vor einem Update vorgemerkt, und die Angaben passen nicht mehr
        _notify(
            db,
            runner,
            user_id,
            "Mehrfachaktion nicht ausgeführt: Bitte starte sie noch einmal.",
        )
        return
    # Jeder Eintrag wird beim Ausführen erneut geprüft (Plan wie im Endpunkt)
    try:
        with busy_as_503(db):
            result = runner.run(db, settings, actor, body, payload.get("ip"))
    except HTTPException as exc:
        # Seit dem Start hat sich etwas geändert, das die ganze Aktion ausschließt, oder eine
        # andere Änderung hält die Einträge fest
        db.rollback()
        _notify(db, runner, user_id, f"Mehrfachaktion nicht ausgeführt: {exc.detail}"[:300])
        return
    reasons = {str(key): int(value) for key, value in (payload.get("reasons") or {}).items()}
    _notify(db, runner, user_id, _title(runner, result, reasons))


def _notify(db: Session, runner: BulkRunner, user_id: uuid.UUID, title: str) -> None:
    """Meldet das Ergebnis über die Glocke, nur der Person, die die Aktion gestartet hat."""
    # Beim ersten Lauf einer Art meldet dispatch nichts (Bestand gilt als gemeldet). Hier gibt
    # es keinen Bestand, also muss die Art schon als beobachtet gelten.
    if db.get(NotificationKind, BULK_JOB) is None:
        db.add(NotificationKind(kind=BULK_JOB, started_at=now_utc()))
        db.flush()
    dispatch(
        db,
        [
            Event(
                kind=BULK_JOB,
                key=f"{runner.link}:{user_id}:{now_utc().isoformat()}",
                title=title,
                link=runner.link,
                user_ids=frozenset({user_id}),
            )
        ],
    )
    db.commit()
