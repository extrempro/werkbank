import { Fragment, useState, type ReactNode } from "react";
import { useSelection } from "../../components/Bulk";
import { Segmented } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { PickField, type PickOption } from "../../components/PickFilter";
import { Link } from "../../components/Link";
import { rowLink } from "../../components/rowLink";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import {
  compareStable,
  GroupHead,
  groupRuns,
  SortGroupFields,
  SortHeader,
  useClosedGroups,
  useSortGroup,
  type GroupOption,
  type SortOption,
  type SortState,
} from "../../components/SortGroup";
import { navigate, useAddress, useSearchParam, viewParam, useKept } from "../../router";
import { readView, saveView } from "../../views";
import { replaceParams } from "../monitoring/fortigate/params";
import type { StackRef } from "./api";
import { cutWhole, keepTogether, stackSize } from "./bundles";
import { StackHead } from "./StackHead";

const STEP = 200;
const text = (value: string) => value.toLocaleLowerCase("de");

/** Prüft, ob einer der Texte einer Zeile den Suchtext enthält; leere Suche findet alles */
export function textMatch(search: string) {
  const needle = text(search.trim());
  return (values: readonly (string | null | undefined)[]) =>
    needle === "" || values.some((value) => value && text(value).includes(needle));
}

export interface Column<T, S extends string> {
  label: string;
  /** Info-Symbol neben dem Spaltennamen, nur ohne `sort` */
  info?: ReactNode;
  /** Spaltenkopf sortiert */
  sort?: S;
  /** Nebenspalte: verschwindet, wenn die Tabelle schmal ist */
  wide?: boolean;
  /** Entfällt bei dieser Gruppierung, weil der Kopf der Gruppe es schon sagt */
  notBy?: string | readonly string[];
  /** Mit `compact`: fehlt in der Karte am Handy, dort zählt das Wesentliche */
  noCard?: boolean;
  cell: (row: T) => ReactNode;
}

export interface SortDef<T, S extends string> extends SortOption<S> {
  compare: (left: T, right: T) => number;
}

export interface GroupDef<T, G extends string> extends GroupOption<G> {
  /** Name der Gruppe; danach wird auch sortiert */
  of?: (row: T) => string;
  /** Kopf der Gruppe statt des Namens, mit einem ihrer Einträge */
  head?: (row: T) => ReactNode;
  /** Zusammenfassung im Kopf der Gruppe, aus allen ihren Treffern */
  sum?: (rows: readonly T[]) => ReactNode;
}

/** Stacks als Block zusammen zeigen, statt ihre Mitglieder einzeln einzusortieren */
export interface StackDef<T, G extends string> {
  of: (row: T) => StackRef | null;
  /** Diese Gruppierung geht schon nach Stacks: Der Kopf des Blocks genügt */
  group: G;
  /** Zusatz im Kopf, z. B. Master und Racks; alle Mitglieder nach Nummer */
  facts: (members: readonly T[]) => string;
}

/** Knopfleiste „Alle / A / B“ mit Zahlen; davor steht immer „Alle“ */
export interface SplitDef<T> {
  label: string;
  info?: ReactNode;
  options: readonly { value: string; label: string; test: (row: T) => boolean }[];
}

/** Weiterer Filter, dessen Wert in der Adresse steht (`param`), z. B. Standort oder Pflegebereich */
export interface PickDef<T> {
  param: string;
  label: string;
  options: readonly PickOption[];
  test: (row: T, value: string) => boolean;
  /** Gewählt wird über `chips`, nicht mit einer Auswahl */
  outside?: boolean;
}

/**
 * Suche und Filter gehören der Seite, weil sie auch für eine andere Ansicht gelten. `rows` sind
 * dann schon die Treffer; die eigene Suche und die eigenen Filter der Liste gelten nicht.
 */
export interface FrameDef {
  /** Filterleiste, mit den Feldern der Liste zum Sortieren und Gruppieren */
  bar: (list: { fields: ReactNode; changed: boolean; reset: () => void }) => ReactNode;
  /** Über der Liste statt ihrer Trefferzahl, z. B. Umschalter und Zahl */
  lead: ReactNode;
  /** Ändert sich mit Suche und Filtern: Die Liste beginnt dann wieder beim ersten Schritt */
  key: string;
  /** Es fehlen Einträge: Der Export nennt dann, welche gemeint sind */
  filtered: boolean;
}

/** Wohin eine Zeile führt: eigene Seite (`to`) oder Fenster (`open`); keins von beiden: nirgends */
export interface RowTarget {
  to?: string;
  open?: () => void;
  /** Ihr Detail ist gerade offen */
  current?: boolean;
}

const APART = "einzeln";
const TOGETHER = "zusammen";

/** „Stacks zusammen zeigen“: in der Adresse (teilbar) und am Konto gemerkt */
function useTogether(storageKey: string) {
  const key = `${storageKey}-stacks`;
  const address = useSearchParam("stacks");
  const [stored, setStored] = useState(() => readView(key));
  const change = (on: boolean) => {
    const value = on ? TOGETHER : APART;
    setStored(value);
    saveView(key, value);
    replaceParams({ stacks: on ? "" : APART });
  };
  return [(address || stored) !== APART, change] as const;
}

const PickBox = ({ name, on, set }: { name: string; on: boolean; set: (on: boolean) => void }) => (
  <input
    type="checkbox"
    className="check"
    aria-label={`${name} auswählen`}
    checked={on}
    onChange={(event) => set(event.target.checked)}
  />
);

/** Eine Zeile der Liste; im Stack mit Nummer und Verbindung zu den übrigen Mitgliedern */
function ListRow<T extends { id: number; name: string }, S extends string>({
  row,
  target,
  columns,
  pick,
  member,
  lead,
  marked = false,
  children,
}: {
  row: T;
  target: RowTarget;
  columns: readonly Column<T, S>[];
  /** ohne Angabe hat die Liste keine Auswahl; `can`: diese Zeile lässt sich wählen */
  pick?: { can: boolean; on: boolean; set: (on: boolean) => void };
  member?: { stack: StackRef; first: boolean; last: boolean };
  lead?: ReactNode;
  marked?: boolean;
  children: ReactNode;
}) {
  const { to, open, current = false } = target;
  const act = open ?? (to ? () => navigate(to) : undefined);
  const link = act ? rowLink({ onOpen: act }) : {};
  const place = member && [
    "stack-member",
    member.first && "stack-member-first",
    member.last && "stack-member-last",
  ];
  const heading = (
    <>
      {member && (
        <span className={`stack-place${member.stack.master ? " stack-place-master" : ""}`}>
          <span className="visually-hidden">
            {member.stack.kind === "cluster" ? "Knoten im Cluster: " : "Nummer im Stack: "}
          </span>
          {member.stack.number}
        </span>
      )}
      {open ? (
        <button
          type="button"
          className="button-link link-title row-title dns-wrap"
          aria-current={current ? "true" : undefined}
          onClick={open}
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
      {member?.stack.master && <span className="pill stack-master">Master</span>}
      {children}
    </>
  );
  return (
    <tr
      {...link}
      data-klaeren={marked ? "" : undefined}
      className={
        ["className" in link && link.className, current && "is-selected", ...(place ?? [])]
          .filter(Boolean)
          .join(" ") || undefined
      }
    >
      {pick && (
        <td className="col-pick">
          {pick.can && <PickBox name={row.name} on={pick.on} set={pick.set} />}
        </td>
      )}
      <th scope="row">
        {lead ? (
          <div className="row-lead">
            {lead}
            <div>{heading}</div>
          </div>
        ) : (
          heading
        )}
      </th>
      {columns.map((column) => (
        <td
          key={column.label}
          data-label={column.label}
          className={column.wide ? "col-wide" : column.noCard ? "no-card" : undefined}
        >
          {column.cell(row)}
        </td>
      ))}
    </tr>
  );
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
  search: shared,
  searchIn = () => [],
  filters = [],
  sorts,
  start,
  groups,
  columns: allColumns,
  title,
  lead,
  marked,
  todo,
  sub,
  target,
  canPick,
  onExport,
  selectionBar,
  stacks,
  more: moreFilter,
  picks: pickDefs = [],
  split,
  sheet,
  frame,
  compact = false,
  card,
  chips,
}: {
  rows: readonly T[];
  /** Einzahl und Mehrzahl, z. B. „Rack“, „Racks“; dazu, wo sie sich beugt, die Mehrzahl nach
   *  „von 5 …“ und „Alle angezeigten …“ */
  noun: readonly [string, string, string?];
  storageKey: string;
  placeholder?: string;
  /** Suche der Seite, wenn mehrere Listen sie teilen; ohne Angabe hat die Liste ihre eigene */
  search?: readonly [string, (value: string) => void];
  searchIn?: (row: T) => (string | null | undefined)[];
  /** Der erste zeigt alles. Mit `ifAny` steht er nur zur Wahl, solange er etwas findet */
  filters?: readonly {
    value: string;
    label: string;
    test: (row: T) => boolean;
    ifAny?: boolean;
  }[];
  sorts: readonly SortDef<T, S>[];
  start: { sort: SortState<S>; group: G };
  groups: readonly GroupDef<T, G>[];
  columns: readonly Column<T, S>[];
  /** Kopf der ersten Spalte mit ihrer Sortierung */
  title: { label: string; sort: S };
  /** Zeichen vor dem Titel */
  lead?: (row: T) => ReactNode;
  /** Zeile gehört zu „Zu klären“ */
  marked?: (row: T) => boolean;
  /** Kasten über der Filterleiste; `showOnly` zeigt genau die Einträge eines Filters */
  todo?: (filter: string, showOnly: (value: string) => void) => ReactNode;
  /** Zeilen unter dem Titel; `group` ist die gewählte Gruppierung */
  sub: (row: T, inStack: boolean, group: G) => ReactNode;
  target: (row: T) => RowTarget;
  /** ohne Angabe gibt es keine Auswahl */
  canPick?: (row: T) => boolean;
  /** Kennungen der Treffer; null: alle */
  onExport?: (ids: number[] | null) => void;
  selectionBar?: (selection: ReturnType<typeof useSelection<number>>, total: number) => ReactNode;
  stacks?: StackDef<T, G>;
  /** Weiterer Filter als Auswahl, leer: alle */
  more?: {
    label: string;
    options: readonly { value: string; label: string }[];
    test: (row: T, value: string) => boolean;
  };
  /** Filter, zu denen auch Links von anderen Seiten führen; ohne Auswahl und ohne Wert fehlen sie */
  picks?: readonly PickDef<T>[];
  /** Zweite Einteilung aller Einträge, zusätzlich zu `filters` */
  split?: SplitDef<T>;
  /** Blatt neben der Liste; bekommt die Treffer in ihrer Reihenfolge, ohne zugeklappte Gruppen */
  sheet?: (rows: readonly T[]) => ReactNode;
  frame?: FrameDef;
  /** Karten am Handy in zwei Zeilen, ohne die Spalten mit `noCard` */
  compact?: boolean;
  /** Jeder Eintrag als eigene Karte statt als Zeile einer Tabelle; `pick` ist sein Kästchen */
  card?: (row: T, pick: ReactNode) => ReactNode;
  /** Filter als Chips neben dem Status (`FilterBar`) */
  chips?: ReactNode;
}) {
  const own = useKept("suche", new URLSearchParams(window.location.search).get("q") ?? "");
  const [search, setSearch] = frame ? (["", own[1]] as const) : (shared ?? own);
  const all = filters[0]?.value ?? "";
  const [filter, setFilter] = useState(() =>
    viewParam(
      filters.map((entry) => entry.value),
      all,
    ),
  );
  const sortGroup = useSortGroup<S, G>({ storageKey, sorts, groups, ...start });
  const columns = allColumns.filter(({ notBy = [] }) => ![notBy].flat().includes(sortGroup.group));
  const groupsOpen = useClosedGroups(sortGroup.group);
  const [picked, setPicked] = useState("");
  // Gibt es die gewählte Möglichkeit nicht mehr (z. B. trägt kein Gerät die Rolle), gilt „alle“
  const extra = moreFilter?.options.some(({ value }) => value === picked) ? picked : "";
  const address = useAddress();
  const chosen = pickDefs
    .map((def) => ({ ...def, value: (address.get(def.param) ?? "").slice(0, 40) }))
    .filter(({ options, value }) => options.length > 0 || value !== "");
  const fields = chosen.filter(({ outside }) => !outside);
  const active = chosen.filter(({ value }) => value !== "");
  const chosenKey = active.map(({ param, value }) => `${param}=${value}`).join("&");
  const [part, setPart] = useState("");
  const inPart = split?.options.find(({ value }) => value === part)?.test ?? (() => true);
  const [together, setTogether] = useTogether(storageKey);
  // Stacks, die trotz Suche oder Filter ganz zu sehen sind; gilt nur für diese Suche
  const [wholeFor, setWholeFor] = useState({ view: "", ids: new Set<number>() });
  const view = JSON.stringify([search, filter, extra, part, chosenKey]);
  const whole: ReadonlySet<number> = wholeFor.view === view ? wholeFor.ids : new Set<number>();
  const stackOf = (row: T) => (together ? (stacks?.of(row) ?? null) : null);

  const found = textMatch(search);
  const needle = search.trim();
  const test = filters.find((entry) => entry.value === filter)?.test ?? (() => true);
  const byName = (left: T, right: T) =>
    left.name.localeCompare(right.name, "de", { numeric: true }) || left.id - right.id;
  const compare = sorts.find((entry) => entry.key === sortGroup.sort.key)?.compare ?? byName;
  const {
    of: groupOf,
    head: groupHead,
    sum: groupSum,
  } = groups.find((entry) => entry.key === sortGroup.group) ?? {};
  // „Stacks“, „Cluster“: was es in dieser Liste gibt
  const kinds = new Set(
    rows.flatMap((row) => {
      const found = stacks?.of(row);
      return found ? [found.kind === "cluster" ? "Cluster" : "Stacks"] : [];
    }),
  );
  const byStack = stacks !== undefined && together && sortGroup.group === stacks.group;
  const hits = rows.filter(
    (row) =>
      test(row) &&
      inPart(row) &&
      (extra === "" || !moreFilter || moreFilter.test(row, extra)) &&
      active.every((def) => def.test(row, def.value)) &&
      found(searchIn(row)),
  );
  const hitIds = new Set(hits.map((row) => row.id));
  const hitStacks = new Set(hits.map((row) => stackOf(row)?.id));
  const shown = rows
    .filter((row) => {
      const stack = stackOf(row)?.id;
      return (
        hitIds.has(row.id) || (stack !== undefined && whole.has(stack) && hitStacks.has(stack))
      );
    })
    .sort(compareStable(compare, sortGroup.sort.up, byName));
  if (groupOf) {
    shown.sort((left, right) => groupOf(left).localeCompare(groupOf(right), "de"));
  }
  const more = useShowMore(
    STEP,
    `${frame?.key ?? needle}|${filter}|${part}|${chosenKey}|${sortGroup.sort.key}|${sortGroup.group}`,
  );
  const groupKey = groupOf ?? (() => "");
  const totals = new Map<string, number>();
  for (const row of shown) {
    totals.set(groupKey(row), (totals.get(groupKey(row)) ?? 0) + 1);
  }
  const visible = cutWhole(
    groupRuns(shown, groupKey).flatMap((run) =>
      keepTogether(run.rows, stackOf).flatMap((block) => block.rows),
    ),
    more.limit,
    (left, right) =>
      groupKey(left) === groupKey(right) &&
      stackOf(left) !== null &&
      stackOf(left)?.id === stackOf(right)?.id,
  );
  const pickable = (list: readonly T[]) =>
    canPick ? list.filter(canPick).map((row) => row.id) : [];
  const selection = useSelection(pickable(visible), pickable(shown), pickable(hits));
  const picks = pickable(rows).length > 0;
  const filtered =
    needle !== "" || filter !== all || extra !== "" || part !== "" || active.length > 0;
  const [one, many, ofMany = many] = noun;
  const span = columns.length + (picks ? 2 : 1);

  const rowOf = (row: T, member?: { stack: StackRef; first: boolean; last: boolean }) => (
    <ListRow
      key={row.id}
      row={row}
      target={target(row)}
      columns={columns}
      pick={
        picks
          ? {
              can: canPick?.(row) ?? false,
              on: selection.has(row.id),
              set: (on) => selection.toggle(row.id, on),
            }
          : undefined
      }
      member={member}
      lead={lead?.(row)}
      marked={marked?.(row)}
    >
      {sub(row, member !== undefined, sortGroup.group)}
    </ListRow>
  );
  const stackBlock = (key: string, stack: StackRef, members: T[]) => {
    const openKey = `stack ${stack.id} ${key}`;
    const open = groupsOpen.isOpen(openKey);
    const all = rows
      .filter((row) => stackOf(row)?.id === stack.id)
      .sort((left, right) => (stackOf(left)?.number ?? 0) - (stackOf(right)?.number ?? 0));
    const hidden = all.some((row) => !hitIds.has(row.id));
    const ids = pickable(members);
    const inGroup = byStack ? all.length : all.filter((row) => groupKey(row) === key).length;
    return (
      <tbody key={openKey} className="stack-block">
        <StackHead
          word={stack.kind === "cluster" ? "Cluster" : "Stack"}
          name={stack.name}
          facts={[
            stackSize(
              members.length,
              inGroup,
              all.length,
              stack.kind === "cluster" ? ["Firewall", "Firewalls"] : undefined,
            ),
            stacks?.facts(all),
          ]}
          span={span - (picks ? 1 : 0)}
          open={open}
          onToggle={() => groupsOpen.toggle(openKey)}
          pick={
            picks
              ? {
                  can: ids.length > 0,
                  on: ids.every((id) => selection.has(id)),
                  set: (on) => ids.forEach((id) => selection.toggle(id, on)),
                }
              : undefined
          }
          whole={
            hidden
              ? {
                  on: whole.has(stack.id),
                  set: (on) => {
                    const next = new Set(whole);
                    if (on) {
                      next.add(stack.id);
                    } else {
                      next.delete(stack.id);
                    }
                    setWholeFor({ view, ids: next });
                  },
                }
              : undefined
          }
        />
        {open &&
          members.map((row, index) =>
            rowOf(row, {
              stack: stackOf(row) ?? stack,
              first: index === 0,
              last: index === members.length - 1,
            }),
          )}
      </tbody>
    );
  };

  const clearFilters = () => {
    setSearch("");
    setFilter(all);
    setPicked("");
    setPart("");
    if (active.length > 0) {
      replaceParams(Object.fromEntries(active.map(({ param }) => [param, ""])));
    }
  };
  // Der Kasten zählt über alle Einträge; andere Filter würden Treffer verstecken
  const showOnly = (value: string) => {
    clearFilters();
    setFilter(value || all);
  };

  const bar = (
    <FilterBar<string>
      search={{ label: "Suchen", value: search, placeholder, onChange: setSearch }}
      status={
        filters.length > 1
          ? {
              label: "Anzeigen",
              value: filter,
              onChange: setFilter,
              options: filters
                .map(({ value, label, test, ifAny }) => ({
                  value,
                  label,
                  count: rows.filter(test).length,
                  ifAny,
                }))
                // Der gewählte bleibt, auch wenn der letzte Treffer gerade erledigt ist:
                // sonst stünde ohne Zutun wieder die ganze Liste da
                .filter(({ value, count, ifAny }) => !ifAny || count > 0 || value === filter)
                .map(({ value, label, count }) => ({ value, label, count })),
            }
          : undefined
      }
      onReset={
        filtered || sortGroup.changed || (stacks && !together)
          ? () => {
              clearFilters();
              sortGroup.reset();
              if (!together) {
                setTogether(true);
              }
            }
          : undefined
      }
      extra={<SortGroupFields state={sortGroup} />}
      chips={chips}
      moreActive={(extra === "" ? 0 : 1) + (part === "" ? 0 : 1) + active.length}
      more={
        split || fields.length > 0 || (moreFilter && moreFilter.options.length > 0) ? (
          <>
            {split && (
              <Segmented<string>
                label={split.label}
                info={split.info}
                value={part}
                options={[{ value: "", label: "Alle", test: () => true }, ...split.options].map(
                  (option) => ({
                    value: option.value,
                    label: `${option.label} · ${rows.filter(option.test).length}`,
                  }),
                )}
                onChange={setPart}
              />
            )}
            {fields.map(({ param, label, value, options }) => (
              <PickField
                key={param}
                label={label}
                value={value}
                options={options}
                onChange={(next) => replaceParams({ [param]: next })}
              />
            ))}
            {moreFilter && moreFilter.options.length > 0 && (
              <label className="filter-field">
                {moreFilter.label}
                <select value={extra} onChange={(event) => setPicked(event.target.value)}>
                  <option value="">alle</option>
                  {moreFilter.options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        ) : undefined
      }
    />
  );

  return (
    <>
      {todo?.(filter, showOnly)}
      {frame
        ? frame.bar({
            fields: <SortGroupFields state={sortGroup} />,
            changed: sortGroup.changed,
            reset: sortGroup.reset,
          })
        : bar}
      <div className="list-head" id={`${storageKey}-kopf`}>
        {frame ? (
          frame.lead
        ) : (
          <p role="status" className="small budget-muted">
            {filtered
              ? `${hits.length} von ${rows.length} ${ofMany}`
              : `${rows.length} ${rows.length === 1 ? one : many}`}
          </p>
        )}
        {stacks && kinds.size > 0 && (
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={together}
              onChange={(event) => setTogether(event.target.checked)}
            />
            {[...kinds].sort().reverse().join(" und ")} zusammen zeigen
          </label>
        )}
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
              onClick={() =>
                onExport(filtered || frame?.filtered ? hits.map((row) => row.id) : null)
              }
            >
              Excel-Export
            </button>
          )}
        </span>
      </div>
      {shown.length === 0 && <p className="panel panel-empty">Nichts passt zu Suche und Filter.</p>}
      {card && visible.length > 0 && (
        <div className="list-cards">
          {groupRuns(visible, groupKey).map(({ key, rows: run }) => {
            const open = groupsOpen.isOpen(key);
            const count = totals.get(key) ?? run.length;
            return (
              <Fragment key={key || "alle"}>
                {groupOf && (
                  <h3>
                    <button
                      type="button"
                      className="group-toggle"
                      aria-expanded={open}
                      onClick={() => groupsOpen.toggle(key)}
                    >
                      <span className="group-toggle-name">{key}</span>
                      <span className="small">{`${count} ${count === 1 ? one : many}`}</span>
                    </button>
                  </h3>
                )}
                {open && (
                  <ul>
                    {run.map((row) => (
                      <li key={row.id}>
                        {card(
                          row,
                          canPick?.(row) && (
                            <PickBox
                              name={row.name}
                              on={selection.has(row.id)}
                              set={(on) => selection.toggle(row.id, on)}
                            />
                          ),
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Fragment>
            );
          })}
        </div>
      )}
      {!card && visible.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-adapt"
          tabIndex={0}
          role="region"
          aria-label={many}
        >
          <table className={`table-cards${compact ? " cards-compact" : ""}`}>
            <caption className="visually-hidden">{many}</caption>
            <thead>
              <tr>
                {picks && (
                  <th scope="col" className="col-pick">
                    <input
                      type="checkbox"
                      className="check"
                      aria-label={`Alle angezeigten ${ofMany} auswählen`}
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
            {groupRuns(visible, groupKey).map(({ key, rows: run }) => {
              const open = groupsOpen.isOpen(key);
              const count = totals.get(key) ?? run.length;
              const blocks = keepTogether(run, stackOf);
              const [sample] = run;
              // Nach Stack gruppiert ist der Kopf des Blocks schon der Kopf der Gruppe
              const head = groupOf && !(byStack && blocks[0]?.stack) && (
                <GroupHead
                  colSpan={span}
                  title={(sample && groupHead?.(sample)) ?? key}
                  meta={`${count} ${count === 1 ? one : many}`}
                  sum={groupSum?.(shown.filter((row) => groupKey(row) === key))}
                  open={open}
                  onToggle={() => groupsOpen.toggle(key)}
                />
              );
              const loose = blocks[0]?.stack ? null : blocks.shift();
              return (
                <Fragment key={key || "alle"}>
                  {(head || loose) && (
                    <tbody>
                      {head}
                      {open && loose?.rows.map((row) => rowOf(row))}
                    </tbody>
                  )}
                  {open &&
                    blocks.map((block) =>
                      block.stack ? (
                        stackBlock(key, block.stack, block.rows)
                      ) : (
                        <tbody key={`ab ${block.rows[0]?.id}`}>
                          {block.rows.map((row) => rowOf(row))}
                        </tbody>
                      ),
                    )}
                </Fragment>
              );
            })}
          </table>
        </div>
      )}
      <ShowMore shown={visible.length} total={shown.length} onMore={more.more} onAll={more.all} />
      {picks && selectionBar?.(selection, pickable(hits).length)}
      {sheet?.(shown.filter((row) => groupsOpen.isOpen(groupKey(row))))}
    </>
  );
}
