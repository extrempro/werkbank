import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FileDrop } from "../../components/FileDrop";
import { FormDialog } from "../../components/FormDialog";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { PdfPreview } from "../../components/PdfPreview";
import { setLeaveGuard } from "../../router";
import { useSettled } from "../../components/useSettled";
import { ListPicker } from "../inventory/LookupPicker";
import { AmountFields, amountValue, readAmount, type AmountValue } from "./AmountFields";
import {
  checkInvoiceNumbers,
  createInvoice,
  DOCUMENT_MAX_MB,
  documentUrl,
  euroInput,
  fetchItems,
  fiscalYearOf,
  formatEuro,
  grossCents,
  INVOICE_LINES_MAX,
  invoiceLabel,
  parseEuro,
  updateInvoice,
  uploadDocument,
  type Invoice,
  type InvoiceLine,
  type InvoiceLineUpdate,
  type InvoiceNumberCheck,
  type InvoiceSuggestion,
  type InvoiceUpdate,
  type Item,
  type ItemStatus,
  type Partner,
} from "./api";
import { NewInvoicer } from "./NewInvoicer";
import { FormStep } from "./shared";

interface FormProps {
  /** null: neue Rechnung erfassen. */
  invoice: Invoice | null;
  /** Nur bei neuer Rechnung: Vorbelegung aus Budgetposten (Partner, Posten, offener Rest). */
  suggestion?: InvoiceSuggestion | null;
  partners: Partner[];
  /** Neu angelegt oder jetzt auch Rechnungssteller: gehört ab sofort in `partners` */
  onPartner: (partner: Partner) => void;
  items: Item[];
  /** Monat, mit dem das Geschäftsjahr beginnt, und das gerade gezeigte Jahr als Vorgabe. */
  startMonth: number;
  listYear: number;
  yearLabel: string;
  /** Beispiel zum Schema der internen Nummer; null: kein Schema eingestellt */
  numberExample: string | null;
  /** `documentError`: Die Rechnung ist gespeichert, der Beleg aber nicht (mit Grund). */
  onSaved: (invoice: Invoice, documentError: string | null) => void;
  onCancel: () => void;
}

/** Eingaben einer Position als Text, wie sie in den Feldern stehen. */
interface LineDraft {
  key: number;
  itemId: string;
  /** Betrag netto oder brutto mit Steuersatz */
  amount: AmountValue;
  /** Nur bei Netto: leer, dann wird Brutto gerechnet; gefüllt, dann Brutto laut Rechnung. */
  gross: string;
  description: string;
  project: boolean;
  yearly: boolean;
  /** Schließt den Posten für das Geschäftsjahr der Rechnung ab. */
  closes: boolean;
  /** Selteneres aufgeklappt: Bezeichnung, Brutto laut Rechnung, Projekt, jährlich */
  more: boolean;
}

function emptyLine(key: number): LineDraft {
  return {
    key,
    itemId: "",
    amount: amountValue(null),
    gross: "",
    description: "",
    project: false,
    yearly: false,
    closes: true,
    more: false,
  };
}

function draftOf(line: InvoiceLine, key: number): LineDraft {
  return {
    key,
    itemId: String(line.item_id),
    amount: amountValue(line.net_cents, line.tax_rate_bp),
    gross:
      line.gross_cents !== grossCents(line.net_cents, line.tax_rate_bp)
        ? euroInput(line.gross_cents)
        : "",
    description: line.description,
    project: line.is_project,
    yearly: line.is_yearly,
    closes: line.closes_item,
    more: false,
  };
}

/** Position aus dem Vorschlag: der Posten mit seinem offenen Rest; ohne Rest bleibt der Betrag leer. */
function suggestedLine(line: InvoiceSuggestion["lines"][number], key: number): LineDraft {
  return {
    ...emptyLine(key),
    itemId: String(line.item_id),
    amount: amountValue(line.net_cents > 0 ? line.net_cents : null, line.tax_rate_bp),
    description: line.description,
    closes: line.closes_item,
  };
}

const STATUS_ORDER: (ItemStatus | null)[] = ["offen", "rechnung", "abgeschlossen", null];

function groupLabel(status: ItemStatus | null, yearName: string): string {
  if (status === null) {
    return `Läuft ${yearName} nicht`;
  }
  return status === "offen"
    ? `Offen ${yearName}`
    : status === "rechnung"
      ? `Rechnung liegt vor ${yearName}`
      : `Abgeschlossen ${yearName}`;
}

/** Brutto einer Position, solange Netto und Steuersatz lesbar sind; sonst null. */
function lineGross(line: LineDraft): number | null {
  const typed = line.gross.trim();
  if (line.amount.mode === "netto" && typed !== "") {
    return parseEuro(typed);
  }
  const read = readAmount(line.amount);
  return "problem" in read ? null : read.gross_cents;
}

/** Netto einer Position, solange es lesbar ist; sonst null. */
function lineNet(line: LineDraft): number | null {
  const read = readAmount(line.amount);
  return "problem" in read ? null : read.net_cents;
}

/** Wie viele seltenere Angaben eine Position hat, für „Weitere Angaben (n)“. */
function moreCount(line: LineDraft): number {
  return [
    line.description.trim() !== "",
    line.amount.mode === "netto" && line.gross.trim() !== "",
    line.project,
    line.yearly,
  ].filter(Boolean).length;
}

const NO_CHECK: InvoiceNumberCheck = {
  internal_problem: null,
  internal_suggestion: null,
  external_problem: null,
  similar: null,
};

/** Ergebnis der Nummernprüfung zum jetzigen Stand der Maske; null, solange sie noch läuft. */
function useNumberCheck(
  body: Parameters<typeof checkInvoiceNumbers>[0],
): InvoiceNumberCheck | null {
  const key = JSON.stringify(body);
  const settled = useSettled(key, 400);
  const [result, setResult] = useState<{ key: string; check: InvoiceNumberCheck } | null>(null);
  useEffect(() => {
    const asked = JSON.parse(settled) as typeof body;
    if (!asked.internal_number && !asked.invoicer_id) {
      return;
    }
    let active = true;
    checkInvoiceNumbers(asked)
      .then((check) => active && setResult({ key: settled, check }))
      // Ohne Antwort bleibt die Maske nutzbar; der Server prüft beim Speichern noch einmal.
      .catch(() => active && setResult({ key: settled, check: NO_CHECK }));
    return () => {
      active = false;
    };
  }, [settled]);
  return result?.key === key ? result.check : null;
}

/** Rückmeldung nach dem Speichern, auf der Seite hinter dem Dialog. */
export function invoiceSavedMessage(
  saved: Invoice,
  documentError: string | null,
): { kind: "status" | "alert"; text: string } {
  if (documentError !== null) {
    return {
      kind: "alert",
      text: `Rechnung ${invoiceLabel(saved)} ist gespeichert, der Beleg aber nicht: ${documentError} Häng ihn an der Rechnung noch einmal an.`,
    };
  }
  return {
    kind: "status",
    text:
      saved.status === "gebucht"
        ? `Rechnung ${invoiceLabel(saved)} ist gespeichert und gebucht.`
        : `Rechnung ${invoiceLabel(saved)} ist gespeichert und wartet auf die Prüfung.`,
  };
}

const focusLater = (id: string) =>
  void window.setTimeout(() => document.getElementById(id)?.focus(), 0);

/** Maske für eine Rechnung im Dialog: links der Beleg mit Vorschau, rechts die Angaben und die
 *  Verteilung auf Budgetposten. Den Beleg lädt „Speichern“ nach der Rechnung hoch. */
export function InvoiceDialog({
  invoice,
  suggestion = null,
  partners,
  onPartner,
  items,
  startMonth,
  listYear,
  yearLabel,
  numberExample,
  onSaved,
  onCancel,
}: FormProps) {
  const fromItems = invoice === null ? suggestion : null;
  const [invoicerId, setInvoicerId] = useState(
    invoice
      ? String(invoice.invoicer_id)
      : fromItems?.invoicer_id
        ? String(fromItems.invoicer_id)
        : "",
  );
  // Name der Firma, die gerade angelegt wird; null: keine
  const [newName, setNewName] = useState<string | null>(null);
  const [newNote, setNewNote] = useState<string | null>(null);
  const [number, setNumber] = useState(invoice?.number ?? "");
  const [internal, setInternal] = useState(invoice?.internal_number ?? "");
  const [date, setDate] = useState(invoice?.invoice_date ?? "");
  const [lines, setLines] = useState<LineDraft[]>(
    invoice
      ? invoice.lines.map(draftOf)
      : fromItems && fromItems.lines.length > 0
        ? fromItems.lines.map(suggestedLine)
        : [emptyLine(0)],
  );
  const [nextKey, setNextKey] = useState(
    invoice ? invoice.lines.length : Math.max(fromItems?.lines.length ?? 0, 1),
  );
  // Rechnungsbetrag laut Beleg: freiwillig, dient dem Abgleich mit der Summe der Positionen
  const [total, setTotal] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  // Neu gewählter Beleg; ein schon gespeicherter steht an der Rechnung.
  const [file, setFile] = useState<File | null>(null);
  const [fileRound, setFileRound] = useState(0);
  const [fileError, setFileError] = useState<string | null>(null);
  // Geändert ist die Maske, sobald ihr Inhalt vom Anfang abweicht; dann fragt der Dialog nach.
  const content = JSON.stringify([
    invoicerId,
    number,
    internal,
    date,
    lines.map((line) => ({ ...line, more: false })),
    total,
    newName,
  ]);
  const [untouched] = useState(content);
  // Status der Budgetposten im Geschäftsjahr des Rechnungsdatums, für die Auswahl
  const fiscalYear = fiscalYearOf(date, startMonth) ?? fromItems?.year ?? listYear;
  const [statuses, setStatuses] = useState<{
    year: number;
    byItem: Map<number, ItemStatus | null>;
  }>({ year: 0, byItem: new Map() });
  useEffect(() => {
    let active = true;
    fetchItems(fiscalYear)
      .then((list) => {
        if (active) {
          setStatuses({
            year: fiscalYear,
            byItem: new Map(list.map((entry) => [entry.id, entry.status ?? null])),
          });
        }
      })
      // Ohne Status bleibt die Auswahl nutzbar, nur ungruppiert.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [fiscalYear]);
  const yearName =
    startMonth === 1
      ? String(fiscalYear)
      : `${fiscalYear}/${String((fiscalYear + 1) % 100).padStart(2, "0")}`;
  const statusOf = (id: number): ItemStatus | null =>
    statuses.year === fiscalYear ? (statuses.byItem.get(id) ?? null) : null;

  const usedItems = new Set(invoice?.lines.map((line) => line.item_id));
  const partnerChoices = partners.filter(
    (entry) => (entry.active && entry.is_invoicer) || entry.id === invoice?.invoicer_id,
  );
  const itemChoices = items.filter((entry) => entry.active || usedItems.has(entry.id));
  // Posten des gewählten Rechnungsstellers stehen oben in der Auswahl.
  const ownItems = invoicerId
    ? itemChoices.filter((entry) => String(entry.partner_id ?? "") === invoicerId)
    : [];
  const otherItems = itemChoices.filter((entry) => !ownItems.includes(entry));
  const invoicerName = partners.find((entry) => String(entry.id) === invoicerId)?.name;
  // Auswahl der Budgetposten: zuerst die des Rechnungsstellers, dann nach Stand im Jahr.
  const itemOption = (entry: Item, group: string) => ({
    id: entry.id,
    label: `${entry.number} · ${entry.name}`,
    detail: `${entry.account_number} · erwartet ${formatEuro(entry.amount_cents)} · ${group}`,
  });
  const itemOptions = [
    ...ownItems.map((entry) =>
      itemOption(entry, `Posten von ${invoicerName ?? "diesem Rechnungssteller"}`),
    ),
    ...STATUS_ORDER.flatMap((group) =>
      otherItems
        .filter((entry) => statusOf(entry.id) === group)
        .map((entry) => itemOption(entry, groupLabel(group, yearName))),
    ),
  ];

  const change = (key: number, update: Partial<LineDraft>) =>
    setLines(lines.map((line) => (line.key === key ? { ...line, ...update } : line)));

  const itemById = (value: string) => items.find((entry) => String(entry.id) === value);
  const pickItem = (line: LineDraft, value: string) => {
    // Hat der Posten einen Vertrag (laufende Zahlungen), schließt die Position ihn nicht ab.
    change(line.key, { itemId: value, closes: !itemById(value)?.contract_id });
  };

  const sums = lines.map(lineGross);
  const grossSum = sums.every((value) => value !== null)
    ? sums.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;
  const netSum = lines.reduce<number | null>((sum, line) => {
    const net = lineNet(line);
    return sum === null || net === null ? null : sum + net;
  }, 0);
  const totalText = total.trim();
  const totalCents = totalText === "" ? null : parseEuro(totalText);
  const rest = totalCents !== null && grossSum !== null ? totalCents - grossSum : null;

  const checked = useNumberCheck({
    invoice_id: invoice?.id ?? null,
    internal_number: internal.trim(),
    number: number.trim(),
    invoicer_id: invoicerId ? Number(invoicerId) : null,
    invoice_date: date || null,
    gross_cents: grossSum !== null && grossSum >= 0 ? grossSum : null,
  });
  // Die Nummern meldet der Server schon beim Tippen, nicht erst beim Absenden.
  const internalLive = internal.trim() ? (checked?.internal_problem ?? null) : null;
  const externalLive = checked?.external_problem ?? null;

  // Geprüft wird beim Absenden, danach bei jeder Änderung.
  const problems: Problem[] = [];
  if (!invoicerId) {
    problems.push({
      id: "rechnung-steller",
      label: "Rechnungssteller",
      text: "Wähle den Rechnungssteller.",
    });
  }
  if (!internal.trim() || internalLive) {
    problems.push({
      id: "rechnung-intern",
      label: "Interne Rechnungsnummer",
      text: internalLive ?? "Trag die interne Rechnungsnummer ein.",
    });
  }
  if (externalLive) {
    problems.push({
      id: "rechnung-extern",
      label: "Externe Rechnungsnummer",
      text: externalLive,
    });
  }
  if (!date) {
    problems.push({
      id: "rechnung-datum",
      label: "Rechnungsdatum",
      text: "Trag das Rechnungsdatum ein.",
    });
  }
  const parsed: InvoiceLineUpdate[] = [];
  lines.forEach((line, index) => {
    const where = lines.length > 1 ? `Position ${index + 1}, ` : "";
    const read = readAmount(line.amount);
    const byGross = line.amount.mode === "brutto";
    const grossText = byGross ? "" : line.gross.trim();
    const grossValue = grossText === "" ? null : parseEuro(grossText);
    let fine = true;
    if (!line.itemId) {
      problems.push({
        id: `rechnung-posten-${line.key}`,
        label: `${where}Budgetposten`,
        text: "Wähle den Budgetposten.",
      });
      fine = false;
    }
    if ("problem" in read) {
      problems.push({
        id: `rechnung-betrag-${line.key}`,
        label: `${where}Betrag`,
        text: line.amount.amount.trim() ? read.problem : "Trag den Betrag ein.",
      });
      fine = false;
    }
    if (grossText !== "" && grossValue === null) {
      problems.push({
        id: `rechnung-brutto-${line.key}`,
        label: `${where}Brutto laut Rechnung`,
        text: "Nicht lesbar. Trag es so ein: 1190,00",
      });
      fine = false;
    }
    if (fine && !("problem" in read)) {
      parsed.push({
        item_id: Number(line.itemId),
        net_cents: read.net_cents,
        tax_rate_bp: read.tax_rate_bp,
        gross_cents: byGross ? read.gross_cents : grossValue,
        description: line.description.trim(),
        is_project: line.project,
        is_yearly: line.yearly,
        closes_item: line.closes,
      });
    }
  });
  if (totalText !== "" && totalCents === null) {
    problems.push({
      id: "rechnung-summe",
      label: "Rechnungsbetrag",
      text: "Nicht lesbar. Trag ihn so ein: 1190,00",
    });
  } else if (rest !== null && rest !== 0) {
    problems.push({
      id: "rechnung-summe",
      label: "Rechnungsbetrag",
      text:
        rest > 0
          ? `Davon sind noch ${formatEuro(rest)} nicht auf Positionen verteilt.`
          : `Die Positionen ergeben ${formatEuro(-rest)} mehr.`,
    });
  }
  const shown = tried ? problems : [];

  const pickFile = (chosen: File) => {
    if (chosen.type !== "application/pdf" && !chosen.name.toLowerCase().endsWith(".pdf")) {
      setFileError("Der Beleg muss eine PDF-Datei sein.");
      return;
    }
    if (chosen.size > DOCUMENT_MAX_MB * 1024 * 1024) {
      setFileError(`Die Datei ist größer als ${DOCUMENT_MAX_MB} MB.`);
      return;
    }
    setFileError(null);
    setFile(chosen);
    setFileRound(fileRound + 1);
  };
  const storedDocument = invoice?.doc_name
    ? { name: invoice.doc_name, size: invoice.doc_size ?? 0 }
    : null;
  const previewSource = file ?? (invoice && storedDocument ? documentUrl(invoice.id) : null);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problems.length > 0) {
      return;
    }
    const update: InvoiceUpdate = {
      invoicer_id: Number(invoicerId),
      number: number.trim(),
      internal_number: internal.trim(),
      invoice_date: date,
      lines: parsed,
      total_gross_cents: totalCents,
    };
    setBusy(true);
    setError(null);
    (invoice ? updateInvoice(invoice.id, update) : createInvoice(update))
      .then(async (saved) => {
        // Ab hier ist die Rechnung gespeichert: Ein Fehler beim Beleg darf sie nicht noch einmal
        // anlegen lassen, deshalb schließt der Dialog auch dann.
        let documentError: string | null = null;
        if (file) {
          try {
            await uploadDocument(saved.id, file);
          } catch (problem) {
            documentError = errorText(problem, "Der Beleg konnte nicht hochgeladen werden.");
          }
        }
        setLeaveGuard(null);
        onSaved(saved, documentError);
      })
      .catch((failure: unknown) => {
        setError(errorText(failure, "Die Rechnung konnte nicht gespeichert werden."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      wide
      title={invoice ? `Rechnung ${invoiceLabel(invoice)} bearbeiten` : "Rechnung erfassen"}
      dirty={content !== untouched || file !== null}
      busy={busy}
      error={error}
      onClose={onCancel}
      onSubmit={onSubmit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          {invoice ? "Änderungen speichern" : "Rechnung erfassen"}
        </button>
      }
      summary={
        <p role="status">
          {grossSum !== null && netSum !== null
            ? `Summe der Positionen: netto ${formatEuro(netSum)}, brutto ${formatEuro(grossSum)}.`
            : "Die Summe erscheint, sobald alle Beträge lesbar sind."}
          {rest !== null && (
            <strong className={rest === 0 ? "budget-good" : "budget-bad"}>
              {rest === 0
                ? " Passt zum Rechnungsbetrag."
                : rest > 0
                  ? ` Noch nicht verteilt: ${formatEuro(rest)}.`
                  : ` Zu viel verteilt: ${formatEuro(-rest)}.`}
            </strong>
          )}
        </p>
      }
    >
      <div className="budget-invoice-columns">
        <div className="budget-invoice-document">
          <FileDrop
            label={`Beleg (PDF, bis ${DOCUMENT_MAX_MB} MB)`}
            hint="Freiwillig, geht auch später an der Rechnung."
            accept="application/pdf,.pdf"
            disabled={busy}
            file={file ?? storedDocument}
            detail={file && storedDocument ? "ersetzt den bisherigen Beleg" : undefined}
            error={fileError}
            onFile={pickFile}
            onClear={file ? () => setFile(null) : undefined}
          />
          {previewSource && (
            <PdfPreview
              key={file ? `neu-${fileRound}` : "gespeichert"}
              source={previewSource}
              name={file?.name ?? storedDocument?.name ?? "Beleg"}
            />
          )}
        </div>
        <div className="budget-invoice-fields">
          {fromItems && (
            <div className="hint-box" role="note" aria-labelledby="rechnung-vorschlag-titel">
              <p id="rechnung-vorschlag-titel">
                <strong>
                  {fromItems.lines.length === 1
                    ? `Aus dem Posten ${fromItems.lines[0]?.item_number ?? ""} übernommen`
                    : `Aus ${fromItems.lines.length} Posten übernommen`}
                </strong>
              </p>
              <p className="small">
                Vorbelegt sind {fromItems.invoicer_id ? "der Rechnungssteller, " : ""}
                {fromItems.lines.length === 1 ? "der Posten" : "je Posten eine Position"} und der
                noch offene Betrag <InfoTip term="budget.offener-rest" /> für {yearLabel}{" "}
                {fromItems.year_name}. Gleich die Beträge mit dem Beleg ab. Die Rechnungsnummern und
                das Datum trägst du selbst ein.
              </p>
              {fromItems.notes.length > 0 && (
                <ul className="small">
                  {fromItems.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {fromItems && date && fiscalYear !== fromItems.year && (
            <p className="hint-box hint-warn" role="note">
              Das Rechnungsdatum zählt für {yearLabel} {yearName}. Der vorgeschlagene Betrag ist der
              Rest für {fromItems.year_name}. Prüf ihn bitte.
            </p>
          )}
          <RequiredNote />
          <ErrorSummary problems={shown} />
          <FormStep title="Angaben vom Beleg">
            <div className="field-wide">
              {newName !== null ? (
                <NewInvoicer
                  name={newName}
                  partners={partners}
                  onCancel={() => {
                    setNewName(null);
                    focusLater("rechnung-steller");
                  }}
                  onSaved={(saved, text) => {
                    onPartner(saved);
                    setInvoicerId(String(saved.id));
                    setNewNote(text);
                    setNewName(null);
                    focusLater("rechnung-intern");
                  }}
                />
              ) : (
                <ListPicker
                  label="Rechnungssteller"
                  id="rechnung-steller"
                  create={{
                    label: (name) => `„${name}“ als Rechnungssteller anlegen`,
                    onCreate: setNewName,
                  }}
                  required
                  placeholder="Name des Rechnungsstellers …"
                  hint="Danach stehen seine Budgetposten oben in der Auswahl."
                  options={partnerChoices.map((entry) => ({ id: entry.id, label: entry.name }))}
                  value={invoicerId}
                  onChange={(value) => {
                    setInvoicerId(value);
                    setNewNote(null);
                  }}
                  error={problemFor(shown, "rechnung-steller")}
                />
              )}
              {newNote && (
                <p role="status" className="hint-box hint-ok">
                  {newNote}
                </p>
              )}
            </div>
            <div className="field-with-action">
              <Field
                label="Interne Rechnungsnummer"
                id="rechnung-intern"
                required
                info={<InfoTip term="budget.interne-nummer" />}
                hint={
                  checked && internal.trim() && internal.trim() !== invoice?.internal_number
                    ? numberExample
                      ? "Passt zum Schema und ist noch frei."
                      : "Ist noch frei."
                    : `Von der Buchhaltung${numberExample ? `, z. B. ${numberExample}` : ""}.`
                }
                error={problemFor(shown, "rechnung-intern") ?? internalLive}
              >
                {(control) => (
                  <input
                    {...control}
                    type="text"
                    value={internal}
                    maxLength={60}
                    autoComplete="off"
                    onChange={(event) => setInternal(event.target.value)}
                  />
                )}
              </Field>
              {checked?.internal_suggestion && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => {
                    setInternal(checked.internal_suggestion ?? internal);
                    document.getElementById("rechnung-intern")?.focus();
                  }}
                >
                  {checked.internal_suggestion} übernehmen
                </button>
              )}
            </div>
            <Field
              label="Externe Rechnungsnummer"
              id="rechnung-extern"
              hint="Freiwillig. Steht auf dem Beleg."
              error={problemFor(shown, "rechnung-extern") ?? externalLive}
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  value={number}
                  maxLength={80}
                  autoComplete="off"
                  onChange={(event) => setNumber(event.target.value)}
                />
              )}
            </Field>
            {checked?.similar && (
              <p className="hint-box hint-warn field-wide" role="status">
                {checked.similar}
              </p>
            )}
            <Field
              label="Rechnungsdatum"
              id="rechnung-datum"
              required
              hint={`Zählt für ${yearLabel} ${yearName}.`}
              error={problemFor(shown, "rechnung-datum")}
            >
              {(control) => (
                <input
                  {...control}
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              )}
            </Field>
            <Field
              label="Rechnungsbetrag laut Beleg (brutto)"
              id="rechnung-summe"
              hint="freiwillig, zum Abgleich"
              error={problemFor(shown, "rechnung-summe")}
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  inputMode="decimal"
                  value={total}
                  onChange={(event) => setTotal(event.target.value)}
                />
              )}
            </Field>
          </FormStep>
          <FormStep title="Auf Budgetposten verteilen">
            {lines.map((line, index) => {
              const gross = lineGross(line);
              const extras = moreCount(line);
              // Ein Fehler darin klappt die weiteren Angaben auf, sonst bliebe er verborgen.
              const more = line.more || problemFor(shown, `rechnung-brutto-${line.key}`) !== null;
              return (
                <fieldset key={line.key} className="budget-fieldset form-wide">
                  <legend>{lines.length > 1 ? `Position ${index + 1}` : "Position"}</legend>
                  <ListPicker
                    label="Budgetposten"
                    id={`rechnung-posten-${line.key}`}
                    required
                    placeholder="Nummer, Name oder Konto …"
                    options={itemOptions}
                    value={line.itemId}
                    onChange={(value) => pickItem(line, value)}
                    error={problemFor(shown, `rechnung-posten-${line.key}`)}
                  />
                  {itemById(line.itemId)?.contract_title && (
                    <p className="small budget-muted">
                      Vertrag des Postens: {itemById(line.itemId)?.contract_title}
                    </p>
                  )}
                  <AmountFields
                    legend="Betrag der Position"
                    id={`rechnung-betrag-${line.key}`}
                    error={problemFor(shown, `rechnung-betrag-${line.key}`)}
                    value={line.amount}
                    onChange={(amount) => change(line.key, { amount })}
                    summaryText={
                      gross !== null
                        ? `Brutto der Position: ${formatEuro(gross)}${
                            line.amount.mode === "brutto"
                              ? ` · netto ${formatEuro(lineNet(line) ?? 0)}`
                              : ""
                          }`
                        : null
                    }
                    compact
                  />
                  <div className="budget-checks">
                    <label className="check-label">
                      <input
                        type="checkbox"
                        className="check"
                        checked={line.closes}
                        onChange={(event) => change(line.key, { closes: event.target.checked })}
                      />
                      Schließt den Budgetposten ab
                    </label>
                    <button
                      type="button"
                      className="button button-ghost with-icon"
                      aria-expanded={more}
                      aria-controls={`rechnung-mehr-${line.key}`}
                      onClick={() => change(line.key, { more: !line.more })}
                    >
                      <Icon name={more ? "pfeil-unten" : "pfeil-rechts"} small />
                      {extras > 0 ? `Weitere Angaben (${extras})` : "Weitere Angaben"}
                    </button>
                    {lines.length > 1 && (
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => setLines(lines.filter((entry) => entry.key !== line.key))}
                      >
                        Position {index + 1} entfernen
                      </button>
                    )}
                  </div>
                  <div id={`rechnung-mehr-${line.key}`} className="budget-line-more" hidden={!more}>
                    <Field label="Bezeichnung" hint="freiwillig">
                      {(control) => (
                        <input
                          {...control}
                          type="text"
                          value={line.description}
                          maxLength={200}
                          onChange={(event) =>
                            change(line.key, { description: event.target.value })
                          }
                        />
                      )}
                    </Field>
                    {line.amount.mode === "netto" && (
                      <Field
                        label="Brutto laut Rechnung"
                        id={`rechnung-brutto-${line.key}`}
                        hint="Nur wenn es um Cent abweicht (höchstens 1 Euro)."
                        error={problemFor(shown, `rechnung-brutto-${line.key}`)}
                      >
                        {(control) => (
                          <input
                            {...control}
                            type="text"
                            inputMode="decimal"
                            value={line.gross}
                            onChange={(event) => change(line.key, { gross: event.target.value })}
                          />
                        )}
                      </Field>
                    )}
                    <div className="budget-checks">
                      <label className="check-label">
                        <input
                          type="checkbox"
                          className="check"
                          checked={line.project}
                          onChange={(event) => change(line.key, { project: event.target.checked })}
                        />
                        Gehört zu einem Projekt
                      </label>
                      <label className="check-label">
                        <input
                          type="checkbox"
                          className="check"
                          checked={line.yearly}
                          onChange={(event) => change(line.key, { yearly: event.target.checked })}
                        />
                        Kommt jährlich wieder
                      </label>
                    </div>
                  </div>
                </fieldset>
              );
            })}
            {lines.length < INVOICE_LINES_MAX && (
              <div className="form-wide">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => {
                    setLines([...lines, emptyLine(nextKey)]);
                    setNextKey(nextKey + 1);
                  }}
                >
                  Position hinzufügen
                </button>
              </div>
            )}
          </FormStep>
        </div>
      </div>
    </FormDialog>
  );
}
