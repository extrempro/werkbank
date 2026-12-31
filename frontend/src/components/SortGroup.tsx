import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FilterSheet, PHONE_QUERY, useMediaQuery } from "./FilterBar";
import { Icon } from "./Icon";
import { useSearchParam } from "../router";
import { readView, saveView } from "../views";

/*
 * Sortieren und Gruppieren für Listen (docs/design.md, Abschnitt „Sortieren und Gruppieren“).
 *
 * - `useSortGroup`: Wahl in der Adresse (`?sortierung=<schluessel>-auf|ab&gruppe=<schluessel>`,
 *   teilbar) und am Konto gemerkt (views.ts); ohne beides gilt die Vorgabe der Liste.
 * - `SortGroupFields`: „Gruppieren“ und „Sortieren“ als Auswahl in der Filterleiste.
 * - `SortHeader`: sortierender Spaltenkopf (Knopf mit `aria-sort` und Pfeil).
 * - `GroupHead`: Kopfzeile einer Gruppe mit Name, Zahl und Summen, zuklappbar.
 * - `compareStable`: Sortieren mit festem Merkmal bei Gleichstand.
 */

export interface SortOption<S extends string> {
  key: S;
  /** Name der Spalte oder des Merkmals, z. B. „Eingetragen“ */
  label: string;
  /** Richtung in Worten, z. B. „älteste zuerst“ / „neueste zuerst“ */
  up: string;
  down: string;
}

export interface GroupOption<G extends string> {
  key: G;
  /** z. B. „nach Konto“; die Vorgabe „nicht gruppieren“ heißt `none` */
  label: string;
}

export interface SortState<S extends string> {
  key: S;
  up: boolean;
}

export interface SortGroup<S extends string, G extends string> {
  sort: SortState<S>;
  group: G;
  sorts: readonly SortOption<S>[];
  groups: readonly GroupOption<G>[];
  setSort: (next: SortState<S>) => void;
  setGroup: (next: G) => void;
  /** Auf einen Spaltenkopf geklickt: gleiche Spalte dreht die Richtung */
  toggle: (key: S) => void;
  /** Weicht die Wahl von der Vorgabe ab? */
  changed: boolean;
  reset: () => void;
  /** Vorgabe der Liste, Sortierung als Text wie in der Adresse */
  standard: { sort: string; group: G };
  /** Beides auf einmal, z. B. aus einem gespeicherten Filter; Unbekanntes wird zur Vorgabe */
  choose: (sort: string, group: string) => void;
}

const SORT_PARAM = "sortierung";
const GROUP_PARAM = "gruppe";

function remembered(storageKey: string): { sort?: string; group?: string } {
  try {
    const raw = readView(storageKey);
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (value && typeof value === "object") {
      const entry = value as { sort?: unknown; group?: unknown };
      return {
        sort: typeof entry.sort === "string" ? entry.sort : undefined,
        group: typeof entry.group === "string" ? entry.group : undefined,
      };
    }
  } catch {
    // unlesbar: Vorgabe
  }
  return {};
}

function remember(storageKey: string, sort: string, group: string): void {
  saveView(storageKey, JSON.stringify({ sort, group }));
}

function writeAddress(sort: string, group: string, isDefault: boolean): void {
  const query = new URLSearchParams(window.location.search);
  if (isDefault) {
    query.delete(SORT_PARAM);
    query.delete(GROUP_PARAM);
  } else {
    query.set(SORT_PARAM, sort);
    query.set(GROUP_PARAM, group);
  }
  const text = query.toString();
  // Ersetzt den Eintrag im Verlauf: Zurück im Browser führt nicht durch jede Sortierung
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${text ? `?${text}` : ""}`,
  );
  window.dispatchEvent(new Event("werkbank:navigate"));
}

function parseSort<S extends string>(
  text: string | undefined,
  sorts: readonly SortOption<S>[],
): SortState<S> | null {
  const match = /^(.+)-(auf|ab)$/.exec(text ?? "");
  const found = match ? sorts.find((option) => option.key === match[1]) : undefined;
  return found && match ? { key: found.key, up: match[2] === "auf" } : null;
}

export function sortText<S extends string>(sort: SortState<S>): string {
  return `${sort.key}-${sort.up ? "auf" : "ab"}`;
}

export function useSortGroup<S extends string, G extends string>({
  storageKey,
  sorts,
  groups,
  sort: defaultSort,
  group: defaultGroup,
}: {
  /** z. B. „werkbank-rechnungen-ansicht“; nur mit der Endung „-ansicht“ am Konto gemerkt */
  storageKey: string;
  sorts: readonly SortOption<S>[];
  groups: readonly GroupOption<G>[];
  sort: SortState<S>;
  group: G;
}): SortGroup<S, G> {
  const fromAddressSort = useSearchParam(SORT_PARAM);
  const fromAddressGroup = useSearchParam(GROUP_PARAM);
  const [stored, setStored] = useState(() => remembered(storageKey));
  const sort =
    parseSort(fromAddressSort || undefined, sorts) ?? parseSort(stored.sort, sorts) ?? defaultSort;
  const groupText = fromAddressGroup || stored.group;
  const group = groups.find((option) => option.key === groupText)?.key ?? defaultGroup;
  const apply = (nextSort: SortState<S>, nextGroup: G) => {
    const isDefault =
      nextSort.key === defaultSort.key &&
      nextSort.up === defaultSort.up &&
      nextGroup === defaultGroup;
    setStored({ sort: sortText(nextSort), group: nextGroup });
    remember(storageKey, sortText(nextSort), nextGroup);
    writeAddress(sortText(nextSort), nextGroup, isDefault);
  };

  return {
    sort,
    group,
    sorts,
    groups,
    setSort: (next) => apply(next, group),
    setGroup: (next) => apply(sort, next),
    toggle: (key) => apply({ key, up: sort.key === key ? !sort.up : true }, group),
    changed: sort.key !== defaultSort.key || sort.up !== defaultSort.up || group !== defaultGroup,
    reset: () => apply(defaultSort, defaultGroup),
    standard: { sort: sortText(defaultSort), group: defaultGroup },
    choose: (nextSort, nextGroup) =>
      apply(
        parseSort(nextSort, sorts) ?? defaultSort,
        groups.find((option) => option.key === nextGroup)?.key ?? defaultGroup,
      ),
  };
}

/** „Gruppieren“ und „Sortieren“ in der Filterleiste (FilterBar `extra`), rechts neben der Suche. */
export function SortGroupFields<S extends string, G extends string>({
  state,
}: {
  state: SortGroup<S, G>;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const [open, setOpen] = useState(false);
  if (phone) {
    // Am Handy kosten zwei Auswahlfelder einen halben Bildschirm vor dem ersten Treffer: ein Knopf
    // „Ansicht“ mit der aktuellen Wahl öffnet beide als Blatt von unten.
    const sort = state.sorts.find((option) => option.key === state.sort.key);
    const group = state.groups.find((option) => option.key === state.group);
    const summary = [
      sort ? `${sort.label}, ${state.sort.up ? sort.up : sort.down}` : "",
      state.groups.length > 1 && group ? group.label : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <>
        <button
          type="button"
          className="button button-secondary filter-view-button with-icon"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <Icon name="sortieren" />
          <span>
            Ansicht
            <span className="filter-view-summary">{summary}</span>
          </span>
        </button>
        {/* Im Body: Steht die Auswahl in einem Formular (z. B. Audit-Log), griffe dessen Raster
            sonst auf das Blatt durch und verdeckte „Fertig“. */}
        {open &&
          createPortal(
            <FilterSheet
              title="Ansicht"
              onReset={state.changed ? () => state.reset() : undefined}
              onClose={() => setOpen(false)}
            >
              <SortGroupSelects state={state} />
            </FilterSheet>,
            document.body,
          )}
      </>
    );
  }
  return <SortGroupSelects state={state} />;
}

function SortGroupSelects<S extends string, G extends string>({
  state,
}: {
  state: SortGroup<S, G>;
}) {
  return (
    <>
      {state.groups.length > 1 && (
        <label className="filter-field">
          Gruppieren
          <select value={state.group} onChange={(event) => state.setGroup(event.target.value as G)}>
            {state.groups.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="filter-field">
        Sortieren
        <select
          value={sortText(state.sort)}
          onChange={(event) => {
            const next = parseSort(event.target.value, state.sorts);
            if (next) {
              state.setSort(next);
            }
          }}
        >
          {state.sorts.flatMap((option) => [
            <option key={`${option.key}-auf`} value={`${option.key}-auf`}>
              {option.label}, {option.up}
            </option>,
            <option key={`${option.key}-ab`} value={`${option.key}-ab`}>
              {option.label}, {option.down}
            </option>,
          ])}
        </select>
      </label>
    </>
  );
}

/** Spaltenkopf, der nach seiner Spalte sortiert. */
export function SortHeader<S extends string, G extends string>({
  state,
  sortKey,
  className,
  children,
}: {
  state: SortGroup<S, G>;
  sortKey: S;
  className?: string;
  children: ReactNode;
}) {
  const on = state.sort.key === sortKey;
  return (
    <th
      scope="col"
      className={className}
      aria-sort={on ? (state.sort.up ? "ascending" : "descending") : "none"}
    >
      <button type="button" className="th-sort" onClick={() => state.toggle(sortKey)}>
        {children}
        {on && <Icon name={state.sort.up ? "pfeil-hoch" : "pfeil-runter"} small />}
      </button>
    </th>
  );
}

/** Zugeklappte Gruppen je Liste; neue Gruppierung klappt alles wieder auf. */
export function useClosedGroups(resetKey: string) {
  const [state, setState] = useState<{ key: string; closed: ReadonlySet<string> }>({
    key: resetKey,
    closed: new Set(),
  });
  const closed = state.key === resetKey ? state.closed : new Set<string>();
  return {
    isOpen: (group: string) => !closed.has(group),
    toggle: (group: string) => {
      const next = new Set(closed);
      if (next.has(group)) {
        next.delete(group);
      } else {
        next.add(group);
      }
      setState({ key: resetKey, closed: next });
    },
    /** Alle auf- oder zuklappen: `groups` sind danach zu */
    close: (groups: readonly string[]) => setState({ key: resetKey, closed: new Set(groups) }),
    anyClosed: closed.size > 0,
  };
}

/** Kopfzeile einer Gruppe in einer Tabelle: Name, Zahl und Summen; ein Klick klappt zu oder auf. */
export function GroupHead({
  colSpan,
  title,
  meta,
  sum,
  open,
  onToggle,
  action,
}: {
  colSpan: number;
  title: ReactNode;
  /** z. B. „3 Rechnungen · 10.690,90 €“ */
  meta: string;
  /** Zusammenfassung hinter der Zahl, z. B. „9 online, 2 offline“ */
  sum?: ReactNode;
  open: boolean;
  onToggle: () => void;
  /** Leiser Knopf rechts, z. B. „Alle 12 wählen“ */
  action?: ReactNode;
}) {
  const toggle = (
    <button type="button" className="group-toggle" aria-expanded={open} onClick={onToggle}>
      <span className="group-toggle-name">{title}</span>
      <span className="small">{meta}</span>
      {sum}
    </button>
  );
  return (
    <tr className="card-group group-head">
      <th scope="rowgroup" colSpan={colSpan}>
        {action ? (
          <div className="group-head-line">
            {toggle}
            {action}
          </div>
        ) : (
          toggle
        )}
      </th>
    </tr>
  );
}

/** Sortiert stabil: bei Gleichstand nach `tie` (z. B. der ID), damit nichts springt. */
export function compareStable<T>(
  compare: (left: T, right: T) => number,
  up: boolean,
  tie: (left: T, right: T) => number,
): (left: T, right: T) => number {
  return (left, right) => (up ? compare(left, right) : -compare(left, right)) || tie(left, right);
}

/** Gruppe der ganzen Trefferliste, wie sie der Server zählt (leerer Schlüssel: „ohne …“). */
export interface GroupCount {
  key: string;
  count: number;
}

/**
 * Sortierung und Gruppe als Anfrage an den Server (`core/listing.py`); „keine“ gruppiert nicht.
 * Die Vorgabe der Liste schickt die Oberfläche nicht mit (leer): der Server hat dieselbe.
 */
export interface ListView {
  sort: string;
  group: string;
}

export function listView<S extends string, G extends string>(state: SortGroup<S, G>): ListView {
  return {
    sort: state.changed ? sortText(state.sort) : "",
    group: state.group === "keine" ? "" : state.group,
  };
}

/** Hängt Sortierung und Gruppe an eine Abfrage an, wenn gesetzt. */
export function addView(params: URLSearchParams, view?: ListView): URLSearchParams {
  if (view?.sort) {
    params.set("sort", view.sort);
  }
  if (view?.group) {
    params.set("group", view.group);
  }
  return params;
}

/**
 * Teilt eine schon nach Gruppen sortierte Liste in Abschnitte gleicher Gruppe. Für Listen, die
 * der Server seitenweise und gruppiert liefert: die Gruppen hängen zusammen.
 */
export function groupRuns<T>(
  rows: readonly T[],
  keyOf: ((row: T) => string) | null,
): { key: string; rows: T[] }[] {
  if (!keyOf) {
    return [{ key: "", rows: [...rows] }];
  }
  const result: { key: string; rows: T[] }[] = [];
  for (const row of rows) {
    const key = keyOf(row);
    const last = result.at(-1);
    if (last && last.key === key) {
      last.rows.push(row);
    } else {
      result.push({ key, rows: [row] });
    }
  }
  return result;
}

/**
 * Sortiert eine ganz geladene Liste nach dem Merkmal der Wahl; leere Werte stehen immer am
 * Ende, bei Gleichstand entscheidet `tie`. Texte nach deutscher Schreibweise.
 */
export function sortedBy<T, S extends string>(
  rows: readonly T[],
  sort: SortState<S>,
  values: Record<S, (row: T) => string | number | null | undefined>,
  tie: (left: T, right: T) => number,
): T[] {
  const value = values[sort.key];
  const empty = (row: T) => {
    const found = value(row);
    return found === null || found === undefined || found === "";
  };
  const filled = rows.filter((row) => !empty(row));
  const missing = rows.filter(empty).sort(tie);
  filled.sort(
    compareStable(
      (left, right) => {
        const a = value(left) ?? "";
        const b = value(right) ?? "";
        return typeof a === "number" && typeof b === "number"
          ? a - b
          : String(a).localeCompare(String(b), "de", { numeric: true });
      },
      sort.up,
      tie,
    ),
  );
  return [...filled, ...missing];
}

/** Legt gleiche Gruppen zusammen (Name nach Alphabet, leer zuletzt), Reihenfolge innen bleibt. */
export function groupedBy<T>(
  rows: readonly T[],
  keyOf: ((row: T) => string) | null,
): { key: string; rows: T[] }[] {
  if (!keyOf) {
    return [{ key: "", rows: [...rows] }];
  }
  const keys = [...new Set(rows.map(keyOf))].sort((left, right) =>
    left === "" ? 1 : right === "" ? -1 : left.localeCompare(right, "de", { numeric: true }),
  );
  return keys.map((key) => ({ key, rows: rows.filter((row) => keyOf(row) === key) }));
}
