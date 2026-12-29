"""Abruf der FortiGates: ein Auftrag alle fünf Minuten fragt die fälligen Geräte ab.

Jedes Gerät einzeln, in eigener Transaktion. Ein nicht erreichbares Gerät hält die anderen nicht
auf; der Fehler steht im Abruf, die Seiten zeigen den letzten Stand mit Zeit. Die Konfiguration
wird nur gespeichert, wenn sie sich geändert hat. Danach werden Abrufe und Stände gelöscht, die
älter sind als die eingestellte Aufbewahrung (der jüngste Stand je Gerät bleibt immer).
"""

import logging
import time
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, select, tuple_
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.fortigate.client import (
    FortiGateClient,
    FortiGateError,
    Transport,
)
from werkbank.modules.monitoring.fortigate.config import (
    analyzer_config,
    analyzer_devname,
    analyzer_serials,
    device_config,
    load_settings,
    months_ago,
)
from werkbank.modules.monitoring.fortigate.diff import diff_configs
from werkbank.modules.monitoring.fortigate.faz import (
    AnalyzerConfig,
    AnalyzerError,
    AnalyzerTransport,
    config_events,
    resolve_devname,
)
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgRun, FgSnapshot, FgUnused
from werkbank.modules.monitoring.fortigate.normalize import Fetched, digest, fetch
from werkbank.modules.monitoring.fortigate.unused import unused
from werkbank.modules.racks.access_point_sync import drop_orphans, sync_access_points
from werkbank.modules.racks.neighbor_readings import store_switch_neighbors
from werkbank.modules.racks.vlan_readings import store_switches

logger = logging.getLogger(__name__)

FORTIGATE_JOB = "monitoring.fortigate"
FORTIGATE_JOB_INTERVAL = timedelta(minutes=5)
SLACK = timedelta(seconds=30)
ERROR_MAX = 500


def last_run(db: Session, device_id: int) -> FgRun | None:
    return db.scalars(
        select(FgRun).where(FgRun.device_id == device_id).order_by(FgRun.id.desc()).limit(1)
    ).first()


def latest_snapshot(db: Session, device_id: int) -> FgSnapshot | None:
    return db.scalars(
        select(FgSnapshot)
        .where(FgSnapshot.device_id == device_id)
        .order_by(FgSnapshot.taken_at.desc(), FgSnapshot.id.desc())
        .limit(1)
    ).first()


def due_devices(db: Session, now: datetime, interval: timedelta, force: bool) -> list[FgDevice]:
    devices = db.scalars(
        select(FgDevice).where(FgDevice.enabled.is_(True)).order_by(FgDevice.position, FgDevice.id)
    ).all()
    if force:
        return list(devices)
    due: list[FgDevice] = []
    for device in devices:
        run = last_run(db, device.id)
        if run is None or now - run.started_at >= interval - SLACK:
            due.append(device)
    return due


def store(
    db: Session, device: FgDevice, fetched: Fetched, now: datetime
) -> tuple[FgSnapshot, bool]:
    """Neuer Stand nur bei Änderung; sonst wird der letzte als gesehen markiert."""
    value = digest(fetched.config)
    previous = latest_snapshot(db, device.id)
    device.runtime = fetched.runtime
    device.runtime_at = now
    if previous is not None and previous.digest == value:
        previous.seen_at = now
        return previous, False
    snapshot = FgSnapshot(
        device_id=device.id, taken_at=now, seen_at=now, digest=value, data=fetched.config
    )
    db.add(snapshot)
    db.flush()
    return snapshot, True


def track_unused(db: Session, device_id: int, config: dict[str, Any], now: datetime) -> None:
    """Merkt sich, seit wann Objekte unbenutzt sind (weite Prüfung: deaktivierte Policies und
    unbenutzte Gruppen zählen nicht als Verwendung). Nicht mehr unbenutzte fallen heraus."""
    current = {(item.kind, item.name) for item in unused(config)}
    known = {
        (row.kind, row.name): row
        for row in db.scalars(select(FgUnused).where(FgUnused.device_id == device_id))
    }
    for key, row in known.items():
        if key not in current:
            db.delete(row)
    for kind, name in current - set(known):
        db.add(FgUnused(device_id=device_id, kind=kind, name=name[:255], since=now))


# Etwas Vorlauf vor dem letzten gesehenen Stand, falls Uhren leicht abweichen
ANALYZER_SLACK = timedelta(minutes=2)


def changed_by(
    analyzer: AnalyzerConfig,
    devname: str,
    since: datetime,
    now: datetime,
    transport: AnalyzerTransport | None,
    serials: frozenset[str] = frozenset(),
) -> dict[str, Any]:
    """Wer hat seit dem letzten Stand geändert? Fehler stehen am Stand, der Abruf gilt trotzdem.

    Mit `serials` sucht die Werkbank das Gerät im FortiAnalyzer zuerst über die Seriennummer,
    `devname` (Hostname) ist der Ersatz.
    """
    try:
        name = resolve_devname(analyzer, serials, devname, transport)
        return {"events": config_events(analyzer, name, since - ANALYZER_SLACK, now, transport)}
    except AnalyzerError as error:
        return {"error": str(error)[:ERROR_MAX]}
    except Exception:
        logger.exception("FortiGate: FortiAnalyzer-Abfrage fehlgeschlagen")
        return {"error": "Unerwarteter Fehler beim Abfragen des FortiAnalyzers."}


def collect_device(
    db: Session,
    settings: Settings,
    device: FgDevice,
    ca_pem: str | None,
    transport: Transport | None,
    analyzer: AnalyzerConfig | None = None,
    analyzer_transport: AnalyzerTransport | None = None,
) -> FgRun:
    now = now_utc()
    started = time.monotonic()
    run = FgRun(device_id=device.id, started_at=now, ok=True)
    config = device_config(device, settings, ca_pem)
    device_id = device.id
    # None: nicht gelesen, dann ist ihr Stand unbekannt
    access_points: list[dict[str, Any]] | None = None
    switches: list[dict[str, Any]] | None = None
    wlan: dict[str, Any] | None = None
    try:
        if config is None:
            raise FortiGateError(
                "Das API-Token lässt sich nicht entschlüsseln. "
                "Bitte in der Verwaltung neu eintragen."
            )
        fetched = fetch(FortiGateClient(config, transport))
        # Steht in eigenen Tabellen, nicht auch noch im Laufzeitstand
        switches = fetched.runtime.pop("switches", None)
        wlan = fetched.runtime.pop("wlan", None)
        previous = latest_snapshot(db, device.id)
        snapshot, changed = store(db, device, fetched, now)
        if changed and previous is not None and analyzer is not None:
            snapshot.analyzer = changed_by(
                analyzer,
                analyzer_devname(db, device, fetched.runtime),
                previous.seen_at,
                now,
                analyzer_transport,
                analyzer_serials(db, device, fetched.runtime),
            )
        track_unused(db, device.id, fetched.config, now)
        run.snapshot_id = snapshot.id
        # Ein neuer Stand, in dem nur neu gelesene Angaben stehen (nach einem Update der
        # Werkbank), ist keine Änderung am Gerät
        run.changed = changed and (
            previous is None or bool(diff_configs(previous.data, fetched.config))
        )
        access_points = fetched.runtime.get("access_points")
    except FortiGateError as error:
        db.rollback()
        run = FgRun(device_id=device.id, started_at=now, ok=False, error=str(error)[:ERROR_MAX])
    except Exception:
        # Ein Gerät darf den Worker nie anhalten
        # Erst zurückrollen: Nach einem Fehler der Datenbank ist `device` sonst nicht lesbar
        db.rollback()
        logger.exception("FortiGate: Abruf von Gerät %s fehlgeschlagen", device_id)
        run = FgRun(
            device_id=device_id,
            started_at=now,
            ok=False,
            error="Unerwarteter Fehler beim Verarbeiten der Antwort des Geräts.",
        )
    run.duration_ms = int((time.monotonic() - started) * 1000)
    db.add(run)
    db.commit()
    sync_access_points(db, device_id, access_points, now, wlan)
    store_switches(db, device_id, switches, now)
    store_switch_neighbors(db, device_id, switches, now)
    return run


def _expired(db: Session, cutoff: datetime) -> tuple[Any, Any]:
    """Bedingungen für zu alte Abrufe und Stände. Der jüngste Stand je Gerät bleibt."""
    latest = select(FgSnapshot.device_id, func.max(FgSnapshot.taken_at)).group_by(
        FgSnapshot.device_id
    )
    newest = select(FgSnapshot.id).where(
        tuple_(FgSnapshot.device_id, FgSnapshot.taken_at).in_(latest)
    )
    old_snapshots = (FgSnapshot.seen_at < cutoff) & FgSnapshot.id.not_in(newest)
    old_runs = FgRun.started_at < cutoff
    return old_runs, old_snapshots


def retention_preview(db: Session, months: int, now: datetime | None = None) -> dict[str, int]:
    """Wie viele Abrufe und Stände bei dieser Aufbewahrung wegfallen würden."""
    cutoff = months_ago(now or now_utc(), months)
    old_runs, old_snapshots = _expired(db, cutoff)
    runs = int(db.scalar(select(func.count()).select_from(FgRun).where(old_runs)) or 0)
    snapshots = int(
        db.scalar(select(func.count()).select_from(FgSnapshot).where(old_snapshots)) or 0
    )
    return {"runs": runs, "snapshots": snapshots}


def purge(db: Session, months: int, now: datetime | None = None) -> dict[str, int]:
    """Löscht Abrufe und Stände außerhalb der Aufbewahrung."""
    cutoff = months_ago(now or now_utc(), months)
    old_runs, old_snapshots = _expired(db, cutoff)
    runs = getattr(db.execute(delete(FgRun).where(old_runs)), "rowcount", 0) or 0
    snapshots = getattr(db.execute(delete(FgSnapshot).where(old_snapshots)), "rowcount", 0) or 0
    return {"runs": int(runs), "snapshots": int(snapshots)}


def collect(
    db: Session,
    settings: Settings,
    *,
    force: bool = False,
    transport: Transport | None = None,
    analyzer_transport: AnalyzerTransport | None = None,
) -> list[FgRun]:
    options = load_settings(db)
    analyzer = analyzer_config(db, settings)
    now = now_utc()
    runs = [
        collect_device(
            db, settings, device, options.ca_pem, transport, analyzer, analyzer_transport
        )
        for device in due_devices(db, now, timedelta(minutes=options.interval_minutes), force)
    ]
    removed = purge(db, options.retention_months)
    # Auch ohne Abruf: Vielleicht wurde gerade die letzte FortiGate entfernt
    drop_orphans(db)
    if runs:
        # Erst nach allen Geräten: Befunde über Geräte hinweg (Objekte gleichen Namens)
        from werkbank.modules.monitoring.fortigate.config import load_options
        from werkbank.modules.monitoring.fortigate.rulestate import track_rules
        from werkbank.modules.monitoring.fortigate.views import track_findings

        track_findings(db, load_options(db), now_utc())
        try:
            # Eigener Sicherungspunkt: Ein Fehler im Regelwerk hält Befunde nicht auf
            with db.begin_nested():
                track_rules(db, now_utc())
        except Exception:
            logger.exception("FortiGate: Das Regelwerk konnte nicht geprüft werden")
    db.commit()
    if removed["runs"] or removed["snapshots"]:
        logger.info(
            "FortiGate: %s Abrufe und %s Stände gelöscht", removed["runs"], removed["snapshots"]
        )
    return runs


def fortigate_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    collect(db, settings, force=bool(payload and payload.get("force")))
