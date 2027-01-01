import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";

const BASE = "/api/responsibilities";
const QUIET = { quiet: true };

export type SubjectKind = "software" | "laufwerk" | "team";
/** Stelle (Regel), Person direkt (Ausnahme) oder Ansprechpartner von außen */
export type PersonKind = "stelle" | "intern" | "extern";

export const KIND_LABELS: Record<SubjectKind, string> = {
  software: "Software",
  laufwerk: "Laufwerk",
  team: "Team",
};

/** Mehrzahl für Filter und Gruppen */
export const KIND_PLURAL: Record<SubjectKind, string> = {
  software: "Software",
  laufwerk: "Laufwerke",
  team: "Teams",
};

export interface ResponsibilityRole {
  id: number;
  name: string;
  description: string;
  for_software: boolean;
  for_drive: boolean;
  for_team: boolean;
  required_software: boolean;
  required_drive: boolean;
  required_team: boolean;
  allow_external: boolean;
  offered: boolean;
  position: number;
  /** Wie oft vergeben */
  used: number;
}

export type RoleInput = Omit<ResponsibilityRole, "id" | "position" | "used">;

export interface ResponsiblePerson {
  id: number;
  role_id: number;
  role: string;
  kind: PersonKind;
  oid: string | null;
  name: string;
  budget_contact_id: number | null;
  partner_name: string;
  function: string;
  email: string;
  phone: string;
  /** Stelle: Kennung, „Nummer Bezeichnung“, Link (nur mit Leserecht im IT-Bestand) */
  position_id?: number | null;
  position_label?: string;
  /** Abteilung der Stelle */
  department_id?: number | null;
  position_link?: string | null;
  /** Stelle ohne Person */
  vacant?: boolean;
  /** Person direkt, der beim Umzug keine Stelle zuzuordnen war */
  needs_position?: boolean;
}

/** Besitzer eines Teams aus Entra (Stand des letzten Abgleichs) */
export interface TeamOwner {
  oid: string;
  name: string;
  enabled: boolean;
}

export interface Subject {
  id: number;
  kind: SubjectKind;
  title: string;
  /** Laufwerk: Pfad; Software: Hersteller */
  detail: string;
  /** Seite der Software */
  link: string | null;
  retired: boolean;
  people: ResponsiblePerson[];
  /** Nur Teams */
  owners: TeamOwner[];
  hints: string[];
  can_edit: boolean;
  created_at: string;
}

export interface SubjectDetail extends Subject {
  drive: { name: string; path: string; note: string } | null;
  team: {
    group_oid: string;
    description: string;
    synced_at: string | null;
    sync_error: string;
    gone: boolean;
  } | null;
}

export interface SubjectList {
  items: Subject[];
  roles: ResponsibilityRole[];
  can_edit_roles: boolean;
  can_add_drives: boolean;
  can_add_teams: boolean;
  /** Abteilungen der zuständigen Stellen, für den Filter */
  departments?: { id: number; name: string }[];
}

export interface TeamChoice {
  group_oid: string;
  name: string;
  description: string;
  /** Schon eingetragen */
  taken: boolean;
}

export interface DriveInput {
  name: string;
  path: string;
  note: string;
}

export interface PersonInput {
  role_id: number;
  kind: PersonKind;
  oid?: string;
  name?: string;
  budget_contact_id?: number;
  position_id?: number;
}

export interface PositionChoice {
  id: number;
  number: string;
  name: string;
  /** Wer die Stelle besetzt (leer: unbesetzt) */
  person: string;
  oid: string | null;
}

/** Zuständige Stelle mit der Person, die sie gerade besetzt (leer: unbesetzt) */
export interface PositionRef {
  id: number;
  label: string;
  person: string;
  oid: string | null;
  /** Seite der Stelle, nur wer sie öffnen darf */
  link: string | null;
}

export interface PersonChoice {
  oid: string;
  name: string;
  upn: string;
  department: string;
  enabled: boolean;
}

export interface ContactChoice {
  id: number;
  name: string;
  partner_name: string;
  function: string;
}

/** Wen eine Mehrfachaktion betrifft: eine Stelle oder eine Person direkt */
export type PersonRef =
  | { kind: "stelle"; position_id: number; name?: string }
  | { kind: "person"; oid: string; name: string };

export type SubjectBulk =
  | { ids: number[]; action: "hinzufuegen"; role_id: number; person: PersonRef }
  | { ids: number[]; action: "entfernen"; person: PersonRef }
  | { ids: number[]; action: "ersetzen"; person: PersonRef; new_person: PersonRef }
  | { ids: number[]; action: "loeschen" };

export function fetchSubjects(): Promise<SubjectList> {
  return getJson(BASE);
}

export function fetchSubject(id: number): Promise<SubjectDetail> {
  return getJson(`${BASE}/subjects/${id}`);
}

export function createDrive(body: DriveInput): Promise<SubjectDetail> {
  return postJson(`${BASE}/drives`, body, QUIET);
}

export function updateDrive(id: number, body: DriveInput): Promise<SubjectDetail> {
  return putJson(`${BASE}/subjects/${id}/drive`, body, QUIET);
}

/** Laufwerk löschen bzw. Team austragen (in Entra ändert sich nichts). */
export function deleteDrive(id: number): Promise<{ title: string }> {
  return deleteJson(`${BASE}/subjects/${id}`, QUIET);
}

export function searchTeams(query: string): Promise<TeamChoice[]> {
  return getJson(`${BASE}/choices/teams?q=${encodeURIComponent(query)}`);
}

export function createTeam(groupOid: string): Promise<SubjectDetail> {
  return postJson(`${BASE}/teams`, { group_oid: groupOid }, QUIET);
}

export function refreshTeam(id: number): Promise<SubjectDetail> {
  return postJson(`${BASE}/subjects/${id}/team/refresh`, {}, QUIET);
}

export function addPerson(id: number, body: PersonInput): Promise<SubjectDetail> {
  return postJson(`${BASE}/subjects/${id}/people`, body, QUIET);
}

export function changePersonRole(
  id: number,
  personId: number,
  roleId: number,
): Promise<SubjectDetail> {
  return putJson(`${BASE}/subjects/${id}/people/${personId}`, { role_id: roleId }, QUIET);
}

export function removePerson(id: number, personId: number): Promise<SubjectDetail> {
  return deleteJson(`${BASE}/subjects/${id}/people/${personId}`, QUIET);
}

export function searchPeople(query: string): Promise<PersonChoice[]> {
  return getJson(`${BASE}/choices/people?q=${encodeURIComponent(query)}`);
}

export function searchPositions(query: string): Promise<PositionChoice[]> {
  return getJson(`${BASE}/choices/positions?q=${encodeURIComponent(query)}`);
}

/** Person direkt: Stelle zuordnen oder (ohne Stelle) bewusst als Person lassen. */
export function assignPosition(
  id: number,
  personId: number,
  positionId: number | null,
): Promise<SubjectDetail> {
  return putJson(
    `${BASE}/subjects/${id}/people/${personId}/stelle`,
    { position_id: positionId },
    QUIET,
  );
}

export function searchContacts(query: string): Promise<ContactChoice[]> {
  return getJson(`${BASE}/choices/contacts?q=${encodeURIComponent(query)}`);
}

export function fetchRoles(): Promise<ResponsibilityRole[]> {
  return getJson(`${BASE}/roles`);
}

export function createRole(body: RoleInput): Promise<ResponsibilityRole[]> {
  return postJson(`${BASE}/roles`, body, QUIET);
}

export function updateRole(id: number, body: RoleInput): Promise<ResponsibilityRole[]> {
  return putJson(`${BASE}/roles/${id}`, body, QUIET);
}

export function deleteRole(id: number): Promise<ResponsibilityRole[]> {
  return deleteJson(`${BASE}/roles/${id}`, QUIET);
}

export function mergeRole(id: number, targetId: number): Promise<ResponsibilityRole[]> {
  return postJson(`${BASE}/roles/${id}/merge`, { target_id: targetId }, QUIET);
}

export function orderRoles(ids: number[]): Promise<ResponsibilityRole[]> {
  return putJson(`${BASE}/roles-order`, { ids }, QUIET);
}

export function previewSubjectBulk(body: SubjectBulk): Promise<BulkPreview> {
  return postJson(`${BASE}/bulk/preview`, body, QUIET);
}

export function applySubjectBulk(body: SubjectBulk): Promise<BulkDone> {
  return postJson(`${BASE}/bulk/apply`, body);
}

/** Zuständigkeiten als Excel-Datei (alle oder die gewählten). */
export function exportSubjects(ids: number[] | null): Promise<void> {
  return downloadFile(`${BASE}/export`, { ids }, "zustaendigkeiten.xlsx");
}

/** Rollen, die für eine Art angeboten werden (und, wenn verlangt, Externe erlauben). */
export function rolesFor(
  roles: ResponsibilityRole[],
  kind: SubjectKind,
  external = false,
): ResponsibilityRole[] {
  return roles.filter(
    (role) =>
      role.offered &&
      (kind === "software"
        ? role.for_software
        : kind === "team"
          ? role.for_team
          : role.for_drive) &&
      (!external || role.allow_external),
  );
}

// --- Zuständigkeiten am Ticket --------------------------------------------------------------

export interface TicketReason {
  word: string;
  kind: "name" | "pfad";
}

export interface TicketSuggestion {
  subject_id: number;
  kind: SubjectKind;
  title: string;
  reasons: TicketReason[];
}

export interface TicketLinked {
  subject_id: number;
  kind: SubjectKind;
  title: string;
  detail: string;
  people: ResponsiblePerson[];
  owners: TeamOwner[];
  hints: string[];
  created_by_name: string;
  created_at: string;
}

export interface TicketChoice {
  subject_id: number;
  kind: SubjectKind;
  title: string;
}

export interface TicketResponsibilities {
  can_edit: boolean;
  linked: TicketLinked[];
  suggestions: TicketSuggestion[];
  choices: TicketChoice[];
}

export function fetchTicketResponsibilities(number: number): Promise<TicketResponsibilities> {
  return getJson(`${BASE}/tickets/${number}`);
}

export function linkTicketSubject(
  number: number,
  subjectId: number,
): Promise<TicketResponsibilities> {
  return postJson(`${BASE}/tickets/${number}/links`, { subject_id: subjectId }, QUIET);
}

export function unlinkTicketSubject(
  number: number,
  subjectId: number,
): Promise<TicketResponsibilities> {
  return deleteJson(`${BASE}/tickets/${number}/links/${subjectId}`, QUIET);
}

export function dismissTicketSubject(
  number: number,
  subjectId: number,
): Promise<TicketResponsibilities> {
  return postJson(`${BASE}/tickets/${number}/dismiss/${subjectId}`, undefined, QUIET);
}

export interface SubjectTicket {
  number: number;
  subject: string;
  status: string;
  open: boolean;
  updated_at: string;
}

export function fetchSubjectTickets(
  id: number,
): Promise<{ items: SubjectTicket[]; hidden: number }> {
  return getJson(`${BASE}/subjects/${id}/tickets`);
}

/** Seite der Zuständigkeiten mit geöffnetem Gegenstand */
export function subjectPath(id: number): string {
  return `/bestand/zustaendigkeiten?auswahl=${id}`;
}
