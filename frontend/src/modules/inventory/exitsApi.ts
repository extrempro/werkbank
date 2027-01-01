import type { DepartmentRef } from "./api";
import { getJson, postJson } from "../../api";
import type { Return } from "./issuesApi";

/** Austritte: ein Vorgang je Person mit inaktivem Konto, über alle Bereiche. */
const BASE = "/api/inventory/exits";

export type ExitKind = "stelle" | "geraete" | "lizenz" | "kontingent" | "software";
export type ExitState = "offen" | "abgeschlossen" | "kein_austritt" | "wieder_aktiv";

export const EXIT_KINDS: Record<ExitKind, string> = {
  stelle: "Stelle",
  geraete: "Geräte",
  lizenz: "Lizenz",
  kontingent: "Kontingent",
  software: "Software",
};

/** Wer den Teil erledigt */
export const EXIT_AREAS: Record<ExitKind, string> = {
  stelle: "IT-Bestand oder Lizenzen",
  geraete: "IT-Bestand",
  lizenz: "Lizenzen",
  kontingent: "Lizenzen",
  software: "Software",
};

export const EXIT_STATES: Record<ExitState, { label: string; pill: string }> = {
  offen: { label: "offen", pill: "pill-todo" },
  abgeschlossen: { label: "abgeschlossen", pill: "pill-ok" },
  kein_austritt: { label: "kein Austritt", pill: "pill-neutral" },
  wieder_aktiv: { label: "Konto wieder aktiv", pill: "pill-neutral" },
};

export interface ExitSummary {
  id: number;
  person_oid: string;
  person_name: string;
  person_upn: string;
  reason: "deaktiviert" | "geloescht";
  since: string;
  state: ExitState;
  /** Grund bei „Kein Austritt“ */
  note: string;
  parts: { kind: ExitKind; done: boolean }[];
  /** Etwas Offenes, das du erledigen darfst */
  mine: boolean;
  closed_at: string | null;
}

export interface ExitPart {
  kind: ExitKind;
  done: boolean;
  /** Einzelheiten gibt es nur zum eigenen Bereich */
  visible: boolean;
  can_edit: boolean;
  done_at: string | null;
  done_by: string;
}

export interface ExitPosition {
  id: number;
  number: string;
  name: string;
  department: string;
  department_ref: DepartmentRef | null;
  license_id: number | null;
  kept: boolean;
}

export interface Exit extends ExitSummary {
  details: ExitPart[];
  closed_by: string;
  can_decide: boolean;
  positions: ExitPosition[];
  returns: Return[];
  packages: string[];
  quotas: { id: number; name: string }[];
  software: { id: number; name: string; quota_name: string; follows: boolean }[];
}

export const fetchExits = (): Promise<{ exits: ExitSummary[] }> => getJson(BASE);
export const fetchExit = (id: number): Promise<Exit> => getJson(`${BASE}/${id}`);
export const freeExitPosition = (id: number, positionId: number): Promise<Exit> =>
  postJson(`${BASE}/${id}/position/free`, { position_id: positionId });
export const keepExitPosition = (id: number, positionId: number): Promise<Exit> =>
  postJson(`${BASE}/${id}/position/keep`, { position_id: positionId });
export const removeExitQuotas = (id: number): Promise<Exit> =>
  postJson(`${BASE}/${id}/quotas/remove`);
export const removeExitSoftware = (id: number): Promise<Exit> =>
  postJson(`${BASE}/${id}/software/remove`);
export const closeAsNoExit = (id: number, reason: string): Promise<Exit> =>
  postJson(`${BASE}/${id}/none`, { reason });
export const reopenExit = (id: number): Promise<Exit> => postJson(`${BASE}/${id}/reopen`);
