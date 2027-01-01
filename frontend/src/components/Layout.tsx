import { ZabbixScopePage } from "../modules/monitoring/zabbix/ZabbixScopePage";
import { MonitoringAreasPage } from "../modules/monitoring/zabbix/MonitoringAreasPage";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
  type CSSProperties,
} from "react";
import { fetchTasks, TASKS_CHANGED, type Me, type Task } from "../api";
import { useNavProjects } from "../navProjects";
import {
  activeNavPath,
  allNavItems,
  areaForPath,
  type NavArea,
  ADMIN_BACKUP_PATH,
  ADMIN_CONNECTIONS_PATH,
  ADMIN_ZABBIX_PATH,
  ADMIN_FORTIGATE_PATH,
  ADMIN_FORTIGATE_RULES_PATH,
  ADMIN_NETBIRD_PATH,
  MONITORING_NETBIRD_PATH,
  MONITORING_NETBIRD_PEERS_PATH,
  MONITORING_NETBIRD_NETWORKS_PATH,
  MONITORING_NETBIRD_POLICIES_PATH,
  MONITORING_NETBIRD_CHANGES_PATH,
  MONITORING_FORTIGATE_OBJECTS_PATH,
  MONITORING_FORTIGATE_PATH,
  MONITORING_FORTIGATE_POLICIES_PATH,
  MONITORING_FORTIGATE_UNUSED_PATH,
  MONITORING_FORTIGATE_FINDINGS_PATH,
  MONITORING_FORTIGATE_RULES_PATH,
  MONITORING_FORTIGATE_RULE_ENTRIES_PATH,
  MONITORING_FORTIGATE_PATH_PATH,
  MONITORING_FORTIGATE_INTERNET_PATH,
  MONITORING_FORTIGATE_CHANGES_PATH,
  ADMIN_MAIL_PATH,
  ADMIN_PATH,
  ADMIN_PERMISSIONS_PATH,
  areasFor,
  AUDIT_PATH,
  TICKETS_NEW_PATH,
  TICKETS_PATH,
  DOKU_ADMIN_PATH,
  DOKU_PATH,
  TICKETS_SETTINGS_PATH,
  TICKETS_OVERVIEW_PATH,
  TICKETS_ACHIEVEMENTS_PATH,
  BUDGET_ACCOUNTS_PATH,
  BUDGET_IMPORT_PATH,
  BUDGET_CONTRACTS_PATH,
  BUDGET_INVOICES_PATH,
  BUDGET_INVOICES_QUICK_PATH,
  BUDGET_ANNUAL_PLAN_PATH,
  BUDGET_PLANNING_PATH,
  BUDGET_STATISTICS_PATH,
  BUDGET_ITEMS_PATH,
  BUDGET_PARTNERS_PATH,
  BUDGET_PATH,
  BUDGET_SETTINGS_PATH,
  CREDENTIALS_PATH,
  HEALTH_PATH,
  MONITORING_DNS_PATH,
  NETZ_CHECK_PATH,
  NETZ_AREAS_PATH,
  NETZ_IPS_PATH,
  NETZ_SUBNETS_PATH,
  NETZ_VLANS_CHECK_PATH,
  NETZ_VLANS_CONVERT_PATH,
  NETZ_VLANS_PATH,
  RACK_DEVICES_PATH,
  RACK_FOUND_PATH,
  RACK_MODELS_PATH,
  EXCHANGE_PATH,
  RACK_ACCESS_POINTS_PATH,
  RACK_CABLES_PATH,
  RACK_TOPOLOGY_PATH,
  RACKS_PATH,
  NETZ_DNS_PATH,
  MONITORING_ZABBIX_HOSTS_PATH,
  MONITORING_ZABBIX_MAINTENANCE_PATH,
  MONITORING_ZABBIX_PATH,
  MONITORING_ZABBIX_REPORTS_PATH,
  MONITORING_ZABBIX_AREAS_PATH,
  MONITORING_ZABBIX_SCOPE_PATH,
  MONITORING_NETBIRD_AREAS_PATH,
  MONITORING_NETBIRD_SCOPE_PATH,
  PROJECTS_PATH,
  INVENTORY_CASES_PATH,
  INVENTORY_ISSUES_PATH,
  INVENTORY_DEPARTMENTS_PATH,
  INVENTORY_LOANS_PATH,
  ENTRIES_PATH,
  ENTRY_MAILS_PATH,
  ENTRY_TEMPLATES_PATH,
  EXITS_PATH,
  INVENTORY_RETURNS_PATH,
  INVENTORY_STATISTICS_PATH,
  INVENTORY_MERGE_PATH,
  INVENTORY_STAFF_IMPORT_PATH,
  INVENTORY_HARDWARE_PATH,
  INVENTORY_LOCATIONS_PATH,
  INVENTORY_MASTER_PATH,
  INVENTORY_POSITIONS_PATH,
  INVENTORY_WORKPLACES_PATH,
  SOFTWARE_PATH,
  RESPONSIBILITIES_PATH,
  RESPONSIBILITY_ROLES_PATH,
  LICENSES_PATH,
  LICENSING_DEVIATIONS_PATH,
  LICENSING_CASES_PATH,
  LICENSING_IMPORT_PATH,
  LICENSING_MERGE_PATH,
  LICENSING_ACCOUNTS_PATH,
  LICENSING_SETTINGS_PATH,
  LICENSING_QUOTAS_PATH,
  LICENSING_PACKAGES_PATH,
  LICENSING_PATH,
  LICENSING_POSITIONS_PATH,
  NEWS_PATH,
  toolCategoryPath,
  TOOLS_HISTORY_PATH,
  USERS_PATH,
  USAGE_PATH,
  DEVICE_ASSOCIATION_PATH,
  EVERGREEN_M365_PATH,
  TICKETS_MEMBER,
} from "../navigation";
import { AccountPage } from "../pages/AccountPage";
import { PersonPage } from "../pages/PersonPage";
import { Loading } from "./Loading";
import { PERSON_PATH } from "./PersonName";
import { AdminPage } from "../pages/AdminPage";
import { AuditPage } from "../pages/AuditPage";
import { NewsPage } from "../pages/NewsPage";
import { NotificationsPage } from "../pages/NotificationsPage";
import { FeedbackAdminPage } from "../pages/FeedbackAdminPage";
import { MyFeedbackPage } from "../pages/MyFeedbackPage";
import { FeedbackDialog } from "./FeedbackDialog";
import { FEEDBACK_ADMIN_PATH, FEEDBACK_PATH, parseFeedbackAdminPath } from "../feedback";
import { NotificationSettingsPage } from "../pages/NotificationSettingsPage";
import { HandbookPage } from "../pages/HandbookPage";
import { DeviceAssociationPage } from "../modules/devices/DeviceAssociationPage";
import { FortigateAdminPage } from "../modules/monitoring/fortigate/FortigateAdminPage";
import { NetbirdAdminPage } from "../modules/monitoring/netbird/NetbirdAdminPage";
import { NetbirdNetworksPage } from "../modules/monitoring/netbird/NetbirdNetworksPage";
import { NetbirdPoliciesPage } from "../modules/monitoring/netbird/NetbirdPoliciesPage";
import { NetbirdChangesPage } from "../modules/monitoring/netbird/NetbirdChangesPage";
import { NetbirdAreasPage } from "../modules/monitoring/netbird/NetbirdAreasPage";
import { NetbirdScopePage } from "../modules/monitoring/netbird/NetbirdScopePage";
import { NetbirdOverviewPage, NetbirdPeersPage } from "../modules/monitoring/netbird/NetbirdPages";
import { FortigateUnusedPage } from "../modules/monitoring/fortigate/FortigateUnusedPage";
import { FortigateFindingsPage } from "../modules/monitoring/fortigate/FortigateFindingsPage";
import { FortigateRulebookPage } from "../modules/monitoring/fortigate/FortigateRulebookPage";
import { FortigateRuleEntriesPage } from "../modules/monitoring/fortigate/FortigateRuleEntriesPage";
import { FortigateRulesPage } from "../modules/monitoring/fortigate/FortigateRulesPage";
import { FortigatePathPage } from "../modules/monitoring/fortigate/FortigatePathPage";
import { FortigateInternetPage } from "../modules/monitoring/fortigate/FortigateInternetPage";
import { FortigateChangesPage } from "../modules/monitoring/fortigate/FortigateChangesPage";
import {
  FortigateObjectsPage,
  FortigateOverviewPage,
} from "../modules/monitoring/fortigate/FortigatePages";
import { FortigatePoliciesPage } from "../modules/monitoring/fortigate/FortigatePoliciesPage";
import { parseZonePath } from "../modules/network/api";
import { NetAreasPage } from "../modules/network/NetAreasPage";
import { SubnetPage } from "../modules/network/SubnetPage";
import { SubnetsPage } from "../modules/network/SubnetsPage";
import { ParentPage } from "../modules/network/ParentPage";
import { parseParentPath } from "../modules/network/parentsApi";
import { parseSubnetPath } from "../modules/network/subnetsApi";
import { VlanPage } from "../modules/network/VlanPage";
import { VlansPage } from "../modules/network/VlansPage";
import { VlanCheckPage } from "../modules/racks/VlanCheckPage";
import { VlanConvertPage } from "../modules/racks/VlanConvertPage";
import { parseVlanPath } from "../modules/network/vlansApi";
import { movedRunPath, parseDevicePath, parseRoomPath, parseRunPath } from "../modules/racks/api";
import { DevicePage } from "../modules/racks/DevicePage";
import { DevicesPage } from "../modules/racks/DevicesPage";
import { FoundDevicesPage } from "../modules/racks/FoundDevicesPage";
import { ExchangePage } from "../modules/exchange/ExchangePage";
import { ModelsPage } from "../modules/racks/ModelsPage";
import { RacksPage } from "../modules/racks/RacksPage";
import { RunPage } from "../modules/racks/RunPage";
import { AccessPointsPage } from "../modules/racks/AccessPointsPage";
import { CablesPage } from "../modules/racks/CablesPage";
import { TopologyPage } from "../modules/racks/TopologyPage";
import { RoomPage } from "../modules/racks/RoomPage";
import { CheckPage as NetzCheckPage } from "../modules/network/CheckPage";
import { ZonePage } from "../modules/network/ZonePage";
import { ZonesPage } from "../modules/network/ZonesPage";
import { IpsPage } from "../modules/network/IpsPage";
import {
  ZabbixConnectionPage,
  ZabbixHostsPage,
  ZabbixMaintenancesPage,
  ZabbixOverviewPage,
} from "../modules/monitoring/zabbix/ZabbixPages";
import { ZabbixReportsPage } from "../modules/monitoring/zabbix/ZabbixReports";
import {
  parseCasePath,
  parseLoanPath,
  parseHardwarePath,
  parseLocationPath,
  parsePositionPath,
  parseWorkplacePath,
} from "../modules/inventory/api";
import { HardwareDetailPage } from "../modules/inventory/HardwareDetailPage";
import { HardwarePage } from "../modules/inventory/HardwarePage";
import { CasesPage } from "../modules/inventory/CasesPage";
import { parseTicketPath } from "../modules/tickets/api";
import { NewTicketPage } from "../modules/tickets/NewTicketPage";
import { TicketBar } from "../modules/tickets/TicketBar";
import { TicketPage } from "../modules/tickets/TicketPage";
import { parseSettingsPath, TicketSettingsPage } from "../modules/tickets/TicketSettingsPage";
import { TicketsPage } from "../modules/tickets/TicketsPage";
import { AchievementsPage } from "../modules/tickets/achievements/AchievementsPage";
import { TicketsOverviewPage } from "../modules/tickets/TicketsOverviewPage";
import { ticketNavRoles, useTicketAccess } from "../modules/tickets/useTicketAccess";
import { LoansPage } from "../modules/inventory/LoansPage";
import { IssuesPage } from "../modules/inventory/IssuesPage";
import { StaffEntriesPage } from "../modules/inventory/EntriesPage";
import { EntryMailsPage } from "../modules/inventory/EntryMailsPage";
import { EntryTemplatesPage } from "../modules/inventory/EntryTemplatesPage";
import { ExitsPage } from "../modules/inventory/ExitsPage";
import { ReturnsPage } from "../modules/inventory/ReturnsPage";
import { parseIssuePath, parseReturnPath } from "../modules/inventory/issuesApi";
import { InventoryStatisticsPage } from "../modules/inventory/StatisticsPage";
import { MergeReviewPage } from "../modules/inventory/MergeReviewPage";
import { StaffImportPage } from "../modules/inventory/StaffImportPage";
import { LocationsPage } from "../modules/inventory/LocationsPage";
import { DepartmentDetailPage } from "../modules/inventory/DepartmentDetailPage";
import { parseDepartmentPath } from "../modules/inventory/departmentsApi";
import { DepartmentsPage } from "../modules/inventory/DepartmentsPage";
import { PositionDetailPage } from "../modules/inventory/PositionDetailPage";
import { PositionsPage } from "../modules/inventory/PositionsPage";
import { parseSoftwarePath } from "../modules/software/api";
import { SoftwareDetailPage } from "../modules/software/SoftwareDetailPage";
import { SoftwarePage } from "../modules/software/SoftwarePage";
import { ResponsibilitiesPage } from "../modules/responsibilities/ResponsibilitiesPage";
import { RolesPage as ResponsibilityRolesPage } from "../modules/responsibilities/RolesPage";
import { WorkplaceDetailPage } from "../modules/inventory/WorkplaceDetailPage";
import { WorkplacesPage } from "../modules/inventory/WorkplacesPage";
import { MasterDataPage } from "../modules/inventory/MasterDataPage";
import { parseProjectPath } from "../modules/projects/api";
import { ProjectPage } from "../modules/projects/ProjectPage";
import { ProjectsPage } from "../modules/projects/ProjectsPage";
import { areasFor as areasForHandbook, findTopic, parseHandbookPath } from "../handbook";
import { HandbookMenu } from "./nav/HandbookMenu";
import { DokuAdminPage } from "../modules/doku/DokuAdminPage";
import { DokuMenu } from "../modules/doku/DokuMenu";
import { SideResizer, useSideWidth } from "./SideResizer";
import {
  parseAdminPath as parseDokuAdminPath,
  parsePagePath as parseDokuPagePath,
} from "../modules/doku/api";
import { NOTIFICATION_SETTINGS_PATH, NOTIFICATIONS_PATH } from "../notifications";
import { CATCHUP_PATH } from "../catchup";
import { CatchupPage } from "../pages/CatchupPage";
import { useMediaQuery } from "./FilterBar";
import { HelpProvider, topicLink } from "../help/HelpContext";
import { pageTopics } from "../help/terms";
import { NotificationBell } from "./NotificationBell";
import { TasksButton, TasksSheet } from "./TasksPanel";
import { NotFoundPage } from "../pages/NotFoundPage";
import { SEARCH_PATH, SearchPage } from "../pages/SearchPage";
import { PlaceholderPage } from "../pages/PlaceholderPage";
import { StartPage } from "../pages/StartPage";
import { parseEvergreenPath } from "../modules/evergreen/api";
import { EntriesPage } from "../modules/evergreen/EntriesPage";
import { ChangesPage } from "../modules/m365/ChangesPage";
import { OverviewPage } from "../modules/m365/OverviewPage";
import { RecommendationsPage } from "../modules/m365/RecommendationsPage";
import { SettingsPage } from "../modules/m365/SettingsPage";
import { SnapshotsPage } from "../modules/m365/SnapshotsPage";
import { ADMIN_ROLE } from "../user";
import { hasUnseenRelease } from "../releaseInfo";
import { AccountsPage } from "../modules/budget/AccountsPage";
import { BudgetOverviewPage } from "../modules/budget/BudgetOverviewPage";
import { BudgetSettingsPage } from "../modules/budget/BudgetSettingsPage";
import { ImportDetailPage } from "../modules/budget/ImportDetailPage";
import { ImportsPage } from "../modules/budget/ImportsPage";
import { ContractsPage } from "../modules/budget/ContractsPage";
import { InvoicesPage } from "../modules/budget/InvoicesPage";
import { QuickInvoicesPage } from "../modules/budget/QuickInvoicesPage";
import { ItemsPage as BudgetItemsPage } from "../modules/budget/ItemsPage";
import { PartnerDetailPage } from "../modules/budget/PartnerDetailPage";
import { PlanningPage } from "../modules/budget/PlanningPage";
import { AnnualPlanPage } from "../modules/budget/AnnualPlanPage";
import { StatisticsPage } from "../modules/budget/StatisticsPage";
import { PartnersPage } from "../modules/budget/PartnersPage";
import { CredentialsPage } from "../modules/tenant/CredentialsPage";
import { HealthPage } from "../modules/tenant/HealthPage";
import { LicensesPage } from "../modules/tenant/LicensesPage";
import { UsagePage } from "../modules/tenant/UsagePage";
import { UsersPage } from "../modules/tenant/UsersPage";
import { DeviationsPage as LicenseDeviationsPage } from "../modules/licensing/DeviationsPage";
import { CasesPage as LicenseCasesPage } from "../modules/licensing/CasesPage";
import { LicensingOverviewPage } from "../modules/licensing/LicensingOverviewPage";
import { LicensingEditContext } from "../modules/licensing/shared";
import { QuotasPage as LicenseQuotasPage } from "../modules/licensing/QuotasPage";
import { AccountsPage as LicenseAccountsPage } from "../modules/licensing/AccountsPage";
import { LicensingSettingsPage } from "../modules/licensing/SettingsPage";
import { PackagesPage as LicensePackagesPage } from "../modules/licensing/PackagesPage";
import { PositionsPage as LicensePositionsPage } from "../modules/licensing/PositionsPage";
import { CATEGORY_LABELS, findTool, type ToolCategory } from "../tools";
import { ToolPage, TOOLS_PATH, ToolsOverviewPage } from "../tools/ToolsPage";
import { ToolsHistoryPage } from "../tools/ToolsHistoryPage";
import { navigate, usePath } from "../router";
import { usePagePosition } from "./usePagePosition";
import { headerLogo, useBranding } from "../branding";
import { BrandMark } from "./Brand";
import { Icon } from "./Icon";
import { ScrollTop } from "./ScrollTop";
import { loadNavPrefs, recordVisit } from "../navPrefs";
import { AccountMenu, ACCOUNT_PATH } from "./nav/AccountMenu";
import { AreaBar } from "./nav/AreaBar";
import { PageTabsContext, pageTabs } from "./PageTabs";
import { MobileNav } from "./nav/MobileNav";
import { QuickSearch } from "./nav/QuickSearch";
import { SideMenu } from "./nav/SideMenu";
import { TitlePin } from "./nav/TitlePin";
import { useStickyPanes } from "./stickyPanes";
import { WhatsNewAfterLogin } from "./WhatsNew";
import { LoadErrorBoundary } from "./LoadErrorBoundary";

const SETTINGS_PATH = "/m365/einstellungen";
const RECOMMENDATIONS_PATH = "/m365/empfehlungen";
/** Seitenmenü eingeklappt oder offen (in diesem Browser gemerkt). */
const NAV_KEY = "werkbank-navigation";

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(NAV_KEY) === "eingeklappt";
  } catch {
    return false;
  }
}

function saveCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(NAV_KEY, collapsed ? "eingeklappt" : "offen");
  } catch {
    // Speicher gesperrt: Die Wahl gilt dann nur bis zum Neuladen.
  }
}

/** Auf dem Mac ⌘K, sonst Strg+K. */
function shortcutLabel(): string {
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Strg K";
}

interface LayoutProps {
  me: Me;
}

/** Breite, in der Seiten mit Liste und Ansicht das Seitenmenü einklappen (design.md). */
const LIST_VIEW_QUERY = "(min-width: 761px) and (max-width: 1199px)";

/** Seite mit dem Muster „Liste und Ansicht“: Kennung der Seite (ohne gewählten Eintrag). */
// Editor der Dokumentation (Tiptap) nur laden, wenn eine Doku-Seite offen ist
const DokuPageView = lazy(() =>
  import("../modules/doku/DokuPage").then((module) => ({ default: module.DokuPageView })),
);
const DokuStartPage = lazy(() =>
  import("../modules/doku/DokuOverviewPage").then((module) => ({
    default: module.DokuStartPage,
  })),
);

export function listViewPage(path: string): string | null {
  if (parseLoanPath(path)) {
    return INVENTORY_LOANS_PATH;
  }
  if (parseFeedbackAdminPath(path)) {
    return FEEDBACK_ADMIN_PATH;
  }
  if (parseIssuePath(path)) {
    return INVENTORY_ISSUES_PATH;
  }
  return parseReturnPath(path) ? INVENTORY_RETURNS_PATH : null;
}

/** Abstand, in dem die Aufgaben für die Zähler nachgeladen werden. */
const TASK_REFRESH_MS = 5 * 60 * 1000;

export function Layout({ me }: LayoutProps) {
  const path = usePath();
  // Ansichten rechts neben Listen laufen mit der Seite mit, ohne eigenen Scrollbalken.
  useStickyPanes();
  const branding = useBranding();
  const logoUrl = headerLogo(branding);
  const sideMenuId = useId();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const releaseNotes = me.release_notes !== false;
  const [newsUnseenStored, setNewsUnseen] = useState(hasUnseenRelease);
  const newsUnseen = releaseNotes && newsUnseenStored;
  const [stored, setCollapsed] = useState(readCollapsed);
  // Liste und Ansicht unter 1200 px: Seitenmenü eingeklappt, bis es jemand auf dieser Seite
  // wieder aufklappt (gilt nur für diesen Besuch, nicht im Browser gemerkt).
  const midWidth = useMediaQuery(LIST_VIEW_QUERY);
  const listView = listViewPage(path);
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const collapsed = stored || (midWidth && listView !== null && openedOn !== listView);
  const [searchOpen, setSearchOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const onNewsSeen = useCallback(() => setNewsUnseen(false), []);
  const taskCount = (tasks ?? []).reduce((sum, task) => sum + task.count, 0);
  // Tickets: Rechte je Bereich kommen vom Server, nicht aus den App-Rollen
  const ticketAccess = useTicketAccess();
  const navRoles = useMemo(
    () => [...me.roles, ...ticketNavRoles(ticketAccess)],
    [me.roles, ticketAccess],
  );
  // Projekte im Menü: nur sichtbare, vom Server
  const navProjects = useNavProjects(me.roles.some((role) => role.startsWith("Projekte.")));

  // Aufgaben neu laden: bei jedem Seitenwechsel, nach jeder Änderung (z. B. Rechnung gebucht),
  // wenn das Fenster wieder in den Vordergrund kommt und alle fünf Minuten. So stehen in der
  // Navigation keine Zähler mehr, deren Aufgaben schon erledigt sind.
  useEffect(() => {
    let active = true;
    let round = 0;
    const reload = () => {
      const mine = ++round;
      fetchTasks().then((result) => {
        // Nur die jüngste Antwort zählt; eine ältere kann den neuen Stand nicht überschreiben.
        if (active && mine === round) {
          setTasks(result);
        }
      });
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        reload();
      }
    };
    reload();
    window.addEventListener(TASKS_CHANGED, reload);
    document.addEventListener("visibilitychange", onVisible);
    // Installierte App am Handy: Beim Zurückkommen meldet nicht jedes Gerät „visibilitychange“.
    window.addEventListener("pageshow", reload);
    window.addEventListener("focus", reload);
    const timer = window.setInterval(reload, TASK_REFRESH_MS);
    return () => {
      active = false;
      window.removeEventListener(TASKS_CHANGED, reload);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", reload);
      window.removeEventListener("focus", reload);
      window.clearInterval(timer);
    };
  }, [path]);
  // Angeheftete und zuletzt besuchte Seiten einmal laden.
  useEffect(() => {
    void loadNavPrefs();
  }, []);
  // Strg+K / ⌘K öffnet die Schnellsuche.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Zähler in der Navigation: Aufgaben, die auf genau diese Seite führen; bei „Start“ alle.
  const tasksOn = (target: string): number =>
    (tasks ?? [])
      .filter(
        (task) =>
          task.link === target ||
          // Wer auch den IT-Bestand pflegt, bekommt die Aufgabe dort; der Reiter zählt sie auch
          (target === LICENSING_MERGE_PATH && task.link === INVENTORY_MERGE_PATH),
      )
      .reduce((sum, task) => sum + task.count, 0);
  // Geprüft wird gegen alle Seiten; angezeigt werden nur die des gewählten Bereichs.
  const areas = areasFor(navRoles, navProjects);
  const items = allNavItems(areas.flatMap((area) => area.groups));
  // Ein Menüpunkt mit weiteren Seiten zählt deren Aufgaben mit.
  const badgeFor = (target: string): number =>
    target === "/"
      ? taskCount
      : [target, ...(items.find((item) => item.path === target)?.pages ?? []).map((p) => p.path)]
          .map(tasksOn)
          .reduce((sum, count) => sum + count, 0);
  const tabs = pageTabs(items, path, tasksOn);
  const currentArea = areaForPath(areas, path);
  // Punkt in der Bereichsleiste: Es gibt Aufgaben auf einer Seite des Bereichs (nicht bei Start).
  const hasOpen = (area: NavArea): boolean =>
    area.id !== "werkbank" && allNavItems(area.groups).some((item) => badgeFor(item.path) > 0);
  const current = items.find((item) => item.path === path);
  const pin = current && path !== "/" ? { path: current.path, label: current.label } : null;
  const helpLink = topicLink(pageTopics(path), navRoles);

  const go = (target: string) => {
    navigate(target);
    document.getElementById("inhalt")?.focus();
  };
  const onNavClick = (event: MouseEvent<HTMLAnchorElement>, target: string) => {
    event.preventDefault();
    go(target);
  };
  const [sideWidth, setSideWidth] = useSideWidth();
  const setMenu = (next: boolean, target: string = path) => {
    setCollapsed(next);
    saveCollapsed(next);
    setOpenedOn(next ? null : listViewPage(target));
  };
  // Ein Bereich in der Leiste öffnet seine erste Seite; ein eingeklapptes Menü geht wieder auf.
  // Ist das Menü zu und der Bereich schon offen, klappt nur das Menü auf.
  const onArea = (event: MouseEvent<HTMLAnchorElement>, area: NavArea) => {
    event.preventDefault();
    const reopenOnly = collapsed && area.id === currentArea?.id;
    if (collapsed) {
      setMenu(false, reopenOnly ? path : area.home);
    }
    if (!reopenOnly) {
      go(area.home);
    }
  };
  // Handy: „Aufgaben“ in der Leiste unten öffnet ein Blatt mit den Aufgaben
  const [tasksOpen, setTasksOpen] = useState(false);
  const onTasks = () => setTasksOpen(true);
  const closeTasks = useCallback(() => setTasksOpen(false), []);

  // Besuchte Seiten der Navigation merken (Start selbst nicht).
  const visited = current && path !== "/" ? path : null;
  useEffect(() => {
    if (visited) {
      void recordVisit(visited);
    }
  }, [visited]);

  const settingMatch = /^\/m365\/einstellungen\/(\d{1,9})$/.exec(path);
  const settingId = settingMatch ? Number(settingMatch[1]) : null;

  const recommendationMatch = /^\/m365\/empfehlungen\/(\d{1,9})$/.exec(path);
  const recommendationId = recommendationMatch ? Number(recommendationMatch[1]) : null;

  const evergreenRoute = parseEvergreenPath(path);
  // Alte Adressen (Evergreen › Microsoft 365) führen auf die neue Seite unter Microsoft 365.
  const evergreenMoved = evergreenRoute?.moved ?? null;
  useEffect(() => {
    if (evergreenMoved) {
      window.history.replaceState(window.history.state, "", evergreenMoved);
      window.dispatchEvent(new Event("werkbank:navigate"));
    }
  }, [evergreenMoved]);
  // Alte Adresse des DNS-Abgleichs (Monitoring) führt auf IT-Bestand › Netz.
  useEffect(() => {
    if (path === MONITORING_DNS_PATH) {
      window.history.replaceState(
        window.history.state,
        "",
        `${NETZ_CHECK_PATH}${window.location.search}`,
      );
      window.dispatchEvent(new Event("werkbank:navigate"));
    }
  }, [path]);
  // Alte Adressen der Strecken führen auf die Seite „Kabel“.
  useEffect(() => {
    const moved = movedRunPath(path, window.location.search);
    if (moved) {
      window.history.replaceState(window.history.state, "", moved);
      window.dispatchEvent(new Event("werkbank:navigate"));
    }
  }, [path]);
  const zoneId = parseZonePath(path);
  const subnetId = parseSubnetPath(path);
  const parentNetId = parseParentPath(path);
  const vlanId = parseVlanPath(path);
  const rackRoomId = parseRoomPath(path);
  const rackDeviceId = parseDevicePath(path);
  const rackRunId = parseRunPath(path);
  const evergreenAllowed =
    evergreenRoute !== null && items.some((item) => item.path === EVERGREEN_M365_PATH);

  const toolMatch = /^\/it-tools\/([a-z0-9-]{1,40})$/.exec(path);
  const toolId = toolMatch ? (toolMatch[1] ?? null) : null;
  const toolsAllowed = items.some((item) => item.path === TOOLS_PATH);
  const categoryMatch = /^\/it-tools\/kategorie\/([a-z]{1,20})$/.exec(path);
  const toolCategory =
    categoryMatch && categoryMatch[1] && categoryMatch[1] in CATEGORY_LABELS
      ? (categoryMatch[1] as ToolCategory)
      : null;
  // Auf der Seite eines Tools ist in der Navigation seine Kategorie hervorgehoben.
  const openTool = toolId !== null ? findTool(toolId) : undefined;
  const navPath = activeNavPath(items, openTool ? toolCategoryPath(openTool.category) : path);

  const partnerMatch = /^\/budget\/partner\/(\d{1,9})$/.exec(path);
  const partnerId = partnerMatch ? Number(partnerMatch[1]) : null;
  const contractMatch = /^\/budget\/vertraege\/(\d{1,9})$/.exec(path);
  const importMatch = /^\/budget\/import\/(\d{1,9})$/.exec(path);
  const importId = importMatch ? Number(importMatch[1]) : null;
  const contractId = contractMatch ? Number(contractMatch[1]) : null;
  const budgetItemMatch = /^\/budget\/posten\/(\d{1,9})$/.exec(path);
  const budgetItemId = budgetItemMatch ? Number(budgetItemMatch[1]) : null;
  const invoiceMatch = /^\/budget\/rechnungen\/(\d{1,9})$/.exec(path);
  const invoiceId = invoiceMatch ? Number(invoiceMatch[1]) : null;

  const projectRoute = parseProjectPath(path);
  const hardwareRoute = parseHardwarePath(path);
  const locationRoute = parseLocationPath(path);
  const positionRoute = parsePositionPath(path);
  const departmentRoute = parseDepartmentPath(path);
  const softwareRoute = parseSoftwarePath(path);
  const caseRoute = parseCasePath(path);
  const ticketRoute = parseTicketPath(path);
  // Leiste „Favoriten“ und „Geöffnet“ nur für Personen mit Rechten in einem Ticket-Bereich
  const ticketBarFor = (
    area: NavArea,
    variant: "side" | "sheet",
    navigateTo: (event: MouseEvent<HTMLAnchorElement>, target: string) => void,
  ) =>
    area.id === "tickets" && navRoles.includes(TICKETS_MEMBER) ? (
      <TicketBar activeNumber={ticketRoute} variant={variant} onNavigate={navigateTo} />
    ) : null;
  const settingsTab = parseSettingsPath(path);
  const zabbixHost = parseZabbixHostPath(path);
  const loanRoute = parseLoanPath(path);
  const feedbackAdminRoute = parseFeedbackAdminPath(path);
  const issueRoute = parseIssuePath(path);
  const returnRoute = parseReturnPath(path);
  const workplaceRoute = parseWorkplacePath(path);

  const licenseMatch = /^\/m365\/lizenzen\/(\d{1,9})$/.exec(path);
  const licenseId = licenseMatch ? Number(licenseMatch[1]) : null;

  const personMatch = new RegExp(`^${PERSON_PATH}/([^/]{1,80})$`).exec(path);
  const personOid = personMatch ? decodeURIComponent(personMatch[1] as string) : null;

  const handbookRoute = parseHandbookPath(path);
  const dokuPage = parseDokuPagePath(path);
  const dokuAdmin = parseDokuAdminPath(path);
  const dokuAllowed = items.some((item) => item.path === DOKU_PATH);
  const dokuAdminAllowed = items.some((item) => item.path === DOKU_ADMIN_PATH);
  const handbookKnown =
    handbookRoute !== null &&
    (handbookRoute.area === null ||
      (handbookRoute.topic === null
        ? areasForHandbook(navRoles).some((area) => area.id === handbookRoute.area)
        : findTopic(navRoles, handbookRoute.area, handbookRoute.topic) !== null));

  let page: ReactNode;
  if (path === "/") {
    page = <StartPage me={me} tasks={tasks} />;
  } else if (path === ACCOUNT_PATH) {
    page = <AccountPage me={me} tickets={navRoles.includes(TICKETS_MEMBER)} />;
  } else if (personOid !== null) {
    page = (
      <PersonPage key={personOid} oid={personOid} tickets={navRoles.includes(TICKETS_MEMBER)} />
    );
  } else if (path === SEARCH_PATH) {
    page = <SearchPage roles={navRoles} />;
  } else if (path === NEWS_PATH) {
    page = <NewsPage onSeen={onNewsSeen} roles={navRoles} highlights={releaseNotes} />;
  } else if (path === CATCHUP_PATH) {
    page = <CatchupPage />;
  } else if (path === NOTIFICATIONS_PATH) {
    page = <NotificationsPage />;
  } else if (path === FEEDBACK_PATH) {
    page = <MyFeedbackPage onNew={() => setFeedbackOpen(true)} />;
  } else if (
    feedbackAdminRoute !== null &&
    items.some((item) => item.path === FEEDBACK_ADMIN_PATH)
  ) {
    page = <FeedbackAdminPage id={feedbackAdminRoute.id} />;
  } else if (path === NOTIFICATION_SETTINGS_PATH) {
    page = <NotificationSettingsPage />;
  } else if (handbookKnown && handbookRoute) {
    page = (
      <HandbookPage
        key={path}
        roles={navRoles}
        areaId={handbookRoute.area}
        topicId={handbookRoute.topic}
      />
    );
  } else if (path === AUDIT_PATH && current) {
    page = <AuditPage />;
  } else if (path === ADMIN_PATH && current) {
    page = <AdminPage key="allgemein" section="allgemein" />;
  } else if (path === ADMIN_PERMISSIONS_PATH && current) {
    page = <AdminPage key="berechtigungen" section="berechtigungen" />;
  } else if (path === ADMIN_MAIL_PATH && current) {
    page = <AdminPage key="mail-teams" section="mail-teams" />;
  } else if (path === ADMIN_CONNECTIONS_PATH && current) {
    page = <AdminPage key="verbindungen" section="verbindungen" />;
  } else if (path === ADMIN_BACKUP_PATH && current) {
    page = <AdminPage key="datensicherung" section="datensicherung" />;
  } else if (path === "/m365" && current) {
    page = <OverviewPage me={me} />;
  } else if (path === "/m365/aenderungen" && current) {
    page = <ChangesPage me={me} />;
  } else if (path === "/m365/einstellungen" && current) {
    page = <SettingsPage me={me} />;
  } else if (path === RECOMMENDATIONS_PATH && current) {
    page = <RecommendationsPage me={me} />;
  } else if (
    recommendationId !== null &&
    items.some((item) => item.path === RECOMMENDATIONS_PATH)
  ) {
    page = <RecommendationsPage me={me} selectedId={recommendationId} />;
  } else if (path === "/m365/snapshots" && current) {
    page = <SnapshotsPage canExport={me.roles.includes(ADMIN_ROLE)} />;
  } else if (settingId !== null && items.some((item) => item.path === SETTINGS_PATH)) {
    page = <SettingsPage me={me} selectedId={settingId} />;
  } else if (path === TOOLS_PATH && current) {
    page = <ToolsOverviewPage />;
  } else if (toolCategory !== null && current) {
    page = <ToolsOverviewPage key={toolCategory} category={toolCategory} />;
  } else if (path === LICENSES_PATH && current) {
    page = <LicensesPage />;
  } else if (licenseId !== null && items.some((item) => item.path === LICENSES_PATH)) {
    page = <LicensesPage selectedId={licenseId} />;
  } else if (path === LICENSING_PATH && current) {
    page = <LicensingOverviewPage />;
  } else if (path === LICENSING_POSITIONS_PATH && current) {
    page = <LicensePositionsPage />;
  } else if (path === LICENSING_QUOTAS_PATH && current) {
    page = <LicenseQuotasPage />;
  } else if (path === LICENSING_ACCOUNTS_PATH && current) {
    page = (
      <LicenseAccountsPage
        accountsOnly={!items.some((item) => item.path === LICENSING_DEVIATIONS_PATH)}
      />
    );
  } else if (path === LICENSING_SETTINGS_PATH && current) {
    page = <LicensingSettingsPage />;
  } else if (path === LICENSING_MERGE_PATH && current) {
    page = <MergeReviewPage area="Lizenzverwaltung" />;
  } else if (path === LICENSING_IMPORT_PATH && current) {
    page = <StaffImportPage area="Lizenzverwaltung" />;
  } else if (path === LICENSING_CASES_PATH && current) {
    page = <LicenseCasesPage />;
  } else if (path === LICENSING_DEVIATIONS_PATH && current) {
    page = <LicenseDeviationsPage />;
  } else if (path === LICENSING_PACKAGES_PATH && current) {
    page = <LicensePackagesPage />;
  } else if (path === USERS_PATH && current) {
    page = <UsersPage />;
  } else if (path === CREDENTIALS_PATH && current) {
    page = <CredentialsPage />;
  } else if (path === HEALTH_PATH && current) {
    page = <HealthPage />;
  } else if (path === USAGE_PATH && current) {
    page = <UsagePage />;
  } else if (path === DEVICE_ASSOCIATION_PATH && current) {
    page = <DeviceAssociationPage />;
  } else if (path === PROJECTS_PATH && current) {
    page = <ProjectsPage roles={me.roles} />;
  } else if (projectRoute !== null && items.some((item) => item.path === PROJECTS_PATH)) {
    page = (
      <ProjectPage
        key={projectRoute.id}
        projectId={projectRoute.id}
        tab={projectRoute.tab}
        roles={me.roles}
      />
    );
  } else if (path === INVENTORY_HARDWARE_PATH && current) {
    page = <HardwarePage roles={me.roles} />;
  } else if (
    hardwareRoute !== null &&
    items.some((item) => item.path === INVENTORY_HARDWARE_PATH)
  ) {
    page = (
      <HardwareDetailPage
        key={hardwareRoute.id}
        hardwareId={hardwareRoute.id}
        tab={hardwareRoute.tab}
        roles={me.roles}
      />
    );
  } else if (path === SOFTWARE_PATH && current) {
    page = <SoftwarePage roles={me.roles} />;
  } else if (softwareRoute !== null && items.some((item) => item.path === SOFTWARE_PATH)) {
    page = (
      <SoftwareDetailPage
        key={softwareRoute.id}
        softwareId={softwareRoute.id}
        tab={softwareRoute.tab}
        roles={me.roles}
      />
    );
  } else if (
    locationRoute !== null &&
    items.some((item) => item.path === INVENTORY_LOCATIONS_PATH)
  ) {
    page = (
      <LocationsPage
        floorId={locationRoute.floorId}
        roomId={locationRoute.roomId}
        node={locationRoute.node ?? null}
        roles={me.roles}
      />
    );
  } else if (caseRoute !== null && items.some((item) => item.path === INVENTORY_CASES_PATH)) {
    page = <CasesPage caseId={caseRoute.id} roles={me.roles} />;
  } else if (loanRoute !== null && items.some((item) => item.path === INVENTORY_LOANS_PATH)) {
    page = <LoansPage loanId={loanRoute.id} roles={me.roles} />;
  } else if (issueRoute !== null && items.some((item) => item.path === INVENTORY_ISSUES_PATH)) {
    page = <IssuesPage issueId={issueRoute.id} roles={me.roles} />;
  } else if (returnRoute !== null && items.some((item) => item.path === INVENTORY_RETURNS_PATH)) {
    page = <ReturnsPage returnId={returnRoute.id} roles={me.roles} />;
  } else if (path === ENTRIES_PATH && current) {
    page = <StaffEntriesPage roles={me.roles} />;
  } else if (path === ENTRY_TEMPLATES_PATH && current) {
    page = <EntryTemplatesPage />;
  } else if (path === ENTRY_MAILS_PATH && current) {
    page = <EntryMailsPage />;
  } else if (path === EXITS_PATH && current) {
    page = <ExitsPage roles={me.roles} />;
  } else if (path === RESPONSIBILITIES_PATH && current) {
    page = <ResponsibilitiesPage />;
  } else if (
    path === RESPONSIBILITY_ROLES_PATH &&
    items.some((item) => item.path === RESPONSIBILITIES_PATH)
  ) {
    page = <ResponsibilityRolesPage roles={me.roles} />;
  } else if (path === INVENTORY_STATISTICS_PATH && current) {
    page = <InventoryStatisticsPage roles={me.roles} />;
  } else if (path === INVENTORY_MERGE_PATH && current) {
    page = <MergeReviewPage area="IT-Bestand" />;
  } else if (path === INVENTORY_STAFF_IMPORT_PATH && current) {
    page = <StaffImportPage />;
  } else if (path === INVENTORY_POSITIONS_PATH && current) {
    page = <PositionsPage roles={me.roles} />;
  } else if (
    positionRoute !== null &&
    items.some((item) => item.path === INVENTORY_POSITIONS_PATH)
  ) {
    page = (
      <PositionDetailPage
        key={positionRoute.id}
        positionId={positionRoute.id}
        tab={positionRoute.tab}
        // Mit den Rechten im Ticketsystem, sonst fehlen dort die Tickets
        roles={navRoles}
      />
    );
  } else if (path === INVENTORY_DEPARTMENTS_PATH && current) {
    page = <DepartmentsPage roles={me.roles} />;
  } else if (
    departmentRoute !== null &&
    items.some((item) => item.path === INVENTORY_DEPARTMENTS_PATH)
  ) {
    page = (
      <DepartmentDetailPage
        key={departmentRoute.id}
        departmentId={departmentRoute.id}
        tab={departmentRoute.tab}
        // Mit den Rechten im Ticketsystem, sonst fehlen dort die Tickets
        roles={navRoles}
      />
    );
  } else if (path === INVENTORY_WORKPLACES_PATH && current) {
    page = <WorkplacesPage roles={me.roles} />;
  } else if (
    workplaceRoute !== null &&
    items.some((item) => item.path === INVENTORY_WORKPLACES_PATH)
  ) {
    page = (
      <WorkplaceDetailPage
        key={workplaceRoute.id}
        workplaceId={workplaceRoute.id}
        tab={workplaceRoute.tab}
        // Mit den Rechten im Ticketsystem, sonst fehlen dort die Tickets
        roles={navRoles}
      />
    );
  } else if (path === INVENTORY_MASTER_PATH && current) {
    page = <MasterDataPage roles={me.roles} />;
  } else if (path === NETZ_DNS_PATH && current) {
    page = <ZonesPage />;
  } else if (zoneId !== null && items.some((item) => item.path === NETZ_DNS_PATH)) {
    page = (
      <ZonePage
        key={zoneId}
        id={zoneId}
        canCheckMail={me.roles.includes("Tools.User")}
        isAdmin={me.roles.includes("Werkbank.Admin")}
      />
    );
  } else if (path === NETZ_SUBNETS_PATH && current) {
    page = <SubnetsPage />;
  } else if (subnetId !== null && items.some((item) => item.path === NETZ_SUBNETS_PATH)) {
    page = <SubnetPage key={subnetId} id={subnetId} />;
  } else if (parentNetId !== null && items.some((item) => item.path === NETZ_SUBNETS_PATH)) {
    page = <ParentPage key={parentNetId} id={parentNetId} />;
  } else if (path === NETZ_VLANS_PATH && current) {
    page = <VlansPage canCheck={items.some((item) => item.path === RACK_DEVICES_PATH)} />;
  } else if (
    (path === NETZ_VLANS_CHECK_PATH || path === NETZ_VLANS_CONVERT_PATH) &&
    items.some((item) => item.path === NETZ_VLANS_PATH) &&
    items.some((item) => item.path === RACK_DEVICES_PATH)
  ) {
    page = path === NETZ_VLANS_CHECK_PATH ? <VlanCheckPage /> : <VlanConvertPage />;
  } else if (vlanId !== null && items.some((item) => item.path === NETZ_VLANS_PATH)) {
    page = <VlanPage key={vlanId} id={vlanId} />;
  } else if (path === RACKS_PATH && current) {
    page = <RacksPage />;
  } else if (rackRoomId !== null && items.some((item) => item.path === RACKS_PATH)) {
    page = <RoomPage key={rackRoomId} id={rackRoomId} />;
  } else if (path === RACK_DEVICES_PATH && current) {
    page = <DevicesPage />;
  } else if (path === RACK_FOUND_PATH && items.some((item) => item.path === RACK_DEVICES_PATH)) {
    page = <FoundDevicesPage />;
  } else if (rackDeviceId !== null && items.some((item) => item.path === RACK_DEVICES_PATH)) {
    page = <DevicePage key={rackDeviceId} id={rackDeviceId} />;
  } else if (path === RACK_ACCESS_POINTS_PATH && current) {
    page = <AccessPointsPage />;
  } else if (path === RACK_TOPOLOGY_PATH && current) {
    page = <TopologyPage />;
  } else if (path === RACK_CABLES_PATH && current) {
    page = <CablesPage />;
  } else if (rackRunId !== null && items.some((item) => item.path === RACK_CABLES_PATH)) {
    page = <RunPage key={rackRunId} id={rackRunId} />;
  } else if (path === RACK_MODELS_PATH && current) {
    page = <ModelsPage />;
  } else if (path === EXCHANGE_PATH && current) {
    page = <ExchangePage />;
  } else if (path === NETZ_AREAS_PATH && current) {
    page = <NetAreasPage openRacks={items.some((item) => item.path === RACKS_PATH)} />;
  } else if (path === NETZ_IPS_PATH && current) {
    page = <IpsPage />;
  } else if (path === NETZ_CHECK_PATH && current) {
    page = (
      <NetzCheckPage
        canEdit={me.roles.includes("Netz.Editor")}
        isAdmin={me.roles.includes("Werkbank.Admin")}
      />
    );
  } else if (path === MONITORING_ZABBIX_PATH && current) {
    page = <ZabbixOverviewPage />;
  } else if (
    zabbixHost !== undefined &&
    items.some((item) => item.path === MONITORING_ZABBIX_HOSTS_PATH)
  ) {
    page = <ZabbixHostsPage hostId={zabbixHost} roles={me.roles} />;
  } else if (path === MONITORING_ZABBIX_MAINTENANCE_PATH && current) {
    page = <ZabbixMaintenancesPage />;
  } else if (path === MONITORING_ZABBIX_REPORTS_PATH && current) {
    page = <ZabbixReportsPage />;
  } else if (path === MONITORING_ZABBIX_AREAS_PATH && current) {
    page = <MonitoringAreasPage />;
  } else if (
    path === MONITORING_ZABBIX_SCOPE_PATH &&
    items.some((item) => item.path === MONITORING_ZABBIX_PATH)
  ) {
    // Unterseite ohne eigenen Menüpunkt; der Server prüft, ob du den Bereich pflegst
    page = <ZabbixScopePage />;
  } else if (path === ADMIN_ZABBIX_PATH && current) {
    page = <ZabbixConnectionPage />;
  } else if (path === MONITORING_FORTIGATE_PATH && current) {
    page = <FortigateOverviewPage roles={me.roles} />;
  } else if (path === MONITORING_FORTIGATE_POLICIES_PATH && current) {
    page = <FortigatePoliciesPage roles={me.roles} />;
  } else if (path === MONITORING_FORTIGATE_OBJECTS_PATH && current) {
    page = <FortigateObjectsPage />;
  } else if (path === MONITORING_FORTIGATE_UNUSED_PATH && current) {
    page = <FortigateUnusedPage />;
  } else if (path === MONITORING_FORTIGATE_FINDINGS_PATH && current) {
    page = <FortigateFindingsPage />;
  } else if (path === MONITORING_FORTIGATE_RULES_PATH && current) {
    page = <FortigateRulesPage admin={me.roles.includes("Werkbank.Admin")} />;
  } else if (path === MONITORING_FORTIGATE_RULE_ENTRIES_PATH && current) {
    page = <FortigateRuleEntriesPage admin={me.roles.includes("Werkbank.Admin")} />;
  } else if (path === ADMIN_FORTIGATE_RULES_PATH && current) {
    page = <FortigateRulebookPage />;
  } else if (path === MONITORING_FORTIGATE_PATH_PATH && current) {
    page = <FortigatePathPage />;
  } else if (path === MONITORING_FORTIGATE_INTERNET_PATH && current) {
    page = <FortigateInternetPage />;
  } else if (path === MONITORING_FORTIGATE_CHANGES_PATH && current) {
    page = <FortigateChangesPage />;
  } else if (path === ADMIN_FORTIGATE_PATH && current) {
    page = <FortigateAdminPage />;
  } else if (path === MONITORING_NETBIRD_PATH && current) {
    page = <NetbirdOverviewPage />;
  } else if (path === MONITORING_NETBIRD_PEERS_PATH && current) {
    page = <NetbirdPeersPage />;
  } else if (path === MONITORING_NETBIRD_NETWORKS_PATH && current) {
    page = <NetbirdNetworksPage />;
  } else if (path === MONITORING_NETBIRD_POLICIES_PATH && current) {
    page = <NetbirdPoliciesPage />;
  } else if (path === MONITORING_NETBIRD_CHANGES_PATH && current) {
    page = <NetbirdChangesPage />;
  } else if (path === MONITORING_NETBIRD_AREAS_PATH && current) {
    page = <NetbirdAreasPage />;
  } else if (
    path === MONITORING_NETBIRD_SCOPE_PATH &&
    items.some((item) => item.path === MONITORING_NETBIRD_PATH)
  ) {
    // Unterseite ohne eigenen Menüpunkt; der Server prüft, ob du im Bereich bestätigst
    page = <NetbirdScopePage />;
  } else if (path === ADMIN_NETBIRD_PATH && current) {
    page = <NetbirdAdminPage />;
  } else if (path === BUDGET_PATH && current) {
    page = <BudgetOverviewPage roles={me.roles} />;
  } else if (path === BUDGET_ACCOUNTS_PATH && current) {
    page = <AccountsPage roles={me.roles} />;
  } else if (path === BUDGET_ITEMS_PATH && current) {
    page = <BudgetItemsPage roles={me.roles} />;
  } else if (budgetItemId !== null && items.some((item) => item.path === BUDGET_ITEMS_PATH)) {
    page = <BudgetItemsPage roles={me.roles} selectedId={budgetItemId} />;
  } else if (path === BUDGET_CONTRACTS_PATH && current) {
    page = <ContractsPage roles={me.roles} />;
  } else if (contractId !== null && items.some((item) => item.path === BUDGET_CONTRACTS_PATH)) {
    page = <ContractsPage roles={me.roles} selectedId={contractId} />;
  } else if (path === BUDGET_ANNUAL_PLAN_PATH && current) {
    page = <AnnualPlanPage roles={me.roles} />;
  } else if (path === BUDGET_PLANNING_PATH && current) {
    page = <PlanningPage />;
  } else if (path === BUDGET_STATISTICS_PATH && current) {
    page = <StatisticsPage roles={me.roles} />;
  } else if (
    path === BUDGET_INVOICES_QUICK_PATH &&
    items.some((item) => item.path === BUDGET_INVOICES_PATH)
  ) {
    // Unterseite ohne eigenen Menüpunkt; der Server prüft, ob du Rechnungen erfassen darfst
    page = <QuickInvoicesPage roles={me.roles} />;
  } else if (path === BUDGET_INVOICES_PATH && current) {
    page = <InvoicesPage roles={me.roles} />;
  } else if (invoiceId !== null && items.some((item) => item.path === BUDGET_INVOICES_PATH)) {
    page = <InvoicesPage roles={me.roles} selectedId={invoiceId} />;
  } else if (partnerId !== null && items.some((item) => item.path === BUDGET_PARTNERS_PATH)) {
    page = <PartnerDetailPage key={partnerId} roles={me.roles} partnerId={partnerId} />;
  } else if (path === BUDGET_PARTNERS_PATH && current) {
    page = <PartnersPage roles={me.roles} />;
  } else if (path === BUDGET_IMPORT_PATH && current) {
    page = <ImportsPage />;
  } else if (importId !== null && items.some((item) => item.path === BUDGET_IMPORT_PATH)) {
    page = <ImportDetailPage key={importId} importId={importId} />;
  } else if (path === BUDGET_SETTINGS_PATH && current) {
    page = <BudgetSettingsPage />;
  } else if (path === TOOLS_HISTORY_PATH && current) {
    page = <ToolsHistoryPage />;
  } else if (toolId !== null && toolsAllowed) {
    page = <ToolPage key={toolId} id={toolId} />;
  } else if (evergreenRoute !== null && evergreenAllowed) {
    page = (
      <EntriesPage
        software={evergreenRoute.software}
        entryId={evergreenRoute.entryId}
        roles={me.roles}
      />
    );
  } else if (
    ticketAccess === undefined &&
    (path === TICKETS_PATH || path.startsWith(`${TICKETS_PATH}/`))
  ) {
    page = <Loading page />;
  } else if (ticketRoute !== null && items.some((item) => item.path === TICKETS_PATH)) {
    page = <TicketPage key={ticketRoute} number={ticketRoute} />;
  } else if (path === TICKETS_PATH && current && ticketAccess) {
    page = <TicketsPage access={ticketAccess} />;
  } else if (path === TICKETS_NEW_PATH && current && ticketAccess) {
    page = <NewTicketPage access={ticketAccess} />;
  } else if (settingsTab !== null && items.some((item) => item.path === TICKETS_SETTINGS_PATH)) {
    page = <TicketSettingsPage key={settingsTab} tab={settingsTab} />;
  } else if (path === TICKETS_OVERVIEW_PATH && current && ticketAccess) {
    page = <TicketsOverviewPage access={ticketAccess} />;
  } else if (path === TICKETS_ACHIEVEMENTS_PATH && current && ticketAccess) {
    page = <AchievementsPage />;
  } else if (path === DOKU_PATH && current) {
    page = (
      <Suspense key="doku" fallback={<Loading page />}>
        <DokuStartPage />
      </Suspense>
    );
  } else if (dokuPage !== null && dokuAllowed) {
    page = (
      <Suspense key={dokuPage} fallback={<Loading page />}>
        <DokuPageView key={dokuPage} pageId={dokuPage} />
      </Suspense>
    );
  } else if (dokuAdmin !== null && dokuAdminAllowed) {
    page = <DokuAdminPage tab={dokuAdmin} />;
  } else if (current) {
    page = <PlaceholderPage title={current.label} />;
  } else {
    page = <NotFoundPage />;
  }
  // Hier teilen sich Liste und Eintrag eine Komponente, es sind trotzdem verschiedene Seiten
  usePagePosition(page, path, evergreenRoute !== null || licenseId !== null ? path : undefined);
  // Lizenz-Leser sehen die Lizenzverwaltung nur zum Lesen.
  if (path.startsWith(LICENSING_PATH)) {
    page = (
      <LicensingEditContext.Provider value={me.roles.includes("Lizenzen.Verwaltung")}>
        {page}
      </LicensingEditContext.Provider>
    );
  }

  return (
    <HelpProvider roles={navRoles}>
      <div className={collapsed ? "app nav-collapsed" : "app"}>
        <a className="skip-link" href="#inhalt">
          Zum Inhalt springen
        </a>
        <header className="app-header">
          <a className="brand" href="/" onClick={(event) => onNavClick(event, "/")}>
            <BrandMark logoUrl={logoUrl} />
            {logoUrl && !branding.show_name ? (
              <span className="visually-hidden">{branding.app_name}</span>
            ) : (
              <span className="brand-text">
                <span className="brand-name">{branding.app_name}</span>
                <span className="brand-sub">IT-Plattform</span>
              </span>
            )}
          </a>
          <button
            type="button"
            className="header-search"
            aria-haspopup="dialog"
            aria-expanded={searchOpen}
            aria-keyshortcuts="Control+K Meta+K"
            onClick={() => setSearchOpen(true)}
          >
            <Icon name="suche" />
            <span className="header-search-text">Werkbank durchsuchen</span>
            <kbd aria-hidden="true">{shortcutLabel()}</kbd>
          </button>
          <div className="user">
            <button
              type="button"
              className="header-tasks header-feedback"
              aria-label="Rückmeldung geben"
              aria-haspopup="dialog"
              onClick={() => setFeedbackOpen(true)}
            >
              <Icon name="rueckmeldung" />
            </button>
            <NotificationBell path={path} />
            <TasksButton tasks={tasks} />
            <AccountMenu
              me={me}
              newsUnseen={newsUnseen}
              releaseNotes={releaseNotes}
              onNavigate={go}
              onFeedback={() => setFeedbackOpen(true)}
            />
          </div>
        </header>
        <div className="app-body">
          <div
            className="app-nav"
            style={
              sideWidth === null
                ? undefined
                : ({ "--side-menu-breite": `${sideWidth}px` } as CSSProperties)
            }
          >
            <AreaBar
              areas={areas}
              currentId={handbookRoute ? undefined : currentArea?.id}
              hasOpen={hasOpen}
              collapsed={collapsed}
              sideMenuId={sideMenuId}
              onArea={onArea}
              onExpand={() => setMenu(false)}
            />
            {handbookRoute && (
              <HandbookMenu
                id={sideMenuId}
                roles={navRoles}
                areaId={handbookRoute.area}
                topicId={handbookRoute.topic}
                hidden={collapsed}
                onNavigate={onNavClick}
                onCollapse={() => setMenu(true)}
              />
            )}
            {currentArea?.id === "doku" && !handbookRoute && (
              <DokuMenu
                id={sideMenuId}
                pageId={dokuPage}
                adminOpen={dokuAdmin !== null}
                hidden={collapsed}
                onNavigate={onNavClick}
                onCollapse={() => setMenu(true)}
              />
            )}
            {currentArea && currentArea.id !== "doku" && !handbookRoute && (
              <SideMenu
                id={sideMenuId}
                area={currentArea}
                areas={areas}
                activePath={navPath}
                hidden={collapsed}
                badgeFor={badgeFor}
                onNavigate={onNavClick}
                onCollapse={() => setMenu(true)}
                extra={ticketBarFor(currentArea, "side", onNavClick)}
              />
            )}
            {!collapsed && (handbookRoute || currentArea) && (
              <SideResizer width={sideWidth} menuId={sideMenuId} onChange={setSideWidth} />
            )}
          </div>
          <main id="inhalt" className="app-main" tabIndex={-1}>
            <PageTabsContext.Provider value={{ path, tabs }}>
              <LoadErrorBoundary resetKey={path}>{page}</LoadErrorBoundary>
            </PageTabsContext.Provider>
            {(pin || helpLink) && (
              <TitlePin containerId="inhalt" path={path} pin={pin} help={helpLink} />
            )}
          </main>
        </div>
        <MobileNav
          areas={areas}
          current={currentArea}
          activePath={navPath}
          taskCount={taskCount}
          searchOpen={searchOpen}
          hasOpen={hasOpen}
          badgeFor={badgeFor}
          onNavigate={go}
          onSearch={() => setSearchOpen(true)}
          onTasks={onTasks}
          tasksOpen={tasksOpen}
          extraFor={(area, navigateTo) => ticketBarFor(area, "sheet", navigateTo)}
        />
        {searchOpen && (
          <QuickSearch areas={areas} roles={me.roles} onClose={closeSearch} onNavigate={go} />
        )}
        {tasksOpen && <TasksSheet tasks={tasks} onClose={closeTasks} />}
        {feedbackOpen && (
          <FeedbackDialog
            page={path}
            pageTitle={
              current
                ? `${currentArea?.label ? `${currentArea.label} › ` : ""}${current.label}`
                : document.title || path
            }
            onClose={() => setFeedbackOpen(false)}
          />
        )}
        <ScrollTop />
        <WhatsNewAfterLogin enabled={releaseNotes} roles={navRoles} />
      </div>
    </HelpProvider>
  );
}

/** /monitoring/zabbix/hosts → null (Liste), /monitoring/zabbix/hosts/123 → "123". */
function parseZabbixHostPath(path: string): string | null | undefined {
  if (path === MONITORING_ZABBIX_HOSTS_PATH) {
    return null;
  }
  const match = /^\/monitoring\/zabbix\/hosts\/(\d{1,20})$/.exec(path);
  return match ? match[1]! : undefined;
}
