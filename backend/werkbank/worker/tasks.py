"""Aufträge des Kerns und das Verzeichnis aller Auftragsarten."""

from collections.abc import Iterable
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from werkbank.backup.jobs import JOB as BACKUP_JOB
from werkbank.backup.jobs import JOB_INTERVAL as BACKUP_JOB_INTERVAL
from werkbank.backup.jobs import backup_job
from werkbank.config import Settings
from werkbank.core.app_settings import audit_retention_days
from werkbank.core.audit import write_audit
from werkbank.core.bulk_jobs import BULK_JOB, bulk_job
from werkbank.core.models import AuditLog, AuthFlow, Job, JobStatus, UserSession
from werkbank.core.notifications import NOTIFY, NOTIFY_INTERVAL, Event, make_notify_job
from werkbank.core.notify_channels import DELIVER, DELIVER_INTERVAL, deliver_job
from werkbank.core.push import PUSH_DELIVER, PUSH_DELIVER_INTERVAL, push_job
from werkbank.core.security_events import alarm_events as security_alarm_events
from werkbank.core.sessions import now_utc
from werkbank.modules.budget.notifications import budget_notifications
from werkbank.modules.devices.jobs import STATUS_JOB, STATUS_JOB_INTERVAL, status_job
from werkbank.modules.devices.notifications import devices_notifications
from werkbank.modules.doku.d3_api import doku_notifications
from werkbank.modules.doku.jobs import CLEANUP as DOKU_CLEANUP
from werkbank.modules.doku.jobs import (
    CLEANUP_INTERVAL as DOKU_CLEANUP_INTERVAL,
)
from werkbank.modules.doku.jobs import VERSIONS as DOKU_VERSIONS
from werkbank.modules.doku.jobs import VERSIONS_INTERVAL as DOKU_VERSIONS_INTERVAL
from werkbank.modules.doku.jobs import cleanup_job as doku_cleanup_job
from werkbank.modules.doku.jobs import versions_job as doku_versions_job
from werkbank.modules.evergreen.ai_suggest import (
    GENERATE_AI_SUGGESTIONS,
    generate_suggestions_job,
)
from werkbank.modules.evergreen.jobs import FETCH_MESSAGES, fetch_messages_job
from werkbank.modules.evergreen.notifications import evergreen_notifications
from werkbank.modules.feedback.api import purge_feedback
from werkbank.modules.feedback.notifications import feedback_notifications
from werkbank.modules.inventory.entra_sync import ENTRA_SYNC, ENTRA_SYNC_INTERVAL, entra_sync_job
from werkbank.modules.inventory.entries import forget_old_entries
from werkbank.modules.inventory.entry_links import forget_old_marks
from werkbank.modules.inventory.entry_mails import (
    MAIL_JOB as ENTRY_MAILS,
)
from werkbank.modules.inventory.entry_mails import (
    MAIL_JOB_INTERVAL as ENTRY_MAILS_INTERVAL,
)
from werkbank.modules.inventory.entry_mails import mail_job as entry_mail_job
from werkbank.modules.inventory.lenovo_sync import LENOVO_SYNC, LENOVO_SYNC_INTERVAL, lenovo_job
from werkbank.modules.inventory.loans import LOAN_JOB, LOAN_JOB_INTERVAL, loan_job
from werkbank.modules.inventory.notifications import inventory_notifications
from werkbank.modules.inventory.psref_sync import PSREF_SYNC, PSREF_SYNC_INTERVAL, psref_job
from werkbank.modules.inventory.sync import NINJA_SYNC, NINJA_SYNC_INTERVAL, ninja_sync_job
from werkbank.modules.licensing.accounts import account_notifications
from werkbank.modules.licensing.notifications import licensing_notifications
from werkbank.modules.licensing.sync import SYNC_INTERVAL as LICENSING_SYNC_INTERVAL
from werkbank.modules.licensing.sync import SYNC_JOB as LICENSING_SYNC
from werkbank.modules.licensing.sync import sync_job as licensing_sync_job
from werkbank.modules.m365_config.ai_texts import GENERATE_AI_TEXTS, generate_ai_texts_job
from werkbank.modules.m365_config.jobs import COLLECT, collect_job
from werkbank.modules.m365_config.notifications import m365_config_notifications
from werkbank.modules.m365_config.secure_score import FETCH_SECURE_SCORE, fetch_secure_score_job
from werkbank.modules.monitoring.dns_check import DNS_CHECK, DNS_CHECK_INTERVAL, dns_check_job
from werkbank.modules.monitoring.fortigate.collector import (
    FORTIGATE_JOB,
    FORTIGATE_JOB_INTERVAL,
    fortigate_job,
)
from werkbank.modules.monitoring.fortigate.notifications import fortigate_notifications
from werkbank.modules.monitoring.netbird.collector import (
    NETBIRD_JOB,
    NETBIRD_JOB_INTERVAL,
    netbird_job,
)
from werkbank.modules.monitoring.netbird.notifications import netbird_notifications
from werkbank.modules.monitoring.notifications import (
    monitoring_notifications,
    zabbix_area_notifications,
    zabbix_notifications,
)
from werkbank.modules.monitoring.zabbix.collector import (
    ZABBIX_JOB,
    ZABBIX_JOB_INTERVAL,
    zabbix_job,
)
from werkbank.modules.racks.vlan_sync import (
    VLAN_SYNC,
    VLAN_SYNC_INTERVAL,
    vlan_notifications,
    vlan_sync_job,
)
from werkbank.modules.responsibilities.teams import SYNC_INTERVAL as TEAMS_SYNC_INTERVAL
from werkbank.modules.responsibilities.teams import SYNC_JOB as TEAMS_SYNC
from werkbank.modules.responsibilities.teams import sync_job as teams_sync_job
from werkbank.modules.software.lifecycle_api import CLEAR_INTERVAL as SOFTWARE_CLEAR_INTERVAL
from werkbank.modules.software.lifecycle_api import CLEAR_JOB as SOFTWARE_CLEAR
from werkbank.modules.software.lifecycle_api import clear_job as software_clear_job
from werkbank.modules.software.notifications import software_notifications
from werkbank.modules.software.sync import SYNC_INTERVAL as SOFTWARE_SYNC_INTERVAL
from werkbank.modules.software.sync import SYNC_JOB as SOFTWARE_SYNC
from werkbank.modules.software.sync import sync_job as software_sync_job
from werkbank.modules.tenant.credentials import FETCH_CREDENTIALS, fetch_credentials_job
from werkbank.modules.tenant.health import FETCH_HEALTH, fetch_health_job
from werkbank.modules.tenant.inventory import FETCH_TENANT, fetch_inventory_job
from werkbank.modules.tenant.notifications import tenant_notifications
from werkbank.modules.tenant.usage import FETCH_USAGE, USAGE_INTERVAL, fetch_usage_job
from werkbank.modules.tickets.inbound import POLL, POLL_INTERVAL, poll_job
from werkbank.modules.tickets.jobs import (
    GROUP_SYNC,
    GROUP_SYNC_INTERVAL,
    HOUSEKEEPING,
    HOUSEKEEPING_INTERVAL,
    REMINDERS,
    REMINDERS_INTERVAL,
    RETENTION,
    RETENTION_INTERVAL,
    group_sync_job,
    housekeeping_job,
    reminders_job,
    retention_job,
)
from werkbank.modules.tickets.notifications import tickets_notifications
from werkbank.modules.tools.acl_store import CLEANUP_INTERVAL as ACL_CLEANUP_INTERVAL
from werkbank.modules.tools.acl_store import CLEANUP_JOB as ACL_CLEANUP
from werkbank.modules.tools.acl_store import cleanup_job as acl_cleanup_job
from werkbank.worker.jobs import JobType

CLEANUP = "kern.aufraeumen"
JOB_RETENTION_DAYS = 30


def cleanup(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    """Löscht abgelaufene Sitzungen und Anmeldevorgänge sowie alte, erledigte Aufträge."""
    now = now_utc()
    idle_limit = now - timedelta(minutes=settings.session_idle_minutes)
    db.execute(
        delete(UserSession).where(
            or_(UserSession.expires_at < now, UserSession.last_seen_at < idle_limit)
        )
    )
    db.execute(delete(AuthFlow).where(AuthFlow.expires_at < now))
    db.execute(
        delete(Job).where(
            Job.status.in_((JobStatus.DONE, JobStatus.FAILED)),
            Job.finished_at < now - timedelta(days=JOB_RETENTION_DAYS),
        )
    )
    purge_feedback(db, now)
    purge_audit_log(db)
    forget_old_entries(db, now)
    forget_old_marks(db)


def purge_audit_log(db: Session) -> int:
    """Löscht Audit-Einträge, die älter sind als die Aufbewahrungsfrist aus der Verwaltung.

    Das Audit-Log ist sonst nur anhängend. Der Datenbank-Trigger lässt das Löschen nur zu, wenn
    es für diese Transaktion angekündigt ist, und nie für Einträge, die jünger als 30 Tage sind.
    """
    days = audit_retention_days(db)
    limit = now_utc() - timedelta(days=days)
    too_old = AuditLog.occurred_at < limit
    removed = int(db.scalar(select(func.count()).select_from(AuditLog).where(too_old)) or 0)
    if removed:
        db.execute(select(func.set_config("werkbank.audit_purge", "on", True)))
        db.execute(delete(AuditLog).where(too_old))
        db.execute(select(func.set_config("werkbank.audit_purge", "off", True)))
        write_audit(
            db,
            module="kern",
            action="audit.bereinigt",
            object_type="audit_log",
            details={"geloescht": removed, "aufbewahrung_tage": days},
        )
    return removed


# Fehlgeschlagene Aufträge, die jünger sind, meldet die Glocke
FAILED_JOB_DAYS = 2


def core_notifications(db: Session, settings: Settings, now: datetime) -> Iterable[Event]:
    """Fehlgeschlagene Hintergrundaufträge (der Abruf der Einstellungen meldet sich selbst)."""
    for job in db.scalars(
        select(Job).where(
            Job.status == JobStatus.FAILED,
            Job.type != COLLECT,
            Job.finished_at >= now - timedelta(days=FAILED_JOB_DAYS),
        )
    ):
        yield Event(
            kind="kern.auftrag_fehlgeschlagen",
            key=str(job.id),
            title=f"Hintergrundauftrag „{job.type}“ ist fehlgeschlagen",
            link="/audit",
        )


NOTIFICATION_SOURCES = (
    core_notifications,
    security_alarm_events,
    m365_config_notifications,
    tenant_notifications,
    licensing_notifications,
    account_notifications,
    evergreen_notifications,
    budget_notifications,
    monitoring_notifications,
    zabbix_notifications,
    zabbix_area_notifications,
    fortigate_notifications,
    vlan_notifications,
    netbird_notifications,
    inventory_notifications,
    tickets_notifications,
    software_notifications,
    devices_notifications,
    doku_notifications,
    feedback_notifications,
)

# Mehrfachaktionen der Listen: Import trägt die Ausführungen ein (register_bulk)
from werkbank.modules.budget import bulk_api as _budget_bulk  # noqa: E402, F401
from werkbank.modules.evergreen import bulk_api as _evergreen_bulk  # noqa: E402, F401
from werkbank.modules.inventory import bulk_api as _inventory_bulk  # noqa: E402, F401
from werkbank.modules.inventory import staff_bulk_api as _inventory_staff_bulk  # noqa: E402, F401
from werkbank.modules.licensing import bulk_api as _licensing_bulk  # noqa: E402, F401
from werkbank.modules.licensing import cases_api as _licensing_cases  # noqa: E402, F401
from werkbank.modules.m365_config import bulk_api as _m365_bulk  # noqa: E402, F401
from werkbank.modules.m365_config import settings_bulk_api as _m365_settings_bulk  # noqa: E402, F401
from werkbank.modules.network import api as _network_bulk  # noqa: E402, F401
from werkbank.modules.racks import vlan_check_api as _racks_vlans_bulk  # noqa: E402, F401
from werkbank.modules.responsibilities import api as _responsibilities_bulk  # noqa: E402, F401
from werkbank.modules.tickets import bulk_api as _tickets_bulk  # noqa: E402, F401

REGISTRY: dict[str, JobType] = {
    BULK_JOB: JobType(handler=bulk_job),
    CLEANUP: JobType(handler=cleanup, interval=timedelta(hours=1)),
    BACKUP_JOB: JobType(handler=backup_job, interval=BACKUP_JOB_INTERVAL),
    NOTIFY: JobType(handler=make_notify_job(NOTIFICATION_SOURCES), interval=NOTIFY_INTERVAL),
    DELIVER: JobType(handler=deliver_job, interval=DELIVER_INTERVAL),
    PUSH_DELIVER: JobType(handler=push_job, interval=PUSH_DELIVER_INTERVAL),
    DNS_CHECK: JobType(handler=dns_check_job, interval=DNS_CHECK_INTERVAL),
    ZABBIX_JOB: JobType(handler=zabbix_job, interval=ZABBIX_JOB_INTERVAL),
    FORTIGATE_JOB: JobType(handler=fortigate_job, interval=FORTIGATE_JOB_INTERVAL),
    VLAN_SYNC: JobType(handler=vlan_sync_job, interval=VLAN_SYNC_INTERVAL),
    NETBIRD_JOB: JobType(handler=netbird_job, interval=NETBIRD_JOB_INTERVAL),
    NINJA_SYNC: JobType(handler=ninja_sync_job, interval=NINJA_SYNC_INTERVAL),
    PSREF_SYNC: JobType(handler=psref_job, interval=PSREF_SYNC_INTERVAL),
    LENOVO_SYNC: JobType(handler=lenovo_job, interval=LENOVO_SYNC_INTERVAL),
    LOAN_JOB: JobType(handler=loan_job, interval=LOAN_JOB_INTERVAL),
    ENTRY_MAILS: JobType(handler=entry_mail_job, interval=ENTRY_MAILS_INTERVAL),
    ENTRA_SYNC: JobType(handler=entra_sync_job, interval=ENTRA_SYNC_INTERVAL),
    GROUP_SYNC: JobType(handler=group_sync_job, interval=GROUP_SYNC_INTERVAL),
    HOUSEKEEPING: JobType(handler=housekeeping_job, interval=HOUSEKEEPING_INTERVAL),
    REMINDERS: JobType(handler=reminders_job, interval=REMINDERS_INTERVAL),
    RETENTION: JobType(handler=retention_job, interval=RETENTION_INTERVAL),
    DOKU_VERSIONS: JobType(handler=doku_versions_job, interval=DOKU_VERSIONS_INTERVAL),
    DOKU_CLEANUP: JobType(handler=doku_cleanup_job, interval=DOKU_CLEANUP_INTERVAL),
    STATUS_JOB: JobType(handler=status_job, interval=STATUS_JOB_INTERVAL),
    GENERATE_AI_TEXTS: JobType(handler=generate_ai_texts_job, interval=timedelta(hours=1)),
    GENERATE_AI_SUGGESTIONS: JobType(handler=generate_suggestions_job, interval=timedelta(hours=1)),
    SOFTWARE_CLEAR: JobType(handler=software_clear_job, interval=SOFTWARE_CLEAR_INTERVAL),
}


def build_registry(settings: Settings) -> dict[str, JobType]:
    """Auftragsarten dieser Installation: Kern und, wenn eingerichtet, der Abruf aus dem Tenant."""
    registry = dict(REGISTRY)
    if settings.tickets_mail_configured:
        registry[POLL] = JobType(handler=poll_job, interval=POLL_INTERVAL)
    if settings.collector_configured:
        registry[COLLECT] = JobType(
            handler=collect_job, interval=timedelta(hours=max(settings.collector_interval_hours, 1))
        )
        registry[ACL_CLEANUP] = JobType(handler=acl_cleanup_job, interval=ACL_CLEANUP_INTERVAL)
        registry[LICENSING_SYNC] = JobType(
            handler=licensing_sync_job, interval=LICENSING_SYNC_INTERVAL
        )
        registry[SOFTWARE_SYNC] = JobType(
            handler=software_sync_job, interval=SOFTWARE_SYNC_INTERVAL
        )
        registry[TEAMS_SYNC] = JobType(handler=teams_sync_job, interval=TEAMS_SYNC_INTERVAL)
        registry[FETCH_MESSAGES] = JobType(
            handler=fetch_messages_job,
            interval=timedelta(hours=max(settings.message_center_interval_hours, 1)),
        )
        if settings.secure_score_enabled:
            registry[FETCH_SECURE_SCORE] = JobType(
                handler=fetch_secure_score_job,
                interval=timedelta(hours=max(settings.secure_score_interval_hours, 1)),
            )
        if settings.tenant_monitor_enabled:
            registry[FETCH_TENANT] = JobType(
                handler=fetch_inventory_job,
                interval=timedelta(hours=max(settings.tenant_monitor_interval_hours, 1)),
            )
        if settings.tenant_credentials_enabled:
            registry[FETCH_CREDENTIALS] = JobType(
                handler=fetch_credentials_job,
                interval=timedelta(hours=max(settings.tenant_monitor_interval_hours, 1)),
            )
        if settings.tenant_health_enabled:
            registry[FETCH_HEALTH] = JobType(
                handler=fetch_health_job,
                interval=timedelta(minutes=max(settings.tenant_health_interval_minutes, 5)),
            )
        if settings.tenant_usage_enabled:
            registry[FETCH_USAGE] = JobType(handler=fetch_usage_job, interval=USAGE_INTERVAL)
    return registry
