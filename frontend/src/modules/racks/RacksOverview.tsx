import { useState } from "react";
import { PHONE_QUERY } from "../../components/FilterBar";
import { Link } from "../../components/Link";
import { siteMark, SiteTag, type SiteOption } from "../../components/SiteTag";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { roomPath, type ListedRack, type TechRoom } from "./api";
import { heText } from "./layout";
import { geraete, racks, roomLabel } from "./parts";
import type { RackFilter } from "./rackFilter";
import { byPlace } from "./rackOrder";
import { freeOf, gapsOf, seated, slotHits } from "./rackSpace";
import { roomCount, SiteToggle } from "./RoomPicker";
import { roomsBySite, type SiteRooms } from "./roomList";

/** Räume je Schritt */
const STEP = 200;
/** So viele Räume ohne Rack stehen gleich da, der Rest auf Knopfdruck */
const FIRST_EMPTY = 6;

/** Was unter dem Rack steht: der freie Platz, mit „Platz für“ die Antwort darauf */
function spaceText(rack: ListedRack, need: number): string {
  if (need > 0) {
    return rack.gap >= need ? `bis ${heText(rack.gap)} HE` : "passt nicht";
  }
  return freeOf(rack) === 0 ? "voll" : `${heText(freeOf(rack))} HE frei`;
}

/** Ein Rack als kleine Zeichnung; ein Klick öffnet es in seinem Raum. */
function MiniRack({ rack, search, need }: { rack: ListedRack; search: string; need: number }) {
  const hits = slotHits(rack, search);
  const [first] = hits;
  const found = new Set(hits.map((slot) => slot.id));
  const fits = need > 0 && rack.gap >= need;
  const place = (unit: number, units: number) => ({
    bottom: `calc(${unit - 1} * var(--he))`,
    height: `calc(${units} * var(--he))`,
  });
  return (
    <li className="mini-rack" data-passt={need > 0 ? (fits ? "ja" : "nein") : undefined}>
      <Link
        to={roomPath(rack.room.id, first ? { device: first.id } : { rack: rack.id })}
        title={`${rack.name}: ${heText(rack.used)} von ${rack.units} HE belegt, ${geraete(rack.devices)}`}
      >
        <span
          className="mini-front"
          aria-hidden="true"
          style={{ height: `calc(${rack.units} * var(--he))` }}
        >
          {fits &&
            gapsOf(rack)
              .filter((gap) => gap.units >= need)
              .map((gap) => (
                <i
                  key={`frei-${gap.unit}`}
                  className="mini-gap"
                  style={place(gap.unit, gap.units)}
                />
              ))}
          {seated(rack).map((slot) => (
            <i
              key={slot.id}
              data-passiv={!slot.active || undefined}
              data-treffer={found.has(slot.id) || undefined}
              style={place(slot.unit, slot.units)}
            />
          ))}
        </span>
        <strong>{rack.name}</strong> <small>{spaceText(rack, need)}</small>
        {first && (
          <>
            {" "}
            <small className="mini-hit">
              {first.name}
              {hits.length > 1
                ? ` + ${hits.length - 1} weitere`
                : first.unit !== null && `, HE ${heText(first.unit)}`}
            </small>
          </>
        )}
      </Link>
    </li>
  );
}

/** Räume ohne Rack in einer Zeile: Mehr als ihr Name ist über sie nicht zu sagen. */
function EmptyRooms({ rooms, all }: { rooms: readonly TechRoom[]; all: boolean }) {
  const [open, setOpen] = useState(false);
  const shown = all || open ? rooms : rooms.slice(0, FIRST_EMPTY);
  return (
    <div className="rooms-empty">
      <span>Noch ohne Rack:</span>
      <ul>
        {shown.map((room) => (
          <li key={room.id}>
            <Link to={roomPath(room.id)}>{roomLabel(room)}</Link>{" "}
            <small>
              {room.section} · {room.floor}
            </small>
          </li>
        ))}
      </ul>
      {shown.length < rooms.length && (
        <button
          type="button"
          className="button button-ghost button-dense"
          onClick={() => setOpen(true)}
        >
          {rooms.length - shown.length} weitere zeigen
        </button>
      )}
    </div>
  );
}

function siteNote(rooms: number, own: readonly ListedRack[], need: number): string {
  if (own.length === 0) {
    return roomCount(rooms);
  }
  const free = own.reduce((sum, rack) => sum + freeOf(rack), 0);
  return `${roomCount(rooms)} · ${racks(own.length)}${need > 0 ? " mit Platz" : ` · ${heText(free)} HE frei`}`;
}

/** Breite der Kachel nach der Zahl der Racks, damit sie nebeneinander stehen */
const tileWidth = (count: number) => (count > 4 ? "voll" : count > 2 ? "doppelt" : undefined);

/**
 * Alle Technikräume je Standort, jeder mit seinen Racks als kleine Zeichnung: Man sieht, wie voll
 * sie sind, wo ein gesuchtes Gerät steckt und (mit „Platz für“) wo noch etwas hinpasst.
 */
export function RacksOverview({
  filter,
  sites: options,
}: {
  filter: RackFilter;
  sites: readonly SiteOption[];
}) {
  const { near, hits, rooms, need, search, filtered, status } = filter;
  // Am Handy zuerst die Standorte, sonst rollt man durch alle Räume
  const [closed, setClosed] = useState<readonly number[]>(() => {
    const sites = [...new Set(rooms.map((room) => room.site_id))];
    return window.matchMedia?.(PHONE_QUERY).matches && sites.length > 1 ? sites : [];
  });
  const more = useShowMore(
    STEP,
    `${search.trim()}|${status}|${filter.site}|${filter.area}|${need}`,
  );
  const inRoom = new Map<number, ListedRack[]>();
  for (const rack of [...near].sort(byPlace)) {
    inRoom.set(rack.room.id, [...(inRoom.get(rack.room.id) ?? []), rack]);
  }
  const sites = roomsBySite(rooms);
  const visible = new Set(
    sites.flatMap((site) => site.rooms.map((room) => room.id)).slice(0, more.limit),
  );
  if (rooms.length === 0) {
    return <p className="panel panel-empty">Nichts passt zu Suche und Filter.</p>;
  }

  const section = (site: SiteRooms) => {
    // Beim Suchen bleibt kein Treffer in einem zugeklappten Standort verborgen
    const open = filtered || !closed.includes(site.id);
    const shown = site.rooms.filter((room) => visible.has(room.id));
    const filled = shown.filter((room) => inRoom.has(room.id));
    const empty = shown.filter((room) => !inRoom.has(room.id));
    return (
      <section key={site.id} className="room-tiles-site" aria-label={site.name}>
        <SiteToggle
          name={<SiteTag site={siteMark(options, site)} />}
          open={open}
          note={siteNote(
            site.rooms.length,
            hits.filter((rack) => rack.room.site_id === site.id),
            need,
          )}
          onToggle={() =>
            setClosed(open ? [...closed, site.id] : closed.filter((id) => id !== site.id))
          }
        />
        {open && filled.length > 0 && (
          <ul className="room-tiles">
            {filled.map((room) => {
              const inside = inRoom.get(room.id) ?? [];
              return (
                <li key={room.id} className="room-tile" data-breite={tileWidth(inside.length)}>
                  <div className="room-tile-head">
                    <Link to={roomPath(room.id)}>{roomLabel(room)}</Link>
                    <span className="small">
                      {room.section} · {room.floor}
                    </span>
                  </div>
                  <ul className="mini-racks" aria-label={`Racks in ${roomLabel(room)}`}>
                    {inside.map((rack) => (
                      <MiniRack key={rack.id} rack={rack} search={search} need={need} />
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
        {open && empty.length > 0 && <EmptyRooms rooms={empty} all={status === "ohne-rack"} />}
      </section>
    );
  };

  return (
    <>
      {sites.filter((site) => site.rooms.some((room) => visible.has(room.id))).map(section)}
      <ShowMore shown={visible.size} total={rooms.length} onMore={more.more} onAll={more.all} />
    </>
  );
}
