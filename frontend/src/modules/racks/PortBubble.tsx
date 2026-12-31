import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ApiError, errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { fetchWay, type Port, type Way } from "./api";
import { AnchorBubble } from "./AnchorBubble";
import { askDisconnect, askRemoveLine } from "./askDisconnect";
import { ConnectForm } from "./CableForms";
import { cableText } from "./cassettes";
import { portTitle } from "./parts";
import { POE_WAY_OUT } from "./poe";
import { takeOffers, type CableOffer } from "./topology";
import { Loading } from "../../components/Loading";

/** Wo ein Anschluss gewählt wurde */
export type PortSource = "kachel" | "bild" | "liste";
const ANCHORS: Record<PortSource, (id: number) => string> = {
  kachel: (id) => `[data-port="${id}"]`,
  bild: (id) => `[data-port-bild="${id}"]`,
  liste: (id) => `[data-port-zeile="${id}"] .link-title`,
};

/** Das andere Ende, z. B. „sw-2, Anschluss 11“ */
export const farEnd = (offer: CableOffer, port: number) =>
  offer.a_link?.port_id === port ? offer.b : offer.a;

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
  offer = null,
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
  /** Was der Switch hier sieht, solange noch kein Kabel eingetragen ist */
  offer?: CableOffer | null;
  onClose: () => void;
  onWay: () => void;
  onLabel: () => void;
  /** ohne Angabe gibt es „VLANs eintragen“ nicht */
  onVlans?: () => void;
  onChanged: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [way, setWay] = useState<Way | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [taking, setTaking] = useState(false);
  const [ask, confirmDialog] = useConfirm();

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
  // Auf dem Foto gibt es nichts zu fokussieren, die Kachel steht für denselben Anschluss
  const home = useCallback(
    () => document.querySelector<HTMLElement>(ANCHORS[from === "bild" ? "kachel" : from](port.id)),
    [from, port.id],
  );
  const name = portTitle(device, port.name);
  const start = way?.stops.find((stop) => stop.port_id === way.port_id);
  const mounted = start?.room != null;
  const cable = way?.cable;
  // Hinter einer Leitung geht es am Gerät selbst nicht noch einmal los
  const free = way !== null && !cable && !port.lined && way.can_connect && mounted;
  const seen = offer && !port.connected ? { ...offer, far: farEnd(offer, port.id) } : null;
  const take = () => {
    if (!seen) {
      return;
    }
    setTaking(true);
    takeOffers([seen])
      .then(
        () => onChanged(`Das Kabel zu ${seen.far} ist eingetragen.`),
        (problem: unknown) => onError(errorText(problem, "Das Kabel ließ sich nicht eintragen.")),
      )
      .finally(() => setTaking(false));
  };
  const [first, last] = [way?.stops[0], way?.stops.at(-1)];
  return (
    <>
      <AnchorBubble
        label={name}
        title={
          <>
            {portTitle("", port.name)}
            {port.label && <small> · {port.label}</small>}
          </>
        }
        anchor={anchor}
        home={home}
        settled={way}
        onClose={onClose}
      >
        <div className="port-bubble-end">
          {port.connected ? (
            <>
              <p>
                <strong>{port.connected}</strong>
              </p>
              {port.lined && <p className="small">Leitung aus dem Raum zum Patchfeld</p>}
              {cable && (cable.label || cable.cassette) && (
                <p className="small">{cableText(cable.label, cable.cassette)}</p>
              )}
            </>
          ) : (
            <p>
              {way && !mounted
                ? "Das Gerät hat noch keinen Platz. Gib ihm zuerst ein Rack oder einen Raum, dann lässt es sich verbinden."
                : seen
                  ? "Noch kein Kabel eingetragen."
                  : "Frei, hier steckt kein Kabel."}
            </p>
          )}
          {seen && mounted && (
            <p className="hint-box">
              Der Switch sieht hier <strong>{seen.far}</strong>
              {seen.state === "geht" ? ", im selben Raum." : `. ${seen.problem}`}
            </p>
          )}
          {way && way.stops.length > 2 && first && last && (
            <p className="small">
              Von {portTitle(first.device, first.port)} bis {portTitle(last.device, last.port)}
            </p>
          )}
          {port.line && <p className="small">Hinten Leitung in den Raum: {port.line}</p>}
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
        {!way && !failed && <Loading />}
        {way && (
          <div className="actions">
            {free && seen?.state === "geht" && (
              <button
                type="button"
                className="button button-primary"
                disabled={taking}
                onClick={take}
              >
                Kabel eintragen
              </button>
            )}
            {free && (
              <button
                type="button"
                className={
                  seen?.state === "geht" ? "button button-secondary" : "button button-primary"
                }
                onClick={() => setConnecting(true)}
              >
                {seen?.state === "geht" ? "Anders verbinden" : "Verbinden"}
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
            {way.line?.can_edit && (
              <button
                type="button"
                className="button button-secondary button-danger"
                onClick={() =>
                  askRemoveLine(ask, name, way.line!, onChanged, (problem) =>
                    onError(errorText(problem, "Die Leitung ließ sich nicht lösen.")),
                  )
                }
              >
                Leitung lösen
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
      </AnchorBubble>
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
