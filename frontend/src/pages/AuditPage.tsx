import { EmptyList } from "../components/EmptyList";
import { Field } from "../components/Field";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Loading } from "../components/Loading";
import { PersonName } from "../components/PersonName";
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
  type ListView,
  type SortOption,
} from "../components/SortGroup";
import {
  ApiError,
  auditQuery,
  fetchAudit,
  formatDateTime,
  type AuditEntry,
  type AuditFilter,
} from "../api";

const EMPTY_FILTER: AuditFilter = { module: "", action: "", since: "", until: "" };
const MODULES = [
  { value: "", label: "Alle" },
  { value: "kern", label: "Anmeldung" },
  { value: "verwaltung", label: "Verwaltung" },
  { value: "m365_config", label: "M365-Konfiguration" },
  { value: "evergreen", label: "M365-Neuerungen" },
  { value: "tenant", label: "M365-Tenant" },
  { value: "lizenzen", label: "Lizenzverwaltung" },
  { value: "geraete", label: "Gerätezuordnung" },
  { value: "bestand", label: "IT-Bestand" },
  { value: "software", label: "Software" },
  { value: "tickets", label: "Tickets" },
  { value: "monitoring", label: "IT-Monitoring" },
  { value: "doku", label: "Dokumentation" },
  { value: "budget", label: "IT-Budget" },
  { value: "projekte", label: "IT-Projekte" },
  { value: "tools", label: "IT-Tools" },
  { value: "rueckmeldungen", label: "Rückmeldungen" },
];
const MODULE_LABEL = new Map(
  MODULES.filter((module) => module.value).map((m) => [m.value, m.label]),
);

/** Name des Moduls für die Anzeige, unbekannte Kürzel bleiben stehen. */
export function moduleLabel(module: string): string {
  return MODULE_LABEL.get(module) ?? module;
}

type AuditSort = "zeitpunkt" | "person" | "modul" | "aktion" | "ergebnis";
type AuditGroup = "keine" | "modul" | "person" | "ergebnis";

const AUDIT_SORTS: SortOption<AuditSort>[] = [
  { key: "zeitpunkt", label: "Zeitpunkt", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "person", label: "Person", up: "A bis Z", down: "Z bis A" },
  { key: "modul", label: "Modul", up: "A bis Z", down: "Z bis A" },
  { key: "aktion", label: "Aktion", up: "A bis Z", down: "Z bis A" },
  { key: "ergebnis", label: "Ergebnis", up: "A bis Z", down: "Z bis A" },
];
const AUDIT_GROUPS: GroupOption<AuditGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "modul", label: "nach Modul" },
  { key: "person", label: "nach Person" },
  { key: "ergebnis", label: "nach Ergebnis" },
];
const AUDIT_GROUP_OF: Record<Exclude<AuditGroup, "keine">, (entry: AuditEntry) => string> = {
  modul: (entry) => entry.module,
  person: (entry) => entry.user ?? "",
  ergebnis: (entry) => entry.result,
};
const AUDIT_GROUP_EMPTY: Record<Exclude<AuditGroup, "keine">, string> = {
  modul: "ohne Modul",
  person: "ohne Person",
  ergebnis: "ohne Ergebnis",
};

function entryCount(count: number): string {
  return count === 1 ? "1 Eintrag" : `${count} Einträge`;
}

function describeValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    // Listen mit Leerzeichen, damit sie umbrechen (vorher eine lange Zeile ohne Lücke)
    return value.map(describeValue).join(", ");
  }
  if (value === true) {
    return "ja";
  }
  if (value === false) {
    return "nein";
  }
  return JSON.stringify(value);
}

/** Details lesbar: „Schlüssel: Wert“ je Zeile, Listen durch Komma getrennt. */
export function describeDetails(details: AuditEntry["details"]): string {
  if (!details) {
    return "";
  }
  return Object.entries(details)
    .map(([key, value]) => `${key}: ${describeValue(value)}`)
    .join("; ");
}

const DETAILS_SHORT = 120;

/** Aktion wie „anmeldung.erfolgreich“: Umbruch nur nach einem Punkt, nie mitten im Wort. */
function ActionName({ action }: { action: string }) {
  const parts = action.split(".");
  return (
    <span className="audit-action-name">
      {parts.map((part, index) => (
        <span key={index}>
          {part}
          {index < parts.length - 1 && (
            <>
              .<wbr />
            </>
          )}
        </span>
      ))}
    </span>
  );
}

function Details({ text }: { text: string }) {
  if (text.length <= DETAILS_SHORT) {
    return <>{text}</>;
  }
  return (
    <details className="inline-details audit-details">
      <summary>{text.slice(0, DETAILS_SHORT).trimEnd()} …</summary>
      <p>{text}</p>
    </details>
  );
}

export function AuditPage() {
  const [draft, setDraft] = useState<AuditFilter>(EMPTY_FILTER);
  const [filter, setFilter] = useState<AuditFilter>(EMPTY_FILTER);
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "forbidden" | "stepup" | "error">(
    "loading",
  );
  const [groups, setGroups] = useState<GroupCount[]>([]);
  // Für welche Sortierung und Gruppe die geladenen Einträge gelten
  const [loadedView, setLoadedView] = useState("");
  const sortGroup = useSortGroup<AuditSort, AuditGroup>({
    storageKey: "werkbank-audit-ansicht",
    sorts: AUDIT_SORTS,
    groups: AUDIT_GROUPS,
    sort: { key: "zeitpunkt", up: false },
    group: "keine",
  });
  const view = listView(sortGroup);
  const groupsOpen = useClosedGroups(sortGroup.group);
  const viewKey = `${view.sort}|${view.group}`;
  // Gruppenköpfe erst, wenn die Einträge in der neuen Reihenfolge da sind
  const groupKey =
    sortGroup.group === "keine" || loadedView !== viewKey ? null : AUDIT_GROUP_OF[sortGroup.group];
  const groupCounts = new Map(groups.map((group) => [group.key, group.count]));
  const sortOption = AUDIT_SORTS.find((option) => option.key === sortGroup.sort.key);

  const load = useCallback((current: AuditFilter, offset: number, listing: ListView) => {
    fetchAudit(current, offset, listing)
      .then((page) => {
        setEntries((previous) => (offset === 0 ? page.entries : [...previous, ...page.entries]));
        if (offset === 0) {
          setGroups(page.groups ?? []);
          setLoadedView(`${listing.sort}|${listing.group}`);
        }
        setHasMore(page.has_more);
        setStatus("ready");
      })
      .catch((error: unknown) => {
        setStatus(
          error instanceof ApiError && error.stepUpRequired
            ? "stepup"
            : error instanceof ApiError && error.status === 403
              ? "forbidden"
              : "error",
        );
      });
  }, []);

  useEffect(() => {
    load(filter, 0, { sort: view.sort, group: view.group });
  }, [filter, load, view.sort, view.group]);

  // Filter wirken sofort wie in allen anderen Listen; Text erst nach einer kurzen Pause
  useEffect(() => {
    if (
      draft.module === filter.module &&
      draft.action === filter.action &&
      draft.since === filter.since &&
      draft.until === filter.until
    ) {
      return;
    }
    const timer = window.setTimeout(
      () => {
        setStatus("loading");
        setFilter({ ...draft });
      },
      draft.action === filter.action ? 0 : 300,
    );
    return () => window.clearTimeout(timer);
  }, [draft, filter]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setStatus("loading");
    setFilter({ ...draft });
  };

  const filtered =
    filter.module !== "" || filter.action !== "" || filter.since !== "" || filter.until !== "";
  const resetFilters = filtered
    ? () => {
        setDraft(EMPTY_FILTER);
        setStatus("loading");
        setFilter(EMPTY_FILTER);
      }
    : undefined;

  if (status === "forbidden") {
    return (
      <>
        <h1>Audit-Log</h1>
        <p>Keine Berechtigung. Das Audit-Log sehen nur Admins.</p>
      </>
    );
  }

  return (
    <>
      <p className="module-label">Verwaltung</p>
      <h1>Audit-Log</h1>
      <p className="lead">Unveränderliches Protokoll aller Aktionen in der Werkbank.</p>

      <form className="filter card" onSubmit={onSubmit} aria-label="Audit-Log filtern">
        <Field label="Modul">
          {(control) => (
            <select
              {...control}
              value={draft.module}
              onChange={(event) => setDraft({ ...draft, module: event.target.value })}
            >
              {MODULES.map((module) => (
                <option key={module.value} value={module.value}>
                  {module.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Aktion enthält">
          {(control) => (
            <input
              {...control}
              type="text"
              value={draft.action}
              maxLength={128}
              onChange={(event) => setDraft({ ...draft, action: event.target.value })}
            />
          )}
        </Field>
        <Field label="Von">
          {(control) => (
            <input
              {...control}
              type="date"
              value={draft.since}
              onChange={(event) => setDraft({ ...draft, since: event.target.value })}
            />
          )}
        </Field>
        <Field label="Bis">
          {(control) => (
            <input
              {...control}
              type="date"
              value={draft.until}
              onChange={(event) => setDraft({ ...draft, until: event.target.value })}
            />
          )}
        </Field>
        <SortGroupFields state={sortGroup} />
        <div className="filter-actions">
          <a
            className="button button-secondary"
            href={`/api/audit/export.xlsx?${auditQuery(filter)}`}
          >
            Excel-Export
          </a>
        </div>
      </form>

      {status === "error" && <p role="alert">Das Audit-Log konnte nicht geladen werden.</p>}
      {status === "stepup" && (
        <p role="status">
          Das Audit-Log öffnet sich zur Sicherheit nur kurz nach einer Anmeldung. Melde dich oben
          erneut an.
        </p>
      )}
      {status === "loading" && <Loading page />}
      {status === "ready" && entries.length === 0 && (
        <EmptyList noun="Einträge" onReset={resetFilters} />
      )}
      {entries.length > 0 && (
        <div
          className="table-wrap table-sticky card-wrap"
          tabIndex={0}
          role="region"
          aria-label="Audit-Einträge"
        >
          <table className="table-cards audit-table">
            <caption className="visually-hidden">
              Audit-Einträge, sortiert nach {sortOption?.label},{" "}
              {sortGroup.sort.up ? sortOption?.up : sortOption?.down}
            </caption>
            <thead>
              <tr>
                <SortHeader state={sortGroup} sortKey="zeitpunkt">
                  Zeitpunkt
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="person">
                  Person
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="modul" className="audit-col-wide">
                  Modul
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="aktion">
                  Aktion
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="ergebnis" className="audit-col-wide">
                  Ergebnis
                </SortHeader>
                <th scope="col" className="audit-col-wide">
                  Herkunft
                </th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            {groupRuns(entries, groupKey).map((run) => {
              const open = groupsOpen.isOpen(run.key);
              return (
                <tbody key={run.key || "ohne"}>
                  {groupKey && sortGroup.group !== "keine" && (
                    <GroupHead
                      colSpan={7}
                      title={
                        (sortGroup.group === "modul" ? moduleLabel(run.key) : run.key) ||
                        AUDIT_GROUP_EMPTY[sortGroup.group]
                      }
                      meta={entryCount(groupCounts.get(run.key) ?? run.rows.length)}
                      open={open}
                      onToggle={() => groupsOpen.toggle(run.key)}
                    />
                  )}
                  {open &&
                    run.rows.map((entry) => (
                      <tr key={entry.id}>
                        <td className="nowrap" data-label="Zeitpunkt">
                          {formatDateTime(entry.occurred_at)}
                        </td>
                        <td className="audit-person" data-label="Person">
                          {entry.user ? <PersonName oid={entry.user_oid} name={entry.user} /> : "–"}
                        </td>
                        <td className="audit-module audit-col-wide" data-label="Modul">
                          {moduleLabel(entry.module)}
                        </td>
                        <td className="mono audit-action" data-label="Aktion">
                          <ActionName action={entry.action} />
                          <span className="audit-sub audit-when-narrow">
                            {moduleLabel(entry.module)} · {entry.result}
                            {entry.origin ? ` · ${entry.origin}` : ""}
                          </span>
                        </td>
                        <td className="audit-col-wide" data-label="Ergebnis">
                          {entry.result}
                        </td>
                        <td className="mono nowrap audit-col-wide" data-label="Herkunft">
                          {entry.origin ?? "–"}
                        </td>
                        <td className="details" data-label="Details">
                          <Details text={describeDetails(entry.details)} />
                        </td>
                      </tr>
                    ))}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
      {hasMore && (
        <button
          type="button"
          className="button button-secondary load-more"
          onClick={() => load(filter, entries.length, view)}
        >
          Weitere laden
        </button>
      )}
    </>
  );
}
