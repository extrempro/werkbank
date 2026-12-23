import { BackLink } from "../../components/BackLink";
import { IconButton } from "../../components/IconButton";
import { ConfirmButton, useConfirm } from "../../components/ConfirmDialog";
import {
  BULK_QUEUED,
  BULK_TYPE_LIMIT,
  BulkSummary,
  SelectionBar,
  useSelection,
} from "../../components/Bulk";
import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
import { rowLink } from "../../components/rowLink";
import { InfoTip } from "../../components/InfoTip";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { errorText } from "../../api";
import { FilterBar } from "../../components/FilterBar";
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
import { Link } from "../../components/Link";
import { SplitHandle, useSplit } from "../../components/SplitHandle";
import { BUDGET_ACCOUNTS_PATH, BUDGET_ITEMS_PATH, BUDGET_STATISTICS_PATH } from "../../navigation";
import { navigate, useSearchParam } from "../../router";
import {
  BUDGET_EDITOR_ROLES,
  BUDGET_MANAGER_ROLE,
  closeItem,
  deleteItem,
  fetchAccounts,
  fetchBudgetOverview,
  fetchContracts,
  fetchInvoices,
  fetchInvoiceSuggestion,
  fetchItems,
  fetchPartners,
  fetchTags,
  formatBudgetDay,
  formatEuro,
  hasTag,
  INVOICE_LINES_MAX,
  ITEM_STATUS_LABELS,
  itemMatches,
  PLAN_TYPE_LABELS,
  PLAN_TYPE_TONES,
  PLAN_TYPES,
  rememberedYear,
  rememberYear,
  reopenItem,
  runtimeText,
  type Account,
  type Contract,
  type Invoice,
  type InvoiceSuggestion,
  type Item,
  type ItemRow,
  type ItemStatus,
  type Overview,
  type Partner,
  type PlanType,
  type TagCount,
  applyItemBulk,
  exportItems,
  previewItemBulk,
  type ItemBulk,
  type ItemBulkField,
} from "./api";
import { DeleteButton, ReadOnlyNote } from "./shared";
import { InvoiceDialog, invoiceSavedMessage } from "./InvoiceDialog";
import { ItemDialog } from "./ItemDialog";
import { fetchProjectChoices, projectPath, type ProjectChoice } from "../projects/api";
import { Feedback } from "../../components/Feedback";
import { Field } from "../../components/Field";
import {
  contractPath,
  CopyLinkBar,
  invoicePath,
  itemPath,
  LinkedBlock,
  linkedYear,
  PdfLink,
  quickInvoicesPath,
  type LinkedEntry,
} from "./links";
import { Icon } from "../../components/Icon";

/** Planart im gezeigten Geschäftsjahr (läuft ein Posten weiter, ab dem zweiten Jahr Fixkosten). */
function rowPlanType(row: ItemRow): PlanType {
  return row.plan_type ?? row.item.plan_type;
}

/** Kennzeichen mit der Planart eines Postens. */
export function PlanTypePill({ type }: { type: PlanType }) {
  return (
    <span className={`pill ${PLAN_TYPE_TONES[type]} budget-pill`}>{PLAN_TYPE_LABELS[type]}</span>
  );
}

function amount(cents: number | null): string {
  return cents === null ? "–" : formatEuro(cents);
}

// Farben nach der Designrichtlinie: offen braucht noch etwas (orange), Rechnung liegt vor
// wartet (blau), abgeschlossen ist erledigt (grün).
const STATUS_PILLS: Record<ItemStatus, string> = {
  offen: "pill pill-todo",
  rechnung: "pill pill-info",
  abgeschlossen: "pill pill-ok",
};

/** Status als kleines Etikett; ohne Status (Posten läuft im Jahr nicht) ein Strich. */
export function StatusPill({ status }: { status: ItemStatus | null | undefined }) {
  if (!status) {
    return <span className="budget-muted">–</span>;
  }
  return (
    <span className={`${STATUS_PILLS[status]} budget-pill`}>{ITEM_STATUS_LABELS[status]}</span>
  );
}

const STEPS: { status: ItemStatus; label: string }[] = [
  { status: "offen", label: "offen" },
  { status: "rechnung", label: "Rechnung liegt vor" },
  { status: "abgeschlossen", label: "abgeschlossen" },
];

/** Ansicht eines Budgetpostens rechts neben der Tabelle. */
function ItemDetail({
  row,
  year,
  yearLabel,
  yearName,
  invoices,
  canEdit,
  canOpenProjects,
  onEdit,
  onInvoice,
  onClosure,
  onDeleted,
  onClose,
}: {
  row: ItemRow;
  /** Gezeigtes Geschäftsjahr, für den eigenen Link */
  year: number;
  yearLabel: string;
  yearName: string;
  /** Rechnungen des Jahres mit einer Position auf diesem Posten; null: noch nicht geladen. */
  invoices: Invoice[] | null;
  canEdit: boolean;
  canOpenProjects: boolean;
  onEdit: () => void;
  /** Rechnung aus diesem Posten erfassen */
  onInvoice: () => void;
  onClosure: (close: boolean) => unknown;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const { item } = row;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [item.id]);
  const level = row.status ? STEPS.findIndex((entry) => entry.status === row.status) : -1;
  const lines = (invoices ?? []).flatMap((invoice) =>
    invoice.lines.filter((line) => line.item_id === item.id).map((line) => ({ invoice, line })),
  );
  const canClose = canEdit && row.status !== null && row.status !== "abgeschlossen";
  const facts: [string, ReactNode][] = [
    ["Nummer", <span className="mono">{item.number}</span>],
    [
      "Partner",
      item.partner_name ?? (
        <span className="pill pill-todo budget-pill">fehlt – beim Bearbeiten wählen</span>
      ),
    ],
    ["Konto", `${item.account_number} ${item.account_name}`],
    ["Laufzeit", runtimeText(item)],
    [
      "Planart",
      rowPlanType(row) === item.plan_type
        ? PLAN_TYPE_LABELS[item.plan_type]
        : `${PLAN_TYPE_LABELS[item.plan_type]}, im ${yearLabel} ${yearName} ${PLAN_TYPE_LABELS[rowPlanType(row)]}, weil er weiterläuft`,
    ],
    [
      "Vertrag",
      item.contract_id && item.contract_title ? (
        <Link to={contractPath(item.contract_id)}>{item.contract_title}</Link>
      ) : (
        "–"
      ),
    ],
  ];
  const linkedEntries: LinkedEntry[] = [];
  if (item.contract_id && item.contract_title) {
    linkedEntries.push({
      key: `vertrag-${item.contract_id}`,
      kind: "Vertrag",
      label: item.contract_title,
      path: contractPath(item.contract_id),
    });
  }
  for (const ref of item.invoices ?? []) {
    linkedEntries.push({
      key: `rechnung-${ref.id}`,
      kind: "Rechnung",
      label: ref.number,
      path: invoicePath(ref.id, ref.year),
      extra: `${formatBudgetDay(ref.invoice_date)} · ${ref.status === "gebucht" ? "gebucht" : "zu prüfen"}`,
      pdf: ref.has_document ? { invoiceId: ref.id, number: ref.number } : undefined,
    });
  }
  if (item.project_id && item.project_name) {
    facts.push([
      "IT-Projekt",
      canOpenProjects ? (
        <Link to={projectPath(item.project_id)}>{item.project_name}</Link>
      ) : (
        item.project_name
      ),
    ]);
  }
  facts.push(["Tags", item.tags.length > 0 ? item.tags.join(", ") : "–"]);
  facts.push(["Vorjahr", amount(row.previous_cents)]);
  if (item.note) {
    facts.push(["Notiz", item.note]);
  }
  const canReopen = canEdit && row.status === "abgeschlossen" && row.closed_by_hand;
  return (
    <section className="panel budget-pane" aria-labelledby="posten-ansicht-titel">
      <div className="panel-head case-head">
        <div>
          <p className="small">
            <span className="mono">{item.number}</span> · {item.account_number} {item.account_name}
          </p>
          <h2 id="posten-ansicht-titel" ref={heading} tabIndex={-1}>
            {item.name}
          </h2>
          <p className="budget-badges">
            <StatusPill status={row.status} />
            <PlanTypePill type={rowPlanType(row)} />
            {!item.active && <span className="pill pill-neutral budget-pill">stillgelegt</span>}
          </p>
        </div>
        <IconButton
          icon="schliessen"
          className="case-close"
          label="Ansicht schließen"
          onClick={onClose}
        />
      </div>
      <div className="detail-body">
        <CopyLinkBar path={itemPath(item.id, year)} />
        {row.status && (
          <div className="stepper-wrap">
            <ol className="stepper" aria-label={`Status für ${yearLabel} ${yearName}`}>
              {STEPS.map((entry, index) => {
                const done = index < level || (index === level && entry.status === "abgeschlossen");
                const current = index === level && !done;
                return (
                  <li
                    key={entry.status}
                    className={done ? "done" : current ? "current" : undefined}
                    aria-current={index === level ? "step" : undefined}
                  >
                    <span className="stepper-mark" aria-hidden="true">
                      {done ? "✓" : index + 1}
                    </span>
                    {entry.label}
                  </li>
                );
              })}
            </ol>
          </div>
        )}
        <dl className="budget-cards budget-cards-small">
          <div className="panel budget-card">
            <dt>
              Geplant <InfoTip term="budget.geplant" />
            </dt>
            <dd className="budget-card-value">{amount(row.expected_cents)}</dd>
          </div>
          <div className="panel budget-card">
            <dt>
              Ist <InfoTip term="budget.ist" />
            </dt>
            <dd className="budget-card-value">{formatEuro(row.actual_cents)}</dd>
          </div>
          <div className="panel budget-card">
            <dt>
              Verfügbar <InfoTip term="budget.verfuegbar" />
            </dt>
            <dd className="budget-card-value">
              {row.expected_cents === null
                ? "–"
                : formatEuro(row.expected_cents - row.actual_cents)}
            </dd>
          </div>
        </dl>
        <dl className="budget-facts">
          {facts.map(([term, value]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="budget-section-head">
          <h3>Rechnungen auf diesem Posten</h3>
          {canEdit && (
            <button type="button" className="button button-secondary" onClick={onInvoice}>
              Rechnung erfassen
            </button>
          )}
        </div>
        {invoices === null ? (
          <p role="status" className="small">
            Wird geladen …
          </p>
        ) : lines.length === 0 ? (
          <p className="small budget-muted">
            Für {yearLabel} {yearName} gibt es noch keine Rechnung auf diesem Posten.
          </p>
        ) : (
          <ul className="budget-list">
            {lines.map(({ invoice, line }) => (
              <li key={line.id}>
                <span>
                  <Link to={invoicePath(invoice.id, year)}>{invoice.number}</Link> ·{" "}
                  {formatBudgetDay(invoice.invoice_date)}
                  <span className="small budget-muted tenant-part">
                    {invoice.status === "gebucht" ? "gebucht" : "zu prüfen"}
                  </span>
                </span>
                <span className="budget-linked-actions">
                  <span className="betrag">{formatEuro(line.gross_cents)}</span>
                  {invoice.doc_name !== null && (
                    <PdfLink invoiceId={invoice.id} number={invoice.number} small />
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        <LinkedBlock id="posten-verknuepft" entries={linkedEntries} />
        {canEdit && (
          <div className="actions">
            {canClose && (
              <ConfirmButton
                className="button button-primary"
                confirm={{
                  title: "Posten abschließen?",
                  text: `${item.name} gilt dann im ${yearLabel} ${yearName} als erledigt. Mit „Wieder öffnen“ machst du das rückgängig.`,
                  action: "Abschließen",
                }}
                onConfirm={() => onClosure(true)}
              >
                Abschließen
              </ConfirmButton>
            )}
            <button
              type="button"
              className={canClose ? "button button-secondary" : "button button-primary"}
              onClick={onEdit}
            >
              Bearbeiten
            </button>
            {canReopen && (
              <ConfirmButton
                className="button button-secondary"
                confirm={{
                  title: "Posten wieder öffnen?",
                  text: `${item.name} gilt im ${yearLabel} ${yearName} wieder als offen.`,
                  action: "Wieder öffnen",
                }}
                onConfirm={() => onClosure(false)}
              >
                Wieder öffnen
              </ConfirmButton>
            )}
            <DeleteButton
              what={`Budgetposten ${item.name}`}
              run={() => deleteItem(item.id)}
              onDeleted={onDeleted}
            />
          </div>
        )}
      </div>
    </section>
  );
}

type StatusFilter = "alle" | ItemStatus | "ohne";
type SortKey = "nr" | "name" | "konto" | "partner" | "plan" | "ist" | "angelegt";
type GroupKey = "konto" | "planart" | "partner" | "status" | "projekt" | "angelegt" | "keine";

const ITEM_SORTS: readonly SortOption<SortKey>[] = [
  { key: "nr", label: "Nummer", up: "aufsteigend", down: "absteigend" },
  { key: "name", label: "Name", up: "A–Z", down: "Z–A" },
  { key: "angelegt", label: "Angelegt", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "konto", label: "Konto", up: "aufsteigend", down: "absteigend" },
  { key: "partner", label: "Partner", up: "A–Z", down: "Z–A" },
  { key: "plan", label: "Geplant", up: "niedrigster zuerst", down: "höchster zuerst" },
  { key: "ist", label: "Ist", up: "niedrigster zuerst", down: "höchster zuerst" },
];

const ITEM_GROUPS: readonly GroupOption<GroupKey>[] = [
  { key: "konto", label: "nach Konto" },
  { key: "planart", label: "nach Planart" },
  { key: "partner", label: "nach Partner" },
  { key: "status", label: "nach Status" },
  { key: "projekt", label: "nach IT-Projekt" },
  { key: "angelegt", label: "nach Monat des Anlegens" },
  { key: "keine", label: "nicht gruppieren" },
];

const STATUS_ORDER: Record<string, string> = { offen: "0", rechnung: "1", abgeschlossen: "2" };

/** Gruppe eines Postens: Schlüssel zum Ordnen und Titel. */
function itemGroup(row: ItemRow, group: GroupKey): { order: string; title: string } {
  switch (group) {
    case "konto": {
      const title = `${row.item.account_number} ${row.item.account_name}`;
      return { order: title, title };
    }
    case "planart":
      return {
        order: String(PLAN_TYPES.indexOf(rowPlanType(row))),
        title: PLAN_TYPE_LABELS[rowPlanType(row)],
      };
    case "partner":
      return row.item.partner_name
        ? {
            order: `0${row.item.partner_name.toLocaleLowerCase("de")}`,
            title: row.item.partner_name,
          }
        : { order: "1", title: "Ohne Partner" };
    case "status":
      return row.status
        ? { order: STATUS_ORDER[row.status] ?? "3", title: ITEM_STATUS_LABELS[row.status] }
        : { order: "3", title: "Ohne Status" };
    case "projekt":
      return row.item.project_name
        ? {
            order: `0${row.item.project_name.toLocaleLowerCase("de")}`,
            title: row.item.project_name,
          }
        : { order: "1", title: "Ohne IT-Projekt" };
    case "angelegt": {
      if (!row.item.created_at) {
        return { order: "999999", title: "Ohne Datum" };
      }
      const at = new Date(row.item.created_at);
      const title = at.toLocaleDateString("de-DE", { month: "long", year: "numeric" });
      // Neueste Monate zuerst
      return { order: String(999999 - (at.getFullYear() * 100 + at.getMonth() + 1)), title };
    }
    default:
      return { order: "", title: "" };
  }
}

function compareRows(key: SortKey): (left: ItemRow, right: ItemRow) => number {
  const text = (value: string) => value.toLocaleLowerCase("de");
  switch (key) {
    case "name":
      return (left, right) => text(left.item.name).localeCompare(text(right.item.name), "de");
    case "konto":
      return (left, right) =>
        left.item.account_number.localeCompare(right.item.account_number, "de", {
          numeric: true,
        });
    case "partner":
      // Posten ohne Partner zuletzt
      return (left, right) =>
        (left.item.partner_name ? 0 : 1) - (right.item.partner_name ? 0 : 1) ||
        text(left.item.partner_name ?? "").localeCompare(text(right.item.partner_name ?? ""), "de");
    case "plan":
      return (left, right) => (left.expected_cents ?? 0) - (right.expected_cents ?? 0);
    case "ist":
      return (left, right) => left.actual_cents - right.actual_cents;
    case "angelegt":
      return (left, right) =>
        (left.item.created_at ?? "").localeCompare(right.item.created_at ?? "");
    default:
      return (left, right) =>
        left.item.number.localeCompare(right.item.number, "de", { numeric: true });
  }
}

const SPLIT_KEY = "werkbank-budgetposten-breite";

/** IT-Budget › Budgetposten: Tabelle mit Ansicht rechts. Ein gewählter Posten oder die Maske
 *  öffnet neben der Tabelle; schmal steht nur die Ansicht mit „Zur Liste“. */
/** Adresse der Ansicht; ein Suchtext aus der Adresse bleibt dabei erhalten. */
function itemsAddress(path: string): string {
  const query = new URLSearchParams(window.location.search);
  const target = new URL(path, window.location.origin);
  const text = query.get("suche");
  if (text) {
    target.searchParams.set("suche", text);
  }
  return target.pathname + target.search;
}

export function ItemsPage({
  roles,
  selectedId: linkedId,
}: {
  roles: readonly string[];
  /** Gesetzt (eigene Adresse /budget/posten/{id}): dieser Posten steht in der Ansicht. */
  selectedId?: number;
}) {
  const columnsRef = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(columnsRef, "budget-posten");
  const canEdit = BUDGET_EDITOR_ROLES.some((role) => roles.includes(role));
  const canOpenProjects = roles.includes("Projekte.Reader") || roles.includes("Projekte.Editor");
  // Geschäftsjahr aus der Adresse (?jahr=), etwa aus einem weitergegebenen Link
  const linkedYearText = useSearchParam("jahr");
  const [year, setYear] = useState<number | null>(
    () => linkedYear(linkedYearText) ?? rememberedYear(),
  );
  const [overview, setOverview] = useState<Overview | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [knownTags, setKnownTags] = useState<TagCount[]>([]);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [projects, setProjects] = useState<ProjectChoice[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [projectFilter, setProjectFilter] = useState("");
  // Planart aus der Adresse (?planart=), etwa aus „Planung und Ist“ in der Übersicht
  const linkedPlan = useSearchParam("planart");
  const [planFilter, setPlanFilter] = useState<PlanType | "">(() =>
    (PLAN_TYPES as string[]).includes(linkedPlan) ? (linkedPlan as PlanType) : "",
  );
  // Monatsposten monatlicher Verträge (je Monat einer) machen die Liste lang; auf Wunsch ohne
  const [withoutMonthly, setWithoutMonthly] = useState(false);
  // Suchtext aus der Adresse (Treffer der Suche oben führen mit der Nummer des Postens hierher).
  // Eigene Eingabe gilt, bis ein neuer Suchtext über die Adresse kommt.
  const linked = useSearchParam("suche");
  const [typed, setTyped] = useState({ from: linked, text: linked });
  const search = typed.from === linked ? typed.text : linked;
  const setSearch = (text: string) => setTyped({ from: linked, text });
  const [tagFilter, setTagFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("alle");
  const sortGroup = useSortGroup<SortKey, GroupKey>({
    storageKey: "werkbank-budgetposten-ansicht",
    sorts: ITEM_SORTS,
    groups: ITEM_GROUPS,
    sort: { key: "nr", up: true },
    group: "konto",
  });
  const { sort, group } = sortGroup;
  const groupsOpen = useClosedGroups(group);
  const [failed, setFailed] = useState(false);
  // Ansicht rechts: ein gewählter Posten
  const [picked, setView] = useState<{ kind: "posten"; id: number } | null>(
    linkedId === undefined ? null : { kind: "posten", id: linkedId },
  );
  // Maske im Dialog: neuer Posten, gewählter Posten oder eine Rechnung aus Posten
  const [dialog, setDialog] = useState<
    | { kind: "neu"; round: number; notice?: string }
    | { kind: "bearbeiten"; item: Item }
    | { kind: "rechnung"; suggestion: InvoiceSuggestion; items: Item[] }
    | null
  >(null);
  // Wechselt die Adresse (Link, Zurück im Browser), folgt die Ansicht ihr.
  const [seen, setSeen] = useState({ id: linkedId, year: linkedYearText });
  if (seen.id !== linkedId || seen.year !== linkedYearText) {
    setSeen({ id: linkedId, year: linkedYearText });
    if (seen.id !== linkedId) {
      setView(linkedId === undefined ? null : { kind: "posten", id: linkedId });
    }
    const fromAddress = linkedYear(linkedYearText);
    if (
      fromAddress !== null &&
      seen.year !== linkedYearText &&
      fromAddress !== (overview?.year ?? year)
    ) {
      rememberYear(fromAddress);
      setYear(fromAddress);
    }
  }
  const [round, setRound] = useState(0);
  const [bulkField, setBulkField] = useState<ItemBulkField | "">("");
  const [bulkValue, setBulkValue] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const [split, changeSplit] = useSplit(SPLIT_KEY);

  useEffect(() => {
    let active = true;
    // Die Tag-Liste ist eine Zugabe für Filter und Auswahl: Ohne sie bleibt die Seite nutzbar.
    const tagList = fetchTags().catch((): TagCount[] => []);
    // Ebenso die Verträge für die Auswahl im Formular.
    const contractList = fetchContracts()
      .then((list) =>
        [...list.entries].sort((left, right) => left.title.localeCompare(right.title, "de")),
      )
      .catch((): Contract[] => []);
    // Ebenso die IT-Projekte für Auswahl und Filter.
    const projectList = fetchProjectChoices().catch((): ProjectChoice[] => []);
    const partnerList = fetchPartners()
      .then((list) => [...list].sort((left, right) => left.name.localeCompare(right.name, "de")))
      .catch((): Partner[] => []);
    Promise.all([
      fetchBudgetOverview(year),
      fetchAccounts(),
      tagList,
      contractList,
      projectList,
      partnerList,
    ])
      .then(([result, list, tags, contractEntries, projectEntries, partnerEntries]) => {
        if (active) {
          setOverview(result);
          setAccounts(list);
          setKnownTags(tags);
          setContracts(contractEntries);
          setProjects(projectEntries);
          setPartners(partnerEntries);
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

  // Rechnungen des Jahres für die Ansicht eines Postens; ohne sie bleibt die Ansicht nutzbar.
  const shownYear = overview?.year ?? null;
  useEffect(() => {
    if (shownYear === null) {
      return;
    }
    let active = true;
    fetchInvoices(shownYear)
      .then((list) => active && setInvoices(list.entries))
      .catch(() => active && setInvoices([]));
    return () => {
      active = false;
    };
  }, [shownYear, round]);

  const label = overview?.settings.year_label ?? "Geschäftsjahr";
  const all = overview?.items ?? [];
  const matchesStatus = (row: ItemRow, filter: StatusFilter) =>
    filter === "alle" || (filter === "ohne" ? !row.item.partner_id : row.status === filter);
  const rows = all
    .filter(
      (row) =>
        itemMatches(row.item, search) &&
        (tagFilter === "" || hasTag(row.item, tagFilter)) &&
        matchesStatus(row, statusFilter) &&
        (projectFilter === "" || String(row.item.project_id ?? "") === projectFilter) &&
        (planFilter === "" || rowPlanType(row) === planFilter) &&
        !(withoutMonthly && row.item.monthly),
    )
    .sort(
      compareStable(compareRows(sort.key), sort.up, (left, right) => left.item.id - right.item.id),
    );
  const groups: { key: string; title: string; sub: string; rows: ItemRow[] }[] = [];
  if (group === "keine") {
    groups.push({ key: "alle", title: "", sub: "", rows });
  } else {
    const byKey = new Map<string, { title: string; rows: ItemRow[] }>();
    for (const row of rows) {
      const { order, title } = itemGroup(row, group);
      const bucket = byKey.get(order) ?? { title, rows: [] };
      bucket.rows.push(row);
      byKey.set(order, bucket);
    }
    const keys = [...byKey.keys()].sort((left, right) =>
      left.localeCompare(right, "de", { numeric: true }),
    );
    for (const key of keys) {
      const bucket = byKey.get(key);
      if (!bucket) {
        continue;
      }
      const list = bucket.rows;
      groups.push({
        key,
        title: bucket.title,
        sub: `${list.length} Posten · geplant ${formatEuro(
          list.reduce((sum, row) => sum + (row.expected_cents ?? 0), 0),
        )} · Ist ${formatEuro(list.reduce((sum, row) => sum + row.actual_cents, 0))}`,
        rows: list,
      });
    }
  }
  const sums = {
    expected: rows.reduce((sum, row) => sum + (row.expected_cents ?? 0), 0),
    actual: rows.reduce((sum, row) => sum + row.actual_cents, 0),
  };
  const filtered =
    search.trim() !== "" ||
    tagFilter !== "" ||
    statusFilter !== "alle" ||
    projectFilter !== "" ||
    planFilter !== "" ||
    withoutMonthly;
  const moreActive =
    (tagFilter !== "" ? 1 : 0) +
    (projectFilter !== "" ? 1 : 0) +
    (planFilter !== "" ? 1 : 0) +
    (withoutMonthly ? 1 : 0);
  const monthlyCount = all.filter((row) => row.item.monthly).length;
  const yearChoices = [...(overview?.years ?? [])].sort((left, right) => left.year - right.year);
  // Kommt die Nummer eines Postens über die Adresse, öffnet er gleich (bis zum Schließen).
  const [dismissed, setDismissed] = useState("");
  const linkedRow = linked
    ? all.find((row) => row.item.number.toLowerCase() === linked.trim().toLowerCase())
    : undefined;
  const view =
    picked ??
    (linkedRow && dismissed !== linked ? { kind: "posten" as const, id: linkedRow.item.id } : null);
  const selectedId = view ? view.id : null;
  const selectedRow =
    selectedId === null ? null : (all.find((row) => row.item.id === selectedId) ?? null);
  const paneOpen = selectedRow !== null;
  /** Posten in der Ansicht zeigen; die Adresse folgt, damit sich der Link weitergeben lässt. */
  const showItem = (id: number | null) => {
    setView(id === null ? null : { kind: "posten", id });
    navigate(itemsAddress(id === null ? BUDGET_ITEMS_PATH : itemPath(id, overview?.year)));
  };
  const closeView = () => {
    showItem(null);
    setDismissed(linked);
  };

  const onItemSaved = (saved: Item, next: boolean) => {
    const text = `${saved.name} (${saved.number}) ist gespeichert.`;
    setRound(round + 1);
    if (next) {
      // Der Dialog bleibt für den nächsten Posten offen, die Rückmeldung steht darin.
      setDialog((open) => ({
        kind: "neu",
        round: open?.kind === "neu" ? open.round + 1 : 1,
        notice: text,
      }));
      return;
    }
    setDialog(null);
    setMessage({ kind: "status", text });
    showItem(saved.id);
  };

  /** Rechnung aus Posten erfassen: Dialog über der Liste, vorbelegt mit dem offenen Rest. */
  const openInvoice = (ids: number[]) => {
    setMessage(null);
    Promise.all([fetchInvoiceSuggestion(ids, shownYear), fetchItems()])
      .then(([suggestion, items]) => setDialog({ kind: "rechnung", suggestion, items }))
      .catch((error: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(error, "Die Angaben aus dem Posten konnten nicht geladen werden."),
        }),
      );
  };
  const onInvoiceSaved = (saved: Invoice, documentError: string | null) => {
    setDialog(null);
    setMessage(invoiceSavedMessage(saved, documentError));
    selection.clear();
    setRound(round + 1);
  };

  /** Posten im gewählten Geschäftsjahr abhaken (close) oder das Abhaken zurücknehmen. */
  const onClosure = (row: ItemRow, close: boolean) => {
    if (!overview) {
      return;
    }
    const shown = overview.year;
    return (close ? closeItem(row.item.id, shown) : reopenItem(row.item.id, shown))
      .then(() => {
        setMessage({
          kind: "status",
          text: close
            ? `${row.item.name} ist im ${overview.settings.year_label} ${overview.year_name} abgeschlossen.`
            : `${row.item.name} ist wieder offen.`,
        });
        setRound(round + 1);
      })
      .catch((failure: unknown) =>
        setMessage({ kind: "alert", text: errorText(failure, "Das hat nicht geklappt.") }),
      );
  };

  const resetFilters = () => {
    setSearch("");
    setTagFilter("");
    setStatusFilter("alle");
    setProjectFilter("");
    setPlanFilter("");
    setWithoutMonthly(false);
    sortGroup.reset();
  };

  const sortHeader = (key: SortKey, text: string, className?: string) => (
    <SortHeader state={sortGroup} sortKey={key} className={className}>
      {text}
    </SortHeader>
  );
  const selection = useSelection(
    rows.map((row) => row.item.id),
    rows.map((row) => row.item.id),
  );
  const columnCount = canEdit ? 9 : 8;
  const noun = (count: number) => `${count} Budgetposten`;
  const exportRows = (ids: number[] | null) =>
    exportItems(ids, shownYear).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  // Mehrfachaktion: erst die Vorschau vom Server, dann der Dialog mit Zusammenfassung
  const runBulk = (body: ItemBulk, title: string, action: string, danger: boolean) => {
    setBulkBusy(true);
    previewItemBulk(body)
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
              : applyItemBulk(body).then(
                  (done) => {
                    selection.clear();
                    setBulkOpen(false);
                    if (done.queued) {
                      setMessage({ kind: "status", text: `${noun(done.affected)} ${BULK_QUEUED}` });
                      return;
                    }
                    const skipped = done.skipped > 0 ? `, ${done.skipped} übersprungen` : "";
                    setMessage({
                      kind: "status",
                      text: `${noun(done.affected)} ${
                        body.action === "loeschen"
                          ? "gelöscht"
                          : body.action === "abschliessen"
                            ? "abgeschlossen"
                            : "geändert"
                      }${skipped}.`,
                    });
                    setRound((current) => current + 1);
                  },
                  (problem: unknown) =>
                    setMessage({
                      kind: "alert",
                      text: errorText(problem, "Die Budgetposten ließen sich nicht ändern."),
                    }),
                ),
        );
      })
      .catch((problem: unknown) =>
        setMessage({ kind: "alert", text: errorText(problem, "Die Vorschau ist fehlgeschlagen.") }),
      )
      .finally(() => setBulkBusy(false));
  };

  return (
    <div className="page page-wide budget-page">
      <header className="page-head budget-head">
        <div>
          <p className="module-label">IT-Budget</p>
          <h1>Budgetposten</h1>
          <p className="page-sub">
            Jeder Posten ist ein Vorhaben mit Partner, Betrag und Laufzeit.
          </p>
        </div>
        {overview && (
          <div className="budget-head-actions settings-form">
            <Field label={label} className="narrow">
              {(control) => (
                <select
                  {...control}
                  value={overview.year}
                  onChange={(event) => {
                    setMessage(null);
                    showItem(null);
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
              )}
            </Field>
            {canEdit && accounts.length > 0 && (
              <button
                type="button"
                className="button button-primary"
                onClick={() => {
                  setMessage(null);
                  setDialog({ kind: "neu", round: round + 1 });
                }}
              >
                Posten hinzufügen
              </button>
            )}
          </div>
        )}
      </header>
      <ReadOnlyNote roles={roles} />

      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Budgetposten konnten nicht geladen werden.
        </p>
      )}
      {!failed && !overview && <p role="status">Wird geladen …</p>}
      {overview && accounts.length === 0 && (
        <p className="panel panel-empty">
          Es sind noch keine Konten angelegt. Budgetposten gehören zu einem Konto.{" "}
          {canEdit && <Link to={BUDGET_ACCOUNTS_PATH}>Konten anlegen</Link>}
        </p>
      )}
      {overview && all.length > 0 && (
        <FilterBar<StatusFilter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Nummer, Name, Konto, Partner oder Tag",
            onChange: setSearch,
            hits: rows.map((row) => ({
              key: row.item.id,
              title: row.item.name,
              extra: [`${row.item.account_number} ${row.item.account_name}`, row.item.partner_name]
                .filter(Boolean)
                .join(" · "),
              meta: row.item.number,
              href: itemPath(row.item.id, shownYear),
            })),
            total: rows.length,
          }}
          status={{
            label: "Status",
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { value: "alle", label: "Alle", count: all.length },
              ...(Object.keys(ITEM_STATUS_LABELS) as ItemStatus[]).map((entry) => ({
                value: entry,
                label:
                  entry === "offen"
                    ? "Offen"
                    : entry === "abgeschlossen"
                      ? "Abgeschlossen"
                      : ITEM_STATUS_LABELS[entry],
                count: all.filter((row) => row.status === entry).length,
              })),
              {
                value: "ohne",
                label: "Ohne Partner",
                count: all.filter((row) => !row.item.partner_id).length,
              },
            ],
          }}
          moreTitle="Weitere Filter"
          moreActive={moreActive}
          onReset={filtered || sortGroup.changed ? resetFilters : undefined}
          more={
            <>
              <label className="filter-field">
                Planart
                <select
                  value={planFilter}
                  onChange={(event) => setPlanFilter(event.target.value as PlanType | "")}
                >
                  <option value="">alle</option>
                  {PLAN_TYPES.map((entry) => (
                    <option key={entry} value={entry}>
                      {PLAN_TYPE_LABELS[entry]} (
                      {all.filter((row) => rowPlanType(row) === entry).length})
                    </option>
                  ))}
                </select>
              </label>
              {knownTags.length > 0 && (
                <label className="filter-field">
                  Tag
                  <select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
                    <option value="">alle</option>
                    {knownTags.map((entry) => (
                      <option key={entry.tag} value={entry.tag}>
                        {entry.tag} ({entry.items})
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {projects.length > 0 && (
                <label className="filter-field">
                  IT-Projekt
                  <select
                    value={projectFilter}
                    onChange={(event) => setProjectFilter(event.target.value)}
                  >
                    <option value="">alle</option>
                    {projects.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {monthlyCount > 0 && (
                <label className="filter-field">
                  Monatsposten
                  <select
                    value={withoutMonthly ? "ohne" : "mit"}
                    onChange={(event) => setWithoutMonthly(event.target.value === "ohne")}
                  >
                    <option value="mit">zeigen ({monthlyCount})</option>
                    <option value="ohne">ausblenden</option>
                  </select>
                </label>
              )}
            </>
          }
          extra={
            <>
              <SortGroupFields state={sortGroup} />
              {tagFilter !== "" && (
                <Link to={`${BUDGET_STATISTICS_PATH}?tag=${encodeURIComponent(tagFilter)}`}>
                  Statistik zu „{tagFilter}“
                </Link>
              )}
            </>
          }
        />
      )}
      {overview && accounts.length > 0 && (
        <div className="list-head">
          <p role="status" className="small budget-muted">
            {all.length === 0
              ? `In ${overview.year_name} läuft noch kein Budgetposten.`
              : `${filtered ? `${rows.length} von ${all.length}` : rows.length} Budgetposten · geplant ${formatEuro(sums.expected)} · Ist ${formatEuro(sums.actual)}`}
          </p>
          {rows.length > 0 && (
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
                onClick={() => void exportRows(filtered ? rows.map((row) => row.item.id) : null)}
              >
                Excel-Export
              </button>
            </span>
          )}
        </div>
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
      {overview && (all.length > 0 || paneOpen) && (
        <div
          ref={layoutRef}
          className={
            paneOpen
              ? "case-layout case-layout-table case-layout-detail"
              : "case-layout case-layout-table"
          }
          style={{ "--case-split": split } as CSSProperties}
        >
          <div className="panel case-list">
            <div className="case-scroll">
              {all.length > 0 && rows.length === 0 && (
                <p className="empty">Kein Budgetposten passt zu Suche und Filter.</p>
              )}
              {rows.length > 0 && (
                <table ref={columnsRef} className="case-table budget-items-table">
                  <caption className="visually-hidden">
                    Budgetposten im {label} {overview.year_name}
                  </caption>
                  <thead>
                    <tr>
                      {canEdit && (
                        <th scope="col" className="col-pick">
                          <input
                            type="checkbox"
                            className="check"
                            aria-label="Alle angezeigten Budgetposten auswählen"
                            checked={selection.allVisible}
                            onChange={(event) => selection.toggleVisible(event.target.checked)}
                          />
                        </th>
                      )}
                      {sortHeader("nr", "Nr.", "col-nr")}
                      {sortHeader("name", "Budgetposten")}
                      {sortHeader("konto", "Konto", "col-extra")}
                      {sortHeader("partner", "Partner", "col-extra")}
                      {sortHeader("plan", "Geplant", "col-extra betrag")}
                      {sortHeader("ist", "Ist", "col-extra betrag")}
                      <th scope="col">Status</th>
                      <th scope="col" className="col-extra betrag">
                        Vorjahr
                      </th>
                    </tr>
                  </thead>
                  {groups.map((entry) => (
                    <tbody key={entry.key}>
                      {group !== "keine" && (
                        <GroupHead
                          colSpan={columnCount}
                          title={entry.title}
                          meta={entry.sub}
                          open={groupsOpen.isOpen(entry.key)}
                          onToggle={() => groupsOpen.toggle(entry.key)}
                        />
                      )}
                      {(group !== "keine" && !groupsOpen.isOpen(entry.key) ? [] : entry.rows).map(
                        (row) => (
                          <ItemTableRow
                            key={row.item.id}
                            row={row}
                            pick={
                              canEdit
                                ? {
                                    checked: selection.has(row.item.id),
                                    onChange: (on) => selection.toggle(row.item.id, on),
                                  }
                                : undefined
                            }
                            selected={row.item.id === selectedId}
                            onOpen={() => {
                              setMessage(null);
                              showItem(row.item.id);
                            }}
                          />
                        ),
                      )}
                    </tbody>
                  ))}
                </table>
              )}
            </div>
            {canEdit && (
              <SelectionBar
                selection={selection}
                total={rows.length}
                noun={["Budgetposten", "Budgetposten"]}
              >
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => {
                    if (selection.count > INVOICE_LINES_MAX) {
                      setMessage({
                        kind: "alert",
                        text: `Du kannst höchstens ${INVOICE_LINES_MAX} Rechnungen auf einmal erfassen. Wähl bitte weniger Posten.`,
                      });
                      return;
                    }
                    navigate(quickInvoicesPath(selection.ids, shownYear));
                  }}
                >
                  Rechnungen erfassen
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => {
                    const chosen = new Set(selection.ids);
                    const partners = new Set(
                      all
                        .filter((row) => chosen.has(row.item.id))
                        .map((row) => row.item.partner_id ?? null),
                    );
                    if (partners.size !== 1 || partners.has(null)) {
                      setMessage({
                        kind: "alert",
                        text: "Eine Sammelrechnung geht nur für Posten desselben Partners. Für Belege verschiedener Partner nimm „Rechnungen erfassen“.",
                      });
                      return;
                    }
                    if (selection.count > INVOICE_LINES_MAX) {
                      setMessage({
                        kind: "alert",
                        text: `Eine Rechnung hat höchstens ${INVOICE_LINES_MAX} Positionen. Wähl bitte weniger Posten.`,
                      });
                      return;
                    }
                    openInvoice(selection.ids);
                  }}
                >
                  Sammelrechnung
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  aria-expanded={bulkOpen}
                  onClick={() => setBulkOpen(!bulkOpen)}
                >
                  Bearbeiten
                </button>
                {shownYear !== null && (
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={bulkBusy}
                    onClick={() =>
                      runBulk(
                        { ids: selection.ids, action: "abschliessen", year: shownYear },
                        `${noun(selection.count)} für ${overview.year_name} abschließen?`,
                        "{n} abschließen",
                        false,
                      )
                    }
                  >
                    Abschließen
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
            {canEdit && bulkOpen && selection.count > 0 && (
              <div
                className="actions bulk-edit"
                role="group"
                aria-label="Mehrere Budgetposten bearbeiten"
              >
                <label className="filter-field">
                  Feld
                  <select
                    value={bulkField}
                    onChange={(event) => {
                      setBulkField(event.target.value as ItemBulkField | "");
                      setBulkValue("");
                    }}
                  >
                    <option value="">bitte wählen</option>
                    <option value="account_id">Konto</option>
                    <option value="partner_id">Partner</option>
                    <option value="project_id">IT-Projekt</option>
                    <option value="active">Aktiv oder stillgelegt</option>
                    <option value="plan_type">Planart</option>
                    <option value="tag_add">Tag hinzufügen</option>
                    <option value="tag_remove">Tag entfernen</option>
                  </select>
                </label>
                {bulkField !== "" && (
                  <label className="filter-field">
                    Neuer Wert
                    <select
                      value={bulkValue}
                      onChange={(event) => setBulkValue(event.target.value)}
                    >
                      <option value="">
                        {bulkField === "project_id" ? "kein IT-Projekt" : "bitte wählen"}
                      </option>
                      {bulkField === "account_id" &&
                        accounts.map((account) => (
                          <option key={account.id} value={account.id}>
                            {account.number} {account.name}
                          </option>
                        ))}
                      {bulkField === "partner_id" &&
                        partners.map((partner) => (
                          <option key={partner.id} value={partner.id}>
                            {partner.name}
                          </option>
                        ))}
                      {bulkField === "project_id" &&
                        projects
                          .filter((project) => project.status !== "abgeschlossen")
                          .map((project) => (
                            <option key={project.id} value={project.id}>
                              {project.name}
                            </option>
                          ))}
                      {bulkField === "active" && (
                        <>
                          <option value="ja">aktiv</option>
                          <option value="nein">stillgelegt</option>
                        </>
                      )}
                      {bulkField === "plan_type" &&
                        PLAN_TYPES.map((entry) => (
                          <option key={entry} value={entry}>
                            {PLAN_TYPE_LABELS[entry]}
                          </option>
                        ))}
                      {(bulkField === "tag_add" || bulkField === "tag_remove") &&
                        knownTags.map((tag) => (
                          <option key={tag.id} value={tag.tag}>
                            {tag.tag}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                <button
                  type="button"
                  className="button button-primary"
                  disabled={
                    !bulkField || bulkBusy || (bulkField !== "project_id" && bulkValue === "")
                  }
                  onClick={() =>
                    bulkField &&
                    runBulk(
                      { ids: selection.ids, action: "setzen", field: bulkField, value: bulkValue },
                      `${noun(selection.count)} ändern?`,
                      "{n} ändern",
                      false,
                    )
                  }
                >
                  Vorschau und bestätigen
                </button>
              </div>
            )}
          </div>
          {paneOpen && (
            <SplitHandle value={split} onChange={changeSplit} container={() => layoutRef.current} />
          )}
          <div className="case-main">
            {paneOpen && (
              <>
                <BackLink className="case-back" to={BUDGET_ITEMS_PATH} onBack={() => closeView()}>
                  Alle Posten
                </BackLink>
                {view?.kind === "posten" && selectedRow && (
                  <ItemDetail
                    row={selectedRow}
                    year={overview.year}
                    yearLabel={label}
                    yearName={overview.year_name}
                    invoices={invoices}
                    canEdit={canEdit}
                    canOpenProjects={canOpenProjects}
                    onEdit={() => {
                      setMessage(null);
                      setDialog({ kind: "bearbeiten", item: selectedRow.item });
                    }}
                    onInvoice={() => openInvoice([selectedRow.item.id])}
                    onClosure={(close) => onClosure(selectedRow, close)}
                    onDeleted={() => {
                      setMessage({
                        kind: "status",
                        text: `${selectedRow.item.name} ist gelöscht.`,
                      });
                      showItem(null);
                      setRound(round + 1);
                    }}
                    onClose={closeView}
                  />
                )}
              </>
            )}
          </div>
        </div>
      )}
      {canEdit && overview && (dialog?.kind === "neu" || dialog?.kind === "bearbeiten") && (
        <ItemDialog
          key={dialog.kind === "neu" ? `neu-${dialog.round}` : `posten-${dialog.item.id}`}
          item={dialog.kind === "bearbeiten" ? dialog.item : null}
          accounts={accounts}
          contracts={contracts}
          projects={projects}
          partners={partners}
          knownTags={knownTags}
          canManageTags={roles.includes(BUDGET_MANAGER_ROLE)}
          years={yearChoices}
          defaultYear={overview.year}
          currentYear={overview.settings.current_year}
          yearLabel={label}
          notice={dialog.kind === "neu" ? dialog.notice : null}
          onSaved={onItemSaved}
          onCancel={() => setDialog(null)}
        />
      )}
      {canEdit && overview && dialog?.kind === "rechnung" && (
        <InvoiceDialog
          invoice={null}
          suggestion={dialog.suggestion}
          partners={partners}
          items={dialog.items}
          startMonth={overview.settings.start_month}
          listYear={overview.year}
          yearLabel={label}
          onSaved={onInvoiceSaved}
          onCancel={() => setDialog(null)}
        />
      )}
    </div>
  );
}

/** Zeile der Tabelle: ganz anklickbar; für Tastatur und Screenreader zählt der Name. */
function ItemTableRow({
  row,
  pick,
  selected,
  onOpen,
}: {
  row: ItemRow;
  /** Kästchen zur Mehrfachbearbeitung (nur mit Bearbeitungsrecht) */
  pick?: { checked: boolean; onChange: (on: boolean) => void };
  selected: boolean;
  onOpen: () => void;
}) {
  const { item } = row;
  // Das PDF der neuesten Rechnung mit Beleg, zum direkten Öffnen
  const pdf = (item.invoices ?? []).find((ref) => ref.has_document);
  return (
    <tr {...rowLink({ onOpen, selected: selected, className: "case-row" })}>
      {pick && (
        <td className="col-pick">
          <input
            type="checkbox"
            className="check"
            aria-label={`${item.name} auswählen`}
            checked={pick.checked}
            onChange={(event) => pick.onChange(event.target.checked)}
          />
        </td>
      )}
      <td className="col-nr mono nowrap">{item.number}</td>
      <td className="case-title-cell">
        <span className="case-meta small">
          <span className="mono">{item.number}</span> · {item.account_number} {item.account_name}
        </span>
        <button
          type="button"
          className="button-link link-title budget-row-title"
          aria-current={selected ? "true" : undefined}
          onClick={onOpen}
        >
          {item.name}
        </button>
        <span className="small budget-muted tenant-part">{runtimeText(item)}</span>
        <PlanTypePill type={rowPlanType(row)} />
        {!item.active && <span className="pill pill-neutral budget-pill">stillgelegt</span>}
      </td>
      <td className="col-extra">
        <span className="mono">{item.account_number}</span>
        <span className="small budget-muted tenant-part">{item.account_name}</span>
      </td>
      <td className="col-extra">
        {item.partner_name ?? <span className="pill pill-todo budget-pill">Partner fehlt</span>}
      </td>
      <td className="col-extra betrag">{amount(row.expected_cents)}</td>
      <td className="col-extra betrag">{formatEuro(row.actual_cents)}</td>
      <td className="nowrap budget-status-cell">
        <StatusPill status={row.status} />
        {pdf && <PdfLink invoiceId={pdf.id} number={pdf.number} small />}
        <span className="case-meta small betrag">{amount(row.expected_cents)}</span>
      </td>
      <td className="col-extra betrag budget-muted">{amount(row.previous_cents)}</td>
    </tr>
  );
}
