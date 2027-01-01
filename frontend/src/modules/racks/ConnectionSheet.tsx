import { useEffect, useRef, useState } from "react";
import { errorText } from "../../api";
import { DetailSheet, type SheetPaging } from "../../components/DetailSheet";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { RACK_CABLES_PATH } from "../../navigation";
import { devicePath, fetchWay, type Cable, type Connection, type Way } from "./api";
import { CableForm } from "./CableForms";
import { targetOf } from "./connections";
import { CableIcon } from "./kindIcons";
import { fiberHint, fibersOf, fibersText } from "./fiber";
import { portTitle } from "./parts";
import { ReachPill, WayReach } from "./ReachPanel";
import { POE_WAY_OUT } from "./poe";
import { Stations } from "./WayStations";

/** Eine Verbindung als Blatt neben der Liste: alle Stationen und die Patchkabel darin. */
export function ConnectionSheet({
  connection,
  cables,
  round,
  paging,
  onChanged,
  onClose,
}: {
  connection: Connection;
  /** alle Patchkabel der Liste */
  cables: readonly Cable[];
  /** zählt hoch, wenn sich etwas geändert hat */
  round: number;
  paging: SheetPaging;
  onChanged: (message: string) => void;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<Way | null>(null);
  const [failure, setFailure] = useState<{ port: number; text: string } | null>(null);
  const [labelling, setLabelling] = useState<Cable | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { stops } = connection;
  const from = stops[0];
  const to = stops.at(-1);
  const port = from?.port_id ?? 0;
  useEffect(() => heading.current?.focus(), [connection.id]);
  useEffect(() => {
    let active = true;
    fetchWay(port).then(
      (way) => {
        if (active) {
          setLoaded(way);
          setFailure(null);
        }
      },
      (problem: unknown) =>
        active &&
        setFailure({ port, text: errorText(problem, "Der Weg konnte nicht geladen werden.") }),
    );
    return () => {
      active = false;
    };
  }, [port, round]);
  if (!from || !to) {
    return null;
  }

  // Beim Blättern gilt das alte Ergebnis nicht mehr
  const way = loaded?.port_id === port ? loaded : null;
  const fibers = fibersOf(connection);
  const mixed = fiberHint(fibers);
  const failed = failure?.port === port ? failure.text : null;
  const target = targetOf({ connection, from, to, stops });
  const title =
    target.kind === "offen" ? `${from.device}, Ziel offen` : `${from.device} nach ${target.title}`;
  const inside = stops.flatMap(({ via }) => {
    const cable = via?.type === "kabel" ? cables.find((entry) => entry.id === via.id) : undefined;
    return cable ? [cable] : [];
  });
  const open = stops.filter((stop) => connection.open_ends.includes(stop.port_id));

  return (
    <>
      <DetailSheet
        label={`Verbindung ${title}`}
        onClose={onClose}
        paging={paging}
        foot={
          <Link to={devicePath(from.device_id, port)} className="button button-primary">
            Am Gerät öffnen
          </Link>
        }
      >
        <div className="detail-body">
          <header>
            <p className="module-label">
              Verbindung · {[connection.kind_text, fibersText(fibers)].filter(Boolean).join(" ")}
            </p>
            <h2 ref={heading} tabIndex={-1} className="dns-wrap">
              {title}
            </h2>
            {way?.reach && <ReachPill reach={way.reach} />}
          </header>
          {open.map((stop) => (
            <p key={stop.port_id} className="hint-box hint-warn">
              Der Weg endet an {portTitle(stop.device, stop.port)}. Dahinter ist nichts eingetragen.
            </p>
          ))}
          {mixed && <p className="hint-box hint-warn">{mixed}</p>}
          <section className="way-panel">
            <h3>Ganzer Weg</h3>
            {failed && <p role="alert">{failed}</p>}
            {!way && !failed && <Loading />}
            {way && (
              <Stations
                stops={way.stops}
                current={port}
                stopPath={(stop) => devicePath(stop.device_id, stop.port_id)}
              />
            )}
            {way?.poe_hint && (
              <p className="hint-box hint-warn way-hint">
                {way.poe_hint} {POE_WAY_OUT}
              </p>
            )}
            {(way?.cut || way?.supply?.cut) && (
              <p className="small">Der Weg ist noch länger, gezeigt ist nur ein Teil.</p>
            )}
          </section>
          {way?.reach && <WayReach reach={way.reach} stops={way.stops} />}
          {inside.length > 0 && (
            <section>
              <h3>{inside.length === 1 ? "Patchkabel" : `${inside.length} Patchkabel darin`}</h3>
              <ul className="connection-cables">
                {inside.map((cable) => (
                  <li key={cable.id}>
                    <CableIcon kind={cable.kind} fiber={cable.fiber} />
                    <span>
                      <Link to={`${RACK_CABLES_PATH}?reiter=liste&auswahl=${cable.id}`}>
                        {cable.label || "Ohne Bezeichnung"}
                      </Link>
                      <span className="cell-sub">
                        {portTitle(cable.a.device, cable.a.port)} bis{" "}
                        {portTitle(cable.b.device, cable.b.port)}
                      </span>
                    </span>
                    {cable.can_rename && (
                      <button
                        type="button"
                        className="button button-secondary"
                        aria-haspopup="dialog"
                        aria-label={`Kabel bearbeiten: ${cable.label || `${cable.a.device} bis ${cable.b.device}`}`}
                        onClick={() => setLabelling(cable)}
                      >
                        Kabel bearbeiten
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <p className="small">
            Trennen und umstecken geht am Gerät, dort siehst du alle Anschlüsse.
          </p>
        </div>
      </DetailSheet>
      {labelling && (
        <CableForm
          cable={labelling}
          kind={labelling.kind}
          onCancel={() => setLabelling(null)}
          onSaved={() => {
            setLabelling(null);
            onChanged("Das Kabel ist gespeichert.");
          }}
        />
      )}
    </>
  );
}
