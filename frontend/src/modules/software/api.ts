import { deleteJson, getJson, postJson, putJson } from "../../api";
import { SOFTWARE_PATH } from "../../navigation";
import type { ContactAddBody, ContactsSource } from "../projects/ProjectContacts";
import type { Contact, PartnerChoice, PersonHit } from "../projects/api";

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
    roleLabel: "Aufgabe (freiwillig)",
    rolePlaceholder: "z. B. fachlich zuständig oder Support",
    partnerNote: "Solange eine Software sie nutzt, lassen sie sich dort nicht löschen.",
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
