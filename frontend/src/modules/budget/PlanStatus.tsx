import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { BUDGET_ITEMS_PATH, BUDGET_SETTINGS_PATH } from "../../navigation";
import {
  formatEuro,
  PLAN_TYPE_LABELS,
  type PlanStatus,
  type PlanType,
  type PlanTypeStatus,
} from "./api";

/** Link in die Budgetposten, gefiltert nach Planart und Geschäftsjahr. */
export function planTypeItemsPath(type: PlanType, year: number): string {
  return `${BUDGET_ITEMS_PATH}?planart=${type}&jahr=${year}`;
}

/** Anteil in ganzen Prozent, nie negativ. */
function percent(part: number, whole: number): number {
  return whole > 0 ? Math.max(0, Math.round((part / whole) * 100)) : 0;
}

function signed(cents: number): string {
  if (cents === 0) return formatEuro(0);
  return `${cents > 0 ? "+" : "−"}${formatEuro(Math.abs(cents))}`;
}

/**
 * Planung und Ist eines Geschäftsjahrs nach Planart: Rahmen, Geplant, Erwartet und
 * Spielraum, ein Balken über den Rahmen und die Tabelle je Planart.
 */
export function PlanStatusPanel({
  plan,
  year,
  yearLabel,
  yearName,
  canSetFrame,
  showRecent = false,
}: {
  plan: PlanStatus;
  year: number;
  yearLabel: string;
  yearName: string;
  /** Darf den Rahmen eintragen (Budgetverwalter): zeigt den Weg dorthin. */
  canSetFrame: boolean;
  /** Zuletzt ungeplant dazugekommene Posten zeigen (Übersicht). */
  showRecent?: boolean;
}) {
  const byType = Object.fromEntries(plan.types.map((entry) => [entry.plan_type, entry])) as Record<
    PlanType,
    PlanTypeStatus
  >;
  const fix = byType.fix;
  const planned = byType.geplant;
  const unplanned = byType.ungeplant;
  const frame = plan.frame_cents;
  const buffer = plan.buffer_cents;
  const room = plan.room_cents;
  const bufferFree = buffer === null ? null : buffer - unplanned.expected_cents;
  const segments =
    frame !== null && frame > 0
      ? [
          { key: "fix", label: "Fixkosten", cents: fix.plan_cents ?? 0 },
          { key: "geplant", label: "Geplant zusätzlich", cents: planned.plan_cents ?? 0 },
          { key: "ungeplant", label: "Ungeplant erwartet", cents: unplanned.expected_cents },
          { key: "frei", label: "Puffer noch frei", cents: Math.max(0, bufferFree ?? 0) },
        ]
      : [];
  const barTotal = Math.max(
    frame ?? 0,
    segments.reduce((sum, entry) => sum + entry.cents, 0),
  );
  const rows: {
    type: PlanType;
    status: PlanTypeStatus;
  }[] = [
    { type: "fix", status: fix },
    { type: "geplant", status: planned },
  ];

  return (
    <section className="panel budget-section" aria-labelledby="budget-planung-ist">
      <div className="budget-section-head">
        <h2 id="budget-planung-ist">Planung und Ist {yearName}</h2>
        {frame === null && canSetFrame && <Link to={BUDGET_SETTINGS_PATH}>Rahmen eintragen</Link>}
      </div>
      <dl className="budget-cards budget-plan-cards">
        <div className="budget-card">
          <dt>
            Rahmen <InfoTip term="budget.rahmen" />
          </dt>
          <dd className="budget-card-value">{frame === null ? "–" : formatEuro(frame)}</dd>
          <dd className="budget-card-sub">
            {frame === null ? `Für ${yearLabel} ${yearName} ist noch keiner eingetragen.` : " "}
          </dd>
        </div>
        <div className="budget-card">
          <dt>
            Geplant <InfoTip term="budget.geplant" />
          </dt>
          <dd className="budget-card-value">{formatEuro(plan.planned_cents)}</dd>
          <dd className="budget-card-sub">Fixkosten und geplant zusätzlich</dd>
        </div>
        <div className="budget-card">
          <dt>
            Erwartet bis Jahresende <InfoTip term="budget.erwartet" />
          </dt>
          <dd className="budget-card-value">{formatEuro(plan.expected_cents)}</dd>
          <dd className="budget-card-sub">davon gebucht {formatEuro(plan.actual_cents)}</dd>
        </div>
        <div className="budget-card">
          <dt>
            Spielraum <InfoTip term="budget.spielraum" />
          </dt>
          <dd
            className={
              room === null
                ? "budget-card-value"
                : room < 0
                  ? "budget-card-value budget-bad"
                  : "budget-card-value budget-ok"
            }
          >
            {room === null ? "–" : signed(room)}
          </dd>
          <dd className="budget-card-sub">
            {room === null
              ? "braucht einen Rahmen"
              : room < 0
                ? "Erwartet liegt über dem Rahmen"
                : "Rahmen minus Erwartet"}
          </dd>
        </div>
      </dl>

      {segments.length > 0 && (
        <div className="budget-frame">
          <div
            className="budget-frame-bar"
            role="img"
            aria-label={`Rahmen ${formatEuro(frame ?? 0)}: ${segments
              .map((entry) => `${entry.label} ${formatEuro(entry.cents)}`)
              .join(", ")}`}
          >
            {segments.map((entry) =>
              entry.cents > 0 ? (
                <span
                  key={entry.key}
                  className={`budget-frame-part budget-frame-${entry.key}`}
                  style={{ width: `${(entry.cents / barTotal) * 100}%` }}
                />
              ) : null,
            )}
          </div>
          <ul className="budget-frame-legend">
            {segments.map((entry) => (
              <li key={entry.key}>
                <span className={`budget-frame-key budget-frame-${entry.key}`} aria-hidden="true" />
                {entry.label} {formatEuro(entry.cents)}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="table-wrap card-wrap budget-table">
        <table className="table-cards">
          <caption className="visually-hidden">
            Plan, Ist und Erwartet je Planart im {yearLabel} {yearName}
          </caption>
          <thead>
            <tr>
              <th scope="col">
                Planart <InfoTip term="budget.planart" />
              </th>
              <th scope="col" className="betrag">
                Plan
              </th>
              <th scope="col" className="betrag">
                Ist
              </th>
              <th scope="col" className="betrag">
                Erwartet
              </th>
              <th scope="col" className="betrag">
                Abweichung
              </th>
              <th scope="col">Posten</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ type, status }) => {
              const diff = status.expected_cents - (status.plan_cents ?? 0);
              return (
                <tr key={type}>
                  <th scope="row">
                    <span className={`budget-frame-key budget-frame-${type}`} aria-hidden="true" />
                    {PLAN_TYPE_LABELS[type]}
                  </th>
                  <td className="betrag" data-label="Plan">
                    {formatEuro(status.plan_cents ?? 0)}
                  </td>
                  <td className="betrag" data-label="Ist">
                    {formatEuro(status.actual_cents)}
                  </td>
                  <td className="betrag" data-label="Erwartet">
                    {formatEuro(status.expected_cents)}
                  </td>
                  <td className={diff > 0 ? "betrag budget-bad" : "betrag"} data-label="Abweichung">
                    {signed(diff)}
                  </td>
                  <td data-label="Posten">
                    <Link to={planTypeItemsPath(type, year)}>{status.items} Posten</Link>
                  </td>
                </tr>
              );
            })}
            {buffer !== null && (
              <tr className="budget-plan-buffer">
                <th scope="row">
                  Puffer für Ungeplantes <InfoTip term="budget.puffer" />
                </th>
                <td className="betrag" data-label="Plan">
                  {signed(buffer)}
                </td>
                <td className="betrag" data-label="Ist">
                  –
                </td>
                <td className="betrag" data-label="Erwartet">
                  –
                </td>
                <td className="small budget-muted" data-label="Abweichung" colSpan={2}>
                  Rahmen minus Fixkosten und geplant zusätzlich
                </td>
              </tr>
            )}
            <tr>
              <th scope="row">
                <span className="budget-frame-key budget-frame-ungeplant" aria-hidden="true" />
                {PLAN_TYPE_LABELS.ungeplant}
              </th>
              <td className="betrag" data-label="Plan">
                –
              </td>
              <td className="betrag" data-label="Ist">
                {formatEuro(unplanned.actual_cents)}
              </td>
              <td className="betrag" data-label="Erwartet">
                {formatEuro(unplanned.expected_cents)}
              </td>
              <td
                className={
                  buffer !== null && unplanned.expected_cents > buffer
                    ? "betrag budget-bad"
                    : "betrag"
                }
                data-label="Abweichung"
              >
                {buffer !== null && buffer > 0
                  ? `${percent(unplanned.expected_cents, buffer)} % des Puffers`
                  : "–"}
              </td>
              <td data-label="Posten">
                <Link to={planTypeItemsPath("ungeplant", year)}>{unplanned.items} Posten</Link>
              </td>
            </tr>
            {plan.loose_contracts_cents > 0 && (
              <tr>
                <th scope="row">Verträge ohne Budgetposten</th>
                <td className="betrag" data-label="Plan">
                  –
                </td>
                <td className="betrag" data-label="Ist">
                  –
                </td>
                <td className="betrag" data-label="Erwartet">
                  {formatEuro(plan.loose_contracts_cents)}
                </td>
                <td data-label="Abweichung" colSpan={2} />
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Summe</th>
              <td className="betrag" data-label="Plan">
                {formatEuro(plan.planned_cents)}
              </td>
              <td className="betrag" data-label="Ist">
                {formatEuro(plan.actual_cents)}
              </td>
              <td className="betrag" data-label="Erwartet">
                {formatEuro(plan.expected_cents)}
              </td>
              <td
                className={room !== null && room < 0 ? "betrag budget-bad" : "betrag"}
                data-label="Abweichung"
                colSpan={2}
              >
                {room === null ? "" : `Spielraum ${signed(room)}`}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {showRecent && plan.unplanned_recent.length > 0 && (
        <div className="budget-plan-recent">
          <h3>Zuletzt ungeplant dazugekommen</h3>
          <ul className="budget-list">
            {plan.unplanned_recent.map((entry) => (
              <li key={entry.id}>
                <span>
                  <Link to={`${BUDGET_ITEMS_PATH}/${entry.id}?jahr=${year}`}>{entry.name}</Link>
                  <span className="budget-muted budget-line">
                    <span className="mono">{entry.number}</span>
                    {entry.partner_name ? ` · ${entry.partner_name}` : ""} · angelegt{" "}
                    {new Date(entry.created_at).toLocaleDateString("de-DE")}
                  </span>
                </span>
                <span className="betrag">{formatEuro(entry.expected_cents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
