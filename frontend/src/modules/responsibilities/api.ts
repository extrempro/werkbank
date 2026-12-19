import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";

const BASE = "/api/responsibilities";
const QUIET = { quiet: true };

export type SubjectKind = "software" | "laufwerk";
export type PersonKind = "intern" | "extern";

export const KIND_LABELS: Record<SubjectKind, string> = {
  software: "Software",
  laufwerk: "Laufwerk",
};

/** Mehrzahl für Filter und Gruppen */
export const KIND_PLURAL: Record<SubjectKind, string> = {
  software: "Software",
  laufwerk: "Laufwerke",
};

export interface ResponsibilityRole {
  id: number;
  name: string;
  description: string;
  for_software: boolean;
  for_drive: boolean;
  required_software: boolean;
  required_drive: boolean;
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
  hints: string[];
  can_edit: boolean;
  created_at: string;
}

export interface SubjectDetail extends Subject {
  drive: { name: string; path: string; note: string } | null;
}

export interface SubjectList {
  items: Subject[];
  roles: ResponsibilityRole[];
  can_edit_roles: boolean;
  can_add_drives: boolean;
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

export interface PersonRef {
  oid: string;
  name: string;
}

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

export function deleteDrive(id: number): Promise<{ title: string }> {
  return deleteJson(`${BASE}/subjects/${id}`, QUIET);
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
      (kind === "software" ? role.for_software : role.for_drive) &&
      (!external || role.allow_external),
  );
}
