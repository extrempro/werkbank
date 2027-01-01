import { Fragment, type ReactNode } from "react";
import { Icon, type IconName } from "../../components/Icon";
import type { ConnectionStop, TechRoom } from "./api";
import { roomOf, targetOf, type View } from "./connections";
import { fibersOf, lookOf } from "./fiber";
import { deviceIcon, PlugTag } from "./kindIcons";
import { portTitle, roomLabel } from "./parts";

const viaText = ({ via }: ConnectionStop) =>
  via?.type === "strecke"
    ? `${via.name} · Nr. ${via.no}`
    : via?.type === "leitung"
      ? "Leitung in den Raum"
      : (via?.name ?? "");

/** Strich in der Art des Kabels: Kupfer glatt, LWL doppelt, Strom gestrichelt, fest verlegt dick */
function Line({
  look,
  fixed,
  children,
}: {
  look: ReturnType<typeof lookOf>;
  fixed: boolean;
  children?: ReactNode;
}) {
  return (
    <span className="cable-line" {...look} data-fest={fixed ? "" : undefined}>
      <span>{children}</span>
    </span>
  );
}

/** Weg zwischen Anfang und Ziel: jedes Kabel ein Strich, jedes Patchfeld ein Kästchen */
export function ConnectionPath({ view }: { view: View }) {
  const { kind } = view.connection;
  const steps = view.stops.slice(1);
  const between = steps.slice(0, -1);
  const over = between.map((stop) => `${stop.device} ${stop.port}`).join(", ");
  return (
    <>
      <span className="connection-path" {...lookOf(kind, ...fibersOf(view.connection))}>
        {steps.map((stop, index) => (
          <Fragment key={stop.port_id}>
            <Line look={lookOf(kind, stop.via?.fiber ?? "")} fixed={stop.via?.type !== "kabel"}>
              {viaText(stop)}
            </Line>
            {index < between.length && (
              <span className="connection-panel">
                <Icon name={deviceIcon(stop.device_kind)} small />
                <span className="connection-panel-name">{stop.device}</span>
                <b>
                  <span className="visually-hidden">Anschluss </span>
                  {stop.port}
                </b>
              </span>
            )}
          </Fragment>
        ))}
      </span>
      {/* Am Handy fehlt die Breite für die Zeichnung */}
      <span className="connection-short">
        {over ? `über ${over}` : steps[0] && viaText(steps[0])}
      </span>
    </>
  );
}

const TARGET_ICONS: Record<string, IconName> = { ap: "wlan", offen: "hilfe", dose: "dose" };

export function ConnectionTarget({ view, rooms }: { view: View; rooms: readonly TechRoom[] }) {
  const { from, to } = view;
  const target = targetOf(view);
  const room = to.room_id === from.room_id ? undefined : roomOf(rooms, to.room_id);
  const port = portTitle("", to.port);
  return (
    <span className="connection-target" data-offen={target.kind === "offen" ? "" : undefined}>
      <span className="kind-tile">
        <Icon name={TARGET_ICONS[target.kind] ?? deviceIcon(to.device_kind)} />
      </span>
      <span className="connection-target-name">
        <strong>{target.title}</strong>
        <span className="cell-sub">
          {target.kind === "geraet"
            ? [port, room && roomLabel(room)].filter(Boolean).join(" · ")
            : `${target.kind === "offen" ? "endet an" : "an"} ${to.device}, ${port}`}
        </span>
      </span>
      {/* Access Point und Dose liegen hinten auf, der Stecker vorn sagt dort nichts */}
      {(target.kind === "geraet" || target.kind === "offen") && (
        <PlugTag plug={to.plug} kind={view.connection.kind} />
      )}
    </span>
  );
}
