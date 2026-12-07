import { Field } from "../components/Field";
import { useCallback, useEffect, useState, type FormEvent } from "react";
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
  { value: "kern", label: "Kern" },
  { value: "m365_config", label: "M365-Konfiguration" },
  { value: "evergreen", label: "Evergreen" },
];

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

function describeDetails(details: AuditEntry["details"]): string {
  if (!details) {
    return "";
  }
  return Object.entries(details)
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join(", ");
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

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setStatus("loading");
    setFilter({ ...draft });
  };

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
      <p className="module-label">Allgemein</p>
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
          <button type="submit" className="button button-primary">
            Anzeigen
          </button>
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
      {status === "loading" && <p role="status">Wird geladen …</p>}
      {status === "ready" && entries.length === 0 && (
        <p className="empty">Keine Einträge für diese Auswahl.</p>
      )}
      {entries.length > 0 && (
        <div
          className="table-wrap table-sticky card-wrap"
          tabIndex={0}
          role="region"
          aria-label="Audit-Einträge"
        >
          <table className="table-cards">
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
                <SortHeader state={sortGroup} sortKey="modul">
                  Modul
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="aktion">
                  Aktion
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="ergebnis">
                  Ergebnis
                </SortHeader>
                <th scope="col">Herkunft</th>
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
                      title={run.key || AUDIT_GROUP_EMPTY[sortGroup.group]}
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
                        <td data-label="Person">
                          {entry.user ? <PersonName oid={entry.user_oid} name={entry.user} /> : "–"}
                        </td>
                        <td data-label="Modul">{entry.module}</td>
                        <td className="mono" data-label="Aktion">
                          {entry.action}
                        </td>
                        <td data-label="Ergebnis">{entry.result}</td>
                        <td className="mono nowrap" data-label="Herkunft">
                          {entry.origin ?? "–"}
                        </td>
                        <td className="details" data-label="Details">
                          {describeDetails(entry.details)}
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
