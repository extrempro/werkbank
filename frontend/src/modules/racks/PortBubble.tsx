import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ApiError, errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { IconButton } from "../../components/IconButton";
import { useModal } from "../../components/nav/useModal";
import { fetchWay, type Port, type Way } from "./api";
import { askDisconnect } from "./askDisconnect";
import { ConnectForm } from "./CableForms";
import { portTitle } from "./parts";
import { POE_WAY_OUT } from "./poe";

/** Abstand zum Rand des Fensters und zwischen Kachel und Blase */
const EDGE = 8;
const GAP = 10;
/** Ein Klick hierauf schließt die Blase nicht: andere Anschlüsse verschieben sie nur */
const KEEPS_OPEN = "[data-port], [data-port-bild], [data-port-zeile], .feedback";

/** Wo ein Anschluss gewählt wurde */
export type PortSource = "kachel" | "bild" | "liste";
const ANCHORS: Record<PortSource, (id: number) => string> = {
  kachel: (id) => `[data-port="${id}"]`,
  bild: (id) => `[data-port-bild="${id}"]`,
  liste: (id) => `[data-port-zeile="${id}"] .link-title`,
};

interface Place {
  top: number;
  left: number;
  /** Lage der Spitze, vom linken Rand der Blase */
  arrow: number;
  above: boolean;
}

const dialogOpen = () => document.querySelector('[aria-modal="true"]') !== null;

/** Lage neben `anchor`: darunter, sonst darüber. Passt sie in ein niedriges Fenster an
 *  keine der beiden Stellen, steht sie darunter und kommt beim Scrollen ins Bild */
function placeAt(anchor: HTMLElement, box: HTMLElement): Place {
  const own = anchor.getBoundingClientRect();
  // Unter dem ganzen Paar, damit der Nachbar unter der Kachel frei bleibt
  const pair = (anchor.closest(".port-column") ?? anchor).getBoundingClientRect();
  const width = box.offsetWidth;
  const height = box.offsetHeight;
  const center = own.left + own.width / 2;
  const left = Math.max(EDGE, Math.min(center - 40, window.innerWidth - width - EDGE));
  const head = document.querySelector(".app-header")?.getBoundingClientRect().bottom ?? 0;
  const above =
    pair.bottom + GAP + height + EDGE > window.innerHeight && pair.top - GAP - height >= head;
  return {
    top: above ? pair.top - GAP - height : pair.bottom + GAP,
    left,
    arrow: Math.max(14, Math.min(center - left, width - 14)),
    above,
  };
}

/**
 * Blase am angeklickten Anschluss: was dort steckt, die VLANs und was man tun kann. Die Seite
 * bleibt dabei stehen. Am Handy dasselbe als Blatt von unten.
 */
export function PortBubble({
  port,
  device,
  from,
  round,
  net,
  onClose,
  onWay,
  onLabel,
  onVlans,
  onChanged,
  onError,
}: {
  port: Port;
  /** Name des Geräts */
  device: string;
  /** Dort steht die Blase */
  from: PortSource;
  /** zählt hoch, wenn sich am Gerät etwas geändert hat */
  round: number;
  /** VLANs am Anschluss */
  net: ReactNode;
  onClose: () => void;
  onWay: () => void;
  onLabel: () => void;
  /** ohne Angabe gibt es „VLANs eintragen“ nicht */
  onVlans?: () => void;
  onChanged: (message: string) => void;
  onError: (message: string) => void;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [way, setWay] = useState<Way | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const [ask, confirmDialog] = useConfirm();
  useModal(box, phone, onClose, heading);

  useEffect(() => {
    let active = true;
    fetchWay(port.id).then(
      (result) => {
        if (active) {
          setWay(result);
          setFailed(null);
        }
      },
      (problem: unknown) =>
        active &&
        setFailed(
          problem instanceof ApiError && problem.status === 404
            ? "Diesen Anschluss gibt es nicht mehr."
            : "Der Weg konnte nicht geladen werden.",
        ),
    );
    return () => {
      active = false;
    };
  }, [port.id, round]);

  const anchor = useCallback(
    () =>
      document.querySelector<HTMLElement>(ANCHORS[from](port.id)) ??
      // Nicht jeder Anschluss steht auf dem Foto oder in der Liste, eine Kachel hat jeder
      document.querySelector<HTMLElement>(ANCHORS.kachel(port.id)),
    [from, port.id],
  );
  useLayoutEffect(() => {
    if (phone) {
      return;
    }
    const update = () => {
      const at = anchor();
      if (at && box.current) {
        setPlace(placeAt(at, box.current));
      }
    };
    // Nur wer über einen Link kommt, hat die Kachel noch nicht im Bild
    const rect = anchor()?.getBoundingClientRect();
    if (rect && (rect.bottom < 0 || rect.top > window.innerHeight)) {
      anchor()?.scrollIntoView?.({ block: "center" });
    }
    update();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (box.current) {
      watch?.observe(box.current);
    }
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      watch?.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor, phone]);

  const placed = place !== null;
  useEffect(() => {
    if (placed && !phone) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [placed, phone]);
  // Nach dem Verbinden oder Trennen ist der gedrückte Knopf weg; der Fokus bleibt in der Blase
  useEffect(() => {
    if (way && document.activeElement === document.body && !dialogOpen()) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [way]);

  useEffect(() => {
    if (phone) {
      return;
    }
    const outside = (target: EventTarget | null) =>
      target instanceof Element &&
      !dialogOpen() &&
      !box.current?.contains(target) &&
      !target.closest(KEEPS_OPEN);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !dialogOpen()) {
        // Auf dem Foto gibt es nichts zu fokussieren, die Kachel steht für denselben Anschluss
        const home = from === "bild" ? ANCHORS.kachel(port.id) : ANCHORS[from](port.id);
        document.querySelector<HTMLElement>(home)?.focus({ preventScroll: true });
        onClose();
      }
    };
    const onLeave = (event: Event) => {
      if (outside(event.target)) {
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onLeave);
    document.addEventListener("focusin", onLeave);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onLeave);
      document.removeEventListener("focusin", onLeave);
    };
  }, [from, onClose, phone, port.id]);

  const name = portTitle(device, port.name);
  const start = way?.stops.find((stop) => stop.port_id === way.port_id);
  const mounted = start?.room != null;
  const cable = way?.cable;
  const [first, last] = [way?.stops[0], way?.stops.at(-1)];
  const content = (
    <>
      <div className="port-bubble-head">
        <h2 ref={heading} tabIndex={-1}>
          {portTitle("", port.name)}
          {port.label && <small> · {port.label}</small>}
        </h2>
        <IconButton icon="schliessen" label="Schließen" onClick={onClose} />
      </div>
      <div className="port-bubble-end">
        {port.connected ? (
          <>
            <p>
              <strong>{port.connected}</strong>
            </p>
            {cable?.label && <p className="small">Kabel {cable.label}</p>}
          </>
        ) : (
          <p>
            {way && !mounted
              ? "Das Gerät ist nicht eingebaut. Bau es zuerst in ein Rack ein, dann lässt es sich verbinden."
              : "Frei, hier steckt kein Kabel."}
          </p>
        )}
        {way && way.stops.length > 2 && first && last && (
          <p className="small">
            Von {portTitle(first.device, first.port)} bis {portTitle(last.device, last.port)}
          </p>
        )}
        {port.run && <p className="small">Hinten feste Leitung {port.run.name}</p>}
        {port.access_point && <p className="small">Access Point {port.access_point}</p>}
      </div>
      {net}
      {way?.poe_hint && (
        <p className="hint-box hint-warn">
          {way.poe_hint} {POE_WAY_OUT}
        </p>
      )}
      {failed && <p role="alert">{failed}</p>}
      {!way && !failed && <p role="status">Wird geladen …</p>}
      {way && (
        <div className="actions">
          {!cable && way.can_connect && mounted && (
            <button
              type="button"
              className="button button-primary"
              onClick={() => setConnecting(true)}
            >
              Verbinden
            </button>
          )}
          {way.stops.length > 1 && (
            <button
              type="button"
              className={cable ? "button button-primary" : "button button-secondary"}
              onClick={onWay}
            >
              Ganzer Weg
            </button>
          )}
          {onVlans && (
            <button type="button" className="button button-secondary" onClick={onVlans}>
              VLANs eintragen
            </button>
          )}
          {way.can_label && (
            <button type="button" className="button button-secondary" onClick={onLabel}>
              Beschriften
            </button>
          )}
          {cable?.can_edit && (
            <button
              type="button"
              className="button button-secondary button-danger"
              onClick={() =>
                askDisconnect(ask, name, cable, onChanged, (problem) =>
                  onError(errorText(problem, "Das Kabel ließ sich nicht trennen.")),
                )
              }
            >
              Kabel trennen
            </button>
          )}
        </div>
      )}
    </>
  );
  return (
    <>
      {phone ? (
        <div
          className="sheet-backdrop"
          onMouseDown={(event) => event.target === event.currentTarget && onClose()}
        >
          <div
            ref={box}
            className="sheet port-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={name}
          >
            {content}
          </div>
        </div>
      ) : (
        <div
          ref={box}
          className="port-bubble"
          role="dialog"
          aria-label={name}
          data-oben={place?.above || undefined}
          style={
            place
              ? ({
                  top: place.top,
                  left: place.left,
                  "--pfeil-x": `${place.arrow}px`,
                } as CSSProperties)
              : { visibility: "hidden", top: 0, left: 0 }
          }
        >
          {content}
        </div>
      )}
      {connecting && start && (
        <ConnectForm
          port={start}
          onCancel={() => setConnecting(false)}
          onSaved={(text) => {
            setConnecting(false);
            onChanged(text);
          }}
        />
      )}
      {confirmDialog}
    </>
  );
}
