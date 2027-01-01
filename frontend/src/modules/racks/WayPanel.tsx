import { useEffect, useState, type ReactNode } from "react";
import { ApiError, errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { devicePath, fetchWay, type Way, type WayStop } from "./api";
import { accessPointPath } from "./accessPoints";
import { askDisconnect, askRemoveLine } from "./askDisconnect";
import { CableForm, ConnectForm } from "./CableForms";
import { fiberHint } from "./fiber";
import { portTitle } from "./parts";
import { SupplyWays } from "./SupplyWays";
import { Stations } from "./WayStations";
import { POE_WAY_OUT } from "./poe";
import { Loading } from "../../components/Loading";

/**
 * Weg eines Anschlusses: alle Stationen vom einen Ende zum anderen, je Raum ein Kasten, dazwischen
 * Kabel und feste Leitungen. Wer darf, verbindet und trennt hier.
 */
export function WayPanel({
  portId,
  round,
  onClose,
  onLabel,
  onVlans,
  net = null,
  onChanged,
  stopPath = (stop) => devicePath(stop.device_id, stop.port_id),
  closeText = "Weg ausblenden",
}: {
  portId: number;
  /** zählt hoch, wenn sich am Gerät etwas geändert hat */
  round: number;
  /** ohne Angabe gibt es den Knopf zum Schließen nicht, z. B. im Blatt */
  onClose?: () => void;
  /** ohne Angabe gibt es „Anschluss bearbeiten“ nicht */
  onLabel?: () => void;
  /** ohne Angabe gibt es „VLANs eintragen“ nicht */
  onVlans?: () => void;
  /** VLANs am Anschluss; stehen vor dem Weg */
  net?: ReactNode;
  onChanged: (message: string) => void;
  /** Wohin eine Station führt; ohne Angabe zum Gerät */
  stopPath?: (stop: WayStop) => string;
  /** Beschriftung des Knopfs, der den Weg schließt */
  closeText?: string;
}) {
  const [way, setWay] = useState<Way | null>(null);
  const [failed, setFailed] = useState<"fehlt" | "fehler" | null>(null);
  /** Anschluss, von dem aus gerade verbunden wird; „kabel“: Bezeichnung ändern */
  const [open, setOpen] = useState<WayStop | "kabel" | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();

  useEffect(() => {
    let active = true;
    fetchWay(portId).then(
      (result) => {
        if (active) {
          setWay(result);
          setFailed(null);
        }
      },
      (problem: unknown) =>
        active &&
        setFailed(problem instanceof ApiError && problem.status === 404 ? "fehlt" : "fehler"),
    );
    return () => {
      active = false;
    };
  }, [portId, round]);

  if (failed || !way) {
    return (
      <section className="panel rack-section way" aria-label="Weg">
        {failed ? (
          <p role="alert">
            {failed === "fehlt"
              ? "Diesen Anschluss gibt es nicht mehr."
              : "Der Weg konnte nicht geladen werden."}
          </p>
        ) : (
          <Loading />
        )}
      </section>
    );
  }

  const { cable, stops } = way;
  const routes = way.supply?.routes ?? [];
  const mixed = fiberHint(stops.map(({ via }) => via?.fiber ?? ""));
  const first = stops[0];
  const last = stops.at(-1);
  const start = stops.find((stop) => stop.port_id === way.port_id);
  const ends = stops.filter((stop) => way.open_ends.includes(stop.port_id));
  const title = portTitle(way.device, way.port);
  const mounted = start?.room != null;
  // Am Gerät im Raum beginnt eine Leitung; dort steckt also schon etwas
  const lined = way.line?.port_id === way.port_id;
  const disconnect = () =>
    cable &&
    askDisconnect(ask, title, cable, onChanged, (problem) =>
      setMessage({ kind: "alert", text: errorText(problem, "Das Kabel ließ sich nicht trennen.") }),
    );

  return (
    <section className="panel rack-section way" aria-labelledby="weg-titel">
      <div className="rack-head">
        <h2 id="weg-titel" className="dns-wrap">
          {net ? (
            title
          ) : (
            <>
              Weg ab {title} <InfoTip term="racks.weg" />
            </>
          )}
        </h2>
        <div className="actions">
          {!cable && !lined && way.can_connect && mounted && start && (
            <button type="button" className="button button-primary" onClick={() => setOpen(start)}>
              Verbinden
            </button>
          )}
          {cable?.can_rename && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setOpen("kabel")}
            >
              Kabel bearbeiten
            </button>
          )}
          {cable?.can_edit && (
            <button
              type="button"
              className="button button-secondary button-danger"
              onClick={disconnect}
            >
              Kabel trennen
            </button>
          )}
          {way.line?.can_edit && (
            <button
              type="button"
              className="button button-secondary button-danger"
              onClick={() =>
                askRemoveLine(ask, title, way.line!, onChanged, (problem) =>
                  setMessage({
                    kind: "alert",
                    text: errorText(problem, "Die Leitung ließ sich nicht lösen."),
                  }),
                )
              }
            >
              Leitung lösen
            </button>
          )}
          {way.can_label && onLabel && (
            <button type="button" className="button button-secondary" onClick={onLabel}>
              Anschluss bearbeiten
            </button>
          )}
          {onVlans && (
            <button type="button" className="button button-secondary" onClick={onVlans}>
              VLANs eintragen
            </button>
          )}
          {onClose && (
            <button type="button" className="button button-ghost" onClick={onClose}>
              {closeText}
            </button>
          )}
        </div>
      </div>
      {net}
      {net && (
        <h3>
          Kabel und Weg <InfoTip term="racks.weg" />
        </h3>
      )}
      {routes.length > 0 ? (
        <SupplyWays routes={routes} current={way.port_id} stopPath={stopPath} />
      ) : stops.length > 1 && first && last ? (
        <>
          <p>
            Von {portTitle(first.device, first.port)} bis {portTitle(last.device, last.port)}.
          </p>
          <Stations stops={stops} current={way.port_id} stopPath={stopPath} />
        </>
      ) : (
        <p>
          {mounted
            ? "An diesem Anschluss steckt kein Kabel."
            : "Das Gerät hat noch keinen Platz. Gib ihm zuerst ein Rack oder einen Raum, dann lässt es sich verbinden."}
        </p>
      )}
      {way.supply && routes.length === 0 && stops.length > 1 && (
        <p className="hint-box hint-warn way-hint">
          In welche Richtung der Strom fließt, ist nicht eingetragen. Trag an der Steckdosenleiste
          oder der USV unter „Anschlüsse ändern“ ein, was Eingang und was Ausgang ist. Dann führt
          der Weg bis zur USV.
        </p>
      )}
      {way.supply?.cut && (
        <p className="small">Es gibt noch mehr Wege, gezeigt ist nur ein Teil.</p>
      )}
      {stops.map(
        ({ access_point: point }) =>
          point && (
            <p key={point.id} className="hint-box way-open">
              <span>Hier hängt der Access Point {point.name}.</span>
              <Link to={accessPointPath(point)}>Auf dem Grundriss zeigen</Link>
            </p>
          ),
      )}
      {way.poe_hint && (
        <p className="hint-box hint-warn way-hint">
          {way.poe_hint} {POE_WAY_OUT}
        </p>
      )}
      {mixed && <p className="hint-box hint-warn way-hint">{mixed}</p>}
      {way.cut && <p className="small">Der Weg ist noch länger, gezeigt ist nur ein Teil.</p>}
      {ends.map((stop) => (
        <p key={stop.port_id} className="hint-box way-open">
          <span>{portTitle(stop.device, stop.port)}: Hier steckt noch nichts.</span>
          {way.can_connect && stop.room && stop.port_id !== way.port_id && (
            <button type="button" className="button button-secondary" onClick={() => setOpen(stop)}>
              Hier weiter verbinden
            </button>
          )}
        </p>
      ))}
      {open !== null && open !== "kabel" && (
        <ConnectForm
          key={open.port_id}
          port={open}
          onCancel={() => setOpen(null)}
          onSaved={(text) => {
            setOpen(null);
            onChanged(text);
          }}
        />
      )}
      {open === "kabel" && cable && (
        <CableForm
          cable={cable}
          kind={way.kind}
          onCancel={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            onChanged("Das Kabel ist gespeichert.");
          }}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </section>
  );
}
