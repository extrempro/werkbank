import { useState, type ReactNode } from "react";
import { formatDateTime } from "../../api";
import { Icon } from "../../components/Icon";
import { TodoCompare, TodoPanel } from "../../components/TodoPanel";
import { paletteClass } from "../../palette";
import { VlanMark, VlanTags } from "../network/VlanTag";
import { vlanText } from "../network/vlansApi";
import type { DeviceDetail, Port, PortVlan } from "./api";
import {
  carries,
  hasOpen,
  portCount,
  portSpan,
  readParts,
  taggedOf,
  tileParts,
  untaggedOf,
  vlanPorts,
} from "./portVlans";
import type { Deviation, SwitchVlansDetail } from "./vlanCheckApi";
import { originOf } from "./vlanOrigin";
import { OriginMark } from "./VlanOrigin";
import { overUplink, UntaggedVlan } from "./VlanUplink";
import { sideText } from "./vlanSide";

/** So viele VLANs stehen als Knöpfe da, der Rest klappt auf */
const LEGEND_MAX = 16;

/**
 * Untere Hälfte einer Kachel (Text aus `tileParts`): das VLAN untagged auf seiner Farbe und die
 * Zahl der tagged, oder beim Hervorheben „U“ bzw. „T“ auf der Farbe des gewählten VLANs.
 */
export function TileNet({
  port,
  vlans,
  highlight,
  offer,
}: {
  port: Port;
  vlans: readonly PortVlan[];
  highlight: number | null;
  /** Am Switch gelesen, hier steht noch nichts: gestrichelt */
  offer?: Deviation;
}) {
  if (offer && highlight === null) {
    const [main, more] = readParts(offer.found);
    return (
      <span className="port-tile-net port-tile-read">
        {main}
        {main && more && <> </>}
        {more && <small>{more}</small>}
      </span>
    );
  }
  const [main, more] = tileParts(port, vlans, highlight);
  // Eine Nummer ohne VLAN steht gestrichelt da, wie alles, was hier noch fehlt
  const open = highlight === null && hasOpen(port);
  const vlan =
    highlight === null
      ? open
        ? undefined
        : untaggedOf(port, vlans)
      : vlans.find((entry) => entry.id === highlight && carries(port, highlight));
  return (
    <span
      className={`port-tile-net ${vlan ? paletteClass(vlan.color) : open ? "port-tile-read" : ""}`}
      data-alle={(highlight === null && port.vlan_all) || undefined}
    >
      {main}
      {main && more && <> </>}
      {more && <small>{more}</small>}
    </span>
  );
}

/** Die VLANs des Switches als Knöpfe über den Kacheln: Legende der Farben und Hervorheben. */
export function VlanLegend({
  detail,
  value,
  onChange,
}: {
  detail: DeviceDetail;
  value: number | null;
  onChange: (vlan: number | null) => void;
}) {
  const [all, setAll] = useState(false);
  const { vlans } = detail;
  const ports = vlanPorts(detail.ports);
  const chosen = vlans.find((vlan) => vlan.id === value);
  const untagged = ports.filter((port) => port.vlan === value);
  const tagged = ports.filter(
    (port) => value !== null && port.vlan !== value && carries(port, value),
  );
  const shown = all
    ? vlans
    : vlans.filter((vlan, index) => index < LEGEND_MAX || vlan.id === value);
  return (
    <div className="vlan-legend">
      <ul aria-label="VLAN hervorheben">
        {shown.map((vlan) => (
          <li key={vlan.id}>
            <button
              type="button"
              className="vlan-toggle"
              aria-pressed={vlan.id === value}
              title={`Kommt vor an: ${portCount(ports.filter((port) => carries(port, vlan.id)).length)}`}
              onClick={() => onChange(vlan.id === value ? null : vlan.id)}
            >
              <VlanMark vlan={vlan} />
            </button>
          </li>
        ))}
        {vlans.length > LEGEND_MAX && (
          <li>
            <button
              type="button"
              className="button button-ghost button-dense"
              aria-expanded={all}
              onClick={() => setAll(!all)}
            >
              {all ? "Weniger zeigen" : `Alle ${vlans.length} VLANs zeigen`}
            </button>
          </li>
        )}
      </ul>
      <p className="small" role="status">
        {chosen ? (
          <>
            <strong>{vlanText(chosen)}:</strong>{" "}
            {[
              untagged.length > 0 && `untagged (U) an ${portSpan(untagged)}`,
              tagged.length > 0 && `tagged (T) an ${portSpan(tagged)}`,
            ]
              .filter(Boolean)
              .join("; ") || "an keinem Anschluss"}
          </>
        ) : (
          "Die Farbe zeigt das VLAN untagged, +3 heißt: drei weitere tagged. Klick ein VLAN an, dann siehst du nur seine Anschlüsse."
        )}
      </p>
    </div>
  );
}

/** Kasten ganz oben: Anschlüsse, an denen der Switch anders eingestellt ist als eingetragen. */
export function DeviationPanel({
  rows,
  onDecide,
}: {
  /** Nur die offenen */
  rows: readonly Deviation[];
  onDecide: (row: Deviation) => void;
}) {
  const held = rows.some((row) => row.held);
  return (
    <TodoPanel
      title={
        held
          ? `${rows.length === 1 ? "1 festgehaltener Anschluss ist" : `${rows.length} festgehaltene Anschlüsse sind`} am Switch anders eingestellt`
          : `An ${rows.length === 1 ? "1 Anschluss" : `${rows.length} Anschlüssen`} ist der Switch anders eingestellt als eingetragen`
      }
      items={rows.map((row) => ({
        key: String(row.id),
        what: `Anschluss ${row.port}`,
        text: (
          <TodoCompare
            sides={[
              [held ? "Festgehalten" : "Eingetragen", sideText(row.entered)],
              ["Am Switch gelesen", sideText(row.found)],
            ]}
          />
        ),
        action: row.can_edit ? "Klären" : "Ansehen",
        run: () => onDecide(row),
      }))}
    />
  );
}

/** VLANs des angeklickten Anschlusses, vor dem Weg des Kabels. */
export function PortNet({
  port,
  vlans,
  read,
  busy,
  onDecide,
  onTake,
  children,
}: {
  port: Port;
  vlans: readonly PortVlan[];
  /** null: Hier wird nichts gelesen, oder es fehlt das Recht */
  read: SwitchVlansDetail | null;
  busy: boolean;
  onDecide: (row: Deviation) => void;
  /** Gelesenes an diesem Anschluss eintragen */
  onTake: (row: Deviation) => void;
  /** Letzte Änderung und was sich an der Herkunft tun lässt */
  children?: ReactNode;
}) {
  const way = overUplink(read, port, vlans) === "vlan1" ? read?.uplink?.ways[0] : undefined;
  const offer = read?.offers.find((row) => row.id === port.id);
  const deviation = read?.deviations.find((row) => row.id === port.id);
  const origin = originOf(read, port.id);
  const mark = origin ? read?.origins.find((row) => row.id === port.id) : undefined;
  const sourceAt = read?.source?.read_at ?? null;
  const follows = origin === "switch" || origin === "radius";
  // Kommt es vom Switch, stimmt es von selbst überein
  const readAt = !follows && read?.matching.includes(port.id) ? sourceAt : null;
  return (
    <>
      <dl className="port-net">
        <div>
          <dt>Untagged</dt>
          <dd>
            <UntaggedVlan port={port} vlans={vlans} read={read} none="keins" />
          </dd>
        </div>
        <div>
          <dt>Tagged</dt>
          <dd>
            {port.vlan_all ? (
              "alle VLANs"
            ) : port.tagged.length + port.open_tagged.length > 0 ? (
              <VlanTags vlans={taggedOf(port, vlans)} open={port.open_tagged} />
            ) : (
              "keins"
            )}
          </dd>
        </div>
        {way && (
          <div>
            <dt>Weg zum VLAN</dt>
            <dd className="dns-wrap">
              Uplink {way.port} steckt an {way.to}, dort untagged VLAN {way.vlan}
            </dd>
          </div>
        )}
        {origin && (
          <div>
            <dt>Herkunft</dt>
            <dd>
              <OriginMark origin={origin} />
              {sourceAt && read?.fed.includes(port.id) && `, gelesen ${formatDateTime(sourceAt)}`}
              {mark?.reason && <div className="small dns-wrap">{mark.reason}</div>}
            </dd>
          </div>
        )}
        {readAt && (
          <div>
            <dt>Am Switch gelesen</dt>
            <dd className="port-net-ok">
              <Icon name="haken" small /> stimmt überein, {formatDateTime(readAt)}
            </dd>
          </div>
        )}
      </dl>
      {offer && (
        <div className="hint-box way-open">
          <span>
            <strong>Am Switch gelesen:</strong> {sideText(offer.found)}.
            {offer.problem && ` ${offer.problem}.`}
          </span>
          {offer.can_edit && (
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={() => onTake(offer)}
            >
              {offer.problem ? "Ansehen und übernehmen" : "Übernehmen"}
            </button>
          )}
        </div>
      )}
      {deviation && (
        <div className={deviation.kept ? "hint-box way-open" : "hint-box hint-warn way-open"}>
          <span>
            <strong>Am Switch ist es anders:</strong> {sideText(deviation.found)}.
            {deviation.kept && ` Bewusst so gelassen: ${deviation.kept.reason}`}
          </span>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => onDecide(deviation)}
          >
            {deviation.can_edit && !deviation.kept ? "Klären" : "Ansehen"}
          </button>
        </div>
      )}
      {children}
    </>
  );
}
