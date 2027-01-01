"""Nichts vergessen: Jede Tabelle ist an die globale Suche angeschlossen oder bewusst ausgenommen.

Wer eine Tabelle anlegt, trägt sie hier ein: unter ``SEARCHED``, wenn ihre Einträge zu finden sind
(Anbieter in ``search.py`` des Moduls, angemeldet in ``main.py``), sonst mit Grund unter
``EXCEPTIONS`` (Regel „Globale Suche“ in ``CLAUDE.md``).
"""

import re
from typing import Any

import pytest
from sqlalchemy import event

from tests.test_doku import client_for
from tests.test_search_areas import ask
from tests.test_search_modules import WORD, Rows, world  # noqa: F401
from werkbank.core.roles import Role
from werkbank.db import Base, get_engine
from werkbank.main import create_app


def _names(text: str) -> set[str]:
    return set(text.split())


# Einträge, die zu finden sind, samt der Tabellen, deren Werte dabei durchsucht werden
SEARCHED = _names("""
    budget_accounts budget_contacts budget_contracts budget_invoice_lines budget_invoices
    budget_items budget_partners
    cfg_changes cfg_setting_meta cfg_settings
    doku_pages ev_entries feedback_entries feedback_replies
    inventory_departments inventory_entries inventory_exits inventory_floors inventory_hardware
    inventory_issue_items inventory_issues inventory_kinds inventory_loan_items inventory_loans
    inventory_makers inventory_models inventory_positions inventory_rack_roles
    inventory_return_items inventory_returns inventory_rooms inventory_sections inventory_sites
    inventory_workplaces
    lic_account_kinds lic_accounts lic_packages lic_positions lic_quota_members lic_quotas
    mon_fg_devices mon_fg_snapshots mon_nb_state mon_zbx_hosts
    net_hosts net_ip_addresses net_ip_blocks net_parents net_records net_subnets net_vlans net_zones
    plan_devices plan_places
    project_meetings project_tasks projects
    rack_cassettes rack_devices rack_fields rack_model_names rack_models rack_runs rack_stacks racks
    responsibilities responsibility_drives responsibility_roles responsibility_subjects
    responsibility_teams
    software software_components
    tenant_credentials tenant_licenses
    ticket_areas ticket_categories tickets
""")

# Grund → Tabellen, deren Einträge bewusst nicht als Treffer erscheinen
EXCEPTIONS: dict[str, set[str]] = {
    "Betrieb der Werkbank: Konten, Sitzungen, Protokolle, Hintergrund und Zwischenspeicher": _names(
        """
        app_settings audit_log auth_flows backup_runs branding_assets jobs permission_profiles
        security_counters user_avatars user_permission_profiles user_sessions users
        dev_admin_sessions lic_group_members software_group_members ticket_group_members
        ticket_membership_cache cfg_ai_texts
        """
    ),
    "Persönliche Einstellungen und Meldungen der angemeldeten Person": _names(
        """
        nav_entries notification_channels notification_kinds notification_marks
        notification_mutes notifications push_subscriptions tool_history tool_prefs
        ticket_nav_prefs ticket_recent ticket_achievement_events ticket_achievement_profiles
        user_views saved_filters
        """
    ),
    "Eigene Szenarien im ACL-Simulator: nur dort und nur für die eigene Person": _names(
        "acl_owner_states acl_scenario_versions acl_scenarios"
    ),
    "Rechte und Bereiche: Der Zuschnitt entscheidet über Treffer, ist aber selbst keiner": _names(
        """
        doku_page_rights doku_space_members doku_spaces mon_nb_area_grants mon_nb_areas
        mon_zbx_area_grants mon_zbx_areas net_area_grants net_areas project_members
        ticket_area_grants
        """
    ),
    "Verläufe, Versionen, Läufe und Messwerte: zu sehen am Eintrag oder in der Auswertung": _names(
        """
        cfg_setting_meta_history cfg_setting_versions cfg_snapshots doku_versions
        inventory_entry_events inventory_events inventory_issue_messages inventory_loan_messages
        inventory_person_states inventory_sync_runs lic_account_events lic_position_events
        mon_dns_runs mon_fg_runs mon_nb_checks mon_nb_daily mon_nb_events mon_nb_blocks
        mon_nb_peer_days mon_nb_policies_seen mon_nb_runs mon_zbx_downtime mon_zbx_maint_log
        mon_zbx_outages mon_zbx_problem_hours mon_zbx_report_days mon_zbx_runs mon_zbx_status
        mon_zbx_trigger_stats net_ip_history net_subnet_history plan_place_history
        rack_history
        software_person_changes tenant_license_samples tenant_service_health tenant_usage_days
        tenant_usage_periods tenant_user_samples ticket_audit ticket_mail_log ticket_mail_out
        ticket_retention_runs
        """
    ),
    "Hinweise und Vorgänge, die sich erledigen: stehen in Aufgaben, Glocke und Arbeitslisten": (
        _names(
            """
            dev_associations inventory_cases inventory_monitor_ignored inventory_ninja_ignored
            inventory_position_reviews lic_cases lic_deviations_seen lic_name_links
            mon_dns_accepted mon_dns_rows mon_fg_exceptions mon_fg_findings mon_fg_rule_states
            mon_fg_unused mon_nb_changes mon_nb_hints mon_zbx_maintenances mon_zbx_problems
            mon_zbx_unmonitored net_ip_external responsibility_ticket_dismissals
            software_ticket_dismissals tenant_service_issues ticket_review
            """
        )
    ),
    "Teil eines Eintrags, der selbst zu finden ist (Zuordnung, Unterliste, Datei)": _names(
        """
        budget_contract_items budget_item_closures budget_plan_values cfg_recommendation_links
        doku_comments doku_images doku_threads ev_notes inventory_entry_tasks inventory_exit_parts
        inventory_floor_plans inventory_issue_tasks inventory_ticket_links inventory_warranties
        inventory_workplace_positions lic_position_packages mon_zbx_host_links project_contacts
        project_evidence project_links project_meeting_files project_schedule_items rack_cables
        rack_model_name_photos rack_model_photos
        rack_neighbor_decisions rack_neighbor_readings rack_plan_offsets
        rack_port_groups rack_port_vlans rack_ports rack_run_tests rack_tunnel_peers
        rack_tunnel_ways rack_vlan_decisions
        plan_gate_sites plan_ssids
        rack_vlan_findings rack_vlan_port_links rack_vlan_ports rack_vlan_readings rack_vlan_sources
        responsibility_team_owners
        responsibility_ticket_links software_decisions software_evidence software_groups
        software_project_links software_quotas software_ticket_links software_users
        ticket_attachments ticket_participants
        """
    ),
    "Text der Nachrichten in Tickets: wie in der Ticketliste nicht durchsucht": _names(
        "ticket_entries"
    ),
    "Einstellungen und Stammdaten eines Bereichs: über die Seiten der Einstellungen": _names(
        """
        budget_frames budget_statistics budget_tags cfg_recommendations inventory_accessories
        inventory_checklist_templates inventory_cities inventory_department_aliases
        inventory_entry_templates inventory_kit_row_kinds inventory_kit_rows inventory_kits
        inventory_mail_pages inventory_number_ranges inventory_retire_reasons
        inventory_workplace_purposes
        mon_zbx_group_sites ticket_blocks ticket_retention ticket_sla ticket_solution_types
        ticket_templates
        """
    ),
    "Import-Vorgänge: Arbeitsliste, das Ergebnis ist als Rechnung zu finden": _names(
        "budget_import_rows budget_imports"
    ),
}


def tables() -> set[str]:
    create_app()
    return set(Base.metadata.tables)


def test_every_table_is_searched_or_excluded() -> None:
    known = tables()
    excluded = [name for names in EXCEPTIONS.values() for name in names]
    assert len(excluded) == len(set(excluded)), "Eine Tabelle steht unter zwei Gründen."
    assert not SEARCHED & set(excluded), "Eine Tabelle ist angeschlossen und ausgenommen."
    missing = known - SEARCHED - set(excluded)
    assert not missing, (
        f"Nicht an die globale Suche angeschlossen: {sorted(missing)}. Anbieter ergänzen und unter "
        "SEARCHED eintragen oder mit Grund unter EXCEPTIONS."
    )
    gone = (SEARCHED | set(excluded)) - known
    assert not gone, f"Diese Tabellen gibt es nicht mehr: {sorted(gone)}"


@pytest.mark.db
def test_searched_tables_are_really_read(world: Rows) -> None:  # noqa: F811
    """``SEARCHED`` ist keine Behauptung: Mit allen Rollen liest die Suche jede dieser Tabellen."""
    seen: set[str] = set()

    def note(_conn: Any, _cursor: Any, statement: str, *_rest: Any) -> None:
        seen.update(re.findall(r"(?:FROM|JOIN|,) ([a-z_0-9]+)", statement))

    roles = [role.value for role in Role]
    clients = [
        client_for("Tim Ticket", roles),
        # Stellen liefert die Lizenzverwaltung nur, wenn der IT-Bestand sie nicht schon zeigt
        client_for("Ina Beispiel", ["Lizenzen.Leser"]),
    ]
    event.listen(get_engine(), "before_cursor_execute", note)
    try:
        for client in clients:
            assert ask(client, WORD)["incomplete"] is False
    finally:
        event.remove(get_engine(), "before_cursor_execute", note)
    assert not SEARCHED - seen, f"Angeblich durchsucht, aber nie gelesen: {sorted(SEARCHED - seen)}"
