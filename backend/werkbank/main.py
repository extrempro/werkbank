"""Einstiegspunkt der Werkbank-API."""

import logging

from fastapi import FastAPI, Response, status
from fastapi.exceptions import RequestValidationError

from werkbank import __version__
from werkbank.backup.api import router as backup_router
from werkbank.config import Settings, get_settings
from werkbank.core.account_sessions import router as account_sessions_router
from werkbank.core.admin_settings import router as admin_settings_router
from werkbank.core.audit_api import router as audit_router
from werkbank.core.auth import router as auth_router
from werkbank.core.auth import test_router as auth_test_router
from werkbank.core.avatar import router as avatar_router
from werkbank.core.bodylimit import BodyLimitMiddleware
from werkbank.core.branding import router as branding_router
from werkbank.core.catchup import router as catchup_router
from werkbank.core.color_themes import router as color_themes_router
from werkbank.core.csrf import OriginCheckMiddleware
from werkbank.core.filters import router as filters_router
from werkbank.core.hidden_chars import HiddenCharsMiddleware
from werkbank.core.navigation import router as navigation_router
from werkbank.core.notifications import router as notifications_router
from werkbank.core.permission_tasks import permission_tasks
from werkbank.core.permissions_api import router as permissions_router
from werkbank.core.push import router as push_router
from werkbank.core.ratelimit import RateLimitMiddleware, default_rules
from werkbank.core.search import router as search_router
from werkbank.core.security_events import BUFFER as SECURITY_BUFFER
from werkbank.core.security_events import SecurityCounterMiddleware
from werkbank.core.security_events import flush as flush_security_counts
from werkbank.core.security_events import router as metrics_router
from werkbank.core.systems import router as systems_router
from werkbank.core.tasks import router as tasks_router
from werkbank.core.validation import validation_error_handler
from werkbank.core.views import router as views_router
from werkbank.core.whats_new import router as whats_new_router
from werkbank.db import database_ready
from werkbank.modules.budget.api import router as budget_router
from werkbank.modules.budget.bulk_api import router as budget_bulk_router
from werkbank.modules.budget.contacts import router as budget_contacts_router
from werkbank.modules.budget.imports import router as budget_imports_router
from werkbank.modules.budget.search import budget_search
from werkbank.modules.budget.tasks import budget_tasks
from werkbank.modules.devices.admin import router as devices_admin_router
from werkbank.modules.devices.api import router as devices_router
from werkbank.modules.devices.tasks import devices_tasks
from werkbank.modules.doku.admin_api import router as doku_admin_router
from werkbank.modules.doku.api import router as doku_router
from werkbank.modules.doku.collab import router as doku_live_router
from werkbank.modules.doku.d3_api import router as doku_d3_router
from werkbank.modules.doku.export_api import router as doku_export_router
from werkbank.modules.doku.images_api import router as doku_images_router
from werkbank.modules.doku.overview_api import router as doku_overview_router
from werkbank.modules.doku.search import doku_search
from werkbank.modules.doku.tasks import doku_tasks
from werkbank.modules.evergreen.api import router as evergreen_router
from werkbank.modules.evergreen.bulk_api import router as evergreen_bulk_router
from werkbank.modules.evergreen.search import evergreen_search
from werkbank.modules.evergreen.tasks import evergreen_tasks
from werkbank.modules.exchange.api import router as exchange_router
from werkbank.modules.exchange.netbox_api import router as exchange_netbox_router
from werkbank.modules.feedback.api import router as feedback_router
from werkbank.modules.feedback.search import feedback_search
from werkbank.modules.feedback.tasks import feedback_tasks
from werkbank.modules.inventory.api import router as inventory_router
from werkbank.modules.inventory.bulk_api import router as inventory_bulk_router
from werkbank.modules.inventory.cases import router as inventory_cases_router
from werkbank.modules.inventory.department_page import router as inventory_departments_router
from werkbank.modules.inventory.entries_api import router as inventory_entries_router
from werkbank.modules.inventory.entry_mails_api import router as entry_mails_router
from werkbank.modules.inventory.entry_templates_api import router as entry_templates_router
from werkbank.modules.inventory.exits_api import router as inventory_exits_router
from werkbank.modules.inventory.export_api import router as inventory_export_router
from werkbank.modules.inventory.issues import public_router as inventory_issue_public_router
from werkbank.modules.inventory.issues import router as inventory_issues_router
from werkbank.modules.inventory.lenovo_admin import router as inventory_lenovo_admin_router
from werkbank.modules.inventory.lenovo_sync import router as inventory_lenovo_router
from werkbank.modules.inventory.loans import router as inventory_loans_router
from werkbank.modules.inventory.locations import router as inventory_locations_router
from werkbank.modules.inventory.lookup import router as inventory_lookup_router
from werkbank.modules.inventory.ninja_admin import router as inventory_ninja_admin_router
from werkbank.modules.inventory.position_reviews import review_tasks
from werkbank.modules.inventory.position_reviews import router as position_reviews_router
from werkbank.modules.inventory.psref_sync import router as inventory_psref_router
from werkbank.modules.inventory.search import inventory_search
from werkbank.modules.inventory.search_processes import processes_search
from werkbank.modules.inventory.staff import router as inventory_staff_router
from werkbank.modules.inventory.staff_bulk_api import router as inventory_staff_bulk_router
from werkbank.modules.inventory.staff_import import router as inventory_staff_import_router
from werkbank.modules.inventory.statistics import router as inventory_statistics_router
from werkbank.modules.inventory.tasks import entry_tasks, exit_tasks, inventory_tasks
from werkbank.modules.inventory.ticket_links import router as inventory_ticket_links_router
from werkbank.modules.inventory.whereabouts import router as inventory_whereabouts_router
from werkbank.modules.licensing.accounts import account_tasks
from werkbank.modules.licensing.accounts_api import router as licensing_accounts_router
from werkbank.modules.licensing.api import router as licensing_router
from werkbank.modules.licensing.bestand_api import router as licensing_bestand_router
from werkbank.modules.licensing.bulk_api import router as licensing_bulk_router
from werkbank.modules.licensing.cases_api import router as licensing_cases_router
from werkbank.modules.licensing.deviations_api import router as licensing_deviations_router
from werkbank.modules.licensing.name_links import router as licensing_name_links_router
from werkbank.modules.licensing.notifications import licensing_tasks
from werkbank.modules.licensing.quotas_api import router as licensing_quotas_router
from werkbank.modules.licensing.search import licensing_search
from werkbank.modules.m365_config.api import router as m365_config_router
from werkbank.modules.m365_config.bulk_api import router as m365_bulk_router
from werkbank.modules.m365_config.permissions import router as collector_check_router
from werkbank.modules.m365_config.recommendations_api import router as recommendations_router
from werkbank.modules.m365_config.search import m365_config_search
from werkbank.modules.m365_config.settings_bulk_api import router as m365_settings_bulk_router
from werkbank.modules.m365_config.snapshots_api import router as m365_snapshots_router
from werkbank.modules.m365_config.systems import m365_config_systems
from werkbank.modules.m365_config.tasks import m365_config_tasks
from werkbank.modules.monitoring.admin import router as monitoring_admin_router
from werkbank.modules.monitoring.fortigate.admin import router as fortigate_admin_router
from werkbank.modules.monitoring.fortigate.api import router as fortigate_router
from werkbank.modules.monitoring.fortigate.rules_admin import router as fortigate_rulebook_router
from werkbank.modules.monitoring.fortigate.rules_api import router as fortigate_rules_router
from werkbank.modules.monitoring.fortigate.tasks import fortigate_tasks
from werkbank.modules.monitoring.netbird.admin import router as netbird_admin_router
from werkbank.modules.monitoring.netbird.api import router as netbird_router
from werkbank.modules.monitoring.netbird.areas_api import area_tasks as netbird_area_tasks
from werkbank.modules.monitoring.netbird.areas_api import router as netbird_areas_router
from werkbank.modules.monitoring.netbird.tasks import netbird_tasks
from werkbank.modules.monitoring.search import monitoring_search
from werkbank.modules.monitoring.systems import (
    fortigate_systems,
    netbird_systems,
    zabbix_systems,
)
from werkbank.modules.monitoring.zabbix.admin import router as zabbix_admin_router
from werkbank.modules.monitoring.zabbix.api import router as zabbix_router
from werkbank.modules.monitoring.zabbix.areas_api import area_tasks
from werkbank.modules.monitoring.zabbix.areas_api import router as zabbix_areas_router
from werkbank.modules.monitoring.zabbix.reports_api import router as zabbix_reports_router
from werkbank.modules.network.admin import router as network_admin_router
from werkbank.modules.network.api import router as network_router
from werkbank.modules.network.check_api import router as network_check_router
from werkbank.modules.network.parent_api import router as network_parent_router
from werkbank.modules.network.search import network_search
from werkbank.modules.network.systems import dns_systems
from werkbank.modules.network.vlan_api import router as network_vlan_router
from werkbank.modules.people.api import router as people_router
from werkbank.modules.projects.api import router as projects_router
from werkbank.modules.projects.evidence_api import router as projects_evidence_router
from werkbank.modules.projects.schedule_api import router as projects_schedule_router
from werkbank.modules.projects.search import projects_search
from werkbank.modules.projects.team_api import router as projects_team_router
from werkbank.modules.racks.access_points import router as racks_access_points_router
from werkbank.modules.racks.addresses import router as racks_addresses_router
from werkbank.modules.racks.bulk_api import router as racks_bulk_router
from werkbank.modules.racks.cable_list import router as racks_cable_list_router
from werkbank.modules.racks.cables import router as racks_cables_router
from werkbank.modules.racks.cassettes import router as racks_cassettes_router
from werkbank.modules.racks.catalog import router as racks_catalog_router
from werkbank.modules.racks.devices import router as racks_devices_router
from werkbank.modules.racks.floor_devices import router as racks_floor_devices_router
from werkbank.modules.racks.found_devices_api import router as racks_found_router
from werkbank.modules.racks.model_devices import router as racks_model_devices_router
from werkbank.modules.racks.model_merge import router as racks_model_merge_router
from werkbank.modules.racks.photos import router as racks_photos_router
from werkbank.modules.racks.port_vlans_api import router as racks_port_vlans_router
from werkbank.modules.racks.racks import router as racks_router
from werkbank.modules.racks.roles import router as racks_roles_router
from werkbank.modules.racks.room_lines import router as racks_room_lines_router
from werkbank.modules.racks.run_tests_api import router as racks_run_tests_router
from werkbank.modules.racks.runs import router as racks_runs_router
from werkbank.modules.racks.search import racks_search
from werkbank.modules.racks.stacks import router as racks_stacks_router
from werkbank.modules.racks.topology_api import router as racks_topology_router
from werkbank.modules.racks.topology_decide import router as racks_topology_decide_router
from werkbank.modules.racks.vlan_auto_api import router as racks_vlan_auto_router
from werkbank.modules.racks.vlan_check_api import router as racks_vlan_check_router
from werkbank.modules.racks.vlan_commands_api import router as racks_vlan_commands_router
from werkbank.modules.racks.vlan_sync import vlan_tasks
from werkbank.modules.responsibilities.api import router as responsibilities_router
from werkbank.modules.responsibilities.search import responsibilities_search
from werkbank.modules.responsibilities.tickets_api import (
    router as responsibilities_tickets_router,
)
from werkbank.modules.software.api import router as software_router
from werkbank.modules.software.evidence_api import router as software_evidence_router
from werkbank.modules.software.leader_api import router as software_leader_router
from werkbank.modules.software.lifecycle_api import router as software_lifecycle_router
from werkbank.modules.software.members_api import router as software_members_router
from werkbank.modules.software.persons_api import router as software_persons_router
from werkbank.modules.software.search import software_search
from werkbank.modules.software.tasks import software_tasks
from werkbank.modules.software.tickets_api import router as software_tickets_router
from werkbank.modules.tenant.api import router as tenant_router
from werkbank.modules.tenant.search import tenant_search
from werkbank.modules.tenant.systems import tenant_systems
from werkbank.modules.tenant.tasks import tenant_tasks
from werkbank.modules.tenant.usage_api import router as tenant_usage_router
from werkbank.modules.tickets.achievements_api import router as tickets_achievements_router
from werkbank.modules.tickets.api import router as tickets_router
from werkbank.modules.tickets.bulk_api import router as tickets_bulk_router
from werkbank.modules.tickets.mail_api import router as tickets_mail_router
from werkbank.modules.tickets.mail_api import test_router as tickets_mail_test_router
from werkbank.modules.tickets.mailbox import is_test
from werkbank.modules.tickets.mailbox_setup import router as tickets_mailbox_router
from werkbank.modules.tickets.ops_api import router as tickets_ops_router
from werkbank.modules.tickets.people_api import router as tickets_people_router
from werkbank.modules.tickets.recent_api import router as tickets_recent_router
from werkbank.modules.tickets.search import tickets_search
from werkbank.modules.tickets.settings_api import router as tickets_settings_router
from werkbank.modules.tickets.settings_api import test_router as tickets_test_router
from werkbank.modules.tickets.tasks import tickets_tasks
from werkbank.modules.tickets.uploads_api import router as tickets_uploads_router
from werkbank.modules.tickets.work_api import router as tickets_work_router
from werkbank.modules.tools.account import router as tools_account_router
from werkbank.modules.tools.acl_export import router as tools_acl_router
from werkbank.modules.tools.acl_store import router as tools_acl_store_router
from werkbank.modules.tools.api import router as tools_router
from werkbank.modules.tools.html_preview import router as tools_html_router
from werkbank.security import SecurityHeadersMiddleware
from werkbank.web import mount_frontend


def configure_logging(level: str) -> None:
    """Meldungen der Werkbank (Logger „werkbank.*“) ins Log des Containers, ab ``LOG_LEVEL``.

    uvicorn richtet nur seine eigenen Logger ein; ohne das gingen Hinweise und Warnungen aus
    Anfragen verloren.
    """
    logger = logging.getLogger("werkbank")
    if not logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
        logger.addHandler(handler)
        # nicht zusätzlich an den Root-Logger weiterreichen (sonst doppelt, falls der Server
        # selbst einen einrichtet)
        logger.propagate = False
    logger.setLevel(level.upper())


def create_app(settings: Settings | None = None) -> FastAPI:
    """Erzeugt die FastAPI-Anwendung."""
    settings = settings or get_settings()
    settings.validate_for_startup()
    configure_logging(settings.log_level)

    app = FastAPI(
        title="Werkbank",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.settings = settings
    # 422 ohne die abgelehnte Eingabe (core/validation.py)
    app.add_exception_handler(RequestValidationError, validation_error_handler)
    # Module, die Aufgaben für die Startseite melden
    app.state.task_providers = [
        m365_config_tasks,
        evergreen_tasks,
        feedback_tasks,
        review_tasks,
        tenant_tasks,
        budget_tasks,
        entry_tasks,
        exit_tasks,
        inventory_tasks,
        devices_tasks,
        netbird_tasks,
        fortigate_tasks,
        vlan_tasks,
        tickets_tasks,
        licensing_tasks,
        account_tasks,
        doku_tasks,
        software_tasks,
        permission_tasks,
        area_tasks,
        netbird_area_tasks,
    ]
    # Module, die den Stand ihrer Systeme für die Startseite melden
    app.state.system_providers = [
        tenant_systems,
        zabbix_systems,
        fortigate_systems,
        netbird_systems,
        dns_systems,
        m365_config_systems,
    ]
    # Module, die Treffer für die Suche liefern
    app.state.search_providers = [
        m365_config_search,
        evergreen_search,
        tenant_search,
        licensing_search,
        budget_search,
        projects_search,
        tickets_search,
        inventory_search,
        processes_search,
        responsibilities_search,
        racks_search,
        network_search,
        software_search,
        monitoring_search,
        doku_search,
        feedback_search,
    ]
    # Reihenfolge: zuletzt hinzugefügt = äußerste Schicht. Sicherheits-Header immer setzen.
    app.add_middleware(HiddenCharsMiddleware)
    app.add_middleware(
        BodyLimitMiddleware, max_bytes=max(settings.request_body_max_mb, 1) * 1024 * 1024
    )
    app.add_middleware(OriginCheckMiddleware, allowed_origin=settings.public_origin)
    app.add_middleware(RateLimitMiddleware, rules=default_rules(settings))
    # Zählt abgewiesene Anfragen (auch 429, 403 der Origin-Prüfung, 413) für Messwerte und Alarm
    app.add_middleware(SecurityCounterMiddleware)
    app.add_middleware(SecurityHeadersMiddleware)
    app.include_router(auth_router)
    app.include_router(metrics_router)
    if settings.enable_test_login and is_test(settings):
        # Nur für automatische Tests; in Produktion gibt es diesen Pfad nicht
        app.include_router(auth_test_router)
    app.include_router(account_sessions_router)
    app.include_router(audit_router)
    app.include_router(catchup_router)
    app.include_router(permissions_router)
    app.include_router(whats_new_router)
    app.include_router(avatar_router)
    app.include_router(admin_settings_router)
    app.include_router(backup_router)
    app.include_router(branding_router)
    app.include_router(color_themes_router)
    app.include_router(search_router)
    app.include_router(navigation_router)
    app.include_router(views_router)
    app.include_router(filters_router)
    app.include_router(tasks_router)
    app.include_router(systems_router)
    app.include_router(push_router)
    app.include_router(notifications_router)
    app.include_router(software_router)
    app.include_router(software_members_router)
    app.include_router(software_persons_router)
    app.include_router(software_leader_router)
    app.include_router(software_tickets_router)
    app.include_router(software_lifecycle_router)
    app.include_router(software_evidence_router)
    app.include_router(responsibilities_tickets_router)
    app.include_router(responsibilities_router)
    app.include_router(feedback_router)
    app.include_router(m365_snapshots_router)
    app.include_router(m365_bulk_router)
    app.include_router(m365_settings_bulk_router)
    app.include_router(m365_config_router)
    app.include_router(recommendations_router)
    app.include_router(collector_check_router)
    app.include_router(tenant_router)
    app.include_router(tenant_usage_router)
    app.include_router(budget_router)
    app.include_router(budget_bulk_router)
    app.include_router(budget_contacts_router)
    app.include_router(budget_imports_router)
    # Vor dem Hauptrouter: feste Pfade wie /api/projects/people vor /{project_id}
    app.include_router(projects_team_router)
    app.include_router(projects_evidence_router)
    app.include_router(projects_schedule_router)
    app.include_router(projects_router)
    app.include_router(doku_router)
    app.include_router(doku_d3_router)
    app.include_router(doku_images_router)
    app.include_router(doku_export_router)
    app.include_router(doku_overview_router)
    app.include_router(doku_admin_router)
    app.include_router(doku_live_router)
    app.include_router(inventory_bulk_router)
    app.include_router(inventory_export_router)
    app.include_router(inventory_entries_router)
    app.include_router(entry_templates_router)
    app.include_router(entry_mails_router)
    app.include_router(inventory_exits_router)
    app.include_router(inventory_staff_bulk_router)
    app.include_router(inventory_ticket_links_router)
    app.include_router(inventory_departments_router)
    app.include_router(inventory_router)
    app.include_router(inventory_locations_router)
    app.include_router(inventory_staff_router)
    app.include_router(inventory_cases_router)
    app.include_router(inventory_ninja_admin_router)
    app.include_router(inventory_loans_router)
    app.include_router(inventory_issues_router)
    app.include_router(inventory_issue_public_router)
    app.include_router(inventory_psref_router)
    app.include_router(inventory_lenovo_router)
    app.include_router(inventory_lenovo_admin_router)
    app.include_router(inventory_statistics_router)
    app.include_router(inventory_whereabouts_router)
    app.include_router(inventory_lookup_router)
    app.include_router(tools_router)
    app.include_router(tools_html_router)
    app.include_router(tools_account_router)
    app.include_router(tools_acl_router)
    app.include_router(tools_acl_store_router)
    app.include_router(network_router)
    app.include_router(network_vlan_router)
    app.include_router(network_parent_router)
    app.include_router(network_check_router)
    app.include_router(network_admin_router)
    app.include_router(racks_vlan_auto_router)
    app.include_router(racks_vlan_check_router)
    app.include_router(racks_vlan_commands_router)
    app.include_router(racks_topology_router)
    app.include_router(racks_topology_decide_router)
    app.include_router(racks_router)
    app.include_router(racks_access_points_router)
    app.include_router(racks_catalog_router)
    app.include_router(racks_model_merge_router)
    app.include_router(racks_model_devices_router)
    app.include_router(racks_photos_router)
    app.include_router(racks_devices_router)
    app.include_router(racks_found_router)
    app.include_router(racks_floor_devices_router)
    app.include_router(racks_addresses_router)
    app.include_router(racks_port_vlans_router)
    app.include_router(racks_bulk_router)
    app.include_router(racks_cable_list_router)
    app.include_router(racks_cables_router)
    app.include_router(racks_cassettes_router)
    app.include_router(racks_roles_router)
    app.include_router(racks_room_lines_router)
    app.include_router(racks_runs_router)
    app.include_router(racks_run_tests_router)
    app.include_router(racks_stacks_router)
    app.include_router(exchange_router)
    app.include_router(exchange_netbox_router)
    app.include_router(monitoring_admin_router)
    app.include_router(zabbix_areas_router)
    app.include_router(zabbix_router)
    app.include_router(zabbix_reports_router)
    app.include_router(zabbix_admin_router)
    app.include_router(fortigate_rules_router)
    app.include_router(fortigate_rulebook_router)
    app.include_router(fortigate_router)
    app.include_router(fortigate_admin_router)
    app.include_router(netbird_areas_router)
    app.include_router(netbird_router)
    app.include_router(netbird_admin_router)
    app.include_router(evergreen_bulk_router)
    app.include_router(evergreen_router)
    app.include_router(devices_admin_router)
    app.include_router(devices_router)
    # Einstellungen vor den Tickets, damit /api/tickets/settings nicht als Ticket-Nr. gilt
    app.include_router(tickets_mailbox_router)
    app.include_router(tickets_settings_router)
    app.include_router(tickets_mail_router)
    if is_test(settings):
        # Nur für automatische Tests; in Produktion gibt es diese Pfade nicht
        app.include_router(tickets_mail_test_router)
        app.include_router(tickets_test_router)
    app.include_router(tickets_ops_router)
    app.include_router(tickets_work_router)
    app.include_router(tickets_recent_router)
    app.include_router(tickets_achievements_router)
    app.include_router(tickets_bulk_router)
    app.include_router(tickets_uploads_router)
    app.include_router(tickets_people_router)
    app.include_router(tickets_router)
    app.include_router(licensing_name_links_router)
    app.include_router(inventory_staff_import_router)
    app.include_router(position_reviews_router)
    app.include_router(licensing_bulk_router)
    app.include_router(licensing_accounts_router)
    app.include_router(licensing_cases_router)
    app.include_router(licensing_deviations_router)
    app.include_router(licensing_quotas_router)
    app.include_router(licensing_router)
    app.include_router(licensing_bestand_router)
    app.include_router(people_router)

    @app.get("/health", include_in_schema=False)
    def health() -> dict[str, str]:
        """Lebenszeichen für Docker. Enthält bewusst keine Details."""
        # Schreibt gezählte abgewiesene Anfragen auch dann, wenn gerade niemand die App nutzt
        if SECURITY_BUFFER.due():
            flush_security_counts()
        return {"status": "ok"}

    @app.get("/health/ready", include_in_schema=False)
    def ready(response: Response) -> dict[str, str]:
        """Bereitschaft: Datenbank erreichbar. Enthält bewusst keine Details."""
        if database_ready():
            return {"status": "ok"}
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {"status": "unavailable"}

    # Zuletzt: alle übrigen GET-Pfade liefern die Oberfläche aus.
    mount_frontend(app, settings.static_dir)
    return app


app = create_app()
