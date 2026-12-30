import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PHONE_QUERY, useMediaQuery } from "../../../components/FilterBar";
import { useFullScreen } from "../fullScreen";
import { counted, kindText, type Net, type NetRoom, type NetUnit } from "../topology";
import { marksOf } from "../topologyMarks";
import { netSpaceOf, type NetSpace } from "../topologySpace";
import { NetScene, type NetHit } from "./NetScene";
import { SceneFrame } from "./SceneFrame";
import { SceneLost } from "./SceneLost";
import { useTheme } from "./useTheme";

export interface NetStageProps {
  net: Net;
  selected: NetUnit | null;
  /** Raum, dessen Ausfall zu sehen ist */
  room: NetRoom | null;
  vlan: number | null;
  onSelect: (id: number | null) => void;
  onRoom: (id: number) => void;
  /** Karte über der Fläche */
  card: ReactNode;
  /** zurück zum Netzplan */
  onFlat: () => void;
}

/** Text neben dem Zeiger */
function hitText({ unit, room, zone, site }: NetHit, space: NetSpace): string {
  if (unit) {
    return `${unit.name}, ${kindText(unit)}`;
  }
  const found = space.rooms.find(({ key }) => key === room);
  if (found) {
    return `${found.name}: ${counted(found.units.length, "Gerät", "Geräte")}`;
  }
  const place = space.sites.find(({ key }) => key === site);
  if (place) {
    const parts = place.zones.length > 1 ? [`${place.zones.length} Abschnitte`] : [];
    return `${[place.name, ...parts].join(", ")}, ${counted(place.units, "Gerät", "Geräte")}`;
  }
  const part = space.zones.find(({ key }) => key === zone);
  return part ? `${part.title} hervorheben` : "";
}

function Legend({ net, space }: { net: Net; space: NetSpace }) {
  return (
    <ul className="topo-legend">
      {space.leaders.slice(0, 3).map((unit, index) => (
        <li key={unit.id}>
          <i data-farbe={index} />
          an {unit.name}
        </li>
      ))}
      {space.ways.some(
        ({ lane, gate, tunnel, ha }) => lane === null && !gate && !tunnel && !ha,
      ) && (
        <li>
          <i /> andere Verbindung
        </li>
      )}
      {space.internet && (
        <li>
          <i data-farbe="internet" /> Internet (angenommen)
        </li>
      )}
      {net.data.tunnels.length > 0 && (
        <li>
          <i data-farbe="vpn" data-stand="vpn" /> VPN-Tunnel
        </li>
      )}
      {net.pairs.length > 0 && (
        <li>
          <i data-stand="ha" /> HA-Verbund
        </li>
      )}
      {net.data.links.some(({ status }) => status === "anders") && (
        <li>
          <i data-stand="anders" /> anders als eingetragen
        </li>
      )}
    </ul>
  );
}

/** Netzplan in 3D: Etagen übereinander, darauf die Räume. Wird erst beim Öffnen geladen. */
export default function NetStage({
  net,
  selected,
  room: failing,
  vlan,
  onSelect,
  onRoom,
  card,
  onFlat,
}: NetStageProps) {
  const scene = useRef<NetScene | null>(null);
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useFullScreen();
  const [level, setLevel] = useState<number | null>(null);
  const [pickedZone, setZone] = useState<string | null>(null);
  const [pickedSite, setSite] = useState<string | null>(null);
  const [near, setNear] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const phone = useMediaQuery(PHONE_QUERY);
  const theme = useTheme();
  const space = useMemo(() => netSpaceOf(net), [net]);
  // Nach dem Neuladen kann der gewählte Ort fehlen: dann wieder alles zeigen
  const zone = space.zones.some(({ key }) => key === pickedZone) ? pickedZone : null;
  const site = space.sites.some(({ key }) => key === pickedSite) ? pickedSite : null;
  const marks = useMemo(
    () => marksOf(net, selected, vlan, failing),
    [net, selected, vlan, failing],
  );
  const open = useMemo(() => new Set(net.open.map(({ unit_id }) => unit_id)), [net]);
  const room = selected
    ? (space.units.get(selected.id)?.room.key ?? null)
    : failing
      ? String(failing.id)
      : near;
  const hasCard = Boolean(card);
  const covered = useMemo(
    () => ({ right: hasCard && !phone ? 380 : 0, bottom: hasCard && phone ? 280 : 0 }),
    [hasCard, phone],
  );

  useEffect(() => {
    scene.current?.update({
      space,
      marks,
      selected: selected?.id ?? null,
      open,
      room,
      level,
      zone,
      site,
      round,
      covered,
      theme,
    });
  }, [space, marks, selected, open, room, level, zone, site, round, covered, theme]);
  useEffect(() => {
    void document.fonts?.ready.then(() => scene.current?.measureSigns());
  }, []);

  // Nur Orte, die es auf der gewählten Etage gibt, und umgekehrt
  const floors = space.levels.filter(({ level: at }) =>
    space.rooms.some(
      (entry) =>
        entry.level === at &&
        (zone === null || entry.zone.key === zone) &&
        (site === null || entry.zone.site === site),
    ),
  );
  const zones = space.zones.filter(({ key }) =>
    space.rooms.some(
      (entry) => entry.zone.key === key && (level === null || entry.level === level),
    ),
  );
  const show = (next: { level?: number | null; zone?: string | null; site?: string | null }) => {
    if (next.level !== undefined) {
      setLevel(next.level);
    }
    if (next.zone !== undefined || next.site !== undefined) {
      setZone(next.zone ?? null);
      setSite(next.site ?? null);
    }
    setNear(null);
    onSelect(null);
  };
  /** Klick auf einen Ort; hat er die gewählte Etage nicht, gelten wieder alle Etagen */
  const pick = (next: { zone: string | null } | { site: string | null }) => {
    const here = space.rooms.some(
      (entry) =>
        entry.level === level &&
        ("zone" in next
          ? next.zone === null || entry.zone.key === next.zone
          : next.site === null || entry.zone.site === next.site),
    );
    show(level === null || here ? next : { ...next, level: null });
  };
  const onHit = (clientX: number, clientY: number) => {
    const hit = scene.current?.hitAt(clientX, clientY);
    scene.current?.hover(null);
    if (hit?.unit) {
      setNear(null);
      onSelect(hit.unit.id);
    } else if (hit?.zone !== undefined) {
      pick({ zone: hit.zone === zone ? null : hit.zone });
    } else if (hit?.site !== undefined) {
      pick({ site: hit.site === site ? null : hit.site });
    } else if (net.rooms.has(Number(hit?.room))) {
      onRoom(Number(hit?.room));
    } else {
      setNear(hit?.room ?? null);
      onSelect(null);
    }
  };
  const textAt = (clientX: number, clientY: number) => {
    const hit = scene.current?.hitAt(clientX, clientY);
    scene.current?.hover(hit ?? null);
    return hit ? hitText(hit, space) : "";
  };

  if (failed) {
    return (
      <SceneLost button="Netzplan ansehen" onFlat={onFlat}>
        Dieser Browser kann die 3D-Ansicht nicht zeigen.
      </SceneLost>
    );
  }
  return (
    <section
      className="panel cable-view topo-view topo-space"
      data-voll={full || undefined}
      aria-label="Netzplan in 3D"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          setNear(null);
          onSelect(null);
        }
      }}
    >
      <div className="cable-stage">
        {(space.levels.length > 1 || space.zones.length > 1) && (
          <div className="topo-pick">
            {space.levels.length > 1 && (
              <label className="filter-field">
                Etage
                <select
                  value={level ?? ""}
                  onChange={(event) =>
                    show({ level: event.target.value === "" ? null : Number(event.target.value) })
                  }
                >
                  <option value="">alle</option>
                  {floors.map(({ level: at, name }) => (
                    <option key={at} value={at}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {space.zones.length > 1 && (
              <label className="filter-field">
                Ort
                <select
                  value={zone !== null ? `z${zone}` : site !== null ? `g${site}` : ""}
                  onChange={({ target: { value } }) =>
                    show(
                      value.startsWith("z")
                        ? { zone: value.slice(1) }
                        : { site: value.slice(1) || null },
                    )
                  }
                >
                  <option value="">alle</option>
                  {space.sites.map((entry) => {
                    const own = zones.filter((one) => one.site === entry.key);
                    return own.length === 0 ? null : entry.zones.length === 1 ? (
                      <option key={entry.key} value={`g${entry.key}`}>
                        {entry.name}
                      </option>
                    ) : (
                      <optgroup key={entry.key} label={entry.name}>
                        <option value={`g${entry.key}`}>{entry.name}, ganz</option>
                        {own.map(({ key, short }) => (
                          <option key={key} value={`z${key}`}>
                            {short}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              </label>
            )}
          </div>
        )}
        <SceneFrame
          sceneRef={scene}
          make={(box) => new NetScene(box)}
          label="3D-Ansicht der Räume mit ihren Switches und Leitungen"
          what="ein Gebäude, einen Abschnitt oder einen Raum, im Raum ein Gerät"
          full={full}
          onFull={() => setFull(!full)}
          onFailed={() => setFailed(true)}
          onHit={onHit}
          textAt={textAt}
          legend={<Legend net={net} space={space} />}
          buttons={
            <button
              type="button"
              className="chip chip-filter"
              onClick={() => {
                show({ level: null, zone: null });
                setRound(round + 1);
              }}
            >
              Alles zeigen
            </button>
          }
        >
          {card}
        </SceneFrame>
      </div>
    </section>
  );
}
