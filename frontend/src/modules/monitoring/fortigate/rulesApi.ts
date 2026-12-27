import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../../api";
import type { BulkDone, BulkPreview } from "../../../components/Bulk";

/* FortiGate › Regelwerk: eigene Vorgaben für Policies, offene Punkte und die Verwaltung dazu. */

const BASE = "/api/monitoring/fortigate/rules";
const ADMIN = "/api/admin/settings/fortigate/rulebook";

export interface RulePerson {
  oid: string;
  name: string;
}

/** Was der Server zu einer Policy sagt: jetzt zu tun, Altbestand oder bewusst so gelassen. */
export type RuleStatus = "jetzt" | "altbestand" | "gelassen";

export interface RuleEntry {
  /** „Geräte-ID:Policy-ID“; Policy 0 steht für das Gerät selbst */
  key: string;
  /** Fassung, die die Liste zeigt; „Bewusst so lassen“ gilt nur für sie */
  version: string;
  device: string;
  template: string;
  policy_id: number | null;
  title: string;
  group: string;
  status: RuleStatus;
  why: "review" | "geaendert" | "altbestand";
  issues: { code: string; title: string; actual: string; target: string }[];
  since: string | null;
  changed_at: string | null;
  owner: RulePerson | null;
  due_on: string | null;
  kept: { reason: string; until: string | null; at: string; by: RulePerson | null } | null;
  /** Befehle zum Kopieren; leer, wenn nichts sicher vorzuschlagen ist */
  suggestion: string;
  link: string;
  history: { at: string; by: RulePerson | null; text: string }[];
}

export interface RuleInfo {
  code: string;
  title: string;
  description: string;
}

export interface RuleOverview {
  configured: boolean;
  separate_legacy: boolean;
  devices: {
    name: string;
    template: string;
    policies: number;
    fine: number;
    data_at: string | null;
  }[];
  without_template: string[];
  rules: RuleInfo[];
  rows: RuleEntry[];
  can_edit: boolean;
  /** Eigene Objekt-ID, für „mir zugewiesen“ */
  me: string;
}

export type KeepMonths = 0 | 6 | 12;

export interface RulesBulk {
  keys: string[];
  field: "owner" | "due" | "keep";
  value: string;
  months: KeepMonths;
  /** Nur für „keep“: gesehene Fassung je Eintrag */
  versions?: Record<string, string>;
}

const entryUrl = (key: string) => `${BASE}/entries/${encodeURIComponent(key)}`;

export function fetchRules(): Promise<RuleOverview> {
  return getJson<RuleOverview>(BASE);
}

export function fetchRulePeople(): Promise<RulePerson[]> {
  return getJson<RulePerson[]>(`${BASE}/people`);
}

export function assignRuleEntry(key: string, owner: string, due: string): Promise<unknown> {
  return putJson(entryUrl(key), { owner_oid: owner, due_on: due || null });
}

export function keepRuleEntry(
  { key, version }: RuleEntry,
  reason: string,
  months: KeepMonths,
): Promise<unknown> {
  return postJson(`${entryUrl(key)}/keep`, { reason, months, version });
}

export function reopenRuleEntry(key: string): Promise<unknown> {
  return deleteJson(`${entryUrl(key)}/keep`);
}

export function previewRulesBulk(body: RulesBulk): Promise<BulkPreview> {
  return postJson<BulkPreview>(`${BASE}/bulk/preview`, body);
}

export function applyRulesBulk(body: RulesBulk): Promise<BulkDone> {
  return postJson<BulkDone>(`${BASE}/bulk/apply`, body);
}

export function exportRules(keys: string[]): Promise<void> {
  return downloadFile(`${BASE}/export.xlsx`, { keys }, "fortigate-regelwerk.xlsx");
}

// --- Verwaltung ---------------------------------------------------------------------------

export type GroupKind = "verbot" | "fein" | "durchleitung" | "gemischt";

export interface RuleGroup {
  name: string;
  kind: GroupKind;
  any_allowed: boolean;
  loopback_allowed: boolean;
  nat_allowed: boolean;
  closing: boolean;
  profiles: string[];
}

export interface RuleTemplate {
  name: string;
  groups: RuleGroup[];
  forbidden: { source: string; target: string }[];
}

export interface RulePrefixes {
  host: string;
  network: string;
  range: string;
  fqdn: string;
  address_group: string;
  service: string;
  service_group: string;
  builtin_services_allowed: boolean;
}

export interface Rulebook {
  format: string;
  version: number;
  disabled: string[];
  separate_legacy: boolean;
  naming: {
    max_length: number;
    sources: string[];
    suffixes: string[];
    deny_suffix: string;
    transit_suffix: string;
    temporary_prefix: string;
  };
  prefixes: RulePrefixes;
  description: {
    required: string[];
    review_field: string;
    expiry_field: string;
    permanent: string;
    profile_reason_field: string;
    transit_field: string;
  };
  templates: RuleTemplate[];
}

export interface RulebookSettings {
  book: Rulebook;
  /** Geladener Stand; wer speichert, nennt ihn */
  version: string;
  saved: boolean;
  devices: { id: number; name: string; enabled: boolean; template: string }[];
  rules: RuleInfo[];
  profiles: Record<string, string>;
}

export interface RulebookPreview {
  /** Geprüfte Vorgaben, vollständig */
  book: Rulebook;
  policies: number;
  open: number;
}

export type DeviceTemplates = Record<string, string>;

export function fetchRulebook(): Promise<RulebookSettings> {
  return getJson<RulebookSettings>(ADMIN);
}

/** `book` darf ungeprüft sein (eingelesene Datei): Der Server prüft und nennt, was nicht passt. */
export function previewRulebook(book: unknown, devices: DeviceTemplates): Promise<RulebookPreview> {
  return postJson<RulebookPreview>(`${ADMIN}/preview`, { book, devices });
}

export function saveRulebook(
  book: Rulebook,
  devices: DeviceTemplates,
  version: string,
): Promise<RulebookSettings> {
  return putJson<RulebookSettings>(ADMIN, { book, devices, version });
}
