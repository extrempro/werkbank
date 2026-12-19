"""Nachgestellte Teams für die Testumgebung (Test-Login, keine Verbindung zu Entra).

Nur erfundene Daten. Wird nie genutzt, wenn die Verbindung zu Entra eingerichtet ist oder die
Umgebung nicht „test“ bzw. „development“ ist (modules/responsibilities/teams.py).
"""

from werkbank.modules.responsibilities.teams import Owner, TeamInfo

_TEAMS: tuple[TeamInfo, ...] = (
    TeamInfo(
        oid="10000000-0000-4000-8000-000000000001",
        name="Team Projekt Neubau",
        description="Abstimmungen im Projekt Neubau",
        is_team=True,
    ),
    TeamInfo(
        oid="10000000-0000-4000-8000-000000000002",
        name="Team Empfang",
        description="",
        is_team=True,
    ),
    TeamInfo(
        oid="10000000-0000-4000-8000-000000000003",
        name="Team Ausbildung",
        description="",
        is_team=True,
    ),
)
_OWNERS: dict[str, tuple[Owner, ...]] = {
    "10000000-0000-4000-8000-000000000001": (
        Owner("20000000-0000-4000-8000-000000000001", "Max Kurz", "max.kurz@example.com", True),
        Owner(
            "20000000-0000-4000-8000-000000000002", "Ina Beispiel", "ina.beispiel@example.com", True
        ),
    ),
    # Nur ein deaktiviertes Konto: ergibt den Hinweis „kein aktiver Besitzer“
    "10000000-0000-4000-8000-000000000002": (
        Owner("20000000-0000-4000-8000-000000000003", "Kai Weber", "kai.weber@example.com", False),
    ),
    "10000000-0000-4000-8000-000000000003": (),
}


class FakeTeamDirectory:
    def search(self, query: str) -> list[TeamInfo]:
        needle = query.strip().casefold()
        return [team for team in _TEAMS if needle in team.name.casefold()]

    def team(self, oid: str) -> TeamInfo | None:
        return next((team for team in _TEAMS if team.oid == oid.lower()), None)

    def owners(self, oid: str) -> list[Owner]:
        return list(_OWNERS.get(oid.lower(), ()))
