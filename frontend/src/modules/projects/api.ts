import { ApiError, deleteJson, getJson, postJson, putJson } from "../../api";
import { PROJECTS_PATH } from "../../navigation";

export type ProjectStatus = "geplant" | "aktiv" | "pausiert" | "abgeschlossen";
export type Right = "none" | "read" | "write";
export type MemberRole = "leitung" | "mitarbeit" | "lesen";
/** Module mit eigenem Recht je Mitglied. */
export type RightModule = "budget" | "zeitplan" | "jour_fixe" | "aufgaben" | "nachweise";
/** Module, die sich je Projekt ein- und ausschalten lassen. */
export type ProjectModule = RightModule | "links" | "software";

export const RIGHT_MODULES: { id: RightModule; label: string }[] = [
  { id: "budget", label: "Budget" },
  { id: "zeitplan", label: "Zeitplan" },
  { id: "jour_fixe", label: "Jour Fixe" },
  { id: "aufgaben", label: "Aufgaben" },
  { id: "nachweise", label: "Nachweise" },
];

export const MODULES: { id: ProjectModule; label: string; text: string }[] = [
  { id: "budget", label: "Budget", text: "Budgetposten aus dem IT-Budget und Verbrauch" },
  {
    id: "zeitplan",
    label: "Zeitplan",
    text: "Phasen, Vorgänge und Meilensteine auf einer Zeitachse",
  },
  { id: "jour_fixe", label: "Jour Fixe", text: "Termine mit Protokoll und Anhängen" },
  { id: "aufgaben", label: "Aufgaben", text: "Aufgabenliste mit Fälligkeit" },
  { id: "nachweise", label: "Nachweise", text: "Angebote, Beauftragungen, Mails, Verträge" },
  { id: "links", label: "Links", text: "Verweise auf andere Systeme" },
  {
    id: "software",
    label: "Software",
    text: "Software aus dem IT-Bestand, die das Projekt einführt, ablöst oder ändert",
  },
];

export const ROLE_LABELS: Record<MemberRole, string> = {
  leitung: "Projektleitung",
  mitarbeit: "Mitarbeit",
  lesen: "Lesen",
};

export const RIGHT_LABELS: Record<Right, string> = {
  none: "Kein Zugriff",
  read: "Lesen",
  write: "Bearbeiten",
};

/** Vorgaben je Rolle (wie auf dem Server). */
export const DEFAULT_RIGHTS: Record<"mitarbeit" | "lesen", Record<RightModule, Right>> = {
  mitarbeit: {
    budget: "read",
    zeitplan: "write",
    jour_fixe: "write",
    aufgaben: "write",
    nachweise: "write",
  },
  lesen: {
    budget: "none",
    zeitplan: "read",
    jour_fixe: "read",
    aufgaben: "read",
    nachweise: "read",
  },
};

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  geplant: "geplant",
  aktiv: "aktiv",
  pausiert: "pausiert",
  abgeschlossen: "abgeschlossen",
};

export const STATUS_PILLS: Record<ProjectStatus, string> = {
  geplant: "pill pill-todo",
  aktiv: "pill pill-ok",
  pausiert: "pill pill-neutral",
  abgeschlossen: "pill pill-neutral",
};

export const PROJECT_EDITOR_ROLE = "Projekte.Editor";
export const PROJECT_ADMIN_ROLE = "Projekte.Admin";

/** Die Reiter eines Projekts; der erste hat keinen eigenen Pfadteil. */
export type ProjectTab =
  | "uebersicht"
  | "budget"
  | "zeitplan"
  | "jour-fixe"
  | "aufgaben"
  | "nachweise"
  | "software"
  | "einstellungen";

export const TABS: {
  id: ProjectTab;
  label: string;
  module?: RightModule;
  /** Modul ohne eigenes Recht: Reiter nur, wenn es im Projekt eingeschaltet ist */
  optional?: ProjectModule;
}[] = [
  { id: "uebersicht", label: "Übersicht" },
  { id: "budget", label: "Budget", module: "budget" },
  { id: "zeitplan", label: "Zeitplan", module: "zeitplan" },
  { id: "jour-fixe", label: "Jour Fixe", module: "jour_fixe" },
  { id: "aufgaben", label: "Aufgaben", module: "aufgaben" },
  { id: "nachweise", label: "Nachweise", module: "nachweise" },
  { id: "software", label: "Software", optional: "software" },
  { id: "einstellungen", label: "Einstellungen" },
];

export function projectPath(id: number, tab: ProjectTab = "uebersicht"): string {
  return tab === "uebersicht" ? `${PROJECTS_PATH}/${id}` : `${PROJECTS_PATH}/${id}/${tab}`;
}

/** Projekt und Reiter aus dem Pfad, z. B. „/projekte/12/budget“; sonst null. */
export function parseProjectPath(path: string): { id: number; tab: ProjectTab } | null {
  const match =
    /^\/projekte\/(\d{1,9})(?:\/(budget|zeitplan|jour-fixe|aufgaben|nachweise|software|einstellungen))?$/.exec(
      path,
    );
  if (!match) {
    return null;
  }
  return { id: Number(match[1]), tab: (match[2] as ProjectTab | undefined) ?? "uebersicht" };
}

/** Ein Ansprechpartner im Projekt; extern mit den Angaben aus dem IT-Budget. */
export interface Contact {
  id: number;
  /** „stelle“ nur bei Software (Zuständigkeiten): Name und Objekt-ID der Person auf der Stelle */
  kind: "stelle" | "intern" | "extern";
  name: string;
  role: string;
  /** Intern: Objekt-ID in Entra; null bei alten Freitext-Einträgen. */
  oid: string | null;
  budget_contact_id: number | null;
  partner_id: number | null;
  partner_name: string;
  function: string;
  topics: string[];
  email: string;
  phone: string;
  mobile: string;
  url: string;
  is_primary: boolean;
  active: boolean;
  /** Nur alte Freitext-Einträge. */
  contact: string;
  /** Software: Stelle mit „Nummer Bezeichnung“ und Link (nur mit Leserecht im IT-Bestand) */
  position_id?: number | null;
  position_label?: string;
  position_link?: string | null;
  vacant?: boolean;
  needs_position?: boolean;
}

export interface ProjectAccess {
  manage: boolean;
  member_role: MemberRole | null;
  rights: Record<RightModule, Right>;
}

export interface Member {
  oid: string;
  name: string;
  role: MemberRole;
  rights: Record<RightModule, Right>;
}

export interface Team {
  members_only: boolean;
  modules: ProjectModule[];
  members: Member[];
  access: ProjectAccess;
}

export interface PartnerChoice {
  id: number;
  name: string;
  contacts: { id: number; name: string; function: string; is_primary: boolean }[];
}

export interface PersonHit {
  oid: string;
  name: string;
  upn: string;
  department: string;
}

export type EvidenceKind =
  "angebot" | "beauftragung" | "mail" | "vertrag" | "abnahme" | "rechnung" | "sonstiges";

export const EVIDENCE_KINDS: Record<EvidenceKind, string> = {
  angebot: "Angebot",
  beauftragung: "Beauftragung",
  mail: "Mail",
  vertrag: "Vertrag/AVV",
  abnahme: "Abnahme",
  rechnung: "Rechnung",
  sonstiges: "Sonstiges",
};

export interface Evidence {
  id: number;
  /** Art; die möglichen Werte bestimmt der Bereich (Projekt, Software). */
  kind: string;
  title: string;
  happened_on: string;
  partner_id: number | null;
  partner_name: string;
  note: string;
  filename: string;
  size: number;
  content_type: string;
  /** „pdf“, „image“, „mail“ oder leer (nur herunterladen). */
  preview: "pdf" | "image" | "mail" | "";
  created_at: string;
  created_by_name: string | null;
  created_by_oid: string | null;
}

export interface EvidenceUpdate {
  kind: string;
  title: string;
  happened_on: string;
  partner_id: number | null;
  note: string;
}

export interface MailPreview {
  sender: string;
  to: string;
  cc: string;
  date: string | null;
  subject: string;
  text: string;
  truncated: boolean;
  attachments: string[];
}

export interface ProjectLink {
  label: string;
  url: string;
}

export interface BudgetSums {
  /** Veranschlagt im Projekt; null: nicht hinterlegt. */
  budget_cents: number | null;
  /** Erwartete Kosten der Posten ohne gebuchte Rechnung. */
  planned_cents: number;
  /** Gebuchte Rechnungen der Posten. */
  actual_cents: number;
  /** Veranschlagt minus geplant minus Ist; null ohne veranschlagtes Budget. */
  remaining_cents: number | null;
  items: number;
}

export interface Task {
  id: number;
  text: string;
  owner: string;
  due_on: string | null;
  done: boolean;
  done_at: string | null;
}

export interface TaskUpdate {
  text: string;
  owner: string;
  due_on: string | null;
  done: boolean;
}

export interface MeetingFile {
  id: number;
  name: string;
  size: number;
}

export interface MeetingSummary {
  id: number;
  held_on: string;
  title: string;
  files: number;
  updated_at: string;
}

export interface Meeting {
  id: number;
  held_on: string;
  title: string;
  /** Protokoll in Markdown; wird nur als Text dargestellt. */
  body: string;
  files: MeetingFile[];
  created_at: string;
  updated_at: string;
}

export interface MeetingUpdate {
  held_on: string;
  title: string;
  body: string;
}

export interface ProjectSummary {
  id: number;
  name: string;
  description: string;
  status: ProjectStatus;
  starts_on: string | null;
  ends_on: string | null;
  /** null: kein Recht auf das Budget im Projekt. */
  budget: BudgetSums | null;
  /** null: kein Recht auf Aufgaben. */
  open_tasks: number | null;
  last_meeting_on: string | null;
  member_role: MemberRole | null;
}

export interface Project {
  id: number;
  name: string;
  description: string;
  status: ProjectStatus;
  starts_on: string | null;
  ends_on: string | null;
  budget_approved_on: string | null;
  budget_note: string;
  /** null: kein Recht auf das Budget im Projekt oder Modul aus. */
  budget: BudgetSums | null;
  contacts: Contact[];
  links: ProjectLink[];
  modules: ProjectModule[];
  members_only: boolean;
  access: ProjectAccess;
  evidence_count: number;
  open_tasks: number;
  /** Die ersten offenen Aufgaben. */
  tasks: Task[];
  last_meeting: Meeting | null;
  /** So heißt das Geschäftsjahr im IT-Budget. */
  year_label: string;
}

export interface ProjectUpdate {
  name: string;
  description: string;
  status: ProjectStatus;
  starts_on: string | null;
  ends_on: string | null;
  budget_cents: number | null;
  budget_approved_on: string | null;
  budget_note: string;
  links: ProjectLink[];
}

export interface ProjectChoice {
  id: number;
  name: string;
  status: ProjectStatus;
}

export interface ProjectBudget {
  sums: BudgetSums;
  budget_approved_on: string | null;
  budget_note: string;
  year_label: string;
  items: {
    id: number;
    name: string;
    account_number: string;
    account_name: string;
    active: boolean;
    start_year_name: string;
    end_year_name: string | null;
    planned_cents: number;
    actual_cents: number;
  }[];
  years: { year: number; name: string; planned_cents: number; actual_cents: number }[];
}

const BASE = "/api/projects";

export function fetchProjects(): Promise<ProjectSummary[]> {
  return getJson(BASE);
}

export function fetchProject(id: number): Promise<Project> {
  return getJson(`${BASE}/${id}`);
}

/** Projekte zur Auswahl am Budgetposten (auch für Personen aus dem IT-Budget). */
export function fetchProjectChoices(): Promise<ProjectChoice[]> {
  return getJson(`${BASE}/choices`);
}

// Änderungen an Projekten betreffen keine Aufgaben der Startseite: Zähler nicht neu laden.
const QUIET = { quiet: true };

export function createProject(update: ProjectUpdate): Promise<Project> {
  return postJson(BASE, update, QUIET);
}

export function updateProject(id: number, update: ProjectUpdate): Promise<Project> {
  return putJson(`${BASE}/${id}`, update, QUIET);
}

export function deleteProject(id: number): Promise<{ deleted: boolean }> {
  return deleteJson(`${BASE}/${id}`, QUIET);
}

export function fetchProjectBudget(id: number): Promise<ProjectBudget> {
  return getJson(`${BASE}/${id}/budget`);
}

export function fetchTasks(projectId: number): Promise<Task[]> {
  return getJson(`${BASE}/${projectId}/tasks`);
}

export function createTask(projectId: number, update: TaskUpdate): Promise<Task> {
  return postJson(`${BASE}/${projectId}/tasks`, update, QUIET);
}

export function updateTask(projectId: number, id: number, update: TaskUpdate): Promise<Task> {
  return putJson(`${BASE}/${projectId}/tasks/${id}`, update, QUIET);
}

export function deleteTask(projectId: number, id: number): Promise<{ deleted: boolean }> {
  return deleteJson(`${BASE}/${projectId}/tasks/${id}`, QUIET);
}

export function fetchMeetings(projectId: number): Promise<MeetingSummary[]> {
  return getJson(`${BASE}/${projectId}/meetings`);
}

export function fetchMeeting(projectId: number, id: number): Promise<Meeting> {
  return getJson(`${BASE}/${projectId}/meetings/${id}`);
}

export function createMeeting(projectId: number, update: MeetingUpdate): Promise<Meeting> {
  return postJson(`${BASE}/${projectId}/meetings`, update, QUIET);
}

export function updateMeeting(
  projectId: number,
  id: number,
  update: MeetingUpdate,
): Promise<Meeting> {
  return putJson(`${BASE}/${projectId}/meetings/${id}`, update, QUIET);
}

export function deleteMeeting(projectId: number, id: number): Promise<{ deleted: boolean }> {
  return deleteJson(`${BASE}/${projectId}/meetings/${id}`, QUIET);
}

/** Höchstgröße eines Anhangs in Megabyte (wie auf dem Server). */
export const FILE_MAX_MB = 20;
/** Höchstzahl der Anhänge je Eintrag (wie auf dem Server). */
export const FILES_MAX = 10;

export function fileUrl(projectId: number, meetingId: number, fileId: number): string {
  return `${BASE}/${projectId}/meetings/${meetingId}/files/${fileId}`;
}

/** Hängt ein PDF an den Eintrag. Der Inhalt der Anfrage ist die Datei selbst. */
export async function uploadFile(
  projectId: number,
  meetingId: number,
  file: File,
): Promise<Meeting> {
  const response = await fetch(`${BASE}/${projectId}/meetings/${meetingId}/files`, {
    method: "POST",
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/pdf",
      // Der Dateiname kann Umlaute enthalten; Kopfzeilen vertragen nur ASCII.
      "X-Dateiname": encodeURIComponent(file.name),
    },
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
  return (await response.json()) as Meeting;
}

export function deleteFile(projectId: number, meetingId: number, fileId: number): Promise<Meeting> {
  return deleteJson(fileUrl(projectId, meetingId, fileId), QUIET);
}

export function fetchTeam(projectId: number): Promise<Team> {
  return getJson(`${BASE}/${projectId}/team`);
}

export function saveTeam(
  projectId: number,
  team: { members_only: boolean; modules: ProjectModule[]; members: Member[] },
): Promise<Team> {
  return putJson(`${BASE}/${projectId}/team`, team, QUIET);
}

export function searchProjectPeople(q: string): Promise<PersonHit[]> {
  return getJson(`${BASE}/people?${new URLSearchParams({ q }).toString()}`);
}

export function fetchPartnerChoices(): Promise<PartnerChoice[]> {
  return getJson(`${BASE}/partners`);
}

export interface NewContact {
  partner_id: number | null;
  partner_name: string;
  name: string;
  function: string;
  email: string;
  phone: string;
}

export function addContacts(
  projectId: number,
  body: {
    kind: "intern" | "extern";
    role: string;
    oid?: string;
    name?: string;
    budget_contact_ids?: number[];
    new_contact?: NewContact;
  },
): Promise<Contact[]> {
  return postJson(`${BASE}/${projectId}/contacts`, body, QUIET);
}

export function updateContactRole(
  projectId: number,
  contactId: number,
  role: string,
): Promise<Contact[]> {
  return putJson(`${BASE}/${projectId}/contacts/${contactId}`, { role }, QUIET);
}

export function removeContact(projectId: number, contactId: number): Promise<Contact[]> {
  return deleteJson(`${BASE}/${projectId}/contacts/${contactId}`, QUIET);
}

export function fetchEvidence(projectId: number): Promise<Evidence[]> {
  return getJson(`${BASE}/${projectId}/evidence`);
}

export function evidenceFileUrl(projectId: number, id: number, view = false): string {
  return `${BASE}/${projectId}/evidence/${id}/file${view ? "?view=true" : ""}`;
}

export function evidenceExportUrl(projectId: number): string {
  return `${BASE}/${projectId}/evidence/export`;
}

export function fetchMail(projectId: number, id: number): Promise<MailPreview> {
  return getJson(`${BASE}/${projectId}/evidence/${id}/mail`);
}

export function updateEvidence(
  projectId: number,
  id: number,
  update: EvidenceUpdate,
): Promise<Evidence[]> {
  return putJson(`${BASE}/${projectId}/evidence/${id}`, update, QUIET);
}

export function deleteEvidence(projectId: number, id: number): Promise<Evidence[]> {
  return deleteJson(`${BASE}/${projectId}/evidence/${id}`, QUIET);
}

/** Erlaubte Dateien für Nachweise (geprüft wird am Inhalt auf dem Server). */
export const EVIDENCE_ACCEPT = ".pdf,.eml,.msg,.png,.jpg,.jpeg";

export async function rawPost<T>(
  url: string,
  file: File,
  headers: Record<string, string>,
): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/octet-stream",
      "X-Dateiname": encodeURIComponent(file.name),
      ...headers,
    },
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

/** Art der Datei erkennen und bei Mails Betreff und Datum lesen; speichert nichts. */
export function analyzeEvidence(
  projectId: number,
  file: File,
): Promise<{
  content_type: string;
  preview: string;
  kind: string | null;
  title: string;
  happened_on: string | null;
}> {
  return rawPost(`${BASE}/${projectId}/evidence/analyze`, file, {});
}

export function uploadEvidence(
  projectId: number,
  file: File,
  info: EvidenceUpdate,
): Promise<Evidence[]> {
  return rawPost(`${BASE}/${projectId}/evidence`, file, {
    "X-Nachweis": encodeURIComponent(JSON.stringify(info)),
  });
}

export interface EvidenceAnalysis {
  content_type: string;
  preview: string;
  kind: string | null;
  title: string;
  happened_on: string | null;
}

/**
 * Woher die Nachweise kommen: Projekt oder Software. Die Ansicht (ProjectEvidence.tsx) ist für
 * beide gleich; Arten, Texte und Adressen liefert die Quelle.
 */
export interface EvidenceSource {
  /** Arten mit Beschriftung, in der Reihenfolge der Auswahl */
  kinds: Record<string, string>;
  pills: Record<string, string>;
  defaultKind: string;
  /** Ganzer Satz für die leere Liste, wenn hochgeladen werden darf */
  emptyHint: string;
  /** Beschriftung der Tabelle für Screenreader */
  caption: string;
  storageKey: string;
  list: () => Promise<Evidence[]>;
  fileUrl: (id: number, view?: boolean) => string;
  exportUrl?: string;
  mail: (id: number) => Promise<MailPreview>;
  update: (id: number, update: EvidenceUpdate) => Promise<Evidence[]>;
  remove: (id: number) => Promise<Evidence[]>;
  analyze: (file: File) => Promise<EvidenceAnalysis>;
  upload: (file: File, info: EvidenceUpdate) => Promise<Evidence[]>;
  partners: () => Promise<PartnerChoice[]>;
}

const PROJECT_EVIDENCE_PILLS: Record<EvidenceKind, string> = {
  angebot: "pill pill-info",
  beauftragung: "pill pill-ok",
  mail: "pill pill-neutral",
  vertrag: "pill pill-todo",
  abnahme: "pill pill-ok",
  rechnung: "pill pill-neutral",
  sonstiges: "pill pill-neutral",
};

export function projectEvidenceSource(projectId: number): EvidenceSource {
  return {
    kinds: EVIDENCE_KINDS,
    pills: PROJECT_EVIDENCE_PILLS,
    defaultKind: "angebot",
    emptyHint: "Lade unten Angebote, Beauftragungen oder wichtige Mails hoch.",
    caption: "Nachweise des Projekts",
    storageKey: "werkbank-nachweise-ansicht",
    list: () => fetchEvidence(projectId),
    fileUrl: (id, view = false) => evidenceFileUrl(projectId, id, view),
    exportUrl: evidenceExportUrl(projectId),
    mail: (id) => fetchMail(projectId, id),
    update: (id, update) => updateEvidence(projectId, id, update),
    remove: (id) => deleteEvidence(projectId, id),
    analyze: (file) => analyzeEvidence(projectId, file),
    upload: (file, info) => uploadEvidence(projectId, file, info),
    partners: fetchPartnerChoices,
  };
}

/** Nur vollständige https-Adressen (wie auf dem Server). */
export function isHttpsUrl(value: string): boolean {
  if (/\s/.test(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname !== "" && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Tag im Format JJJJ-MM-TT als „05.03.2026“. */
export function formatDay(day: string | null): string {
  if (!day) {
    return "–";
  }
  const [year = "", month = "", date = ""] = day.split("-");
  return `${date}.${month}.${year}`;
}

/** Laufzeit als Text, z. B. „01.01.2026 – 31.12.2026“ oder „ab 01.01.2026“. */
export function periodText(start: string | null, end: string | null): string {
  if (start && end) {
    return `${formatDay(start)} – ${formatDay(end)}`;
  }
  if (start) {
    return `ab ${formatDay(start)}`;
  }
  if (end) {
    return `bis ${formatDay(end)}`;
  }
  return "";
}

/** Anteil von Ist und geplant am veranschlagten Budget in Prozent (für den Balken). */
export function budgetShares(sums: BudgetSums): { actual: number; planned: number } | null {
  if (sums.budget_cents === null || sums.budget_cents <= 0) {
    return null;
  }
  const whole = Math.max(sums.budget_cents, sums.actual_cents + sums.planned_cents);
  return {
    actual: Math.round((sums.actual_cents / whole) * 1000) / 10,
    planned: Math.round((sums.planned_cents / whole) * 1000) / 10,
  };
}

/** Initialen für den Platzhalter einer Person, z. B. „EB“. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase() || "?";
}

/** Filtert Projekte nach Status („offen“ heißt: nicht abgeschlossen) und Suchtext. */
export function filterProjects(
  projects: ProjectSummary[],
  view: "offen" | ProjectStatus | "alle",
  query: string,
): ProjectSummary[] {
  const needle = query.trim().toLowerCase();
  return projects.filter(
    (project) =>
      (view === "alle" ||
        (view === "offen" ? project.status !== "abgeschlossen" : project.status === view)) &&
      (needle === "" ||
        project.name.toLowerCase().includes(needle) ||
        project.description.toLowerCase().includes(needle)),
  );
}

// --- Zeitplan --------------------------------------------------------------------------

export type ScheduleKind = "phase" | "task" | "milestone";

export const SCHEDULE_KIND_LABELS: Record<ScheduleKind, string> = {
  phase: "Phase",
  task: "Vorgang",
  milestone: "Meilenstein",
};

/** Ein Eintrag im Zeitplan, mit den vom Server berechneten Angaben. */
export interface ScheduleItem {
  id: number;
  kind: ScheduleKind;
  title: string;
  starts_on: string;
  ends_on: string;
  phase_id: number | null;
  position: number;
  progress: number;
  owner_oid: string | null;
  owner_name: string;
  depends_on_id: number | null;
  task_id: number | null;
  base_starts_on: string | null;
  base_ends_on: string | null;
  /** Tage, um die das Ende später (+) oder früher (-) liegt als im ursprünglichen Plan */
  delay_days: number | null;
  overdue: boolean;
  /** Beginnt vor dem Ende des Eintrags, von dem er abhängt */
  conflict: boolean;
  suggest_starts_on: string | null;
  suggest_ends_on: string | null;
}

export interface ScheduleUpdate {
  kind: ScheduleKind;
  title: string;
  starts_on: string;
  ends_on: string;
  phase_id: number | null;
  progress: number;
  owner_oid: string | null;
  depends_on_id: number | null;
  with_task: boolean;
}

export interface Schedule {
  items: ScheduleItem[];
  summary: {
    progress: number | null;
    next_milestone: ScheduleItem | null;
    overdue: number;
    end: string | null;
    base_end: string | null;
    worst: ScheduleItem | null;
  };
  meetings: string[];
  members: { oid: string; name: string }[];
  baseline_at: string | null;
  baseline_by: string;
  project_start: string | null;
  project_end: string | null;
  can_edit: boolean;
}

export function fetchSchedule(projectId: number): Promise<Schedule> {
  return getJson(`${BASE}/${projectId}/schedule`);
}

export function createScheduleItem(projectId: number, update: ScheduleUpdate): Promise<Schedule> {
  return postJson(`${BASE}/${projectId}/schedule`, update, QUIET);
}

export function updateScheduleItem(
  projectId: number,
  id: number,
  update: ScheduleUpdate,
): Promise<Schedule> {
  return putJson(`${BASE}/${projectId}/schedule/${id}`, update, QUIET);
}

export function deleteScheduleItem(projectId: number, id: number): Promise<Schedule> {
  return deleteJson(`${BASE}/${projectId}/schedule/${id}`, QUIET);
}

export function saveBaseline(projectId: number): Promise<Schedule> {
  return postJson(`${BASE}/${projectId}/schedule/baseline`, {}, QUIET);
}

export function scheduleExcelUrl(projectId: number): string {
  return `${BASE}/${projectId}/schedule/export.xlsx`;
}

export function scheduleCalendarUrl(projectId: number, all = false): string {
  return `${BASE}/${projectId}/schedule/export.ics${all ? "?umfang=alle" : ""}`;
}

/** Tage zwischen zwei Daten im Format JJJJ-MM-TT (b minus a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Datum plus Tage, im Format JJJJ-MM-TT. */
export function addDays(day: string, days: number): string {
  const value = new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000);
  return value.toISOString().slice(0, 10);
}
