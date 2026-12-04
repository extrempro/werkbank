import { ApiError, deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";
import type { Person } from "../inventory/api";

const BASE = "/api/licensing";

export const LICENSE_MANAGER = "Lizenzen.Verwaltung";

export interface Service {
  name: string;
  on: boolean;
  /** Gruppe für die Anzeige, z. B. „Sicherheit und Verwaltung“ */
  group: string;
}

/** Basis (z. B. E3, F3; höchstens eines je Stelle) oder Zusatz (z. B. Entra ID P2) */
export type PackageKind = "basis" | "zusatz";

export const PACKAGE_KIND_LABELS: Record<PackageKind, string> = {
  basis: "Basispaket",
  zusatz: "Zusatzpaket",
};

export interface Package {
  id: number;
  name: string;
  note: string;
  kind: PackageKind;
  group_oid: string;
  group_name: string;
  sku_id: string;
  sku_name: string;
  services: Service[];
  /** Mitglieder der Gruppe in Entra; null, wenn sie sich nicht lesen ließen */
  members: number | null;
  /** Stellen, die dieses Paket planen */
  planned: number;
  sort: number;
  fetched_at: string | null;
  fetch_error: string;
}

export interface PackageUpdate {
  name: string;
  note: string;
  kind: PackageKind;
  sort: number;
}

export interface GroupHit {
  oid: string;
  name: string;
  sku_names: string[];
  used: boolean;
}

export type OrgMode = "stellen" | "kontingente";

export interface Org {
  id: number;
  name: string;
  mode: OrgMode;
  sort: number;
  positions: number;
}

export interface OrgUpdate {
  name: string;
  mode: OrgMode;
  sort: number;
}

export interface PlannedPackage {
  id: number;
  name: string;
  kind: PackageKind;
  sku_name: string;
}

export interface Position {
  id: number;
  org_id: number;
  org_name: string;
  title: string;
  staff_group: string;
  cost_center: string;
  department: string;
  group_label: string;
  person_oid: string | null;
  person_name: string;
  person_upn: string;
  /** Name ohne Konto in Entra (z. B. aus einem Import) */
  person_text: string;
  /** Geplante Pakete, Basispaket zuerst; leer = keine Lizenz */
  package_ids: number[];
  packages: PlannedPackage[];
  note: string;
  created_at: string;
  updated_at: string;
  /** Arten der Abweichungen aus dem Abgleich mit Entra */
  deviations: string[];
  /** Verknüpfte Stelle im IT-Bestand (von Hand oder über die Person) */
  inventory_position_id: number | null;
  inventory_label: string | null;
  inventory_via: "manuell" | "person" | null;
}

export interface PositionEvent {
  at: string;
  user_name: string;
  text: string;
}

export interface PositionDetail extends Position {
  events: PositionEvent[];
  /** Abweichungen zu dieser Stelle in Worten */
  deviation_details: string[];
}

export interface PositionUpdate {
  org_id: number;
  title: string;
  staff_group: string;
  cost_center: string;
  department: string;
  group_label: string;
  person: { oid: string; name: string; upn: string } | null;
  person_text: string;
  package_ids: number[];
  note: string;
  inventory_position_id: number | null;
}

export interface LicenseSum {
  sku_id: string;
  name: string;
  planned: number;
  bought: number | null;
  assigned: number | null;
  free_after_plan: number | null;
  next_lifecycle: string | null;
  packages: string[];
}

export interface CostRow {
  cost_center: string;
  counts: Record<string, Record<string, number>>;
  total: number;
}

export interface PackageSum {
  id: number;
  name: string;
  sku_name: string;
  planned: number;
  members: number | null;
}

export interface Overview {
  licenses: LicenseSum[];
  packages: PackageSum[];
  warnings: number;
  hints: number;
  groups: string[];
  license_names: string[];
  cost_centers: CostRow[];
  positions: number;
  filled: number;
  without_license: number;
}

export const fetchPackages = (): Promise<Package[]> => getJson(`${BASE}/packages`);
export const searchGroups = (query: string): Promise<GroupHit[]> =>
  getJson(`${BASE}/groups?q=${encodeURIComponent(query)}`);
export const createPackage = (body: PackageUpdate & { group_oid: string }): Promise<Package> =>
  postJson(`${BASE}/packages`, body);
export const updatePackage = (id: number, body: PackageUpdate): Promise<Package> =>
  putJson(`${BASE}/packages/${id}`, body);
export const deletePackage = (id: number): Promise<void> => deleteJson(`${BASE}/packages/${id}`);
export const refreshPackages = (): Promise<Package[]> => postJson(`${BASE}/packages/refresh`);

export const fetchOrgs = (): Promise<Org[]> => getJson(`${BASE}/orgs`);
export const createOrg = (body: OrgUpdate): Promise<Org[]> => postJson(`${BASE}/orgs`, body);
export const updateOrg = (id: number, body: OrgUpdate): Promise<Org[]> =>
  putJson(`${BASE}/orgs/${id}`, body);
export const deleteOrg = (id: number): Promise<void> => deleteJson(`${BASE}/orgs/${id}`);

export const fetchPositions = (): Promise<Position[]> => getJson(`${BASE}/positions`);
export const fetchPosition = (id: number): Promise<PositionDetail> =>
  getJson(`${BASE}/positions/${id}`);
export const createPosition = (body: PositionUpdate): Promise<PositionDetail> =>
  postJson(`${BASE}/positions`, body);
export const updatePosition = (id: number, body: PositionUpdate): Promise<PositionDetail> =>
  putJson(`${BASE}/positions/${id}`, body);
export const deletePosition = (id: number): Promise<void> => deleteJson(`${BASE}/positions/${id}`);
/** Mehrfachaktion für Stellen: ein Feld setzen oder löschen. */
export type PositionBulkField =
  | "package_add"
  | "package_remove"
  | "package_clear"
  | "department"
  | "group_label"
  | "cost_center"
  | "staff_group";

export interface PositionBulk {
  ids: number[];
  action: "setzen" | "loeschen";
  field?: PositionBulkField;
  /** Paket-ID als Text (hinzufügen, entfernen) oder Text des Felds */
  value?: string;
}

export const previewPositionBulk = (body: PositionBulk): Promise<BulkPreview> =>
  postJson(`${BASE}/positions/bulk/preview`, body, { quiet: true });

export const applyPositionBulk = (
  body: PositionBulk,
): Promise<{ affected: number; unchanged: number; skipped: number; queued?: boolean }> =>
  postJson(`${BASE}/positions/bulk/apply`, body);

/** Stellen als Excel-Datei: alle (ids weglassen) oder die gewählten. */
export const exportPositions = (ids?: number[]): Promise<void> =>
  downloadFile(`${BASE}/positions/export`, { ids: ids ?? null }, "stellen.xlsx");

export const searchLicensePeople = (query: string): Promise<Person[]> =>
  getJson(`${BASE}/people?q=${encodeURIComponent(query)}`);

export const fetchOverview = (): Promise<Overview> => getJson(`${BASE}/overview`);

export type DeviationLevel = "warnung" | "hinweis";

export interface DeviationGroup {
  package_id: number;
  package_name: string;
  group_oid: string;
  group_name: string;
}

export interface DeviationFix {
  action: DeviationFixAction;
  label: string;
  /** Was danach geplant ist, z. B. „E3 limited“ */
  after: string;
}

export type DeviationFixAction =
  | "paket_tauschen"
  | "paket_entfernen"
  | "plan_leeren"
  | "gruppen_uebernehmen"
  | "zusatz_uebernehmen";

export interface Deviation {
  key: string;
  kind: string;
  level: DeviationLevel;
  title: string;
  subject: string;
  detail: string;
  position_id: number | null;
  package_id: number | null;
  quota_id: number | null;
  person_oid: string | null;
  person_upn: string;
  first_seen: string | null;
  /** Nach dem ersten Abgleich dazugekommen */
  new: boolean;
  /** Geplant (Stelle bzw. Kontingent) und Lizenzgruppen der Person in Entra */
  planned: DeviationGroup[];
  in_entra: DeviationGroup[];
  position: { id: number; title: string; org_name: string; cost_center: string } | null;
  quota_name: string;
  fixes: DeviationFix[];
  /** Bewusst so gelassen (bis sich die Einzelheiten ändern) */
  accepted: boolean;
  accepted_at: string | null;
  accepted_by: string;
  accepted_reason: string;
}

export interface DeviationList {
  entries: Deviation[];
  /** Art → Titel, in fester Reihenfolge */
  kinds: Record<string, string>;
  fetched_at: string | null;
}

export const fetchDeviations = (): Promise<DeviationList> => getJson(`${BASE}/deviations`);
export const fixDeviation = (key: string, action: DeviationFixAction): Promise<Deviation> =>
  postJson(`${BASE}/deviations/fix`, { key, action });
export const acceptDeviation = (key: string, reason: string): Promise<Deviation> =>
  postJson(`${BASE}/deviations/accept`, { key, reason });
export const reopenDeviation = (key: string): Promise<Deviation> =>
  postJson(`${BASE}/deviations/reopen`, { key });

/** Wer auf der Stelle sitzt, für Listen: Person aus Entra, sonst der Name als Text */
/** Geplante Pakete als Text, z. B. „E3 full, Entra ID P2“; leer ohne Lizenz. */
export function packagesLabel(position: Position): string {
  return position.packages.map((pack) => pack.name).join(", ");
}

export function personLabel(position: Position): string {
  return position.person_name || position.person_text;
}

// --- Abgleich mit der Personalliste (Excel) -----------------------------------------------------

export type ColumnRole =
  "cost_center" | "given_name" | "name_prefix" | "surname" | "staff_group" | "ignore";

export interface ImportSheet {
  name: string;
  columns: { header: string; role: ColumnRole }[];
  rows: string[][];
  org_id: number | null;
}

export type MatchCategory =
  "eindeutig" | "mehrdeutig" | "aehnlich" | "deaktiviert" | "nicht_gefunden" | "ohne_namen";

export interface ImportCandidate {
  oid: string;
  name: string;
  upn: string;
  enabled: boolean;
  /** Warum vorgeschlagen, z. B. „über die Mailadresse“; leer bei gleichem Namen */
  reason?: string;
}

/** Gemerkte Zuordnung: Name aus der Personalliste → Person in Entra */
export interface NameLink {
  id: number;
  list_name: string;
  person_oid: string;
  person_name: string;
  person_upn: string;
  created_at: string;
  created_by: string;
}

export const fetchNameLinks = (): Promise<NameLink[]> => getJson(`${BASE}/name-links`);
export const deleteNameLink = (id: number): Promise<void> => deleteJson(`${BASE}/name-links/${id}`);

export type ImportAction = "anlegen" | "aktualisieren" | "unveraendert" | "weglassen";

export type CaseKind = "person" | "bezeichnung" | "nicht_in_liste";

export interface ImportPreviewRow {
  id: string;
  sheet: string;
  line: number;
  cost_center: string;
  name: string;
  staff_group: string;
  /** Bezeichnung nach dem Abgleich; title_open: vorläufig aus der Kostenstelle */
  title: string;
  title_open: boolean;
  match: MatchCategory;
  person: ImportCandidate | null;
  candidates: ImportCandidate[];
  action: ImportAction;
  changes: string[];
  cases: CaseKind[];
  note: string;
  existing_id: number | null;
}

export interface ImportMissing {
  position_id: number;
  org_name: string;
  title: string;
  cost_center: string;
  person_name: string;
  person_oid: string | null;
}

export interface ImportPreview {
  rows: ImportPreviewRow[];
  missing: ImportMissing[];
  untouched_free: number;
  counts: Record<string, number>;
  people_error: string;
}

export interface ImportSheetIn {
  name: string;
  org_id: number;
  default_package_id: number | null;
  roles: ColumnRole[];
  headers: string[];
  rows: string[][];
}

export interface ImportApplyResult {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  cases_new: number;
  cases_closed: number;
}

export const readImportFile = (file: File): Promise<{ sheets: ImportSheet[] }> =>
  readPersonnelFile(`${BASE}/import/read`, file);

/** Personalliste hochladen und lesen (Lizenzverwaltung und IT-Bestand); nicht gespeichert. */
export async function readPersonnelFile<T>(url: string, file: File): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { Accept: "application/json", "Content-Type": "application/octet-stream" },
    body: file,
  });
  if (!response.ok) {
    const detail = await response
      .json()
      .then((body: unknown) => {
        const value = (body as { detail?: unknown } | null)?.detail;
        return typeof value === "string" ? value : null;
      })
      .catch(() => null);
    throw new ApiError(response.status, false, detail);
  }
  return (await response.json()) as T;
}

export const previewImport = (body: { sheets: ImportSheetIn[] }): Promise<ImportPreview> =>
  postJson(`${BASE}/import/preview`, body, { quiet: true });

export const applyImport = (body: { sheets: ImportSheetIn[] }): Promise<ImportApplyResult> =>
  postJson(`${BASE}/import/apply`, body);

// --- Vorgänge aus dem Abgleich ----------------------------------------------------------------

export type CaseStatus = "offen" | "erledigt";

export interface LicenseCase {
  id: number;
  kind: CaseKind;
  kind_label: string;
  status: CaseStatus;
  position_id: number;
  org_name: string;
  title: string;
  cost_center: string;
  staff_group: string;
  person_oid: string | null;
  person_name: string;
  person_text: string;
  /** Name in der Personalliste, Ergebnis des Abgleichs, Vorschläge aus Entra */
  list_name: string;
  match: string;
  candidates: ImportCandidate[];
  provisional_title: string;
  created_at: string;
  closed_at: string | null;
  closed_by: string;
  resolution: string;
}

export interface LicenseCaseList {
  cases: LicenseCase[];
  open_counts: Partial<Record<CaseKind, number>>;
}

export type CaseBulkAction = "bezeichnung_behalten" | "ohne_konto" | "lassen" | "austragen";

export const fetchCases = (status: CaseStatus | "alle"): Promise<LicenseCaseList> =>
  getJson(`${BASE}/cases?status=${status}`);
export const linkCasePerson = (
  id: number,
  person: { oid: string; name: string; upn: string },
): Promise<LicenseCase> => postJson(`${BASE}/cases/${id}/person`, person);
export const caseWithoutAccount = (id: number): Promise<LicenseCase> =>
  postJson(`${BASE}/cases/${id}/ohne-konto`);
export const setCaseTitle = (id: number, title: string): Promise<LicenseCase> =>
  postJson(`${BASE}/cases/${id}/bezeichnung`, { title });
export const freeCasePosition = (id: number): Promise<LicenseCase> =>
  postJson(`${BASE}/cases/${id}/austragen`);
export const keepCase = (id: number, reason: string): Promise<LicenseCase> =>
  postJson(`${BASE}/cases/${id}/lassen`, { reason });
export const previewCaseBulk = (body: {
  ids: number[];
  action: CaseBulkAction;
}): Promise<BulkPreview> => postJson(`${BASE}/cases/bulk/preview`, body, { quiet: true });
export const applyCaseBulk = (body: { ids: number[]; action: CaseBulkAction }): Promise<BulkDone> =>
  postJson(`${BASE}/cases/bulk/apply`, body);
export const exportCases = (status: CaseStatus | "alle", ids?: number[]): Promise<void> =>
  downloadFile(
    `${BASE}/cases/export`,
    ids ? { ids, status } : { ids: null, status },
    "lizenz-vorgaenge.xlsx",
  );

// --- Kontingente ------------------------------------------------------------------------------

export interface QuotaMember {
  /** Kennung der Zuordnung (für die Mehrfachauswahl) */
  id: number;
  oid: string;
  name: string;
  upn: string;
  added_at: string;
  added_by: string;
  /** In der Gruppe des Pakets; null, solange die Gruppe nicht gelesen wurde */
  in_group: boolean | null;
  enabled: boolean | null;
  hints: string[];
}

export interface Quota {
  id: number;
  org_id: number;
  name: string;
  package_id: number | null;
  package_name: string | null;
  amount: number;
  note: string;
  sort: number;
  members: QuotaMember[];
}

export interface QuotaUpdate {
  org_id: number;
  name: string;
  package_id: number | null;
  amount: number;
  note: string;
  sort: number;
}

export const fetchQuotas = (orgId: number): Promise<Quota[]> =>
  getJson(`${BASE}/orgs/${orgId}/quotas`);
export const createQuota = (body: QuotaUpdate): Promise<Quota> => postJson(`${BASE}/quotas`, body);
export const updateQuota = (id: number, body: QuotaUpdate): Promise<Quota> =>
  putJson(`${BASE}/quotas/${id}`, body);
export const deleteQuota = (id: number): Promise<void> => deleteJson(`${BASE}/quotas/${id}`);
export const addQuotaMember = (
  id: number,
  person: { oid: string; name: string; upn: string },
): Promise<Quota> => postJson(`${BASE}/quotas/${id}/members`, person);
export const removeQuotaMember = (id: number, oid: string): Promise<Quota> =>
  deleteJson(`${BASE}/quotas/${id}/members/${oid}`);

export interface QuotaMemberBulk {
  ids: number[];
  action: "entfernen" | "verschieben";
  target_quota_id?: number | null;
}

export const previewQuotaMemberBulk = (
  quotaId: number,
  body: QuotaMemberBulk,
): Promise<BulkPreview> =>
  postJson(`${BASE}/quotas/${quotaId}/members/bulk/preview`, body, { quiet: true });

export const applyQuotaMemberBulk = (
  quotaId: number,
  body: QuotaMemberBulk,
): Promise<{ affected: number; unchanged: number; skipped: number; queued?: boolean }> =>
  postJson(`${BASE}/quotas/${quotaId}/members/bulk/apply`, body);

/** Kontingente einer Organisation mit Personen als Excel-Datei. */
export const exportQuotas = (orgId: number): Promise<void> =>
  downloadFile(`${BASE}/orgs/${orgId}/quotas/export`, {}, "kontingente.xlsx");

// --- IT-Bestand -------------------------------------------------------------------------------

export interface InventoryLicense {
  /** „manuell“, „person“ oder „kontingent“; null: keine Verknüpfung */
  via: "manuell" | "person" | "kontingent" | null;
  planned_package: string | null;
  planned_license: string | null;
  services: Service[];
  groups: string[];
  enabled: boolean | null;
  fetched_at: string | null;
  hints: string[];
  /** Nur für Lizenz-Leser und Lizenz-Verwalter */
  manage_path: string | null;
}

export interface InventoryHit {
  id: number;
  number: string;
  name: string;
  person_name: string;
}

export const fetchInventoryLicense = (positionId: number): Promise<InventoryLicense> =>
  getJson(`/api/inventory/positions/${positionId}/license`);
export const searchInventoryPositions = (query: string): Promise<InventoryHit[]> =>
  getJson(`${BASE}/inventory-positions?q=${encodeURIComponent(query)}`);
