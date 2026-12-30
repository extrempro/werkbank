import { EmptyList } from "../../components/EmptyList";
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  ColumnResetButton,
  useColumnResize,
  type ColumnResize,
} from "../../components/ColumnResize";
import { rowLink } from "../../components/rowLink";
import { errorText, formatDateTime } from "../../api";
import { FilterBar } from "../../components/FilterBar";
import { optionLabel, SavedFilters } from "../../components/SavedFilters";
import { SelectionBar, useSelection, type Selection } from "../../components/Bulk";
import { Field } from "../../components/Field";
import { BulkDialog } from "../../components/BulkDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { useDebounced } from "../inventory/paged";
import { PersonName } from "../../components/PersonName";
import {
  GroupHead,
  groupRuns,
  listView,
  SortGroupFields,
  SortHeader,
  useClosedGroups,
  useSortGroup,
  type GroupCount,
  type GroupOption,
  type SortGroup,
  type SortOption,
} from "../../components/SortGroup";
import { AreaTag } from "./AreaTag";
import { paletteClass } from "../../palette";
import { colorsOf } from "./areaColors";
import {
  applyTicketBulk,
  exportTickets,
  exportUrl,
  fetchAreaCategories,
  fetchAssignable,
  previewTicketBulk,
  type TicketBulk,
  fetchStats,
  fetchTickets,
  PRIORITY_LABELS,
  STATUS_LABELS,
  ticketLabel,
  ticketPath,
  TICKETS_NEW_PATH,
  VIEW_LABELS,
  type Stats,
  type TicketAccess,
  type TicketItem,
  type TicketStatus,
  type View,
} from "./api";
import { useKept } from "../../router";

/** Wert in der Auswahl für „niemand“ bzw. „keine Kategorie“ (an den Server geht leer). */
const NOBODY = "-";

const VIEWS: View[] = ["open", "mine", "unassigned", "waiting", "reminder", "done", "all"];

export type TicketSort =
  | "geaendert"
  | "eingetragen"
  | "nummer"
  | "betreff"
  | "status"
  | "prioritaet"
  | "frist"
  | "zustaendig"
  | "melder";
export type TicketGroup =
  "keine" | "status" | "prioritaet" | "bereich" | "zustaendig" | "kategorie";

const TICKET_SORTS: SortOption<TicketSort>[] = [
  { key: "geaendert", label: "Geändert", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "eingetragen", label: "Eingetragen", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "nummer", label: "Nummer", up: "aufsteigend", down: "absteigend" },
  { key: "betreff", label: "Betreff", up: "A bis Z", down: "Z bis A" },
  { key: "status", label: "Status", up: "neue zuerst", down: "erledigte zuerst" },
  { key: "prioritaet", label: "Priorität", up: "niedrige zuerst", down: "hohe zuerst" },
  { key: "frist", label: "Frist", up: "früheste zuerst", down: "späteste zuerst" },
  { key: "zustaendig", label: "Zuständig", up: "A bis Z", down: "Z bis A" },
  { key: "melder", label: "Melder", up: "A bis Z", down: "Z bis A" },
];
const TICKET_GROUPS: GroupOption<TicketGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "status", label: "nach Status" },
  { key: "prioritaet", label: "nach Priorität" },
  { key: "bereich", label: "nach Bereich" },
  { key: "zustaendig", label: "nach Zuständig" },
  { key: "kategorie", label: "nach Kategorie" },
];
const TICKET_GROUP_OF: Record<Exclude<TicketGroup, "keine">, (row: TicketItem) => string> = {
  status: (row) => row.status,
  prioritaet: (row) => row.priority,
  bereich: (row) => String(row.area.id),
  zustaendig: (row) => row.assignee_oid ?? "",
  kategorie: (row) => row.category,
};

/** Gruppierung der Ticketliste, wie sie der Server liefert; ohne Gruppierung `null`. */
export interface TicketGrouping {
  group: Exclude<TicketGroup, "keine">;
  counts: GroupCount[];
}

function groupTitle(grouping: TicketGrouping, key: string, sample: TicketItem | undefined): string {
  switch (grouping.group) {
    case "status":
      return STATUS_LABELS[key as TicketStatus] ?? key;
    case "prioritaet":
      return PRIORITY_LABELS[key as keyof typeof PRIORITY_LABELS] ?? key;
    case "bereich":
      return sample?.area.name || "ohne Bereich";
    case "zustaendig":
      return key ? sample?.assignee_name || "Unbekannt" : "ohne Zuständige";
    case "kategorie":
      return key || "ohne Kategorie";
  }
}

/** Darstellung des Status: Text immer dabei, Farbe nur zusätzlich. */
export const STATUS_PILLS: Record<TicketStatus, string> = {
  new: "pill pill-info",
  in_progress: "pill pill-todo",
  waiting: "pill pill-neutral",
  reminder: "pill pill-neutral",
  solved: "pill pill-ok",
  closed: "pill pill-neutral",
  merged: "pill pill-neutral",
};

/** Ansicht aus der Adresszeile, z. B. `/tickets?ansicht=mine` (von der Übersicht). */
export function viewFromUrl(search = window.location.search): View {
  const value = new URLSearchParams(search).get("ansicht");
  return VIEWS.find((v) => v === value) ?? "open";
}

export function TicketsPage({ access }: { access: TicketAccess }) {
  const [view, setView] = useState<View>(() => viewFromUrl());
  const [area, setArea] = useState<number | null>(null);
  const [search, setSearch] = useKept("suche");
  const query = useDebounced(search);
  const sortGroup = useSortGroup<TicketSort, TicketGroup>({
    storageKey: "werkbank-tickets-ansicht",
    sorts: TICKET_SORTS,
    groups:
      access.areas.length > 1 ? TICKET_GROUPS : TICKET_GROUPS.filter((g) => g.key !== "bereich"),
    sort: { key: "geaendert", up: false },
    group: "keine",
  });
  const listing = listView(sortGroup);
  // Ergebnis mit der Auswahl, für die es gilt; eine andere Auswahl zählt als „lädt“
  const key = `${view}|${area ?? ""}|${query}|${listing.sort}|${listing.group}`;
  const [result, setResult] = useState<{
    key: string;
    items: TicketItem[];
    total: number;
    hasMore: boolean;
    numbers: number[];
    groups: GroupCount[];
  } | null>(null);
  const [round, setRound] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  // Mehrfachbearbeitung: Feld und neuer Wert, Personen und Kategorien für die Auswahl
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkField, setBulkField] = useState<TicketBulk["field"] | "">("");
  const [bulkValue, setBulkValue] = useState("");
  const [people, setPeople] = useState<{ oid: string; name: string }[]>([]);
  const [categories, setCategories] = useState<{ id: number; label: string }[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const current = result && result.key === key ? result : null;
  const items = current ? current.items : null;
  const total = current ? current.total : 0;
  const hasMore = current ? current.hasMore : false;
  const [loadingMore, setLoadingMore] = useState(false);
  const [counts, setCounts] = useState<Stats | null>(null);
  const canCreate = access.areas.some((a) => a.role === "edit" || a.role === "admin");
  // Mehrfachbearbeitung, wer in einem Bereich bearbeiten darf
  const canBulk = canCreate;
  // Export nur für die Bereichsverwaltung, nur aus deren Bereichen
  const adminAreas = access.areas.filter((a) => a.role === "admin");
  const canExport =
    adminAreas.length > 0 && (area === null || adminAreas.some((a) => a.id === area));

  useEffect(() => {
    let active = true;
    fetchTickets({ view, area, q: query, offset: 0, view_: listing }).then(
      (page) => {
        if (active) {
          setFailed(null);
          setResult({
            key,
            items: page.items,
            total: page.total,
            hasMore: page.has_more,
            numbers: page.numbers ?? page.items.map((item) => item.number),
            groups: page.groups ?? [],
          });
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Tickets konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
    // `key` fasst Auswahl, Suche, Sortierung und Gruppe zusammen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, round]);

  // Zahlen der Schnellfilter, je gewähltem Bereich
  useEffect(() => {
    let active = true;
    fetchStats(area).then(
      (stats) => active && setCounts(stats),
      () => active && setCounts(null),
    );
    return () => {
      active = false;
    };
  }, [area]);

  const loadMore = () => {
    if (!current) {
      return;
    }
    setLoadingMore(true);
    fetchTickets({ view, area, q: query, offset: current.items.length, view_: listing })
      .then((page) => {
        setResult({
          ...current,
          items: [...current.items, ...page.items],
          hasMore: page.has_more,
        });
      })
      .catch((problem: unknown) =>
        setFailed(errorText(problem, "Weitere Tickets konnten nicht geladen werden.")),
      )
      .finally(() => setLoadingMore(false));
  };

  const visibleNumbers = (items ?? []).map((ticket) => ticket.number);
  const selection = useSelection(visibleNumbers, current?.numbers ?? visibleNumbers);
  const noun = (count: number) => `${count} ${count === 1 ? "Ticket" : "Tickets"}`;
  const openBulk = () => {
    setBulkOpen(true);
    if (people.length === 0) {
      fetchAssignable().then(setPeople, () => setPeople([]));
    }
    if (categories.length === 0) {
      const editable = access.areas.filter((a) => a.role === "edit" || a.role === "admin");
      Promise.all(
        editable.map((a) =>
          fetchAreaCategories(a.id).then((list) =>
            list
              .filter((entry) => entry.active)
              .map((entry) => ({
                id: entry.id,
                label: editable.length > 1 ? `${entry.name} (${a.name})` : entry.name,
              })),
          ),
        ),
      ).then(
        (lists) => setCategories(lists.flat()),
        () => setCategories([]),
      );
    }
  };
  const closeBulk = () => {
    setBulkOpen(false);
    setBulkField("");
    setBulkValue("");
  };
  const filtered = view !== "open" || area !== null || search.trim() !== "" || sortGroup.changed;
  const showArea = access.areas.length > 1;
  const columnWidths = useTicketColumns(items ?? [], showArea);
  const colors = colorsOf(access.areas);
  // Zahlen der Schnellfilter direkt in der Auswahl
  const counted: Partial<Record<View, number>> = counts
    ? { open: counts.open, mine: counts.mine, unassigned: counts.unassigned }
    : {};
  const viewLabel = (id: View) =>
    counted[id] === undefined ? VIEW_LABELS[id] : `${VIEW_LABELS[id]} · ${counted[id]}`;

  const resetFilters = filtered
    ? () => {
        setView("open");
        setArea(null);
        setSearch("");
        sortGroup.reset();
      }
    : undefined;

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">Tickets</p>
          <h1>Alle Tickets</h1>
          <p className="page-sub">
            Tickets aus deinen Bereichen
            <InfoTip term="tickets.bereich" />
          </p>
        </div>
        <div className="actions">
          {canExport && (
            <a
              className="button button-secondary"
              href={exportUrl(view, area, query)}
              download
              aria-describedby={adminAreas.length < access.areas.length ? "export-hint" : undefined}
            >
              Als Excel exportieren
            </a>
          )}
          {canCreate && (
            <Link className="button button-primary" to={TICKETS_NEW_PATH}>
              Neues Ticket
            </Link>
          )}
        </div>
      </header>
      {canExport && adminAreas.length < access.areas.length && (
        <p className="small" id="export-hint">
          Der Export enthält nur Tickets aus Bereichen, die du verwaltest.
          <InfoTip term="tickets.export" />
        </p>
      )}

      <section className="panel" aria-labelledby="tickets-liste">
        <div className="panel-head">
          <h2 id="tickets-liste">Tickets</h2>
        </div>
        {showArea && (
          <p className="ticket-quick-legend">
            <span>Bereiche:</span>
            {access.areas.map((a) => (
              <AreaTag key={a.id} name={a.name} color={a.color} />
            ))}
          </p>
        )}
        <FilterBar
          plain
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Nr., Betreff oder Melder …",
            onChange: setSearch,
            hits: (items ?? []).map((ticket) => ({
              key: ticket.number,
              title: ticket.subject,
              extra: `${STATUS_LABELS[ticket.status]} · ${ticket.area.name}`,
              meta: ticketLabel(ticket.number),
              href: ticketPath(ticket.number),
            })),
            total: items?.length ?? 0,
          }}
          status={{
            label: "Auswahl",
            value: view,
            onChange: setView,
            options: VIEWS.map((id) => ({ value: id, label: viewLabel(id) })),
          }}
          more={
            showArea ? (
              <label className="filter-field">
                Bereich
                <select
                  value={area ?? ""}
                  onChange={(event) =>
                    setArea(event.target.value ? Number(event.target.value) : null)
                  }
                >
                  <option value="">Alle Bereiche</option>
                  {access.areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : undefined
          }
          moreActive={area !== null ? 1 : 0}
          extra={<SortGroupFields state={sortGroup} />}
          saved={
            <SavedFilters
              list="tickets"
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
                  key: "auswahl",
                  label: "Auswahl",
                  value: view,
                  standard: "open",
                  set: (value) => setView(value as View),
                  text: optionLabel(VIEWS.map((id) => ({ value: id, label: VIEW_LABELS[id] }))),
                },
                {
                  key: "bereich",
                  label: "Bereich",
                  value: area === null ? "" : String(area),
                  standard: "",
                  set: (value) => setArea(value ? Number(value) : null),
                  text: (value) =>
                    access.areas.find((entry) => String(entry.id) === value)?.name ?? null,
                },
              ]}
            />
          }
          onReset={resetFilters}
        />
        {failed && (
          <p role="alert" className="hint-box hint-bad">
            {failed}
          </p>
        )}
        {!failed && !items && (
          <p role="status" className="detail-body">
            Wird geladen …
          </p>
        )}
        {items && items.length === 0 && (
          <div className="detail-body">
            <EmptyList noun="Tickets" emptyText="Keine offenen Tickets." onReset={resetFilters} />
          </div>
        )}
        {items && (
          <div className="list-head detail-body">
            <p className="small" role="status">
              {items.length === 0 ? "" : `${items.length} von ${total} Tickets`}
            </p>
            {items.length > 0 && (
              <span className="list-head-actions">
                <ColumnResetButton state={columnWidths.state} />
                {canBulk && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => selection.toggleVisible(!selection.allVisible)}
                  >
                    {selection.allVisible
                      ? "Auswahl der angezeigten aufheben"
                      : "Angezeigte wählen"}
                  </button>
                )}
              </span>
            )}
          </div>
        )}
        {items && items.length > 0 && (
          <TicketTable
            columnWidths={columnWidths}
            items={items}
            showArea={showArea}
            colors={colors}
            meOid={access.oid}
            selection={canBulk ? selection : undefined}
            sortGroup={sortGroup}
            grouping={
              sortGroup.group === "keine" || !current
                ? undefined
                : { group: sortGroup.group, counts: current.groups }
            }
          />
        )}
        {canBulk && (
          <SelectionBar selection={selection} total={total} noun={["Ticket", "Tickets"]}>
            <button type="button" className="button button-secondary" onClick={openBulk}>
              Bearbeiten
            </button>
            {canExport && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() =>
                  void exportTickets(selection.ids).catch((problem: unknown) =>
                    setMessage({
                      kind: "alert",
                      text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
                    }),
                  )
                }
              >
                Auswahl exportieren
              </button>
            )}
          </SelectionBar>
        )}
        {canBulk && bulkOpen && selection.count > 0 && (
          <BulkDialog<TicketBulk>
            title={`${noun(selection.count)} bearbeiten`}
            sub="Ein Feld auf einmal."
            dirty={bulkField !== ""}
            body={
              bulkField === "" || bulkValue === ""
                ? null
                : {
                    numbers: selection.ids,
                    field: bulkField,
                    value: bulkValue === NOBODY ? "" : bulkValue,
                  }
            }
            preview={previewTicketBulk}
            apply={applyTicketBulk}
            noun={noun}
            action="{n} ändern"
            verb="geändert"
            onClose={closeBulk}
            onDone={() => {
              selection.clear();
              closeBulk();
              setRound((value) => value + 1);
            }}
            onMessage={setMessage}
            onExport={
              canExport
                ? () =>
                    void exportTickets(selection.ids).catch((problem: unknown) =>
                      setMessage({
                        kind: "alert",
                        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
                      }),
                    )
                : undefined
            }
            failText="Die Tickets ließen sich nicht ändern."
          >
            <Field label="Feld">
              {(control) => (
                <select
                  {...control}
                  value={bulkField}
                  onChange={(event) => {
                    setBulkField(event.target.value as TicketBulk["field"] | "");
                    setBulkValue("");
                  }}
                >
                  <option value="">bitte wählen</option>
                  <option value="status">Status</option>
                  <option value="assignee">Zuständig</option>
                  <option value="priority">Priorität</option>
                  <option value="category">Kategorie</option>
                </select>
              )}
            </Field>
            {bulkField !== "" && (
              <Field label="Neuer Wert">
                {(control) => (
                  <select
                    {...control}
                    value={bulkValue}
                    onChange={(event) => setBulkValue(event.target.value)}
                  >
                    <option value="">bitte wählen</option>
                    {bulkField === "status" &&
                      (["in_progress", "waiting", "solved", "closed"] as TicketStatus[]).map(
                        (key) => (
                          <option key={key} value={key}>
                            {STATUS_LABELS[key]}
                          </option>
                        ),
                      )}
                    {bulkField === "priority" &&
                      (Object.keys(PRIORITY_LABELS) as (keyof typeof PRIORITY_LABELS)[]).map(
                        (key) => (
                          <option key={key} value={key}>
                            {PRIORITY_LABELS[key]}
                          </option>
                        ),
                      )}
                    {bulkField === "assignee" && (
                      <>
                        <option value="ich">Mir zuweisen</option>
                        <option value={NOBODY}>Niemand</option>
                        {people
                          .filter((person) => person.oid !== access.oid)
                          .map((person) => (
                            <option key={person.oid} value={person.oid}>
                              {person.name}
                            </option>
                          ))}
                      </>
                    )}
                    {bulkField === "category" && (
                      <>
                        <option value={NOBODY}>keine Kategorie</option>
                        {categories.map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.label}
                          </option>
                        ))}
                      </>
                    )}
                  </select>
                )}
              </Field>
            )}
            <p className="form-effect">Die Melder bekommen dazu keine Mail.</p>
          </BulkDialog>
        )}
        <Feedback message={message} onClose={() => setMessage(null)} />
        {hasMore && (
          <p className="detail-body">
            <button type="button" className="button" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? "Wird geladen …" : "Weitere anzeigen"}
            </button>
          </p>
        )}
      </section>
    </div>
  );
}

/**
 * Tabelle der Tickets; Kategorie und Frist nur, wenn ein Ticket sie hat. Mit `colors` steht
 * am Zeilenanfang ein Streifen in der Farbe des Bereichs, mit `meOid` sind eigene Tickets
 * hervorgehoben („Du“, fetter Betreff, getönte Zeile).
 */
interface TicketColumns {
  ref: RefObject<HTMLTableElement | null>;
  state: ColumnResize;
}

function ticketColumnFlags(items: readonly TicketItem[]) {
  return {
    showCategory: items.some((t) => t.category),
    showDue: items.some((t) => t.sla_solution_due),
  };
}

/** Spaltenbreiten der Ticketliste, je nach gezeigten Spalten gemerkt. */
function useTicketColumns(items: readonly TicketItem[], showArea: boolean): TicketColumns {
  const { showCategory, showDue } = ticketColumnFlags(items);
  const ref = useRef<HTMLTableElement>(null);
  const state = useColumnResize(
    ref,
    `tickets${showArea ? "-bereich" : ""}${showCategory ? "-kategorie" : ""}${showDue ? "-frist" : ""}`,
  );
  return { ref, state };
}

export function TicketTable({
  items,
  showArea,
  colors,
  meOid,
  selection,
  sortGroup,
  grouping,
  columnWidths,
}: {
  items: TicketItem[];
  showArea: boolean;
  colors?: Record<number, string>;
  meOid?: string;
  /** Mehrfachauswahl per Kästchen (nur, wer bearbeiten darf) */
  selection?: Selection;
  /** Sortierende Spaltenköpfe (Liste „Tickets“) */
  sortGroup?: SortGroup<TicketSort, TicketGroup>;
  /** Gruppen wie vom Server geliefert */
  grouping?: TicketGrouping;
  /** Spaltenbreiten aus der Seite (Knopf zum Zurücksetzen in der Zeile mit der Trefferzahl) */
  columnWidths?: TicketColumns;
}) {
  const { showCategory, showDue } = ticketColumnFlags(items);
  const groupsOpen = useClosedGroups(grouping?.group ?? "keine");
  const counts = new Map((grouping?.counts ?? []).map((entry) => [entry.key, entry.count]));
  const columnCount =
    (selection ? 1 : 0) + 6 + (showArea ? 1 : 0) + (showCategory ? 1 : 0) + (showDue ? 1 : 0);
  const sortOption = sortGroup?.sorts.find((option) => option.key === sortGroup.sort.key);
  const caption = sortOption
    ? `Tickets, sortiert nach ${sortOption.label}, ${sortGroup?.sort.up ? sortOption.up : sortOption.down}`
    : "Tickets, zuletzt geändert zuerst";
  const own = useTicketColumns(items, showArea);
  const { ref: columnsRef, state: columns } = columnWidths ?? own;
  return (
    <>
      {!columnWidths && <ColumnResetButton state={columns} />}
      <div
        className="table-wrap table-sticky card-wrap"
        tabIndex={0}
        role="region"
        aria-label="Ticketliste"
      >
        <table ref={columnsRef} className="table-cards ticket-table">
          <caption className="visually-hidden">{caption}</caption>
          <thead>
            <tr>
              {selection && (
                <th scope="col" className="col-pick">
                  <input
                    type="checkbox"
                    className="check"
                    aria-label="Alle angezeigten Tickets auswählen"
                    checked={selection.allVisible}
                    onChange={(event) => selection.toggleVisible(event.target.checked)}
                  />
                </th>
              )}
              <Head sortGroup={sortGroup} sortKey="betreff">
                Ticket
              </Head>
              <Head sortGroup={sortGroup} sortKey="status">
                Status
              </Head>
              {showArea && <th scope="col">Bereich</th>}
              {showCategory && <th scope="col">Kategorie</th>}
              <Head sortGroup={sortGroup} sortKey="prioritaet">
                Priorität
              </Head>
              {showDue && (
                <Head sortGroup={sortGroup} sortKey="frist">
                  Frist
                </Head>
              )}
              <Head sortGroup={sortGroup} sortKey="zustaendig">
                Zuständig
              </Head>
              <Head sortGroup={sortGroup} sortKey="melder">
                Melder
              </Head>
              <Head sortGroup={sortGroup} sortKey="geaendert">
                Geändert
              </Head>
            </tr>
          </thead>
          {groupRuns(items, grouping ? TICKET_GROUP_OF[grouping.group] : null).map((run) => {
            const open = groupsOpen.isOpen(run.key);
            return (
              <tbody key={run.key || "ohne"}>
                {grouping && (
                  <GroupHead
                    colSpan={columnCount}
                    title={groupTitle(grouping, run.key, run.rows[0])}
                    meta={ticketCount(counts.get(run.key) ?? run.rows.length)}
                    open={open}
                    onToggle={() => groupsOpen.toggle(run.key)}
                  />
                )}
                {open &&
                  run.rows.map((ticket) => {
                    const mine = Boolean(meOid) && ticket.assignee_oid === meOid;
                    const classes = [
                      colors ? paletteClass(colors[ticket.area.id]) : "",
                      mine ? "ticket-row-mine" : "",
                    ]
                      .filter(Boolean)
                      .join(" ");
                    return (
                      <tr
                        key={ticket.number}
                        {...rowLink({ href: ticketPath(ticket.number), className: classes })}
                      >
                        {selection && (
                          <td className="col-pick">
                            <input
                              type="checkbox"
                              className="check"
                              aria-label={`${ticketLabel(ticket.number)} auswählen`}
                              checked={selection.has(ticket.number)}
                              onChange={(event) =>
                                selection.toggle(ticket.number, event.target.checked)
                              }
                            />
                          </td>
                        )}
                        <th scope="row">
                          <Link to={ticketPath(ticket.number)}>
                            <span className="mono">{ticketLabel(ticket.number)}</span>{" "}
                            {ticket.subject}
                          </Link>
                        </th>
                        <td data-label="Status">
                          <span className={STATUS_PILLS[ticket.status]}>
                            {STATUS_LABELS[ticket.status]}
                          </span>
                          {ticket.status === "reminder" && ticket.reminder_at && (
                            <span className="small"> bis {formatDateTime(ticket.reminder_at)}</span>
                          )}
                        </td>
                        {showArea && (
                          <td data-label="Bereich">
                            {colors ? (
                              <AreaTag name={ticket.area.name} color={colors[ticket.area.id]} />
                            ) : (
                              ticket.area.name
                            )}
                          </td>
                        )}
                        {showCategory && <td data-label="Kategorie">{ticket.category || "–"}</td>}
                        <td data-label="Priorität">{PRIORITY_LABELS[ticket.priority]}</td>
                        {showDue && (
                          <td className="nowrap" data-label="Frist">
                            {ticket.sla_solution_due
                              ? formatDateTime(ticket.sla_solution_due)
                              : "–"}
                            {ticket.sla_overdue && (
                              <span className="pill pill-bad">überfällig</span>
                            )}
                          </td>
                        )}
                        <td data-label="Zuständig">
                          {mine && <span className="badge-du">Du</span>}
                          {ticket.assignee_oid ? (
                            <PersonName
                              oid={ticket.assignee_oid}
                              name={ticket.assignee_name || "Unbekannt"}
                              link={false}
                            />
                          ) : (
                            "–"
                          )}
                        </td>
                        <td data-label="Melder">
                          {ticket.reporter_name ? (
                            <PersonName name={ticket.reporter_name} external />
                          ) : (
                            "–"
                          )}
                        </td>
                        <td className="nowrap" data-label="Geändert">
                          {formatDateTime(ticket.updated_at)}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            );
          })}
        </table>
      </div>
    </>
  );
}

function ticketCount(count: number): string {
  return count === 1 ? "1 Ticket" : `${count} Tickets`;
}

/** Spaltenkopf: sortierend in der Liste „Tickets“, sonst einfach. */
function Head({
  sortGroup,
  sortKey,
  children,
}: {
  sortGroup?: SortGroup<TicketSort, TicketGroup>;
  sortKey: TicketSort;
  children: string;
}) {
  if (!sortGroup) {
    return <th scope="col">{children}</th>;
  }
  return (
    <SortHeader state={sortGroup} sortKey={sortKey}>
      {children}
    </SortHeader>
  );
}
