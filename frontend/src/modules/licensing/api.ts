import type { DepartmentRef } from "../inventory/api";
import { ApiError, deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";
import type { Person } from "../inventory/api";
import type { DeviceChoice } from "../inventory/PersonDevices";

const BASE = "/api/licensing";

export const LICENSE_MANAGER = "Lizenzen.Verwaltung";

/** Datum ohne Uhrzeit, z. B. „23.01.2027“. */
export function formatDate(iso: string | null): string {
  if (!iso) {
    return "";
  }
  const [year, month, day] = iso.slice(0, 10).split("-");
  return `${day}.${month}.${year}`;
}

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

/** Woraus „Geplant“ besteht */
export interface PlannedSplit {
  positions: number;
  /** Teil der Stellen: frei, das Paket bleibt vorgehalten */
  free_positions: number;
  /** Teil der Stellen: doppelt gezählt, weil gerade zwei Personen daran sind (Übergabezeit) */
  handovers?: number;
  /** Volle Menge der Kontingente */
  quotas: number;
  accounts: number;
}

export interface PackageUse extends PlannedSplit {
  /** Teil der Stellen: planen daneben noch andere Pakete */
  other_packages: number;
  /** z. B. „Aushilfen (Einkauf)“ */
  quota_names: string[];
}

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
  /** Stellen, Kontingente und Konten ohne Stelle zusammen */
  planned: number;
  use: PackageUse;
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
  /** Software, die diese Gruppe als Lizenzgruppe führt; leerer Name ohne Leserecht dort */
  software?: string[];
}

/** Abteilung des gemeinsamen Stellenplans (gepflegt im IT-Bestand, Stammdaten) */
export interface Department extends DepartmentRef {
  positions: number;
  quotas: number;
}

export interface PlannedPackage {
  id: number;
  name: string;
  kind: PackageKind;
  sku_name: string;
}

export interface Position {
  id: number;
  /** Gemeinsame Stelle (IT-Bestand) und ihre Nummer */
  stelle_id: number;
  number: string;
  /** Frühere Nummern, mit Leerzeichen getrennt (für die Suche) */
  former_numbers?: string;
  title: string;
  department_id: number | null;
  department_name: string;
  department_ref: DepartmentRef | null;
  staff_group: string;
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
  /** Zur Personalliste: gelistet, fehlt, ausserhalb oder leer (noch kein Abgleich) */
  list_status?: "gelistet" | "fehlt" | "ausserhalb" | "";
}

export interface PositionEvent {
  at: string;
  user_name: string;
  text: string;
  /** Aus welchem Bereich der Eintrag stammt */
  source: "lizenz" | "bestand";
}

export interface PositionDetail extends Position {
  events: PositionEvent[];
  /** Was der IT-Bestand an der Stelle hat (nur lesen) */
  inventory: { hardware: number; workplaces: number };
  /** Abweichungen zu dieser Stelle in Worten */
  deviation_details: string[];
  /** Dieselben, für den Weg zum Abgleich */
  deviation_keys: string[];
}

export interface PositionUpdate {
  title: string;
  department_id: number | null;
  staff_group: string;
  group_label: string;
  person: { oid: string; name: string; upn: string } | null;
  person_text: string;
  package_ids: number[];
  note: string;
  /** Steht absichtlich nicht in der Personalliste (z. B. Funktionskonto); fehlt: unverändert */
  outside_list?: boolean;
  /** Beim Wechsel der Person: was je Gerät im IT-Bestand passiert */
  devices?: DeviceChoice[];
}

export interface LicensePackage {
  id: number;
  name: string;
  group_name: string;
  planned: number;
  /** Mitglieder der Gruppe in Entra; null, solange nicht gelesen */
  members: number | null;
}

export interface LicenseSum {
  sku_id: string;
  /** Eintrag im Tenant (für den Verlauf); null, wenn die Lizenz dort fehlt */
  license_id: number | null;
  name: string;
  planned: number;
  planned_split: PlannedSplit;
  bought: number | null;
  assigned: number | null;
  free_after_plan: number | null;
  next_lifecycle: string | null;
  /** Leer: gekauft, aber noch kein Paket angelegt */
  packages: LicensePackage[];
}

export interface DepartmentRow {
  /** Leer: Konten ohne Stelle, sie gehören zu keiner Abteilung */
  department: string;
  department_ref: DepartmentRef | null;
  /** Paket → geplante Lizenzen */
  counts: Record<number, number>;
}

export interface Overview {
  fetched_at: string | null;
  /** Alles, was unter „Zu klären“ offen ist */
  todo: number;
  licenses: LicenseSum[];
  departments: DepartmentRow[];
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

export const fetchDepartments = (): Promise<Department[]> => getJson(`${BASE}/departments`);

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
  | "department_id"
  | "group_label"
  | "staff_group"
  | "person_clear"
  | "outside_list";

export interface PositionBulk {
  ids: number[];
  action: "setzen" | "loeschen";
  field?: PositionBulkField;
  /** Paket- bzw. Abteilungs-ID als Text (leer: keine Abteilung), Text des Felds oder bei
   * „outside_list“ „ja“ bzw. „nein“ */
  value?: string;
  /** bei „person_clear“: was je Gerät im IT-Bestand passiert */
  devices?: DeviceChoice[];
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
  | "aus_kontingent"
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
  position: {
    id: number;
    number: string;
    title: string;
    department: string;
    department_ref: DepartmentRef | null;
  } | null;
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
/** Schickt mit, was angekündigt war: Hat sich der Stand geändert, antwortet der Server mit 409. */
export const fixDeviation = (item: Deviation, fix: DeviationFix): Promise<Deviation> =>
  postJson(`${BASE}/deviations/fix`, {
    key: item.key,
    action: fix.action,
    after: fix.after,
    quota_id: item.quota_id,
  });
export const acceptDeviation = (item: Deviation, reason: string): Promise<Deviation> =>
  // `detail`: nur der angezeigte Stand wird so gelassen
  postJson(`${BASE}/deviations/accept`, { key: item.key, detail: item.detail, reason });
export const reopenDeviation = (key: string): Promise<Deviation> =>
  postJson(`${BASE}/deviations/reopen`, { key });

/** Höchstens so viele Abweichungen auf einmal (Server: MAX_ADOPT) */
export const ADOPT_LIMIT = 500;

/** Eine Stelle, deren Plan an die Lizenzgruppen in Entra angepasst würde */
export interface AdoptLine {
  position: {
    id: number;
    number: string;
    title: string;
    department: string;
    department_ref: DepartmentRef | null;
  };
  person_oid: string;
  person_name: string;
  before: string;
  after: string;
  before_ids: number[];
  after_ids: number[];
}

export interface AdoptPreview {
  lines: AdoptLine[];
  /** Was sich nicht übernehmen lässt, mit Grund */
  blocked: { subject: string; reason: string }[];
  /** Geplante Lizenzen vorher und nachher, nur Pakete, bei denen sich etwas ändert */
  licenses: { name: string; before: number; after: number; total: number }[];
  /** Abweichungen, die es inzwischen nicht mehr gibt */
  gone: number;
}

/** Abweichungen als Excel-Datei: alle offenen (bzw. gelassenen) oder die gewählten. */
export const exportDeviations = (accepted: boolean, keys?: string[]): Promise<void> =>
  downloadFile(
    `${BASE}/deviations/export`,
    { keys: keys ?? null, accepted },
    "lizenz-abgleich.xlsx",
  );

/** Vorschau: Gruppen aus Entra für mehrere Stellen übernehmen. `skip`: abgewählte Stellen. */
export const previewAdopt = (keys: string[], skip: number[]): Promise<AdoptPreview> =>
  postJson(`${BASE}/deviations/adopt/preview`, { keys, skip });
/** Schickt mit, was die Vorschau gezeigt hat: Was sich seitdem geändert hat, bleibt unberührt. */
export const applyAdopt = (
  lines: readonly AdoptLine[],
): Promise<{ affected: number; unchanged: number; skipped: number }> =>
  postJson(`${BASE}/deviations/adopt`, {
    items: lines.map((line) => ({
      position_id: line.position.id,
      person_oid: line.person_oid,
      before_ids: line.before_ids,
      after_ids: line.after_ids,
    })),
  });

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

export type CaseKind = "person" | "bezeichnung" | "nicht_in_liste";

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

// --- Vorgänge aus dem Abgleich ----------------------------------------------------------------

export type CaseStatus = "offen" | "erledigt";

export interface LicenseCase {
  id: number;
  kind: CaseKind;
  kind_label: string;
  status: CaseStatus;
  position_id: number;
  number: string;
  department: string;
  department_ref: DepartmentRef | null;
  title: string;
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
export const freeCasePosition = (id: number, devices: DeviceChoice[]): Promise<LicenseCase> =>
  postJson(`${BASE}/cases/${id}/austragen`, { devices });
export const keepCase = (id: number, reason: string): Promise<LicenseCase> =>
  postJson(`${BASE}/cases/${id}/lassen`, { reason });
export interface CaseBulk {
  ids: number[];
  action: CaseBulkAction;
  /** bei „austragen“: was je Gerät der Person passiert */
  devices?: DeviceChoice[];
}
export const previewCaseBulk = (body: CaseBulk): Promise<BulkPreview> =>
  postJson(`${BASE}/cases/bulk/preview`, body, { quiet: true });
export const applyCaseBulk = (body: CaseBulk): Promise<BulkDone> =>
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
  /** In Entra gelöscht: an diesem Tag fällt der Eintrag von selbst weg */
  removed_on?: string | null;
  /** In Entra jetzt Gast statt Mitglied; bleibt, bis jemand entscheidet */
  guest?: boolean;
  hints: string[];
}

/** Wo eine Person schon steht (Stellen und Kontingente), für die Warnung beim Zuordnen. */
export interface PersonPlaces {
  positions: { id: number; name: string }[];
  quotas: { id: number; name: string }[];
}

export const fetchPersonPlaces = (oid: string): Promise<PersonPlaces> =>
  getJson(`${BASE}/people/${encodeURIComponent(oid)}/places`);

export interface Quota {
  id: number;
  department_id: number;
  department_name: string;
  department_ref: DepartmentRef | null;
  name: string;
  package_id: number | null;
  package_name: string | null;
  amount: number;
  note: string;
  sort: number;
  /** Offene Abweichungen zu Personen dieses Kontingents (ohne bewusst so gelassene) */
  issues: number;
  members: QuotaMember[];
}

export interface QuotaUpdate {
  department_id: number;
  name: string;
  package_id: number | null;
  amount: number;
  note: string;
  sort: number;
}

/** Kontingente aller Abteilungen (nach Abteilung sortiert) oder einer */
export const fetchQuotas = (departmentId?: number): Promise<Quota[]> =>
  getJson(`${BASE}/quotas${departmentId ? `?department_id=${departmentId}` : ""}`);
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

/** Kontingente (alle oder einer Abteilung) mit Personen als Excel-Datei. */
export const exportQuotas = (departmentId?: number): Promise<void> =>
  downloadFile(
    `${BASE}/quotas/export${departmentId ? `?department_id=${departmentId}` : ""}`,
    {},
    "kontingente.xlsx",
  );

// --- IT-Bestand -------------------------------------------------------------------------------

export interface InventoryLicense {
  /** „manuell“, „person“ oder „kontingent“; null: keine Verknüpfung */
  /** Lizenz über die Stelle (ihr Lizenz-Teil plant Pakete) oder über ein Kontingent */
  via: "stelle" | "kontingent" | null;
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

export const fetchInventoryLicense = (positionId: number): Promise<InventoryLicense> =>
  getJson(`/api/inventory/positions/${positionId}/license`);
