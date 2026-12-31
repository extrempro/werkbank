import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { BUDGET_INVOICES_PATH, BUDGET_ITEMS_PATH } from "../../navigation";
import { navigate, useSearchParam } from "../../router";
import {
  BUDGET_EDITOR_ROLES,
  createQuickInvoices,
  euroInput,
  fetchBudgetSettings,
  fetchInvoiceSuggestion,
  fiscalYearOf,
  formatEuro,
  formatRate,
  parseEuro,
  previewQuickInvoices,
  type QuickInvoiceOutcome,
  type QuickInvoiceRow,
} from "./api";
import { invoicePath, itemIdsFromParam, itemPath, linkedYear } from "./links";
import { BudgetHead, FormStep, ReadOnlyNote } from "./shared";

/** Gründe, die der Dialog vor dem Erfassen höchstens aufzählt. */
const SHOWN_PROBLEMS = 5;

interface Row {
  itemId: number;
  itemNumber: string;
  itemName: string;
  account: string;
  partner: string | null;
  taxRateBp: number;
  /** Offener Rest im Geschäftsjahr, brutto */
  restGross: number;
  internal: string;
  /** Externe Nummer, freiwillig */
  number: string;
  date: string;
  amount: string;
  /** Grund des Servers, warum die Zeile nicht erfasst wird */
  problem: string | null;
}

interface Created {
  invoiceId: number;
  number: string;
  itemNumber: string;
}

interface Loaded {
  year: number;
  yearName: string;
  yearLabel: string;
  startMonth: number;
  numberExample: string | null;
  notes: string[];
}

function invoices(count: number): string {
  return count === 1 ? "1 Rechnung" : `${count} Rechnungen`;
}

/** Fehlende oder falsche Angaben je Zeile, mit Links zu den Feldern. */
function rowProblems(rows: Row[]): Problem[] {
  return rows.flatMap((row) => {
    const problems: Problem[] = [];
    if (!row.internal.trim()) {
      problems.push({
        id: `schnell-intern-${row.itemId}`,
        label: `${row.itemNumber}: Interne Rechnungsnummer`,
        text: "Trag die interne Rechnungsnummer ein.",
      });
    }
    if (!row.date) {
      problems.push({
        id: `schnell-datum-${row.itemId}`,
        label: `${row.itemNumber}: Rechnungsdatum`,
        text: "Trag das Rechnungsdatum ein.",
      });
    }
    if (parseEuro(row.amount) === null) {
      problems.push({
        id: `schnell-betrag-${row.itemId}`,
        label: `${row.itemNumber}: Betrag`,
        text: "Trag den Betrag brutto ein, z. B. 1.190,00.",
      });
    }
    return problems;
  });
}

function payload(rows: Row[]): QuickInvoiceRow[] {
  return rows.map((row) => ({
    item_id: row.itemId,
    internal_number: row.internal.trim(),
    number: row.number.trim(),
    invoice_date: row.date,
    gross_cents: parseEuro(row.amount) ?? 0,
  }));
}

/** Inhalt des Dialogs: was erfasst wird und was nicht, mit Grund. */
function PreviewText({ preview, rows }: { preview: QuickInvoiceOutcome; rows: Row[] }) {
  const failed = preview.rows.filter((entry) => entry.problem !== null);
  const notes = preview.rows.flatMap((entry) => (entry.problem === null ? entry.notes : []));
  return (
    <div className="bulk-summary">
      <p>
        Je Budgetposten entsteht eine eigene Rechnung mit dem Partner des Postens als
        Rechnungssteller.{" "}
        {preview.status === "gebucht"
          ? "Sie sind sofort gebucht und zählen zum Ist."
          : "Sie stehen danach zum Prüfen beim Budgetverwalter."}
      </p>
      <ul className="bulk-groups">
        <li>
          <span className="pill pill-ok">{preview.ready}</span>{" "}
          {preview.ready === 1 ? "wird erfasst" : "werden erfasst"}
        </li>
        {failed.length > 0 && (
          <li>
            <span className="pill pill-todo">{failed.length}</span>{" "}
            {failed.length === 1 ? "geht nicht und bleibt" : "gehen nicht und bleiben"} stehen
          </li>
        )}
      </ul>
      {failed.length > 0 && (
        <ul className="small">
          {failed.slice(0, SHOWN_PROBLEMS).map((entry) => (
            <li key={entry.index}>
              {entry.item_number || rows[entry.index]?.itemNumber}: {entry.problem}
            </li>
          ))}
          {failed.length > SHOWN_PROBLEMS && <li>+ {failed.length - SHOWN_PROBLEMS} weitere</li>}
        </ul>
      )}
      {notes.length > 0 && (
        <ul className="small">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Schnellerfassung liegengebliebener Belege: je gewähltem Budgetposten eine eigene Rechnung.
 * Rechnungssteller und Steuersatz kommen aus dem Posten; einzutragen sind nur die
 * Rechnungsnummern, Datum und Betrag. Zeilen, die nicht gehen, bleiben mit Grund stehen.
 */
export function QuickInvoicesPage({ roles }: { roles: readonly string[] }) {
  const canEdit = roles.some((role) => BUDGET_EDITOR_ROLES.includes(role));
  const postenParam = useSearchParam("posten");
  const yearParam = useSearchParam("jahr");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [allDate, setAllDate] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created[]>([]);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, dialog] = useConfirm();

  useEffect(() => {
    const ids = itemIdsFromParam(postenParam);
    if (!canEdit || ids.length === 0) {
      return;
    }
    let active = true;
    Promise.all([fetchInvoiceSuggestion(ids, linkedYear(yearParam)), fetchBudgetSettings()])
      .then(([suggestion, settings]) => {
        if (!active) {
          return;
        }
        setLoaded({
          year: suggestion.year,
          yearName: suggestion.year_name,
          yearLabel: settings.year_label,
          startMonth: settings.start_month,
          numberExample: settings.invoice_number?.example ?? null,
          notes: suggestion.notes.filter((note) => !note.includes("verschiedene Partner")),
        });
        setRows(
          suggestion.lines.map((line) => ({
            itemId: line.item_id,
            itemNumber: line.item_number,
            itemName: line.item_name,
            account: `${line.account_number} ${line.account_name}`.trim(),
            partner: line.partner_name,
            taxRateBp: line.tax_rate_bp,
            restGross: line.gross_cents,
            internal: "",
            number: "",
            date: "",
            amount: line.gross_cents > 0 ? euroInput(line.gross_cents) : "",
            problem: line.partner_id === null ? "Der Budgetposten hat keinen Partner." : null,
          })),
        );
      })
      .catch((failure: unknown) => {
        if (active) {
          setFailed(errorText(failure, "Die Budgetposten konnten nicht geladen werden."));
        }
      });
    return () => {
      active = false;
    };
  }, [canEdit, postenParam, yearParam]);

  const change = (itemId: number, values: Partial<Row>) =>
    setRows((current) =>
      current.map((row) => (row.itemId === itemId ? { ...row, ...values, problem: null } : row)),
    );

  const problems = submitted ? rowProblems(rows) : [];

  const head = (
    <>
      <BackLink to={BUDGET_ITEMS_PATH}>Budgetposten</BackLink>
      <BudgetHead
        title="Rechnungen erfassen"
        sub="Für liegengebliebene Belege: je Budgetposten eine eigene Rechnung."
      />
    </>
  );

  if (!canEdit) {
    return (
      <div className="page">
        {head}
        <ReadOnlyNote roles={roles} />
      </div>
    );
  }
  if (itemIdsFromParam(postenParam).length === 0) {
    return (
      <div className="page">
        {head}
        <p className="hint-box">
          Wähl in den <Link to={BUDGET_ITEMS_PATH}>Budgetposten</Link> die Posten aus, zu denen du
          Belege hast, und dann „Rechnungen erfassen“.
        </p>
      </div>
    );
  }
  if (failed) {
    return (
      <div className="page">
        {head}
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      </div>
    );
  }
  if (!loaded) {
    return (
      <div className="page">
        {head}
        <Loading page />
      </div>
    );
  }

  const finish = (outcome: QuickInvoiceOutcome, sent: Row[]) => {
    const done: Created[] = [];
    const left: Row[] = [];
    outcome.rows.forEach((entry) => {
      const row = sent[entry.index];
      if (!row) {
        return;
      }
      if (entry.invoice_id !== null) {
        done.push({
          invoiceId: entry.invoice_id,
          number: row.internal.trim(),
          itemNumber: row.itemNumber,
        });
      } else {
        left.push({ ...row, problem: entry.problem });
      }
    });
    setCreated((current) => [...done, ...current]);
    setRows(left);
    setSubmitted(false);
    if (left.length === 0) {
      setMessage({ kind: "status", text: `${invoices(done.length)} erfasst.` });
    } else {
      setMessage({
        kind: "alert",
        text: `${invoices(done.length)} erfasst. ${
          left.length === 1 ? "1 Zeile ging" : `${left.length} Zeilen gingen`
        } nicht, der Grund steht an der Zeile.`,
      });
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (rowProblems(rows).length > 0 || busy) {
      return;
    }
    const sent = rows;
    setBusy(true);
    previewQuickInvoices(payload(sent))
      .then((preview) => {
        setRows((current) =>
          current.map((row, index) => ({
            ...row,
            problem: preview.rows[index]?.problem ?? null,
          })),
        );
        if (preview.ready === 0) {
          setMessage({
            kind: "alert",
            text: "Keine Zeile lässt sich so erfassen. Der Grund steht an der Zeile.",
          });
          return;
        }
        ask(
          {
            title: `${invoices(preview.ready)} erfassen?`,
            text: <PreviewText preview={preview} rows={sent} />,
            action: preview.ready === 1 ? "Rechnung erfassen" : `${preview.ready} erfassen`,
          },
          () =>
            createQuickInvoices(payload(sent))
              .then((outcome) => finish(outcome, sent))
              .catch((failure: unknown) =>
                setMessage({
                  kind: "alert",
                  text: errorText(failure, "Die Rechnungen konnten nicht erfasst werden."),
                }),
              ),
        );
      })
      .catch((failure: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(failure, "Die Angaben konnten nicht geprüft werden."),
        }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <div className="page page-wide budget-page">
      {head}
      <Feedback message={message} onClose={() => setMessage(null)} />
      {dialog}
      {created.length > 0 && (
        <section className="panel" aria-labelledby="schnell-erfasst">
          <div className="detail-body">
            <h2 id="schnell-erfasst">Erfasst</h2>
            <ul className="quick-done">
              {created.map((entry) => (
                <li key={entry.invoiceId}>
                  <Link to={invoicePath(entry.invoiceId, loaded.year)}>
                    Rechnung {entry.number}
                  </Link>{" "}
                  · {entry.itemNumber}
                </li>
              ))}
            </ul>
            <p>
              <Link to={BUDGET_INVOICES_PATH}>Zu den Rechnungen</Link>
            </p>
          </div>
        </section>
      )}
      {rows.length === 0 ? (
        created.length === 0 && <p className="hint-box">Es sind keine Budgetposten mehr übrig.</p>
      ) : (
        <form className="panel detail-body budget-form quick-form" onSubmit={onSubmit} noValidate>
          <p className="hint-box" role="note">
            Rechnungssteller ist der Partner des Postens, der Steuersatz kommt aus dem Posten.
            Vorbelegt ist der offene Rest <InfoTip term="budget.offener-rest" /> für{" "}
            {loaded.yearLabel} {loaded.yearName}; gleich ihn mit dem Beleg ab. Den Beleg als PDF
            hängst du später an der Rechnung an.
          </p>
          {loaded.notes.length > 0 && (
            <ul className="small">
              {loaded.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
          <RequiredNote />
          <ErrorSummary problems={problems} />
          <FormStep number={1} title="Für alle">
            <div className="quick-all">
              <Field label="Rechnungsdatum für alle" hint="Füllt das Datum in jeder Zeile.">
                {(control) => (
                  <input
                    {...control}
                    type="date"
                    value={allDate}
                    onChange={(event) => setAllDate(event.target.value)}
                  />
                )}
              </Field>
              <button
                type="button"
                className="button button-secondary"
                disabled={!allDate}
                onClick={() => setRows(rows.map((row) => ({ ...row, date: allDate })))}
              >
                Für alle übernehmen
              </button>
            </div>
          </FormStep>
          <FormStep number={2} title={`Belege (${rows.length})`}>
            <div className="quick-rows form-wide">
              {rows.map((row) => {
                const year = fiscalYearOf(row.date, loaded.startMonth);
                return (
                  <fieldset key={row.itemId} className="budget-fieldset quick-row">
                    <legend>
                      {row.itemNumber} · {row.itemName}
                    </legend>
                    <div className="quick-row-head">
                      <p className="small budget-muted">
                        {row.partner ?? "ohne Partner"} · {row.account} · Steuersatz{" "}
                        {formatRate(row.taxRateBp)} · offen {formatEuro(row.restGross)} ·{" "}
                        <Link to={itemPath(row.itemId, loaded.year)}>Posten ansehen</Link>
                      </p>
                      {rows.length > 1 && (
                        <IconButton
                          icon="schliessen"
                          small
                          label={`${row.itemNumber} aus der Liste nehmen`}
                          onClick={() =>
                            setRows(rows.filter((entry) => entry.itemId !== row.itemId))
                          }
                        />
                      )}
                    </div>
                    {row.problem && (
                      <p className="hint-box hint-bad" id={`schnell-problem-${row.itemId}`}>
                        {row.problem}
                      </p>
                    )}
                    <div className="quick-row-fields">
                      <Field
                        label="Interne Rechnungsnummer"
                        id={`schnell-intern-${row.itemId}`}
                        required
                        hint={
                          loaded.numberExample ? `z. B. ${loaded.numberExample}` : "der Buchhaltung"
                        }
                        error={problemFor(problems, `schnell-intern-${row.itemId}`)}
                      >
                        {(control) => (
                          <input
                            {...control}
                            type="text"
                            maxLength={60}
                            value={row.internal}
                            onChange={(event) =>
                              change(row.itemId, { internal: event.target.value })
                            }
                          />
                        )}
                      </Field>
                      <Field label="Externe Rechnungsnummer" hint="freiwillig, vom Beleg">
                        {(control) => (
                          <input
                            {...control}
                            type="text"
                            maxLength={80}
                            value={row.number}
                            onChange={(event) => change(row.itemId, { number: event.target.value })}
                          />
                        )}
                      </Field>
                      <Field
                        label="Rechnungsdatum"
                        id={`schnell-datum-${row.itemId}`}
                        required
                        hint={
                          year !== null && year !== loaded.year
                            ? `Zählt für ein anderes Jahr als ${loaded.yearName}. Prüf den Betrag.`
                            : undefined
                        }
                        error={problemFor(problems, `schnell-datum-${row.itemId}`)}
                      >
                        {(control) => (
                          <input
                            {...control}
                            type="date"
                            value={row.date}
                            onChange={(event) => change(row.itemId, { date: event.target.value })}
                          />
                        )}
                      </Field>
                      <Field
                        label="Betrag brutto"
                        id={`schnell-betrag-${row.itemId}`}
                        required
                        hint="in Euro, laut Beleg"
                        error={problemFor(problems, `schnell-betrag-${row.itemId}`)}
                      >
                        {(control) => (
                          <input
                            {...control}
                            type="text"
                            inputMode="decimal"
                            value={row.amount}
                            onChange={(event) => change(row.itemId, { amount: event.target.value })}
                          />
                        )}
                      </Field>
                    </div>
                  </fieldset>
                );
              })}
            </div>
          </FormStep>
          <div className="form-actions">
            <button type="submit" className="button button-primary" disabled={busy}>
              {rows.length === 1 ? "Rechnung erfassen" : `${rows.length} Rechnungen erfassen`}
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => navigate(BUDGET_ITEMS_PATH)}
            >
              Abbrechen
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
