import { useEffect, useRef, useState } from "react";
import { ApiError, errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { devicePath, disconnectCable, fetchWay, runPath, type Way, type WayStop } from "./api";
import { accessPointPath } from "./accessPoints";
import { CableForm, ConnectForm } from "./CableForms";
import { portTitle, roomLabel } from "./parts";
import { poeText, POE_WAY_OUT } from "./poe";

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
    <span className="way-via" data-art={via.kind} data-verbindung={via.type}>
      <span className="way-via-text">
        {via.type === "strecke" ? (
          <>
            Strecke <Link to={runPath(via.id)}>{via.name}</Link>, {RUN_WORDS[via.kind] ?? "Nr."}{" "}
            {via.no}
          </>
        ) : (
          `Kabel${via.name ? ` ${via.name}` : ""}`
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
}: {
  stop: WayStop;
  to?: string;
  current?: boolean;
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
    </Link>
  );
}

/**
 * Weg eines Anschlusses: alle Stationen vom einen Ende zum anderen, je Raum ein Kasten, dazwischen
 * Kabel und Strecken. Wer darf, verbindet und trennt hier.
 */
export function WayPanel({
  portId,
  round,
  onClose,
  onLabel,
  onChanged,
  stopPath = (stop) => devicePath(stop.device_id, stop.port_id),
  quiet = false,
  closeText = "Weg ausblenden",
}: {
  portId: number;
  /** zählt hoch, wenn sich am Gerät etwas geändert hat */
  round: number;
  onClose: () => void;
  /** ohne Angabe gibt es „Anschluss bearbeiten“ nicht */
  onLabel?: () => void;
  onChanged: (message: string) => void;
  /** Wohin eine Station führt; ohne Angabe zum Gerät */
  stopPath?: (stop: WayStop) => string;
  /** Nicht hinspringen: Der Weg ist schon in der Zeichnung zu sehen */
  quiet?: boolean;
  /** Beschriftung des Knopfs, der den Weg schließt */
  closeText?: string;
}) {
  const [way, setWay] = useState<Way | null>(null);
  const [failed, setFailed] = useState<"fehlt" | "fehler" | null>(null);
  /** Anschluss, von dem aus gerade verbunden wird; „kabel“: Bezeichnung ändern */
  const [open, setOpen] = useState<WayStop | "kabel" | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const heading = useRef<HTMLHeadingElement>(null);
  const loaded = way !== null;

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

  // Der Weg steht unter den Anschlüssen; auf kleinen Bildschirmen wäre er sonst nicht zu sehen
  useEffect(() => {
    if (loaded && !quiet) {
      heading.current?.focus({ preventScroll: true });
      heading.current?.closest("section")?.scrollIntoView?.({ block: "nearest" });
    }
  }, [loaded, quiet]);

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
          <p role="status">Wird geladen …</p>
        )}
      </section>
    );
  }

  const { cable, stops } = way;
  const first = stops[0];
  const last = stops.at(-1);
  const start = stops.find((stop) => stop.port_id === way.port_id);
  const ends = stops.filter((stop) => way.open_ends.includes(stop.port_id));
  const title = portTitle(way.device, way.port);
  const mounted = start?.room != null;
  const disconnect = () =>
    cable &&
    ask(
      {
        title: "Kabel trennen?",
        text: `Das Kabel${cable.label ? ` ${cable.label}` : ""} zwischen ${title} und ${cable.other} wird ausgetragen. Beide Anschlüsse sind danach frei.`,
        action: "Kabel trennen",
        danger: true,
      },
      () =>
        disconnectCable(cable.id).then(
          () => onChanged("Das Kabel ist getrennt."),
          (problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Das Kabel ließ sich nicht trennen."),
            }),
        ),
    );

  return (
    <section className="panel rack-section way" aria-labelledby="weg-titel">
      <div className="rack-head">
        <h2 id="weg-titel" ref={heading} tabIndex={-1} className="dns-wrap">
          Weg ab {title} <InfoTip term="racks.weg" />
        </h2>
        <div className="actions">
          {!cable && way.can_connect && mounted && start && (
            <button type="button" className="button button-primary" onClick={() => setOpen(start)}>
              Verbinden
            </button>
          )}
          {cable?.can_edit && (
            <>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setOpen("kabel")}
              >
                Kabel bezeichnen
              </button>
              <button
                type="button"
                className="button button-secondary button-danger"
                onClick={disconnect}
              >
                Kabel trennen
              </button>
            </>
          )}
          {way.can_label && onLabel && (
            <button type="button" className="button button-secondary" onClick={onLabel}>
              Anschluss bearbeiten
            </button>
          )}
          <button type="button" className="button button-ghost" onClick={onClose}>
            {closeText}
          </button>
        </div>
      </div>
      {stops.length > 1 && first && last ? (
        <>
          <p>
            Von {portTitle(first.device, first.port)} bis {portTitle(last.device, last.port)}.
          </p>
          <ol className="way-rooms">
            {byRoom(stops).map((group) => {
              const [head] = group;
              return (
                <li key={head?.port_id} className="way-room-item">
                  {head && <Via stop={head} />}
                  <div className="way-room">
                    <h3>{head?.room ? roomLabel(head.room) : "Ohne Raum"}</h3>
                    <ol className="way-stops">
                      {group.map((stop, index) => (
                        <li key={stop.port_id}>
                          {index > 0 && <Via stop={stop} />}
                          <StopLink
                            stop={stop}
                            to={stopPath(stop)}
                            current={stop.port_id === way.port_id}
                          />
                        </li>
                      ))}
                    </ol>
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <p>
          {mounted
            ? "An diesem Anschluss steckt kein Kabel."
            : "Das Gerät ist nicht eingebaut. Bau es zuerst in ein Rack ein, dann lässt es sich verbinden."}
        </p>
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
          onSaved={() => {
            setOpen(null);
            onChanged("Das Kabel ist eingetragen.");
          }}
        />
      )}
      {open === "kabel" && cable && (
        <CableForm
          cable={cable}
          onCancel={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            onChanged("Die Bezeichnung ist gespeichert.");
          }}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </section>
  );
}
