import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { DropButton } from "../../components/DropButton";
import { PHONE_QUERY } from "../../components/FilterBar";
import { Icon } from "../../components/Icon";
import { Link } from "../../components/Link";
import { SearchField } from "../../components/SearchField";
import { ROOM_KINDS, roomPath, type FROM_LOCATIONS, type RoomKind, type TechRoom } from "./api";
import { MOST_ROOMS, useRoomList, type RoomLists } from "./cableRooms";
import { racks, roomLabel } from "./parts";
import { linkedRooms, matchesRoom, rackCounts, roomsBySite, runCount } from "./roomList";
import { Loading } from "../../components/Loading";

/** Darstellung auf der Seite eines Raums */
export type Display = "racks" | "kabel" | "3d";

/** So viele verbundene Räume stehen gleich da, der Rest auf Knopfdruck */
const FIRST_LINKED = 8;
const KINDS: { value: RoomKind | ""; label: string }[] = [
  { value: "", label: "Alle" },
  { value: "serverraum", label: "Serverräume" },
  { value: "verteiler", label: ROOM_KINDS.verteiler },
];

/** Eine Zeile der Liste: Name, Ort und Racks, rechts die Verbindung zum eigenen Raum */
type RowOf = (room: TechRoom, withSite: boolean) => ReactNode;

/** Pfeil hoch und runter gehen durch Suche und Räume; Tab geht wie überall auch */
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
    return;
  }
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      "input[type=search], .room-picker-list :is(a, button, input:enabled)",
    ),
  ];
  const at = items.findIndex((item) => item === document.activeElement);
  const next = items[at + (event.key === "ArrowDown" ? 1 : -1)];
  if (at >= 0 && next) {
    event.preventDefault();
    next.focus();
  }
}

/** Räume mit einer festen Leitung zum eigenen, immer ganz oben */
function LinkedRooms({
  own,
  rooms,
  all,
  row,
  action,
}: {
  own: TechRoom;
  rooms: readonly TechRoom[];
  /** beim Suchen gleich alle zeigen */
  all: boolean;
  row: RowOf;
  action: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const shown = all || open ? rooms : rooms.slice(0, FIRST_LINKED);
  return (
    <section aria-label="Verbundene Räume">
      <div className="room-picker-group">
        <h3>
          Verbunden mit {roomLabel(own)} <span>{rooms.length}</span>
        </h3>
        {action}
      </div>
      <ul>{shown.map((room) => row(room, room.site_id !== own.site_id))}</ul>
      {shown.length < rooms.length && (
        <button
          type="button"
          className="button button-ghost button-dense"
          onClick={() => setOpen(true)}
        >
          Alle {rooms.length} verbundenen zeigen
        </button>
      )}
    </section>
  );
}

/** Alle Räume, je Standort zum Aufklappen; der eigene Standort ist offen und steht zuerst */
function SiteSections({
  own,
  rooms,
  value,
  row,
}: {
  own: TechRoom;
  rooms: readonly TechRoom[];
  value: readonly number[];
  row: RowOf;
}) {
  const [open, setOpen] = useState<readonly number[]>([own.site_id]);
  const sites = roomsBySite([...rooms]).sort(
    (left, right) => Number(right.id === own.site_id) - Number(left.id === own.site_id),
  );
  return (
    <section aria-label="Alle Räume">
      <div className="room-picker-group">
        <h3>
          Alle Räume nach Standort <span>{rooms.length}</span>
        </h3>
      </div>
      {sites.map((site) => {
        const shown = open.includes(site.id);
        const chosen = site.rooms.filter((room) => value.includes(room.id)).length;
        return (
          <div key={site.id}>
            <SiteToggle
              name={site.name}
              open={shown}
              note={`${chosen > 0 ? `${chosen} gewählt, ` : ""}${roomCount(site.rooms.length)}`}
              onToggle={() =>
                setOpen(shown ? open.filter((id) => id !== site.id) : [...open, site.id])
              }
            />
            {shown && <ul>{site.rooms.map((room) => row(room, false))}</ul>}
          </div>
        );
      })}
    </section>
  );
}

export const roomCount = (count: number) => (count === 1 ? "1 Raum" : `${count} Räume`);

/** Kopf eines Standorts zum Auf- und Zuklappen */
export function SiteToggle({
  name,
  open,
  note,
  onToggle,
}: {
  name: ReactNode;
  open: boolean;
  note: string;
  onToggle: () => void;
}) {
  return (
    <button type="button" className="room-site" aria-expanded={open} onClick={onToggle}>
      <Icon name={open ? "pfeil-unten" : "pfeil-rechts"} />
      <span>{name}</span>
      <small>{note}</small>
    </button>
  );
}

interface PickerProps {
  own: TechRoom;
  /** Mehrere Räume ankreuzen; ohne `onChange` führt jede Zeile in ihren Raum */
  value?: readonly number[];
  onChange?: (rooms: number[]) => void;
  /** Adresse eines Raums */
  target?: (room: TechRoom) => string;
  onClose: () => void;
}

/** Suche, Art und Räume; die Daten kommen erst beim Öffnen */
function RoomPicker(props: PickerProps) {
  const { lists, failed } = useRoomList();
  const box = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<RoomKind | "">("");
  // Gleich tippen können; am Handy verdeckte die Tastatur sonst die Räume
  useEffect(() => {
    if (!window.matchMedia(PHONE_QUERY).matches) {
      box.current?.querySelector("input")?.focus();
    }
  }, []);
  return (
    <div ref={box} className="room-picker" onKeyDown={moveFocus}>
      <div className="room-picker-head">
        <SearchField
          label="Raum suchen"
          value={search}
          onChange={setSearch}
          placeholder="Raum, Etage oder Standort …"
          noPanel
        />
        <div className="chips" role="group" aria-label="Art des Raums">
          {KINDS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              className="chip chip-filter"
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {lists ? (
        <PickerList {...props} lists={lists} search={search.trim()} kind={kind} />
      ) : failed ? (
        <p role="alert" className="room-picker-note">
          Die Räume konnten nicht geladen werden.
        </p>
      ) : (
        <Loading className="loading-inset" />
      )}
    </div>
  );
}

function PickerList({
  own,
  value = [],
  onChange,
  target,
  onClose,
  lists,
  search,
  kind,
}: PickerProps & { lists: RoomLists; search: string; kind: RoomKind | "" }) {
  const counts = rackCounts(lists.racks);
  const links = linkedRooms(lists.runs, own.id);
  // Neben den eigenen stellen lässt sich nur ein Raum mit Racks
  const possible = onChange
    ? lists.rooms.filter((room) => room.id !== own.id && counts.has(room.id))
    : lists.rooms;
  const hits = possible.filter(
    (room) => (kind === "" || room.kind === kind) && matchesRoom(room, search),
  );
  // Der eigene Standort zuerst, sonst wie in der Liste darunter
  const linked = roomsBySite(hits.filter((room) => links.has(room.id)))
    .sort((left, right) => Number(right.id === own.site_id) - Number(left.id === own.site_id))
    .flatMap((site) => site.rooms);
  const rest = hits.filter((room) => !links.has(room.id));
  // Der eigene Raum zählt mit
  const free = MOST_ROOMS - 1 - value.length;
  const fresh = linked.filter((room) => !value.includes(room.id)).map((room) => room.id);

  const row: RowOf = (room, withSite) => {
    const link = links.get(room.id);
    const count = counts.get(room.id) ?? 0;
    const text = (
      <>
        <span className="room-row-text">
          <span className="room-row-name">{roomLabel(room)}</span>
          <span className="room-row-place">
            {[withSite && room.site, room.section, room.floor, count ? racks(count) : "kein Rack"]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        {room.id === own.id && <span className="room-row-link">hier</span>}
        {link && (
          <span className="room-row-link">
            <Icon name="link" />
            {link.kinds.join(", ")}, {runCount(link.runs)}
          </span>
        )}
      </>
    );
    const on = value.includes(room.id);
    return (
      <li key={room.id}>
        {onChange ? (
          <label className="room-row" data-gewaehlt={on || undefined}>
            <input
              type="checkbox"
              className="check"
              checked={on}
              disabled={!on && free <= 0}
              onChange={() =>
                onChange(on ? value.filter((id) => id !== room.id) : [...value, room.id])
              }
            />
            {text}
          </label>
        ) : (
          <Link
            to={target?.(room) ?? roomPath(room.id)}
            className="room-row"
            aria-current={room.id === own.id ? "page" : undefined}
          >
            {text}
          </Link>
        )}
      </li>
    );
  };

  return (
    <>
      <div className="room-picker-list">
        <p role="status" className={hits.length > 0 ? "visually-hidden" : "room-picker-note"}>
          {hits.length > 0
            ? roomCount(hits.length)
            : possible.length > 0
              ? "Kein Raum passt dazu."
              : "In keinem anderen Raum steht ein Rack."}
        </p>
        {linked.length > 0 && (
          <LinkedRooms
            own={own}
            rooms={linked}
            all={search !== ""}
            row={row}
            action={
              onChange &&
              fresh.length > 0 &&
              free > 0 && (
                <button
                  type="button"
                  className="button button-ghost button-dense"
                  onClick={() => onChange([...value, ...fresh.slice(0, free)])}
                >
                  {fresh.length > free ? `Die ersten ${free} dazu` : "Alle dazu"}
                </button>
              )
            }
          />
        )}
        {links.size === 0 && search === "" && hits.length > 0 && (
          <p className="room-picker-note">
            Von {roomLabel(own)} führt keine feste Leitung in einen anderen Raum.
          </p>
        )}
        {search === ""
          ? hits.length > 0 && <SiteSections own={own} rooms={hits} value={value} row={row} />
          : rest.length > 0 && (
              <section aria-label="Weitere Räume">
                <div className="room-picker-group">
                  <h3>
                    {linked.length > 0 ? "Weitere Treffer" : "Treffer"} <span>{rest.length}</span>
                  </h3>
                </div>
                <ul>{rest.map((room) => row(room, true))}</ul>
              </section>
            )}
      </div>
      {onChange && (
        <div className="room-picker-foot">
          <span role="status">
            {value.length + 1} von höchstens {MOST_ROOMS} Räumen
          </span>
          {value.length > 0 && (
            <button type="button" className="button button-ghost" onClick={() => onChange([])}>
              Aufheben
            </button>
          )}
          <button type="button" className="button button-secondary" onClick={onClose}>
            Fertig
          </button>
        </div>
      )}
    </>
  );
}

/** Überschrift der Raumseite: Der Name des Raums öffnet die Auswahl, die Darstellung bleibt */
export function RoomSwitch({
  own,
  from,
  display,
}: {
  own: TechRoom;
  from?: typeof FROM_LOCATIONS;
  display: Display;
}) {
  const target = (room: TechRoom) =>
    roomPath(room.id, {
      from,
      cables: display === "racks" ? undefined : true,
      solid: display === "3d",
    });
  return (
    <DropButton
      heading
      className="room-switch"
      name={`${roomLabel(own)}, Raum wechseln`}
      sheet="Raum wechseln"
      label={
        <>
          <span>{roomLabel(own)}</span>
          <Icon name="pfeil-unten" />
        </>
      }
    >
      {(close) => <RoomPicker own={own} target={target} onClose={close} />}
    </DropButton>
  );
}

/** „Räume auswählen“: weitere ganze Räume neben dem eigenen zeigen */
export function RoomChoice({
  own,
  value,
  onChange,
}: {
  own: TechRoom;
  value: readonly number[];
  onChange: (rooms: number[]) => void;
}) {
  const count = value.length > 0 ? ` (${value.length + 1})` : "";
  return (
    <DropButton
      label={`Räume${count}`}
      name={`Räume auswählen${count}`}
      sheet="Räume auswählen"
      className="cable-rooms"
    >
      {(close) => <RoomPicker own={own} value={value} onChange={onChange} onClose={close} />}
    </DropButton>
  );
}
