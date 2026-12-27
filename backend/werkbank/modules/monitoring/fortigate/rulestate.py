"""Regelwerk: offene Punkte je Policy mit Altbestand, Zuständigen, Frist und Ausnahmen.

Die Punkte rechnet rulecheck.py bei jeder Abfrage neu. Gespeichert ist je Policy nur, was sich
nicht berechnen lässt: ob sie seit dem Start neu oder geändert ist, seit wann etwas offen ist, wer
sich kümmert und ob sie bewusst so bleibt (models.FgRuleState).
"""

import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from urllib.parse import quote
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.locks import advisory_lock
from werkbank.core.models import User
from werkbank.modules.monitoring.fortigate.findings import fingerprint
from werkbank.modules.monitoring.fortigate.models import FgRuleState
from werkbank.modules.monitoring.fortigate.rulebook import (
    DUE_CODES,
    RULE_INFOS,
    RulebookSettings,
    Template,
    load_rulebook,
)
from werkbank.modules.monitoring.fortigate.rulecheck import (
    Issue,
    PolicyCheck,
    check_device,
    rule_digest,
    suggestion,
)
from werkbank.modules.monitoring.fortigate.views import DeviceState, states

# Feste Nummer für die Sperre beim Abgleich (Worker und Verwaltung zugleich)
TRACK_LOCK = 0x46475257
HISTORY_MAX = 50
# Eintrag für Punkte am Gerät selbst; FortiOS vergibt die 0 nie an eine angelegte Policy
DEVICE_ENTRY = 0

NOW = "jetzt"
LEGACY = "altbestand"
KEPT = "gelassen"
OK = "ok"
STATUS_LABELS = {NOW: "Jetzt zu erledigen", LEGACY: "Altbestand", KEPT: "Bewusst so gelassen"}


def local_today(now: datetime) -> date:
    """Fristen und Review-Daten sind Kalendertage hier, nicht in UTC."""
    return now.astimezone(ZoneInfo("Europe/Berlin")).date()


def kept_active(row: FgRuleState | None, digest: str, codes: Iterable[str], today: date) -> bool:
    """Gilt „bewusst so lassen“ noch? Nur für dieselbe Policy und keine neuen Punkte."""
    return (
        row is not None
        and row.kept_reason is not None
        and row.kept_digest == digest
        and (row.kept_until is None or row.kept_until >= today)
        and set(codes) <= set(row.kept_codes or [])
    )


def status_of(
    row: FgRuleState | None, digest: str, codes: list[str], today: date, separate: bool
) -> str:
    if not codes:
        return OK
    if kept_active(row, digest, codes, today):
        return KEPT
    legacy = row is not None and row.legacy and row.digest == digest
    return LEGACY if separate and legacy and not DUE_CODES & set(codes) else NOW


@dataclass
class Entry:
    """Ein Eintrag der Liste: eine Policy oder ein Gerät mit seinen Punkten."""

    device: DeviceState
    template: Template
    check: PolicyCheck
    digest: str
    row: FgRuleState | None
    status: str

    @property
    def key(self) -> str:
        return f"{self.device.device.id}:{self.check.policy_id}"

    @property
    def version(self) -> str:
        """Kennung dessen, was die Liste zeigt. Eine Ausnahme gilt nur für die gesehene Fassung."""
        return fingerprint([self.digest, self.check.codes])

    @property
    def title(self) -> str:
        if self.check.policy_id == DEVICE_ENTRY:
            return self.device.device.name
        return str(self.check.policy.get("name") or f"Policy {self.check.policy_id}")


def _device_item(issues: list[Issue]) -> PolicyCheck:
    return PolicyCheck({"id": DEVICE_ENTRY}, "", issues)


def _digest(item: PolicyCheck) -> str:
    if item.policy_id == DEVICE_ENTRY:
        return fingerprint([issue.actual for issue in item.issues])
    return rule_digest(item.policy)


def _checks(
    state: DeviceState, template: Template, settings: RulebookSettings, today: date
) -> list[PolicyCheck]:
    result = check_device(state.config, template, settings.book, today)
    return [*result.policies, _device_item(result.issues)]


def _rows(db: Session, lock: bool = False) -> dict[tuple[int, int], FgRuleState]:
    query = select(FgRuleState).order_by(FgRuleState.device_id, FgRuleState.policy_id)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return {(row.device_id, row.policy_id): row for row in db.scalars(query)}


def entries(
    db: Session, now: datetime, settings: RulebookSettings | None = None, *, lock: bool = False
) -> list[Entry]:
    """Alle geprüften Policies der Geräte mit Vorlage, auch die ohne offenen Punkt."""
    settings = settings or load_rulebook(db)
    today = local_today(now)
    rows = _rows(db, lock)
    out: list[Entry] = []
    for state in states(db):
        template = settings.template_of(state.device.id)
        if template is None or state.snapshot is None:
            continue
        for item in _checks(state, template, settings, today):
            digest = _digest(item)
            row = rows.get((state.device.id, item.policy_id))
            status = status_of(row, digest, item.codes, today, settings.book.separate_legacy)
            out.append(Entry(state, template, item, digest, row, status))
    return out


# --- Abgleich nach dem Abruf ---------------------------------------------------------------


def remember(
    row: FgRuleState, action: str, now: datetime, user_id: uuid.UUID | None = None, value: str = ""
) -> None:
    """Eintrag im Verlauf. Personen nur als Kennung, damit kein Name zurückbleibt."""
    item = {
        "at": now.isoformat(),
        "user_id": str(user_id) if user_id else None,
        "action": action,
        "value": value,
    }
    row.history = [*(row.history or []), item][-HISTORY_MAX:]


def drop_kept(row: FgRuleState) -> None:
    row.kept_reason = row.kept_digest = row.kept_codes = None
    row.kept_until = row.kept_by = row.kept_at = None


def _end_kept(
    db: Session, row: FgRuleState, digest: str, codes: list[str], now: datetime, device: str
) -> None:
    """Entfernt eine Ausnahme, die nicht mehr gilt. Das steht im Verlauf und im Audit."""
    today = local_today(now)
    if row.kept_reason is None or (codes and kept_active(row, digest, codes, today)):
        return
    if not codes:
        reason = "behoben"
    elif row.kept_digest != digest:
        reason = "geaendert"
    elif row.kept_until is not None and row.kept_until < today:
        reason = "abgelaufen"
    else:
        reason = "neuer_punkt"
    write_audit(
        db,
        module="monitoring",
        action="fortigate.regelwerk_ausnahme_entfernt",
        object_type="fortigate_policy",
        object_id=f"{row.device_id}:{row.policy_id}",
        details={"grund": reason, "geraet": device},
    )
    remember(row, "ausnahme_beendet", now, value=reason)
    drop_kept(row)


def track_rules(db: Session, now: datetime) -> None:
    """Nach dem Abruf und nach dem Speichern der Vorgaben: merkt sich neue und geänderte Policies
    und seit wann etwas offen ist. Beim ersten Mal ist an einem Gerät alles Altbestand."""
    advisory_lock(db, TRACK_LOCK)
    settings = load_rulebook(db)
    today = local_today(now)
    rows = _rows(db, lock=True)
    started = {device_id for device_id, _ in rows}
    seen: set[tuple[int, int]] = set()
    checked: set[int] = set()
    for state in states(db):
        template = settings.template_of(state.device.id)
        if template is None or state.snapshot is None:
            continue
        device_id = state.device.id
        checked.add(device_id)
        items = _checks(state, template, settings, today)
        present = {item.policy_id for item in items}
        # Ausgeschaltete ohne Punkte: Wer sie einschaltet, hat sie geändert
        items += [
            PolicyCheck(policy, "")
            for policy in state.config.get("policies") or []
            if int(policy.get("id") or 0) not in present
        ]
        for item in items:
            key = (device_id, item.policy_id)
            seen.add(key)
            digest = _digest(item)
            row = rows.get(key)
            if row is None:
                legacy = device_id not in started
                row = FgRuleState(
                    device_id=device_id,
                    policy_id=item.policy_id,
                    digest=digest,
                    legacy=legacy,
                    changed_at=None if legacy else now,
                    codes=[],
                    history=[],
                )
                db.add(row)
                rows[key] = row
            elif row.digest != digest:
                row.digest = digest
                row.legacy = False
                row.changed_at = now
                if item.policy_id != DEVICE_ENTRY:
                    remember(row, "policy_geaendert", now)
            codes = item.codes
            _end_kept(db, row, digest, codes, now, state.device.name)
            if codes and row.open_since is None:
                row.open_since = now
            elif not codes:
                row.open_since = None
                row.owner_id = None
                row.due_on = None
            if row.codes != codes:
                row.codes = codes
    for key, row in rows.items():
        if key[0] in checked and key not in seen:
            db.delete(row)
        elif key[0] not in checked and row.codes:
            # Gerät ohne Vorlage oder ausgeschaltet: nichts zu tun, der Stand bleibt aber gemerkt
            row.codes = []
            row.open_since = None
    db.flush()


# --- Für die Seite -------------------------------------------------------------------------


@dataclass(frozen=True)
class Person:
    oid: str | None
    name: str


def people(db: Session, rows: Iterable[FgRuleState]) -> dict[str, Person]:
    """Kennung des Kontos → Person, für Zuständige, Ausnahmen und Verlauf."""
    ids: set[str] = set()
    for row in rows:
        ids |= {str(value) for value in (row.owner_id, row.kept_by) if value}
        for item in row.history or []:
            ids |= {str(value) for value in (item.get("user_id"), _owner_value(item)) if value}
    if not ids:
        return {}
    found = db.execute(
        select(User.id, User.entra_oid, User.display_name).where(
            User.id.in_([uuid.UUID(value) for value in ids])
        )
    )
    return {str(row[0]): Person(row[1].lower() if row[1] else None, row[2]) for row in found}


def _owner_value(item: Mapping[str, Any]) -> str | None:
    return str(item["value"]) if item.get("action") == "zustaendig" and item.get("value") else None


ENDED_TEXT = {
    "behoben": "Ausnahme beendet: Es ist kein Punkt mehr offen.",
    "geaendert": "Ausnahme beendet: Die Policy hat sich geändert.",
    "abgelaufen": "Ausnahme beendet: Die Frist ist abgelaufen.",
    "neuer_punkt": "Ausnahme beendet: Ein weiterer Punkt kam dazu.",
}


def _history_text(item: Mapping[str, Any], persons: Mapping[str, Person]) -> str:
    action, value = item.get("action"), str(item.get("value") or "")
    if action == "zustaendig":
        person = persons.get(value)
        return f"Zuständig: {person.name if person else 'niemand' if not value else 'unbekannt'}"
    if action == "frist":
        return f"Frist: {date.fromisoformat(value):%d.%m.%Y}" if value else "Frist entfernt"
    if action == "gelassen":
        return f"Bewusst so gelassen: {value}"
    if action == "wieder_offen":
        return "Wieder geöffnet"
    if action == "policy_geaendert":
        return "Policy am Gerät geändert"
    return ENDED_TEXT.get(value, "Ausnahme beendet")


def _person_out(person: Person | None) -> dict[str, Any] | None:
    return {"oid": person.oid, "name": person.name} if person else None


def entry_out(
    entry: Entry, persons: Mapping[str, Person], settings: RulebookSettings
) -> dict[str, Any]:
    row = entry.row
    device = entry.device.device
    pid = entry.check.policy_id
    codes = entry.check.codes
    if DUE_CODES & set(codes):
        why = "review"
    elif row is None or row.changed_at is not None:
        why = "geaendert"
    else:
        why = "altbestand"
    device_name = quote(device.name, safe="")
    selection = quote(f"{device.name}:{pid}", safe="")
    link = f"/monitoring/fortigate/policies?geraet={device_name}"
    if pid:
        link += f"&q=%23{pid}&auswahl={selection}"
    kept = row if entry.status == KEPT else None
    return {
        "key": entry.key,
        "version": entry.version,
        "device": device.name,
        "template": entry.template.name,
        "policy_id": pid or None,
        "title": entry.title,
        "group": entry.check.group,
        "status": entry.status,
        "why": why,
        "issues": [
            {"code": i.code, "title": i.title, "actual": i.actual, "target": i.target}
            for i in entry.check.issues
        ],
        "since": row.open_since if row else None,
        "changed_at": row.changed_at if row else None,
        "owner": _person_out(persons.get(str(row.owner_id))) if row and row.owner_id else None,
        "due_on": row.due_on if row else None,
        "kept": {
            "reason": kept.kept_reason,
            "until": kept.kept_until,
            "at": kept.kept_at,
            "by": _person_out(persons.get(str(kept.kept_by))) if kept.kept_by else None,
        }
        if kept
        else None,
        "suggestion": suggestion(entry.check, entry.device.config, settings.book) if pid else "",
        "link": link,
        "history": [
            {
                "at": item.get("at"),
                "by": _person_out(persons.get(str(item.get("user_id")))),
                "text": _history_text(item, persons),
            }
            for item in reversed(row.history or [])
        ]
        if row
        else [],
    }


def overview(db: Session, now: datetime) -> dict[str, Any]:
    """Alles für die Seite: Zahlen je Gerät und die Einträge mit offenen Punkten."""
    settings = load_rulebook(db)
    found = entries(db, now, settings)
    shown = [entry for entry in found if entry.status != OK]
    persons = people(db, [entry.row for entry in shown if entry.row is not None])
    devices: dict[int, dict[str, Any]] = {}
    without: list[str] = []
    for state in states(db):
        template = settings.template_of(state.device.id)
        if template is None:
            without.append(state.device.name)
            continue
        devices[state.device.id] = {
            "name": state.device.name,
            "template": template.name,
            "policies": 0,
            "fine": 0,
            "data_at": state.snapshot.seen_at if state.snapshot else None,
        }
    for entry in found:
        if entry.check.policy_id == DEVICE_ENTRY:
            continue
        counts = devices[entry.device.device.id]
        counts["policies"] += 1
        counts["fine"] += entry.status in (OK, KEPT)
    return {
        "configured": bool(devices),
        "separate_legacy": settings.book.separate_legacy,
        "devices": list(devices.values()),
        "without_template": without,
        "rules": [
            {"code": info.code, "title": info.title, "description": info.description}
            for info in RULE_INFOS
            if settings.book.active(info.code)
        ],
        "rows": [entry_out(entry, persons, settings) for entry in shown],
    }


# --- Für Startseite und Glocke -------------------------------------------------------------


def open_rows(db: Session, now: datetime) -> list[FgRuleState]:
    """Einträge „Jetzt zu erledigen“ nach der letzten Prüfung, ohne die Policies neu zu rechnen."""
    separate = load_rulebook(db).book.separate_legacy
    today = local_today(now)
    return [
        row
        for row in db.scalars(select(FgRuleState).where(FgRuleState.open_since.is_not(None)))
        if status_of(row, row.digest, list(row.codes), today, separate) == NOW
    ]


def assigned_rows(db: Session, now: datetime, user_id: uuid.UUID) -> list[FgRuleState]:
    """Offene Einträge einer Person, auch aus dem Altbestand."""
    today = local_today(now)
    return [
        row
        for row in db.scalars(
            select(FgRuleState).where(
                FgRuleState.owner_id == user_id, FgRuleState.open_since.is_not(None)
            )
        )
        if not kept_active(row, row.digest, list(row.codes), today)
    ]
