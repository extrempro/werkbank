import { Icon } from "../../components/Icon";
import { useId, useState, type ReactNode } from "react";
import { PersonName } from "../../components/PersonName";
import { SearchField } from "../../components/SearchField";
import { racks } from "../racks/parts";
import { roomKindText, type PersonRef, type Room } from "./api";
import { RoomKey, type RoomPart } from "./RoomKey";
import { isHallway, isTech, roomTitle } from "./roomKinds";

/** Ab so vielen Räumen gruppiert die Liste nach dem Anfang der Raumnummer. */
export const GROUP_FROM = 13;

export type RoomFilter = "alle" | "frei" | "geraete" | "ohne";

const FILTERS: { id: RoomFilter; label: string; test: (room: Room) => boolean }[] = [
  { id: "alle", label: "Alle Räume", test: () => true },
  { id: "frei", label: "Freie Plätze", test: (room) => room.workplaces_free > 0 },
  { id: "geraete", label: "Mit Geräten", test: (room) => room.hardware > 0 },
  { id: "ohne", label: "Ohne Geräte", test: (room) => room.hardware === 0 },
];

/** Erste Nummer im Raumnamen, z. B. „205“ aus „R. 205 - Büro“ oder „2.14“ aus „2.14“. */
export function roomNumber(name: string): string | null {
  const found = /\d+(?:\.\d+)*/.exec(name);
  return found ? found[0] : null;
}

/**
 * Gruppe nach dem Anfang der Raumnummer: „2.14“ → „2.xx“, „205“ → „200–299“,
 * „52“ → „50–59“, „7“ → „0–9“; ohne Nummer oder mit mehr als vier Ziffern „Ohne Nummer“.
 * Der Schlüssel sortiert die Gruppen in Zahlenreihenfolge.
 */
export function roomGroup(name: string): { key: string; label: string } {
  const number = roomNumber(name);
  if (number === null || /\d{5,}/.test(number)) {
    return { key: "zzz", label: "Ohne Nummer" };
  }
  const dot = number.lastIndexOf(".");
  if (dot > 0) {
    const head = number.slice(0, dot);
    return { key: head.padStart(8, "0"), label: `${head}.xx` };
  }
  const value = Number(number);
  const step = number.length >= 3 ? 10 ** (number.length - 1) : 10;
  const start = Math.floor(value / step) * step;
  return { key: String(start).padStart(8, "0"), label: `${start}–${start + step - 1}` };
}

const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

function matches(room: Room, text: string): boolean {
  if (!text) {
    return true;
  }
  const needle = text.toLocaleLowerCase("de");
  return [
    room.name,
    room.description,
    roomKindText(room.kind),
    ...room.people.map((person) => person.name),
  ].some((value) => value.toLocaleLowerCase("de").includes(needle));
}

/** Belegung in Worten, leer ohne Arbeitsplätze. */
export function roomPlaces(room: Room): string {
  if (room.workplaces === 0) {
    return "";
  }
  const taken = room.workplaces - room.workplaces_free;
  return room.workplaces === 1
    ? taken === 1
      ? "1 Arbeitsplatz belegt"
      : "1 Arbeitsplatz, frei"
    : `${taken} von ${room.workplaces} Arbeitsplätzen belegt`;
}

/** So viele Zeichen an Namen stehen in einer Zeile; ein Avatar zählt etwa so viel wie sechs. */
const PEOPLE_CHARS = 60;
const AVATAR_CHARS = 6;

/** So viele Personen, wie in eine Zeile passen, bis zu zwei immer; Treffer der Suche zuerst. */
export function shownPeople(people: readonly PersonRef[], query: string): PersonRef[] {
  const needle = query.toLocaleLowerCase("de");
  const hit = (person: PersonRef) =>
    needle !== "" && person.name.toLocaleLowerCase("de").includes(needle);
  const sorted = [...people.filter(hit), ...people.filter((person) => !hit(person))];
  if (people.length <= 2) {
    return sorted;
  }
  let length = 0;
  const cut = sorted.findIndex((person, index) => {
    length += person.name.length + AVATAR_CHARS;
    return index > 0 && length > PEOPLE_CHARS;
  });
  return cut < 0 ? sorted : sorted.slice(0, cut);
}

/** Art und Nutzung; steht in der Beschreibung nur die Art, einmal. */
function roomUse(room: Room): string {
  // „Flur 2“ sagt es schon
  const kind =
    isHallway(room.kind) && roomTitle(room.name) === room.name ? "" : roomKindText(room.kind);
  return [kind, room.description === kind ? "" : room.description].filter(Boolean).join(" · ");
}

function devices(count: number): string {
  return count === 0 ? "–" : count === 1 ? "1 Gerät" : `${count} Geräte`;
}

/**
 * Räume einer Etage: Suche, Auswahl „Zeigen“, Technik vor Büros und bei vielen Büros Gruppen nach
 * Raumnummer. ``stock``: Plätze, Personen und Geräte sind bekannt (Recht „IT-Bestand“).
 */
export function RoomList({
  rooms,
  stock = true,
  rackCounts = null,
  emptyText,
  onOpen,
  onPoint,
  selectedId = null,
}: {
  rooms: Room[];
  stock?: boolean;
  /** Racks je Raum, wenn das Recht „Racks & Kabel“ da ist */
  rackCounts?: ReadonlyMap<number, number> | null;
  emptyText: string;
  onOpen: (room: Room) => void;
  /** Zeiger oder Fokus auf einer Zeile: Der Grundriss hebt den Raum hervor */
  onPoint?: (roomId: number | null) => void;
  /** Gewählter Raum: Seine Angaben stehen rechts neben dem Grundriss */
  selectedId?: number | null;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [filter, setFilter] = useState<RoomFilter>("alle");
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());

  if (rooms.length === 0) {
    return <p className="small room-list-head">{emptyText}</p>;
  }

  const query = text.trim();
  const found = rooms.filter((room) => matches(room, query));
  const test = FILTERS.find((entry) => entry.id === filter)?.test ?? (() => true);
  const shown = found.filter(test).sort((left, right) => collator.compare(left.name, right.name));
  const tech = shown.filter((room) => isTech(room.kind));
  const office = shown.filter((room) => !room.kind);
  const hallways = shown.filter((room) => isHallway(room.kind));
  const grouped = rooms.filter((room) => !room.kind).length >= GROUP_FROM;
  const groups: { key: string; label: string; rooms: Room[] }[] = [];
  for (const room of office) {
    const group = grouped ? roomGroup(room.name) : { key: "", label: "" };
    const last = groups.find((entry) => entry.key === group.key);
    if (last) {
      last.rooms.push(room);
    } else {
      groups.push({ ...group, rooms: [room] });
    }
  }
  groups.sort((left, right) => collator.compare(left.key, right.key));
  const summary =
    shown.length === rooms.length
      ? `${rooms.length} ${rooms.length === 1 ? "Raum" : "Räume"}`
      : `${shown.length} von ${rooms.length} Räumen`;

  const toggle = (key: string) => {
    const next = new Set(closed);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    setClosed(next);
  };

  const rows = (list: Room[]) => (
    <ul className="room-rows">
      {list.map((room) => (
        <li key={room.id}>
          <RoomEntry
            room={room}
            query={query}
            selected={room.id === selectedId}
            end={
              filter === "geraete" ? (
                devices(room.hardware)
              ) : isTech(room.kind) && rackCounts ? (
                <>
                  <FreePlaces room={room} />
                  {racks(rackCounts.get(room.id) ?? 0)}
                </>
              ) : room.workplaces > 0 ? (
                <Places room={room} />
              ) : null
            }
            onOpen={onOpen}
            onPoint={onPoint}
          />
        </li>
      ))}
    </ul>
  );

  return (
    <div className="room-list" role="group" aria-label="Räume dieser Etage">
      <div className="room-list-tools">
        <SearchField
          noPanel
          label="Raum suchen"
          placeholder={stock ? "Raum, Person" : "Raum, Art"}
          value={text}
          onChange={setText}
        />
        {stock && (
          <div className="filter-field">
            <label htmlFor={`${id}-zeigen`} className="visually-hidden">
              Zeigen
            </label>
            <select
              id={`${id}-zeigen`}
              value={filter}
              onChange={(event) => setFilter(event.target.value as RoomFilter)}
            >
              {FILTERS.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label} ({found.filter(entry.test).length})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <p
        className={shown.length === rooms.length ? "visually-hidden" : "small room-list-head"}
        role="status"
      >
        {summary}
      </p>
      {shown.length === 0 && (
        <p className="small room-list-empty">Kein Raum passt zur Suche und zur Auswahl.</p>
      )}
      {shown.length > 0 && (
        <div className="room-entry-head small" aria-hidden="true">
          <span>Raum</span>
          <span>Nutzung</span>
          <span>{stock ? "Personen" : ""}</span>
          <span>
            {filter === "geraete"
              ? "Geräte"
              : [stock && "Plätze", rackCounts && "Racks"].filter(Boolean).join(" / ")}
          </span>
        </div>
      )}
      {tech.length > 0 && (
        <section aria-labelledby={`${id}-technik`}>
          <PartHead id={`${id}-technik`} part="technik" count={tech.length} />
          {rows(tech)}
        </section>
      )}
      {office.length > 0 && (
        <section aria-labelledby={`${id}-buero`}>
          <PartHead id={`${id}-buero`} part="buero" count={office.length} />
          {grouped && groups.length > 1
            ? groups.map((group) => {
                const open = !closed.has(group.key);
                const listId = `${id}-${group.key}`;
                return (
                  <section key={group.key} className="room-group">
                    <h4 className="room-group-head">
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-controls={listId}
                        onClick={() => toggle(group.key)}
                      >
                        <Icon name={open ? "pfeil-unten" : "pfeil-rechts"} small />
                        <span className="room-group-label">
                          {group.label === "Ohne Nummer" ? "" : "Räume "}
                          {group.label}
                        </span>
                        <span className="small">
                          {group.rooms.length} {group.rooms.length === 1 ? "Raum" : "Räume"}
                        </span>
                      </button>
                    </h4>
                    <div id={listId} hidden={!open}>
                      {rows(group.rooms)}
                    </div>
                  </section>
                );
              })
            : rows(office)}
        </section>
      )}
      {hallways.length > 0 && (
        <section aria-labelledby={`${id}-flur`}>
          <PartHead id={`${id}-flur`} part="flur" count={hallways.length} />
          {rows(hallways)}
        </section>
      )}
    </div>
  );
}

/** Ein Raum als Zeile. Passt es nicht nebeneinander, stehen Name oder Personen in eigener Zeile. */
function RoomEntry({
  room,
  query,
  selected,
  end,
  onOpen,
  onPoint,
}: {
  room: Room;
  query: string;
  selected: boolean;
  /** rechts: Plätze, Racks oder Geräte */
  end: ReactNode;
  onOpen: (room: Room) => void;
  onPoint?: (roomId: number | null) => void;
}) {
  const use = roomUse(room);
  const people = shownPeople(room.people, query);
  const more = room.people.length - people.length;
  const length = people.reduce((sum, person) => sum + person.name.length + AVATAR_CHARS, 0);
  const own = use !== "" && use.length + length > 30;
  return (
    <button
      type="button"
      className={room.name.length > 9 ? "room-entry room-entry-long" : "room-entry"}
      aria-current={selected ? "true" : undefined}
      title={more > 0 ? room.people.map((person) => person.name).join(", ") : undefined}
      onClick={() => onOpen(room)}
      onPointerEnter={(event) => event.pointerType === "mouse" && onPoint?.(room.id)}
      onPointerLeave={() => onPoint?.(null)}
      onFocus={() => onPoint?.(room.id)}
      onBlur={() => onPoint?.(null)}
    >
      <span className="room-entry-name">{room.name}</span>
      <span className="room-entry-use">
        <span className="room-entry-what">{use}</span>
        {people.length > 0 && (
          <span className={own ? "room-entry-people room-entry-own" : "room-entry-people"}>
            {people.map((person) => (
              <PersonName
                key={`${person.oid ?? ""} ${person.name}`}
                oid={person.oid}
                name={person.name}
                link={false}
              />
            ))}
            {more > 0 && <span>+ {more} weitere</span>}
          </span>
        )}
      </span>
      {end && <span className="room-entry-end">{end}</span>}
    </button>
  );
}

/** „1 frei“; wie viele belegt sind, steht für Screenreader dabei. */
function FreePlaces({ room }: { room: Room }) {
  return (
    <>
      {room.workplaces_free > 0 && <b className="room-entry-free">{room.workplaces_free} frei</b>}
      {room.workplaces > 0 && <span className="visually-hidden">{roomPlaces(room)}</span>}
    </>
  );
}

/** Bis vier Plätze als Punkte wie im Grundriss, darüber als Zahl; vorgelesen immer in Worten. */
function Places({ room }: { room: Room }) {
  const taken = room.workplaces - room.workplaces_free;
  return (
    <>
      <FreePlaces room={room} />
      {room.workplaces <= 4 ? (
        <span className="room-entry-dots" aria-hidden="true">
          {Array.from({ length: room.workplaces }, (_, index) => (
            <span key={index} className={index < taken ? "plan-dot" : "plan-dot plan-dot-free"} />
          ))}
        </span>
      ) : (
        <span aria-hidden="true">
          {taken}/{room.workplaces}
        </span>
      )}
    </>
  );
}

const PART_TITLES: Record<RoomPart, string> = {
  technik: "Technik",
  buero: "Büro & übrige",
  flur: "Flure",
};

function PartHead({ id, part, count }: { id: string; part: RoomPart; count: number }) {
  return (
    <h3 id={id} className="room-part">
      <RoomKey part={part} />
      {PART_TITLES[part]}
      <span className="small">
        {count}
        <span className="visually-hidden">{count === 1 ? " Raum" : " Räume"}</span>
      </span>
    </h3>
  );
}
