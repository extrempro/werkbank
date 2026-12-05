"""IT-Tools, ACL-Simulator: Prüfung eines Szenarios auf dem Server.

Dieselben Regeln wie im Browser (frontend/src/tools/acl-simulator/engine/validate.ts):
Schema-Version, Felder, Verweise, Baum ohne Kreise, Grenzen (2 000 Knoten, 500 Personen und
Gruppen, 64 Einträge je Knoten, 1 MB). Gerechnet wird nur im Browser; der Server speichert nur.
"""

import json
from typing import Annotated, Any, Literal, Self

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)

SCHEMA_VERSION = 1
MAX_NODES = 2000
MAX_PRINCIPALS = 500
MAX_ENTRIES = 64
MAX_BYTES = 1_000_000

SPECIAL_IDS = frozenset(
    {"jeder", "authentifizierte-benutzer", "ersteller-besitzer", "besitzerrechte"}
)
RIGHTS = frozenset(
    {
        "traverse",
        "list",
        "read_attr",
        "read_ea",
        "write",
        "append",
        "write_attr",
        "write_ea",
        "delete_child",
        "delete",
        "read_perm",
        "change_perm",
        "take_ownership",
    }
)

Id = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.:-]{1,64}$")]
Name = Annotated[str, StringConstraints(min_length=1, max_length=120, pattern=r"\S")]
LinuxName = Annotated[str, StringConstraints(pattern=r"^[a-z_][a-z0-9_.-]{0,63}$")]
Perm = Annotated[str, StringConstraints(pattern=r"^[r-][w-][x-]$")]
AceType = Literal["allow", "deny"]
DsmApp = Literal["smb", "file_station", "ftp", "webdav", "afp"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Settings(Strict):
    network: bool
    bypass_traverse: bool
    deny_always_wins: bool
    dsm_app: DsmApp
    hide_no_access: bool
    umask: Annotated[str, StringConstraints(pattern=r"^[0-7]{3,4}$")]


class Principal(Strict):
    id: Id
    kind: Literal["user", "group"]
    name: Name
    member_of: list[Id] = Field(max_length=MAX_PRINCIPALS)
    linux_name: LinuxName
    root: bool | None = None
    admin: bool | None = None
    primary_group: Id | None = None


class Ace(Strict):
    id: Id
    type: AceType
    principal: Id
    rights: list[str] = Field(min_length=1, max_length=len(RIGHTS))
    oi: bool
    ci: bool
    io: bool
    np: bool

    @model_validator(mode="after")
    def known_rights(self) -> Self:
        if len(set(self.rights)) != len(self.rights) or not set(self.rights) <= RIGHTS:
            raise ValueError("Rechte fehlen oder sind unbekannt.")
        return self


class ShareEntry(Strict):
    id: Id
    type: AceType
    principal: Id
    level: Literal["read", "change", "full"]


class PosixEntry(Strict):
    id: Id
    tag: Literal["user", "group"]
    principal: Id
    perm: Perm


class PosixAcl(Strict):
    user_obj: Perm
    group_obj: Perm
    other: Perm
    mask: Perm | None
    entries: list[PosixEntry] = Field(max_length=MAX_ENTRIES)

    @model_validator(mode="after")
    def mask_needed(self) -> Self:
        if self.entries and self.mask is None:
            raise ValueError("Mit benannten Einträgen ist eine Maske nötig.")
        keys = [(entry.tag, entry.principal) for entry in self.entries]
        if len(set(keys)) != len(keys):
            raise ValueError("Ein Eintrag der ACL ist doppelt.")
        return self


class LinuxNode(Strict):
    owner: Id
    group: Id
    setgid: bool
    sticky: bool
    access: PosixAcl
    default: PosixAcl | None


class Node(Strict):
    id: Id
    parent: Id | None
    kind: Literal["folder", "file"]
    name: Annotated[
        str, StringConstraints(min_length=1, max_length=120, pattern=r"^[^/\\]*\S[^/\\]*$")
    ]
    owner: Id
    inherit: bool
    aces: list[Ace] = Field(max_length=MAX_ENTRIES)
    share: list[ShareEntry] | None = Field(default=None, max_length=MAX_ENTRIES)
    linux: LinuxNode


class DsmAppRule(Strict):
    id: Id
    app: DsmApp
    principal: Id
    type: AceType


class Scenario(Strict):
    schema_: Literal[1] = Field(alias="schema")
    name: Name
    platform: Literal["windows", "dsm", "linux"]
    settings: Settings
    principals: list[Principal] = Field(max_length=MAX_PRINCIPALS)
    nodes: list[Node] = Field(min_length=1, max_length=MAX_NODES)
    dsm_apps: list[DsmAppRule] = Field(max_length=MAX_PRINCIPALS)

    model_config = ConfigDict(extra="forbid", strict=True, populate_by_name=True)

    @model_validator(mode="after")
    def references(self) -> Self:
        kinds: dict[str, str] = {}
        for principal in self.principals:
            if principal.id in kinds or principal.id in SPECIAL_IDS:
                raise ValueError(f"Kennung „{principal.id}“ gibt es doppelt.")
            kinds[principal.id] = principal.kind
        for principal in self.principals:
            for group in principal.member_of:
                if kinds.get(group) != "group" or group == principal.id:
                    raise ValueError(f"{principal.name}: Mitglied in unbekannter Gruppe.")
            if (
                principal.primary_group is not None
                and kinds.get(principal.primary_group) != "group"
            ):
                raise ValueError(f"{principal.name}: primäre Gruppe ist unbekannt.")
            if principal.root and principal.kind != "user":
                raise ValueError(f"{principal.name}: root kann nur eine Person sein.")

        def known(principal_id: str, special: bool = True) -> bool:
            return principal_id in kinds or (special and principal_id in SPECIAL_IDS)

        nodes = {node.id: node for node in self.nodes}
        if len(nodes) != len(self.nodes):
            raise ValueError("Eine Kennung eines Knotens gibt es doppelt.")
        if sum(1 for node in self.nodes if node.parent is None) != 1:
            raise ValueError("Es muss genau einen obersten Ordner geben.")
        siblings: set[tuple[str, str]] = set()
        for node in self.nodes:
            if node.parent is not None:
                parent = nodes.get(node.parent)
                if parent is None or parent.kind != "folder":
                    raise ValueError(f"{node.name}: Elternordner ist unbekannt.")
                key = (node.parent, node.name.lower())
                if key in siblings:
                    raise ValueError(f"{node.name}: Name gibt es im selben Ordner schon.")
                siblings.add(key)
                seen: set[str] = set()
                current: Node | None = node
                while current is not None and current.parent is not None:
                    if current.id in seen:
                        raise ValueError(f"{node.name}: Der Baum enthält einen Kreis.")
                    seen.add(current.id)
                    current = nodes.get(current.parent)
            if not known(node.owner, special=False):
                raise ValueError(f"{node.name}: Besitzer ist unbekannt.")
            ace_ids = [ace.id for ace in node.aces]
            if len(set(ace_ids)) != len(ace_ids):
                raise ValueError(f"{node.name}: Kennung eines Eintrags ist doppelt.")
            if any(not known(ace.principal) for ace in node.aces):
                raise ValueError(f"{node.name}: Person oder Gruppe eines Eintrags ist unbekannt.")
            if node.share is not None:
                if node.kind != "folder":
                    raise ValueError(f"{node.name}: Eine Freigabe gibt es nur an Ordnern.")
                if any(not known(entry.principal) for entry in node.share):
                    raise ValueError(f"{node.name}: Person oder Gruppe der Freigabe ist unbekannt.")
            linux = node.linux
            if kinds.get(linux.owner) != "user" or kinds.get(linux.group) != "group":
                raise ValueError(f"{node.name}: Linux-Besitzer oder -Gruppe ist unbekannt.")
            if linux.default is not None and node.kind != "folder":
                raise ValueError(f"{node.name}: Eine Default-ACL gibt es nur an Ordnern.")
            for acl in (linux.access, linux.default):
                if acl is None:
                    continue
                for entry in acl.entries:
                    if kinds.get(entry.principal) != entry.tag:
                        raise ValueError(f"{node.name}: Eintrag der ACL verweist auf Unbekanntes.")
        if any(not known(rule.principal) for rule in self.dsm_apps):
            raise ValueError("Anwendungsrecht verweist auf Unbekanntes.")
        return self


class ScenarioError(ValueError):
    """Szenario ungültig; `errors` sind kurze Texte ohne Inhalte des Szenarios aus dem Log."""

    def __init__(self, errors: list[str]) -> None:
        super().__init__("; ".join(errors))
        self.errors = errors


def validate_scenario(content: Any) -> dict[str, Any]:
    """Prüft ein Szenario und gibt es als JSON-taugliches Dict zurück."""
    try:
        size = len(json.dumps(content, ensure_ascii=False, separators=(",", ":")).encode())
    except TypeError, ValueError:
        raise ScenarioError(["Das Szenario ist kein gültiges JSON."]) from None
    if size > MAX_BYTES:
        raise ScenarioError(["Das Szenario ist größer als 1 MB."])
    try:
        scenario = Scenario.model_validate(content)
    except ValidationError as error:
        messages = []
        for item in error.errors()[:20]:
            where = ".".join(str(part) for part in item["loc"])
            text = str(item.get("ctx", {}).get("error") or item["msg"])
            messages.append(f"{where}: {text}" if where else text)
        raise ScenarioError(messages) from None
    return scenario.model_dump(mode="json", by_alias=True, exclude_unset=True)
