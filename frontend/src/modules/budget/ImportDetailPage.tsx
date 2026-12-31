import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ListChoice } from "../../components/ListChoice";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { FilterBar } from "../../components/FilterBar";
import { errorText } from "../../api";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { BUDGET_IMPORT_PATH } from "../../navigation";
import {
  euroInput,
  fetchAccounts,
  fetchItems,
  fetchPartners,
  formatBudgetDay,
  formatEuro,
  parseEuro,
  type Account,
  type Item,
  type Partner,
} from "./api";
import {
  cancelImport,
  deleteImport,
  deleteRow,
  fetchImport,
  filterRows,
  IMPORT_STATUS_LABELS,
  nextOpenRow,
  percent,
  planCandidates,
  planRows,
  reopenRow,
  ROW_STATUS_LABELS,
  ROW_STATUS_PILLS,
  skipRow,
  takeRow,
  type ImportDetail,
  type ImportRow,
  type RowFilter,
  type TakeUpdate,
} from "./imports";
import { BudgetHead, DeleteButton } from "./shared";
import { navigate } from "../../router";
import { Feedback } from "../../components/Feedback";
import { ListPicker } from "../inventory/LookupPicker";
import { Field } from "../../components/Field";
import { LinkRow } from "../../components/rowLink";
import { ReviewSheet, useReviewSelection } from "../../components/ReviewSheet";

type PartnerChoice = "vorschlag" | "neu" | "andere";

interface EditorProps {
  detail: ImportDetail;
  row: ImportRow;
  accounts: Account[];
  items: Item[];
  partners: Partner[];
  onDone: (detail: ImportDetail, rowId: number, advance: boolean) => void;
}

/**
 * Eine Zeile prüfen: Partner, Bezeichnung, Konto, Betrag. Übernehmen legt einen eigenen
 * Budgetposten mit Partner an (Name aus der Bezeichnung), keine Rechnung.
 */
function RowEditor({ detail, row, accounts, items, partners, onDone }: EditorProps) {
  const id = useId();
  const accountOf = (number: string | null) =>
    accounts.find(
      (account) =>
        number !== null &&
        account.number.replace(/^0+/, "") === number.replace(/\s/g, "").replace(/^0+/, ""),
    );
  const suggested = row.partner_match !== "neu" && row.partner_id !== null;
  const [choice, setChoice] = useState<PartnerChoice>(suggested ? "vorschlag" : "neu");
  const [newName, setNewName] = useState(row.firm);
  const [otherId, setOtherId] = useState("");
  const [description, setDescription] = useState(row.description);
  const initialItem = items.find((item) => item.id === row.item_id);
  const [accountId, setAccountId] = useState(
    String(initialItem?.account_id ?? accountOf(row.account_number)?.id ?? ""),
  );
  const [gross, setGross] = useState(euroInput(row.gross_cents < 0 ? 0 : row.gross_cents));
  const [yearly, setYearly] = useState(row.yearly);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = row.status !== "offen";
  const grossCents = parseEuro(gross);
  // Stand nach dem Löschen der Zeile, für die Anzeige danach
  const removed = useRef<ImportDetail | null>(null);

  const onTake = (event: FormEvent) => {
    event.preventDefault();
    let problem: string | null = null;
    if (!accountId) {
      problem = "Bitte wähle ein Konto.";
    } else if (grossCents === null) {
      problem = "Der Betrag ist nicht lesbar. Bitte so eintragen: 1190,00";
    } else if (choice === "neu" && !newName.trim()) {
      problem = "Bitte trag einen Namen für den neuen Partner ein.";
    } else if (choice === "andere" && !otherId) {
      problem = "Bitte wähle einen Partner.";
    }
    if (problem !== null || grossCents === null) {
      setError(problem);
      return;
    }
    const update: TakeUpdate = {
      description: description.trim(),
      account_id: Number(accountId),
      gross_cents: grossCents,
      yearly,
    };
    if (choice === "neu") {
      update.new_partner = newName.trim();
    } else {
      update.partner_id = choice === "vorschlag" ? (row.partner_id ?? 0) : Number(otherId);
    }
    setBusy(true);
    setError(null);
    takeRow(detail.id, row.id, update)
      .then((result) => onDone(result, row.id, true))
      .catch((failure: unknown) => {
        setError(errorText(failure, "Die Zeile konnte nicht übernommen werden."));
        setBusy(false);
      });
  };

  const onSkip = () => {
    setBusy(true);
    skipRow(detail.id, row.id)
      .then((result) => onDone(result, row.id, true))
      .catch((failure: unknown) => {
        setError(errorText(failure, "Die Zeile konnte nicht übersprungen werden."));
        setBusy(false);
      });
  };

  const onReopen = () => {
    setBusy(true);
    reopenRow(detail.id, row.id)
      .then((result) => onDone(result, row.id, false))
      .catch((failure: unknown) => {
        setError(errorText(failure, "Die Zeile konnte nicht zurückgesetzt werden."));
        setBusy(false);
      });
  };

  const matchText =
    row.partner_match === "gefunden"
      ? `Partner „${row.partner_name}“ ist schon angelegt.`
      : row.partner_match === "entschieden"
        ? `Für diese Firma hast du „${row.partner_name}“ gewählt.`
        : `Ähnlicher Partner: „${row.partner_name}“ verwenden`;

  return (
    <form className="detail-body settings-form" onSubmit={onTake} noValidate>
      {row.hints.map((hint) => (
        <p key={hint} className="hint-box hint-warn">
          {hint}
        </p>
      ))}
      {done && (
        <p className="hint-box">
          {row.status === "uebernommen"
            ? "Diese Zeile ist als gebuchte Rechnung übernommen. Ändern oder löschen kannst du sie unter Rechnungen."
            : "Diese Zeile ist übersprungen."}
        </p>
      )}
      <fieldset className="budget-fieldset" disabled={done}>
        <legend>Rechnungssteller „{row.firm || "ohne Namen"}“</legend>
        {suggested && (
          <label className="check-label">
            <input
              type="radio"
              name={`${id}-partner`}
              checked={choice === "vorschlag"}
              onChange={() => setChoice("vorschlag")}
            />
            {matchText}
          </label>
        )}
        <label className="check-label">
          <input
            type="radio"
            name={`${id}-partner`}
            checked={choice === "neu"}
            onChange={() => setChoice("neu")}
          />
          Als neuen Partner anlegen
        </label>
        {choice === "neu" && (
          <Field label="Name des neuen Partners">
            {(control) => (
              <input
                {...control}
                type="text"
                value={newName}
                maxLength={160}
                onChange={(event) => setNewName(event.target.value)}
              />
            )}
          </Field>
        )}
        <label className="check-label">
          <input
            type="radio"
            name={`${id}-partner`}
            checked={choice === "andere"}
            onChange={() => setChoice("andere")}
          />
          Anderen vorhandenen Partner wählen
        </label>
        {choice === "andere" && (
          <ListPicker
            label="Partner"
            placeholder="Name des Partners …"
            options={partners.map((partner) => ({ id: partner.id, label: partner.name }))}
            value={otherId}
            onChange={setOtherId}
          />
        )}
        <p className="small">Die Entscheidung gilt auch für weitere Zeilen dieser Firma.</p>
      </fieldset>
      <fieldset className="budget-fieldset" disabled={done}>
        <legend>Budgetposten</legend>
        <p className="small">
          Aus der Datei:{" "}
          {[
            row.number || row.internal_number
              ? `Rechnung ${row.number || row.internal_number}`
              : "",
            row.internal_number && row.number ? `interne Nummer ${row.internal_number}` : "",
            row.invoice_date ? `vom ${formatBudgetDay(row.invoice_date)}` : "",
          ]
            .filter(Boolean)
            .join(", ") || "keine Rechnungsangaben"}
          . Das steht in der Notiz des Postens; eine Rechnung legt der Import nicht an.
        </p>
        <div className="form-grid">
          <Field label="Bezeichnung">
            {(control) => (
              <input
                {...control}
                type="text"
                value={description}
                maxLength={200}
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          </Field>
          <ListChoice
            label="Konto"
            unit="Konten"
            placeholder="Nummer oder Name des Kontos …"
            options={accounts.map((account) => ({
              id: account.id,
              label: `${account.number} ${account.name}`,
            }))}
            value={accountId}
            onChange={setAccountId}
          />
          <Field label="Erwartete Kosten brutto (Euro)">
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                value={gross}
                onChange={(event) => setGross(event.target.value)}
              />
            )}
          </Field>
        </div>
        <p className="small">
          {done
            ? `Budgetposten: ${row.item_name ?? "–"}`
            : `Übernehmen legt den Budgetposten „${description.trim() || "Name des Partners"}“ mit diesem Partner an, mit dem Betrag als erwarteten Kosten. Gibt es den Namen im Konto schon, bekommt er eine Nummer.`}
        </p>
        <label className="check-label">
          <input
            type="checkbox"
            checked={yearly}
            onChange={(event) => setYearly(event.target.checked)}
          />
          Jährlich (Vorschlag für die Planung des folgenden Jahres)
        </label>
      </fieldset>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      <div className="budget-toolbar">
        {!done && (
          <>
            <button type="submit" className="button button-primary" disabled={busy}>
              Übernehmen und weiter
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={onSkip}
            >
              Überspringen
            </button>
          </>
        )}
        {row.status === "uebersprungen" && (
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={onReopen}
          >
            Zurück auf offen
          </button>
        )}
        {row.status !== "uebernommen" && (
          <DeleteButton
            what={`Zeile ${row.row_number}`}
            disabled={busy}
            run={() =>
              deleteRow(detail.id, row.id).then((result) => {
                removed.current = result;
              })
            }
            onDeleted={() => {
              if (removed.current) {
                onDone(removed.current, row.id, true);
              }
            }}
          />
        )}
      </div>
    </form>
  );
}

function PlanPanel({
  detail,
  onDone,
}: {
  detail: ImportDetail;
  onDone: (d: ImportDetail) => void;
}) {
  const candidates = planCandidates(detail.rows_detail);
  const [chosen, setChosen] = useState<Record<number, boolean>>({});
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [ongoing, setOngoing] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const nextYear = detail.year + 1;
  const amountOf = (row: ImportRow) =>
    amounts[row.id] ?? euroInput(row.gross_cents < 0 ? 0 : row.gross_cents);

  const onPlan = () => {
    const picked = candidates.filter((row) => chosen[row.id]);
    if (picked.length === 0) {
      setMessage({ kind: "alert", text: "Bitte wähle mindestens eine Zeile aus." });
      return;
    }
    const unreadable = picked.find((row) => parseEuro(amountOf(row)) === null);
    if (unreadable) {
      setMessage({
        kind: "alert",
        text: `Der Betrag in Zeile ${unreadable.row_number} ist nicht lesbar. Bitte so eintragen: 1190,00`,
      });
      return;
    }
    const entries = picked.map((row) => ({
      row_id: row.id,
      amount_cents: parseEuro(amountOf(row)) ?? 0,
      ongoing: ongoing[row.id] ?? true,
    }));
    setBusy(true);
    setMessage(null);
    planRows(detail.id, entries)
      .then((result) => {
        setMessage({
          kind: "status",
          text:
            result.extended === 1
              ? "1 Budgetposten läuft jetzt weiter."
              : `${result.extended} Budgetposten laufen jetzt weiter.`,
        });
        onDone(result.detail);
      })
      .catch((failure: unknown) =>
        setMessage({ kind: "alert", text: errorText(failure, "Das hat nicht geklappt.") }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section className="panel" aria-labelledby="import-planung">
      <div className="panel-head">
        <h2 id="import-planung">Vorschläge für die Planung</h2>
      </div>
      <div className="detail-body">
        <p className="small">
          Übernommene Zeilen mit „Jährlich“. Der Budgetposten einer ausgewählten Zeile läuft im{" "}
          {detail.year_label} {nextYear} weiter, mit den eingetragenen Kosten je Jahr. Es entsteht
          kein zweiter Posten.
        </p>
      </div>
      {candidates.length === 0 ? (
        <p className="detail-body small">Keine offenen Vorschläge.</p>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Vorschläge">
          <table>
            <caption className="visually-hidden">Vorschläge für die Planung</caption>
            <thead>
              <tr>
                <th scope="col">Übernehmen</th>
                <th scope="col">Zeile</th>
                <th scope="col">Budgetposten</th>
                <th scope="col" className="betrag">
                  Erwartete Kosten je Jahr
                </th>
                <th scope="col">Laufzeit</th>
              </tr>
            </thead>
            <tbody>
              {candidates.map((row) => (
                <tr key={row.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Zeile ${row.row_number} übernehmen`}
                      checked={chosen[row.id] ?? false}
                      onChange={(event) => setChosen({ ...chosen, [row.id]: event.target.checked })}
                    />
                  </td>
                  <th scope="row">
                    Zeile {row.row_number}
                    <span className="small tenant-part">{row.firm}</span>
                  </th>
                  <td>{row.item_name ?? row.description}</td>
                  <td className="betrag">
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Erwartete Kosten je Jahr für Zeile ${row.row_number}`}
                      value={amountOf(row)}
                      onChange={(event) => setAmounts({ ...amounts, [row.id]: event.target.value })}
                    />
                  </td>
                  <td>
                    <select
                      aria-label={`Laufzeit für Zeile ${row.row_number}`}
                      value={(ongoing[row.id] ?? true) ? "offen" : "einmalig"}
                      onChange={(event) =>
                        setOngoing({ ...ongoing, [row.id]: event.target.value === "offen" })
                      }
                    >
                      <option value="offen">bis auf Weiteres</option>
                      <option value="einmalig">bis {nextYear}</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="detail-body">
        <Feedback message={message} onClose={() => setMessage(null)} />
        {candidates.length > 0 && (
          <div className="budget-toolbar">
            <button
              type="button"
              className="button button-primary"
              disabled={busy}
              onClick={onPlan}
            >
              Ausgewählte in die Planung übernehmen
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

/** IT-Budget › Import › Vorgang: Zeilen einzeln übernehmen oder überspringen. */
export function ImportDetailPage({ importId }: { importId: number }) {
  const [detail, setDetail] = useState<ImportDetail | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [filter, setFilter] = useState<RowFilter>("offen");
  const [view, setView] = useState<"zeilen" | "planung">("zeilen");
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([fetchImport(importId), fetchAccounts(), fetchItems(), fetchPartners()]).then(
      ([result, accountList, itemList, partnerList]) => {
        if (active) {
          setDetail(result);
          setAccounts(accountList.filter((account) => account.active));
          setItems(itemList);
          setPartners(partnerList.filter((partner) => partner.active));
        }
      },
      (error: unknown) =>
        active && setFailed(errorText(error, "Der Vorgang konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [importId, round]);

  const rows = detail?.rows_detail ?? [];
  const shown = filterRows(rows, filter);
  // Prüfblatt: gewählte Zeile in der Adresse (?auswahl=), blättern in der gefilterten Liste
  const review = useReviewSelection(shown, (row) => String(row.id));

  const head = (
    <BudgetHead
      title={detail ? detail.file_name : "Import"}
      sub={
        detail
          ? `${detail.year_label} ${detail.year_name} · ${IMPORT_STATUS_LABELS[detail.status]}`
          : undefined
      }
    >
      <Link to={BUDGET_IMPORT_PATH}>Alle Vorgänge</Link>
    </BudgetHead>
  );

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
  if (!detail) {
    return (
      <div className="page">
        {head}
        <Loading page />
      </div>
    );
  }

  // Auch über einen Link auf eine Zeile außerhalb des Filters
  const selected = review.current ?? rows.find((row) => String(row.id) === review.key) ?? null;

  const onDone = (result: ImportDetail, _rowId: number, advance: boolean) => {
    // Entschieden: weiter zur nächsten Zeile der Liste (vor dem neuen Stand)
    if (advance) {
      review.advance();
    }
    setDetail(result);
    // Neue Partner sollen in der Auswahl der nächsten Zeilen stehen.
    fetchPartners()
      .then((list) => setPartners(list.filter((partner) => partner.active)))
      .catch(() => undefined);
  };

  const done = detail.taken + detail.skipped;
  const candidates = planCandidates(rows).length;
  const canCancel = detail.status !== "abgebrochen" && detail.open + detail.skipped > 0;

  const onCancelImport = () => {
    setCancelError(null);
    return cancelImport(detail.id)
      .then((result) => setDetail(result))
      .catch((failure: unknown) =>
        setCancelError(errorText(failure, "Der Import konnte nicht abgebrochen werden.")),
      );
  };

  return (
    <div className="page page-wide budget-page">
      {head}
      <section className="panel" aria-labelledby="import-stand">
        <div className="detail-body">
          <h2 id="import-stand" className="import-stand">
            {detail.taken} übernommen, {detail.skipped} übersprungen, {detail.open} offen
          </h2>
          {detail.status === "abgebrochen" && (
            <p className="hint-box">
              Der Import ist abgebrochen. Offene und übersprungene Zeilen sind gelöscht; die
              übernommenen Zeilen und ihre Budgetposten bleiben.
            </p>
          )}
          {canCancel && (
            <p>
              <ConfirmButton
                className="button button-secondary"
                confirm={{
                  title: "Import abbrechen?",
                  text: `${detail.open + detail.skipped} offene und übersprungene Zeilen werden gelöscht. Die ${detail.taken} übernommenen Zeilen und ihre Budgetposten bleiben.`,
                  action: "Import abbrechen",
                  danger: true,
                }}
                onConfirm={onCancelImport}
              >
                Import abbrechen
              </ConfirmButton>
            </p>
          )}
          {cancelError && (
            <p role="alert" className="hint-box hint-bad">
              {cancelError}
            </p>
          )}
          <span
            className="import-progress import-progress-wide"
            role="img"
            aria-label={`${percent(done, detail.rows)} % erledigt`}
          >
            <span
              className="import-progress-taken"
              style={{ width: `${percent(detail.taken, detail.rows)}%` }}
            />
            <span
              className="import-progress-skipped"
              style={{ width: `${percent(detail.skipped, detail.rows)}%` }}
            />
          </span>
          {detail.open > 0 && view === "zeilen" && (
            <p>
              <button
                type="button"
                className="button button-primary"
                onClick={() => {
                  const first = nextOpenRow(rows, null);
                  if (first) {
                    review.open(String(first.id));
                  }
                }}
              >
                Offene Zeilen prüfen
              </button>
            </p>
          )}
          <div className="chips" role="group" aria-label="Ansicht">
            <button
              type="button"
              className="chip chip-filter"
              aria-pressed={view === "zeilen"}
              onClick={() => setView("zeilen")}
            >
              Zeilen
            </button>
            <button
              type="button"
              className="chip chip-filter"
              aria-pressed={view === "planung"}
              onClick={() => setView("planung")}
            >
              Vorschläge für die Planung{candidates > 0 ? ` (${candidates})` : ""}
            </button>
          </div>
        </div>
      </section>

      {view === "planung" && <PlanPanel detail={detail} onDone={setDetail} />}

      {view === "zeilen" && (
        <section className="panel" aria-labelledby="import-zeilen">
          <div className="panel-head">
            <h2 id="import-zeilen">Zeilen</h2>
          </div>
          <div className="detail-body">
            <FilterBar
              plain
              status={{
                label: "Filter",
                value: filter,
                onChange: setFilter,
                options: [
                  { value: "offen", label: "Offen" },
                  { value: "hinweis", label: "Mit Hinweis" },
                  { value: "alle", label: "Alle" },
                ],
              }}
            />
            <p className="small" role="status">
              {shown.length === 0
                ? filter === "offen"
                  ? "Alle Zeilen sind erledigt."
                  : "Keine Zeilen für diesen Filter."
                : `${shown.length} ${shown.length === 1 ? "Zeile" : "Zeilen"}`}
            </p>
          </div>
          {shown.length > 0 && (
            <div
              className="table-wrap table-sticky card-wrap"
              tabIndex={0}
              role="region"
              aria-label="Zeilen des Imports"
            >
              <table className="table-cards">
                <caption className="visually-hidden">Zeilen des Imports</caption>
                <thead>
                  <tr>
                    <th scope="col">Zeile</th>
                    <th scope="col">Rechnungssteller</th>
                    <th scope="col">Bezeichnung</th>
                    <th scope="col" className="betrag">
                      Brutto
                    </th>
                    <th scope="col">Datum</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => (
                    <LinkRow
                      key={row.id}
                      onOpen={() => review.open(String(row.id))}
                      selected={row.id === selected?.id}
                    >
                      <th scope="row">
                        <button
                          type="button"
                          className="button-link link-title"
                          aria-pressed={row.id === selected?.id}
                          onClick={() => review.open(String(row.id))}
                        >
                          Zeile {row.row_number}
                        </button>
                      </th>
                      <td data-label="Rechnungssteller">{row.firm || "ohne Firma"}</td>
                      <td data-label="Bezeichnung">{row.description || "–"}</td>
                      <td className="betrag" data-label="Brutto">
                        {formatEuro(row.gross_cents)}
                      </td>
                      <td className="nowrap" data-label="Datum">
                        {row.invoice_date ? formatBudgetDay(row.invoice_date) : "–"}
                      </td>
                      <td data-label="Status">
                        <span className={ROW_STATUS_PILLS[row.status]}>
                          {ROW_STATUS_LABELS[row.status]}
                        </span>
                        {row.hints.length > 0 && (
                          <span className="pill pill-todo">mit Hinweis</span>
                        )}
                      </td>
                    </LinkRow>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {selected && (
        <ReviewSheet
          label={`Zeile ${selected.row_number}: ${selected.description || selected.firm}`}
          badges={
            <>
              <span className={ROW_STATUS_PILLS[selected.status]}>
                {ROW_STATUS_LABELS[selected.status]}
              </span>
              {selected.hints.length > 0 && <span className="pill pill-todo">mit Hinweis</span>}
            </>
          }
          title={`Zeile ${selected.row_number}: ${selected.description || selected.firm || "ohne Bezeichnung"}`}
          summary={`${selected.firm || "ohne Firma"} · ${formatEuro(selected.gross_cents)}${
            selected.invoice_date ? ` · ${formatBudgetDay(selected.invoice_date)}` : ""
          }`}
          position={review.position}
          total={review.total}
          onPrev={review.prev}
          onNext={review.next}
          onClose={review.close}
        >
          <RowEditor
            key={`${selected.id}-${selected.status}`}
            detail={detail}
            row={selected}
            accounts={accounts}
            items={items}
            partners={partners}
            onDone={onDone}
          />
        </ReviewSheet>
      )}

      <section className="panel" aria-labelledby="import-loeschen">
        <div className="panel-head">
          <h2 id="import-loeschen">Vorgang löschen</h2>
        </div>
        <div className="detail-body">
          <p className="small">
            Löscht nur den Vorgang mit seinen Zeilen. Angelegte Konten, Partner und Budgetposten
            bleiben.
          </p>
          <DeleteButton
            what={`Vorgang ${detail.file_name}`}
            run={() => deleteImport(detail.id)}
            onDeleted={() => navigate(BUDGET_IMPORT_PATH)}
          />
        </div>
      </section>
      <p className="small">
        <button
          type="button"
          className="button button-secondary"
          onClick={() => setRound(round + 1)}
        >
          Neu laden
        </button>
      </p>
    </div>
  );
}
