/** IT-Bestand: Abgleich der Stellen mit der Personalliste. */
import { postJson } from "../../api";
import { readPersonnelFile, type ColumnRole, type ImportCandidate } from "../licensing/api";

import type { DeviceChoice, LeavingDevice, PositionDevices } from "./PersonDevices";

const BASE = "/api/inventory/staff-import";

export interface StaffSheet {
  name: string;
  columns: { header: string; role: ColumnRole }[];
  rows: string[][];
}

export interface StaffSheetIn {
  name: string;
  roles: ColumnRole[];
  headers: string[];
  rows: string[][];
}

export type DepartmentAction = "umbenennen" | "entspricht" | "anlegen";

export interface DepartmentChoice {
  cost_center: string;
  action: DepartmentAction;
  department_id: number | null;
}

export interface PersonChoice {
  row_id: string;
  /** null: Zeile weglassen */
  oid: string | null;
}

export type MoveAction = "anpassen" | "umsetzen" | "neu" | "lassen";

export interface MoveChoice {
  row_id: string;
  action: MoveAction;
  position_id: number | null;
}

/** Stellen, die nicht in der Liste stehen: lassen, Person entfernen, löschen, erwartet */
export type ExtraAction = "lassen" | "frei" | "loeschen" | "erwartet";

export interface ExtraChoice {
  position_id: number;
  action: ExtraAction;
}

export interface StaffPlanIn {
  sheets: StaffSheetIn[];
  departments: DepartmentChoice[];
  people: PersonChoice[];
  moves: MoveChoice[];
  extras?: ExtraChoice[];
  /** Was mit den Geräten passiert, wenn eine Person ihre Stelle verlässt */
  devices?: DeviceChoice[];
}

export interface CostCenter {
  cost_center: string;
  rows: number;
  status: "passt" | "gemerkt" | "neu";
  department_id: number | null;
  department_name: string;
  suggestion: {
    action: "umbenennen" | "entspricht";
    department_id: number;
    department_name: string;
    count: number;
    total: number;
  } | null;
}

export interface CostCenters {
  cost_centers: CostCenter[];
  departments: { id: number; name: string; positions: number }[];
  people_error: string;
}

export interface PositionRef {
  id: number;
  number: string;
  name: string;
  department: string;
  person_name: string;
  hardware: number;
  person_oid?: string;
  /** Geräte, über die beim Umsetzen oder Entfernen der Person zu entscheiden ist */
  devices?: LeavingDevice[];
}

export type StaffAction =
  "anlegen" | "besetzen" | "unveraendert" | "wechsel" | "auswahl" | "weglassen";

export interface StaffRow {
  id: string;
  sheet: string;
  line: number;
  name: string;
  cost_center: string;
  staff_group: string;
  title: string;
  department: string;
  department_new: boolean;
  match: string;
  person: ImportCandidate | null;
  candidates: ImportCandidate[];
  chosen: boolean;
  action: StaffAction;
  /** Ohne Konto in Entra: Name als Text auf der Stelle (leer: freie Stelle) */
  no_account: boolean;
  text: string;
  note: string;
  hints: string[];
  position: PositionRef | null;
  current: PositionRef[];
  free: PositionRef[];
  move: MoveAction | null;
  move_position_id: number | null;
}

export interface DepartmentChange {
  cost_center: string;
  action: "passt" | "gemerkt" | DepartmentAction;
  department_id: number | null;
  name: string;
  old_name: string;
}

export interface ExtraRef extends PositionRef {
  /** konto (Person aus Entra), name (Name ohne Konto) oder frei */
  kind: "konto" | "name" | "frei";
  workplaces: number;
  packages: number;
  /** Warum „löschen“ nicht geht (leer: geht) */
  blocker: string;
  /** Vermutlich dieselbe Person wie auf diesen Stellen */
  duplicate_of: string[];
}

export interface StaffPreview {
  rows: StaffRow[];
  departments: DepartmentChange[];
  /** Stellen, die nicht in der Liste stehen */
  extra: ExtraRef[];
  /** Stellen, die absichtlich nicht in der Liste stehen */
  expected: number;
  /** Offene Vorgänge „Zusammenführung prüfen“ */
  reviews_open: number;
  counts: Partial<Record<StaffAction | "wechsel_offen" | "nicht_in_liste", number>>;
  people_error: string;
}

export interface StaffApplyResult {
  created: number;
  filled: number;
  adapted: number;
  moved: number;
  unchanged: number;
  skipped: number;
  departments_created: number;
  departments_renamed: number;
  /** Geräte an verlassenen Stellen: in eine Rückgabe, geblieben, mitgegangen */
  devices_back: number;
  devices_kept: number;
  devices_moved: number;
  freed: number;
  deleted: number;
  marked: number;
  /** Neue Vorgänge „Doppelte Stelle“ */
  duplicates: number;
}

export const readStaffList = (file: File): Promise<{ sheets: StaffSheet[] }> =>
  readPersonnelFile(`${BASE}/read`, file);
export const fetchCostCenters = (body: StaffPlanIn): Promise<CostCenters> =>
  postJson(`${BASE}/cost-centers`, body);
export const previewStaffImport = (body: StaffPlanIn): Promise<StaffPreview> =>
  postJson(`${BASE}/preview`, body);
export const applyStaffImport = (body: StaffPlanIn): Promise<StaffApplyResult> =>
  postJson(`${BASE}/apply`, body);

/** Stelle aus der Vorschau mit den Geräten, über die zu entscheiden ist (leer: keine). */
export function leavingPlaces(refs: readonly PositionRef[]): PositionDevices[] {
  return refs.flatMap((ref) =>
    ref.person_oid && ref.devices?.length
      ? [
          {
            id: ref.id,
            number: ref.number,
            name: ref.name,
            person_oid: ref.person_oid,
            person_name: ref.person_name,
            devices: ref.devices,
            others: [],
          },
        ]
      : [],
  );
}
