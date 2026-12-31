import { useEffect, useId, useState } from "react";
import { errorText } from "../../api";
import {
  fetchInventoryStatistics,
  percentText,
  type InventoryStatistics,
  type StatChart,
  type StatCount,
  type StatFilterKey,
  type StatFilters,
} from "./api";
import { Loading } from "../../components/Loading";

type ChartForm = "balken" | "tabelle";
/** Der Standort steht über allen Reitern */
type OwnKey = Exclude<StatFilterKey, "site">;

const NO_FILTERS: Record<OwnKey, number | null> = { maker: null, kind: null, department: null };

const FIELDS: Record<
  OwnKey,
  { label: string; all: string; list: "makers" | "kinds" | "departments" }
> = {
  maker: { label: "Hersteller", all: "Alle Hersteller", list: "makers" },
  kind: { label: "Art", all: "Alle Arten", list: "kinds" },
  department: { label: "Abteilung", all: "Alle Abteilungen", list: "departments" },
};

/** Waagerechte Balken: Name, Balken, Zahl. Mit Filter ist jeder Balken ein Knopf. */
function Bars({
  items,
  total,
  onPick,
  picked,
}: {
  items: StatCount[];
  total: number;
  onPick: ((item: StatCount) => void) | null;
  picked: number | null;
}) {
  const max = Math.max(1, ...items.map((item) => item.count));
  return (
    <ul className="stat-bars">
      {items.map((item) => {
        const content = (
          <>
            <span className="stat-bar-label">
              {item.label}
              {item.warn && <span className="visually-hidden"> (hervorgehoben)</span>}
            </span>
            <span className="stat-bar-track" aria-hidden="true">
              <span
                className={item.warn ? "stat-bar stat-bar-warn" : "stat-bar"}
                style={{ width: `${Math.max(1, (item.count / max) * 100)}%` }}
              />
            </span>
            <span className="stat-bar-value">{item.count}</span>
          </>
        );
        const title = `${item.label}: ${item.count} (${percentText(item.count, total)})`;
        const canPick = onPick !== null && item.value !== null && item.value !== undefined;
        return (
          <li key={item.label} title={title}>
            {canPick ? (
              <button
                type="button"
                className="stat-bar-button"
                aria-pressed={picked === item.value}
                onClick={() => onPick(item)}
              >
                {content}
              </button>
            ) : (
              content
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Der Standort gilt für die ganze Seite, und „ohne“ gibt es dort nicht: Der Balken filtert nicht. */
const withoutNone = (chart: StatChart): StatChart => ({
  ...chart,
  items: chart.items.map((item) => (item.value === 0 ? { ...item, value: null } : item)),
});

/** Eine Auswertung: Titel, Umschalter Balken/Tabelle, Hinweis. */
function ChartCard({
  chart,
  form,
  onForm,
  onPick,
  picked,
}: {
  chart: StatChart;
  form: ChartForm;
  onForm: (value: ChartForm) => void;
  onPick: ((item: StatCount) => void) | null;
  picked: number | null;
}) {
  const headingId = useId();
  const total = chart.items.reduce((sum, item) => sum + item.count, 0);
  return (
    <section className="panel stat-card" aria-labelledby={headingId}>
      <div className="panel-head stat-head">
        <h2 id={headingId}>{chart.title}</h2>
        <div className="chips" role="group" aria-label={`Darstellung: ${chart.title}`}>
          {(["balken", "tabelle"] as const).map((value) => (
            <button
              key={value}
              type="button"
              className="chip chip-filter"
              aria-pressed={form === value}
              onClick={() => onForm(value)}
            >
              {value === "balken" ? "Balken" : "Tabelle"}
            </button>
          ))}
        </div>
      </div>
      <div className="detail-body">
        {total === 0 ? (
          <p className="empty">Keine Daten.</p>
        ) : form === "balken" ? (
          <Bars items={chart.items} total={total} onPick={onPick} picked={picked} />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">{chart.title}</th>
                  <th scope="col" className="num">
                    {chart.unit}
                  </th>
                  <th scope="col" className="num">
                    Anteil
                  </th>
                </tr>
              </thead>
              <tbody>
                {chart.items.map((item) => (
                  <tr key={item.label}>
                    <td>
                      {item.label}
                      {item.warn && <span className="pill pill-todo stat-warn">beachten</span>}
                    </td>
                    <td className="num">{item.count}</td>
                    <td className="num">{percentText(item.count, total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {chart.note && <p className="small stat-note">{chart.note}</p>}
      </div>
    </section>
  );
}

/** Reiter „Geräte im Detail“: Auswertungen zum Nachschlagen, z. B. für einen Bericht. */
export function StatisticsDetails({
  site,
  onSite,
}: {
  site: string;
  onSite: (site: string) => void;
}) {
  const [own, setOwn] = useState(NO_FILTERS);
  const [loaded, setLoaded] = useState<{ key: string; data: InventoryStatistics } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [forms, setForms] = useState<Record<string, ChartForm>>({});
  const filters: StatFilters = { ...own, site: site === "" ? null : Number(site) };
  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    let active = true;
    fetchInventoryStatistics(filters).then(
      (result) => {
        if (active) {
          setFailed(null);
          setLoaded({ key: filterKey, data: result });
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Statistik konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey]);

  // Beim Neuladen bleibt der alte Stand stehen, damit die Seite nicht springt
  const data = loaded?.data;
  const setFilter = (key: StatFilterKey, value: number | null) =>
    key === "site" ? onSite(value === null ? "" : String(value)) : setOwn({ ...own, [key]: value });
  const keys = Object.keys(FIELDS) as OwnKey[];

  if (failed) {
    return (
      <p role="alert" className="hint-box hint-bad">
        {failed}
      </p>
    );
  }
  if (!data) {
    return <Loading page />;
  }
  return (
    <>
      <section className="panel stat-filters no-print" aria-label="Geräte eingrenzen">
        {keys.map((key) => (
          <label key={key} className="filter-field">
            {FIELDS[key].label}
            <select
              value={own[key] ?? ""}
              onChange={(event) =>
                setFilter(key, event.target.value === "" ? null : Number(event.target.value))
              }
            >
              <option value="">{FIELDS[key].all}</option>
              {data[FIELDS[key].list].map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name} ({option.count})
                </option>
              ))}
            </select>
          </label>
        ))}
        {keys.some((key) => own[key] !== null) && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setOwn(NO_FILTERS)}
          >
            Filter aufheben
          </button>
        )}
        <p className="small stat-loading" role="status">
          {loaded?.key !== filterKey
            ? "Wird aktualisiert …"
            : `${data.total} ${data.total === 1 ? "aktives Gerät" : "aktive Geräte"}`}
        </p>
      </section>
      <div className="stat-cards">
        {data.charts.map((chart) => {
          const key = chart.filter;
          return (
            <ChartCard
              key={chart.key}
              chart={key === "site" ? withoutNone(chart) : chart}
              form={forms[chart.key] ?? "balken"}
              onForm={(value) => setForms({ ...forms, [chart.key]: value })}
              picked={key ? filters[key] : null}
              onPick={
                key
                  ? (item) =>
                      setFilter(key, filters[key] === item.value ? null : (item.value ?? null))
                  : null
              }
            />
          );
        })}
      </div>
    </>
  );
}
