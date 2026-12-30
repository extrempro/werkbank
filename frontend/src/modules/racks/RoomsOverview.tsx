import { useEffect, useState } from "react";
import { FilterBar } from "../../components/FilterBar";
import { Link } from "../../components/Link";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { fetchRuns, roomPath, type RacksData, type Run, type TechRoom } from "./api";
import { racks, roomLabel } from "./parts";
import { linkedRooms, matchesRoom, rackCounts, roomsBySite, runCount } from "./roomList";
import { roomCount, SiteToggle } from "./RoomPicker";
import { useKept } from "../../router";

const STEP = 200;
type Filter = "alle" | "serverraum" | "verteiler" | "ohne-rack";

/** Alle Technikräume je Standort, auch die noch ohne Rack; ein Klick öffnet den Raum. */
export function RoomsOverview({ data }: { data: RacksData }) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [search, setSearch] = useKept("suche");
  const [filter, setFilter] = useState<Filter>("alle");
  const [closed, setClosed] = useState<readonly number[]>([]);
  useEffect(() => {
    let active = true;
    fetchRuns().then(
      (result) => active && setRuns(result.runs),
      // Die Zahl der festen Leitungen ist nur ein Zusatz: Ohne sie bleibt die Liste vollständig
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);

  const counts = rackCounts(data.racks);
  const links = linkedRooms(runs, null);
  const test = (room: TechRoom, by: Filter) =>
    by === "alle" || (by === "ohne-rack" ? !counts.has(room.id) : room.kind === by);
  const needle = search.trim();
  const hits = data.rooms.filter((room) => test(room, filter) && matchesRoom(room, needle));
  const more = useShowMore(STEP, `${needle}|${filter}`);
  const sites = roomsBySite(hits);
  const visible = new Set(
    sites.flatMap((site) => site.rooms.map((room) => room.id)).slice(0, more.limit),
  );
  const filtered = needle !== "" || filter !== "alle";
  const option = (value: Filter, label: string) => ({
    value,
    label,
    count: data.rooms.filter((room) => test(room, value)).length,
  });

  return (
    <>
      <FilterBar<Filter>
        search={{
          label: "Suchen",
          value: search,
          placeholder: "Raum, Etage oder Standort …",
          onChange: setSearch,
        }}
        status={{
          label: "Anzeigen",
          value: filter,
          onChange: setFilter,
          options: [
            option("alle", "Alle"),
            option("serverraum", "Serverräume"),
            option("verteiler", "Etagenverteiler"),
            option("ohne-rack", "Ohne Rack"),
          ],
        }}
        onReset={
          filtered
            ? () => {
                setSearch("");
                setFilter("alle");
              }
            : undefined
        }
      />
      <div className="list-head">
        <p role="status" className="small budget-muted">
          {filtered
            ? `${hits.length} von ${data.rooms.length === 1 ? "1 Raum" : `${data.rooms.length} Räumen`}`
            : roomCount(data.rooms.length)}
        </p>
      </div>
      {hits.length === 0 && <p className="panel panel-empty">Nichts passt zu Suche und Filter.</p>}
      {sites
        .map((site) => ({ ...site, shown: site.rooms.filter((room) => visible.has(room.id)) }))
        .filter((site) => site.shown.length > 0)
        .map((site) => {
          // Beim Suchen bleibt kein Treffer in einem zugeklappten Standort verborgen
          const open = filtered || !closed.includes(site.id);
          return (
            <section key={site.id} className="room-cards-site" aria-label={site.name}>
              <SiteToggle
                name={site.name}
                open={open}
                note={roomCount(site.rooms.length)}
                onToggle={() =>
                  setClosed(open ? [...closed, site.id] : closed.filter((id) => id !== site.id))
                }
              />
              {open && (
                <ul className="room-cards">
                  {site.shown.map((room) => {
                    const count = counts.get(room.id) ?? 0;
                    const link = links.get(room.id);
                    return (
                      <li key={room.id} className="room-card" data-art={room.kind}>
                        <Link to={roomPath(room.id)}>{roomLabel(room)}</Link>
                        <span className="small">
                          {room.section} · {room.floor}
                        </span>
                        <span className="small">
                          {count > 0 ? racks(count) : "noch kein Rack"}
                          {link && ` · ${runCount(link.runs)}`}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      <ShowMore shown={visible.size} total={hits.length} onMore={more.more} onAll={more.all} />
    </>
  );
}
