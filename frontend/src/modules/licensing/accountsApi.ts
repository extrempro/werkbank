import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";
import type { PositionChoice, PositionRef } from "../responsibilities/api";

/** Konten ohne Stelle: Konten in Entra ohne Stelle im Stellenplan und ohne Kontingent. */
const BASE = "/api/licensing/accounts";

export type AccountStatus = "offen" | "faellig" | "lizenz" | "eingeordnet";

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  offen: "offen",
  faellig: "erneut prüfen",
  lizenz: "Lizenz prüfen",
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
  /** Zuständige Stelle */
  responsible: PositionRef | null;
  /** Person direkt: Einträge von vor 0.486.0, bis jemand eine Stelle wählt */
  responsible_oid: string | null;
  responsible_name: string;
  recheck_on: string | null;
  license_wanted: boolean;
  /** Gewolltes Paket; ohne Paket bei `license_wanted` ist es noch zu wählen (Altbestand) */
  license_package_id: number | null;
  license_package_name: string;
  /** Was an der Lizenz eines eingeordneten Kontos nicht passt; leer, wenn alles stimmt */
  license_issue: "" | "ungewollt" | "fehlt" | "paket_offen";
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
  packages: { id: number; name: string }[];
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
  responsible_position_id: number | null;
  /** Nur um die schon eingetragene Person zu behalten */
  responsible_oid: string | null;
  recheck_on: string | null;
  /** Gewolltes Paket; null: keine Lizenz */
  license_package_id: number | null;
  /** `classified_at` beim Öffnen: Hat inzwischen jemand anders eingeordnet, lehnt der Server ab */
  seen: string | null;
}

export interface BulkClassifyBody {
  ids: number[];
  /** Feste Art; null: je Konto den Vorschlag übernehmen */
  kind_id: number | null;
  reason: string;
  license_package_id: number | null;
  /** Für alle gleich; null: je Konto bleibt, was dort steht */
  responsible_position_id: number | null;
  recheck_on: string | null;
  /** `classified_at` je Konto; inzwischen geänderte überspringt der Server */
  seen: Record<number, string | null>;
  /** Angezeigter Vorschlag je offenem Konto (Art); passt er nicht mehr, überspringt der Server */
  suggested: Record<number, number | null>;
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
export const reopenAccount = (id: number, seen: string | null): Promise<Account> =>
  deleteJson(`${BASE}/${id}/classification${seen ? `?seen=${encodeURIComponent(seen)}` : ""}`);
export const searchAccountPositions = (query: string): Promise<PositionChoice[]> =>
  getJson(`${BASE}/choices/positions?q=${encodeURIComponent(query)}`);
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
