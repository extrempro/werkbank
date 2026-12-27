import { useEffect, useMemo, useRef, useState } from "react";
import { errorText } from "../../api";
import { Field } from "../../components/Field";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { useModal } from "../../components/nav/useModal";
import { navigate } from "../../router";
import {
  fetchWiring,
  PORT_KINDS,
  roomPath,
  type FROM_LOCATIONS,
  type RoomData,
  type Side,
  type WayStop,
  type Wiring,
} from "./api";
import { croppedTo, planOf, traceOf, wiresOf, type Section } from "./cableLayout";
import { artOf } from "./CablePlan";
import { CableSide } from "./CableSide";
import { CableStage, type Choice } from "./CableStage";
import { useTargets, type Targets } from "./cableTargets";
import { fittedIn } from "./layout";

const NONE: Choice = { device: null, port: null };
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

/** Vollbild: füllt das Fenster und, wo der Browser es erlaubt, den ganzen Bildschirm */
function useFullScreen() {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) {
      return;
    }
    const onLeave = () => document.fullscreenElement ?? setFull(false);
    document.addEventListener("fullscreenchange", onLeave);
    const leave = () => document.exitFullscreen().catch(() => undefined);
    let open = true;
    // Am iPhone gibt es das nicht, dort bleibt es beim gefüllten Fenster
    document.documentElement.requestFullscreen?.().then(
      () => (open ? undefined : leave()),
      () => undefined,
    );
    return () => {
      open = false;
      document.removeEventListener("fullscreenchange", onLeave);
      if (document.fullscreenElement) {
        void leave();
      }
    };
  }, [full]);
  return [full, setFull] as const;
}

const portIn = (stops: readonly WayStop[], room: number) =>
  stops.find((stop) => stop.room?.id === room)?.port_id;

/** Was gezeichnet wird: Kabel, Lage und der gewählte Weg, jeweils nur bei Änderung neu */
function useDrawing(
  data: RoomData,
  wiring: Wiring | null,
  targets: Targets | null,
  side: Side,
  choice: Choice,
) {
  const phone = useMediaQuery(PHONE_QUERY);
  const own = useMemo(() => (wiring ? wiresOf(wiring) : []), [wiring]);
  const all = useMemo(() => {
    const known = new Set(own.map((wire) => wire.key));
    // Eine Strecke steht in beiden Räumen; einmal zeichnen genügt
    const extra = (targets?.wires ?? []).filter(
      (wire) => !known.has(wire.key) && known.add(wire.key),
    );
    return [...own, ...extra];
  }, [own, targets]);
  const plan = useMemo(() => {
    const ports = wiring?.ports ?? [];
    const here: Section = { room: data.room, racks: data.racks, ports };
    const stops = targets?.way.stops ?? [];
    const far = targets?.sections ?? [];
    const onWay = new Set(stops.map((stop) => stop.device_id));
    const sections =
      phone && far.length > 0
        ? [here, ...far].map((section) => croppedTo(section, onWay))
        : [here, ...far];
    const known = new Set(ports.map((port) => port.id));
    const leaving = stops.filter((stop) => known.has(stop.port_id)).at(-1);
    const column = (sections[0]?.racks ?? []).findIndex((view) =>
      fittedIn(view).some((device) => device.id === leaving?.device_id),
    );
    // Steht das Ziel daneben, braucht es keine Schilder zu anderen Räumen
    const exits = far.length > 0 && !targets?.incomplete ? [] : own;
    return planOf(sections, exits, side, phone, Math.max(0, column));
  }, [data, wiring, own, targets, side, phone]);
  const trace = useMemo(() => {
    const starts =
      choice.port !== null
        ? [choice.port]
        : (wiring?.ports ?? [])
            .filter((port) => port.device_id === choice.device)
            .map((port) => port.id);
    return choice.port === null && choice.device === null ? null : traceOf(all, starts);
  }, [choice.port, choice.device, wiring, all]);
  return { own, all, plan, trace };
}

/**
 * Raum › Kabel: Racks nebeneinander mit allen Kabeln. Ein gewählter Anschluss, ein Kabel oder ein
 * Gerät hebt seine Wege hervor; führt ein Weg in einen anderen Raum, steht hinter einem Trenner
 * das Rack dort. Alles in der Zeichnung geht auch über „Gerät“ und die Seitenleiste daneben.
 */
export function CableView({
  data,
  side,
  choice,
  round,
  from,
  onChoose,
  onChanged,
}: {
  data: RoomData;
  side: Side;
  choice: Choice;
  round: number;
  from?: typeof FROM_LOCATIONS;
  onChoose: (choice: Choice) => void;
  onChanged: (message: string) => void;
}) {
  const { wiring, problem } = useWiring(data.room.id, round);
  const targets = useTargets(data.room.id, choice.port, round);
  const [off, setOff] = useState<readonly string[]>([]);
  useClearOnEscape(choice.port !== null || choice.device !== null, onChoose);

  const [full, setFull] = useFullScreen();
  const section = useRef<HTMLElement>(null);
  useModal(section, full, () =>
    choice.port !== null || choice.device !== null ? onChoose(NONE) : setFull(false),
  );
  const { own, all, plan, trace } = useDrawing(data, wiring, targets, side, choice);
  // Ein gewählter Weg bleibt ganz, auch wenn seine Art ausgeblendet ist
  const shown = useMemo(
    () => all.filter((wire) => !off.includes(artOf(wire.kind)) || trace?.wires.has(wire.key)),
    [all, off, trace],
  );

  if (problem || !wiring) {
    return problem ? (
      <p role="alert" className="panel panel-empty">
        {problem}
      </p>
    ) : (
      <p role="status">Wird geladen …</p>
    );
  }

  const arts = [...new Set(own.map((wire) => artOf(wire.kind)))];
  const devices = data.racks.flatMap(fittedIn);
  // Über einen Link kommt oft nur der Anschluss mit
  const onPort = wiring.ports.find((port) => port.id === choice.port)?.device_id;
  const chosen = devices.find((device) => device.id === (choice.device ?? onPort));
  return (
    <>
      <div className="cable-tools">
        <Field label="Gerät">
          {(control) => (
            <select
              {...control}
              value={chosen ? String(chosen.id) : ""}
              onChange={(event) =>
                onChoose({ device: Number(event.target.value) || null, port: null })
              }
            >
              <option value="">keins gewählt</option>
              {data.racks.map((view) => (
                <optgroup key={view.rack.id} label={`Rack ${view.rack.name}`}>
                  {fittedIn(view).map((device) => (
                    <option key={device.id} value={device.id}>
                      {device.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
        </Field>
        {arts.length > 1 && (
          <div className="field">
            <span className="field-info-head">
              <span className="field-label" id="kabel-arten">
                Kabel zeigen
              </span>
              <InfoTip term="racks.kabelverlauf" />
            </span>
            <div className="chips" role="group" aria-labelledby="kabel-arten">
              {arts.map((art) => (
                <button
                  key={art}
                  type="button"
                  className="chip chip-filter cable-art"
                  data-art={art}
                  aria-pressed={!off.includes(art)}
                  onClick={() =>
                    setOff(off.includes(art) ? off.filter((entry) => entry !== art) : [...off, art])
                  }
                >
                  {PORT_KINDS[art] ?? "eigene Arten"}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <section
        ref={section}
        className="panel cable-view"
        data-voll={full || undefined}
        role={full ? "dialog" : undefined}
        aria-modal={full || undefined}
        aria-label="Kabel im Raum"
      >
        <CableStage
          plan={plan}
          wires={shown}
          trace={trace}
          choice={choice}
          full={full}
          onFull={() => setFull(!full)}
          onChoose={onChoose}
          onRoom={(room) => {
            const port = portIn(targets?.way.stops ?? [], room);
            navigate(roomPath(room, { from, cables: port ? { port } : true }));
          }}
        />
        <CableSide
          data={data}
          wiring={wiring}
          wires={own}
          plan={plan}
          targets={targets}
          choice={choice}
          device={chosen}
          round={round}
          from={from}
          onChoose={onChoose}
          onChanged={onChanged}
        />
      </section>
    </>
  );
}
