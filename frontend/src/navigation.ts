import type { IconName } from "./components/Icon";
import { CATEGORY_LABELS, TOOLS, type ToolCategory } from "./tools";

export interface NavItem {
  path: string;
  label: string;
  icon: IconName;
  /** Kurzer Zusatz klein hinter dem Namen, z. B. „pausiert“ bei einem Projekt. */
  detail?: string;
  /** Früherer Name: Nur die Schnellsuche kennt ihn, damit man die Seite weiter findet. */
  formerly?: string;
  /**
   * Weitere Seiten, die zu diesem Menüpunkt gehören, aber nicht im Menü stehen. Sie sind über
   * Schnellsuche, Anheften und Links erreichbar; der Menüpunkt bleibt auf ihnen hervorgehoben
   * und zählt ihre Aufgaben mit.
   */
  pages?: readonly NavItem[];
  /**
   * Gesetzt: Die Seite zeigt eine Reiterleiste über sich selbst (unter diesem Namen) und ihre
   * `pages` (siehe `components/PageTabs`).
   */
  tab?: string;
  /** Kürzerer Name am Reiter; Schnellsuche und Anheften nutzen `label`. */
  tabLabel?: string;
  /** Als Reiter nur zeigen, solange etwas offen ist (oder die Seite selbst offen ist). */
  whenOpen?: boolean;
}

/** Ein Projekt im Menü (aus der Projektliste vom Server, nur sichtbare Projekte). */
export interface NavProject {
  id: number;
  name: string;
  status: string;
}

export interface NavGroup {
  title: string | null;
  items: NavItem[];
  /** Gruppe ist anfangs eingeklappt (die Person kann sie aufklappen; der Browser merkt es sich). */
  collapsed?: boolean;
}

export const NEWS_PATH = "/neuigkeiten";

const ADMIN = "Werkbank.Admin";
const CONFIG_ROLES = ["Config.Reader", "Config.Reviewer"];
const TOOLS_USER = "Tools.User";
const MONITORING_READER = "Monitoring.Reader";
const MONITORING_REPORTS = "Monitoring.Berichte";
const MONITORING_ADMIN = "Monitoring.Admin";
const FORTIGATE_READER = "FortiGate.Reader";
const NETBIRD_READER = "NetBird.Reader";
const NETBIRD_ADMIN = "NetBird.Admin";
const PROJECT_ROLES = ["Projekte.Reader", "Projekte.Editor", "Projekte.Admin"];
export const INVENTORY_ROLES = ["Bestand.Reader", "Bestand.Editor"];
const SOFTWARE_ROLES = ["Software.Reader", "Software.Manager"];
export const NETZ_ROLES = ["Netz.Reader", "Netz.Editor", "Netz.Admin"];
export const RACK_ROLES = ["Racks.Reader", "Racks.Editor", "Racks.Admin"];
/** Eigenes Recht „Standorte“; lesen dürfen sie auch IT-Bestand und Racks & Kabel */
export const LOCATION_ROLES = ["Standorte.Reader", "Standorte.Admin"];
const TENANT_READER = "Tenant.Reader";
const LICENSE_MANAGER = "Lizenzen.Verwaltung";
const LICENSE_READER = "Lizenzen.Leser";
const LICENSE_ROLES = [LICENSE_READER, LICENSE_MANAGER];
const DEVICES_ROLE = "Geraete.Zuordnung";
const BUDGET_MANAGER = "Budget.Manager";
const BUDGET_ROLES = ["Budget.Reader", "Budget.Editor", BUDGET_MANAGER];
const DOKU_ADMIN = "Doku.Admin";
const DOKU_ROLES = ["Doku.Nutzer", DOKU_ADMIN];

export const TOOLS_PATH = "/it-tools";
export const TOOLS_HISTORY_PATH = "/it-tools/verlauf";
export const LICENSES_PATH = "/m365/lizenzen";
export const USERS_PATH = "/m365/benutzer";
export const CREDENTIALS_PATH = "/m365/zugangsdaten";
export const HEALTH_PATH = "/m365/dienststatus";
export const USAGE_PATH = "/m365/nutzung";
export const LICENSING_PATH = "/m365/lizenzverwaltung";
export const LICENSING_POSITIONS_PATH = "/m365/lizenzverwaltung/stellen";
export const LICENSING_PACKAGES_PATH = "/m365/lizenzverwaltung/pakete";
export const LICENSING_DEVIATIONS_PATH = "/m365/lizenzverwaltung/abgleich";
export const LICENSING_IMPORT_PATH = "/m365/lizenzverwaltung/import";
export const LICENSING_CASES_PATH = "/m365/lizenzverwaltung/vorgaenge";
export const LICENSING_MERGE_PATH = "/m365/lizenzverwaltung/zusammenfuehrung";
export const LICENSING_QUOTAS_PATH = "/m365/lizenzverwaltung/kontingente";
export const LICENSING_ACCOUNTS_PATH = "/m365/lizenzverwaltung/konten";
export const LICENSING_SETTINGS_PATH = "/m365/lizenzverwaltung/einstellungen";
export const DEVICE_ASSOCIATION_PATH = "/m365/geraete/zuordnung";
export const BUDGET_PATH = "/budget";
export const BUDGET_ACCOUNTS_PATH = "/budget/konten";
export const BUDGET_SETTINGS_PATH = "/budget/einstellungen";
export const BUDGET_IMPORT_PATH = "/budget/import";
export const BUDGET_CONTRACTS_PATH = "/budget/vertraege";
export const BUDGET_PARTNERS_PATH = "/budget/partner";
export const BUDGET_ITEMS_PATH = "/budget/posten";
export const BUDGET_INVOICES_PATH = "/budget/rechnungen";
/** Schnellerfassung: je Budgetposten eine Rechnung (Unterseite ohne eigenen Menüpunkt) */
export const BUDGET_INVOICES_QUICK_PATH = "/budget/rechnungen/erfassen";
export const BUDGET_PLANNING_PATH = "/budget/planung";
export const BUDGET_ANNUAL_PLAN_PATH = "/budget/jahresplanung";
export const BUDGET_STATISTICS_PATH = "/budget/statistik";
/** Früher IT-Monitoring › DNS-Abgleich, jetzt im IT-Bestand (Weiterleitung) */
export const MONITORING_DNS_PATH = "/monitoring/dns";
export const NETZ_DNS_PATH = "/bestand/netz/dns";
export const NETZ_CHECK_PATH = "/bestand/netz/abgleich";
export const NETZ_IPS_PATH = "/bestand/netz/ips";
export const NETZ_SUBNETS_PATH = "/bestand/netz/netze";
export const NETZ_VLANS_PATH = "/bestand/netz/vlans";
/** Teil der Seite „VLANs“, ohne eigenen Punkt im Menü */
export const NETZ_VLANS_CHECK_PATH = "/bestand/netz/vlans/abgleich";
/** Vorschau: Switches darauf umstellen, dass Gelesenes von selbst am Anschluss steht */
export const NETZ_VLANS_CONVERT_PATH = "/bestand/netz/vlans/umstellen";
export const convertPath = (device: number) => `${NETZ_VLANS_CONVERT_PATH}?geraet=${device}`;
export const NETZ_AREAS_PATH = "/bestand/netz/bereiche";
export const RACKS_PATH = "/bestand/racks";
export const RACK_TOPOLOGY_PATH = "/bestand/racks/topologie";
export const RACK_ROOMS_PATH = "/bestand/racks/raum";
export const RACK_DEVICES_PATH = "/bestand/racks/geraete";
/** Teil der Seite „Infrastruktur“, ohne eigenen Punkt im Menü */
export const RACK_FOUND_PATH = "/bestand/racks/geraete/gefunden";
export const RACK_CABLES_PATH = "/bestand/racks/kabel";
/** Reiter „Feste Leitungen“ der Seite „Kabel“ */
export const RACK_RUNS_PATH = `${RACK_CABLES_PATH}?reiter=fest`;
/** Bis 0.413 die Seite „Strecken“, jetzt der Reiter „Feste Leitungen“ (Weiterleitung) */
export const RACK_RUNS_OLD_PATH = "/bestand/racks/strecken";
export const RACK_ACCESS_POINTS_PATH = "/bestand/racks/access-points";
export const RACK_MODELS_PATH = "/bestand/racks/modelle";
export const EXCHANGE_PATH = "/bestand/import-export";
export const MONITORING_ZABBIX_PATH = "/monitoring/zabbix";
export const MONITORING_ZABBIX_HOSTS_PATH = "/monitoring/zabbix/hosts";
export const MONITORING_ZABBIX_MAINTENANCE_PATH = "/monitoring/zabbix/wartungen";
export const ADMIN_ZABBIX_PATH = "/verwaltung/zabbix";
export const MONITORING_ZABBIX_REPORTS_PATH = "/monitoring/zabbix/berichte";
export const MONITORING_ZABBIX_AREAS_PATH = "/monitoring/zabbix/bereiche";
export const MONITORING_ZABBIX_SCOPE_PATH = "/monitoring/zabbix/bereich-pflegen";
export const MONITORING_FORTIGATE_PATH = "/monitoring/fortigate";
export const MONITORING_FORTIGATE_POLICIES_PATH = "/monitoring/fortigate/policies";
export const MONITORING_FORTIGATE_OBJECTS_PATH = "/monitoring/fortigate/objekte";
export const MONITORING_FORTIGATE_UNUSED_PATH = "/monitoring/fortigate/unbenutzt";
export const MONITORING_FORTIGATE_FINDINGS_PATH = "/monitoring/fortigate/befunde";
export const MONITORING_FORTIGATE_RULES_PATH = "/monitoring/fortigate/regelwerk";
export const MONITORING_FORTIGATE_RULE_ENTRIES_PATH = "/monitoring/fortigate/regelwerk/punkte";
export const MONITORING_FORTIGATE_PATH_PATH = "/monitoring/fortigate/pfad";
export const MONITORING_FORTIGATE_INTERNET_PATH = "/monitoring/fortigate/internet";
export const MONITORING_FORTIGATE_CHANGES_PATH = "/monitoring/fortigate/aenderungen";
export const ADMIN_FORTIGATE_PATH = "/verwaltung/fortigate";
export const ADMIN_FORTIGATE_RULES_PATH = "/verwaltung/fortigate-regelwerk";
export const MONITORING_NETBIRD_PATH = "/monitoring/netbird";
export const MONITORING_NETBIRD_PEERS_PATH = "/monitoring/netbird/peers";
export const MONITORING_NETBIRD_NETWORKS_PATH = "/monitoring/netbird/netze";
export const MONITORING_NETBIRD_POLICIES_PATH = "/monitoring/netbird/richtlinien";
export const MONITORING_NETBIRD_CHANGES_PATH = "/monitoring/netbird/gruppen";
export const MONITORING_NETBIRD_AREAS_PATH = "/monitoring/netbird/bereiche";
export const MONITORING_NETBIRD_SCOPE_PATH = "/monitoring/netbird/bereich-pflegen";
export const ADMIN_NETBIRD_PATH = "/verwaltung/netbird";
export const PROJECTS_PATH = "/projekte";
export const INVENTORY_HARDWARE_PATH = "/bestand/hardware";
export const SOFTWARE_PATH = "/bestand/software";
export const RESPONSIBILITIES_PATH = "/bestand/zustaendigkeiten";
export const RESPONSIBILITY_ROLES_PATH = "/bestand/zustaendigkeiten/rollen";
export const INVENTORY_MASTER_PATH = "/bestand/stammdaten";
export const INVENTORY_LOCATIONS_PATH = "/bestand/standorte";
export const INVENTORY_POSITIONS_PATH = "/bestand/stellen";
export const INVENTORY_CASES_PATH = "/bestand/vorgaenge";
export const EXITS_PATH = "/bestand/austritte";
export const ENTRIES_PATH = "/bestand/eintritte";
export const ENTRY_TEMPLATES_PATH = "/bestand/eintrittsvorlagen";
export const ENTRY_MAILS_PATH = "/bestand/eintrittsmails";
export const INVENTORY_WORKPLACES_PATH = "/bestand/arbeitsplaetze";
export const INVENTORY_DEPARTMENTS_PATH = "/bestand/abteilungen";
export const INVENTORY_LOANS_PATH = "/bestand/verleih";
export const INVENTORY_ISSUES_PATH = "/bestand/ausgaben";
export const INVENTORY_RETURNS_PATH = "/bestand/rueckgaben";
export const INVENTORY_STATISTICS_PATH = "/bestand/statistik";
export const INVENTORY_STAFF_IMPORT_PATH = "/bestand/personalliste";
export const INVENTORY_MERGE_PATH = "/bestand/stellen/zusammenfuehrung";
export const ADMIN_PATH = "/verwaltung";
export const ADMIN_PERMISSIONS_PATH = "/verwaltung/berechtigungen";
export const ADMIN_MAIL_PATH = "/verwaltung/mail-teams";
export const ADMIN_CONNECTIONS_PATH = "/verwaltung/verbindungen";
export const ADMIN_BACKUP_PATH = "/verwaltung/datensicherung";
export const ADMIN_FEEDBACK_PATH = "/verwaltung/rueckmeldungen";
export const AUDIT_PATH = "/audit";

/** Seite einer Kategorie der IT-Tools. */
export function toolCategoryPath(category: string): string {
  return `${TOOLS_PATH}/kategorie/${category}`;
}
const EVERGREEN_ROLES = ["Evergreen.Reader", "Evergreen.Editor"];
/**
 * Tickets hängen nicht an App-Rollen, sondern an den Rollen je Bereich (Server, Graph). Die
 * Oberfläche fragt sie bei /api/tickets/me ab und gibt sie als diese zwei Kennzeichen weiter.
 */
export const TICKETS_MEMBER = "tickets:bereich";
export const TICKETS_SETTINGS = "tickets:einstellungen";
export const TICKETS_PATH = "/tickets";
export const TICKETS_NEW_PATH = "/tickets/neu";
export const TICKETS_SETTINGS_PATH = "/tickets/einstellungen";
export const TICKETS_OVERVIEW_PATH = "/tickets/uebersicht";
export const TICKETS_ACHIEVEMENTS_PATH = "/tickets/erfolge";
/** Neuerungen aus dem Nachrichtencenter (früher Evergreen › Microsoft 365). */
export const EVERGREEN_M365_PATH = "/m365/neuerungen";
export const DOKU_PATH = "/doku";
export const DOKU_ADMIN_PATH = "/doku/verwaltung";

function hasAny(roles: readonly string[], wanted: readonly string[]): boolean {
  return wanted.some((role) => roles.includes(role));
}

/** Abschnitte der Bereichsleiste, durch Linien getrennt; „unten“ steht am Fuß der Leiste. */
export type BarSection = "start" | "anwendungen" | "betrieb" | "planung" | "werkzeuge" | "unten";

/** Ein Bereich der Werkbank: allgemeine Seiten oder ein Tool mit seinen eigenen Seiten. */
export interface NavArea {
  id: string;
  /** Voller Name: Seitenmenü, Tooltip und Screenreader. */
  label: string;
  /** Kurzname unter dem Symbol in der Bereichsleiste. */
  short: string;
  icon: IconName;
  /** Abschnitt in der Bereichsleiste. */
  section: BarSection;
  /** Seite, die beim Wechsel in den Bereich geöffnet wird. */
  home: string;
  groups: NavGroup[];
}

/** Die persönlichen Gruppen (Angeheftet, Zuletzt besucht) stehen im Start-Bereich. */
export const START_AREA = "werkbank";

/** Menügruppen der IT-Projekte: Übersicht, „Laufend“ und „Abgeschlossen“ (eingeklappt). */
export function projectGroups(projects: readonly NavProject[]): NavGroup[] {
  const item = (project: NavProject): NavItem => ({
    path: `${PROJECTS_PATH}/${project.id}`,
    label: project.name,
    icon: "projekte",
    ...(project.status === "pausiert" || project.status === "geplant"
      ? { detail: project.status }
      : {}),
  });
  const running = projects.filter((project) => project.status !== "abgeschlossen");
  const closed = projects.filter((project) => project.status === "abgeschlossen");
  const groups: NavGroup[] = [
    { title: null, items: [{ path: PROJECTS_PATH, label: "Übersicht", icon: "uebersicht" }] },
  ];
  if (running.length > 0) {
    groups.push({ title: "Laufend", items: running.map(item) });
  }
  if (closed.length > 0) {
    groups.push({ title: "Abgeschlossen", items: closed.map(item), collapsed: true });
  }
  return groups;
}

/** Erste Seite des IT-Bestands: die Hardware, ohne dieses Recht der erste sichtbare Teil. */
function inventoryHome(roles: readonly string[]): string {
  if (hasAny(roles, INVENTORY_ROLES)) {
    return INVENTORY_HARDWARE_PATH;
  }
  if (hasAny(roles, SOFTWARE_ROLES)) {
    return SOFTWARE_PATH;
  }
  if (hasAny(roles, NETZ_ROLES)) {
    return NETZ_DNS_PATH;
  }
  return hasAny(roles, RACK_ROLES) ? RACKS_PATH : INVENTORY_LOCATIONS_PATH;
}

/**
 * „Verwaltung“ im IT-Bestand: was mehrere Themen betrifft (Pflegebereiche und Import gelten für
 * Netz und Racks) oder nur eingerichtet wird. Die Adressen stammen aus der früheren Aufteilung
 * und bleiben, damit Lesezeichen und Angeheftetes weiter gelten.
 */
function inventoryAdminItems(roles: readonly string[]): NavItem[] {
  const racks = hasAny(roles, RACK_ROLES);
  const items: NavItem[] = [];
  if (hasAny(roles, INVENTORY_ROLES)) {
    items.push({ path: INVENTORY_MASTER_PATH, label: "Stammdaten", icon: "einstellungen" });
  }
  if (racks) {
    items.push({ path: RACK_MODELS_PATH, label: "Rack-Modelle", icon: "ordner" });
  }
  if (roles.includes("Netz.Admin")) {
    items.push({ path: NETZ_AREAS_PATH, label: "Pflegebereiche", icon: "ordner" });
  }
  if (racks || hasAny(roles, NETZ_ROLES)) {
    items.push({ path: EXCHANGE_PATH, label: "Import und Export", icon: "konverter" });
  }
  if (roles.includes("Bestand.Editor")) {
    items.push(
      { path: ENTRY_TEMPLATES_PATH, label: "Vorlagen für Eintritte", icon: "aufgaben" },
      { path: ENTRY_MAILS_PATH, label: "Mails für Eintritte", icon: "brief" },
      { path: INVENTORY_STAFF_IMPORT_PATH, label: "Abgleich Personalliste", icon: "import" },
      { path: INVENTORY_MERGE_PATH, label: "Zusammenführung prüfen", icon: "stellen" },
    );
  }
  return items;
}

/** Gruppen im IT-Bestand für Geräte, Software, Stellen und Orte. */
function inventoryGroups(roles: readonly string[], personItems: NavItem[]): NavGroup[] {
  // Standorte brauchen Bestand und Racks, oder sie sind einzeln vergeben: ein eigener Punkt ganz oben, für alle an derselben Stelle
  const locationsItem: NavItem = {
    path: INVENTORY_LOCATIONS_PATH,
    label: "Standorte",
    icon: "standort",
  };
  // Software hat eigene Rechte: Wer nur sie hat, sieht im IT-Bestand nur die Software.
  const softwareItem: NavItem[] = hasAny(roles, SOFTWARE_ROLES)
    ? [{ path: SOFTWARE_PATH, label: "Software", icon: "software" }]
    : [];
  // Zuständigkeiten sehen alle mit IT-Bestand oder Software
  const responsibilityItem: NavItem = {
    path: RESPONSIBILITIES_PATH,
    label: "Zuständigkeiten",
    icon: "benutzer",
  };
  // Zeigt je Recht nur die eigenen Karten; „Standorte“ allein hat keine
  const statisticsItem: NavItem = {
    path: INVENTORY_STATISTICS_PATH,
    label: "Statistik",
    icon: "statistik",
  };
  if (!hasAny(roles, INVENTORY_ROLES)) {
    const groups: NavGroup[] = [];
    const top = [
      ...(hasAny(roles, [...SOFTWARE_ROLES, ...NETZ_ROLES, ...RACK_ROLES]) ? [statisticsItem] : []),
      ...(hasAny(roles, [...RACK_ROLES, ...LOCATION_ROLES]) ? [locationsItem] : []),
    ];
    if (top.length > 0) {
      groups.push({ title: null, items: top });
    }
    if (softwareItem.length > 0) {
      groups.push({
        title: "Geräte & Software",
        items: [...softwareItem, responsibilityItem, ...personItems],
      });
    }
    return groups;
  }
  return [
    {
      title: null,
      items: [
        { path: INVENTORY_CASES_PATH, label: "Vorgänge", icon: "vorgaenge" },
        ...personItems,
        statisticsItem,
        locationsItem,
      ],
    },
    {
      title: "Geräte & Software",
      items: [
        { path: INVENTORY_HARDWARE_PATH, label: "Hardware", icon: "geraet" },
        ...softwareItem,
        responsibilityItem,
      ],
    },
    {
      title: "Ausgabe & Verleih",
      items: [
        { path: INVENTORY_ISSUES_PATH, label: "Ausgabe", icon: "ausgabe" },
        { path: INVENTORY_RETURNS_PATH, label: "Rückgabe", icon: "rueckgabe" },
        { path: INVENTORY_LOANS_PATH, label: "Verleih", icon: "verleih" },
      ],
    },
    {
      title: "Stellen & Plätze",
      items: [
        { path: INVENTORY_POSITIONS_PATH, label: "Stellen", icon: "stellen" },
        { path: INVENTORY_WORKPLACES_PATH, label: "Arbeitsplätze", icon: "arbeitsplatz" },
        { path: INVENTORY_DEPARTMENTS_PATH, label: "Abteilungen", icon: "benutzer" },
      ],
    },
  ];
}

/**
 * Bereich „IT-Bestand“: oben die tägliche Arbeit nach Thema, unten „Verwaltung“. Netz sowie
 * Racks & Kabel haben eigene Rechte: Wer nur sie hat, sieht nur diese Gruppen.
 */
function inventoryArea(roles: readonly string[], personItems: NavItem[]): NavArea | undefined {
  const groups = inventoryGroups(roles, personItems);
  if (hasAny(roles, NETZ_ROLES)) {
    groups.push({
      title: "Netz",
      items: [
        {
          path: NETZ_DNS_PATH,
          label: "DNS-Zonen",
          icon: "netzwerk",
          tab: "Zonen",
          pages: [
            {
              path: NETZ_CHECK_PATH,
              label: "DNS-Abgleich",
              tabLabel: "Abgleich",
              icon: "aenderungen",
            },
          ],
        },
        { path: NETZ_SUBNETS_PATH, label: "IP-Adressen", icon: "netzwerk" },
        { path: NETZ_VLANS_PATH, label: "VLANs", icon: "netzwerk" },
        { path: NETZ_IPS_PATH, label: "Öffentliche IPs", icon: "netzwerk" },
      ],
    });
  }
  if (hasAny(roles, RACK_ROLES)) {
    groups.push({
      title: "Racks & Kabel",
      items: [
        { path: RACK_TOPOLOGY_PATH, label: "Topologie", icon: "netzwerk" },
        { path: RACKS_PATH, label: "Racks", icon: "rack" },
        {
          path: RACK_DEVICES_PATH,
          label: "Infrastruktur",
          icon: "geraet",
          formerly: "Rack-Geräte",
        },
        { path: RACK_CABLES_PATH, label: "Kabel", icon: "link" },
        { path: RACK_ACCESS_POINTS_PATH, label: "Access Points", icon: "wlan" },
      ],
    });
  }
  const adminItems = inventoryAdminItems(roles);
  if (adminItems.length > 0) {
    groups.push({
      title: "Verwaltung",
      // Ohne den Bestand ist das Menü kurz, dann bleibt die Gruppe offen
      collapsed: hasAny(roles, INVENTORY_ROLES),
      items: adminItems,
    });
  }
  if (groups.length === 0) {
    return undefined;
  }
  return {
    id: "bestand",
    label: "IT-Bestand",
    short: "Bestand",
    icon: "bestand",
    section: "betrieb",
    home: inventoryHome(roles),
    groups,
  };
}

/**
 * Bereiche nach Rollen (docs/spec.md, Kapitel 4 und 10), in der Reihenfolge der Bereichsleiste.
 * Ein neuer Bereich braucht nur einen Eintrag hier. Nur Komfort: Die Rechte prüft immer der
 * Server; die erlaubten Pfade stehen dort noch einmal (backend/werkbank/core/navigation.py).
 */
export function areasFor(
  roles: readonly string[],
  projects: readonly NavProject[] = [],
): NavArea[] {
  // Eintritte und Austritte: jeder Bereich mit einem Teil sieht sie, im Menü stehen sie nur einmal
  const personItems: NavItem[] = [
    { path: ENTRIES_PATH, label: "Eintritte", icon: "plus" },
    { path: EXITS_PATH, label: "Austritte", icon: "rueckgabe" },
  ];
  const areas: NavArea[] = [
    {
      id: START_AREA,
      label: "Start",
      short: "Start",
      icon: "start",
      section: "start",
      home: "/",
      // Zwischen den beiden Gruppen stehen im Menü „Angeheftet“ und „Zuletzt besucht“.
      groups: [
        { title: null, items: [{ path: "/", label: "Start", icon: "start" }] },
        { title: null, items: [{ path: "/suche", label: "Suche", icon: "suche" }] },
      ],
    },
  ];
  if (
    hasAny(roles, [
      ...CONFIG_ROLES,
      TENANT_READER,
      ...LICENSE_ROLES,
      ADMIN,
      DEVICES_ROLE,
      ...EVERGREEN_ROLES,
    ])
  ) {
    const groups: NavGroup[] = [];
    if (hasAny(roles, CONFIG_ROLES)) {
      groups.push({
        title: "Konfiguration",
        items: [
          { path: "/m365", label: "Übersicht", icon: "uebersicht" },
          { path: "/m365/aenderungen", label: "Änderungen", icon: "aenderungen" },
          { path: "/m365/einstellungen", label: "Einstellungen", icon: "einstellungen" },
          { path: "/m365/empfehlungen", label: "Empfehlungen", icon: "empfehlungen" },
          { path: "/m365/snapshots", label: "Snapshots", icon: "snapshots" },
        ],
      });
    }
    if (hasAny(roles, EVERGREEN_ROLES)) {
      groups.push({
        title: "Neuerungen",
        items: [{ path: EVERGREEN_M365_PATH, label: "Nachrichtencenter", icon: "evergreen" }],
      });
    }
    // Konten ohne Stelle: auch IT-Admins (ordnen mit ein), ohne den Rest der Lizenzverwaltung
    const manager = roles.includes(LICENSE_MANAGER);
    const kindsItem: NavItem = {
      path: LICENSING_SETTINGS_PATH,
      label: "Kontoarten",
      icon: "einstellungen",
    };
    if (hasAny(roles, LICENSE_ROLES)) {
      groups.push({
        title: "Lizenzverwaltung",
        items: [
          {
            path: LICENSING_PATH,
            label: "Übersicht",
            icon: "uebersicht",
            pages: [{ path: LICENSES_PATH, label: "Gekaufte Lizenzen", icon: "lizenzen" }],
          },
          {
            path: LICENSING_DEVIATIONS_PATH,
            label: "Zu klären",
            icon: "vorgaenge",
            tab: "Abgleich mit Entra",
            pages: [
              { path: LICENSING_ACCOUNTS_PATH, label: "Konten ohne Stelle", icon: "benutzer" },
              ...(manager
                ? [
                    {
                      path: LICENSING_CASES_PATH,
                      label: "Vorgänge",
                      icon: "vorgaenge" as const,
                      whenOpen: true,
                    },
                    {
                      path: LICENSING_MERGE_PATH,
                      label: "Zusammenführung prüfen",
                      icon: "stellen" as const,
                      whenOpen: true,
                    },
                  ]
                : []),
            ],
          },
          { path: LICENSING_POSITIONS_PATH, label: "Stellen", icon: "benutzer" },
          { path: LICENSING_QUOTAS_PATH, label: "Kontingente", icon: "statistik" },
          // Mit Rechten im IT-Bestand stehen Eintritte und Austritte dort
          ...(hasAny(roles, [...INVENTORY_ROLES, ...SOFTWARE_ROLES]) ? [] : personItems),
        ],
      });
      // Seltenes in eine eingeklappte Gruppe wie im IT-Bestand, damit das Menü kurz bleibt
      groups.push({
        title: "Lizenzen einrichten",
        collapsed: true,
        items: [
          { path: LICENSING_PACKAGES_PATH, label: "Pakete", icon: "lizenzen" },
          ...(manager
            ? [
                {
                  path: LICENSING_IMPORT_PATH,
                  label: "Abgleich Personalliste",
                  icon: "import" as const,
                },
              ]
            : []),
          ...(manager || roles.includes(ADMIN) ? [kindsItem] : []),
        ],
      });
    } else if (roles.includes(ADMIN)) {
      groups.push({
        title: "Lizenzverwaltung",
        items: [
          { path: LICENSING_ACCOUNTS_PATH, label: "Zu klären", icon: "vorgaenge" },
          kindsItem,
        ],
      });
    }
    // Der Lizenz-Verwalter sieht den Tenant ohne Zertifikate und Secrets.
    if (hasAny(roles, [TENANT_READER, LICENSE_MANAGER])) {
      groups.push({
        title: "Tenant",
        items: [
          { path: USERS_PATH, label: "Benutzer", icon: "benutzer" },
          ...(roles.includes(TENANT_READER)
            ? [
                {
                  path: CREDENTIALS_PATH,
                  label: "Zertifikate & Secrets",
                  icon: "schluessel" as const,
                },
              ]
            : []),
          { path: HEALTH_PATH, label: "Dienststatus", icon: "dienststatus" },
          { path: USAGE_PATH, label: "Nutzung", icon: "statistik" },
        ],
      });
    }
    if (roles.includes(DEVICES_ROLE)) {
      groups.push({
        title: "Geräte",
        items: [{ path: DEVICE_ASSOCIATION_PATH, label: "Gerätezuordnung", icon: "geraet" }],
      });
    }
    areas.push({
      id: "m365",
      label: "Microsoft 365",
      short: "M365",
      icon: "m365",
      section: "anwendungen",
      home: hasAny(roles, CONFIG_ROLES)
        ? "/m365"
        : hasAny(roles, EVERGREEN_ROLES)
          ? EVERGREEN_M365_PATH
          : hasAny(roles, LICENSE_ROLES)
            ? LICENSING_PATH
            : !roles.includes(TENANT_READER) && !roles.includes(DEVICES_ROLE)
              ? LICENSING_ACCOUNTS_PATH
              : roles.includes(TENANT_READER)
                ? USERS_PATH
                : DEVICE_ASSOCIATION_PATH,
      groups,
    });
  }
  // Evergreen (weitere Software) erscheint wieder, sobald es dort mehr als Microsoft 365 gibt;
  // die Neuerungen von Microsoft 365 stehen unter Microsoft 365 › Neuerungen.
  // Admins sehen das Monitoring nur mit Monitoring.Reader (entschieden). FortiGate hat eigene
  // Rechte, unabhängig davon (auch ohne Monitoring.Reader).
  const monitoringFull = roles.includes(MONITORING_READER);
  const reportsItem = {
    path: MONITORING_ZABBIX_REPORTS_PATH,
    label: "Berichte",
    icon: "statistik" as const,
  };
  const monitoringGroups: NavGroup[] = [];
  if (monitoringFull) {
    monitoringGroups.push({
      title: "Zabbix",
      items: [
        { path: MONITORING_ZABBIX_PATH, label: "Übersicht", icon: "uebersicht" },
        { path: MONITORING_ZABBIX_HOSTS_PATH, label: "Hosts", icon: "geraet" },
        { path: MONITORING_ZABBIX_MAINTENANCE_PATH, label: "Wartungen", icon: "kalender" },
        reportsItem,
        ...(roles.includes(MONITORING_ADMIN)
          ? [{ path: MONITORING_ZABBIX_AREAS_PATH, label: "Bereiche", icon: "ordner" as const }]
          : []),
      ],
    });
  } else if (roles.includes(MONITORING_REPORTS)) {
    // Nur die Berichte, ohne Hostdetails
    monitoringGroups.push({ title: "Zabbix", items: [reportsItem] });
  }
  if (roles.includes(FORTIGATE_READER)) {
    monitoringGroups.push({
      title: "FortiGate",
      items: [
        { path: MONITORING_FORTIGATE_PATH, label: "Übersicht", icon: "uebersicht" },
        { path: MONITORING_FORTIGATE_FINDINGS_PATH, label: "Befunde", icon: "warnung" },
        {
          path: MONITORING_FORTIGATE_RULES_PATH,
          label: "Regelwerk",
          icon: "haken",
          tab: "Übersicht",
          pages: [
            {
              path: MONITORING_FORTIGATE_RULE_ENTRIES_PATH,
              label: "Offene Punkte",
              icon: "aufgaben",
            },
          ],
        },
        { path: MONITORING_FORTIGATE_POLICIES_PATH, label: "Policies", icon: "schloss" },
        { path: MONITORING_FORTIGATE_OBJECTS_PATH, label: "Adressen & Dienste", icon: "netzwerk" },
        { path: MONITORING_FORTIGATE_UNUSED_PATH, label: "Unbenutzte Objekte", icon: "loeschen" },
        { path: MONITORING_FORTIGATE_PATH_PATH, label: "Pfad-Analyse", icon: "weiter" },
        {
          path: MONITORING_FORTIGATE_INTERNET_PATH,
          label: "Internet & Topologie",
          icon: "monitoring",
        },
        { path: MONITORING_FORTIGATE_CHANGES_PATH, label: "Änderungen", icon: "verlauf" },
      ],
    });
  }
  if (roles.includes(NETBIRD_READER)) {
    monitoringGroups.push({
      title: "NetBird",
      items: [
        { path: MONITORING_NETBIRD_PATH, label: "Übersicht", icon: "uebersicht" },
        { path: MONITORING_NETBIRD_PEERS_PATH, label: "Peers", icon: "geraet" },
        { path: MONITORING_NETBIRD_NETWORKS_PATH, label: "Netze & Dienste", icon: "netzwerk" },
        {
          path: MONITORING_NETBIRD_POLICIES_PATH,
          label: "Richtlinien & Ereignisse",
          icon: "schloss",
        },
        { path: MONITORING_NETBIRD_CHANGES_PATH, label: "Gruppen & Policies", icon: "aenderungen" },
        ...(roles.includes(NETBIRD_ADMIN)
          ? [{ path: MONITORING_NETBIRD_AREAS_PATH, label: "Bereiche", icon: "ordner" as const }]
          : []),
      ],
    });
  }
  if (monitoringGroups.length > 0) {
    areas.push({
      id: "monitoring",
      label: "IT-Monitoring",
      short: "Monitoring",
      icon: "monitoring",
      section: "betrieb",
      home: monitoringFull
        ? MONITORING_ZABBIX_PATH
        : roles.includes(MONITORING_REPORTS)
          ? MONITORING_ZABBIX_REPORTS_PATH
          : roles.includes(FORTIGATE_READER)
            ? MONITORING_FORTIGATE_PATH
            : MONITORING_NETBIRD_PATH,
      groups: monitoringGroups,
    });
  }
  if (hasAny(roles, [TICKETS_MEMBER, TICKETS_SETTINGS])) {
    const groups: NavGroup[] = [];
    if (roles.includes(TICKETS_MEMBER)) {
      groups.push({
        title: null,
        items: [
          { path: TICKETS_OVERVIEW_PATH, label: "Übersicht", icon: "uebersicht" },
          { path: TICKETS_PATH, label: "Alle Tickets", icon: "tickets" },
          { path: TICKETS_NEW_PATH, label: "Neues Ticket", icon: "plus" },
          { path: TICKETS_ACHIEVEMENTS_PATH, label: "Meine Erfolge", icon: "stern" },
        ],
      });
    }
    if (roles.includes(TICKETS_SETTINGS)) {
      groups.push({
        title: "Verwaltung",
        collapsed: roles.includes(TICKETS_MEMBER),
        items: [{ path: TICKETS_SETTINGS_PATH, label: "Einstellungen", icon: "einstellungen" }],
      });
    }
    areas.push({
      id: "tickets",
      label: "Tickets",
      short: "Tickets",
      icon: "tickets",
      section: "betrieb",
      home: roles.includes(TICKETS_MEMBER) ? TICKETS_OVERVIEW_PATH : TICKETS_SETTINGS_PATH,
      groups,
    });
  }
  const bestand = inventoryArea(roles, personItems);
  if (bestand) {
    areas.push(bestand);
  }
  if (hasAny(roles, DOKU_ROLES)) {
    // Im Bereich steht statt dieser Liste der Seitenbaum (modules/doku/DokuMenu.tsx)
    const groups: NavGroup[] = [
      { title: null, items: [{ path: DOKU_PATH, label: "Übersicht", icon: "doku" }] },
    ];
    if (roles.includes(DOKU_ADMIN)) {
      groups.push({
        title: "Verwaltung",
        items: [{ path: DOKU_ADMIN_PATH, label: "Arbeitsbereiche", icon: "einstellungen" }],
      });
    }
    areas.push({
      id: "doku",
      label: "Dokumentation",
      short: "Doku",
      icon: "doku",
      section: "betrieb",
      home: DOKU_PATH,
      groups,
    });
  }
  if (hasAny(roles, BUDGET_ROLES)) {
    const groups: NavGroup[] = [
      {
        title: "Überblick",
        items: [
          { path: BUDGET_PATH, label: "Übersicht", icon: "uebersicht" },
          { path: BUDGET_ANNUAL_PLAN_PATH, label: "Jahresplanung", icon: "planung" },
          { path: BUDGET_PLANNING_PATH, label: "Mehrjahresübersicht", icon: "kalender" },
          { path: BUDGET_STATISTICS_PATH, label: "Statistik", icon: "statistik" },
        ],
      },
      {
        title: "Ausgaben",
        items: [
          { path: BUDGET_ITEMS_PATH, label: "Budgetposten", icon: "posten" },
          { path: BUDGET_INVOICES_PATH, label: "Rechnungen", icon: "rechnungen" },
          { path: BUDGET_CONTRACTS_PATH, label: "Verträge", icon: "vertraege" },
        ],
      },
      {
        title: "Stammdaten",
        items: [
          { path: BUDGET_PARTNERS_PATH, label: "Partner", icon: "partner" },
          { path: BUDGET_ACCOUNTS_PATH, label: "Konten", icon: "konten" },
        ],
      },
    ];
    if (roles.includes(BUDGET_MANAGER)) {
      groups.push({
        title: "Verwaltung",
        collapsed: true,
        items: [
          { path: BUDGET_IMPORT_PATH, label: "Import", icon: "import" },
          { path: BUDGET_SETTINGS_PATH, label: "Einstellungen", icon: "einstellungen" },
        ],
      });
    }
    areas.push({
      id: "budget",
      label: "IT-Budget",
      short: "Budget",
      icon: "budget",
      section: "planung",
      home: BUDGET_PATH,
      groups,
    });
  }
  if (hasAny(roles, PROJECT_ROLES)) {
    areas.push({
      id: "projekte",
      label: "IT-Projekte",
      short: "Projekte",
      icon: "projekte",
      section: "planung",
      home: PROJECTS_PATH,
      // Übersicht ohne Überschrift, darunter die Projekte: laufende offen, abgeschlossene zu.
      groups: projectGroups(projects),
    });
  }
  if (roles.includes(TOOLS_USER)) {
    const categories = (Object.keys(CATEGORY_LABELS) as ToolCategory[]).filter((category) =>
      TOOLS.some((tool) => tool.category === category),
    );
    areas.push({
      id: "it-tools",
      label: "IT-Tools",
      short: "Tools",
      icon: "werkzeuge",
      section: "werkzeuge",
      home: TOOLS_PATH,
      groups: [
        // Ohne Überschrift: Der Bereich heißt schon so.
        {
          title: null,
          items: [
            { path: TOOLS_PATH, label: "Alle Tools", icon: "uebersicht" },
            { path: TOOLS_HISTORY_PATH, label: "Verlauf", icon: "verlauf" },
          ],
        },
        {
          title: "Kategorien",
          items: categories.map((category) => ({
            path: toolCategoryPath(category),
            label: CATEGORY_LABELS[category],
            icon: category,
          })),
        },
      ],
    });
  }
  if (roles.includes(ADMIN)) {
    areas.push({
      id: "verwaltung",
      label: "Verwaltung",
      short: "Verwaltung",
      icon: "verwaltung",
      section: "unten",
      home: ADMIN_PATH,
      // Ohne Überschrift: Der Bereich heißt schon so.
      groups: [
        {
          title: null,
          items: [
            { path: ADMIN_PATH, label: "Allgemein", icon: "einstellungen" },
            { path: ADMIN_PERMISSIONS_PATH, label: "Berechtigungen", icon: "benutzer" },
            { path: ADMIN_MAIL_PATH, label: "Mail & Teams", icon: "eingang" },
            { path: ADMIN_CONNECTIONS_PATH, label: "Verbindungen", icon: "netzwerk" },
            { path: ADMIN_ZABBIX_PATH, label: "Zabbix", icon: "monitoring" },
            { path: ADMIN_FORTIGATE_PATH, label: "FortiGate", icon: "schloss" },
            { path: ADMIN_FORTIGATE_RULES_PATH, label: "FortiGate-Regelwerk", icon: "haken" },
            { path: ADMIN_NETBIRD_PATH, label: "NetBird", icon: "netzwerk" },
            { path: ADMIN_BACKUP_PATH, label: "Datensicherung", icon: "snapshots" },
            { path: ADMIN_FEEDBACK_PATH, label: "Rückmeldungen", icon: "rueckmeldung" },
            { path: AUDIT_PATH, label: "Audit-Log", icon: "audit" },
          ],
        },
      ],
    });
  }
  return areas;
}

/** Alle Gruppen aller Bereiche, z. B. um zu prüfen, ob eine Seite erreichbar ist. */
export function navigationFor(roles: readonly string[]): NavGroup[] {
  return areasFor(roles).flatMap((area) => area.groups);
}

/** Alle Seiten einer Navigation: die Menüpunkte und ihre weiteren Seiten. */
export function allNavItems(groups: readonly NavGroup[]): NavItem[] {
  return groups.flatMap((group) => group.items.flatMap((item) => [item, ...(item.pages ?? [])]));
}

/**
 * Menüpunkt, zu dem ein Pfad gehört: derselbe Pfad oder der längste, unter dem er liegt
 * (z. B. `/bestand/hardware/7` → Hardware). Start („/“) zählt nur genau.
 */
export function activeNavPath(items: readonly NavItem[], path: string): string | undefined {
  let best: string | undefined;
  for (const item of items) {
    const owns = item.path === path || (item.path !== "/" && path.startsWith(`${item.path}/`));
    if (owns && (best === undefined || item.path.length > best.length)) {
      best = item.path;
    }
  }
  // Seiten ohne eigenen Menüpunkt gehören zu dem, unter dem sie hängen
  return items.find((item) => item.pages?.some((page) => page.path === best))?.path ?? best;
}

/** Bereich, zu dem ein Pfad gehört. Unbekannte Pfade (Konto, Neuigkeiten) zählen zum ersten. */
export function areaForPath(areas: readonly NavArea[], path: string): NavArea | undefined {
  return (
    areas.find((area) => activeNavPath(allNavItems(area.groups), path) !== undefined) ?? areas[0]
  );
}

/** Ein Menüpunkt mit seinem Bereich und seiner Gruppe (für Suche, Anheften, Zuletzt besucht). */
export interface NavEntry {
  item: NavItem;
  area: NavArea;
  group: string | null;
}

export function navEntries(areas: readonly NavArea[]): NavEntry[] {
  return areas.flatMap((area) =>
    area.groups.flatMap((group) =>
      allNavItems([group]).map((item) => ({ item, area, group: group.title })),
    ),
  );
}

/** Menüpunkt zu genau diesem Pfad; ohne Recht oder bei unbekanntem Pfad `undefined`. */
export function findNavEntry(areas: readonly NavArea[], path: string): NavEntry | undefined {
  return navEntries(areas).find((entry) => entry.item.path === path);
}

/** Text vereinfachen, damit „ae“ auch „ä“ findet und Groß-/Kleinschreibung nicht zählt. */
function fold(text: string): string {
  return text
    .toLocaleLowerCase("de-DE")
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss");
}

/**
 * Schnellsuche über die Seiten, die die Person sehen darf: nach Name (auch dem früheren), Gruppe
 * und Bereich.
 * Jedes Wort muss irgendwo vorkommen; Treffer im Namen stehen vorn.
 */
export function searchPages(areas: readonly NavArea[], query: string, limit = 12): NavEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return [];
  }
  const scored: { entry: NavEntry; score: number; index: number }[] = [];
  navEntries(areas).forEach((entry, index) => {
    const label = fold(entry.item.label);
    const context = fold(
      `${entry.item.tab ?? ""} ${entry.item.formerly ?? ""} ${entry.group ?? ""} ${entry.area.label} ${entry.area.short}`,
    );
    let score = 0;
    for (const word of words) {
      if (label.startsWith(word) || label.includes(` ${word}`)) {
        score += 3;
      } else if (label.includes(word)) {
        score += 2;
      } else if (context.includes(word)) {
        score += 1;
      } else {
        return;
      }
    }
    scored.push({ entry, score, index });
  });
  return scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map(({ entry }) => entry);
}
