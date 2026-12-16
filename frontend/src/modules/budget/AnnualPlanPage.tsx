import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback } from "../../components/Feedback";
import { Field, RequiredNote } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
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
  freezePlan,
  parseEuro,
  resetPlanValue,
  setPlanValue,
  unfreezePlan,
  type AnnualPlan,
  type PlanLine,
} from "./api";
import { PlanTypePill } from "./ItemsPage";
import { contractPath, itemPath } from "./links";
import { BudgetHead, ReadOnlyNote } from "./shared";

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

/** IT-Budget › Jahresplanung: Plan je Budgetposten, Rahmen und Puffer; abweichend planen, festschreiben. */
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
  const filtered = needle !== "" || filter !== "alle";
  const chosen = lines.find((line) => line.item_id === chosenId) ?? null;
  const problems = lines.filter((line) => line.problem !== null);
  const planned = data ? data.fix_cents + data.extra_cents : 0;
  const editable = canManage && data !== null && !data.frozen;

  const apply = (result: AnnualPlan, text: string) => {
    setData(result);
    setMessage({ kind: "status", text });
  };
  const fail = (problem: unknown, text: string) => {
    setMessage({ kind: "alert", text: errorText(problem, text) });
  };

  return (
    <div className="page page-wide budget-page">
      <BudgetHead
        title={data ? `Jahresplanung ${label} ${data.year_name}` : "Jahresplanung"}
        sub="Die Fixkosten rechnet die Werkbank aus Verträgen und laufenden Budgetposten, geplant zusätzlich kommt aus den Posten mit dieser Planart. Plane nur dort abweichend, wo du es besser weißt, und nenn den Grund. Alle Beträge sind brutto."
      >
        {data && (
          <div className="budget-head-actions">
            <label className="filter-field">
              {label}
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
            <a className="button button-secondary" href={annualPlanExportUrl(data.year)} download>
              Excel-Export
            </a>
          </div>
        )}
      </BudgetHead>
      <ReadOnlyNote roles={roles} />
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          Die Jahresplanung konnte nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
      {data && (
        <>
          <ol className="budget-steps" aria-label="Stand der Planung">
            <li aria-current={data.frozen ? undefined : "step"}>
              <span className="budget-step-nr">1</span> Planen
            </li>
            <li className={data.frame_cents !== null ? "done" : undefined}>
              <span className="budget-step-nr">2</span> Rahmen eintragen
            </li>
            <li
              aria-current={data.frozen ? "step" : undefined}
              className={data.frozen ? "done" : undefined}
            >
              <span className="budget-step-nr">3</span>
              {data.frozen ? " Bewilligt, Plan festgeschrieben" : " Bewilligen und festschreiben"}
            </li>
          </ol>

          <section className="panel budget-annual-sums" aria-labelledby="planung-summen">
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
                  {data.frozen ? "bewilligt" : "Betrag, den du beantragst"}
                  {canManage && !data.frozen && (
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
                      ? "Der Rahmen reicht nicht: kürze den Plan oder beantrage mehr."
                      : `${data.frame_cents ? Math.round((data.buffer_cents / data.frame_cents) * 100) : 0} % des Rahmens`}
                </dd>
              </div>
            </dl>
          </section>

          {data.frozen && (
            <div className="hint-box hint-ok budget-frozen">
              <p>
                <strong>Plan festgeschrieben.</strong> Ändert sich später ein Vertrag oder ein
                Betrag, bleibt der Plan stehen; die Änderung siehst du in „Erwartet“.
                {data.approved_by_name && (
                  <>
                    {" "}
                    Festgeschrieben von{" "}
                    <PersonName oid={data.approved_by_oid} name={data.approved_by_name} />
                    {data.approved_at
                      ? ` am ${new Date(data.approved_at).toLocaleDateString("de-DE")}`
                      : ""}
                    .
                  </>
                )}
              </p>
              {canManage && (
                <ConfirmButton
                  className="button button-secondary"
                  confirm={{
                    title: "Festschreiben aufheben?",
                    text: `Der Plan für ${data.year_name} rechnet sich dann wieder aus Verträgen und Budgetposten. Abweichend geplante Beträge bleiben.`,
                    action: "Aufheben",
                  }}
                  onConfirm={() =>
                    unfreezePlan(data.year)
                      .then((result) =>
                        apply(
                          result,
                          `Der Plan für ${data.year_name} ist nicht mehr festgeschrieben.`,
                        ),
                      )
                      .catch((problem: unknown) =>
                        fail(problem, "Das Festschreiben konnte nicht aufgehoben werden."),
                      )
                  }
                >
                  Festschreiben aufheben
                </ConfirmButton>
              )}
            </div>
          )}

          {problems.length > 0 && !data.frozen && (
            <section className="hint-box hint-warn" aria-labelledby="planung-fehlt">
              <h2 id="planung-fehlt" className="budget-hint-title">
                {problems.length === 1
                  ? "1 Budgetposten kann nicht berechnet werden"
                  : `${problems.length} Budgetposten können nicht berechnet werden`}
              </h2>
              <ul>
                {problems.slice(0, 5).map((line) => (
                  <li key={line.item_id}>
                    <strong>{line.name}</strong>: {line.problem}.{" "}
                    <Link
                      to={
                        line.contract_id !== null
                          ? contractPath(line.contract_id)
                          : itemPath(line.item_id, data.year)
                      }
                    >
                      {line.contract_id !== null ? "Vertrag ergänzen" : "Budgetposten ergänzen"}
                    </Link>
                  </li>
                ))}
              </ul>
              {problems.length > 5 && (
                <p className="small">
                  <button
                    type="button"
                    className="button button-ghost button-dense"
                    onClick={() => setFilter("fehlt")}
                  >
                    Alle {problems.length} zeigen
                  </button>
                </p>
              )}
              <p className="small">
                Sie zählen bis dahin mit 0 € oder dem, was du abweichend planst.
              </p>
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

          {canManage && !data.frozen && (
            <section className="panel budget-freeze" aria-labelledby="planung-festschreiben">
              <h2 id="planung-festschreiben">Plan festschreiben</h2>
              <p className="small">
                Bis zur Bewilligung rechnet sich der Plan bei jeder Änderung an Verträgen und
                Budgetposten neu. Ist der Rahmen bewilligt, schreibst du den Plan fest; danach folgt
                nur noch „Erwartet“ den Verträgen.
              </p>
              {data.frame_cents === null && (
                <p className="small budget-bad">Trag zuerst den Rahmen für {data.year_name} ein.</p>
              )}
              <ConfirmButton
                className="button button-primary"
                disabled={data.frame_cents === null}
                confirm={{
                  title: `Plan ${data.year_name} festschreiben?`,
                  text: `Der Plan von ${lines.length} Budgetposten wird mit zusammen ${formatEuro(planned)} festgeschrieben. Spätere Änderungen an Verträgen ändern ihn nicht mehr; du kannst das Festschreiben wieder aufheben.`,
                  action: "Festschreiben",
                }}
                onConfirm={() =>
                  freezePlan(data.year)
                    .then((result) =>
                      apply(result, `Der Plan für ${data.year_name} ist festgeschrieben.`),
                    )
                    .catch((problem: unknown) =>
                      fail(problem, "Der Plan konnte nicht festgeschrieben werden."),
                    )
                }
              >
                Rahmen bewilligt: Plan festschreiben
              </ConfirmButton>
            </section>
          )}
        </>
      )}
      {data && chosen && (
        <DetailSheet label={`Plan für ${chosen.name}`} onClose={() => open(null)}>
          <PlanDetail
            key={`${chosen.item_id}-${chosen.hand_cents ?? "berechnet"}-${data.frozen}`}
            data={data}
            line={chosen}
            previousName={previousName}
            editable={editable}
            onChanged={apply}
            onFailed={fail}
          />
        </DetailSheet>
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
}: {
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

  return (
    <div className="detail-body">
      <p className="module-label">Jahresplanung {data.year_name}</p>
      <h2>{line.name}</h2>
      <p className="budget-badges">
        <PlanTypePill type={line.kind} />
        <span className="pill pill-neutral">{RUNTIME_LABELS[line.runtime]}</span>
        {line.hand_cents !== null && <span className="pill pill-todo">abweichend geplant</span>}
      </p>
      <dl className="facts">
        <div>
          <dt>Konto</dt>
          <dd>{accountText(line)}</dd>
        </div>
        {line.partner_name && (
          <div>
            <dt>Partner</dt>
            <dd>{line.partner_name}</dd>
          </div>
        )}
        <div>
          <dt>So wird gerechnet</dt>
          <dd>
            {line.source === "vertrag" && line.contract_id !== null ? (
              <>
                Vertrag <Link to={contractPath(line.contract_id)}>{line.contract_title}</Link>:{" "}
                {formulaText(line)}
                {line.ends_in_year ? " (endet im Jahr)" : ""}
              </>
            ) : (
              "Betrag am Budgetposten"
            )}
            {line.problem && <span className="budget-bad budget-line">{line.problem}</span>}
          </dd>
        </div>
        <div>
          <dt>Plan {previousName}</dt>
          <dd>{line.previous_cents === null ? "–" : formatEuro(line.previous_cents)}</dd>
        </div>
        <div>
          <dt>
            Berechnet <InfoTip term="budget.berechnet" />
          </dt>
          <dd>{formatEuro(line.calc_cents)}</dd>
        </div>
        <div>
          <dt>Plan {data.year_name}</dt>
          <dd>
            <strong>{formatEuro(line.plan_cents)}</strong>
            {line.hand_cents !== null && line.reason && (
              <span className="budget-line">Grund: {line.reason}</span>
            )}
          </dd>
        </div>
      </dl>
      <p>
        <Link to={itemPath(line.item_id, data.year)}>Zum Budgetposten</Link>
      </p>
      {data.frozen && (
        <p className="small budget-muted">
          Der Plan ist festgeschrieben. Um ihn zu ändern, hebe das Festschreiben auf.
        </p>
      )}
      {editable && (
        <form className="settings-form" onSubmit={onSave} noValidate>
          <h3>Abweichend planen</h3>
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
          <div className="actions">
            <button type="submit" className="button button-primary" disabled={busy}>
              Übernehmen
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
          </div>
        </form>
      )}
    </div>
  );
}
