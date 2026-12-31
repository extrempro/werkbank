import { useEffect, useMemo, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { CheckChips } from "../../components/Field";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { SearchField } from "../../components/SearchField";
import { Tabs, tabIds } from "../../components/Tabs";
import { useSearchParam } from "../../router";
import { PlanStatusPanel } from "./PlanStatus";
import {
  BUDGET_EDITOR_ROLES,
  BUDGET_MANAGER_ROLE,
  KIND_LABELS,
  deleteStatistic,
  fetchBudgetSettings,
  fetchStatisticCompare,
  fetchStatisticSummary,
  fetchStatistics,
  fetchTags,
  formatEuro,
  queryStatistic,
  saveStatistic,
  type AccountKind,
  type SavedStatistic,
  type Statistic,
  type StatisticCompare,
  type StatisticSummary,
  type StatisticYear,
  type TagCount,
  type TagMode,
} from "./api";
import { BudgetHead } from "./shared";
import {
  CumulativeChart,
  GroupChart,
  MonthColumns,
  YearChips,
  change,
  type ChartGroup,
  type ChartYear,
} from "./StatisticsCharts";
import { Feedback } from "../../components/Feedback";

type Tab = "jahr" | "vergleich" | "tags";
type Measure = "stichtag" | "ganz";
type Grouping = "konto" | "art";

const TABS: { id: Tab; label: string }[] = [
  { id: "jahr", label: "Jahr" },
  { id: "vergleich", label: "Jahresvergleich" },
  { id: "tags", label: "Nach Tags" },
];
/** So viele Tags stehen ohne Suche zur Wahl (design.md: ab etwa acht eine Auswahl mit Suche). */
const TAGS_SHOWN = 12;
const PARTNERS_SHOWN = 5;
const KINDS: AccountKind[] = ["laufend", "investition"];

function sameTags(left: readonly string[], right: readonly string[]): boolean {
  const lower = (tags: readonly string[]) => tags.map((tag) => tag.toLowerCase()).sort();
  return lower(left).join("\n") === lower(right).join("\n");
}

function percent(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)} %` : "–";
}

function day(iso: string): string {
  const [year, month, date] = iso.split("-");
  return `${date}.${month}.${year}`;
}

/** Knopfleiste mit aria-pressed (design.md: „segmented“). */
function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="segmented stat-segmented" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** IT-Budget › Statistik: Überblick eines Jahres, Jahresvergleich der Konten und Auswertung nach Tags. */
export function StatisticsPage({ roles }: { roles: readonly string[] }) {
  const canEdit = BUDGET_EDITOR_ROLES.some((role) => roles.includes(role));
  const linked = useSearchParam("tag");
  const [tab, setTab] = useState<Tab>(linked ? "tags" : "jahr");
  // null, bis das laufende Jahr bekannt ist
  const [year, setYear] = useState<number | null>(null);
  const [compare, setCompare] = useState<number | null | "vorjahr">("vorjahr");
  const [summary, setSummary] = useState<StatisticSummary | null>(null);
  const [comparison, setComparison] = useState<StatisticCompare | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosenYears, setChosenYears] = useState<number[] | null>(null);
  const [measure, setMeasure] = useState<Measure>("stichtag");
  const [grouping, setGrouping] = useState<Grouping>("konto");
  const [allAccounts, setAllAccounts] = useState(false);
  const [tagSearch, setTagSearch] = useState("");
  const [ask, dialog] = useConfirm();
  const [selected, setSelected] = useState<string | null>(null);
  const [tagSelected, setTagSelected] = useState<string | null>(null);

  // Tags
  const [tags, setTags] = useState<TagCount[] | null>(null);
  const [saved, setSaved] = useState<SavedStatistic[]>([]);
  const [chosen, setChosen] = useState<string[]>(linked ? [linked] : []);
  const [mode, setMode] = useState<TagMode>("any");
  const [result, setResult] = useState<Statistic | null>(null);
  const [name, setName] = useState("");
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);

  // Erst das laufende Jahr holen; danach gilt: gewähltes Jahr, Vergleich standardmäßig das Vorjahr
  useEffect(() => {
    let active = true;
    fetchBudgetSettings()
      .then((settings) => {
        if (active) {
          setYear((before) => before ?? settings.current_year);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const compareYear = compare === "vorjahr" ? (year !== null ? year - 1 : null) : compare;
  useEffect(() => {
    if (year === null) {
      return;
    }
    let active = true;
    Promise.all([fetchStatisticSummary(year, compareYear), fetchStatisticCompare(year)])
      .then(([first, second]) => {
        if (active) {
          setSummary(first);
          setComparison(second);
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [year, compareYear]);

  useEffect(() => {
    let active = true;
    Promise.all([fetchTags(), fetchStatistics()])
      .then(([list, statistics]) => {
        if (active) {
          setTags(list);
          setSaved(statistics);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [round]);

  const baseYear = summary?.year ?? null;
  const key = chosen.join("\n");
  useEffect(() => {
    const wanted = key === "" ? [] : key.split("\n");
    if (wanted.length === 0 || baseYear === null) {
      return;
    }
    let active = true;
    queryStatistic(wanted, mode, baseYear - 4)
      .then((statistic) => {
        if (active) {
          setResult(statistic);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [key, mode, baseYear]);

  const current = summary?.current_year ?? 0;
  const isCurrent = summary !== null && summary.year === current;
  const part = isCurrent && measure === "stichtag";
  const label = summary?.year_label ?? "Geschäftsjahr";

  // Jahre im Vergleich: das gewählte und bis zu vier davor; Farbe nach Abstand
  const window: ChartYear[] = useMemo(
    () =>
      (comparison?.years ?? [])
        .slice()
        .reverse()
        .map((entry) => ({
          year: entry.year,
          name: entry.name,
          slot: (comparison?.year ?? entry.year) - entry.year,
          plan: !part && entry.year >= current,
        })),
    [comparison, part, current],
  );
  const picked = chosenYears ?? window.slice(0, 2).map((entry) => entry.year);
  const shownYears = window.filter((entry) => entry.slot === 0 || picked.includes(entry.year));
  const toggleYear = (wanted: number) =>
    setChosenYears(
      picked.includes(wanted) ? picked.filter((entry) => entry !== wanted) : [...picked, wanted],
    );

  const pick = (
    entry: { expected_cents: number; actual_cents: number; actual_to_date_cents: number },
    at: number,
  ) =>
    part ? entry.actual_to_date_cents : at >= current ? entry.expected_cents : entry.actual_cents;

  const accountGroups: ChartGroup[] = useMemo(() => {
    if (!comparison) {
      return [];
    }
    const rows = comparison.accounts.map((row) => ({
      key: `konto-${row.account.id}`,
      name: row.account.name,
      kind: row.account.kind,
      values: Object.fromEntries(row.values.map((value) => [value.year, pick(value, value.year)])),
    }));
    if (grouping === "konto") {
      return rows;
    }
    return KINDS.map((kind) => {
      const values: Record<number, number> = {};
      for (const row of rows.filter((entry) => entry.kind === kind)) {
        for (const [at, cents] of Object.entries(row.values)) {
          values[Number(at)] = (values[Number(at)] ?? 0) + cents;
        }
      }
      return { key: `art-${kind}`, name: KIND_LABELS[kind], values };
    });
    // pick hängt an part und current
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comparison, grouping, part, current]);

  const tagRows = (years: StatisticYear[]) =>
    Object.fromEntries(years.map((entry) => [entry.year, pick(entry, entry.year)]));
  const tagGroups: ChartGroup[] =
    chosen.length === 0 || !result
      ? []
      : mode === "all" && result.tags.length > 1
        ? [{ key: "alle", name: result.tags.join(" und "), values: tagRows(result.years) }]
        : result.per_tag.map((entry) => ({
            key: entry.tag,
            name: entry.tag,
            values: tagRows(entry.years),
          }));

  const isChosen = (tag: string) =>
    chosen.some((entry) => entry.toLowerCase() === tag.toLowerCase());
  // Gewählte zuerst, dann die Treffer der Suche; ohne Suche höchstens TAGS_SHOWN
  const needle = tagSearch.trim().toLowerCase();
  const tagMatches = (tags ?? []).filter(
    (entry) => isChosen(entry.tag) || !needle || entry.tag.toLowerCase().includes(needle),
  );
  const tagOptions = [
    ...tagMatches.filter((entry) => isChosen(entry.tag)),
    ...tagMatches.filter((entry) => !isChosen(entry.tag)),
  ].slice(0, Math.max(TAGS_SHOWN, chosen.length));
  const openSaved = saved.find((entry) => entry.mode === mode && sameTags(entry.tags, chosen));

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setMessage({ kind: "alert", text: "Bitte trag einen Namen für die Statistik ein." });
      return;
    }
    setBusy(true);
    setMessage(null);
    saveStatistic(name.trim(), chosen, mode)
      .then((entry) => {
        setName("");
        setMessage({ kind: "status", text: `Die Statistik „${entry.name}“ ist gespeichert.` });
        setRound(round + 1);
      })
      .catch((problem: unknown) => {
        setMessage({
          kind: "alert",
          text: errorText(problem, "Die Statistik konnte nicht gespeichert werden."),
        });
      })
      .finally(() => setBusy(false));
  };

  const measureHint = part
    ? `Gleicher Zeitraum in jedem Jahr: vom Beginn bis ${comparison?.cutoff ? `zum ${day(comparison.cutoff).slice(0, 6)}` : "heute"}`
    : window.some((entry) => entry.plan)
      ? "Laufende und künftige Jahre mit den erwarteten Kosten (gestrichelt), frühere mit dem Ist."
      : "Ganze Jahre, Ist.";

  const months = summary?.months.map((entry) => entry.name) ?? [];
  const actualMonths = summary?.months.map((entry) => entry.actual_cents) ?? [];
  const compareMonths =
    summary && summary.compare !== null
      ? summary.months.map((entry) => entry.compare_cents ?? 0)
      : null;
  const ratio = (entry: { expected_cents: number; actual_cents: number }) =>
    entry.expected_cents > 0 ? entry.actual_cents / entry.expected_cents : 0;
  // Konten mit Beträgen, höchste Ausschöpfung zuerst; leere auf Wunsch
  const hasAmounts = (entry: {
    expected_cents: number;
    actual_cents: number;
    projection_cents: number;
  }) => entry.expected_cents > 0 || entry.actual_cents > 0 || entry.projection_cents > 0;
  const emptyAccounts = summary ? summary.accounts.filter((entry) => !hasAmounts(entry)).length : 0;
  const accountRows = summary
    ? summary.accounts
        .filter((entry) => allAccounts || hasAmounts(entry))
        .sort(
          (a, b) => ratio(b) - ratio(a) || a.account.number.localeCompare(b.account.number, "de"),
        )
    : [];
  const partnerTotal = summary?.partners.reduce((sum, entry) => sum + entry.actual_cents, 0) ?? 0;
  const partnerRows = summary
    ? [
        ...summary.partners.slice(0, PARTNERS_SHOWN),
        ...(summary.partners.length > PARTNERS_SHOWN
          ? [
              {
                id: 0,
                name: "Weitere",
                actual_cents: summary.partners
                  .slice(PARTNERS_SHOWN)
                  .reduce((sum, entry) => sum + entry.actual_cents, 0),
              },
            ]
          : []),
      ]
    : [];
  const partnerMax = Math.max(
    1,
    ...partnerRows.filter((entry) => entry.id !== 0).map((entry) => entry.actual_cents),
  );
  const timeMark = summary ? (Math.max(0, summary.elapsed_months - 0.5) / 12) * 100 : 0;

  const comparisonControls = (withGrouping: boolean) => (
    <div className="stat-controls">
      {withGrouping && (
        <Segmented
          label="Gruppierung"
          options={[
            ["konto", "Nach Konto"],
            ["art", "Nach Art"],
          ]}
          value={grouping}
          onChange={setGrouping}
        />
      )}
      {isCurrent && (
        <Segmented
          label="Zeitraum"
          options={[
            ["stichtag", "Bis heute"],
            ["ganz", "Ganzes Jahr"],
          ]}
          value={measure}
          onChange={setMeasure}
        />
      )}
    </div>
  );

  return (
    <div className="page page-wide budget-page">
      <BudgetHead
        title="Statistik"
        sub="Plan und Ist eines Jahres, Vergleich mit früheren Jahren und Auswertung nach Tags. Ist sind gebuchte Rechnungen; alle Beträge sind brutto."
      />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Statistik konnte nicht geladen werden.
        </p>
      )}
      {!failed && summary === null && <Loading page />}
      {summary && (
        <>
          <div className="settings-form stat-picker">
            <label className="narrow">
              {label}
              <select
                value={summary.year}
                onChange={(event) => {
                  setYear(Number(event.target.value));
                  setCompare("vorjahr");
                  setChosenYears(null);
                }}
              >
                {summary.years.map((entry) => (
                  <option key={entry.year} value={entry.year}>
                    {entry.name}
                    {entry.year === current ? " (läuft)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="narrow">
              Vergleich mit
              <select
                value={summary.compare ?? ""}
                onChange={(event) =>
                  setCompare(event.target.value === "" ? null : Number(event.target.value))
                }
              >
                <option value="">keinem Jahr</option>
                {summary.years
                  .filter((entry) => entry.year < summary.year)
                  .map((entry) => (
                    <option key={entry.year} value={entry.year}>
                      {entry.name}
                      {entry.year === summary.year - 1 ? " (Vorjahr)" : ""}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <Tabs
            label="Bereiche der Statistik"
            prefix="statistik"
            tabs={TABS}
            value={tab}
            onChange={setTab}
          />

          {tab === "jahr" && (
            <div
              role="tabpanel"
              id={tabIds("statistik", "jahr").panel}
              aria-labelledby={tabIds("statistik", "jahr").tab}
              className="stat-panel"
            >
              <PlanStatusPanel
                plan={summary.plan}
                year={summary.year}
                yearLabel={label}
                yearName={summary.year_name}
                canSetFrame={roles.includes(BUDGET_MANAGER_ROLE)}
              />
              <section className="panel budget-section" aria-labelledby="statistik-weg">
                <h2 id="statistik-weg">
                  {isCurrent
                    ? `Weg zum Ende von ${summary.year_name}`
                    : `${label} ${summary.year_name}`}{" "}
                  <InfoTip term="budget.hochrechnung" />
                </h2>
                <dl className="stat-path">
                  <div>
                    <dt>
                      Geplant <InfoTip term="budget.geplant" />
                    </dt>
                    <dd className="stat-path-value">{formatEuro(summary.expected_cents)}</dd>
                  </div>
                  <div>
                    <dt>
                      Gebucht <InfoTip term="budget.ist" />
                    </dt>
                    <dd className="stat-path-value">{formatEuro(summary.actual_cents)}</dd>
                    <dd className="small budget-muted">
                      {percent(summary.actual_cents, summary.expected_cents)} ausgeschöpft
                    </dd>
                  </div>
                  <div>
                    <dt>Noch zu buchen</dt>
                    <dd className="stat-path-value">+ {formatEuro(summary.pending_cents)}</dd>
                    <dd className="small budget-muted">Rechnungen „zu prüfen“</dd>
                  </div>
                  <div>
                    <dt>Verträge bis Jahresende</dt>
                    <dd className="stat-path-value">+ {formatEuro(summary.contracts_cents)}</dd>
                    <dd className="small budget-muted">fällige Zahlungen nach heute</dd>
                  </div>
                  <div className="stat-path-result">
                    <dt>Hochrechnung</dt>
                    <dd className="stat-path-value">= {formatEuro(summary.projection_cents)}</dd>
                    <dd
                      className={
                        summary.projection_cents > summary.expected_cents
                          ? "small budget-bad"
                          : "small budget-muted"
                      }
                    >
                      {summary.projection_cents > summary.expected_cents
                        ? `${formatEuro(summary.projection_cents - summary.expected_cents)} über dem Plan`
                        : `noch frei ${formatEuro(summary.expected_cents - summary.projection_cents)}`}
                    </dd>
                  </div>
                </dl>
                <p className="small stat-path-compare">
                  {summary.compare_name ? `Zu ${summary.compare_name}` : "Vergleich"}{" "}
                  <InfoTip term="budget.vergleich" />:{" "}
                  {summary.compare_to_date_cents !== null ? (
                    <>
                      <strong>
                        {change(summary.actual_cents, summary.compare_to_date_cents) || "±0 %"}
                      </strong>{" "}
                      · Ist im selben Zeitraum {formatEuro(summary.compare_to_date_cents)}
                    </>
                  ) : (
                    "oben ein Jahr zum Vergleich wählen"
                  )}
                </p>
              </section>

              <section className="panel budget-section" aria-labelledby="statistik-verlauf">
                <h2 id="statistik-verlauf">Verlauf {summary.year_name}</h2>
                <p className="small budget-muted">Ist aufsummiert je Monat, brutto.</p>
                <CumulativeChart
                  months={months}
                  actual={actualMonths}
                  compare={compareMonths}
                  compareName={summary.compare_name}
                  expected={summary.expected_cents}
                  projection={summary.year >= current ? summary.projection_cents : null}
                  elapsed={summary.elapsed_months}
                  yearName={summary.year_name}
                />
              </section>

              <section className="panel budget-section" aria-labelledby="statistik-plan-ist">
                <h2 id="statistik-plan-ist">Konten {summary.year_name}</h2>
                <p className="small budget-muted">
                  Höchste Ausschöpfung zuerst. Der Strich zeigt, wie weit das Jahr ist (
                  {summary.elapsed_months} von 12 Monaten).
                </p>
                {accountRows.length === 0 ? (
                  <p className="small budget-muted">
                    Für dieses Jahr ist noch nichts geplant oder gebucht.
                  </p>
                ) : (
                  <ul className="stat-meters">
                    {accountRows.map((entry) => {
                      const over = entry.projection_cents > entry.expected_cents;
                      return (
                        <li key={entry.account.id}>
                          <span className="stat-meter-head">
                            <span>
                              {entry.account.name}{" "}
                              <span className="pill pill-neutral budget-pill">
                                {KIND_LABELS[entry.account.kind]}
                              </span>
                            </span>
                            <span>
                              {formatEuro(entry.actual_cents)} von{" "}
                              {formatEuro(entry.expected_cents)} ·{" "}
                              <strong>{percent(entry.actual_cents, entry.expected_cents)}</strong>
                            </span>
                          </span>
                          <span className="stat-meter" aria-hidden="true">
                            <span style={{ width: `${Math.min(100, ratio(entry) * 100)}%` }} />
                            <span className="stat-meter-now" style={{ left: `${timeMark}%` }} />
                          </span>
                          <span className={over ? "small budget-bad" : "small budget-muted"}>
                            Hochrechnung {formatEuro(entry.projection_cents)}
                            {over ? " · über dem Plan" : ""}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {emptyAccounts > 0 && (
                  <p>
                    <button
                      type="button"
                      className="button button-ghost"
                      aria-pressed={allAccounts}
                      onClick={() => setAllAccounts(!allAccounts)}
                    >
                      {allAccounts
                        ? "Konten ohne Beträge ausblenden"
                        : `${emptyAccounts === 1 ? "1 Konto" : `${emptyAccounts} Konten`} ohne Beträge zeigen`}
                    </button>
                  </p>
                )}
              </section>

              <div className="stat-cards stat-cards-two">
                <section className="panel budget-section" aria-labelledby="statistik-monate">
                  <h2 id="statistik-monate">Ausgaben je Monat</h2>
                  <ul className="stat-keys">
                    <li>
                      <span className="stat-key stat-c0" aria-hidden="true" />
                      {summary.year_name}
                    </li>
                    {summary.compare_name && (
                      <li>
                        <span className="stat-key stat-c1" aria-hidden="true" />
                        {summary.compare_name}
                      </li>
                    )}
                  </ul>
                  <MonthColumns
                    months={months}
                    actual={actualMonths}
                    compare={compareMonths}
                    elapsed={summary.elapsed_months}
                  />
                </section>
                <section className="panel budget-section" aria-labelledby="statistik-partner">
                  <h2 id="statistik-partner">Größte Rechnungssteller {summary.year_name}</h2>
                  <p className="small budget-muted">Gebuchte Rechnungen im Jahr.</p>
                  {partnerRows.length === 0 ? (
                    <p className="small budget-muted">Noch keine gebuchten Rechnungen.</p>
                  ) : (
                    <ul className="stat-partners">
                      {partnerRows.map((entry) => (
                        <li key={entry.id}>
                          {entry.id ? (
                            <Link to={`/budget/partner/${entry.id}`}>{entry.name}</Link>
                          ) : (
                            <span>{entry.name}</span>
                          )}
                          <span className="stat-meter" aria-hidden="true">
                            <span
                              style={{
                                width: `${Math.min(100, (entry.actual_cents / partnerMax) * 100)}%`,
                              }}
                            />
                          </span>
                          <span className="betrag">
                            {formatEuro(entry.actual_cents)} ·{" "}
                            {percent(entry.actual_cents, partnerTotal)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          )}

          {tab === "vergleich" && (
            <div
              role="tabpanel"
              id={tabIds("statistik", "vergleich").panel}
              aria-labelledby={tabIds("statistik", "vergleich").tab}
              className="stat-panel"
            >
              <section className="panel budget-section" aria-labelledby="statistik-jahresvergleich">
                <h2 id="statistik-jahresvergleich">
                  Jahresvergleich <InfoTip term="budget.jahresvergleich" />
                </h2>
                <p className="small budget-muted">
                  {summary.year_name} und bis zu vier Jahre davor. Weiter zurück: oben ein älteres
                  Jahr wählen.
                </p>
                {comparisonControls(true)}
                <YearChips
                  years={window}
                  chosen={shownYears.map((entry) => entry.year)}
                  onToggle={toggleYear}
                />
                <p className="small budget-muted">{measureHint}</p>
                <div className="stat-split">
                  <div className="stat-split-main">
                    <GroupChart
                      label={`Jahresvergleich ${grouping === "art" ? "nach Art" : "nach Konto"}`}
                      groupHead={grouping === "art" ? "Art" : "Konto"}
                      years={shownYears}
                      groups={accountGroups}
                      layout="saeulen"
                      selected={selected}
                      onSelect={setSelected}
                    />
                  </div>
                  {(() => {
                    const group =
                      accountGroups.find((entry) => entry.key === selected) ?? accountGroups[0];
                    if (!group) {
                      return null;
                    }
                    const max = Math.max(
                      1,
                      ...window.map((entry) => group.values[entry.year] ?? 0),
                    );
                    const order = window.slice().reverse();
                    return (
                      <aside className="stat-history" aria-label={`${group.name} über fünf Jahre`}>
                        <h3>{group.name}</h3>
                        <p className="small budget-muted">Fünf Jahre; farbig sind die gewählten.</p>
                        <div className="stat-history-bars">
                          {order.map((entry) => {
                            const on = shownYears.some((shown) => shown.year === entry.year);
                            return (
                              <div key={entry.year} className="stat-history-cell">
                                <span
                                  className={`stat-fill ${on ? `stat-c${entry.slot}${entry.plan ? " stat-plan" : ""}` : "stat-off"}`}
                                  style={{
                                    height: `${((group.values[entry.year] ?? 0) / max) * 100}%`,
                                  }}
                                />
                              </div>
                            );
                          })}
                        </div>
                        <ul className="stat-history-names">
                          {order.map((entry) => (
                            <li key={entry.year}>
                              <strong>{entry.name}</strong>
                              <span>{formatEuro(group.values[entry.year] ?? 0)}</span>
                            </li>
                          ))}
                        </ul>
                      </aside>
                    );
                  })()}
                </div>
              </section>
            </div>
          )}

          {tab === "tags" && (
            <div
              role="tabpanel"
              id={tabIds("statistik", "tags").panel}
              aria-labelledby={tabIds("statistik", "tags").tab}
              className="stat-panel"
            >
              {tags !== null && tags.length === 0 && (
                <p className="panel panel-empty">
                  Es sind noch keine Tags vergeben. Tags trägst du am Budgetposten ein; danach
                  lassen sie sich hier auswerten.
                </p>
              )}
              {saved.length > 0 && (
                <section className="panel budget-section" aria-labelledby="statistik-gespeichert">
                  <h2 id="statistik-gespeichert">Gespeicherte Statistiken</h2>
                  <ul className="stat-saved">
                    {saved.map((entry) => (
                      <li key={entry.id}>
                        <button
                          type="button"
                          className="button-link link-title stat-saved-open"
                          aria-pressed={openSaved?.id === entry.id}
                          onClick={() => {
                            setMessage(null);
                            setChosen(entry.tags);
                            setMode(entry.mode);
                          }}
                        >
                          {entry.name}
                        </button>
                        <span className="small budget-muted">
                          {entry.tags.join(entry.mode === "all" ? " und " : " oder ")}
                        </span>
                        {canEdit && (
                          <IconButton
                            icon="loeschen"
                            small
                            label={`Statistik ${entry.name} löschen`}
                            onClick={() =>
                              ask(
                                {
                                  title: `Statistik „${entry.name}“ löschen?`,
                                  text: "Die gespeicherte Auswahl verschwindet für alle. Tags und Budgetposten bleiben unverändert.",
                                  action: "Löschen",
                                  danger: true,
                                },
                                () =>
                                  deleteStatistic(entry.id)
                                    .then(() => {
                                      setMessage({
                                        kind: "status",
                                        text: `Die Statistik „${entry.name}“ ist gelöscht.`,
                                      });
                                      setRound(round + 1);
                                    })
                                    .catch((problem: unknown) =>
                                      setMessage({
                                        kind: "alert",
                                        text: errorText(
                                          problem,
                                          "Die Statistik konnte nicht gelöscht werden.",
                                        ),
                                      }),
                                    ),
                              )
                            }
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {tags !== null && tags.length > 0 && (
                <section className="panel budget-section" aria-labelledby="statistik-auswahl">
                  <h2 id="statistik-auswahl">Auswertung nach Tags</h2>
                  {tags.length > TAGS_SHOWN && (
                    <SearchField
                      label="Tags suchen"
                      value={tagSearch}
                      onChange={setTagSearch}
                      placeholder="Name des Tags"
                      noPanel
                    />
                  )}
                  <CheckChips
                    legend="Tags"
                    value={tags.filter((entry) => isChosen(entry.tag)).map((entry) => entry.tag)}
                    options={tagOptions.map((entry) => ({
                      value: entry.tag,
                      label: `${entry.tag} (${entry.items})`,
                    }))}
                    onChange={(next) => {
                      setMessage(null);
                      // Gewählte, die gerade nicht angezeigt werden, bleiben gewählt.
                      const hidden = chosen.filter(
                        (tag) =>
                          !tagOptions.some(
                            (entry) => entry.tag.toLowerCase() === tag.toLowerCase(),
                          ),
                      );
                      setChosen([...hidden, ...next]);
                    }}
                    hint={
                      tagMatches.length > tagOptions.length
                        ? `${tagOptions.length} von ${tagMatches.length} Tags; grenz die Suche ein.`
                        : undefined
                    }
                  />
                  <label className="check-label">
                    <input
                      type="checkbox"
                      className="check"
                      checked={mode === "all"}
                      onChange={(event) => setMode(event.target.checked ? "all" : "any")}
                    />
                    Alle gewählten Tags müssen am Posten stehen (sonst je Tag einzeln)
                  </label>
                  {chosen.length === 0 ? (
                    <p className="small budget-muted">Bitte wähle mindestens einen Tag.</p>
                  ) : (
                    <>
                      {comparisonControls(false)}
                      <YearChips
                        years={window}
                        chosen={shownYears.map((entry) => entry.year)}
                        onToggle={toggleYear}
                      />
                      <p className="small budget-muted">{measureHint}</p>
                      {result && (
                        <GroupChart
                          label="Auswertung nach Tags"
                          groupHead="Tag"
                          years={shownYears}
                          groups={tagGroups}
                          layout="saeulen"
                          selected={tagSelected}
                          onSelect={setTagSelected}
                        />
                      )}
                    </>
                  )}
                </section>
              )}
              {chosen.length > 0 && result && (
                <section className="panel budget-section" aria-labelledby="statistik-posten">
                  <h2 id="statistik-posten">
                    Budgetposten: {result.tags.join(result.mode === "all" ? " und " : " oder ")}
                  </h2>
                  <p role="status" className="small budget-muted">
                    {result.items.length === 1
                      ? "1 Budgetposten"
                      : `${result.items.length} Budgetposten`}{" "}
                    in {result.years[0]?.name} bis {result.years.at(-1)?.name}
                  </p>
                  {result.items.length === 0 ? (
                    <p>Zu dieser Auswahl gibt es keinen Budgetposten.</p>
                  ) : (
                    <div
                      className="table-wrap budget-table"
                      tabIndex={0}
                      role="region"
                      aria-label="Budgetposten der Auswahl"
                    >
                      <table>
                        <caption className="visually-hidden">
                          Budgetposten der Auswahl mit Summen über den Zeitraum
                        </caption>
                        <thead>
                          <tr>
                            <th scope="col">Konto</th>
                            <th scope="col">Budgetposten</th>
                            <th scope="col">Tags</th>
                            <th scope="col" className="betrag">
                              Erwartet im Zeitraum
                            </th>
                            <th scope="col" className="betrag">
                              Ist im Zeitraum
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {result.items.map((row) => (
                            <tr key={row.item.id}>
                              <td>
                                <span className="mono">{row.item.account_number}</span>
                                <span className="small budget-muted tenant-part">
                                  {row.item.account_name}
                                </span>
                              </td>
                              <th scope="row">
                                {row.item.name}
                                {!row.item.active && (
                                  <span className="pill pill-neutral budget-pill">stillgelegt</span>
                                )}
                              </th>
                              <td>{row.item.tags.join(", ")}</td>
                              <td className="betrag">{formatEuro(row.expected_cents)}</td>
                              <td className="betrag">{formatEuro(row.actual_cents)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {canEdit && !openSaved && (
                    <form className="budget-merge settings-form" onSubmit={onSave} noValidate>
                      <label>
                        Auswahl speichern unter
                        <input
                          type="text"
                          value={name}
                          maxLength={80}
                          onChange={(event) => setName(event.target.value)}
                        />
                      </label>
                      <button type="submit" className="button button-secondary" disabled={busy}>
                        Statistik speichern
                      </button>
                    </form>
                  )}
                  {openSaved && (
                    <p className="small budget-muted">Gespeichert als „{openSaved.name}“.</p>
                  )}
                </section>
              )}
              <Feedback message={message} onClose={() => setMessage(null)} />
              {dialog}
            </div>
          )}
        </>
      )}
    </div>
  );
}
