import { Link } from "../../components/Link";
import { devicePath, runPath, type WayStop } from "./api";
import { cableText } from "./cassettes";
import { fiberText, lookOf } from "./fiber";
import { portTitle, roomLabel } from "./parts";
import { poeText } from "./poe";

/** Stationen, die im selben Raum liegen, gehören in einen Kasten */
export function byRoom(stops: readonly WayStop[]): WayStop[][] {
  const out: WayStop[][] = [];
  for (const stop of stops) {
    const last = out.at(-1);
    if (last && last[0]?.room?.id === stop.room?.id) {
      last.push(stop);
    } else {
      out.push([stop]);
    }
  }
  return out;
}

const RUN_WORDS: Record<string, string> = { lwl: "Faserpaar", kupfer: "Verlegekabel" };

/** Verbindung zur Station davor; die Farbe trägt nichts allein, der Text nennt die Art. */
export function Via({ stop }: { stop: WayStop }) {
  const { via } = stop;
  if (!via) {
    return null;
  }
  return (
    <span className="way-via" {...lookOf(via.kind, via.fiber)} data-verbindung={via.type}>
      <span className="way-via-text">
        {via.type === "strecke" ? (
          <>
            Feste Leitung <Link to={runPath(via.id)}>{via.name}</Link>,{" "}
            {RUN_WORDS[via.kind] ?? "Nr."} {via.no}
            {via.fiber && ` · ${fiberText(via.fiber)}`}
          </>
        ) : via.type === "leitung" ? (
          "Leitung in den Raum"
        ) : (
          [cableText(via.name, via.cassette), fiberText(via.fiber)].filter(Boolean).join(" · ")
        )}
      </span>
    </span>
  );
}

/** Eine Station des Wegs; führt zum Gerät mit diesem Anschluss. */
export function StopLink({
  stop,
  to = devicePath(stop.device_id, stop.port_id),
  current = false,
  note,
}: {
  stop: WayStop;
  to?: string;
  current?: boolean;
  /** weitere Zeile, z. B. über welchen Eingang der Strom kommt */
  note?: string;
}) {
  return (
    <Link to={to} className="way-stop" aria-current={current ? "true" : undefined}>
      <strong>{stop.device}</strong>
      <span>
        {portTitle("", stop.port)}
        {stop.label && ` · ${stop.label}`}
        {stop.poe && ` · ${poeText(stop)}`}
      </span>
      <span className="small">
        {stop.kind_text}, {stop.place}
      </span>
      {note && <span className="small">{note}</span>}
    </Link>
  );
}

/** Stationen der Reihe nach, je Raum ein Kasten */
export function Stations({
  stops,
  current,
  stopPath,
  through,
}: {
  stops: readonly WayStop[];
  /** Anschluss, von dem der Weg ausgeht */
  current: number;
  stopPath: (stop: WayStop) => string;
  /** Nur bei Strom: über welchen Eingang die Leiste versorgt wird, je Anschluss */
  through?: ReadonlyMap<number, WayStop>;
}) {
  return (
    <ol className="way-rooms">
      {byRoom(stops).map((group) => {
        const [head] = group;
        return (
          <li key={head?.port_id} className="way-room-item">
            {head && <Via stop={head} />}
            <div className="way-room">
              <h3>{head?.room ? roomLabel(head.room) : "Ohne Raum"}</h3>
              <ol className="way-stops">
                {group.map((stop, index) => {
                  const inlet = through?.get(stop.port_id);
                  return (
                    <li key={stop.port_id}>
                      {index > 0 && <Via stop={stop} />}
                      <StopLink
                        stop={stop}
                        to={stopPath(stop)}
                        current={stop.port_id === current || inlet?.port_id === current}
                        note={inlet && `Strom über ${portTitle("", inlet.port)}`}
                      />
                    </li>
                  );
                })}
              </ol>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
