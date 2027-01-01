import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { errorText } from "../../api";
import { DropButton } from "../../components/DropButton";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { useModal } from "../../components/nav/useModal";
import { navigate } from "../../router";
import {
  fetchWiring,
  roomPath,
  type FROM_LOCATIONS,
  type RoomData,
  type Side,
  type WayStop,
  type Wiring,
} from "./api";
import {
  croppedTo,
  planOf,
  startsOf,
  traceOf,
  type Section,
  type Trace,
  type Wire,
} from "./cableLayout";
import { ART_NAMES, artLook, artOf } from "./fiber";
import { CableSide } from "./CableSide";
import {
  fitting,
  MOST_RACKS_3D,
  mergedWires,
  roomsFrom,
  sectionOf,
  useExtraRooms,
  wiresIn,
  type ShownRoom,
} from "./cableRooms";
import { CableStage, type Choice } from "./CableStage";
import { useFullScreen } from "./fullScreen";
import { RoomChoice } from "./RoomPicker";
import { roomLabel } from "./parts";
import { SceneLost } from "./scene/SceneLost";
import type { SceneProps } from "./scene/SceneStage";
import { useTargets, type Targets } from "./cableTargets";
import { fittedIn } from "./layout";

const NONE: Choice = { device: null, port: null };

function SceneMissing({ onFlat }: SceneProps) {
  return (
    <SceneLost onFlat={onFlat}>
      Die 3D-Ansicht konnte nicht geladen werden. Lade die Seite neu und versuch es noch einmal.
    </SceneLost>
  );
}

// three.js ist groß und wird erst geladen, wenn jemand 3D öffnet
const SceneStage = lazy(() =>
  import("./scene/SceneStage").catch(() => ({ default: SceneMissing })),
);

function useWiring(room: number, round: number) {
  const [wiring, setWiring] = useState<Wiring | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    fetchWiring(room).then(
      (result) => {
        if (active) {
          setWiring(result);
          setProblem(null);
        }
      },
      (reason: unknown) =>
        active && setProblem(errorText(reason, "Die Kabel konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [room, round]);
  return { wiring, problem };
}

/** Esc hebt die Auswahl auf, außer in einem Dialog oder einer offenen Auswahlliste */
function useClearOnEscape(active: boolean, onChoose: (choice: Choice) => void) {
  const latest = useRef(onChoose);
  useEffect(() => {
    latest.current = onChoose;
  });
  useEffect(() => {
    if (!active) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      const busy =
        document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]') ??
        (event.target instanceof Element ? event.target.closest("select, input") : null);
      if (event.key === "Escape" && !event.defaultPrevented && !busy) {
        latest.current(NONE);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active]);
}

const portIn = (stops: readonly WayStop[], room: number) =>
  stops.find((stop) => stop.room?.id === room)?.port_id;

/** Was zu sehen ist: Räume, Kabel und der gewählte Weg, jeweils nur bei Änderung neu */
function useShown(rooms: readonly ShownRoom[], targets: Targets | null, choice: Choice) {
  const own = useMemo(() => wiresIn(rooms), [rooms]);
  // Eine feste Leitung steht in beiden Räumen; einmal zeichnen genügt
  const all = useMemo(() => mergedWires([own, targets?.wires ?? []]), [own, targets]);
  const sections = useMemo(
    () => [...rooms.map(sectionOf), ...(targets?.sections ?? [])],
    [rooms, targets],
  );
  const exits = useMemo(() => {
    // Steht das Ziel daneben, braucht es keine Schilder zu anderen Räumen
    if (targets && targets.sections.length > 0 && !targets.incomplete) {
      return [];
    }
    const ports = new Set(sections.flatMap((section) => section.ports.map((port) => port.id)));
    return own.filter((wire) => !ports.has(wire.a) || !ports.has(wire.b));
  }, [own, sections, targets]);
  const names = useMemo(() => {
    const devices = new Map(
      sections.flatMap(({ racks }) =>
        racks.flatMap((view) => fittedIn(view).map((device) => [device.id, device.name] as const)),
      ),
    );
    return new Map(
      sections.flatMap(({ ports }) =>
        ports.map((port) => {
          const device = devices.get(port.device_id) ?? "";
          return [port.id, { device, port: port.name }] as const;
        }),
      ),
    );
  }, [sections]);
  const trace = useMemo(() => {
    if (choice.port !== null) {
      // Bei Strom leuchtet der ganze Weg bis zur USV, auch durch die Leisten hindurch
      const supply = targets?.way.supply?.routes.flatMap(({ stops }) => stops) ?? [];
      return traceOf(all, [choice.port, ...supply.map((stop) => stop.port_id)]);
    }
    if (choice.device === null) {
      return null;
    }
    const ports = rooms.flatMap(({ wiring }) => wiring.ports);
    return traceOf(all, startsOf(choice.device, ports, all));
  }, [choice.port, choice.device, rooms, all, targets]);
  return { own, all, sections, exits, names, trace };
}

/** Lage der flachen Zeichnung; am Handy untereinander und mit Ziel nur die Racks am Weg */
function useFlatPlan(
  sections: readonly Section[],
  exits: readonly Wire[],
  targets: Targets | null,
  side: Side,
) {
  const phone = useMediaQuery(PHONE_QUERY);
  return useMemo(() => {
    const stops = targets?.way.stops ?? [];
    // Auch der Rahmen, durch dessen Kassette das Kabel läuft
    const onWay = new Set(
      stops.flatMap(({ device_id, via }) => [device_id, via?.cassette?.device_id ?? device_id]),
    );
    const whole = sections.filter((section) => !section.part);
    const crop = phone && whole.length === 1 && sections.length > 1;
    const drawn = crop ? sections.map((section) => croppedTo(section, onWay)) : sections;
    const known = new Set(whole.flatMap(({ ports }) => ports.map((port) => port.id)));
    const leaving = stops.filter((stop) => known.has(stop.port_id)).at(-1);
    // Das Ziel steht unter dem Rack, von dem der Weg kommt
    const column = Math.max(
      0,
      ...drawn.map(({ part, racks }) =>
        part
          ? 0
          : racks.findIndex((view) =>
              fittedIn(view).some((device) => device.id === leaving?.device_id),
            ),
      ),
    );
    return planOf(drawn, exits, side, phone, column);
  }, [sections, exits, targets, side, phone]);
}

/** Flache Zeichnung; eigene Komponente, damit 3D ihre Lage nicht umsonst berechnet */
function FlatStage({
  sections,
  exits,
  targets,
  side,
  ...rest
}: {
  sections: readonly Section[];
  exits: readonly Wire[];
  targets: Targets | null;
  side: Side;
  wires: readonly Wire[];
  trace: Trace | null;
  choice: Choice;
  full: boolean;
  onFull: () => void;
  onChoose: (choice: Choice) => void;
  onRoom: (room: number) => void;
}) {
  return <CableStage plan={useFlatPlan(sections, exits, targets, side)} {...rest} />;
}

/**
 * Gerät wählen, Räume wählen, Kabelarten ein- und ausblenden: in der Leiste der Seite, immer in
 * einer Zeile. Wird es eng, stehen die Kabelarten hinter „Arten“ (Container-Query in styles.css).
 */
function CableTools({
  rooms,
  value,
  chosen,
  arts,
  off,
  onDevice,
  onOff,
  onRooms,
}: {
  rooms: readonly ShownRoom[];
  /** Nummern der weiteren Räume */
  value: readonly number[];
  chosen: number | undefined;
  arts: readonly string[];
  off: readonly string[];
  onDevice: (device: number | null) => void;
  onOff: (off: string[]) => void;
  onRooms: (rooms: number[]) => void;
}) {
  const [first] = rooms;
  const toggle = (art: string) =>
    onOff(off.includes(art) ? off.filter((entry) => entry !== art) : [...off, art]);
  // Solange nirgends ein Fasertyp steht, genügt „LWL“
  const nameOf = (art: string) =>
    art === "lwl" && !arts.some((entry) => entry.startsWith("lwl-")) ? "LWL" : ART_NAMES[art];
  const visible = arts.filter((art) => !off.includes(art)).length;
  return (
    <div className="cable-tools" data-arten={arts.length}>
      <select
        className="field-control"
        aria-label="Gerät"
        value={chosen ? String(chosen) : ""}
        onChange={(event) => onDevice(Number(event.target.value) || null)}
      >
        <option value="">Gerät wählen …</option>
        {rooms.map(({ data }) =>
          data.racks.map((view) => (
            <optgroup
              key={view.rack.id}
              label={
                rooms.length > 1
                  ? `${roomLabel(data.room)}, Rack ${view.rack.name}`
                  : `Rack ${view.rack.name}`
              }
            >
              {fittedIn(view).map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name}
                </option>
              ))}
            </optgroup>
          )),
        )}
      </select>
      {first && <RoomChoice own={first.data.room} value={value} onChange={onRooms} />}
      {arts.length > 1 && (
        <>
          <div className="cable-arts" role="group" aria-label="Kabel zeigen">
            {arts.map((art) => (
              <button
                key={art}
                type="button"
                className="chip chip-filter cable-art"
                {...artLook(art)}
                aria-pressed={!off.includes(art)}
                onClick={() => toggle(art)}
              >
                {nameOf(art)}
              </button>
            ))}
            <InfoTip term="racks.kabelverlauf" />
          </div>
          <DropButton
            label="Arten"
            name={`Arten: Kabel zeigen, ${visible} von ${arts.length}`}
            className="cable-arts-narrow"
          >
            {() => (
              <>
                {arts.map((art) => (
                  <label key={art} className="check-label cable-art" {...artLook(art)}>
                    <input
                      type="checkbox"
                      checked={!off.includes(art)}
                      onChange={() => toggle(art)}
                    />
                    {nameOf(art)}
                  </label>
                ))}
                <InfoTip term="racks.kabelverlauf" />
              </>
            )}
          </DropButton>
        </>
      )}
    </div>
  );
}

const NO_ROOMS: readonly ShownRoom[] = [];

/** Eigener Raum und die dazu gewählten; 3D zeigt nur so viele, wie flüssig bleiben */
function useRooms(data: RoomData, others: string, round: number, solid: boolean) {
  const { wiring, problem } = useWiring(data.room.id, round);
  const ids = useMemo(() => roomsFrom(others, data.room.id), [others, data.room.id]);
  const { rooms: extra, missing } = useExtraRooms(ids, round);
  const wanted = useMemo(
    () =>
      wiring
        ? [{ data, wiring }, ...extra.filter((room) => ids.includes(room.data.room.id))]
        : NO_ROOMS,
    [data, wiring, extra, ids],
  );
  const rooms = useMemo(() => (solid ? fitting(wanted, MOST_RACKS_3D) : wanted), [solid, wanted]);
  return {
    wiring,
    problem,
    ids,
    rooms,
    missing,
    left: wanted.length - rooms.length,
    cut: (rooms[0]?.data.racks.length ?? 0) < data.racks.length && rooms.length > 0,
  };
}

/**
 * Raum › Kabel und 3D: Racks nebeneinander mit allen Kabeln. Ein gewählter Anschluss, ein Kabel
 * oder ein Gerät hebt seine Wege hervor; führt ein Weg in einen anderen Raum, steht hinter einem
 * Trenner das Rack dort. Alles in der Zeichnung geht auch über „Gerät“ und die Seitenleiste.
 */
export function CableView({
  slot,
  data,
  side,
  solid = false,
  others = "",
  choice,
  round,
  from,
  onChoose,
  onRooms,
  onFlat,
  onChanged,
}: {
  /** Platz für die Werkzeuge in der Leiste der Seite */
  slot: HTMLElement | null;
  data: RoomData;
  side: Side;
  /** in 3D */
  solid?: boolean;
  /** weitere ganze Räume, wie in der Adresse: „6,7“ */
  others?: string;
  choice: Choice;
  round: number;
  from?: typeof FROM_LOCATIONS;
  onChoose: (choice: Choice) => void;
  onRooms: (rooms: number[]) => void;
  onFlat: () => void;
  onChanged: (message: string) => void;
}) {
  const { wiring, problem, ids, rooms, missing, left, cut } = useRooms(data, others, round, solid);
  const whole = useMemo(
    () => new Set([data.room.id, ...rooms.map((r) => r.data.room.id)]),
    [data, rooms],
  );
  const targets = useTargets([...whole], choice.port, round);
  const [off, setOff] = useState<readonly string[]>([]);
  useClearOnEscape(choice.port !== null || choice.device !== null, onChoose);

  const [full, setFull] = useFullScreen();
  const section = useRef<HTMLElement>(null);
  useModal(section, full, () =>
    choice.port !== null || choice.device !== null ? onChoose(NONE) : setFull(false),
  );
  const { own, all, sections, exits, names, trace } = useShown(rooms, targets, choice);
  // Ein gewählter Weg bleibt ganz, auch wenn seine Art ausgeblendet ist
  const shown = useMemo(
    () =>
      all.filter(
        (wire) => !off.includes(artOf(wire.kind, wire.fiber)) || trace?.wires.has(wire.key),
      ),
    [all, off, trace],
  );

  if (problem || !wiring) {
    return problem ? (
      <p role="alert" className="panel panel-empty">
        {problem}
      </p>
    ) : (
      <Loading page />
    );
  }

  const found = new Set(own.map((wire) => artOf(wire.kind, wire.fiber)));
  const arts = Object.keys(ART_NAMES).filter((art) => found.has(art));
  const devices = rooms.flatMap((room) => room.data.racks.flatMap(fittedIn));
  // Über einen Link kommt oft nur der Anschluss mit
  const onPort = rooms
    .flatMap((room) => room.wiring.ports)
    .find((port) => port.id === choice.port)?.device_id;
  const chosen = devices.find((device) => device.id === (choice.device ?? onPort));
  const stage = {
    sections,
    exits,
    wires: shown,
    trace,
    choice,
    full,
    onFull: () => setFull(!full),
    onChoose,
    onRoom: (room: number) => {
      const port = portIn(targets?.way.stops ?? [], room);
      navigate(roomPath(room, { from, solid, cables: port ? { port } : true }));
    },
  };
  return (
    <>
      {slot &&
        createPortal(
          <CableTools
            rooms={rooms}
            value={ids}
            chosen={chosen?.id}
            arts={arts}
            off={off}
            onDevice={(device) => onChoose({ device, port: null })}
            onOff={setOff}
            onRooms={onRooms}
          />,
          slot,
        )}
      {missing > 0 && (
        <p className="hint-box hint-warn" role="status">
          {missing === 1 ? "Ein gewählter Raum konnte" : `${missing} gewählte Räume konnten`} nicht
          geladen werden.
        </p>
      )}
      {cut && (
        <p className="hint-box" role="status">
          3D zeigt nur die ersten {MOST_RACKS_3D} von {data.racks.length} Racks dieses Raums, unter
          „Kabel“ siehst du alle.
        </p>
      )}
      {left > 0 && (
        <p className="hint-box" role="status">
          3D zeigt höchstens {MOST_RACKS_3D} Racks auf einmal.{" "}
          {left === 1 ? "Ein gewählter Raum fehlt" : `${left} gewählte Räume fehlen`} hier, unter
          „Kabel“ siehst du alle.
        </p>
      )}
      <section
        ref={section}
        className="panel cable-view"
        data-voll={full || undefined}
        role={full ? "dialog" : undefined}
        aria-modal={full || undefined}
        aria-label="Kabel im Raum"
      >
        {solid ? (
          <Suspense fallback={<Loading page className="cable-stage" />}>
            <SceneStage {...stage} whole={whole} onFlat={onFlat} />
          </Suspense>
        ) : (
          <FlatStage {...stage} targets={targets} side={side} />
        )}
        <CableSide
          rooms={rooms}
          wires={own}
          names={names}
          targets={targets}
          choice={choice}
          device={chosen}
          round={round}
          from={from}
          solid={solid}
          onChoose={onChoose}
          onChanged={onChanged}
        />
      </section>
    </>
  );
}
