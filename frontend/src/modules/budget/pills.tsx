import {
  ITEM_STATUS_LABELS,
  PLAN_TYPE_LABELS,
  PLAN_TYPE_TONES,
  type ItemRow,
  type ItemStatus,
  type PlanType,
} from "./api";

/** Planart im gezeigten Geschäftsjahr (läuft ein Posten weiter, ab dem zweiten Jahr Fixkosten). */
export function rowPlanType(row: ItemRow): PlanType {
  return row.plan_type ?? row.item.plan_type;
}

/** Kennzeichen mit der Planart eines Postens. */
export function PlanTypePill({ type }: { type: PlanType }) {
  return (
    <span className={`pill ${PLAN_TYPE_TONES[type]} budget-pill`}>{PLAN_TYPE_LABELS[type]}</span>
  );
}

// Farben nach der Designrichtlinie: offen braucht noch etwas (orange), Rechnung liegt vor
// wartet (blau), abgeschlossen ist erledigt (grün).
const STATUS_PILLS: Record<ItemStatus, string> = {
  offen: "pill pill-todo",
  rechnung: "pill pill-info",
  abgeschlossen: "pill pill-ok",
};

/** Status als kleines Etikett; ohne Status (Posten läuft im Jahr nicht) ein Strich. */
export function StatusPill({ status }: { status: ItemStatus | null | undefined }) {
  if (!status) {
    return <span className="budget-muted">–</span>;
  }
  return (
    <span className={`${STATUS_PILLS[status]} budget-pill`}>{ITEM_STATUS_LABELS[status]}</span>
  );
}
