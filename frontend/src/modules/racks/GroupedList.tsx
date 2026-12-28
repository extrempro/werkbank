import { useState, type ReactNode } from "react";
import { useSelection } from "../../components/Bulk";
import { FilterBar } from "../../components/FilterBar";
import { Link } from "../../components/Link";
import { rowLink } from "../../components/rowLink";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import {
  compareStable,
  GroupHead,
  SortGroupFields,
  SortHeader,
  useClosedGroups,
  useSortGroup,
  type GroupOption,
  type SortOption,
  type SortState,
} from "../../components/SortGroup";
import { navigate, viewParam } from "../../router";

const STEP = 200;
const text = (value: string) => value.toLocaleLowerCase("de");

export interface Column<T, S extends string> {
  label: string;
  /** Info-Symbol neben dem Spaltennamen, nur ohne `sort` */
  info?: ReactNode;
  /** Spaltenkopf sortiert */
  sort?: S;
  /** Nebenspalte: verschwindet, wenn die Tabelle schmal ist */
  wide?: boolean;
  cell: (row: T) => ReactNode;
}

export interface SortDef<T, S extends string> extends SortOption<S> {
  compare: (left: T, right: T) => number;
}

export interface GroupDef<T, G extends string> extends GroupOption<G> {
  /** Name der Gruppe; danach wird auch sortiert */
  of?: (row: T) => string;
}

/** Wohin eine Zeile führt: eigene Seite (`to`) oder Fenster (`open`); keins von beiden: nirgends */
export interface RowTarget {
  to?: string;
  open?: () => void;
}

/**
 * Liste der Racks, Geräte, Modelle und Access Points: Suche (Vorgabe aus `?q=`), Filter, Sortieren und Gruppieren, Auswahl und
 * „Weitere anzeigen“ nach docs/design.md. Was gewählt ist, bekommt `selectionBar`.
 */
export function GroupedList<
  T extends { id: number; name: string },
  S extends string,
  G extends string,
>({
  rows,
  noun,
  storageKey,
  placeholder,
  searchIn,
  filters,
  sorts,
  start,
  groups,
  columns,
  title,
  sub,
  target,
  canPick,
  onExport,
  selectionBar,
}: {
  rows: readonly T[];
  /** Einzahl und Mehrzahl, z. B. „Rack“, „Racks“ */
  noun: readonly [string, string];
  storageKey: string;
  placeholder: string;
  searchIn: (row: T) => (string | null | undefined)[];
  /** der erste zeigt alles */
  filters: readonly { value: string; label: string; test: (row: T) => boolean }[];
  sorts: readonly SortDef<T, S>[];
  start: { sort: SortState<S>; group: G };
  groups: readonly GroupDef<T, G>[];
  columns: readonly Column<T, S>[];
  /** Kopf der ersten Spalte mit ihrer Sortierung */
  title: { label: string; sort: S };
  /** Zeilen unter dem Titel */
  sub: (row: T) => ReactNode;
  target: (row: T) => RowTarget;
  /** ohne Angabe gibt es keine Auswahl */
  canPick?: (row: T) => boolean;
  /** Kennungen der Treffer; null: alle */
  onExport?: (ids: number[] | null) => void;
  selectionBar?: (selection: ReturnType<typeof useSelection<number>>, total: number) => ReactNode;
}) {
  const [search, setSearch] = useState(
    () => new URLSearchParams(window.location.search).get("q") ?? "",
  );
  const all = filters[0]?.value ?? "";
  const [filter, setFilter] = useState(() =>
    viewParam(
      filters.map((entry) => entry.value),
      all,
    ),
  );
  const sortGroup = useSortGroup<S, G>({ storageKey, sorts, groups, ...start });
  const groupsOpen = useClosedGroups(sortGroup.group);

  const needle = text(search.trim());
  const test = filters.find((entry) => entry.value === filter)?.test ?? (() => true);
  const byName = (left: T, right: T) =>
    left.name.localeCompare(right.name, "de", { numeric: true }) || left.id - right.id;
  const compare = sorts.find((entry) => entry.key === sortGroup.sort.key)?.compare ?? byName;
  const groupOf = groups.find((entry) => entry.key === sortGroup.group)?.of;
  const shown = rows
    .filter(
      (row) =>
        test(row) &&
        (needle === "" || searchIn(row).some((value) => value && text(value).includes(needle))),
    )
    .sort(compareStable(compare, sortGroup.sort.up, byName));
  if (groupOf) {
    shown.sort((left, right) => groupOf(left).localeCompare(groupOf(right), "de"));
  }
  const more = useShowMore(STEP, `${needle}|${filter}|${sortGroup.sort.key}|${sortGroup.group}`);
  const visible = shown.slice(0, more.limit);
  const totals = new Map<string, number>();
  for (const row of shown) {
    const key = groupOf?.(row) ?? "";
    totals.set(key, (totals.get(key) ?? 0) + 1);
  }
  const buckets: { key: string; rows: T[] }[] = [];
  for (const row of visible) {
    const key = groupOf?.(row) ?? "";
    const last = buckets.at(-1);
    if (last && last.key === key) {
      last.rows.push(row);
    } else {
      buckets.push({ key, rows: [row] });
    }
  }
  const pickable = (list: readonly T[]) =>
    canPick ? list.filter(canPick).map((row) => row.id) : [];
  const selection = useSelection(pickable(visible), pickable(shown));
  const picks = pickable(rows).length > 0;
  const filtered = needle !== "" || filter !== all;
  const [one, many] = noun;
  const span = columns.length + (picks ? 2 : 1);

  return (
    <>
      <FilterBar<string>
        search={{ label: "Suchen", value: search, placeholder, onChange: setSearch }}
        status={
          filters.length > 1
            ? {
                label: "Anzeigen",
                value: filter,
                onChange: setFilter,
                options: filters.map((entry) => ({
                  value: entry.value,
                  label: entry.label,
                  count: rows.filter(entry.test).length,
                })),
              }
            : undefined
        }
        onReset={
          filtered || sortGroup.changed
            ? () => {
                setSearch("");
                setFilter(all);
                sortGroup.reset();
              }
            : undefined
        }
        extra={<SortGroupFields state={sortGroup} />}
      />
      <div className="list-head">
        <p role="status" className="small budget-muted">
          {filtered
            ? `${shown.length} von ${rows.length} ${many}`
            : `${rows.length} ${rows.length === 1 ? one : many}`}
        </p>
        <span className="list-head-actions">
          {picks && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => selection.toggleVisible(!selection.allVisible)}
            >
              {selection.allVisible ? "Auswahl der angezeigten aufheben" : "Angezeigte wählen"}
            </button>
          )}
          {onExport && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => onExport(filtered ? shown.map((row) => row.id) : null)}
            >
              Excel-Export
            </button>
          )}
        </span>
      </div>
      {shown.length === 0 && <p className="panel panel-empty">Nichts passt zu Suche und Filter.</p>}
      {visible.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-adapt"
          tabIndex={0}
          role="region"
          aria-label={many}
        >
          <table className="table-cards">
            <caption className="visually-hidden">{many}</caption>
            <thead>
              <tr>
                {picks && (
                  <th scope="col" className="col-pick">
                    <input
                      type="checkbox"
                      className="check"
                      aria-label={`Alle angezeigten ${many} auswählen`}
                      checked={selection.allVisible}
                      onChange={(event) => selection.toggleVisible(event.target.checked)}
                    />
                  </th>
                )}
                <SortHeader state={sortGroup} sortKey={title.sort}>
                  {title.label}
                </SortHeader>
                {columns.map((column) =>
                  column.sort ? (
                    <SortHeader
                      key={column.label}
                      state={sortGroup}
                      sortKey={column.sort}
                      className={column.wide ? "col-wide" : undefined}
                    >
                      {column.label}
                    </SortHeader>
                  ) : (
                    <th
                      key={column.label}
                      scope="col"
                      className={column.wide ? "col-wide" : undefined}
                    >
                      {column.label}
                      {column.info && <> {column.info}</>}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            {buckets.map((bucket) => {
              const open = groupsOpen.isOpen(bucket.key);
              const count = totals.get(bucket.key) ?? bucket.rows.length;
              return (
                <tbody key={bucket.key || "alle"}>
                  {groupOf && (
                    <GroupHead
                      colSpan={span}
                      title={bucket.key}
                      meta={`${count} ${count === 1 ? one : many}`}
                      open={open}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {open &&
                    bucket.rows.map((row) => {
                      const { to, open: openRow } = target(row);
                      const act = openRow ?? (to ? () => navigate(to) : undefined);
                      return (
                        <tr key={row.id} {...(act ? rowLink({ onOpen: act }) : {})}>
                          {picks && (
                            <td className="col-pick">
                              {canPick?.(row) && (
                                <input
                                  type="checkbox"
                                  className="check"
                                  aria-label={`${row.name} auswählen`}
                                  checked={selection.has(row.id)}
                                  onChange={(event) =>
                                    selection.toggle(row.id, event.target.checked)
                                  }
                                />
                              )}
                            </td>
                          )}
                          <th scope="row">
                            {openRow ? (
                              <button
                                type="button"
                                className="button-link link-title dns-wrap"
                                onClick={openRow}
                              >
                                {row.name}
                              </button>
                            ) : to ? (
                              <Link to={to} className="dns-wrap">
                                {row.name}
                              </Link>
                            ) : (
                              <span className="dns-wrap">{row.name}</span>
                            )}
                            {sub(row)}
                          </th>
                          {columns.map((column) => (
                            <td
                              key={column.label}
                              data-label={column.label}
                              className={column.wide ? "col-wide" : undefined}
                            >
                              {column.cell(row)}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
      <ShowMore shown={visible.length} total={shown.length} onMore={more.more} onAll={more.all} />
      {picks && selectionBar?.(selection, pickable(shown).length)}
    </>
  );
}
