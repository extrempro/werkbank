"""Lesender Zugriff auf Entra für die Lizenzverwaltung (Microsoft Graph).

Gelesen werden Lizenzgruppen (Name, zugewiesene Lizenz, abgeschaltete Dienste), die Dienste der
Lizenzen des Tenants und (für den Abgleich) die direkten Mitglieder der Gruppen. Die Werkbank
schreibt nichts in Entra. Braucht die Anwendungsberechtigungen `Group.Read.All` (Gruppen und
ihre Lizenzen) und `GroupMember.Read.All` (Mitglieder) der Collector-App.
"""

import re
from collections.abc import Callable, Collection
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, NoReturn, Protocol

import httpx

from werkbank.config import Settings
from werkbank.core.deps import SettingsDep
from werkbank.core.hidden_chars import strip_direction
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.people import search_term
from werkbank.modules.m365_config.utcm import (
    GRAPH_URL,
    UtcmClient,
    UtcmError,
    graph_token_provider,
)

HTTP_TIMEOUT_SECONDS = 30
MAX_GROUP_HITS = 15
# Seiten zu je 999 Personen; darüber ein Fehler, weil fehlende Konten sonst als gelöscht gälten
PEOPLE_PAGES = 100
# Höchstens so viele Werte erlaubt Graph in „in (…)“
IDS_PER_REQUEST = 15
_OID = re.compile(r"^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$")

# Bekannte Dienste (Service Plans) mit lesbarem Namen; die übrigen zeigt die Werkbank mit ihrem
# technischen Namen. Reihenfolge = Reihenfolge der Anzeige.
SERVICE_NAMES: tuple[tuple[str, str], ...] = (
    ("EXCHANGE_S_", "Exchange"),
    ("SHAREPOINTWAC", "Office im Browser"),
    ("SHAREPOINT", "SharePoint und OneDrive"),
    ("MCOSTANDARD", "Teams-Telefonie (Basis)"),
    ("MICROSOFT_TEAMS_EVENTS", "Teams-Veranstaltungen"),
    ("TEAMS", "Teams"),
    ("OFFICESUBSCRIPTION", "Office-Apps"),
    ("OFFICEMOBILE_SUBSCRIPTION", "Office mobil"),
    ("INTUNE_A", "Intune"),
    ("INTUNE_O365", "Intune (Basis für Office)"),
    ("INTUNE_P2", "Intune Plan 2"),
    ("AAD_PREMIUM", "Entra ID P1"),
    ("YAMMER", "Viva Engage"),
    ("VIVAENGAGE", "Viva Engage (Basis)"),
    ("PROJECTWORKMANAGEMENT", "Planner"),
    ("PROJECT_O365", "Project (Basis)"),
    ("BPOS_S_TODO", "To Do"),
    ("FORMS_PLAN", "Forms"),
    ("STREAM", "Stream"),
    ("SWAY", "Sway"),
    ("MICROSOFTBOOKINGS", "Bookings"),
    ("MICROSOFT_LOOP", "Loop"),
    ("CLIPCHAMP", "Clipchamp"),
    ("WHITEBOARD", "Whiteboard"),
    ("KAIZALA", "Kaizala"),
    ("FLOW_O365", "Power Automate"),
    ("POWERAPPS_O365", "Power Apps"),
    ("POWER_VIRTUAL_AGENTS", "Copilot Studio (Basis)"),
    ("CDS_O365", "Dataverse"),
    ("DYN365_CDS_O365", "Dataverse"),
    ("RMS_S_", "Rights Management"),
    ("MIP_S_", "Information Protection"),
    ("ATP_ENTERPRISE", "Defender für Office 365"),
    ("MDE_LITE", "Defender für Endpunkt P1"),
    ("MFA_PREMIUM", "Mehrstufige Authentifizierung"),
    ("ADALLOM_S_DISCOVERY", "Defender for Cloud Apps (Discovery)"),
    ("BING_CHAT_ENTERPRISE", "Copilot-Chat"),
    ("WIN10_PRO_ENT_SUB", "Windows Enterprise"),
    ("WINDOWSUPDATEFORBUSINESS", "Windows Update for Business"),
    ("WINDOWS_AUTOPATCH", "Windows Autopatch"),
    ("UNIVERSAL_PRINT", "Universal Print"),
    ("REMOTE_HELP", "Remote Help"),
    ("MICROSOFT_ECDN", "Teams eCDN"),
    ("MICROSOFT_SEARCH", "Microsoft Search"),
    ("MYANALYTICS", "Viva Insights"),
    ("INSIGHTS_BY_MYANALYTICS", "Viva Insights"),
    ("VIVA_LEARNING", "Viva Learning"),
)

# Gruppen für die Anzeige der Dienste; was hier fehlt, steht unter „Weitere“
SERVICE_GROUPS: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "Kommunikation und Zusammenarbeit",
        (
            "Exchange",
            "SharePoint und OneDrive",
            "Teams",
            "Teams-Telefonie (Basis)",
            "Teams-Veranstaltungen",
            "Teams eCDN",
            "Viva Engage",
            "Viva Engage (Basis)",
            "Stream",
            "Bookings",
            "Loop",
            "Whiteboard",
            "Kaizala",
        ),
    ),
    ("Office", ("Office-Apps", "Office mobil", "Office im Browser", "Clipchamp", "Sway")),
    ("Planen und Aufgaben", ("Planner", "To Do", "Forms", "Project (Basis)")),
    (
        "Power Platform und KI",
        ("Power Automate", "Power Apps", "Copilot Studio (Basis)", "Dataverse", "Copilot-Chat"),
    ),
    (
        "Sicherheit und Verwaltung",
        (
            "Entra ID P1",
            "Mehrstufige Authentifizierung",
            "Intune",
            "Intune (Basis für Office)",
            "Intune Plan 2",
            "Rights Management",
            "Information Protection",
            "Defender für Office 365",
            "Defender für Endpunkt P1",
            "Defender for Cloud Apps (Discovery)",
            "Remote Help",
        ),
    ),
    (
        "Windows",
        (
            "Windows Enterprise",
            "Windows Update for Business",
            "Windows Autopatch",
            "Universal Print",
        ),
    ),
    ("Viva und Analyse", ("Viva Insights", "Viva Learning", "Microsoft Search")),
)
OTHER_GROUP = "Weitere (technische Namen)"


def service_group(label: str) -> str:
    """Gruppe eines Dienstes für die Anzeige."""
    for group, labels in SERVICE_GROUPS:
        if label in labels:
            return group
    return OTHER_GROUP


class DirectoryError(RuntimeError):
    """Entra ist nicht erreichbar oder die Lizenzverwaltung ist nicht eingerichtet."""


@dataclass(frozen=True)
class GroupHit:
    oid: str
    name: str
    # Lizenzen, die die Gruppe zuweist (SKU-IDs, klein)
    sku_ids: tuple[str, ...] = ()


@dataclass(frozen=True)
class GroupInfo:
    oid: str
    name: str
    # Zugewiesene Lizenzen: SKU-ID → abgeschaltete Dienste (Service-Plan-IDs, klein)
    licenses: dict[str, frozenset[str]] = field(default_factory=dict)


@dataclass(frozen=True)
class Member:
    oid: str
    name: str
    upn: str
    given_name: str
    surname: str
    enabled: bool
    # Mailadresse (für den Abgleich mit der Personalliste, leer, wenn nicht gelesen)
    mail: str = ""
    # Gast statt Mitglied des Tenants (nur gelesen bei `lookup`)
    guest: bool = False


@dataclass(frozen=True)
class SkuPlans:
    sku_id: str
    # Dienste der Lizenz: (Service-Plan-ID, technischer Name)
    plans: tuple[tuple[str, str], ...]


class LicenseDirectory(Protocol):
    def search_groups(self, query: str) -> list[GroupHit]: ...

    def group(self, oid: str) -> GroupInfo | None: ...

    def members(self, oid: str) -> list[Member]: ...

    def sku_plans(self) -> dict[str, SkuPlans]: ...

    def users(self) -> list[Member]: ...

    def lookup(self, oids: Collection[str]) -> list[Member]: ...


def service_label(plan_name: str) -> str:
    for prefix, label in SERVICE_NAMES:
        if plan_name.upper().startswith(prefix):
            return label
    return plan_name


def _service_order() -> dict[str, int]:
    order: dict[str, int] = {}
    for _, labels_in_group in SERVICE_GROUPS:
        for label in labels_in_group:
            order.setdefault(label, len(order))
    return order


def ordered_services(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Gespeicherte Dienste in der Reihenfolge der Gruppen (auch ältere Stände)."""
    order = _service_order()
    return sorted(
        items,
        key=lambda item: (
            order.get(str(item.get("name", "")), len(order)),
            str(item.get("name", "")).lower(),
        ),
    )


def services_of(plans: SkuPlans | None, disabled: frozenset[str]) -> list[dict[str, object]]:
    """Dienste einer Lizenz mit an/aus; bekannte zuerst, gleiche Namen zusammengefasst."""
    if plans is None:
        return []
    merged: dict[str, bool] = {}
    for plan_id, plan_name in plans.plans:
        label = service_label(plan_name)
        merged[label] = merged.get(label, False) or plan_id.lower() not in disabled
    order = _service_order()
    labels = sorted(merged, key=lambda label: (order.get(label, len(order)), label.lower()))
    return [{"name": label, "on": merged[label]} for label in labels]


def _text(value: Any, limit: int) -> str:
    return strip_direction(value).strip()[:limit] if isinstance(value, str) else ""


def _licenses(value: Any) -> dict[str, frozenset[str]]:
    result: dict[str, frozenset[str]] = {}
    for entry in value if isinstance(value, list) else []:
        if not isinstance(entry, dict):
            continue
        sku = entry.get("skuId")
        if not isinstance(sku, str) or not sku:
            continue
        disabled = entry.get("disabledPlans")
        result[sku.lower()] = frozenset(
            item.lower() for item in disabled or [] if isinstance(item, str)
        )
    return result


class GraphLicenseDirectory(UtcmClient):
    def search_groups(self, query: str) -> list[GroupHit]:
        term = search_term(query)
        if len(term) < 2:
            return []
        data = self._json(
            "GET",
            f"{GRAPH_URL}/groups",
            params={
                "$search": f'"displayName:{term}"',
                "$select": "id,displayName,assignedLicenses",
                "$orderby": "displayName",
                "$top": str(MAX_GROUP_HITS),
                "$count": "true",
            },
            headers={"ConsistencyLevel": "eventual"},
        )
        hits: list[GroupHit] = []
        for item in data.get("value") or []:
            if not isinstance(item, dict):
                continue
            oid = item.get("id")
            if not isinstance(oid, str) or not _OID.match(oid):
                continue
            hits.append(
                GroupHit(
                    oid=oid.lower(),
                    name=_text(item.get("displayName"), 256),
                    sku_ids=tuple(_licenses(item.get("assignedLicenses"))),
                )
            )
        return hits

    def group(self, oid: str) -> GroupInfo | None:
        if not _OID.match(oid):
            return None
        try:
            data = self._json(
                "GET",
                f"{GRAPH_URL}/groups/{oid.lower()}",
                params={"$select": "id,displayName,assignedLicenses"},
            )
        except UtcmError as exc:
            if exc.status == 404:
                return None
            raise
        return GroupInfo(
            oid=oid.lower(),
            name=_text(data.get("displayName"), 256),
            licenses=_licenses(data.get("assignedLicenses")),
        )

    def members(self, oid: str) -> list[Member]:
        """Direkte Mitglieder (Personen). Verschachtelte Gruppen vergeben keine Lizenzen."""
        if not _OID.match(oid):
            return []
        return self._people(
            f"{GRAPH_URL}/groups/{oid.lower()}/members/microsoft.graph.user",
            {
                "$select": "id,displayName,userPrincipalName,givenName,surname,accountEnabled",
                "$top": "999",
            },
        )

    def users(self) -> list[Member]:
        """Alle Mitglieder des Tenants (keine Gäste) für den Abgleich beim Import."""
        return self._people(
            f"{GRAPH_URL}/users",
            {
                "$select": "id,displayName,userPrincipalName,givenName,surname,accountEnabled,mail",
                "$filter": "userType eq 'Member'",
                "$top": "999",
            },
        )

    def lookup(self, oids: Collection[str]) -> list[Member]:
        """Die genannten Konten, auch Gäste. Wer fehlt, ist in Entra gelöscht."""
        wanted = sorted({oid.lower() for oid in oids if _OID.match(oid)})
        found: list[Member] = []
        for start in range(0, len(wanted), IDS_PER_REQUEST):
            ids = ",".join(f"'{oid}'" for oid in wanted[start : start + IDS_PER_REQUEST])
            found += self._people(
                f"{GRAPH_URL}/users",
                {
                    "$select": "id,displayName,userPrincipalName,accountEnabled,userType",
                    "$filter": f"id in ({ids})",
                },
            )
        return found

    def _people(self, url: str, params: dict[str, str]) -> list[Member]:
        items = self._pages(url, params, complete_within=PEOPLE_PAGES)
        members: list[Member] = []
        for item in items:
            member_oid = item.get("id")
            if not isinstance(member_oid, str) or not _OID.match(member_oid):
                continue
            members.append(
                Member(
                    oid=member_oid.lower(),
                    name=_text(item.get("displayName"), 200),
                    upn=_text(item.get("userPrincipalName"), 200),
                    given_name=_text(item.get("givenName"), 120),
                    surname=_text(item.get("surname"), 120),
                    enabled=item.get("accountEnabled") is not False,
                    mail=_text(item.get("mail"), 200),
                    guest=item.get("userType") == "Guest",
                )
            )
        return members

    def sku_plans(self) -> dict[str, SkuPlans]:
        result: dict[str, SkuPlans] = {}
        for sku in self._pages(f"{GRAPH_URL}/subscribedSkus", {}):
            sku_id = sku.get("skuId")
            if not isinstance(sku_id, str):
                continue
            plans = tuple(
                (plan["servicePlanId"].lower(), plan.get("servicePlanName") or "")
                for plan in sku.get("servicePlans") or []
                if isinstance(plan, dict) and isinstance(plan.get("servicePlanId"), str)
            )
            result[sku_id.lower()] = SkuPlans(sku_id=sku_id.lower(), plans=plans)
        return result


class _GuardedDirectory:
    """Übersetzt Graph-Fehler in DirectoryError und öffnet je Aufruf eine Verbindung."""

    def __init__(self, token: Callable[[], str]) -> None:
        self._token = token

    def _run[T](self, call: Callable[[GraphLicenseDirectory], T]) -> T:
        try:
            with httpx.Client(timeout=HTTP_TIMEOUT_SECONDS, follow_redirects=False) as http:
                return call(GraphLicenseDirectory(http, self._token))
        except UtcmError as exc:
            raise DirectoryError(str(exc)) from exc

    def search_groups(self, query: str) -> list[GroupHit]:
        return self._run(lambda client: client.search_groups(query))

    def group(self, oid: str) -> GroupInfo | None:
        return self._run(lambda client: client.group(oid))

    def members(self, oid: str) -> list[Member]:
        return self._run(lambda client: client.members(oid))

    def sku_plans(self) -> dict[str, SkuPlans]:
        return self._run(lambda client: client.sku_plans())

    def users(self) -> list[Member]:
        return self._run(lambda client: client.users())

    def lookup(self, oids: Collection[str]) -> list[Member]:
        return self._run(lambda client: client.lookup(oids))


_TOKENS: dict[int, Callable[[], str]] = {}


def graph_directory(settings: Settings) -> LicenseDirectory:
    if not settings.collector_configured:
        raise DirectoryError("Die Verbindung zu Entra ist nicht eingerichtet.")
    token = _TOKENS.get(id(settings))
    if token is None:
        try:
            token = _TOKENS.setdefault(id(settings), graph_token_provider(settings))
        except (OSError, ValueError) as exc:
            raise DirectoryError("Die Anmeldedaten für Entra sind nicht lesbar.") from exc
    return _GuardedDirectory(token)


class _Unavailable:
    """Ohne Verbindung zu Entra: jeder Aufruf meldet den Grund (die API antwortet mit 503)."""

    def __init__(self, reason: str) -> None:
        self._reason = reason

    def _fail(self) -> NoReturn:
        raise DirectoryError(self._reason)

    def search_groups(self, query: str) -> list[GroupHit]:
        self._fail()

    def group(self, oid: str) -> GroupInfo | None:
        self._fail()

    def members(self, oid: str) -> list[Member]:
        self._fail()

    def sku_plans(self) -> dict[str, SkuPlans]:
        self._fail()

    def users(self) -> list[Member]:
        self._fail()

    def lookup(self, oids: Collection[str]) -> list[Member]:
        self._fail()


def get_directory(settings: SettingsDep) -> LicenseDirectory:
    """Abhängigkeit für die API; in Tests ersetzbar. Ohne Einrichtung kein Fehler 500."""
    try:
        return graph_directory(settings)
    except DirectoryError as exc:
        return _Unavailable(str(exc))


@dataclass(frozen=True)
class GroupRead:
    """Antwort von Entra zu einer Gruppe; ohne ``info`` und Fehler gibt es sie nicht (mehr)."""

    at: datetime
    info: GroupInfo | None = None
    # None: nicht lesbar, der Grund steht in ``error``
    members: list[Member] | None = None
    error: str = ""


def read_group(directory: LicenseDirectory, group_oid: str) -> GroupRead:
    """Gruppe und Mitglieder lesen, ohne etwas zu ändern oder zu sperren."""
    now = now_utc()
    try:
        info = directory.group(group_oid)
    except DirectoryError as exc:
        return GroupRead(now, error=str(exc)[:300])
    if info is None:
        return GroupRead(now)
    try:
        return GroupRead(now, info, directory.members(group_oid))
    except DirectoryError as exc:
        return GroupRead(now, info, error=f"Mitglieder nicht lesbar: {exc}"[:300])
