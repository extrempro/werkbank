import type { DepartmentRef } from "../inventory/api";
import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";
import { SOFTWARE_PATH } from "../../navigation";
import type { ContactAddBody, ContactsSource } from "../projects/ProjectContacts";
import { fetchRoles } from "../responsibilities/api";
import {
  rawPost,
  type Contact,
  type Evidence,
  type EvidenceAnalysis,
  type EvidenceSource,
  type EvidenceUpdate,
  type MailPreview,
  type PartnerChoice,
  type PersonHit,
} from "../projects/api";

const BASE = "/api/software";
const QUIET = { quiet: true };

export const SOFTWARE_READER_ROLE = "Software.Reader";
export const SOFTWARE_MANAGER_ROLE = "Software.Manager";
export const SOFTWARE_ROLES = [SOFTWARE_READER_ROLE, SOFTWARE_MANAGER_ROLE];

export type SoftwareStatus = "planung" | "einfuehrung" | "betrieb" | "ausser_betrieb";
export type SoftwareKind = "cloud" | "installiert" | "server" | "sonstiges";
export type BudgetLink = "vertrag" | "posten" | "keine";
export type LicenseModel =
  | "person"
  | "geraet"
  | "gleichzeitig"
  | "server"
  | "unternehmen"
  | "verbrauch"
  | "kostenlos"
  | "oem";
export type Acquisition = "abo" | "kauf" | "test";

export const STATUS_LABELS: Record<SoftwareStatus, string> = {
  planung: "in Planung",
  einfuehrung: "In Einführung",
  betrieb: "in Betrieb",
  ausser_betrieb: "außer Betrieb",
};

export const STATUS_PILLS: Record<SoftwareStatus, string> = {
  planung: "pill pill-neutral",
  einfuehrung: "pill pill-todo",
  betrieb: "pill pill-ok",
  ausser_betrieb: "pill pill-neutral",
};

export const KIND_LABELS: Record<SoftwareKind, string> = {
  cloud: "Cloud-Dienst",
  installiert: "Installiert auf Geräten",
  server: "Auf eigenem Server",
  sonstiges: "Sonstiges",
};

export const MODEL_LABELS: Record<LicenseModel, string> = {
  person: "Pro Person",
  geraet: "Pro Gerät",
  gleichzeitig: "Gleichzeitige Nutzung",
  server: "Pro Server, Kern oder Instanz",
  unternehmen: "Unternehmenslizenz",
  verbrauch: "Nach Verbrauch",
  kostenlos: "Kostenlos oder Open Source",
  oem: "Mitgeliefert (OEM)",
};

/** Einheit der Menge je Modell, z. B. „120 Personen“. */
export const MODEL_UNITS: Record<LicenseModel, string> = {
  person: "Personen",
  geraet: "Geräte",
  gleichzeitig: "Sitzungen",
  server: "Kerne bzw. Instanzen",
  unternehmen: "",
  verbrauch: "",
  kostenlos: "",
  oem: "",
};

export const ACQUISITION_LABELS: Record<Acquisition, string> = {
  abo: "Abo",
  kauf: "Kauf (dauerhaft)",
  test: "Test oder Pilot",
};

export const BUDGET_LABELS: Record<BudgetLink, string> = {
  vertrag: "Vertrag",
  posten: "Budgetposten",
  keine: "Keine Kosten",
};

export interface ContractInfo {
  id: number;
  title: string;
  number: string;
  partner_id: number;
  partner_name: string;
  interval: string;
  yearly_net_cents: number | null;
  yearly_gross_cents: number | null;
  starts_on: string;
  ends_on: string | null;
  term_end: string | null;
  notice_deadline: string | null;
  notice_months: number | null;
  renewal_months: number | null;
  cancelled_to: string | null;
}

export interface ItemInfo {
  id: number;
  number: string;
  name: string;
  net_cents: number;
  amount_cents: number;
  active: boolean;
}

export interface Component {
  id: number;
  name: string;
  keywords: string[];
  quota_ids: number[];
  active: boolean;
  tickets: number;
}

export interface Quota {
  id: number;
  name: string;
  model: LicenseModel;
  acquisition: Acquisition;
  quantity: number | null;
  price_cents: number | null;
  effective_price_cents: number | null;
  price_from_contract: boolean;
  valid_until: string | null;
  note: string;
  assigned: number;
  /** Wer die Nutzerliste führt: von Hand gepflegt oder die Lizenzgruppe */
  leader: "hand" | "gruppe";
  /** Hängt nicht an Personen: „In Benutzung“ als Zahl statt Liste */
  by_number: boolean;
  /** null: noch nicht eingetragen */
  used: number | null;
  used_note: string;
  used_at: string | null;
}

export interface SoftwareSummary {
  id: number;
  name: string;
  description: string;
  kind: SoftwareKind;
  status: SoftwareStatus;
  is_package: boolean;
  partner_name: string;
  components: number;
  quotas: number;
  assigned: number;
  quantity: number | null;
  model: LicenseModel | null;
  acquisition: Acquisition | null;
  budget_link: BudgetLink | null;
  budget_title: string;
  contract_ends_on: string | null;
  notice_deadline: string | null;
  groups: number;
  group_purposes: string[];
  mismatches: number;
  responsible: Contact[];
  retired_on: string | null;
  created_at: string;
}

export interface Software {
  id: number;
  name: string;
  description: string;
  kind: SoftwareKind;
  version: string;
  status: SoftwareStatus;
  is_package: boolean;
  partner: { id: number; name: string } | null;
  keywords: string[];
  vault_url: string;
  customer_number: string;
  note: string;
  entra_app_id: string;
  budget: { link: BudgetLink | null; contract: ContractInfo | null; item: ItemInfo | null };
  components: Component[];
  quotas: Quota[];
  contacts: Contact[];
  counts: {
    tickets: number;
    open_tickets: number;
    doku: number;
    projects: number;
    evidence: number;
    groups: number;
  };
  retired_on: string | null;
  retired_by_oid: string;
  retired_by_name: string;
  replaced_by: { id: number; name: string } | null;
  users_cleared_at: string | null;
  users_cleared_count: number | null;
  can_manage: boolean;
  created_at: string;
  updated_at: string;
}

export interface SoftwareInput {
  name: string;
  description: string;
  kind: SoftwareKind;
  version: string;
  status: Exclude<SoftwareStatus, "ausser_betrieb">;
  partner_id: number | null;
  keywords: string[];
  vault_url: string;
  customer_number: string;
  note: string;
  entra_app_id: string;
}

export interface QuotaInput {
  name: string;
  model: LicenseModel;
  acquisition: Acquisition;
  quantity: number | null;
  price_cents: number | null;
  valid_until: string | null;
  note: string;
}

export interface ComponentInput {
  name: string;
  keywords: string[];
  quota_ids: number[];
  active: boolean;
}

export type SoftwareTab = "uebersicht" | "nutzer" | "tickets" | "nachweise";

export const SOFTWARE_TABS: readonly { id: SoftwareTab; label: string }[] = [
  { id: "uebersicht", label: "Übersicht" },
  { id: "nutzer", label: "Nutzer & Lizenzen" },
  { id: "tickets", label: "Tickets & Projekte" },
  { id: "nachweise", label: "Nachweise" },
];

export function softwarePath(id: number, tab: SoftwareTab = "uebersicht"): string {
  return tab === "uebersicht" ? `${SOFTWARE_PATH}/${id}` : `${SOFTWARE_PATH}/${id}/${tab}`;
}

export function parseSoftwarePath(path: string): { id: number; tab: SoftwareTab } | null {
  if (!path.startsWith(`${SOFTWARE_PATH}/`)) {
    return null;
  }
  const match = /^(\d{1,9})(?:\/([a-z]{1,20}))?$/.exec(path.slice(SOFTWARE_PATH.length + 1));
  if (!match) {
    return null;
  }
  const tab = (match[2] ?? "uebersicht") as SoftwareTab;
  if (!SOFTWARE_TABS.some((entry) => entry.id === tab) || (match[2] && tab === "uebersicht")) {
    return null;
  }
  return { id: Number(match[1]), tab };
}

export function fetchSoftwareList(): Promise<SoftwareSummary[]> {
  return getJson(BASE);
}

export function fetchSoftware(id: number): Promise<Software> {
  return getJson(`${BASE}/${id}`);
}

export function createSoftware(body: SoftwareInput & { is_package: boolean }): Promise<Software> {
  return postJson(BASE, body, QUIET);
}

export function updateSoftware(id: number, body: SoftwareInput): Promise<Software> {
  return putJson(`${BASE}/${id}`, body, QUIET);
}

export function setBudget(
  id: number,
  body: { link: BudgetLink | null; contract_id: number | null; budget_item_id: number | null },
): Promise<Software> {
  return putJson(`${BASE}/${id}/budget`, body, QUIET);
}

export function fetchBudgetChoices(
  query: string,
): Promise<{ contracts: ContractInfo[]; items: ItemInfo[] }> {
  return getJson(`${BASE}/choices/budget?${new URLSearchParams({ q: query }).toString()}`);
}

export function addQuota(id: number, body: QuotaInput): Promise<Software> {
  return postJson(`${BASE}/${id}/quotas`, body, QUIET);
}

export function updateQuota(id: number, quotaId: number, body: QuotaInput): Promise<Software> {
  return putJson(`${BASE}/${id}/quotas/${quotaId}`, body, QUIET);
}

export function removeQuota(id: number, quotaId: number): Promise<Software> {
  return deleteJson(`${BASE}/${id}/quotas/${quotaId}`, QUIET);
}

export function addComponent(id: number, body: ComponentInput): Promise<Software> {
  return postJson(`${BASE}/${id}/components`, body, QUIET);
}

export function updateComponent(
  id: number,
  componentId: number,
  body: ComponentInput,
): Promise<Software> {
  return putJson(`${BASE}/${id}/components/${componentId}`, body, QUIET);
}

export function removeComponent(id: number, componentId: number): Promise<Software> {
  return deleteJson(`${BASE}/${id}/components/${componentId}`, QUIET);
}

export function fetchPartners(): Promise<PartnerChoice[]> {
  return getJson(`${BASE}/choices/partners`);
}

export function searchSoftwarePeople(query: string): Promise<PersonHit[]> {
  return getJson(`${BASE}/choices/people?${new URLSearchParams({ q: query }).toString()}`);
}

/** Ansprechpartner der Software für die gemeinsame Ansicht aus den IT-Projekten. */
export function softwareContactsSource(id: number): ContactsSource {
  return {
    add: (body: ContactAddBody) => postJson(`${BASE}/${id}/contacts`, body, QUIET),
    remove: (contactId: number) => deleteJson(`${BASE}/${id}/contacts/${contactId}`, QUIET),
    partners: fetchPartners,
    people: searchSoftwarePeople,
    dative: "der Software",
    roleLabel: "Rolle",
    rolePlaceholder: "",
    partnerNote: "Solange eine Software sie nutzt, lassen sie sich dort nicht löschen.",
    // Intern in der Regel eine Stelle (wie in den Zuständigkeiten)
    positions: true,
    // Die Ansprechpartner sind die Zuständigkeiten der Software: Rollen aus deren Liste
    roleChoices: () =>
      fetchRoles().then((roles) =>
        roles
          .filter((role) => role.offered && role.for_software)
          .map((role) => ({ id: role.id, name: role.name, allow_external: role.allow_external })),
      ),
  };
}

/** Stichwörter aus einem Eingabefeld: getrennt durch Komma, ohne Leere und Doppelte. */
export function parseKeywords(text: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of text.split(",")) {
    const word = raw.trim();
    const key = word.toLocaleLowerCase("de");
    if (word && !seen.has(key)) {
      seen.add(key);
      result.push(word);
    }
  }
  return result;
}

/** Belegung eines Kontingents, z. B. „118 von 120“; ohne feste Menge nur die Zahl. */
export function usageText(assigned: number, quantity: number | null): string {
  return quantity === null ? `${assigned} eingetragen` : `${assigned} von ${quantity}`;
}

/** Anteil in Prozent oder null ohne feste Menge. */
export function usagePercent(assigned: number, quantity: number | null): number | null {
  if (quantity === null || quantity === 0) {
    return null;
  }
  return Math.round((assigned / quantity) * 100);
}

// --- Nutzer, Gruppen, Abgleich, Kosten ------------------------------------------------------

export type GroupPurpose = "lizenz" | "sso" | "sonstige";

export const PURPOSE_LABELS: Record<GroupPurpose, string> = {
  lizenz: "Lizenzen",
  sso: "Anmeldung (SSO)",
  sonstige: "Sonstige",
};

export interface Group {
  id: number;
  group_oid: string;
  name: string;
  purpose: GroupPurpose;
  quota_id: number | null;
  member_count: number | null;
  synced_at: string | null;
  sync_error: string;
  /** Schon Paket in der M365-Lizenzverwaltung (nur Lizenzgruppen), wie bei der Suche */
  m365_package?: string | null;
}

export type PersonActionKey =
  "in_liste" | "aus_liste" | "verschieben" | "bewusst" | "wieder_oeffnen" | "bestaetigen";

/** Eine Person des Kontingents: aus der Liste, aus der Lizenzgruppe oder aus beiden. */
export interface QuotaPerson {
  oid: string;
  name: string;
  upn: string;
  in_list: boolean;
  /** null: Mit der Gruppe ist gerade nichts vergleichbar */
  in_group: boolean | null;
  groups: string[];
  since: string | null;
  note: string;
  entra_state: "aktiv" | "deaktiviert" | "gast" | "geloescht";
  position: string;
  department: string;
  department_ref: DepartmentRef | null;
  status: "passt" | "offen" | "bewusst" | "ungeprueft";
  issues: {
    kind: "nur_liste" | "nur_gruppe" | "deaktiviert" | "gast" | "zugang" | "abgang";
    label: string;
  }[];
  reason: string;
  decided_by_oid: string;
  decided_by_name: string;
  decided_at: string | null;
  actions: { key: PersonActionKey; label: string; result: string }[];
}

export interface QuotaPersons {
  quota_id: number;
  leader: Quota["leader"];
  /** Seit wann die Gruppe leer ist, obwohl noch Personen in der Liste stehen */
  empty_since: string | null;
  compare: "abgeglichen" | "keine_gruppe" | "fehler";
  groups: string[];
  failed_groups: string[];
  synced_at: string | null;
  items: QuotaPerson[];
}

/** Eintrag im Verlauf der Nutzerliste; ohne `oid` betrifft er das ganze Kontingent. */
export interface PersonChange {
  id: number;
  oid: string;
  name: string;
  at: string;
  kind:
    | "zugang"
    | "abgang"
    | "verschoben_hin"
    | "verschoben_weg"
    | "bewusst"
    | "wieder_offen"
    | "folgt_gruppe"
    | "von_hand"
    | "zahl";
  source: "hand" | "gruppe" | "umstellung" | "entra";
  detail: string;
  by_oid: string;
  by_name: string;
  pending: boolean;
  confirmed_at: string | null;
  confirmed_by_oid: string;
  confirmed_by_name: string;
}

export interface LeaderPreview {
  come: number;
  go: number;
  kept: number;
  come_names: string[];
  go_names: string[];
  note: string;
  warning: string;
  synced_at: string | null;
}

export interface PersonDecision {
  action: PersonActionKey;
  reason?: string;
  target_quota_id?: number;
}

export interface Costs {
  quotas: { id: number; name: string; price_cents: number | null }[];
  rows: {
    department: string;
    department_ref: DepartmentRef | null;
    counts: number[];
    cents: number;
  }[];
  free: {
    department: string;
    department_ref: DepartmentRef | null;
    counts: number[];
    cents: number;
  } | null;
  total_cents: number;
  missing_price: string[];
}

export function fetchGroups(id: number): Promise<Group[]> {
  return getJson(`${BASE}/${id}/groups`);
}

export interface GroupHit {
  oid: string;
  name: string;
  /** Schon Paket in der M365-Lizenzverwaltung: Name, leer ohne Leserecht dort; null: nein */
  m365_package?: string | null;
}

export function searchGroups(query: string): Promise<GroupHit[]> {
  return getJson(`${BASE}/choices/groups?${new URLSearchParams({ q: query }).toString()}`);
}

export function addGroup(
  id: number,
  body: { group_oid: string; purpose: GroupPurpose; quota_id: number | null },
): Promise<Group[]> {
  return postJson(`${BASE}/${id}/groups`, body, QUIET);
}

export function removeGroup(id: number, groupId: number): Promise<Group[]> {
  return deleteJson(`${BASE}/${id}/groups/${groupId}`, QUIET);
}

export function syncSoftware(id: number): Promise<Group[]> {
  return postJson(`${BASE}/${id}/sync`, undefined, QUIET);
}

function personsUrl(id: number, quotaId: number): string {
  return `${BASE}/${id}/quotas/${quotaId}/persons`;
}

export function fetchPersons(id: number, quotaId: number): Promise<QuotaPersons> {
  return getJson(personsUrl(id, quotaId));
}

export function addPersons(
  id: number,
  quotaId: number,
  body: { people: { oid: string; name: string; upn: string }[]; note: string },
): Promise<BulkDone> {
  return postJson(personsUrl(id, quotaId), body, QUIET);
}

export function updatePerson(
  id: number,
  quotaId: number,
  oid: string,
  body: { since: string | null; note: string },
): Promise<BulkDone> {
  return putJson(`${personsUrl(id, quotaId)}/${oid}`, body, QUIET);
}

export function decidePerson(
  id: number,
  quotaId: number,
  oid: string,
  decision: PersonDecision,
): Promise<BulkDone> {
  return postJson(`${personsUrl(id, quotaId)}/decide`, { oid, ...decision }, QUIET);
}

export type PersonBulk = PersonDecision & { ids: string[] };

export function previewPersons(
  id: number,
  quotaId: number,
  { ids, ...decision }: PersonBulk,
): Promise<BulkPreview> {
  return postJson(`${personsUrl(id, quotaId)}/bulk/preview`, { oids: ids, ...decision }, QUIET);
}

export function applyPersons(
  id: number,
  quotaId: number,
  { ids, ...decision }: PersonBulk,
): Promise<BulkDone> {
  return postJson(`${personsUrl(id, quotaId)}/bulk/apply`, { oids: ids, ...decision }, QUIET);
}

export function fetchChanges(
  id: number,
  quotaId: number,
  { oid, offset = 0 }: { oid?: string | undefined; offset?: number },
): Promise<{ total: number; items: PersonChange[] }> {
  const query = new URLSearchParams();
  if (oid) {
    query.set("oid", oid);
  }
  if (offset > 0) {
    query.set("offset", String(offset));
  }
  const text = query.toString();
  return getJson(`${BASE}/${id}/quotas/${quotaId}/history${text ? `?${text}` : ""}`);
}

export function fetchLeaderPreview(id: number, quotaId: number): Promise<LeaderPreview> {
  return getJson(`${BASE}/${id}/quotas/${quotaId}/leader/preview`);
}

export function setLeader(
  id: number,
  quotaId: number,
  body: { leader: Quota["leader"]; come?: number; go?: number },
): Promise<{ leader: Quota["leader"] }> {
  return putJson(`${BASE}/${id}/quotas/${quotaId}/leader`, body, QUIET);
}

/** „In Benutzung“ bei Lizenzen, die nicht an Personen hängen. */
export function setUsed(
  id: number,
  quotaId: number,
  body: { used: number | null; note: string },
): Promise<{ used: number | null; note: string }> {
  return putJson(`${BASE}/${id}/quotas/${quotaId}/used`, body, QUIET);
}

/** „Gruppe ist wirklich leer“: leert die Liste, die der Abgleich stehen ließ. */
export function acceptEmptyGroup(
  id: number,
  quotaId: number,
): Promise<{ leader: Quota["leader"] }> {
  return postJson(`${BASE}/${id}/quotas/${quotaId}/leader/empty`, {}, QUIET);
}

/** Excel-Datei mit allen oder den genannten Personen des Kontingents. */
export function exportPersons(id: number, quotaId: number, oids?: string[]): Promise<void> {
  return downloadFile(`${personsUrl(id, quotaId)}/export`, { oids: oids ?? null }, "personen.xlsx");
}

export function fetchCosts(id: number): Promise<Costs> {
  return getJson(`${BASE}/${id}/costs`);
}

export function costsExportUrl(id: number): string {
  return `${BASE}/${id}/costs/export`;
}

export const LIST_EXPORT_URL = `${BASE}/export`;

// --- Tickets, Projekte, Lebenszyklus --------------------------------------------------------

export interface TicketSuggestion {
  software_id: number;
  name: string;
  component_id: number | null;
  component_name: string;
  reasons: { word: string; kind: "name" | "stichwort" }[];
}

export interface TicketLinked {
  id: number;
  software_id: number;
  name: string;
  is_package: boolean;
  status: SoftwareStatus;
  component_id: number | null;
  component_name: string;
  created_by_name: string;
  created_at: string;
  details: {
    assigned: number;
    quantity: number | null;
    reporter_in_list: boolean;
    support: { name: string; email: string; phone: string; url: string; partner: string }[];
    responsible: { oid: string | null; name: string; role: string }[];
  } | null;
}

export interface TicketSoftware {
  can_edit: boolean;
  can_read_software: boolean;
  linked: TicketLinked[];
  suggestions: TicketSuggestion[];
  choices: {
    software_id: number;
    component_id: number | null;
    name: string;
    component_name: string;
  }[];
}

export function fetchTicketSoftware(number: number): Promise<TicketSoftware> {
  return getJson(`${BASE}/tickets/${number}`);
}

export function linkTicket(
  number: number,
  body: { software_id: number; component_id: number | null },
): Promise<TicketSoftware> {
  return postJson(`${BASE}/tickets/${number}/links`, body, QUIET);
}

export function unlinkTicket(number: number, softwareId: number): Promise<TicketSoftware> {
  return deleteJson(`${BASE}/tickets/${number}/links/${softwareId}`, QUIET);
}

export function dismissSuggestion(number: number, softwareId: number): Promise<TicketSoftware> {
  return postJson(`${BASE}/tickets/${number}/dismiss/${softwareId}`, undefined, QUIET);
}

export interface SoftwareTicket {
  number: number;
  subject: string;
  status: string;
  open: boolean;
  component_name: string;
  updated_at: string;
}

export function fetchSoftwareTickets(
  id: number,
): Promise<{ items: SoftwareTicket[]; hidden: number }> {
  return getJson(`${BASE}/${id}/tickets`);
}

export type ProjectLinkKind = "einfuehrung" | "abloesung" | "aenderung";

export const PROJECT_LINK_LABELS: Record<ProjectLinkKind, string> = {
  einfuehrung: "Einführung",
  abloesung: "Ablösung",
  aenderung: "Änderung",
};

export interface SoftwareProject {
  id: number;
  project_id: number;
  name: string;
  status: string;
  starts_on: string | null;
  ends_on: string | null;
  kind: ProjectLinkKind;
}

export function fetchSoftwareProjects(id: number): Promise<SoftwareProject[]> {
  return getJson(`${BASE}/${id}/projects`);
}

export interface ProjectSoftwareItem {
  id: number;
  software_id: number;
  name: string;
  kind: ProjectLinkKind;
  status: SoftwareStatus;
  replaced_by: { id: number; name: string } | null;
  details: {
    partner: string;
    kind: SoftwareKind;
    quotas: { name: string; assigned: number; quantity: number | null }[];
    contract: {
      title: string;
      term_end: string | null;
      notice_deadline: string | null;
      yearly_net_cents: number | null;
    } | null;
    contacts: {
      id: number;
      kind: string;
      name: string;
      oid: string | null;
      /** Nummer und Name, wenn eine Stelle zuständig ist */
      position: string;
      partner: string;
      email: string;
    }[];
    open_tickets: number;
    groups: number;
  } | null;
}

export interface ProjectSoftware {
  can_edit: boolean;
  can_read_software: boolean;
  items: ProjectSoftwareItem[];
  choices: { id: number; name: string; status: SoftwareStatus }[];
}

export function fetchProjectSoftware(projectId: number): Promise<ProjectSoftware> {
  return getJson(`${BASE}/projects/${projectId}`);
}

export function linkProject(
  projectId: number,
  body: { software_id: number; kind: ProjectLinkKind; replaced_by_id: number | null },
): Promise<ProjectSoftware> {
  return postJson(`${BASE}/projects/${projectId}/links`, body, QUIET);
}

export function unlinkProject(projectId: number, linkId: number): Promise<ProjectSoftware> {
  return deleteJson(`${BASE}/projects/${projectId}/links/${linkId}`, QUIET);
}

export interface Proposal {
  link_id: number;
  software_id: number;
  name: string;
  action: "in_betrieb" | "ausser_betrieb";
  replaced_by: { id: number; name: string } | null;
  open_points: string[];
}

export function fetchProposals(
  projectId: number,
): Promise<{ can_apply: boolean; items: Proposal[] }> {
  return getJson(`${BASE}/projects/${projectId}/proposals`);
}

export function applyProposals(
  projectId: number,
  body: { accept: number[]; decline: number[] },
): Promise<{ can_apply: boolean; items: Proposal[] }> {
  return postJson(`${BASE}/projects/${projectId}/proposals`, body, QUIET);
}

export function retireSoftware(
  id: number,
  body: { replaced_by_id: number | null; retired_on: string | null },
): Promise<Software> {
  return postJson(`${BASE}/${id}/retire`, body, QUIET);
}

export function reactivateSoftware(id: number): Promise<Software> {
  return postJson(`${BASE}/${id}/reactivate`, undefined, QUIET);
}

export interface RetireCheck {
  open_points: string[];
  delete_blockers: string[];
}

export function fetchRetireCheck(id: number): Promise<RetireCheck> {
  return getJson(`${BASE}/${id}/retire-check`);
}

export function deleteSoftware(id: number): Promise<{ deleted: boolean }> {
  return deleteJson(`${BASE}/${id}`, QUIET);
}

/** Tag, an dem die Nutzerlisten geleert werden: 12 Monate nach dem Außer-Betrieb-Nehmen. */
export function clearDay(retiredOn: string): string {
  const [year, month, day] = retiredOn.split("-").map(Number);
  return `${String(year! + 1)}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export interface Credential {
  id: number;
  owner_name: string;
  owner_kind: "app" | "sso" | string;
  kind: "zertifikat" | "secret" | string;
  name: string;
  expires_at: string | null;
  days_left: number | null;
  level: "abgelaufen" | "dringend" | "warnung" | "hinweis" | "ok" | string;
}

export function fetchCredentials(
  id: number,
): Promise<{ app_id: string; can_open: boolean; items: Credential[] }> {
  return getJson(`${BASE}/${id}/credentials`);
}

export const SOFTWARE_EVIDENCE_KINDS: Record<string, string> = {
  lizenz: "Lizenznachweis",
  vertrag: "Vertrag & AV",
  angebot: "Angebot",
  beauftragung: "Beauftragung",
  mail: "Mail",
  kuendigung: "Kündigung",
  sonstiges: "Sonstiges",
};

const SOFTWARE_EVIDENCE_PILLS: Record<string, string> = {
  lizenz: "pill pill-ok",
  vertrag: "pill pill-info",
  angebot: "pill pill-neutral",
  beauftragung: "pill pill-ok",
  mail: "pill pill-neutral",
  kuendigung: "pill pill-todo",
  sonstiges: "pill pill-neutral",
};

export function uploadSoftwareEvidence(
  id: number,
  file: File,
  info: EvidenceUpdate,
): Promise<Evidence[]> {
  return rawPost(`${BASE}/${id}/evidence`, file, {
    "X-Nachweis": encodeURIComponent(JSON.stringify(info)),
  });
}

export function softwareEvidenceSource(id: number): EvidenceSource {
  return {
    kinds: SOFTWARE_EVIDENCE_KINDS,
    pills: SOFTWARE_EVIDENCE_PILLS,
    defaultKind: "lizenz",
    emptyHint: "Lade unten Lizenznachweise, den AV-Vertrag, Angebote oder wichtige Mails hoch.",
    caption: "Nachweise der Software",
    storageKey: "werkbank-software-nachweise-ansicht",
    list: () => getJson<Evidence[]>(`${BASE}/${id}/evidence`),
    fileUrl: (evidenceId, view = false) =>
      `${BASE}/${id}/evidence/${evidenceId}/file${view ? "?view=true" : ""}`,
    mail: (evidenceId) => getJson<MailPreview>(`${BASE}/${id}/evidence/${evidenceId}/mail`),
    update: (evidenceId, update) =>
      putJson<Evidence[]>(`${BASE}/${id}/evidence/${evidenceId}`, update, QUIET),
    remove: (evidenceId) => deleteJson<Evidence[]>(`${BASE}/${id}/evidence/${evidenceId}`, QUIET),
    analyze: (file) => rawPost<EvidenceAnalysis>(`${BASE}/${id}/evidence/analyze`, file, {}),
    upload: (file, info) => uploadSoftwareEvidence(id, file, info),
    partners: fetchPartners,
  };
}

/** Vergeben bzw. in Benutzung, je nachdem, wie das Kontingent zählt */
export function quotaUsage(quota: Quota): string {
  if (!quota.by_number) {
    return usageText(quota.assigned, quota.quantity);
  }
  if (quota.used === null) {
    return quota.quantity === null ? "nicht eingetragen" : `${quota.quantity}, Nutzung offen`;
  }
  return quota.quantity === null
    ? `${quota.used} in Benutzung`
    : `${quota.used} von ${quota.quantity}`;
}
