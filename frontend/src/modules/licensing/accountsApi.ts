import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";

/** Konten ohne Stelle: Konten in Entra ohne Stelle im Stellenplan und ohne Kontingent. */
const BASE = "/api/licensing/accounts";

export type AccountStatus = "offen" | "faellig" | "eingeordnet";

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  offen: "offen",
  faellig: "erneut prüfen",
  eingeordnet: "eingeordnet",
};

export interface AccountKind {
  id: number;
  name: string;
  /** Namensmuster für Vorschläge (Anmeldename vor dem @ oder Anzeigename) */
  patterns: string[];
  sort: number;
  /** Wie viele Konten diese Art haben */
  used: number;
}

export interface Account {
  id: number;
  oid: string;
  name: string;
  upn: string;
  mail: string;
  enabled: boolean;
  first_seen: string;
  status: AccountStatus;
  /** Lizenzgruppen (Pakete), in denen das Konto in Entra ist */
  packages: string[];
  kind_id: number | null;
  kind_name: string;
  reason: string;
  responsible_oid: string | null;
  responsible_name: string;
  recheck_on: string | null;
  license_wanted: boolean;
  classified_at: string | null;
  classified_by: string;
  classified_by_oid: string | null;
  suggestion: { kind_id: number; kind_name: string } | null;
}

export interface AccountList {
  fetched_at: string | null;
  can_edit: boolean;
  counts: Record<AccountStatus, number>;
  kinds: AccountKind[];
  items: Account[];
}

export interface AccountEvent {
  at: string;
  user_name: string;
  user_oid: string | null;
  text: string;
}

export interface ClassifyBody {
  kind_id: number;
  reason: string;
  responsible_oid: string | null;
  recheck_on: string | null;
  license_wanted: boolean;
}

export interface BulkClassifyBody {
  ids: number[];
  /** Feste Art; null: je Konto den Vorschlag übernehmen */
  kind_id: number | null;
  reason: string;
  license_wanted: boolean;
}

export interface KindBody {
  name: string;
  patterns: string[];
  sort: number;
}

export const fetchAccounts = (): Promise<AccountList> => getJson(BASE);
export const refreshAccounts = (): Promise<AccountList> => postJson(`${BASE}/refresh`);
export const fetchAccountEvents = (id: number): Promise<AccountEvent[]> =>
  getJson(`${BASE}/${id}/events`);
export const classifyAccount = (id: number, body: ClassifyBody): Promise<Account> =>
  putJson(`${BASE}/${id}`, body);
export const reopenAccount = (id: number): Promise<Account> =>
  deleteJson(`${BASE}/${id}/classification`);
export const searchAccountPeople = (
  query: string,
): Promise<{ oid: string; name: string; upn: string }[]> =>
  getJson(`${BASE}/people?q=${encodeURIComponent(query)}`);
export const previewAccountBulk = (body: BulkClassifyBody): Promise<BulkPreview> =>
  postJson(`${BASE}/bulk/preview`, body, { quiet: true });
export const applyAccountBulk = (body: BulkClassifyBody): Promise<BulkDone> =>
  postJson(`${BASE}/bulk/apply`, body);
export const exportAccounts = (ids?: number[]): Promise<void> =>
  downloadFile(`${BASE}/export`, { ids: ids ?? null }, "konten-ohne-stelle.xlsx");

export const fetchAccountKinds = (): Promise<AccountKind[]> => getJson(`${BASE}/kinds`);
export const createAccountKind = (body: KindBody): Promise<AccountKind[]> =>
  postJson(`${BASE}/kinds`, body);
export const updateAccountKind = (id: number, body: KindBody): Promise<AccountKind[]> =>
  putJson(`${BASE}/kinds/${id}`, body);
export const deleteAccountKind = (id: number): Promise<AccountKind[]> =>
  deleteJson(`${BASE}/kinds/${id}`);
