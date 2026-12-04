import { useEffect, useRef, useState } from "react";
import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
import { rowLink } from "../../components/rowLink";
import { errorText, formatDateTime } from "../../api";
import { FilterBar } from "../../components/FilterBar";
import {
  BULK_QUEUED,
  BulkSummary,
  SelectionBar,
  useSelection,
  type Selection,
} from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { useDebounced } from "../inventory/paged";
import { PersonName } from "../../components/PersonName";
import { AreaTag } from "./AreaTag";
import { areaColorClass, colorsOf } from "./areaColors";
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

/** Wert in der Auswahl für „niemand“ bzw. „keine Kategorie“ (an den Server geht leer). */
const NOBODY = "-";

const VIEWS: View[] = ["open", "mine", "unassigned", "waiting", "reminder", "done", "all"];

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
  const [search, setSearch] = useState("");
  const query = useDebounced(search);
  // Ergebnis mit der Auswahl, für die es gilt; eine andere Auswahl zählt als „lädt“
  const key = `${view}|${area ?? ""}|${query}`;
  const [result, setResult] = useState<{
    key: string;
    items: TicketItem[];
    total: number;
    hasMore: boolean;
    numbers: number[];
  } | null>(null);
  const [round, setRound] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();
  // Mehrfachbearbeitung: Feld und neuer Wert, Personen und Kategorien für die Auswahl
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkField, setBulkField] = useState<TicketBulk["field"] | "">("");
  const [bulkValue, setBulkValue] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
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
    fetchTickets({ view, area, q: query, offset: 0 }).then(
      (page) => {
        if (active) {
          setFailed(null);
          setResult({
            key: `${view}|${area ?? ""}|${query}`,
            items: page.items,
            total: page.total,
            hasMore: page.has_more,
            numbers: page.numbers ?? page.items.map((item) => item.number),
          });
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Tickets konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [view, area, query, round]);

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
    fetchTickets({ view, area, q: query, offset: current.items.length })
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
    setBulkOpen(!bulkOpen);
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
  const runBulk = (body: TicketBulk) => {
    setBulkBusy(true);
    previewTicketBulk(body)
      .then((preview) =>
        ask(
          {
            title: `${noun(body.numbers.length)} ändern?`,
            action: preview.affected === 0 ? "Schließen" : `${noun(preview.affected)} ändern`,
            text: (
              <>
                <BulkSummary preview={preview} />
                <p className="small">Die Melder bekommen dazu keine Mail.</p>
                {canExport && (
                  <p>
                    <button
                      type="button"
                      className="button-link"
                      onClick={() => void exportTickets(body.numbers)}
                    >
                      Ganze Liste als Excel
                    </button>
                  </p>
                )}
              </>
            ),
          },
          () =>
            preview.affected === 0
              ? undefined
              : applyTicketBulk(body).then(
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
                      text: `${noun(done.affected)} geändert${skipped}.`,
                    });
                    setRound((value) => value + 1);
                  },
                  (problem: unknown) =>
                    setMessage({
                      kind: "alert",
                      text: errorText(problem, "Die Tickets ließen sich nicht ändern."),
                    }),
                ),
        ),
      )
      .catch((problem: unknown) =>
        setMessage({ kind: "alert", text: errorText(problem, "Die Vorschau ist fehlgeschlagen.") }),
      )
      .finally(() => setBulkBusy(false));
  };
  const filtered = view !== "open" || area !== null || search.trim() !== "";
  const showArea = access.areas.length > 1;
  const colors = colorsOf(access.areas);
  // Zahlen der Schnellfilter direkt in der Auswahl
  const counted: Partial<Record<View, number>> = counts
    ? { open: counts.open, mine: counts.mine, unassigned: counts.unassigned }
    : {};
  const viewLabel = (id: View) =>
    counted[id] === undefined ? VIEW_LABELS[id] : `${VIEW_LABELS[id]} · ${counted[id]}`;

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
          onReset={
            filtered
              ? () => {
                  setView("open");
                  setArea(null);
                  setSearch("");
                }
              : undefined
          }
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
        {items && (
          <div className="list-head detail-body">
            <p className="small" role="status">
              {items.length === 0
                ? "Keine Tickets für diese Auswahl."
                : `${items.length} von ${total} Tickets`}
            </p>
            {canBulk && items.length > 0 && (
              <span className="list-head-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => selection.toggleVisible(!selection.allVisible)}
                >
                  {selection.allVisible ? "Auswahl der angezeigten aufheben" : "Angezeigte wählen"}
                </button>
              </span>
            )}
          </div>
        )}
        {items && items.length > 0 && (
          <TicketTable
            items={items}
            showArea={showArea}
            colors={colors}
            meOid={access.oid}
            selection={canBulk ? selection : undefined}
          />
        )}
        {canBulk && (
          <SelectionBar selection={selection} total={total} noun={["Ticket", "Tickets"]}>
            <button
              type="button"
              className="button button-secondary"
              aria-expanded={bulkOpen}
              onClick={openBulk}
            >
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
          <div className="actions bulk-edit" role="group" aria-label="Mehrere Tickets bearbeiten">
            <label className="filter-field">
              Feld
              <select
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
            </label>
            {bulkField !== "" && (
              <label className="filter-field">
                Neuer Wert
                <select value={bulkValue} onChange={(event) => setBulkValue(event.target.value)}>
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
              </label>
            )}
            <button
              type="button"
              className="button button-primary"
              disabled={!bulkField || bulkValue === "" || bulkBusy}
              onClick={() =>
                bulkField &&
                runBulk({
                  numbers: selection.ids,
                  field: bulkField,
                  value: bulkValue === NOBODY ? "" : bulkValue,
                })
              }
            >
              Vorschau und bestätigen
            </button>
          </div>
        )}
        {confirmDialog}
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
export function TicketTable({
  items,
  showArea,
  colors,
  meOid,
  selection,
}: {
  items: TicketItem[];
  showArea: boolean;
  colors?: Record<number, string>;
  meOid?: string;
  /** Mehrfachauswahl per Kästchen (nur, wer bearbeiten darf) */
  selection?: Selection;
}) {
  const showCategory = items.some((t) => t.category);
  const showDue = items.some((t) => t.sla_solution_due);
  const columnsRef = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(
    columnsRef,
    `tickets${showArea ? "-bereich" : ""}${showCategory ? "-kategorie" : ""}${showDue ? "-frist" : ""}`,
  );
  return (
    <>
      <ColumnResetButton state={columns} />
      <div
        className="table-wrap table-sticky card-wrap"
        tabIndex={0}
        role="region"
        aria-label="Ticketliste"
      >
        <table ref={columnsRef} className="table-cards ticket-table">
          <caption className="visually-hidden">Tickets, zuletzt geändert zuerst</caption>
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
              <th scope="col">Ticket</th>
              <th scope="col">Status</th>
              {showArea && <th scope="col">Bereich</th>}
              {showCategory && <th scope="col">Kategorie</th>}
              <th scope="col">Priorität</th>
              {showDue && <th scope="col">Frist</th>}
              <th scope="col">Zuständig</th>
              <th scope="col">Melder</th>
              <th scope="col">Geändert</th>
            </tr>
          </thead>
          <tbody>
            {items.map((ticket) => {
              const mine = Boolean(meOid) && ticket.assignee_oid === meOid;
              const classes = [
                colors ? areaColorClass(colors[ticket.area.id]) : "",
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
                        onChange={(event) => selection.toggle(ticket.number, event.target.checked)}
                      />
                    </td>
                  )}
                  <th scope="row">
                    <Link to={ticketPath(ticket.number)}>
                      <span className="mono">{ticketLabel(ticket.number)}</span> {ticket.subject}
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
                      {ticket.sla_solution_due ? formatDateTime(ticket.sla_solution_due) : "–"}
                      {ticket.sla_overdue && <span className="pill pill-bad">überfällig</span>}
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
        </table>
      </div>
    </>
  );
}
