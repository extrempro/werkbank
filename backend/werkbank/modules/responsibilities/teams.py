"""Teams aus Microsoft Teams in den Zuständigkeiten: Suche, Angaben und Besitzer aus Entra.

Nur lesend mit der App „Werkbank Collector“ (`GroupMember.Read.All` bzw. `Group.Read.All`, schon
für Lizenzgruppen und Ticket-Bereiche vergeben; docs/berechtigungen.md). Die Werkbank ändert in
Entra und Teams nichts. Teams trägt die IT selbst ein (entschieden: kein automatischer Import
aller Teams); ihre Besitzer gleicht ein täglicher Auftrag ab.
"""

import logging
import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import Any, NoReturn, Protocol

import httpx
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.deps import SettingsDep
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.people import search_term
from werkbank.modules.m365_config.utcm import (
    GRAPH_URL,
    UtcmClient,
    UtcmError,
    graph_token_provider,
)
from werkbank.modules.responsibilities.models import Team, TeamOwner

logger = logging.getLogger(__name__)

SYNC_JOB = "zustaendigkeiten.teams"
SYNC_INTERVAL = timedelta(hours=24)
HTTP_TIMEOUT_SECONDS = 30
QUICK_TIMEOUT_SECONDS = 10
MAX_HITS = 15
_OID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
_TEAM_FILTER = "resourceProvisioningOptions/Any(x:x eq 'Team')"


class TeamsError(RuntimeError):
    """Entra ist nicht erreichbar oder nicht eingerichtet. Der Text ist kurz und ohne Interna
    (Details stehen im Log)."""


def _short(exc: UtcmError) -> str:
    """Kurzer Text für Oberfläche und Team: Status, keine Fehlertexte von Graph."""
    if exc.status in (401, 403):
        return "Die Werkbank darf die Gruppe in Entra nicht lesen."
    if exc.status == 404:
        return "Die Gruppe gibt es in Entra nicht."
    if exc.status == 429:
        return "Entra hat zu viele Anfragen gemeldet. Bitte später noch einmal."
    return "Entra ist nicht erreichbar."


@dataclass(frozen=True)
class TeamInfo:
    oid: str
    name: str
    description: str
    # Gruppe ist ein Team (sonst eine andere Microsoft-365-Gruppe)
    is_team: bool


@dataclass(frozen=True)
class Owner:
    oid: str
    name: str
    enabled: bool


class TeamDirectory(Protocol):
    def search(self, query: str) -> list[TeamInfo]: ...

    def team(self, oid: str) -> TeamInfo | None: ...

    def owners(self, oid: str) -> list[Owner]: ...


def _text(value: Any, limit: int) -> str:
    """Text aus Entra: ohne Steuer- und Formatzeichen, einzeilig, gekürzt."""
    if not isinstance(value, str):
        return ""
    visible = "".join(
        " " if unicodedata.category(char) in {"Cc", "Cf", "Cs", "Zl", "Zp"} else char
        for char in value
    )
    return " ".join(visible.split())[:limit]


def _info(item: dict[str, Any]) -> TeamInfo | None:
    oid = item.get("id")
    if not isinstance(oid, str) or not _OID.match(oid):
        return None
    options = item.get("resourceProvisioningOptions")
    return TeamInfo(
        oid=oid.lower(),
        name=_text(item.get("displayName"), 256),
        description=_text(item.get("description"), 500),
        is_team=isinstance(options, list) and "Team" in options,
    )


class GraphTeamDirectory(UtcmClient):
    def search(self, query: str) -> list[TeamInfo]:
        term = search_term(query)
        if len(term) < 2:
            return []
        data = self._json(
            "GET",
            f"{GRAPH_URL}/groups",
            params={
                "$search": f'"displayName:{term}"',
                "$filter": _TEAM_FILTER,
                "$select": "id,displayName,description,resourceProvisioningOptions",
                "$orderby": "displayName",
                "$top": str(MAX_HITS),
                "$count": "true",
            },
            headers={"ConsistencyLevel": "eventual"},
        )
        hits = [_info(item) for item in data.get("value") or [] if isinstance(item, dict)]
        return [hit for hit in hits if hit is not None and hit.is_team]

    def team(self, oid: str) -> TeamInfo | None:
        if not _OID.match(oid):
            return None
        try:
            data = self._json(
                "GET",
                f"{GRAPH_URL}/groups/{oid.lower()}",
                params={"$select": "id,displayName,description,resourceProvisioningOptions"},
            )
        except UtcmError as exc:
            if exc.status == 404:
                return None
            raise
        return _info(data)

    def owners(self, oid: str) -> list[Owner]:
        if not _OID.match(oid):
            return []
        items = self._pages(
            f"{GRAPH_URL}/groups/{oid.lower()}/owners/microsoft.graph.user",
            {"$select": "id,displayName,accountEnabled", "$top": "999"},
        )
        result: list[Owner] = []
        for item in items:
            owner_oid = item.get("id")
            if not isinstance(owner_oid, str) or not _OID.match(owner_oid):
                continue
            result.append(
                Owner(
                    oid=owner_oid.lower(),
                    name=_text(item.get("displayName"), 256),
                    enabled=item.get("accountEnabled") is not False,
                )
            )
        return result


class _Guarded:
    """Übersetzt Fehler in TeamsError und öffnet je Aufruf eine Verbindung.

    Aus der Oberfläche (``quick``) ohne Wiederholungen und mit kurzem Zeitlimit, damit niemand
    minutenlang wartet; der tägliche Auftrag wiederholt wie die übrigen Abrufe.
    """

    def __init__(self, token: Callable[[], str], *, quick: bool) -> None:
        self._token = token
        self._quick = quick

    def _run[T](self, call: Callable[[GraphTeamDirectory], T]) -> T:
        timeout = QUICK_TIMEOUT_SECONDS if self._quick else HTTP_TIMEOUT_SECONDS
        try:
            with httpx.Client(timeout=timeout, follow_redirects=False) as http:
                client = (
                    GraphTeamDirectory(http, self._token, retry_delays=())
                    if self._quick
                    else GraphTeamDirectory(http, self._token)
                )
                return call(client)
        except UtcmError as exc:
            logger.warning("Teams aus Entra: %s", exc)
            raise TeamsError(_short(exc)) from exc
        except Exception as exc:
            logger.warning("Teams aus Entra: %s", type(exc).__name__)
            raise TeamsError("Entra ist nicht erreichbar.") from exc

    def search(self, query: str) -> list[TeamInfo]:
        return self._run(lambda client: client.search(query))

    def team(self, oid: str) -> TeamInfo | None:
        return self._run(lambda client: client.team(oid))

    def owners(self, oid: str) -> list[Owner]:
        return self._run(lambda client: client.owners(oid))


class _Unavailable:
    def __init__(self, reason: str) -> None:
        self._reason = reason

    def _fail(self) -> NoReturn:
        raise TeamsError(self._reason)

    def search(self, query: str) -> list[TeamInfo]:
        self._fail()

    def team(self, oid: str) -> TeamInfo | None:
        self._fail()

    def owners(self, oid: str) -> list[Owner]:
        self._fail()


_TOKENS: dict[int, Callable[[], str]] = {}


def _test_mode(settings: Settings) -> bool:
    return settings.enable_test_login and settings.environment in ("test", "development")


def team_directory(settings: Settings, *, quick: bool = False) -> TeamDirectory:
    """Verbindung zu Entra; in der Testumgebung ohne Einrichtung die nachgestellten Teams."""
    if not settings.collector_configured:
        if _test_mode(settings):
            from werkbank.modules.responsibilities.fake_teams import FakeTeamDirectory

            return FakeTeamDirectory()
        raise TeamsError("Die Verbindung zu Entra ist nicht eingerichtet.")
    token = _TOKENS.get(id(settings))
    if token is None:
        try:
            token = _TOKENS.setdefault(id(settings), graph_token_provider(settings))
        except (OSError, ValueError) as exc:
            raise TeamsError("Die Anmeldedaten für Entra sind nicht lesbar.") from exc
    return _Guarded(token, quick=quick)


def get_team_directory(settings: SettingsDep) -> TeamDirectory:
    """Abhängigkeit für die API; in Tests ersetzbar. Ohne Einrichtung antwortet sie mit 503."""
    try:
        return team_directory(settings, quick=True)
    except TeamsError as exc:
        return _Unavailable(str(exc))


# --- Abgleich -------------------------------------------------------------------------------


@dataclass(frozen=True)
class Snapshot:
    """Was Entra zu einem Team sagt; geholt, bevor die Datenbank geschrieben wird."""

    info: TeamInfo | None
    owners: tuple[Owner, ...] | None
    error: str = ""


def fetch_team(directory: TeamDirectory, group_oid: str) -> Snapshot:
    """Liest Angaben und Besitzer eines Teams aus Entra (ohne Datenbank)."""
    try:
        info = directory.team(group_oid)
    except TeamsError as exc:
        return Snapshot(info=None, owners=None, error=str(exc)[:300])
    if info is None or not info.is_team:
        return Snapshot(info=info, owners=None)
    try:
        owners = tuple(directory.owners(group_oid))
    except TeamsError as exc:
        return Snapshot(info=info, owners=None, error=f"Besitzer nicht lesbar: {exc}"[:300])
    return Snapshot(info=info, owners=owners)


def apply_snapshot(db: Session, team: Team, snapshot: Snapshot) -> None:
    """Schreibt den Stand aus Entra ans Team. Fehler stehen am Team, alte Besitzer bleiben."""
    team.synced_at = now_utc()
    if snapshot.info is None and snapshot.error:
        team.sync_error = snapshot.error
        return
    if snapshot.info is None or not snapshot.info.is_team:
        # Gelöscht oder kein Team mehr
        team.gone = True
        team.sync_error = ""
        db.execute(delete(TeamOwner).where(TeamOwner.team_id == team.id))
        return
    team.gone = False
    team.name = snapshot.info.name or team.name
    team.description = snapshot.info.description
    if snapshot.owners is None:
        team.sync_error = snapshot.error or "Besitzer nicht lesbar."
        return
    db.execute(delete(TeamOwner).where(TeamOwner.team_id == team.id))
    seen: set[str] = set()
    for owner in snapshot.owners:
        if owner.oid in seen:
            continue
        seen.add(owner.oid)
        db.add(
            TeamOwner(team_id=team.id, oid=owner.oid, name=owner.name[:256], enabled=owner.enabled)
        )
    team.sync_error = ""


def refresh_team(db: Session, team: Team, directory: TeamDirectory) -> None:
    """Liest Name und Besitzer eines Teams neu und schreibt sie ans Team."""
    apply_snapshot(db, team, fetch_team(directory, team.group_oid))


def sync_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    """Täglicher Abgleich der Besitzer; ohne Teams oder ohne Verbindung nichts zu tun."""
    teams = list(db.scalars(select(Team).order_by(Team.id)))
    if not teams:
        return
    try:
        directory = team_directory(settings)
    except TeamsError:
        return
    targets = [(team.id, team.group_oid) for team in teams]
    db.commit()
    for team_id, group_oid in targets:
        try:
            snapshot = fetch_team(directory, group_oid)
            team = db.scalar(select(Team).where(Team.id == team_id).with_for_update())
            if team is None:
                db.rollback()
                continue
            apply_snapshot(db, team, snapshot)
            db.commit()
        except Exception:
            db.rollback()
            logger.warning("Abgleich des Teams %s fehlgeschlagen", team_id, exc_info=True)
