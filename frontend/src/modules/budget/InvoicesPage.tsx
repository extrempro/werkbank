import { Loading } from "../../components/Loading";
import { rowLink } from "../../components/rowLink";
import { PersonName } from "../../components/PersonName";
import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
import { useEffect, useRef, useState } from "react";
import { errorText } from "../../api";
import {
  BULK_QUEUED,
  BULK_TYPE_LIMIT,
  BulkSummary,
  SelectionBar,
  useSelection,
} from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import { FilterBar } from "../../components/FilterBar";
import { SavedFilters } from "../../components/SavedFilters";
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
import { BUDGET_INVOICES_PATH } from "../../navigation";
import { navigate, useSearchParam, viewParam, useKept } from "../../router";
import {
  bookInvoice,
  BUDGET_EDITOR_ROLES,
  BUDGET_MANAGER_ROLE,
  deleteInvoice,
  DOCUMENT_MAX_MB,
  fetchInvoices,
  fetchInvoiceSuggestion,
  fetchBudgetSettings,
  fetchItems,
  fetchPartners,
  formatBudgetDay,
  formatEuro,
  invoiceLabel,
  rememberedYear,
  rememberYear,
  STATUS_LABELS,
  uploadDocument,
  type Invoice,
  formatEntered,
  type InvoiceList,
  type InvoiceSuggestion,
  type Item,
  type Partner,
  applyInvoiceBulk,
  exportInvoices,
  previewInvoiceBulk,
  type InvoiceBulk,
  withPartner,
} from "./api";
import { InvoiceDialog, invoiceSavedMessage } from "./InvoiceDialog";
import { InvoiceSheet } from "./InvoiceSheet";
import { BudgetHead, ReadOnlyNote } from "./shared";
import { Feedback } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { invoicePath, itemIdsFromParam, linkedYear, PdfLink } from "./links";
import { Icon } from "../../components/Icon";

interface Loaded {
  list: InvoiceList;
  partners: Partner[];
  items: Item[];
  startMonth: number;
  yearLabel: string;
  numberExample: string | null;
}

const INVOICE_FILTERS = ["alle", "zu_pruefen", "gebucht", "ohne_nummer"] as const;
type InvoiceFilter = (typeof INVOICE_FILTERS)[number];
const INVOICE_FILTER_LABELS: Record<InvoiceFilter, string> = {
  alle: "Alle",
  zu_pruefen: "Zu prüfen",
  gebucht: "Gebucht",
  ohne_nummer: "Ohne interne Nummer",
};

/** IT-Budget › Rechnungen: erfassen, prüfen und buchen. Erst Gebuchtes zählt zum Ist.
 *  Tabelle mit Ansicht rechts; erfassen und bearbeiten im Dialog. */
type InvoiceView = { kind: "rechnung"; id: number } | null;

/** Maske im Dialog: neue oder gewählte Rechnung */
type InvoiceMask =
  | { kind: "neu"; round: number; suggestion?: InvoiceSuggestion }
  | { kind: "bearbeiten"; invoice: Invoice }
  | null;

type InvoiceSort = "eingetragen" | "datum" | "betrag" | "steller" | "nummer";
type InvoiceGroup = "keine" | "eingang" | "monat" | "steller" | "konto" | "status";

const INVOICE_SORTS: readonly SortOption<InvoiceSort>[] = [
  { key: "datum", label: "Rechnungsdatum", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "eingetragen", label: "Eingetragen", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "betrag", label: "Betrag", up: "niedrigster zuerst", down: "höchster zuerst" },
  { key: "steller", label: "Rechnungssteller", up: "A–Z", down: "Z–A" },
  { key: "nummer", label: "Interne Nummer", up: "aufsteigend", down: "absteigend" },
];

const INVOICE_GROUPS: readonly GroupOption<InvoiceGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "eingang", label: "nach Eingang" },
  { key: "monat", label: "nach Monat des Rechnungsdatums" },
  { key: "steller", label: "nach Rechnungssteller" },
  { key: "konto", label: "nach Konto" },
  { key: "status", label: "nach Status" },
];

function compareInvoices(key: InvoiceSort): (left: Invoice, right: Invoice) => number {
  switch (key) {
    case "eingetragen":
      return (left, right) => left.created_at.localeCompare(right.created_at);
    case "betrag":
      return (left, right) => left.gross_cents - right.gross_cents;
    case "steller":
      return (left, right) => left.invoicer_name.localeCompare(right.invoicer_name, "de");
    case "nummer":
      return (left, right) =>
        invoiceLabel(left).localeCompare(invoiceLabel(right), "de", { numeric: true });
    default:
      return (left, right) => left.invoice_date.localeCompare(right.invoice_date);
  }
}

/** Montag 0:00 der Woche des Tages (Ortszeit). */
function weekStart(day: Date): number {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start.getTime();
}

const WEEK = 7 * 24 * 60 * 60 * 1000;

/** Gruppe einer Rechnung: Schlüssel zum Ordnen und Titel. */
function invoiceGroup(
  entry: Invoice,
  group: InvoiceGroup,
  now: Date,
): { order: string; title: string } {
  switch (group) {
    case "eingang": {
      const thisWeek = weekStart(now);
      const at = new Date(entry.created_at).getTime();
      if (at >= thisWeek) {
        return { order: "0", title: "Diese Woche" };
      }
      if (at >= thisWeek - WEEK) {
        return { order: "1", title: "Letzte Woche" };
      }
      return { order: "2", title: "Früher" };
    }
    case "monat": {
      const [year, month] = entry.invoice_date.split("-");
      const title = new Date(Number(year), Number(month) - 1, 1).toLocaleDateString("de-DE", {
        month: "long",
        year: "numeric",
      });
      // Neueste Monate zuerst
      return { order: String(999999 - Number(`${year}${month}`)), title };
    }
    case "steller":
      return { order: entry.invoicer_name.toLocaleLowerCase("de"), title: entry.invoicer_name };
    case "konto": {
      const accounts = [
        ...new Set(entry.lines.map((line) => `${line.account_number} ${line.account_name}`)),
      ].sort((left, right) => left.localeCompare(right, "de", { numeric: true }));
      const title = accounts.join(", ") || "Ohne Konto";
      return { order: title, title };
    }
    case "status":
      return entry.status === "gebucht"
        ? { order: "1", title: "Gebucht" }
        : { order: "0", title: "Zu prüfen" };
    default:
      return { order: "", title: "" };
  }
}

export function InvoicesPage({
  roles,
  selectedId: linkedId,
}: {
  roles: readonly string[];
  /** Gesetzt (eigene Adresse /budget/rechnungen/{id}): diese Rechnung steht in der Ansicht. */
  selectedId?: number;
}) {
  const columnsRef = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(columnsRef, "budget-rechnungen");
  const canEdit = BUDGET_EDITOR_ROLES.some((role) => roles.includes(role));
  const canBook = roles.includes(BUDGET_MANAGER_ROLE);
  // Geschäftsjahr aus der Adresse (?jahr=), etwa aus einem weitergegebenen Link
  const linkedYearText = useSearchParam("jahr");
  const [year, setYear] = useState<number | null>(
    () => linkedYear(linkedYearText) ?? rememberedYear(),
  );
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setViewState] = useState<InvoiceView>(
    linkedId === undefined ? null : { kind: "rechnung", id: linkedId },
  );
  const [mask, setMask] = useState<InvoiceMask>(null);
  // Wechselt die Adresse (Link, Zurück im Browser), folgt die Ansicht ihr.
  const [seen, setSeen] = useState({ id: linkedId, year: linkedYearText });
  if (seen.id !== linkedId || seen.year !== linkedYearText) {
    setSeen({ id: linkedId, year: linkedYearText });
    if (seen.id !== linkedId) {
      setViewState(linkedId === undefined ? null : { kind: "rechnung", id: linkedId });
    }
    const fromAddress = linkedYear(linkedYearText);
    if (
      fromAddress !== null &&
      seen.year !== linkedYearText &&
      fromAddress !== (data?.list.year ?? year)
    ) {
      rememberYear(fromAddress);
      setYear(fromAddress);
    }
  }
  /** Ansicht wechseln; die Adresse folgt, damit sich der Link einer Rechnung weitergeben lässt. */
  const setView = (next: InvoiceView) => {
    setViewState(next);
    navigate(next === null ? BUDGET_INVOICES_PATH : invoicePath(next.id, data?.list.year));
  };
  const [round, setRound] = useState(0);
  const [search, setSearch] = useKept("suche");
  const [statusFilter, setStatusFilter] = useState<InvoiceFilter>(() =>
    viewParam(INVOICE_FILTERS, "alle"),
  );
  const [invoicerFilter, setInvoicerFilter] = useState("");
  const [accountFilter, setAccountFilter] = useState("");
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([fetchInvoices(year), fetchPartners(), fetchItems(), fetchBudgetSettings()])
      .then(([list, partners, items, settings]) => {
        if (active) {
          setData({
            list,
            partners,
            items,
            startMonth: settings.start_month,
            yearLabel: settings.year_label,
            numberExample: settings.invoice_number?.example ?? null,
          });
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
  }, [year, round]);

  // Aus einem Budgetposten oder einer Auswahl (?neu=1&posten=1,2): Maske vorbelegt öffnen.
  const newParam = useSearchParam("neu");
  const itemsParam = useSearchParam("posten");
  useEffect(() => {
    const ids = itemIdsFromParam(itemsParam);
    if (!canEdit || newParam !== "1" || ids.length === 0) {
      return;
    }
    let active = true;
    fetchInvoiceSuggestion(ids, linkedYear(linkedYearText))
      .then((suggestion) => {
        if (active) {
          setMessage(null);
          setMask({ kind: "neu", round: Date.now(), suggestion });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setMessage({
            kind: "alert",
            text: errorText(error, "Die Angaben aus dem Posten konnten nicht geladen werden."),
          });
        }
      });
    return () => {
      active = false;
    };
    // Nur bei neuer Adresse; das Jahr gehört zur selben Adresse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, newParam, itemsParam]);

  const done = (text: string, next: InvoiceView = null) => {
    setMessage({ kind: "status", text });
    setView(next);
    setRound(round + 1);
  };
  const fail = (error: unknown, fallback: string) =>
    setMessage({ kind: "alert", text: errorText(error, fallback) });

  const onSaved = (saved: Invoice, documentError: string | null) => {
    setMask(null);
    setMessage(invoiceSavedMessage(saved, documentError));
    setView({ kind: "rechnung", id: saved.id });
    setRound(round + 1);
  };
  const closeMask = () => {
    setMask(null);
    // Aus einem Link mit vorbelegter Maske (?neu=1): Neuladen soll sie nicht wieder öffnen.
    if (newParam === "1") {
      navigate(BUDGET_INVOICES_PATH);
    }
  };
  /** Bucht und zeigt die nächste zu prüfende Rechnung; ohne weitere bleibt die gebuchte offen. */
  const onBook = (entry: Invoice, next: Invoice | null) =>
    bookInvoice(entry.id)
      .then(() =>
        done(
          `Rechnung ${invoiceLabel(entry)} ist geprüft und gebucht. Sie zählt jetzt zum Ist.${next ? ` Weiter mit ${invoiceLabel(next)}.` : ""}`,
          { kind: "rechnung", id: (next ?? entry).id },
        ),
      )
      .catch((error: unknown) => fail(error, "Die Rechnung konnte nicht gebucht werden."));
  const onDelete = (entry: Invoice) =>
    deleteInvoice(entry.id)
      .then(() => done(`Rechnung ${invoiceLabel(entry)} ist gelöscht.`))
      .catch((error: unknown) => fail(error, "Die Rechnung konnte nicht gelöscht werden."));

  const onUpload = (entry: Invoice, file: File | undefined) => {
    if (!file) {
      return;
    }
    if (file.size > DOCUMENT_MAX_MB * 1024 * 1024) {
      setMessage({ kind: "alert", text: `Die Datei ist größer als ${DOCUMENT_MAX_MB} MB.` });
      return;
    }
    setMessage(null);
    uploadDocument(entry.id, file)
      .then(() =>
        done(`Der Beleg zu ${invoiceLabel(entry)} ist gespeichert.`, {
          kind: "rechnung",
          id: entry.id,
        }),
      )
      .catch((error: unknown) => fail(error, "Der Beleg konnte nicht gespeichert werden."));
  };

  const sortGroup = useSortGroup<InvoiceSort, InvoiceGroup>({
    storageKey: "werkbank-rechnungen-ansicht",
    sorts: INVOICE_SORTS,
    groups: INVOICE_GROUPS,
    sort: { key: "datum", up: false },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);
  const entries = data?.list.entries ?? [];
  const open = entries.filter((entry) => entry.status !== "gebucht").length;
  // Ältere Rechnungen, denen die interne Nummer noch fehlt
  const unnumbered = entries.filter((entry) => entry.internal_number === "").length;
  // Gebuchtes ändert nur der Budgetverwalter.
  const mayChange = (entry: Invoice) => canEdit && (entry.status !== "gebucht" || canBook);
  const needle = search.trim().toLowerCase();
  const shown = entries.filter(
    (entry) =>
      (statusFilter === "alle" ||
        (statusFilter === "ohne_nummer"
          ? entry.internal_number === ""
          : entry.status === statusFilter)) &&
      (invoicerFilter === "" || String(entry.invoicer_id) === invoicerFilter) &&
      (accountFilter === "" || entry.lines.some((line) => line.account_number === accountFilter)) &&
      (needle === "" ||
        [
          entry.number,
          entry.internal_number,
          entry.invoicer_name,
          ...entry.lines.flatMap((line) => [line.item_name, line.item_number, line.account_number]),
        ].some((text) => text.toLowerCase().includes(needle))),
  );
  const invoicers = [...new Map(entries.map((entry) => [entry.invoicer_id, entry.invoicer_name]))]
    .map(([id, name]) => ({ id, name }))
    .sort((left, right) => left.name.localeCompare(right.name, "de"));
  // Aus einem gespeicherten Filter oder einem anderen Jahr: Die Auswahl zeigt auch dann, was gilt
  const otherInvoicer = invoicers.some((entry) => String(entry.id) === invoicerFilter)
    ? undefined
    : data?.partners.find((entry) => String(entry.id) === invoicerFilter);
  const accountNumbers = [
    ...new Map(
      entries.flatMap((entry) =>
        entry.lines.map((line) => [
          line.account_number,
          `${line.account_number} ${line.account_name}`,
        ]),
      ),
    ),
  ].sort((left, right) => left[0].localeCompare(right[0], "de", { numeric: true }));
  const filtered =
    needle !== "" || statusFilter !== "alle" || invoicerFilter !== "" || accountFilter !== "";
  const ordered = [...shown].sort(
    compareStable(compareInvoices(sortGroup.sort.key), sortGroup.sort.up, (left, right) =>
      sortGroup.sort.up ? left.id - right.id : right.id - left.id,
    ),
  );
  // Mehrfachauswahl über die Treffer (design.md „Mehrfachbearbeitung und Export“)
  const selection = useSelection(
    ordered.map((entry) => entry.id),
    ordered.map((entry) => entry.id),
  );
  const columnCount = canEdit ? 8 : 7;
  const noun = (count: number) => `${count} ${count === 1 ? "Rechnung" : "Rechnungen"}`;
  const exportRows = (ids: number[] | null) =>
    exportInvoices(ids, data?.list.year ?? null).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const runBulk = (body: InvoiceBulk, title: string, action: string, danger: boolean) => {
    setBulkBusy(true);
    previewInvoiceBulk(body)
      .then((preview) => {
        ask(
          {
            title,
            action:
              preview.affected === 0 ? "Schließen" : action.replace("{n}", noun(preview.affected)),
            danger,
            typeToConfirm:
              danger && preview.affected >= BULK_TYPE_LIMIT ? String(preview.affected) : undefined,
            text: (
              <>
                <BulkSummary preview={preview} showChange={!danger} />
                <p>
                  <button
                    type="button"
                    className="button button-ghost with-icon"
                    onClick={() => void exportRows(body.ids)}
                  >
                    <Icon name="herunterladen" small />
                    Ganze Liste als Excel
                  </button>
                </p>
              </>
            ),
          },
          () =>
            preview.affected === 0
              ? undefined
              : applyInvoiceBulk(body).then(
                  (result) => {
                    selection.clear();
                    if (result.queued) {
                      done(`${noun(result.affected)} ${BULK_QUEUED}`);
                      return;
                    }
                    const skipped = result.skipped > 0 ? `, ${result.skipped} übersprungen` : "";
                    done(
                      `${noun(result.affected)} ${
                        body.action === "buchen" ? "gebucht" : "gelöscht"
                      }${skipped}.`,
                    );
                  },
                  (problem: unknown) => fail(problem, "Die Rechnungen ließen sich nicht ändern."),
                ),
        );
      })
      .catch((problem: unknown) => fail(problem, "Die Vorschau ist fehlgeschlagen."))
      .finally(() => setBulkBusy(false));
  };
  const now = new Date();
  const grouped: { key: string; title: string; rows: Invoice[] }[] = [];
  if (sortGroup.group === "keine") {
    grouped.push({ key: "alle", title: "", rows: ordered });
  } else {
    const byKey = new Map<string, { title: string; rows: Invoice[] }>();
    for (const entry of ordered) {
      const { order, title } = invoiceGroup(entry, sortGroup.group, now);
      const bucket = byKey.get(order) ?? { title, rows: [] };
      bucket.rows.push(entry);
      byKey.set(order, bucket);
    }
    for (const key of [...byKey.keys()].sort((left, right) =>
      left.localeCompare(right, "de", { numeric: true }),
    )) {
      const bucket = byKey.get(key);
      if (bucket) {
        grouped.push({ key, ...bucket });
      }
    }
  }
  const selectedId = view ? view.id : null;
  const selected =
    selectedId === null ? null : (entries.find((entry) => entry.id === selectedId) ?? null);
  // Blättern im Blatt und „Buchen und weiter“: in der Reihenfolge der Liste, über Gruppen hinweg
  const listed = grouped.flatMap((bucket) => bucket.rows);
  const place = listed.findIndex((entry) => entry.id === selectedId);
  const stepTo = (index: number) => {
    const target = place < 0 ? undefined : listed[index];
    return target ? () => setView({ kind: "rechnung", id: target.id }) : null;
  };
  const nextOpen =
    [...listed.slice(place + 1), ...listed.slice(0, Math.max(place, 0))].find(
      (entry) => entry.status !== "gebucht" && entry.id !== selectedId,
    ) ?? null;
  const closeView = () => setView(null);

  return (
    <div className="page page-wide budget-page">
      <BudgetHead
        title="Rechnungen"
        sub="Erfassen, prüfen, buchen. Erst gebuchte Rechnungen zählen zum Ist ihres Budgetpostens."
      >
        {data && (
          <div className="budget-head-actions settings-form">
            <Field label={data.yearLabel} className="narrow">
              {(control) => (
                <select
                  {...control}
                  value={data.list.year}
                  onChange={(event) => {
                    rememberYear(Number(event.target.value));
                    setMessage(null);
                    setView(null);
                    setYear(Number(event.target.value));
                  }}
                >
                  {data.list.years.map((entry) => (
                    <option key={entry.year} value={entry.year}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {canEdit && (
              <button
                type="button"
                className="button button-primary"
                onClick={() => {
                  setMessage(null);
                  setMask({ kind: "neu", round: round + 1 });
                }}
              >
                Rechnung erfassen
              </button>
            )}
          </div>
        )}
      </BudgetHead>
      <ReadOnlyNote roles={roles} />

      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Rechnungen konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && entries.length > 0 && (
        <FilterBar<InvoiceFilter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Interne oder externe Nummer, Rechnungssteller oder Posten",
            onChange: setSearch,
            hits: shown.map((entry) => ({
              key: entry.id,
              title: entry.invoicer_name,
              extra: STATUS_LABELS[entry.status],
              meta: invoiceLabel(entry),
              href: invoicePath(entry.id, data?.list.year),
            })),
            total: shown.length,
          }}
          status={{
            label: "Status",
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { value: "alle", label: INVOICE_FILTER_LABELS.alle, count: entries.length },
              { value: "zu_pruefen", label: INVOICE_FILTER_LABELS.zu_pruefen, count: open },
              {
                value: "gebucht",
                label: INVOICE_FILTER_LABELS.gebucht,
                count: entries.length - open,
              },
              ...(unnumbered > 0 || statusFilter === "ohne_nummer"
                ? [
                    {
                      value: "ohne_nummer" as const,
                      label: INVOICE_FILTER_LABELS.ohne_nummer,
                      count: unnumbered,
                    },
                  ]
                : []),
            ],
          }}
          moreActive={(invoicerFilter !== "" ? 1 : 0) + (accountFilter !== "" ? 1 : 0)}
          onReset={
            filtered || sortGroup.changed
              ? () => {
                  setSearch("");
                  setStatusFilter("alle");
                  setInvoicerFilter("");
                  setAccountFilter("");
                  sortGroup.reset();
                }
              : undefined
          }
          extra={<SortGroupFields state={sortGroup} />}
          saved={
            <SavedFilters
              list="rechnungen"
              sortGroup={sortGroup}
              onMessage={setMessage}
              fields={[
                {
                  key: "suche",
                  label: "Suche",
                  value: search,
                  standard: "",
                  set: setSearch,
                  text: (value) => `Suche „${value}“`,
                },
                {
                  key: "status",
                  label: "Status",
                  value: statusFilter,
                  standard: "alle",
                  set: (value) => setStatusFilter(value as InvoiceFilter),
                  text: (value) =>
                    Object.hasOwn(INVOICE_FILTER_LABELS, value)
                      ? INVOICE_FILTER_LABELS[value as InvoiceFilter]
                      : null,
                },
                {
                  key: "rechnungssteller",
                  label: "Rechnungssteller",
                  value: invoicerFilter,
                  standard: "",
                  set: setInvoicerFilter,
                  text: (value) =>
                    data.partners.find((entry) => String(entry.id) === value)?.name ?? null,
                },
                {
                  key: "konto",
                  label: "Konto",
                  value: accountFilter,
                  standard: "",
                  set: setAccountFilter,
                  text: (value) =>
                    accountNumbers.find(([number]) => number === value)?.[1] ?? `Konto ${value}`,
                },
              ]}
            />
          }
          more={
            <>
              <label className="filter-field">
                Rechnungssteller
                <select
                  value={invoicerFilter}
                  onChange={(event) => setInvoicerFilter(event.target.value)}
                >
                  <option value="">alle</option>
                  {otherInvoicer && <option value={otherInvoicer.id}>{otherInvoicer.name}</option>}
                  {invoicers.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="filter-field">
                Konto
                <select
                  value={accountFilter}
                  onChange={(event) => setAccountFilter(event.target.value)}
                >
                  <option value="">alle</option>
                  {accountFilter !== "" &&
                    !accountNumbers.some(([number]) => number === accountFilter) && (
                      <option value={accountFilter}>Konto {accountFilter}</option>
                    )}
                  {accountNumbers.map(([number, text]) => (
                    <option key={number} value={number}>
                      {text}
                    </option>
                  ))}
                </select>
              </label>
            </>
          }
        />
      )}
      {data && entries.length > 0 && (
        <div className="list-head">
          <p role="status" className="small budget-muted">
            {filtered ? `${shown.length} von ${entries.length}` : entries.length}{" "}
            {entries.length === 1 ? "Rechnung" : "Rechnungen"} · {open} zu prüfen
          </p>
          {shown.length > 0 && (
            <span className="list-head-actions">
              <ColumnResetButton state={columns} />
              {canEdit && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => selection.toggleVisible(!selection.allVisible)}
                >
                  {selection.allVisible ? "Auswahl der angezeigten aufheben" : "Angezeigte wählen"}
                </button>
              )}
              <button
                type="button"
                className="button button-secondary"
                onClick={() => void exportRows(filtered ? shown.map((entry) => entry.id) : null)}
              >
                Excel-Export
              </button>
            </span>
          )}
        </div>
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
      {data && entries.length === 0 && (
        <p className="panel panel-empty">
          Im {data.list.year_name} ist noch keine Rechnung erfasst.
        </p>
      )}
      {data && entries.length > 0 && (
        <div className="case-layout case-layout-table">
          <div className="panel case-list">
            <div className="case-scroll">
              {shown.length === 0 && (
                <p className="empty">Keine Rechnung passt zu Suche und Filter.</p>
              )}
              {shown.length > 0 && (
                <table ref={columnsRef} className="case-table budget-invoices-table">
                  <caption className="visually-hidden">
                    Rechnungen im {data.yearLabel} {data.list.year_name}, die neueste zuerst
                  </caption>
                  <thead>
                    <tr>
                      {canEdit && (
                        <th scope="col" className="col-pick">
                          <input
                            type="checkbox"
                            className="check"
                            aria-label="Alle angezeigten Rechnungen auswählen"
                            checked={selection.allVisible}
                            onChange={(event) => selection.toggleVisible(event.target.checked)}
                          />
                        </th>
                      )}
                      <SortHeader state={sortGroup} sortKey="nummer">
                        Rechnung
                      </SortHeader>
                      <SortHeader state={sortGroup} sortKey="datum" className="col-extra">
                        Datum
                      </SortHeader>
                      <SortHeader state={sortGroup} sortKey="eingetragen" className="col-extra">
                        Eingetragen
                      </SortHeader>
                      <SortHeader state={sortGroup} sortKey="steller" className="col-extra">
                        Rechnungssteller
                      </SortHeader>
                      <th scope="col" className="col-extra">
                        Budgetposten
                      </th>
                      <th scope="col">Status</th>
                      <SortHeader state={sortGroup} sortKey="betrag" className="col-extra betrag">
                        Brutto
                      </SortHeader>
                    </tr>
                  </thead>
                  {grouped.map((bucket) => (
                    <tbody key={bucket.key}>
                      {bucket.title && (
                        <GroupHead
                          colSpan={columnCount}
                          title={bucket.title}
                          meta={`${bucket.rows.length} ${bucket.rows.length === 1 ? "Rechnung" : "Rechnungen"} · ${formatEuro(bucket.rows.reduce((sum, entry) => sum + entry.gross_cents, 0))}${(() => {
                            const waiting = bucket.rows.filter(
                              (entry) => entry.status !== "gebucht",
                            ).length;
                            return waiting ? ` · ${waiting} zu prüfen` : "";
                          })()}`}
                          open={groupsOpen.isOpen(bucket.key)}
                          onToggle={() => groupsOpen.toggle(bucket.key)}
                        />
                      )}
                      {(bucket.title && !groupsOpen.isOpen(bucket.key) ? [] : bucket.rows).map(
                        (entry) => {
                          const isSelected = entry.id === selectedId;
                          const openIt = () => {
                            setMessage(null);
                            setView({ kind: "rechnung", id: entry.id });
                          };
                          return (
                            <tr
                              key={entry.id}
                              {...rowLink({
                                onOpen: openIt,
                                selected: isSelected,
                                className: "case-row",
                              })}
                            >
                              {canEdit && (
                                <td className="col-pick">
                                  <input
                                    type="checkbox"
                                    className="check"
                                    aria-label={`Rechnung ${invoiceLabel(entry)} auswählen`}
                                    checked={selection.has(entry.id)}
                                    onChange={(event) =>
                                      selection.toggle(entry.id, event.target.checked)
                                    }
                                  />
                                </td>
                              )}
                              <td className="case-title-cell">
                                <span className="case-meta small">
                                  {formatBudgetDay(entry.invoice_date)} · {entry.invoicer_name}
                                </span>
                                <button
                                  type="button"
                                  className="button-link link-title budget-row-title"
                                  aria-current={isSelected ? "true" : undefined}
                                  onClick={openIt}
                                >
                                  {invoiceLabel(entry)}
                                </button>
                                {entry.internal_number === "" ? (
                                  <strong className="small budget-bad tenant-part">
                                    interne Nummer fehlt
                                  </strong>
                                ) : (
                                  <span className="small budget-muted tenant-part">
                                    {entry.number
                                      ? `extern ${entry.number}`
                                      : "ohne externe Nummer"}
                                  </span>
                                )}
                              </td>
                              <td className="col-extra nowrap">
                                {formatBudgetDay(entry.invoice_date)}
                              </td>
                              <td className="col-extra nowrap">
                                {formatEntered(entry.created_at)}
                                {entry.created_by_name && (
                                  <span className="small budget-muted tenant-part">
                                    von{" "}
                                    <PersonName
                                      oid={entry.created_by_oid}
                                      name={entry.created_by_name}
                                      link={false}
                                    />
                                  </span>
                                )}
                              </td>
                              <td className="col-extra">{entry.invoicer_name}</td>
                              <td className="col-extra">
                                {entry.lines.length === 1
                                  ? entry.lines[0]?.item_name
                                  : `${entry.lines.length} Posten`}
                                <span className="small budget-muted tenant-part">
                                  {[
                                    ...new Set(
                                      entry.lines.map(
                                        (line) => `${line.account_number} ${line.account_name}`,
                                      ),
                                    ),
                                  ].join(", ")}
                                </span>
                              </td>
                              <td className="nowrap budget-status-cell">
                                <span
                                  className={
                                    entry.status === "gebucht" ? "pill pill-ok" : "pill pill-todo"
                                  }
                                >
                                  {STATUS_LABELS[entry.status]}
                                </span>
                                {entry.doc_name !== null && (
                                  <PdfLink
                                    invoiceId={entry.id}
                                    number={invoiceLabel(entry)}
                                    small
                                  />
                                )}
                                <span className="case-meta small betrag">
                                  {formatEuro(entry.gross_cents)}
                                </span>
                              </td>
                              <td className="col-extra betrag">{formatEuro(entry.gross_cents)}</td>
                            </tr>
                          );
                        },
                      )}
                    </tbody>
                  ))}
                </table>
              )}
            </div>
            {canEdit && (
              <SelectionBar
                selection={selection}
                total={ordered.length}
                noun={["Rechnung", "Rechnungen"]}
              >
                {canBook && (
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={bulkBusy}
                    onClick={() =>
                      runBulk(
                        { ids: selection.ids, action: "buchen" },
                        `${noun(selection.count)} buchen?`,
                        "{n} buchen",
                        false,
                      )
                    }
                  >
                    Buchen
                  </button>
                )}
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void exportRows(selection.ids)}
                >
                  Auswahl exportieren
                </button>
                <button
                  type="button"
                  className="button button-secondary button-danger"
                  disabled={bulkBusy}
                  onClick={() =>
                    runBulk(
                      { ids: selection.ids, action: "loeschen" },
                      `${noun(selection.count)} löschen?`,
                      "{n} löschen",
                      true,
                    )
                  }
                >
                  Löschen
                </button>
              </SelectionBar>
            )}
          </div>
        </div>
      )}
      {data && selected && (
        <InvoiceSheet
          entry={selected}
          year={data.list.year}
          amounts={new Map(data.list.items.map((item) => [item.item_id, item]))}
          canEdit={canEdit}
          canBook={canBook}
          mayChange={mayChange(selected)}
          hasNext={nextOpen !== null}
          paging={{
            position: place + 1,
            total: listed.length,
            onPrev: stepTo(place - 1),
            onNext: stepTo(place + 1),
          }}
          onBook={() => onBook(selected, nextOpen)}
          onEdit={() => {
            setMessage(null);
            setMask({ kind: "bearbeiten", invoice: selected });
          }}
          onDelete={() => onDelete(selected)}
          onUpload={(file) => onUpload(selected, file)}
          onDocumentDeleted={() =>
            done(`Der Beleg von ${invoiceLabel(selected)} ist entfernt.`, {
              kind: "rechnung",
              id: selected.id,
            })
          }
          onClose={closeView}
        />
      )}
      {canEdit && data && mask && (
        <InvoiceDialog
          key={mask.kind === "neu" ? `neu-${mask.round}` : `rechnung-${mask.invoice.id}`}
          invoice={mask.kind === "bearbeiten" ? mask.invoice : null}
          suggestion={mask.kind === "neu" ? mask.suggestion : null}
          partners={data.partners}
          onPartner={(partner) =>
            setData(
              (current) =>
                current && { ...current, partners: withPartner(current.partners, partner) },
            )
          }
          items={data.items}
          startMonth={data.startMonth}
          listYear={data.list.year}
          yearLabel={data.yearLabel}
          numberExample={data.numberExample}
          onSaved={onSaved}
          onCancel={closeMask}
        />
      )}
    </div>
  );
}
