import { useState } from "react";
import { errorText } from "../../api";
import type { FeedbackMessage } from "../../components/Feedback";
import { FilterBar } from "../../components/FilterBar";
import { Icon } from "../../components/Icon";
import { Link } from "../../components/Link";
import { AREA_PARAM, PickField, SITE_PARAM } from "../../components/PickFilter";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { siteById, SiteTag } from "../../components/SiteTag";
import { SortGroupFields, useSortGroup, type SortGroup } from "../../components/SortGroup";
import { RACK_DEVICES_PATH } from "../../navigation";
import { useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { devicePath, exportConnections, type Cables, type Connection } from "./api";
import { ConnectionPath, ConnectionTarget } from "./ConnectionPath";
import { ConnectionSheet } from "./ConnectionSheet";
import {
  connectionTexts,
  groupViews,
  roomOf,
  type GroupBy,
  type SortBy,
  type View,
  type ViewGroup,
} from "./connections";
import { FIBER_PARAM, fiberPick, fibersOf, lookOf } from "./fiber";
import { FiberTag } from "./FiberTag";
import { textMatch } from "./GroupedList";
import { hasKind, KIND_PARAM, KindBar } from "./KindBar";
import { CableIcon, deviceIcon, roomIcon, shortKind, PlugTag } from "./kindIcons";
import { placePicks } from "./placePicks";
import { portTitle, roomLabel } from "./parts";

const STEP = 200;
const letters = { up: "A bis Z", down: "Z bis A" };
const SORTS = [
  { key: "von", label: "Anschluss", ...letters },
  { key: "nach", label: "Ziel", ...letters },
  { key: "eingetragen", label: "Eingetragen", up: "älteste zuerst", down: "neueste zuerst" },
] as const;
const GROUPS = [
  { key: "geraet", label: "nach Gerät" },
  { key: "raum", label: "nach Raum" },
  { key: "keine", label: "nicht gruppieren" },
] as const;

type Shown = "alle" | "offen";
const isOpen = (connection: Connection) => connection.open_ends.length > 0;
const counted = (count: number) => (count === 1 ? "1 Verbindung" : `${count} Verbindungen`);

/** Alle Filter der Liste; was zur Seite gehört, steht in der Adresse */
function useFilter(
  data: Cables,
  [text, setText]: readonly [string, (value: string) => void],
  sortGroup: SortGroup<SortBy, GroupBy>,
) {
  const [shown, setShown] = useState<Shown>("alle");
  const values = {
    site: useSearchParam(SITE_PARAM).slice(0, 40),
    area: useSearchParam(AREA_PARAM).slice(0, 40),
    kind: useSearchParam(KIND_PARAM).slice(0, 40),
    fiber: useSearchParam(FIBER_PARAM).slice(0, 40),
  };
  const { rooms, connections } = data;
  const [site, area] = placePicks<Connection>(
    data,
    connections,
    (row) => row.stops.map((stop) => roomOf(rooms, stop.room_id)),
    (row) => row.areas,
  );
  const fiber = fiberPick(connections, fibersOf);
  const found = textMatch(text);
  const hits = connections.filter(
    (row) =>
      found(connectionTexts(row, rooms)) &&
      (!values.site || site?.test(row, values.site)) &&
      (!values.area || area?.test(row, values.area)) &&
      (!values.fiber || fiber.test(row, values.fiber)),
  );
  const byStatus = hits.filter((row) => shown === "alle" || isOpen(row));
  const narrowed =
    text.trim() !== "" || shown !== "alle" || Object.values(values).some((value) => value !== "");
  return {
    values,
    shown,
    setShown,
    hits,
    kinds: byStatus.map((row) => row.kind),
    rows: byStatus.filter((row) => hasKind(row.kind, values.kind)),
    sites: site?.options ?? [],
    areas: area?.options ?? [],
    fibers: fiber.options,
    narrowed,
    reset:
      narrowed || sortGroup.changed
        ? () => {
            setText("");
            setShown("alle");
            replaceParams({
              [SITE_PARAM]: "",
              [AREA_PARAM]: "",
              [KIND_PARAM]: "",
              [FIBER_PARAM]: "",
            });
            sortGroup.reset();
          }
        : undefined,
  };
}

/** Offen ist zuerst nur die oberste Gruppe, nach Suche oder Filter jede */
function useOpenGroups(groups: readonly ViewGroup[], all: boolean, resetKey: string) {
  const [state, setState] = useState<{ key: string; set: Record<string, boolean> }>({
    key: resetKey,
    set: {},
  });
  const set = state.key === resetKey ? state.set : {};
  const isShown = (key: string) => set[key] ?? (all || key === groups[0]?.key);
  return {
    isShown,
    every: groups.every(({ key }) => isShown(key)),
    toggle: (key: string) => setState({ key: resetKey, set: { ...set, [key]: !isShown(key) } }),
    setAll: (open: boolean) =>
      setState({ key: resetKey, set: Object.fromEntries(groups.map(({ key }) => [key, open])) }),
  };
}

/** Zeigt höchstens so viele Zeilen; Gruppen dahinter kommen erst mit „Weitere anzeigen“ */
function cut(groups: readonly ViewGroup[], isShown: (key: string) => boolean, limit: number) {
  let left = limit;
  return groups.flatMap((group) => {
    if (left <= 0) {
      return [];
    }
    const views = isShown(group.key) ? group.views.slice(0, left) : [];
    left -= views.length;
    return [{ ...group, shown: views }];
  });
}

function Head({
  group,
  by,
  data,
  open,
  onToggle,
}: {
  group: ViewGroup;
  by: GroupBy;
  data: Cables;
  open: boolean;
  onToggle: () => void;
}) {
  const { head, views } = group;
  const room = roomOf(data.rooms, head.room_id);
  const byRoom = by === "raum";
  const kinds = [
    ...new Map(views.map(({ connection }) => [connection.kind, connection.kind_text])),
  ];
  return (
    <header>
      <h3>
        <button type="button" className="connection-head" aria-expanded={open} onClick={onToggle}>
          <Icon name={open ? "pfeil-unten" : "pfeil-rechts"} small />
          <span className="kind-tile">
            <Icon name={byRoom ? roomIcon(room ?? { kind: "" }) : deviceIcon(head.device_kind)} />
          </span>
          <span className="connection-name">
            <strong className="dns-wrap">
              {byRoom ? (room ? roomLabel(room) : "Ohne Raum") : head.device}
            </strong>
            <span className="cell-sub">
              {byRoom
                ? room && `${room.section}, ${room.floor}`
                : [head.kind_text, room && roomLabel(room), head.place].filter(Boolean).join(" · ")}
            </span>
          </span>
          {room && <SiteTag site={siteById(data.sites, room.site_id)} small />}
          <span className="connection-sum">
            {kinds.map(([kind, label]) => (
              <span key={kind}>
                <CableIcon kind={kind} />
                {views.filter(({ connection }) => connection.kind === kind).length}{" "}
                {shortKind(label)}
              </span>
            ))}
          </span>
        </button>
      </h3>
      {!byRoom && (
        <Link
          to={devicePath(head.device_id)}
          className="button button-secondary"
          aria-label={`Gerät öffnen: ${head.device}`}
        >
          Gerät öffnen
        </Link>
      )}
    </header>
  );
}

function Row({
  view,
  by,
  data,
  current,
  onOpen,
}: {
  view: View;
  by: GroupBy;
  data: Cables;
  current: boolean;
  onOpen: () => void;
}) {
  const { from } = view;
  return (
    <li>
      <button
        type="button"
        className="connection-row"
        aria-haspopup="dialog"
        aria-current={current ? "true" : undefined}
        onClick={onOpen}
      >
        <span className="connection-from">
          {by !== "geraet" && (
            <strong>
              <Icon name={deviceIcon(from.device_kind)} small />
              <span className="dns-wrap">{from.device}</span>
            </strong>
          )}
          <span>{portTitle("", from.port)}</span>
          <PlugTag plug={from.plug} kind={view.connection.kind} />
          <FiberTag fibers={fibersOf(view.connection)} />
          <span
            className="cable-line"
            {...lookOf(view.connection.kind, ...fibersOf(view.connection))}
            aria-hidden="true"
          />
        </span>
        <ConnectionPath view={view} />
        <ConnectionTarget view={view} rooms={data.rooms} />
      </button>
    </li>
  );
}

/** Reiter „Verbindungen“: je Zeile ein ganzer Weg, vom Anschluss bis zum Ziel gezeichnet. */
export function ConnectionsTab({
  data,
  round,
  search,
  selected,
  onMessage,
  onReload,
}: {
  data: Cables;
  /** zählt hoch, wenn sich etwas geändert hat */
  round: number;
  search: readonly [string, (value: string) => void];
  /** Kennung der Verbindung im Blatt; 0: keine */
  selected: number;
  onMessage: (message: FeedbackMessage) => void;
  onReload: () => void;
}) {
  const sortGroup = useSortGroup<SortBy, GroupBy>({
    storageKey: "werkbank-verbindungen-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "von", up: true },
    group: "geraet",
  });
  const filter = useFilter(data, search, sortGroup);
  const by = sortGroup.group;
  const groups = groupViews(filter.rows, { by, sort: sortGroup.sort, rooms: data.rooms });
  const view = JSON.stringify([search[0].trim(), filter.values, filter.shown, by]);
  const open = useOpenGroups(groups, filter.narrowed || by === "keine", view);
  const more = useShowMore(STEP, `${view}|${sortGroup.sort.key}`);
  const visible = cut(groups, open.isShown, more.limit);
  const count = (list: readonly number[]) => list.reduce((sum, value) => sum + value, 0);

  if (data.connections.length === 0) {
    return (
      <p className="panel panel-empty">
        Es ist noch nichts verbunden. Öffne ein Gerät unter{" "}
        <Link to={RACK_DEVICES_PATH}>Infrastruktur</Link>, klick auf einen Anschluss und verbinde
        ihn.
      </p>
    );
  }
  // Geblättert wird, wie es dasteht; an zwei Enden gezeigt zählt eine Verbindung einmal
  const order = [
    ...new Set(groups.flatMap(({ views }) => views.map(({ connection }) => connection))),
  ];
  const current = data.connections.find((row) =>
    row.stops.some((stop) => stop.port_id === selected),
  );
  const at = order.findIndex((row) => row === current);
  const select = (id: number) => replaceParams({ weg: String(id) });
  const stepTo = (index: number) => {
    const next = at < 0 ? undefined : order[index];
    return next ? () => select(next.id) : null;
  };
  const exportRows = () =>
    void exportConnections(filter.narrowed ? order.map((row) => row.id) : null).catch(
      (problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
        }),
    );

  return (
    <>
      <FilterBar<Shown>
        search={{
          label: "Suchen",
          value: search[0],
          placeholder: "Gerät, Dose, Raum, Bezeichnung …",
          onChange: search[1],
        }}
        status={{
          label: "Anzeigen",
          value: filter.shown,
          onChange: filter.setShown,
          options: [
            { value: "alle", label: "Alle", count: filter.hits.length },
            { value: "offen", label: "Ziel offen", count: filter.hits.filter(isOpen).length },
          ],
        }}
        onReset={filter.reset}
        extra={<SortGroupFields state={sortGroup} />}
        chips={<KindBar kinds={filter.kinds} />}
        moreActive={Object.values(filter.values).filter(Boolean).length}
        more={
          <>
            {(filter.sites.length > 0 || filter.values.site !== "") && (
              <PickField
                label="Standort"
                value={filter.values.site}
                options={filter.sites}
                onChange={(value) => replaceParams({ [SITE_PARAM]: value })}
              />
            )}
            {(filter.areas.length > 0 || filter.values.area !== "") && (
              <PickField
                label="Bereich"
                value={filter.values.area}
                options={filter.areas}
                onChange={(value) => replaceParams({ [AREA_PARAM]: value })}
              />
            )}
            {(filter.fibers.length > 0 || filter.values.fiber !== "") && (
              <PickField
                label="Fasertyp"
                value={filter.values.fiber}
                options={filter.fibers}
                onChange={(value) => replaceParams({ [FIBER_PARAM]: value })}
              />
            )}
          </>
        }
      />
      <div className="list-head">
        <p role="status" className="small budget-muted">
          {filter.narrowed
            ? `${filter.rows.length} von ${counted(data.connections.length)}`
            : counted(data.connections.length)}
        </p>
        <span className="list-head-actions">
          {by !== "keine" && groups.length > 1 && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => open.setAll(!open.every)}
            >
              {open.every ? "Alle zuklappen" : "Alle aufklappen"}
            </button>
          )}
          <button type="button" className="button button-secondary" onClick={exportRows}>
            Excel-Export
          </button>
        </span>
      </div>
      {groups.length === 0 && (
        <p className="panel panel-empty">Nichts passt zu Suche und Filter.</p>
      )}
      <div className="connection-groups">
        {visible.map((group) => (
          <section key={group.key} className="connection-group">
            {by !== "keine" && (
              <Head
                group={group}
                by={by}
                data={data}
                open={open.isShown(group.key)}
                onToggle={() => open.toggle(group.key)}
              />
            )}
            {group.shown.length > 0 && (
              <ul data-von={by === "geraet" ? undefined : "geraet"}>
                {group.shown.map((row) => (
                  <Row
                    key={`${row.connection.id} ${row.from.port_id}`}
                    view={row}
                    by={by}
                    data={data}
                    current={row.connection === current}
                    onOpen={() => select(row.connection.id)}
                  />
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
      <ShowMore
        shown={count(visible.map(({ shown }) => shown.length))}
        total={count(groups.map(({ key, views }) => (open.isShown(key) ? views.length : 0)))}
        onMore={more.more}
        onAll={more.all}
      />
      {selected > 0 && !current && (
        <p role="alert" className="panel panel-empty">
          Diese Verbindung gibt es nicht mehr.
        </p>
      )}
      {current && (
        <ConnectionSheet
          connection={current}
          cables={data.cables}
          round={round}
          paging={{
            position: at + 1,
            total: order.length,
            onPrev: stepTo(at - 1),
            onNext: stepTo(at + 1),
          }}
          onChanged={(message) => {
            onMessage({ kind: "status", text: message });
            onReload();
          }}
          onClose={() => replaceParams({ weg: "" })}
        />
      )}
    </>
  );
}
