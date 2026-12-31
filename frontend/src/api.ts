import type { Branding } from "./branding";

export interface Me {
  user_id?: string;
  display_name: string;
  email: string | null;
  roles: string[];
  authenticated_at: string;
  session_expires_at?: string;
  /** Adresse des Profilbilds aus Entra, falls vorhanden. */
  avatar_url?: string | null;
  /** Version der laufenden Werkbank. */
  version?: string;
  /** Release Notes („Neuigkeiten“, „Was ist neu“) eingeschaltet; fehlt: ja. */
  release_notes?: boolean;
  /** Eigenes Farbtheme; null: Standard der Verwaltung */
  color_theme?: string | null;
}

/** Angemeldete Person laden. `null` bedeutet: nicht angemeldet. */
export async function fetchMe(): Promise<Me | null> {
  const response = await fetch("/api/me", {
    credentials: "same-origin",
    headers: { Accept: "application/json" },
  });
  if (response.status === 401) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Unerwartete Antwort: ${response.status}`);
  }
  return (await response.json()) as Me;
}

export class ApiError extends Error {
  readonly status: number;
  /** Der Server verlangt eine erneute Anmeldung (Verwaltung, siehe spec.md 6.1). */
  readonly stepUpRequired: boolean;

  /** Fehlertext des Servers, falls er einen mitgeschickt hat. */
  readonly detail: string | null;

  constructor(status: number, stepUpRequired = false, detail: string | null = null) {
    super(`Unerwartete Antwort: ${status}`);
    this.status = status;
    this.stepUpRequired = stepUpRequired;
    this.detail = detail;
  }
}

/** Adresse für die Anmeldung, danach zurück zur angegebenen Seite. */
export function loginUrl(returnTo: string): string {
  return returnTo === "/"
    ? "/auth/login"
    : `/auth/login?${new URLSearchParams({ return_to: returnTo }).toString()}`;
}

/**
 * Fehlertext für Formulare. Bei zu alter Anmeldung verweist er auf den Hinweis oben auf der
 * Seite, der die erneute Anmeldung anbietet.
 */
export function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status === 401) {
    return "Du bist nicht mehr angemeldet.";
  }
  if (error instanceof ApiError && error.stepUpRequired) {
    return "Nicht gespeichert: Für diese Änderung ist eine frische Anmeldung nötig. Oben auf der Seite kannst du dich erneut anmelden.";
  }
  return (error instanceof ApiError ? error.detail : null) ?? fallback;
}

/** Adresse für die erneute Anmeldung, danach zurück zur angegebenen Seite. */
export function stepUpLoginUrl(returnTo: string): string {
  const params = new URLSearchParams({ step_up: "true", return_to: returnTo });
  return `/auth/login?${params.toString()}`;
}

/**
 * Meldungen zur Anmeldung, auf die die ganze Oberfläche reagiert:
 * „abgemeldet“ (Sitzung abgelaufen), „anmeldung-zu-alt“ (eine Änderung braucht eine frische
 * Anmeldung) und „anmeldung-zu-alt-laden“ (schon das Laden oder ein Export braucht sie).
 * So muss nicht jede Seite selbst darauf achten.
 */
export type AuthProblem = "abgemeldet" | "anmeldung-zu-alt" | "anmeldung-zu-alt-laden";
export const AUTH_EVENT = "werkbank:anmeldung";

export function reportAuthProblem(problem: AuthProblem): void {
  window.dispatchEvent(new CustomEvent<AuthProblem>(AUTH_EVENT, { detail: problem }));
}

function stepUpRequired(response: Response): boolean {
  return response.headers.get("X-Werkbank-Step-Up") === "required";
}

export async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    credentials: "same-origin",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    const stepUp = stepUpRequired(response);
    if (response.status === 401) {
      reportAuthProblem("abgemeldet");
    } else if (stepUp) {
      reportAuthProblem("anmeldung-zu-alt-laden");
    }
    throw new ApiError(response.status, stepUp, await errorDetail(response));
  }
  return (await response.json()) as T;
}

async function errorDetail(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "detail" in body) {
      const detail = (body as { detail: unknown }).detail;
      return typeof detail === "string" ? detail : null;
    }
  } catch {
    // Antwort ohne JSON: kein Fehlertext
  }
  return null;
}

/** Ereignis nach jeder Änderung: Zähler in Navigation und Kopfzeile laden die Aufgaben neu. */
export const TASKS_CHANGED = "werkbank:aufgaben-geaendert";

export function notifyTasksChanged(): void {
  window.dispatchEvent(new Event(TASKS_CHANGED));
}

/** quiet: Änderung betrifft keine Aufgaben (z. B. Favoriten); Zähler nicht neu laden. */
export interface SendOptions {
  quiet?: boolean;
}

// Zeichen, die die Schreibrichtung ändern. Sie hängen oft unbemerkt an kopierten Texten und
// könnten die Anzeige verfälschen; der Server lehnt sie ab (core/hidden_chars.py).
const DIRECTION = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Anfrage als JSON, ohne unsichtbare Zeichen der Schreibrichtung. */
export function jsonBody(body: unknown): string {
  return JSON.stringify(body ?? {}).replace(DIRECTION, "");
}

async function sendJson<T>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
  options: SendOptions = {},
): Promise<T> {
  const response = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: jsonBody(body),
  });
  if (!response.ok) {
    const stepUp = stepUpRequired(response);
    if (response.status === 401) {
      reportAuthProblem("abgemeldet");
    } else if (stepUp) {
      reportAuthProblem("anmeldung-zu-alt");
    }
    throw new ApiError(response.status, stepUp, await errorDetail(response));
  }
  const result = (await response.json()) as T;
  if (!options.quiet) {
    notifyTasksChanged();
  }
  return result;
}

/** Datei vom Server holen (z. B. Excel-Export per POST) und im Browser speichern. */
export async function downloadFile(url: string, body: unknown, filename: string): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: jsonBody(body),
  });
  if (!response.ok) {
    const stepUp = stepUpRequired(response);
    if (response.status === 401) {
      reportAuthProblem("abgemeldet");
    } else if (stepUp) {
      reportAuthProblem("anmeldung-zu-alt-laden");
    }
    throw new ApiError(response.status, stepUp, await errorDetail(response));
  }
  const blob = await response.blob();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** Verändernde Anfrage mit JSON-Inhalt. */
export function postJson<T>(url: string, body?: unknown, options?: SendOptions): Promise<T> {
  return sendJson("POST", url, body, options);
}

export function putJson<T>(url: string, body?: unknown, options?: SendOptions): Promise<T> {
  return sendJson("PUT", url, body, options);
}

export function patchJson<T>(url: string, body?: unknown): Promise<T> {
  return sendJson("PATCH", url, body);
}

export function deleteJson<T>(url: string, options?: SendOptions): Promise<T> {
  return sendJson("DELETE", url, undefined, options);
}

/** Einordnung auf der Startseite: Termin, dir zugewiesen, zum Abarbeiten. */
export type TaskGroup = "frist" | "dich" | "stapel";

/** Ein einzelner Eintrag hinter einer Aufgabe */
export interface TaskEntry {
  title: string;
  link: string;
  /** Tag, an dem es fällig ist (JJJJ-MM-TT) */
  due: string | null;
  note: string | null;
  /** Kurzes Kennzeichen, z. B. „Hoch“ */
  badge: string | null;
}

export interface Task {
  /** Bereich wie im Menü, z. B. „Microsoft 365“ */
  module: string;
  /** Unterbereich, z. B. „Lizenzverwaltung“ */
  area?: string | null;
  title: string;
  subtitle: string | null;
  link: string;
  count: number;
  /** Ältere Antworten ohne Angabe gelten als „stapel“. */
  group?: TaskGroup;
  /** Die Einträge einzeln (höchstens 20); fehlt oder leer: nur die Zahl */
  entries?: TaskEntry[];
}

/** Aufgaben der angemeldeten Person. Bei einem Fehler oder unerwarteter Antwort: keine. */
export async function fetchTasks(): Promise<Task[]> {
  try {
    const data = await getJson<{ tasks?: unknown }>("/api/tasks");
    return Array.isArray(data.tasks) ? (data.tasks as Task[]) : [];
  } catch {
    return [];
  }
}

export interface AuditEntry {
  id: number;
  occurred_at: string;
  user: string | null;
  /** Objekt-ID der Person (Avatar und Profil) */
  user_oid?: string | null;
  module: string;
  action: string;
  object_type: string | null;
  object_id: string | null;
  result: string;
  /** Gekürzte IP-Adresse des Absenders (Netz, nicht das einzelne Gerät). */
  origin: string | null;
  details: Record<string, unknown> | null;
}

export interface AuditFilter {
  module: string;
  action: string;
  since: string;
  until: string;
}

export function auditQuery(filter: AuditFilter, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filter, ...extra })) {
    if (value) {
      params.set(key, value);
    }
  }
  return params.toString();
}

export function fetchAudit(
  filter: AuditFilter,
  offset: number,
  view: { sort: string; group: string } = { sort: "", group: "" },
): Promise<{
  entries: AuditEntry[];
  has_more: boolean;
  groups?: { key: string; count: number }[];
}> {
  return getJson(
    `/api/audit?${auditQuery(filter, { offset: String(offset), limit: "50", ...view })}`,
  );
}

const dateTime = new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "medium" });

export function formatDateTime(iso: string | null): string {
  return iso ? dateTime.format(new Date(iso)) : "–";
}

export interface SearchHit {
  module: string;
  kind: string;
  title: string;
  subtitle: string | null;
  link: string;
}

export interface SearchResult {
  query: string;
  hits: SearchHit[];
  /** Arten, von denen es mehr Treffer gibt als mitgeschickt */
  more?: { module: string; kind: string }[];
  /** Ein Bereich hat nicht geantwortet; seine Treffer fehlen */
  incomplete?: boolean;
}

/** Suche über alle Module. Der Server liefert nur, was die Person sehen darf. */
export function searchAll(query: string): Promise<SearchResult> {
  return getJson(`/api/search?${new URLSearchParams({ q: query }).toString()}`);
}

export interface SmtpSettings {
  host: string;
  port: number;
  security: "starttls" | "tls" | "none";
  username: string;
  sender_address: string;
  sender_name: string;
  password_set: boolean;
  password_storage_available: boolean;
}

/** Art der Schnittstelle: OpenAI-kompatibel oder Anthropic (Messages-API). */
export type AiProvider = "openai" | "anthropic";

export interface AiSettings {
  /** Beschreibungen für Einstellungen der M365-Konfiguration */
  enabled: boolean;
  /** Vorschläge für Rollout-Phasen und Steckbrief in Evergreen */
  evergreen: boolean;
  provider: AiProvider;
  base_url: string;
  model: string;
  texts_per_hour: number;
  texts_per_hour_min: number;
  texts_per_hour_max: number;
  api_key_set: boolean;
  key_storage_available: boolean;
}

export interface AiUpdate {
  enabled: boolean;
  evergreen: boolean;
  provider: AiProvider;
  base_url: string;
  model: string;
  texts_per_hour: number;
  /** Weglassen: Schlüssel bleibt. Leerer Text: Schlüssel löschen. */
  api_key?: string;
}

export interface TeamsSettings {
  enabled: boolean;
  /** Eine Adresse ist gespeichert; sie wird nie angezeigt. */
  url_set: boolean;
  url_storage_available: boolean;
}

export interface TeamsUpdate {
  enabled: boolean;
  /** Weglassen: Adresse bleibt. Leerer Text: Adresse löschen. */
  url?: string;
}

export interface AdminSettings {
  smtp: SmtpSettings;
  /** Fehlt bei älteren Servern. */
  teams?: TeamsSettings;
  /** Push aufs Handy. Fehlt bei älteren Servern. */
  push?: PushAdminSettings;
  /** Fehlt bei älteren Servern. */
  ai?: AiSettings;
  audit_retention_days: number;
  audit_retention_min: number;
  audit_retention_max: number;
  /** Vorlauf für ablaufende Zertifikate und Secrets in Tagen: Hinweis, Warnung, dringend. */
  credential_warn_days?: number[];
  credential_warn_min?: number;
  credential_warn_max?: number;
  /** Dürfen die IT-Tools über den Server ins Internet fragen? Fehlt bei älteren Servern. */
  tools_internet?: boolean;
}

export interface SmtpUpdate {
  host: string;
  port: number;
  security: string;
  username: string;
  sender_address: string;
  sender_name: string;
  /** Weglassen: Passwort bleibt. Leerer Text: Passwort löschen. */
  password?: string;
}

export function fetchAdminSettings(): Promise<AdminSettings> {
  return getJson("/api/admin/settings");
}

export function saveSmtpSettings(update: SmtpUpdate): Promise<AdminSettings> {
  return putJson("/api/admin/settings/smtp", update);
}

export function sendTestMail(): Promise<{ recipient: string }> {
  return postJson("/api/admin/settings/smtp/test");
}

export interface PushAdminSettings {
  enabled: boolean;
  /** Ein Schlüsselpaar ist vorhanden (der private Teil wird nie ausgegeben). */
  key_set: boolean;
  key_storage_available: boolean;
  /** Angemeldete Geräte über alle Personen */
  devices: number;
}

export function savePushSettings(enabled: boolean): Promise<AdminSettings> {
  return putJson("/api/admin/settings/push", { enabled });
}

export function saveTeamsSettings(update: TeamsUpdate): Promise<AdminSettings> {
  return putJson("/api/admin/settings/teams", update);
}

export function sendTestTeams(): Promise<{ recipient: string }> {
  return postJson("/api/admin/settings/teams/test");
}

export function saveAuditRetention(days: number): Promise<AdminSettings> {
  return putJson("/api/admin/settings/audit-retention", { days });
}

export function saveCredentialWarnDays(days: number[]): Promise<AdminSettings> {
  return putJson("/api/admin/settings/credential-warn-days", { days });
}

export function saveToolsInternet(enabled: boolean): Promise<AdminSettings> {
  return putJson("/api/admin/settings/tools-internet", { enabled });
}

export function saveAiSettings(update: AiUpdate): Promise<AdminSettings> {
  return putJson("/api/admin/settings/ai", update);
}

export function testAiConnection(): Promise<{ model: string }> {
  return postJson("/api/admin/settings/ai/test");
}

// --- Verwaltung: Branding ----------------------------------------------------------------

export type BrandingImageKind = "logo-hell" | "logo-dunkel" | "logo-mail" | "favicon";

export interface BrandingUpdate {
  app_name: string;
  accent: string | null;
  show_name: boolean;
  /** Fußzeile aller Mails; weglassen: bleibt */
  mail_footer?: string;
  /** Link zur Datenschutzerklärung (https); leer: keiner */
  privacy_url?: string;
}

export function saveBranding(update: BrandingUpdate): Promise<Branding> {
  return putJson("/api/admin/branding", update);
}

export function uploadBrandingImage(kind: BrandingImageKind, base64: string): Promise<Branding> {
  return putJson(`/api/admin/branding/assets/${kind}`, { content_base64: base64 });
}

export function removeBrandingImage(kind: BrandingImageKind): Promise<Branding> {
  return deleteJson(`/api/admin/branding/assets/${kind}`);
}

// --- Verwaltung › Datensicherung ---

export interface BackupState {
  enabled: boolean;
  hour: number;
  keep: number;
  keep_min: number;
  keep_max: number;
  readiness: { key: boolean; folder: boolean; tools: boolean; ready: boolean };
  /** Eine Sicherung aus der Verwaltung wartet auf den Worker oder läuft gerade. */
  requested: boolean;
  backups: { name: string; created_at: string; version: string; size_bytes: number }[];
  runs: {
    id: number;
    started_at: string;
    finished_at: string | null;
    status: "laeuft" | "ok" | "fehler";
    trigger: "zeitplan" | "verwaltung" | "kommando";
    started_by: string | null;
    name: string;
    size_bytes: number | null;
    error: string | null;
  }[];
}

const BACKUP = "/api/admin/backup";

export function fetchBackup(): Promise<BackupState> {
  return getJson(BACKUP);
}

export function saveBackup(update: {
  enabled: boolean;
  hour: number;
  keep: number;
}): Promise<BackupState> {
  return putJson(BACKUP, update);
}

export function startBackup(): Promise<BackupState> {
  return postJson(`${BACKUP}/jetzt`);
}

/** Größe für Menschen, z. B. „12,4 MB“. */
export function formatBackupSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("de-DE")} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / 1024 / 1024).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`;
  }
  return `${(bytes / 1024 / 1024 / 1024).toLocaleString("de-DE", { maximumFractionDigits: 1 })} GB`;
}
