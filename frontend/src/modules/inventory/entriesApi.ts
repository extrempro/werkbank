import type { DepartmentRef } from "./api";
import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import { formatDate, type Person } from "./api";
import type { DeviceChoice } from "./PersonDevices";

/** Eintritte: was die IT für eine neue Person zu erledigen hat, über alle Bereiche. */
const BASE = "/api/inventory/entries";
const TEMPLATES = "/api/inventory/entry-templates";

export type EntryArea = "lizenz" | "bestand" | "software";
export type EntryKind =
  "konto" | "stelle" | "lizenz" | "geraete" | "software" | "eigen" | "wechsel";
export type EntryState = "offen" | "abgeschlossen" | "abgesagt";

export const ENTRY_AREAS: Record<EntryArea, string> = {
  lizenz: "Lizenzverwaltung",
  bestand: "IT-Bestand",
  software: "Software",
};

export const ENTRY_STATES: Record<EntryState, { label: string; pill: string }> = {
  offen: { label: "offen", pill: "pill-todo" },
  abgeschlossen: { label: "abgeschlossen", pill: "pill-ok" },
  abgesagt: { label: "abgesagt", pill: "pill-neutral" },
};

export type FixedKind = Exclude<EntryKind, "eigen" | "software" | "wechsel">;

/** Feste Aufgaben: Titel und Bereich stehen fest, frei ist nur die Frist. */
export const FIXED_STEPS: Record<
  FixedKind,
  { title: string; area: EntryArea; days: number; needsAccount: boolean }
> = {
  konto: { title: "Konto in Entra anlegen", area: "lizenz", days: 10, needsAccount: false },
  stelle: {
    title: "Konto mit der Stelle verbinden",
    area: "bestand",
    days: 10,
    needsAccount: true,
  },
  lizenz: { title: "In die Lizenzgruppe aufnehmen", area: "lizenz", days: 5, needsAccount: true },
  geraete: { title: "Geräte ausgeben", area: "bestand", days: 0, needsAccount: true },
};

/** Gehören in jede Vorlage; die Werkbank hakt sie ab, sobald das Konto bestätigt ist. */
export const mustStep = (kind: EntryKind): boolean => kind === "konto" || kind === "stelle";

export interface EntryPosition {
  id: number;
  number: string;
  name: string;
  department: string;
  department_ref: DepartmentRef | null;
  license_id: number | null;
}

export interface EntrySummary {
  id: number;
  name: string;
  person_oid: string | null;
  person_upn: string;
  first_day: string;
  position: EntryPosition | null;
  state: EntryState;
  areas: { area: EntryArea; open: number; total: number }[];
  /** Offene Aufgaben, die heute oder früher fällig sind */
  due: number;
  /** Etwas Offenes, das du jetzt erledigen kannst */
  mine: boolean;
  created_at: string;
  /** Nachfolge an einer besetzten Stelle; fehlt ohne Leserecht für Stellen */
  succession?: Succession | null;
}

export interface Succession {
  /** Wer beim Anlegen an der Stelle stand */
  replaces: string;
  replaces_oid: string | null;
  /** Letzter Tag dieser Person */
  leave_on: string;
  /** Die neue Person steht jetzt selbst an der Stelle */
  taken_over: boolean;
}

export interface EntryTask {
  id: number;
  kind: EntryKind;
  title: string;
  area: EntryArea;
  due: string;
  waiting: boolean;
  done_at: string | null;
  done_by: string;
  done_by_oid: string | null;
  can_finish: boolean;
  can_reopen: boolean;
  can_drop: boolean;
  /** Software: Gruppen in Entra, denen die Nutzerliste folgt */
  groups: string[];
  /** Software: „Auf die Nutzerliste setzen“ */
  can_assign: boolean;
  /** Nachfolge: „Stelle übergeben“ */
  can_take_over?: boolean;
  /** „Arbeitsplatz einrichten“: Arbeitsplätze, die die Stelle schon hat */
  workplaces?: { id: number; number: string; room: string }[];
  /** Hier lässt sich einer anlegen: Die Stelle hat noch keinen */
  can_add_workplace?: boolean;
}

/** Mail am ersten Tag und Info an die Führungskraft. */
export interface EntryMailState {
  state: "ohne" | "wartet" | "geplant" | "laeuft" | "gesendet" | "fehler" | "unklar";
  at: string | null;
  to: string;
  error: string;
  /** Nächster eigener Versuch nach einem Fehler */
  retry_at: string | null;
  can_send: boolean;
  /** Seiten ohne Freigabe: Von selbst geht die Mail so nicht hinaus */
  missing: number;
  lead_state: "" | "laeuft" | "gesendet" | "unklar";
  lead_at: string | null;
  /** Was für die Info an die Führungskraft noch fehlt */
  lead_missing: string[];
  can_send_lead: boolean;
}

/** Vermutlich das neue Konto: gleicher Name, aktiv, noch an keiner Stelle. */
export type AccountHint = Pick<Person, "oid" | "name" | "upn">;

export interface Entry extends EntrySummary {
  first_name: string;
  last_name: string;
  lead_oid: string | null;
  lead_name: string;
  template_name: string;
  tasks: EntryTask[];
  events: { at: string; text: string; user_name: string; user_oid: string | null }[];
  can_decide: boolean;
  can_account: boolean;
  /** Kennung ohne Namen, wie sie in Tickets steht */
  number: string;
  /** Ausgaben an die Person seit dem Anlegen; leer ohne Rechte im IT-Bestand */
  issues: { id: number; number: string; state: string }[];
  /** Geplante Pakete der Stelle; null ohne Rechte in der Lizenzverwaltung */
  packages: { name: string; group: string; shortage: string }[] | null;
  /** Der letzte Abgleich mit Entra fand das bestätigte Konto deaktiviert oder gelöscht */
  account_inactive: boolean;
  account_hints: AccountHint[];
  /** null ohne Rechte im IT-Bestand oder in der Lizenzverwaltung */
  mail: EntryMailState | null;
}

/** Name aus der Personalliste, für den es noch keinen Eintritt gibt. */
export interface ReportedPerson {
  position_id: number;
  name: string;
  number: string;
  title: string;
  department: string;
  department_ref: DepartmentRef | null;
}

export interface EntryStep {
  id: string;
  kind: EntryKind;
  title: string;
  area: EntryArea;
  days: number;
  needs_account: boolean;
  /** Nur bei „software“: das Kontingent, auf dessen Nutzerliste die Person soll */
  quota_id?: number | null;
}

export interface EntryTemplate {
  id: number;
  name: string;
  steps: EntryStep[];
  /** Neue Eintritte bekommen eine Mail am ersten Tag */
  has_mail: boolean;
}

export interface FreePosition extends EntryPosition {
  /** Name, der ohne Konto schon an der Stelle steht, z. B. aus der Personalliste */
  person_text: string;
}

export interface OccupiedPosition extends EntryPosition {
  /** Wer dort gerade steht, auch ein Name ohne Konto */
  holder: string;
}

export interface EntryOptions {
  templates: EntryTemplate[];
  positions: FreePosition[];
  /** Besetzt und noch ohne Nachfolge */
  occupied: OccupiedPosition[];
  departments: { id: number; name: string }[];
}

interface EntryBase {
  first_name: string;
  last_name: string;
  first_day: string;
  lead: Pick<Person, "oid" | "name" | "upn"> | null;
}

export interface EntryChange extends EntryBase {
  position_id: number;
  leave_on: string | null;
}

export interface EntryCreate extends EntryBase {
  template_id: number;
  skip: string[];
  position_id: number | null;
  new_position: { name: string; department_id: number | null } | null;
  /** Nur an einer besetzten Stelle: letzter Tag der bisherigen Person */
  leave_on: string | null;
  confirm_duplicate: boolean;
  ticket_number: number | null;
}

export const fetchEntries = (): Promise<{ entries: EntrySummary[] }> => getJson(BASE);
export const fetchEntry = (id: number): Promise<Entry> => getJson(`${BASE}/${id}`);
export const fetchEntryOptions = (): Promise<EntryOptions> => getJson(`${BASE}/options`);
export const searchEntryPeople = (query: string): Promise<Person[]> =>
  getJson(`${BASE}/people?${new URLSearchParams({ q: query }).toString()}`);
export const createEntry = (body: EntryCreate): Promise<Entry> => postJson(BASE, body);
export const changeEntry = (id: number, body: EntryChange): Promise<Entry> =>
  putJson(`${BASE}/${id}`, body);
export const cancelEntry = (id: number): Promise<Entry> => postJson(`${BASE}/${id}/cancel`);
export const confirmAccount = (id: number, oid: string): Promise<Entry> =>
  postJson(`${BASE}/${id}/account`, { oid });
/** `shown`: wer laut Anzeige dort steht. Ist es inzwischen jemand anderes, lehnt der Server ab. */
export const takeOver = (
  id: number,
  shown: { person_oid: string | null; holder: string },
  devices: DeviceChoice[],
): Promise<Entry> => postJson(`${BASE}/${id}/takeover`, { ...shown, devices });
export const undoAccount = (id: number): Promise<Entry> => postJson(`${BASE}/${id}/account/undo`);
export const addEntryTask = (
  id: number,
  body: { title: string; area: EntryArea; due_on: string },
): Promise<Entry> => postJson(`${BASE}/${id}/tasks`, body);
export const setEntryTask = (
  id: number,
  taskId: number,
  action: "done" | "reopen" | "drop" | "assign",
): Promise<Entry> => postJson(`${BASE}/${id}/tasks/${taskId}/${action}`);
export const exportEntries = (ids: number[]): Promise<void> =>
  downloadFile(`${BASE}/export`, { ids }, "eintritte.xlsx");

export const fetchReported = (): Promise<ReportedPerson[]> => getJson(`${BASE}/reported`);
export const declineReported = (positionId: number): Promise<ReportedPerson[]> =>
  postJson(`${BASE}/reported/${positionId}/decline`);

export const fetchSoftwareChoices = (): Promise<{ id: number; title: string }[]> =>
  getJson(`${TEMPLATES}/software`);
type TemplateInput = Pick<EntryTemplate, "name" | "steps"> & {
  /** Vorlage, deren Mail eine Kopie übernimmt */
  mail_from?: number;
};
export const fetchEntryTemplates = (): Promise<{ templates: EntryTemplate[] }> =>
  getJson(TEMPLATES);
export const saveEntryTemplate = (
  id: number | null,
  body: TemplateInput,
): Promise<EntryTemplate> =>
  id === null
    ? postJson(TEMPLATES, body, { quiet: true })
    : putJson(`${TEMPLATES}/${id}`, body, { quiet: true });
export const deleteEntryTemplate = (id: number): Promise<unknown> =>
  deleteJson(`${TEMPLATES}/${id}`);

/** Tag im Format „JJJJ-MM-TT“, `count` Arbeitstage (Montag bis Freitag) vor `day`. */
export function workdaysBefore(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  for (let left = count; left > 0;) {
    date.setUTCDate(date.getUTCDate() - 1);
    if (date.getUTCDay() % 6 !== 0) {
      left -= 1;
    }
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Name aus der Personalliste oder von der Stelle in Vor- und Nachname, als Vorschlag zum Prüfen:
 * „Beispiel, Ina“ oder „Ina Beispiel“ (das letzte Wort gilt als Nachname).
 */
export function splitName(name: string): { first: string; last: string } {
  const [last, first] = name.split(",").map((part) => part.trim());
  if (first) {
    return { first, last: last ?? "" };
  }
  const words = name.trim().split(/\s+/);
  return { first: words.slice(0, -1).join(" "), last: words.at(-1) ?? "" };
}

/** Frist in Worten, wie sie in der Vorlage steht. */
export function daysText(days: number): string {
  if (days === 0) {
    return "am ersten Tag";
  }
  return days === 1 ? "1 Arbeitstag vorher" : `${days} Arbeitstage vorher`;
}

/** Aufgaben, die das Konto brauchen, aber vor ihm fällig wären. */
export function tooEarly(steps: readonly EntryStep[]): EntryStep[] {
  const account = steps.find((step) => step.kind === "konto");
  return account ? steps.filter((step) => step.needs_account && step.days > account.days) : [];
}

/** Übergabezeit in einem Satz; ohne gemeinsame Tage steht da, dass die Stelle frei ist. */
export function successionText(firstDay: string, leaveOn: string | null): string {
  if (!leaveOn) {
    return `Erster Tag: ${formatDate(firstDay)}`;
  }
  return leaveOn >= firstDay
    ? `Übergabe vom ${formatDate(firstDay)} bis ${formatDate(leaveOn)}`
    : `Keine Übergabezeit: letzter Tag ${formatDate(leaveOn)}, erster Tag ${formatDate(firstDay)}`;
}
