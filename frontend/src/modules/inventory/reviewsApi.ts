import { downloadFile, getJson, postJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";

/** Vorgänge „Zusammenführung prüfen“ aus dem Zusammenlegen der Stellenpläne. */
const BASE = "/api/stellenplan/reviews";

export type ReviewKind =
  "doppelt" | "gleiche_person" | "kostenstelle" | "kontingente" | "verknuepfung";
export type ReviewStatus = "offen" | "gelassen" | "erledigt";
export type ReviewAction =
  "zusammenfuehren" | "abteilung" | "umbenennen" | "kontingente" | "lassen";

export const REVIEW_KIND_LABELS: Record<ReviewKind, string> = {
  doppelt: "Doppelte Stelle",
  gleiche_person: "Gleiche Person auf mehreren Stellen",
  kostenstelle: "Kostenstelle ohne Abteilung",
  kontingente: "Kontingente ohne Abteilung",
  verknuepfung: "Verknüpfung widerspricht der Person",
};

export interface ReviewPosition {
  id: number;
  number: string;
  name: string;
  department: string;
  person_oid: string | null;
  person_name: string;
  person_text: string;
  staff_group: string;
  hardware: number;
  workplaces: number;
  /** Lizenz-Teil der Stelle (ID in der Lizenzverwaltung) und geplante Pakete */
  license_id: number | null;
  packages: string[];
}

export interface PositionReview {
  id: number;
  kind: ReviewKind;
  kind_label: string;
  status: ReviewStatus;
  /** Was nicht stimmt, in einem Satz */
  summary: string;
  positions: ReviewPosition[];
  department_id: number | null;
  department: string;
  detail: Record<string, unknown>;
  /** Aktionen, die der Server für diesen Vorgang anbietet */
  actions: { action: ReviewAction; label: string }[];
  /** Kostenstelle: weitere offene Vorgänge mit derselben Kostenstelle (werden mitentschieden) */
  same_cost?: number;
  created_at: string;
  closed_at: string | null;
  closed_by: string;
  resolution: string;
}

export interface ReviewList {
  items: PositionReview[];
  open_counts: Partial<Record<ReviewKind, number>>;
}

export const fetchReviews = (status: "offen" | "erledigt" | "alle"): Promise<ReviewList> =>
  getJson(`${BASE}?status=${status}`);
export const mergeReview = (id: number, keepId: number, mergeId: number): Promise<PositionReview> =>
  postJson(`${BASE}/${id}/zusammenfuehren`, { keep_id: keepId, merge_id: mergeId });
export const setReviewDepartment = (
  id: number,
  departmentId: number,
  remember: boolean,
): Promise<PositionReview> =>
  postJson(`${BASE}/${id}/abteilung`, { department_id: departmentId, remember });
export const renameReviewDepartment = (id: number, name: string): Promise<PositionReview> =>
  postJson(`${BASE}/${id}/umbenennen`, { name });
export const moveReviewQuotas = (id: number, departmentId: number): Promise<PositionReview> =>
  postJson(`${BASE}/${id}/kontingente`, { department_id: departmentId });
export const keepReview = (id: number, reason: string): Promise<PositionReview> =>
  postJson(`${BASE}/${id}/lassen`, { reason });
export const reopenReview = (id: number): Promise<PositionReview> =>
  postJson(`${BASE}/${id}/oeffnen`);
/** Mehrfachaktion: bewusst so lassen (mit Grund) oder Kostenstellen einer Abteilung zuordnen */
export type ReviewBulk =
  | { ids: number[]; action: "lassen"; reason: string }
  | { ids: number[]; action: "abteilung"; department_id: number; remember: boolean };
export const previewReviewBulk = (body: ReviewBulk): Promise<BulkPreview> =>
  postJson(`${BASE}/bulk/preview`, body, { quiet: true });
export const applyReviewBulk = (body: ReviewBulk): Promise<BulkDone> =>
  postJson(`${BASE}/bulk/apply`, body);
export const exportReviews = (
  status: "offen" | "erledigt" | "alle",
  ids?: number[],
): Promise<void> =>
  downloadFile(
    `${BASE}/export`,
    ids ? { ids, status } : { ids: null, status },
    "zusammenfuehrung.xlsx",
  );
/** Sucht doppelte Stellen; neue Funde werden Vorgänge „Doppelte Stelle“. */
export const searchDuplicates = (): Promise<{ created: number }> =>
  postJson(`${BASE}/doppelte`, {});
export const fetchReviewDepartments = (): Promise<{ id: number; name: string }[]> =>
  getJson(`${BASE}/departments`);
