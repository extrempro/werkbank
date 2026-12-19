"""Teams aus Microsoft Teams in den Zuständigkeiten: Suche, Angaben und Besitzer aus Entra.

Nur lesend mit der App „Werkbank Collector“ (`GroupMember.Read.All` bzw. `Group.Read.All`, schon
für Lizenzgruppen und Ticket-Bereiche vergeben; docs/berechtigungen.md). Die Werkbank ändert in
Entra und Teams nichts. Teams trägt die IT selbst ein (entschieden: kein automatischer Import
aller Teams); ihre Besitzer gleicht ein täglicher Auftrag ab.
"""

import re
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

SYNC_JOB = "zustaendigkeiten.teams"
SYNC_INTERVAL = timedelta(hours=24)
HTTP_TIMEOUT_SECONDS = 30
MAX_HITS = 15
_OID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
_TEAM_FILTER = "resourceProvisioningOptions/Any(x:x eq 'Team')"


class TeamsError(RuntimeError):
    """Entra ist nicht erreichbar oder nicht eingerichtet."""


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
    upn: str
    enabled: bool


class TeamDirectory(Protocol):
    def search(self, query: str) -> list[TeamInfo]: ...

    def team(self, oid: str) -> TeamInfo | None: ...

    def owners(self, oid: str) -> list[Owner]: ...


def _text(value: Any, limit: int) -> str:
    return value[:limit] if isinstance(value, str) else ""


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
            {"$select": "id,displayName,userPrincipalName,accountEnabled", "$top": "999"},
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
                    upn=_text(item.get("userPrincipalName"), 256),
                    enabled=item.get("accountEnabled") is not False,
                )
            )
        return result


class _Guarded:
    """Übersetzt Graph-Fehler in TeamsError und öffnet je Aufruf eine Verbindung."""

    def __init__(self, token: Callable[[], str]) -> None:
        self._token = token

    def _run[T](self, call: Callable[[GraphTeamDirectory], T]) -> T:
        try:
            with httpx.Client(timeout=HTTP_TIMEOUT_SECONDS, follow_redirects=False) as http:
                return call(GraphTeamDirectory(http, self._token))
        except UtcmError as exc:
            raise TeamsError(str(exc)) from exc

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


def team_directory(settings: Settings) -> TeamDirectory:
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
    return _Guarded(token)


def get_team_directory(settings: SettingsDep) -> TeamDirectory:
    """Abhängigkeit für die API; in Tests ersetzbar. Ohne Einrichtung antwortet sie mit 503."""
    try:
        return team_directory(settings)
    except TeamsError as exc:
        return _Unavailable(str(exc))


# --- Abgleich -------------------------------------------------------------------------------


def refresh_team(db: Session, team: Team, directory: TeamDirectory) -> None:
    """Liest Name und Besitzer eines Teams neu. Fehler stehen am Team, alte Besitzer bleiben."""
    now = now_utc()
    try:
        info = directory.team(team.group_oid)
    except TeamsError as exc:
        team.sync_error = str(exc)[:300]
        team.synced_at = now
        return
    if info is None:
        team.gone = True
        team.sync_error = ""
        team.synced_at = now
        db.execute(delete(TeamOwner).where(TeamOwner.team_id == team.id))
        return
    team.gone = False
    team.name = info.name or team.name
    team.description = info.description
    try:
        owners = directory.owners(team.group_oid)
    except TeamsError as exc:
        team.sync_error = f"Besitzer nicht lesbar: {exc}"[:300]
        team.synced_at = now
        return
    db.execute(delete(TeamOwner).where(TeamOwner.team_id == team.id))
    seen: set[str] = set()
    for owner in owners:
        if owner.oid in seen:
            continue
        seen.add(owner.oid)
        db.add(
            TeamOwner(
                team_id=team.id,
                oid=owner.oid,
                name=owner.name[:256],
                upn=owner.upn[:256],
                enabled=owner.enabled,
            )
        )
    team.sync_error = ""
    team.synced_at = now


def sync_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    """Täglicher Abgleich der Besitzer; ohne Teams oder ohne Verbindung nichts zu tun."""
    teams = list(db.scalars(select(Team).order_by(Team.id)))
    if not teams:
        return
    try:
        directory = team_directory(settings)
    except TeamsError:
        return
    for team in teams:
        refresh_team(db, team, directory)
        db.commit()
