import { useEffect, useState } from "react";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  Segmented,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { useDirty } from "../../components/useDirty";
import { errorText } from "../../api";
import { DetailSheet } from "../../components/DetailSheet";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { rowLink } from "../../components/rowLink";
import {
  compareStable,
  GroupHead,
  SortGroupFields,
  SortHeader,
  useClosedGroups,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import { BUDGET_ITEMS_PATH } from "../../navigation";
import { setLeaveGuard, useSearchParam } from "../../router";
import {
  BUDGET_EDITOR_ROLES,
  createAccount,
  fetchAccounts,
  fetchBudgetOverview,
  formatEuro,
  KIND_LABELS,
  rememberedYear,
  rememberYear,
  share,
  updateAccount,
  type Account,
  type AccountKind,
  type Overview,
  type OverviewRow,
} from "./api";
import { BudgetHead, ReadOnlyNote } from "./shared";
import { Feedback } from "../../components/Feedback";

interface FormProps {
  /** null: neues Konto anlegen. */
  account: Account | null;
  /** Rückmeldung zum eben angelegten Konto, wenn die Maske für das nächste offen bleibt. */
  notice?: string | null;
  /** next: Die Maske bleibt für das nächste Konto offen. */
  onSaved: (account: Account, next: boolean) => void;
  onCancel: () => void;
}

function AccountForm({ account, notice = null, onSaved, onCancel }: FormProps) {
  const [number, setNumber] = useState(account?.number ?? "");
  const [name, setName] = useState(account?.name ?? "");
  const [kind, setKind] = useState<AccountKind>(account?.kind ?? "laufend");
  const [note, setNote] = useState(account?.note ?? "");
  const [active, setActive] = useState(account?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [tried, setTried] = useState(false);
  const dirty = useDirty([number, name, kind, note, active]);

  // Geprüft wird beim Absenden, danach bei jeder Änderung.
  const problems: Problem[] = [];
  if (!number.trim()) {
    problems.push({
      id: "konto-nummer",
      label: "Kontonummer",
      text: "Trag eine Kontonummer ein.",
    });
  }
  if (!name.trim()) {
    problems.push({ id: "konto-name", label: "Bezeichnung", text: "Trag eine Bezeichnung ein." });
  }
  const shown = tried ? problems : [];

  const save = (next: boolean) => {
    setTried(true);
    if (problems.length > 0) {
      return;
    }
    const update = { number: number.trim(), name: name.trim(), kind, note: note.trim(), active };
    setBusy(true);
    setError(null);
    (account ? updateAccount(account.id, update) : createAccount(update))
      .then((saved) => {
        setLeaveGuard(null);
        onSaved(saved, next);
      })
      .catch((problem: unknown) => {
        setError(errorText(problem, "Das Konto konnte nicht gespeichert werden."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title={account ? `Konto ${account.number} bearbeiten` : "Konto anlegen"}
      narrow
      dirty={dirty}
      busy={busy}
      error={error}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
      actions={
        <>
          <button type="submit" className="button button-primary" disabled={busy}>
            {account ? "Änderungen speichern" : "Konto anlegen"}
          </button>
          {!account && (
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={() => save(true)}
            >
              Anlegen und nächstes eintragen
            </button>
          )}
        </>
      }
    >
      {notice && (
        <p role="status" className="hint-box hint-ok">
          {notice}
        </p>
      )}
      <RequiredNote />
      <ErrorSummary problems={shown} />
      <Field
        label="Kontonummer"
        id="konto-nummer"
        required
        error={problemFor(shown, "konto-nummer")}
      >
        {(control) => (
          <input
            {...control}
            type="text"
            value={number}
            maxLength={20}
            onChange={(event) => setNumber(event.target.value)}
          />
        )}
      </Field>
      <Field label="Bezeichnung" id="konto-name" required error={problemFor(shown, "konto-name")}>
        {(control) => (
          <input
            {...control}
            type="text"
            value={name}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Segmented
        label="Art"
        value={kind}
        options={(["laufend", "investition"] as const).map((entry) => ({
          value: entry,
          label: KIND_LABELS[entry],
        }))}
        onChange={setKind}
      />
      <Field label="Notiz">
        {(control) => (
          <input
            {...control}
            type="text"
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
      {account && (
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
          />
          Konto ist aktiv
        </label>
      )}
    </FormDialog>
  );
}

type StandFilter = "aktiv" | "stillgelegt" | "alle";
type AccountSort = "nummer" | "name" | "geplant" | "ist" | "ausschoepfung";
type AccountGroup = "keine" | "art";

const SORTS: SortOption<AccountSort>[] = [
  { key: "nummer", label: "Kontonummer", up: "aufsteigend", down: "absteigend" },
  { key: "name", label: "Bezeichnung", up: "A bis Z", down: "Z bis A" },
  { key: "geplant", label: "Geplant", up: "kleinste zuerst", down: "größte zuerst" },
  { key: "ist", label: "Ist", up: "kleinste zuerst", down: "größte zuerst" },
  { key: "ausschoepfung", label: "Ausschöpfung", up: "niedrigste zuerst", down: "höchste zuerst" },
];
const GROUPS: GroupOption<AccountGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
];

/** Ein Konto mit seinen Beträgen im gewählten Geschäftsjahr. */
interface Line {
  account: Account;
  expected: number;
  actual: number;
  projection: number;
}

function exhaustion(line: Line): number {
  return line.expected > 0 ? line.actual / line.expected : 0;
}

function sortValue(line: Line, key: AccountSort): number | string {
  switch (key) {
    case "nummer":
      return line.account.number;
    case "name":
      return line.account.name;
    case "geplant":
      return line.expected;
    case "ist":
      return line.actual;
    case "ausschoepfung":
      return exhaustion(line);
  }
}

function compareValues(left: number | string, right: number | string): number {
  return typeof left === "number" && typeof right === "number"
    ? left - right
    : String(left).localeCompare(String(right), "de", { numeric: true });
}

/** IT-Budget › Konten: Konten des Budgets mit Plan, Ist und Hochrechnung; anlegen, ändern, stilllegen. */
export function AccountsPage({ roles }: { roles: readonly string[] }) {
  const canEdit = BUDGET_EDITOR_ROLES.some((role) => roles.includes(role));
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [year, setYear] = useState<number | null>(rememberedYear);
  const [failed, setFailed] = useState(false);
  // Maske für ein neues Konto; je Runde eine leere, mit Rückmeldung zum vorigen
  const [creating, setCreating] = useState<{ round: number; notice: string | null } | null>(null);
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StandFilter>("alle");
  const chosenParam = useSearchParam("auswahl");
  const [chosenId, setChosenId] = useState<number | null>(
    /^\d+$/.test(chosenParam) ? Number(chosenParam) : null,
  );
  const sortGroup = useSortGroup<AccountSort, AccountGroup>({
    storageKey: "werkbank-konten-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "nummer", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchAccounts()
      .then((result) => active && setAccounts(result))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    // Die Beträge sind eine Zugabe: Ohne sie bleibt die Liste nutzbar.
    fetchBudgetOverview(year)
      .then((result) => active && setOverview(result))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [year]);

  const amounts = new Map<number, OverviewRow>(
    (overview?.rows ?? []).map((row) => [row.account.id, row]),
  );
  const lines: Line[] = (accounts ?? []).map((account) => {
    const row = amounts.get(account.id);
    return {
      account,
      expected: row?.expected_cents ?? 0,
      actual: row?.actual_cents ?? 0,
      projection: row?.projection_cents ?? 0,
    };
  });
  const needle = search.trim().toLocaleLowerCase("de");
  const shown = lines
    .filter(
      (line) =>
        (filter === "alle" || line.account.active === (filter === "aktiv")) &&
        (needle === "" ||
          [line.account.number, line.account.name, line.account.note].some((text) =>
            text.toLocaleLowerCase("de").includes(needle),
          )),
    )
    .sort(
      compareStable(
        (left, right) =>
          compareValues(sortValue(left, sortGroup.sort.key), sortValue(right, sortGroup.sort.key)),
        sortGroup.sort.up,
        (left, right) =>
          left.account.number.localeCompare(right.account.number, "de", { numeric: true }) ||
          left.account.id - right.account.id,
      ),
    );
  const buckets: { key: AccountKind | ""; rows: Line[] }[] =
    sortGroup.group === "art"
      ? (["laufend", "investition"] as const)
          .map((kind) => ({ key: kind, rows: shown.filter((line) => line.account.kind === kind) }))
          .filter((bucket) => bucket.rows.length > 0)
      : [{ key: "", rows: shown }];
  const filtered = needle !== "" || filter !== "alle";
  const chosen = lines.find((line) => line.account.id === chosenId) ?? null;
  const label = overview?.settings.year_label ?? "Geschäftsjahr";

  const open = (id: number | null) => {
    setChosenId(id);
    setEditing(false);
    const url = new URL(window.location.href);
    if (id === null) {
      url.searchParams.delete("auswahl");
    } else {
      url.searchParams.set("auswahl", String(id));
    }
    window.history.replaceState(window.history.state, "", url);
  };

  const onSaved = (saved: Account, next: boolean) => {
    const others = (accounts ?? []).filter((entry) => entry.id !== saved.id);
    setAccounts([...others, saved]);
    const text = `Konto ${saved.number} ist gespeichert.`;
    setEditing(false);
    setStatus(next ? null : text);
    setCreating(next ? { round: (creating?.round ?? 0) + 1, notice: text } : null);
  };

  return (
    <div className="page page-wide budget-page">
      <BudgetHead
        title="Konten"
        sub="Die Konten, auf die das IT-Budget verteilt ist, mit Plan, Ist und Hochrechnung. Konten werden nicht gelöscht, sondern stillgelegt, damit frühere Jahre vollständig bleiben."
      >
        {overview && (
          <div className="settings-form">
            <label className="narrow">
              {label}
              <select
                value={overview.year}
                onChange={(event) => {
                  rememberYear(Number(event.target.value));
                  setYear(Number(event.target.value));
                }}
              >
                {overview.years.map((entry) => (
                  <option key={entry.year} value={entry.year}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </BudgetHead>
      <ReadOnlyNote roles={roles} />
      {canEdit && accounts && (
        <div className="budget-toolbar">
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              setStatus(null);
              setCreating({ round: 0, notice: null });
            }}
          >
            Konto anlegen
          </button>
        </div>
      )}
      {canEdit && accounts && creating && (
        <AccountForm
          key={`neu-${creating.round}`}
          account={null}
          notice={creating.notice}
          onSaved={onSaved}
          onCancel={() => setCreating(null)}
        />
      )}

      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Konten konnten nicht geladen werden.
        </p>
      )}
      {!failed && !accounts && <p role="status">Wird geladen …</p>}
      {accounts && accounts.length === 0 && (
        <p className="panel panel-empty">Es sind noch keine Konten angelegt.</p>
      )}
      {accounts && accounts.length > 0 && (
        <FilterBar<StandFilter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Kontonummer, Bezeichnung oder Notiz",
            onChange: setSearch,
          }}
          status={{
            label: "Stand",
            value: filter,
            onChange: setFilter,
            options: [
              {
                value: "aktiv",
                label: "Aktiv",
                count: lines.filter((line) => line.account.active).length,
              },
              {
                value: "stillgelegt",
                label: "Stillgelegt",
                count: lines.filter((line) => !line.account.active).length,
              },
              { value: "alle", label: "Alle", count: lines.length },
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
      )}
      {accounts && accounts.length > 0 && (
        <p role="status" className="small budget-muted">
          {filtered ? `${shown.length} von ${lines.length}` : lines.length}{" "}
          {lines.length === 1 ? "Konto" : "Konten"}
          {overview ? ` · ${label} ${overview.year_name}` : ""}
        </p>
      )}
      {accounts && accounts.length > 0 && shown.length === 0 && (
        <p className="panel panel-empty">Kein Konto passt zu Suche und Filter.</p>
      )}
      {shown.length > 0 && (
        <div
          className="table-wrap table-sticky card-wrap budget-table"
          tabIndex={0}
          role="region"
          aria-label="Konten"
        >
          <table className="table-cards">
            <caption className="visually-hidden">Konten des IT-Budgets</caption>
            <thead>
              <tr>
                <SortHeader state={sortGroup} sortKey="nummer">
                  Konto
                </SortHeader>
                <th scope="col">Art</th>
                <SortHeader state={sortGroup} sortKey="geplant" className="betrag">
                  Geplant
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="ist" className="betrag">
                  Ist
                </SortHeader>
                <th scope="col" className="betrag">
                  Hochrechnung <InfoTip term="budget.hochrechnung" />
                </th>
                <SortHeader state={sortGroup} sortKey="ausschoepfung">
                  Ausschöpfung
                </SortHeader>
                <th scope="col">Stand</th>
              </tr>
            </thead>
            {buckets.map((bucket) => {
              const isOpen = groupsOpen.isOpen(bucket.key);
              return (
                <tbody key={bucket.key || "alle"}>
                  {bucket.key !== "" && (
                    <GroupHead
                      colSpan={7}
                      title={KIND_LABELS[bucket.key]}
                      meta={`${bucket.rows.length} ${bucket.rows.length === 1 ? "Konto" : "Konten"} · geplant ${formatEuro(
                        bucket.rows.reduce((sum, line) => sum + line.expected, 0),
                      )} · Ist ${formatEuro(bucket.rows.reduce((sum, line) => sum + line.actual, 0))}`}
                      open={isOpen}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {isOpen &&
                    bucket.rows.map((line) => {
                      const over = line.projection > line.expected;
                      return (
                        <tr
                          key={line.account.id}
                          {...rowLink({
                            onOpen: () => open(line.account.id),
                            selected: line.account.id === chosenId,
                          })}
                        >
                          <th scope="row">
                            <button
                              type="button"
                              className="button-link link-title"
                              onClick={() => open(line.account.id)}
                            >
                              <span className="mono">{line.account.number}</span>{" "}
                              {line.account.name}
                            </button>
                            {line.account.note && (
                              <span className="small budget-muted budget-line">
                                {line.account.note}
                              </span>
                            )}
                          </th>
                          <td data-label="Art">{KIND_LABELS[line.account.kind]}</td>
                          <td className="betrag" data-label="Geplant">
                            {formatEuro(line.expected)}
                          </td>
                          <td className="betrag" data-label="Ist">
                            {formatEuro(line.actual)}
                          </td>
                          <td
                            className={over ? "betrag budget-bad" : "betrag"}
                            data-label="Hochrechnung"
                          >
                            {formatEuro(line.projection)}
                          </td>
                          <td data-label="Ausschöpfung">
                            {line.expected > 0 ? `${share(line.actual, line.expected)} %` : "–"}
                          </td>
                          <td data-label="Stand">
                            <span
                              className={line.account.active ? "pill pill-ok" : "pill pill-neutral"}
                            >
                              {line.account.active ? "aktiv" : "stillgelegt"}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
      {chosen && (
        <DetailSheet
          label={`Konto ${chosen.account.number} ${chosen.account.name}`}
          onClose={() => open(null)}
        >
          <div className="detail-body">
            <p className="module-label">Konto</p>
            <h2>
              <span className="mono">{chosen.account.number}</span> {chosen.account.name}
            </h2>
            <p className="budget-badges">
              <span className="pill pill-neutral">{KIND_LABELS[chosen.account.kind]}</span>
              <span className={chosen.account.active ? "pill pill-ok" : "pill pill-neutral"}>
                {chosen.account.active ? "aktiv" : "stillgelegt"}
              </span>
            </p>
            {chosen.account.note && <p>{chosen.account.note}</p>}
            <dl className="facts">
              <div>
                <dt>Geplant {overview?.year_name}</dt>
                <dd>{formatEuro(chosen.expected)}</dd>
              </div>
              <div>
                <dt>Ist</dt>
                <dd>
                  {formatEuro(chosen.actual)}
                  {chosen.expected > 0
                    ? ` · ${share(chosen.actual, chosen.expected)} % ausgeschöpft`
                    : ""}
                </dd>
              </div>
              <div>
                <dt>
                  Hochrechnung <InfoTip term="budget.hochrechnung" />
                </dt>
                <dd className={chosen.projection > chosen.expected ? "budget-bad" : undefined}>
                  {formatEuro(chosen.projection)}
                </dd>
              </div>
            </dl>
            <p>
              <Link to={`${BUDGET_ITEMS_PATH}?suche=${encodeURIComponent(chosen.account.number)}`}>
                Budgetposten dieses Kontos
              </Link>
            </p>
            {canEdit && (
              <div className="actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => {
                    setStatus(null);
                    setEditing(true);
                  }}
                >
                  Bearbeiten
                </button>
              </div>
            )}
          </div>
        </DetailSheet>
      )}
      {canEdit && chosen && editing && (
        <AccountForm
          key={`konto-${chosen.account.id}`}
          account={chosen.account}
          onSaved={onSaved}
          onCancel={() => setEditing(false)}
        />
      )}
      <Feedback
        message={status ? { kind: "status", text: status } : null}
        onClose={() => setStatus(null)}
      />
    </div>
  );
}
