"""Regelwerk: eigene Vorgaben für Policies (Gruppen, Namen, Beschreibung, Profile …).

Der Code enthält nur, wie geprüft wird. Was gilt, pflegt der Admin in der Verwaltung
(Seite „FortiGate-Regelwerk“) oder liest es als Datei ein; die Datei hat dieselbe Form wie
`Rulebook`. Gespeichert sind die Vorgaben und die Zuordnung der Geräte zu Vorlagen in
den Einstellungen.
"""

import re
import unicodedata
import uuid
from dataclasses import dataclass
from typing import Annotated, Any, Literal, Self

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)
from sqlalchemy.orm import Session

from werkbank.core.app_settings import get_setting, set_setting
from werkbank.modules.monitoring.fortigate.findings import fingerprint

RULEBOOK_KEY = "monitoring.fortigate.regelwerk"
FORMAT = "werkbank-fortigate-regelwerk"
# Unicode-Klassen: Steuerzeichen, Formatzeichen, halbe Paare, Zeilen- und Absatztrenner
HIDDEN = frozenset({"Cc", "Cf", "Cs", "Zl", "Zp"})


@dataclass(frozen=True)
class RuleInfo:
    code: str
    title: str
    description: str


RULE_INFOS: tuple[RuleInfo, ...] = (
    RuleInfo(
        "gruppe",
        "Gruppe und Reihenfolge",
        "Jede Policy liegt in einer bekannten Gruppe, die Gruppen stehen in der Reihenfolge der "
        "Vorlage und die Nummer im Namen passt dazu.",
    ),
    RuleInfo(
        "abschluss",
        "Abschlussregel",
        "Jedes Gerät endet mit einer Policy, die alles verbietet und protokolliert.",
    ),
    RuleInfo(
        "zone", "Nur Zonen", "Quelle und Ziel sind Zonen, keine einzelnen Interfaces oder Tunnel."
    ),
    RuleInfo(
        "offen", "Kein „all“ ohne Grund", "„all“ nur in den Gruppen, in denen es erlaubt ist."
    ),
    RuleInfo("objekte", "Objektnamen", "Adressen und Dienste tragen das vereinbarte Präfix."),
    RuleInfo(
        "name",
        "Namensschema",
        "Nummer_Quelle-Ziel_Dienst, nicht zu lang, die Quelle ist ein bekanntes Kürzel.",
    ),
    RuleInfo("beschreibung", "Beschreibung", "Alle Pflichtfelder stehen ausgefüllt im Kommentar."),
    RuleInfo(
        "protokoll",
        "Protokoll",
        "Feinregeln und Verbote protokollieren alles, Durchleitungen mindestens "
        "Sicherheitsereignisse.",
    ),
    RuleInfo(
        "profile",
        "Sicherheitsprofile",
        "Profile wie für die Gruppe verlangt, sonst ein Vermerk mit Grund in der Beschreibung.",
    ),
    RuleInfo(
        "befristung",
        "Befristung",
        "Temporäre Policies haben ein Ablaufdatum und einen Zeitplan mit Enddatum.",
    ),
    RuleInfo("review", "Review", "Das Review-Datum liegt nicht in der Vergangenheit."),
    RuleInfo("nat", "Kein NAT", "Kein NAT in Gruppen, in denen es nicht erlaubt ist."),
    RuleInfo(
        "wege", "Verbotene Wege", "Keine Policy erlaubt einen Weg, den die Vorlage ausschließt."
    ),
)
RULE_TITLES = {info.code: info.title for info in RULE_INFOS}
RuleCode = Literal[
    "gruppe",
    "abschluss",
    "zone",
    "offen",
    "objekte",
    "name",
    "beschreibung",
    "protokoll",
    "profile",
    "befristung",
    "review",
    "nat",
    "wege",
]
# Ein fälliges Review ist immer jetzt zu erledigen, auch im Altbestand
DUE_CODES = frozenset({"review"})

GroupKind = Literal["verbot", "fein", "durchleitung", "gemischt"]
Profile = Literal["ssl", "ips", "av", "web", "app", "dns", "file"]
PROFILE_LABELS: dict[str, str] = {
    "ssl": "SSL-Prüfung",
    "ips": "IPS",
    "av": "Virenschutz",
    "web": "Webfilter",
    "app": "App-Kontrolle",
    "dns": "DNS-Filter",
    "file": "Dateifilter",
}


def has_hidden(value: str) -> bool:
    """Enthält der Text Steuer- oder andere unsichtbare Zeichen?"""
    return any(unicodedata.category(char) in HIDDEN for char in value)


def _visible(value: str) -> str:
    if has_hidden(value):
        raise ValueError("Ein Name enthält unsichtbare Zeichen. Tipp ihn neu ein.")
    return value


# Namen von Gruppen, Vorlagen und Zonen: ohne Steuerzeichen und Zeichen, die FortiOS ablehnt
Label = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=79, pattern=r"^[^\x00-\x1f<>\"'\\]+$"
    ),
    AfterValidator(_visible),
]
Token = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9]{1,20}$")]
Prefix = Annotated[str, StringConstraints(pattern=r"^([A-Za-z0-9-]{1,10}_)?$")]
FieldName = Annotated[str, StringConstraints(pattern=r"^[A-Za-zÄÖÜäöüß][A-Za-z0-9ÄÖÜäöüß-]{0,29}$")]
OptionalField = FieldName | Literal[""]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Group(Strict):
    name: Label
    kind: GroupKind = "fein"
    any_allowed: bool = False
    # Loopback-Interfaces sind erlaubt, obwohl sie in keiner Zone liegen
    loopback_allowed: bool = False
    nat_allowed: bool = True
    # Hier steht die Abschlussregel des Geräts
    closing: bool = False
    profiles: list[Profile] = Field(default=[], max_length=7)

    @property
    def number(self) -> str:
        found = re.match(r"\d+", self.name)
        return found.group() if found else ""


class ForbiddenPath(Strict):
    source: Label
    target: Label


class Template(Strict):
    name: Label
    groups: list[Group] = Field(min_length=1, max_length=60)
    forbidden: list[ForbiddenPath] = Field(default=[], max_length=50)

    @model_validator(mode="after")
    def _unique(self) -> Self:
        names = [group.name.casefold() for group in self.groups]
        if len(set(names)) != len(names):
            raise ValueError(f"In der Vorlage „{self.name}“ steht eine Gruppe doppelt.")
        return self


class Naming(Strict):
    max_length: int = Field(default=35, ge=10, le=35)
    # Kürzel für die Quelle; leer: die Quelle wird nicht geprüft
    sources: list[Token] = Field(default=[], max_length=100)
    # Weitere erlaubte Zusätze am Ende, ohne Unterstrich
    suffixes: list[Token] = Field(default=[], max_length=30)
    deny_suffix: Token | Literal[""] = "DENY"
    transit_suffix: Token | Literal[""] = "Transit"
    temporary_prefix: Prefix = "TMP_"


class ObjectPrefixes(Strict):
    """Präfix je Art; leer: diese Art wird nicht geprüft."""

    host: Prefix = ""
    network: Prefix = ""
    range: Prefix = ""
    fqdn: Prefix = ""
    address_group: Prefix = ""
    service: Prefix = ""
    service_group: Prefix = ""
    # Mitgelieferte Dienste wie HTTPS oder DNS brauchen kein Präfix
    builtin_services_allowed: bool = False


class Description(Strict):
    """Felder im Kommentar der Policy, je „Feld: Wert“."""

    required: list[FieldName] = Field(default=[], max_length=20)
    review_field: OptionalField = ""
    expiry_field: OptionalField = ""
    # Wert für „läuft nicht ab“
    permanent: Token = "permanent"
    # Hier steht der Grund, wenn verlangte Profile fehlen
    profile_reason_field: OptionalField = ""
    # Pflicht bei Durchleitungen (Zusatz im Namen): wo die Feinregel steht
    transit_field: OptionalField = ""

    @property
    def known(self) -> list[str]:
        extra = [
            self.review_field,
            self.expiry_field,
            self.profile_reason_field,
            self.transit_field,
        ]
        return list(dict.fromkeys([*self.required, *(name for name in extra if name)]))


class Rulebook(Strict):
    format: Literal["werkbank-fortigate-regelwerk"] = "werkbank-fortigate-regelwerk"
    version: Literal[1] = 1
    disabled: list[RuleCode] = Field(default=[], max_length=20)
    # Policies, die seit dem Start weder neu noch geändert sind, getrennt führen
    separate_legacy: bool = True
    naming: Naming = Naming()
    prefixes: ObjectPrefixes = ObjectPrefixes()
    description: Description = Description()
    templates: list[Template] = Field(default=[], max_length=20)

    @model_validator(mode="after")
    def _unique(self) -> Self:
        names = [template.name.casefold() for template in self.templates]
        if len(set(names)) != len(names):
            raise ValueError("Eine Vorlage steht doppelt im Regelwerk.")
        return self

    def active(self, code: str) -> bool:
        return code not in self.disabled

    def template(self, name: str) -> Template | None:
        return next((entry for entry in self.templates if entry.name == name), None)


@dataclass(frozen=True)
class RulebookSettings:
    book: Rulebook
    # Geräte-ID → Name der Vorlage
    devices: dict[int, str]
    saved: bool

    @property
    def version(self) -> str:
        """Kennung des Stands: Wer speichert, nennt, von welchem Stand er ausgeht."""
        return fingerprint([self.book.model_dump(mode="json"), sorted(self.devices.items())])

    def template_of(self, device_id: int) -> Template | None:
        name = self.devices.get(device_id)
        return self.book.template(name) if name else None


def load_rulebook(db: Session) -> RulebookSettings:
    raw = get_setting(db, RULEBOOK_KEY)
    data: dict[str, Any] = raw if isinstance(raw, dict) else {}
    try:
        book = Rulebook.model_validate(data.get("book") or {})
    except ValidationError:
        # Nur nach einem Rückschritt auf eine ältere Version denkbar: lieber nicht prüfen als falsch
        book = Rulebook()
    devices = data.get("devices")
    names = {template.name for template in book.templates}
    return RulebookSettings(
        book=book,
        devices={
            int(key): value
            for key, value in devices.items()
            if str(key).isdigit() and value in names
        }
        if isinstance(devices, dict)
        else {},
        saved=bool(data),
    )


def save_rulebook(
    db: Session, book: Rulebook, devices: dict[int, str], user_id: uuid.UUID | None
) -> None:
    names = {template.name for template in book.templates}
    set_setting(
        db,
        RULEBOOK_KEY,
        {
            "book": book.model_dump(mode="json"),
            "devices": {str(key): name for key, name in devices.items() if name in names},
        },
        user_id,
    )
