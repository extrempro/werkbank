"""Benachrichtigungen für FortiGate: ein Gerät lässt sich wiederholt nicht abrufen (an Admins),
neue Befunde der Stufe hoch oder mittel und neue Punkte im Regelwerk (an alle mit dem Recht
„FortiGate lesen“)."""

from collections.abc import Iterable
from datetime import datetime, timedelta
from urllib.parse import quote

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.notifications import Event
from werkbank.modules.monitoring.fortigate.diff import diff_configs
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgFinding, FgRun, FgSnapshot
from werkbank.modules.monitoring.fortigate.rulestate import open_rows

ADMIN_LINK = "/verwaltung/fortigate"
FINDINGS_LINK = "/monitoring/fortigate/befunde"
RULES_LINK = "/monitoring/fortigate/regelwerk/punkte"
CHANGES_LINK = "/monitoring/fortigate/aenderungen"
# Nur Stände der letzten Zeit melden (die Glocke läuft alle fünf Minuten)
CHANGES_WINDOW = timedelta(days=1)
# So viele fehlgeschlagene Abrufe in Folge, bevor die Glocke meldet
FAILURES = 3


def _rule_events(db: Session, now: datetime) -> Iterable[Event]:
    """Regelwerk: ein Ereignis je Gerät und jüngster neuer oder geänderter Policy. Der Altbestand
    meldet sich nicht, auch nicht mit einem fälligen Review (das steht in den Aufgaben)."""
    names = {
        row.id: row.name
        for row in db.execute(select(FgDevice.id, FgDevice.name).where(FgDevice.enabled.is_(True)))
    }
    newest: dict[int, datetime] = {}
    for row in open_rows(db, now):
        if row.legacy or row.open_since is None or row.device_id not in names:
            continue
        moment = max(row.open_since, row.changed_at or row.open_since)
        newest[row.device_id] = max(moment, newest.get(row.device_id, moment))
    for device_id, moment in sorted(newest.items()):
        name = names[device_id]
        yield Event(
            kind="monitoring.fortigate_regelwerk",
            key=f"{device_id}-{int(moment.timestamp())}",
            title=f"FortiGate „{name}“: Policy passt nicht zum Regelwerk",
            link=f"{RULES_LINK}?geraet={quote(name, safe='')}",
        )


def fortigate_notifications(db: Session, settings: Settings, now: datetime) -> Iterable[Event]:
    for device in db.scalars(select(FgDevice).where(FgDevice.enabled.is_(True))):
        recent = list(
            db.scalars(
                select(FgRun)
                .where(FgRun.device_id == device.id)
                .order_by(FgRun.id.desc())
                .limit(FAILURES)
            )
        )
        if len(recent) < FAILURES or any(run.ok for run in recent):
            continue
        # Ein Ereignis je Ausfall: Schlüssel ist der letzte gelungene Abruf davor
        last_ok = db.scalars(
            select(FgRun.id)
            .where(FgRun.device_id == device.id, FgRun.ok.is_(True))
            .order_by(FgRun.id.desc())
            .limit(1)
        ).first()
        yield Event(
            kind="monitoring.fortigate_fehler",
            key=f"{device.id}-{last_ok or 0}",
            title=f"FortiGate „{device.name}“ lässt sich nicht abrufen",
            link=ADMIN_LINK,
        )
    # Neue Befunde: ein Ereignis je Gerät und jüngstem Befund (hoch oder mittel)
    newest = db.execute(
        select(FgFinding.device, func.max(FgFinding.first_seen))
        .where(FgFinding.severity.in_(("hoch", "mittel")))
        .group_by(FgFinding.device)
    ).all()
    for device_name, first_seen in newest:
        label = f"FortiGate „{device_name}“" if device_name else "FortiGate (alle Geräte)"
        link = (
            f"{FINDINGS_LINK}?geraet={quote(device_name, safe='')}"
            if device_name
            else FINDINGS_LINK
        )
        yield Event(
            kind="monitoring.fortigate_befund",
            key=f"{device_name}-{int(first_seen.timestamp())}",
            title=f"{label}: neuer Befund",
            link=link,
        )
    yield from _rule_events(db, now)
    # Geänderte Konfiguration: ein Ereignis je neuem Stand mit sichtbaren Änderungen
    for device in db.scalars(select(FgDevice).where(FgDevice.enabled.is_(True))):
        snapshots = list(
            db.scalars(
                select(FgSnapshot)
                .where(
                    FgSnapshot.device_id == device.id, FgSnapshot.taken_at >= now - CHANGES_WINDOW
                )
                .order_by(FgSnapshot.taken_at, FgSnapshot.id)
            )
        )
        for snapshot in snapshots:
            previous = db.scalars(
                select(FgSnapshot)
                .where(
                    FgSnapshot.device_id == device.id,
                    FgSnapshot.taken_at < snapshot.taken_at,
                )
                .order_by(FgSnapshot.taken_at.desc(), FgSnapshot.id.desc())
                .limit(1)
            ).first()
            if previous is None:
                continue  # erster Stand eines Geräts
            count = len(diff_configs(previous.data, snapshot.data))
            if not count:
                continue
            yield Event(
                kind="monitoring.fortigate_aenderung",
                key=str(snapshot.id),
                title=f"FortiGate „{device.name}“: Konfiguration geändert",
                link=f"{CHANGES_LINK}?geraet={quote(device.name, safe='')}",
            )
