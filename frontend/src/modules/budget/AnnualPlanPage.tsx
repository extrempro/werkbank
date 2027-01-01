import { EntrySheet, sheetPaging } from "../../components/EntrySheet";
import { ListHead } from "../../components/ListHead";
import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { MenuButton } from "../../components/MenuButton";
import { FormDialog } from "../../components/FormDialog";
import type { SheetPaging } from "../../components/DetailSheet";
import { Feedback } from "../../components/Feedback";
import { Field, RequiredNote } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { rowLink } from "../../components/rowLink";
import {
  GroupHead,
  SortGroupFields,
  SortHeader,
  groupedBy,
  sortedBy,
  useClosedGroups,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import { BUDGET_SETTINGS_PATH } from "../../navigation";
import { useSearchParam } from "../../router";
import {
  BUDGET_MANAGER_ROLE,
  PLAN_TYPE_LABELS,
  annualPlanExportUrl,
  euroInput,
  fetchAnnualPlan,
  formatEuro,
  parseEuro,
  resetPlanValue,
  setPlanValue,
  type AnnualPlan,
  type PlanLine,
} from "./api";
import { PlanTypePill } from "./pills";
import { contractPath, itemPath } from "./links";
import { ReadOnlyNote } from "./shared";

type PlanSort = "posten" | "konto" | "vorjahr" | "berechnet" | "plan";
type PlanGroup = "planart" | "konto" | "keine";
type PlanFilter = "alle" | "fix" | "geplant" | "abweichend" | "fehlt";

const SORTS: SortOption<PlanSort>[] = [
  { key: "posten", label: "Budgetposten", up: "A bis Z", down: "Z bis A" },
  { key: "konto", label: "Konto", up: "aufsteigend", down: "absteigend" },
  { key: "vorjahr", label: "Plan Vorjahr", up: "kleinster zuerst", down: "größter zuerst" },
  { key: "berechnet", label: "Berechnet", up: "kleinster zuerst", down: "größter zuerst" },
  { key: "plan", label: "Plan", up: "kleinster zuerst", down: "größter zuerst" },
];

const GROUPS: GroupOption<PlanGroup>[] = [
  { key: "planart", label: "nach Planart" },
  { key: "konto", label: "nach Konto" },
  { key: "keine", label: "nicht gruppieren" },
];

const RUNTIME_LABELS: Record<PlanLine["runtime"], string> = {
  einmalig: "einmalig",
  mehrjaehrig: "mehrjährig",
  laufend: "laufend",
};

function accountText(line: PlanLine): string {
  return `${line.account_number} ${line.account_name}`.trim();
}

/** Wie der Plan zustande kommt, in Worten: „12 × 1.000,00 €“ oder „Betrag am Posten“. */
function formulaText(line: PlanLine): string {
  if (line.source === "posten") {
    return "Betrag am Posten";
  }
  const payments = `${line.payments ?? 0} × ${formatEuro(line.payment_cents ?? 0)}`;
  return line.share_bp === null
    ? payments
    : `${payments}, Anteil ${(line.share_bp / 100).toLocaleString("de-DE")} %`;
}

function sum(lines: readonly PlanLine[], value: (line: PlanLine) => number | null): number {
  return lines.reduce((total, line) => total + (value(line) ?? 0), 0);
}

/** Fassung der Werte, die zur Adresse passt: ?jahr=2027 */
function yearFromParam(text: string): number | null {
  return /^\d{4}$/.test(text) ? Number(text) : null;
}

/** IT-Budget › Jahresplanung: Plan je Budgetposten, fester Rahmen und Puffer; abweichend planen. */
export function AnnualPlanPage({ roles }: { roles: readonly string[] }) {
  const canManage = roles.includes(BUDGET_MANAGER_ROLE);
  const [year, setYear] = useState<number | null>(yearFromParam(useSearchParam("jahr")));
  const [data, setData] = useState<AnnualPlan | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<PlanFilter>("alle");
  const chosenParam = useSearchParam("auswahl");
  const [chosenId, setChosenId] = useState<number | null>(
    /^\d+$/.test(chosenParam) ? Number(chosenParam) : null,
  );
  const sortGroup = useSortGroup<PlanSort, PlanGroup>({
    storageKey: "werkbank-jahresplanung-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "konto", up: true },
    group: "planart",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchAnnualPlan(year)
      .then((result) => {
        if (active) {
          setData(result);
          setFailed(false);
        }
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [year]);

  const chooseYear = (next: number) => {
    setYear(next);
    const url = new URL(window.location.href);
    url.searchParams.set("jahr", String(next));
    url.searchParams.delete("auswahl");
    setChosenId(null);
    window.history.replaceState(window.history.state, "", url);
  };

  const open = (id: number | null) => {
    setChosenId(id);
    const url = new URL(window.location.href);
    if (id === null) {
      url.searchParams.delete("auswahl");
    } else {
      url.searchParams.set("auswahl", String(id));
    }
    window.history.replaceState(window.history.state, "", url);
  };

  const label = data?.year_label ?? "Geschäftsjahr";
  const lines = data?.lines ?? [];
  const previousName = data
    ? (data.years.find((entry) => entry.year === data.year - 1)?.name ?? String(data.year - 1))
    : "";
  const needle = search.trim().toLocaleLowerCase("de");
  const matches = (line: PlanLine) =>
    (filter === "alle" ||
      (filter === "abweichend" && line.hand_cents !== null) ||
      (filter === "fehlt" && line.problem !== null) ||
      line.kind === filter) &&
    (needle === "" ||
      [
        line.number,
        line.name,
        accountText(line),
        line.partner_name ?? "",
        line.contract_title ?? "",
      ]
        .join(" ")
        .toLocaleLowerCase("de")
        .includes(needle));
  const shown = sortedBy(
    lines.filter(matches),
    sortGroup.sort,
    {
      posten: (line) => line.name,
      konto: (line) => accountText(line),
      vorjahr: (line) => line.previous_cents,
      berechnet: (line) => line.calc_cents,
      plan: (line) => line.plan_cents,
    },
    (left, right) =>
      left.name.localeCompare(right.name, "de", { numeric: true }) || left.item_id - right.item_id,
  );
  const groupKey =
    sortGroup.group === "konto"
      ? (line: PlanLine) => accountText(line)
      : sortGroup.group === "planart"
        ? (line: PlanLine) => PLAN_TYPE_LABELS[line.kind]
        : null;
  const buckets = groupedBy(shown, groupKey);
  const shownInOrder = buckets.flatMap((bucket) => bucket.rows);
  const filtered = needle !== "" || filter !== "alle";
  const chosen = lines.find((line) => line.item_id === chosenId) ?? null;
  const problems = lines.filter((line) => line.problem !== null);
  const editable = canManage && data !== null;

  const apply = (result: AnnualPlan, text: string) => {
    setData(result);
    setMessage({ kind: "status", text });
  };
  const fail = (problem: unknown, text: string) => {
    setMessage({ kind: "alert", text: errorText(problem, text) });
  };

  return (
    <div className="page page-wide budget-page">
      <ListHead
        module="IT-Budget"
        title={data ? `Jahresplanung ${data.year_name}` : "Jahresplanung"}
        sub="Berechnet aus Verträgen und laufenden Posten, alle Beträge brutto."
      >
        {data && (
          <>
            <label className="list-head-year">
              <span className="visually-hidden">{label}</span>
              <select
                value={data.year}
                onChange={(event) => chooseYear(Number(event.target.value))}
              >
                {data.years.map((entry) => (
                  <option key={entry.year} value={entry.year}>
                    {entry.name}
                    {entry.year === data.current_year ? " (laufend)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <MenuButton
              actions={[
                {
                  label: "Excel-Export",
                  icon: "herunterladen",
                  download: annualPlanExportUrl(data.year),
                },
              ]}
            />
          </>
        )}
      </ListHead>
      <ReadOnlyNote roles={roles} />
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          Die Jahresplanung konnte nicht geladen werden.
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && (
        <>
          <section
            className="panel budget-annual-sums plan-compact"
            aria-labelledby="planung-summen"
          >
            <h2 id="planung-summen" className="visually-hidden">
              Rahmen und Puffer
            </h2>
            <dl className="budget-plan-figures">
              <div>
                <dt>
                  Rahmen {data.year_name} <InfoTip term="budget.rahmen" />
                </dt>
                <dd>{data.frame_cents === null ? "noch keiner" : formatEuro(data.frame_cents)}</dd>
                <dd className="small budget-muted">
                  {data.frame_cents === null
                    ? "fester Betrag, noch nicht eingetragen"
                    : data.frame_from
                      ? `fest, wie ${data.frame_from}`
                      : "fest"}
                  {canManage && (
                    <>
                      {" · "}
                      <Link to={BUDGET_SETTINGS_PATH}>
                        {data.frame_cents === null ? "Rahmen eintragen" : "Rahmen ändern"}
                      </Link>
                    </>
                  )}
                </dd>
              </div>
              <div>
                <dt>
                  Fixkosten <InfoTip term="budget.berechnet" />
                </dt>
                <dd>{formatEuro(data.fix_cents)}</dd>
                <dd className="small budget-muted">
                  berechnet {formatEuro(data.fix_calc_cents)} ·{" "}
                  {data.hand_count === 0
                    ? "nichts abweichend geplant"
                    : `${data.hand_count} ${data.hand_count === 1 ? "Posten" : "Posten"} abweichend geplant`}
                </dd>
              </div>
              <div>
                <dt>Geplant zusätzlich</dt>
                <dd>{formatEuro(data.extra_cents)}</dd>
                <dd className="small budget-muted">
                  {lines.filter((line) => line.kind === "geplant").length} Vorhaben
                </dd>
              </div>
              <div
                className={
                  data.buffer_cents !== null && data.buffer_cents < 0
                    ? "budget-plan-buffer budget-bad"
                    : "budget-plan-buffer"
                }
              >
                <dt>
                  Puffer für Ungeplantes <InfoTip term="budget.puffer" />
                </dt>
                <dd>{data.buffer_cents === null ? "–" : formatEuro(data.buffer_cents)}</dd>
                <dd className="small">
                  {data.buffer_cents === null
                    ? "ergibt sich, sobald der Rahmen eingetragen ist"
                    : data.buffer_cents < 0
                      ? `${formatEuro(-data.buffer_cents)} mehr geplant als im Rahmen`
                      : `${data.frame_cents ? Math.round((data.buffer_cents / data.frame_cents) * 100) : 0} % des Rahmens`}
                </dd>
              </div>
            </dl>
          </section>

          {problems.length > 0 && (
            <section className="hint-box hint-warn" aria-label="Zu klären">
              <p className="hint-title">Zu klären</p>
              {problems.slice(0, 3).map((line) => (
                <p key={line.item_id}>
                  <button
                    type="button"
                    className="button-link link-title"
                    onClick={() => open(line.item_id)}
                  >
                    {line.name}
                  </button>
                  : {line.problem}, zählt bis dahin mit {formatEuro(line.plan_cents)}.{" "}
                  <Link
                    to={
                      line.contract_id !== null
                        ? contractPath(line.contract_id)
                        : itemPath(line.item_id, data.year)
                    }
                  >
                    {line.contract_id !== null ? "Vertrag ergänzen" : "Budgetposten ergänzen"}
                  </Link>
                </p>
              ))}
              {problems.length > 3 && (
                <p>
                  <button
                    type="button"
                    className="button button-ghost button-dense"
                    onClick={() => setFilter("fehlt")}
                  >
                    Alle {problems.length} zeigen
                  </button>
                </p>
              )}
            </section>
          )}

          <FilterBar<PlanFilter>
            search={{
              label: "Suchen",
              value: search,
              placeholder: "Budgetposten, Konto, Partner oder Vertrag",
              onChange: setSearch,
            }}
            status={{
              label: "Zeigen",
              value: filter,
              onChange: setFilter,
              options: [
                { value: "alle", label: "Alle", count: lines.length },
                {
                  value: "fix",
                  label: "Fixkosten",
                  count: lines.filter((line) => line.kind === "fix").length,
                },
                {
                  value: "geplant",
                  label: "Geplant zusätzlich",
                  count: lines.filter((line) => line.kind === "geplant").length,
                },
                { value: "abweichend", label: "Abweichend geplant", count: data.hand_count },
                { value: "fehlt", label: "Nicht berechenbar", count: problems.length },
              ],
            }}
            onReset={
              filtered || sortGroup.changed
                ? () => {
                    setSearch("");
                    setFilter("alle");
                    sortGroup.reset();
                  }
                : undefined
            }
            extra={<SortGroupFields state={sortGroup} />}
          />
          <p role="status" className="small budget-muted">
            {filtered ? `${shown.length} von ${lines.length}` : lines.length} Budgetposten mit Plan
            · Ungeplantes steht nicht in der Planung
          </p>
          {lines.length === 0 && (
            <p className="panel panel-empty">
              Für {label} {data.year_name} gibt es noch keine Budgetposten mit Plan.
            </p>
          )}
          {lines.length > 0 && shown.length === 0 && (
            <p className="panel panel-empty">Kein Budgetposten passt zu Suche und Filter.</p>
          )}
          {shown.length > 0 && (
            <div
              className="table-wrap table-sticky card-wrap budget-table"
              tabIndex={0}
              role="region"
              aria-label="Plan je Budgetposten"
            >
              <table className="table-cards">
                <caption className="visually-hidden">
                  Plan je Budgetposten für {label} {data.year_name}
                </caption>
                <thead>
                  <tr>
                    <SortHeader state={sortGroup} sortKey="posten">
                      Budgetposten
                    </SortHeader>
                    <th scope="col">So wird gerechnet</th>
                    <SortHeader state={sortGroup} sortKey="vorjahr" className="betrag">
                      Plan {previousName}
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="berechnet" className="betrag">
                      Berechnet
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="plan" className="betrag">
                      Plan {data.year_name}
                    </SortHeader>
                  </tr>
                </thead>
                {buckets.map((bucket) => {
                  const isOpen = groupsOpen.isOpen(bucket.key);
                  return (
                    <tbody key={bucket.key || "alle"}>
                      {bucket.key !== "" && (
                        <GroupHead
                          colSpan={5}
                          title={bucket.key}
                          meta={`${bucket.rows.length} Budgetposten · Plan ${formatEuro(
                            sum(bucket.rows, (line) => line.plan_cents),
                          )}`}
                          open={isOpen}
                          onToggle={() => groupsOpen.toggle(bucket.key)}
                        />
                      )}
                      {isOpen &&
                        bucket.rows.map((line) => (
                          <tr
                            key={line.item_id}
                            {...rowLink({
                              onOpen: () => open(line.item_id),
                              selected: line.item_id === chosenId,
                            })}
                          >
                            <th scope="row">
                              <button
                                type="button"
                                className="button-link link-title"
                                onClick={() => open(line.item_id)}
                              >
                                {line.name}
                              </button>
                              <span className="small budget-muted budget-line">
                                {accountText(line)}
                                {line.contract_title ? ` · Vertrag ${line.contract_title}` : ""}
                              </span>
                            </th>
                            <td data-label="So wird gerechnet">
                              {line.source === "vertrag" ? (
                                <span className="mono">{formulaText(line)}</span>
                              ) : (
                                formulaText(line)
                              )}
                              {line.ends_in_year && (
                                <span className="pill pill-info budget-line">
                                  Vertrag endet im {label}
                                </span>
                              )}
                              {line.problem && (
                                <span className="pill pill-todo budget-line">{line.problem}</span>
                              )}
                            </td>
                            <td className="betrag" data-label={`Plan ${previousName}`}>
                              {line.previous_cents === null ? "–" : formatEuro(line.previous_cents)}
                            </td>
                            <td
                              className={
                                line.hand_cents !== null
                                  ? "betrag budget-muted budget-struck"
                                  : "betrag"
                              }
                              data-label="Berechnet"
                            >
                              {formatEuro(line.calc_cents)}
                            </td>
                            <td className="betrag" data-label={`Plan ${data.year_name}`}>
                              <strong>{formatEuro(line.plan_cents)}</strong>
                              {line.hand_cents !== null && (
                                <span className="pill pill-todo budget-line">
                                  abweichend geplant
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  );
                })}
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={2}>
                      Summe{filtered ? " der Treffer" : ""}
                    </th>
                    <td className="betrag" data-label={`Plan ${previousName}`}>
                      {formatEuro(sum(shown, (line) => line.previous_cents))}
                    </td>
                    <td className="betrag" data-label="Berechnet">
                      {formatEuro(sum(shown, (line) => line.calc_cents))}
                    </td>
                    <td className="betrag" data-label={`Plan ${data.year_name}`}>
                      <strong>{formatEuro(sum(shown, (line) => line.plan_cents))}</strong>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </>
      )}
      {data && chosen && (
        <PlanDetail
          paging={sheetPaging(
            shownInOrder,
            (line) => line.item_id === chosen.item_id,
            (line) => open(line.item_id),
          )}
          onClose={() => open(null)}
          key={`${chosen.item_id}-${chosen.hand_cents ?? "berechnet"}`}
          data={data}
          line={chosen}
          previousName={previousName}
          editable={editable}
          onChanged={apply}
          onFailed={fail}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

/** Ansicht eines Postens in der Planung: wie gerechnet wird, abweichend planen, zurücknehmen. */
function PlanDetail({
  data,
  line,
  previousName,
  editable,
  onChanged,
  onFailed,
  onClose,
  paging,
}: {
  onClose: () => void;
  paging: SheetPaging;
  data: AnnualPlan;
  line: PlanLine;
  previousName: string;
  editable: boolean;
  onChanged: (result: AnnualPlan, text: string) => void;
  onFailed: (problem: unknown, text: string) => void;
}) {
  const [amount, setAmount] = useState(euroInput(line.hand_cents ?? line.calc_cents));
  const [reason, setReason] = useState(line.reason);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [planning, setPlanning] = useState(false);

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    const cents = parseEuro(amount);
    const text = reason.trim();
    setAmountError(cents === null ? "Trag den Plan als Betrag ein, z. B. 12.000." : null);
    setReasonError(text.length < 3 ? "Nenn kurz den Grund, warum du abweichend planst." : null);
    if (cents === null || text.length < 3) {
      return;
    }
    setBusy(true);
    setPlanValue(data.year, line.item_id, cents, text)
      .then((result) => onChanged(result, `${line.name} ist mit ${formatEuro(cents)} geplant.`))
      .catch((problem: unknown) => onFailed(problem, "Der Plan konnte nicht gespeichert werden."))
      .finally(() => setBusy(false));
  };

  const diff = line.previous_cents === null ? null : line.plan_cents - line.previous_cents;
  return (
    <>
      <EntrySheet
        id={line.item_id}
        label={`Plan für ${line.name}`}
        onClose={onClose}
        paging={paging}
        icon="posten"
        title={line.name}
        sub={
          <>
            <PlanTypePill type={line.kind} />{" "}
            <span className="pill pill-neutral">{RUNTIME_LABELS[line.runtime]}</span>
            {line.hand_cents !== null && (
              <>
                {" "}
                <span className="pill pill-todo">abweichend geplant</span>
              </>
            )}
          </>
        }
        figures={[
          {
            label: `Plan ${data.year_name}`,
            value: <span className="head-big">{formatEuro(line.plan_cents)}</span>,
          },
          {
            label: `Plan ${previousName}`,
            value: (
              <>
                {line.previous_cents === null ? "–" : formatEuro(line.previous_cents)}
                {diff ? (
                  <span className="small budget-muted">
                    {diff > 0 ? "+" : "−"}
                    {formatEuro(Math.abs(diff))}
                  </span>
                ) : null}
              </>
            ),
          },
        ]}
        facts={{
          facts: [
            { label: "Konto", value: accountText(line) },
            line.partner_name ? { label: "Partner", value: line.partner_name } : null,
            {
              label: "Posten",
              value: <Link to={itemPath(line.item_id, data.year)}>{line.number}</Link>,
            },
          ],
        }}
        hints={
          line.problem
            ? [
                {
                  key: "problem",
                  text: (
                    <>
                      {line.problem}.{" "}
                      {line.contract_id !== null && (
                        <Link to={contractPath(line.contract_id)}>Vertrag ergänzen</Link>
                      )}
                    </>
                  ),
                },
              ]
            : []
        }
        foot={
          editable && (
            <>
              <button
                type="button"
                className="button button-primary"
                onClick={() => setPlanning(true)}
              >
                {line.hand_cents === null ? "Abweichend planen" : "Abweichung ändern"}
              </button>
              {line.hand_cents !== null && (
                <ConfirmButton
                  className="button button-secondary"
                  confirm={{
                    title: "Berechnung übernehmen?",
                    text: `${line.name} wird wieder mit dem berechneten Betrag von ${formatEuro(line.calc_cents)} geplant. Der abweichende Betrag und sein Grund entfallen.`,
                    action: "Übernehmen",
                  }}
                  onConfirm={() =>
                    resetPlanValue(data.year, line.item_id)
                      .then((result) =>
                        onChanged(result, `${line.name} ist wieder mit der Berechnung geplant.`),
                      )
                      .catch((problem: unknown) =>
                        onFailed(problem, "Die Berechnung konnte nicht übernommen werden."),
                      )
                  }
                >
                  Berechnung übernehmen
                </ConfirmButton>
              )}
            </>
          )
        }
      >
        <section>
          <h3>
            So wird gerechnet <InfoTip term="budget.berechnet" />
          </h3>
          <ol className="plan-steps">
            <li>
              <span>
                {line.source === "vertrag" && line.contract_id !== null ? (
                  <>
                    Vertrag <Link to={contractPath(line.contract_id)}>{line.contract_title}</Link>
                  </>
                ) : (
                  "Betrag am Budgetposten"
                )}
                <span className="small budget-muted">
                  {line.source === "vertrag" ? formulaText(line) : ""}
                  {line.ends_in_year ? " (endet im Jahr)" : ""}
                </span>
              </span>
              <span
                className={
                  line.hand_cents !== null ? "betrag budget-struck budget-muted" : "betrag"
                }
              >
                {formatEuro(line.calc_cents)}
              </span>
            </li>
            {line.hand_cents !== null && (
              <li data-hand="">
                <span>
                  Abweichend geplant{line.reason && <span className="small">{line.reason}</span>}
                </span>
                <span className="betrag">{formatEuro(line.hand_cents)}</span>
              </li>
            )}
            <li data-summe="">
              <span>Plan {data.year_name}</span>
              <strong className="betrag">{formatEuro(line.plan_cents)}</strong>
            </li>
          </ol>
        </section>
      </EntrySheet>
      {planning && (
        <FormDialog
          narrow
          title="Abweichend planen"
          sub={`${line.name}, berechnet sind ${formatEuro(line.calc_cents)}`}
          dirty={amount !== euroInput(line.hand_cents ?? line.calc_cents) || reason !== line.reason}
          busy={busy}
          onClose={() => setPlanning(false)}
          onSubmit={onSave}
          actions={
            <button type="submit" className="button button-primary" disabled={busy}>
              Übernehmen
            </button>
          }
        >
          <RequiredNote />
          <Field label={`Plan ${data.year_name}`} required className="narrow" error={amountError}>
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            )}
          </Field>
          <Field
            label="Grund"
            required
            hint="Steht in der Planung und im Excel-Export, z. B. „10 Lizenzen mehr für neue Stellen“."
            error={reasonError}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                maxLength={300}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        </FormDialog>
      )}
    </>
  );
}
