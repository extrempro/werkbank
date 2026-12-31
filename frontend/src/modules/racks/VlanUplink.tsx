import type { ReactNode } from "react";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { TodoPanel } from "../../components/TodoPanel";
import { OpenVlan, VlanTag } from "../network/VlanTag";
import type { Port, PortVlan } from "./api";
import { portCount, portSpan, untaggedOf } from "./portVlans";
import { CommandsOffer } from "./VlanCommands";
import type { SwitchVlansDetail, UplinkState } from "./vlanCheckApi";

/** Am Switch steht VLAN 1: Kommt das eingetragene VLAN über den Uplink, oder ist das unklar? */
export function overUplink(
  read: SwitchVlansDetail | null,
  port: Port,
  vlans: readonly PortVlan[],
): UplinkState | null {
  const uplink = read?.uplink;
  if (!uplink?.ports.includes(port.id)) {
    return null;
  }
  if (uplink.state === "unklar") {
    return "unklar";
  }
  const number = untaggedOf(port, vlans)?.number ?? port.open_vlan;
  return number !== null && number === uplink.number ? "vlan1" : null;
}

/** Für Kachel und Beschriftung */
export const UPLINK_WORDS: Record<UplinkState, string> = {
  vlan1: "am Switch VLAN 1, über Uplink",
  unklar: "am Switch VLAN 1, Uplink unklar",
};

/** Das VLAN untagged: „VLAN 1, über Uplink 20 Clients“ oder einfach „20 Clients“ */
export function UntaggedVlan({
  port,
  vlans,
  read,
  none,
}: {
  port: Port;
  vlans: readonly PortVlan[];
  read: SwitchVlansDetail | null;
  none: ReactNode;
}) {
  const untagged = untaggedOf(port, vlans);
  const uplink = overUplink(read, port, vlans);
  const tag = untagged ? (
    <VlanTag vlan={untagged} />
  ) : port.open_vlan !== null ? (
    <OpenVlan number={port.open_vlan} />
  ) : null;
  if (!uplink) {
    return tag ?? none;
  }
  return (
    <span className="vlan-over">
      {uplink === "vlan1" ? (
        <>
          <span>VLAN 1, über Uplink</span> {tag}
        </>
      ) : (
        <>
          {tag}{" "}
          <span className="vlan-differs">
            <Icon name="warnung" small /> <span>VLAN 1, Uplink unklar</span>
          </span>
        </>
      )}
    </span>
  );
}

export function UplinkLegend() {
  return (
    <p className="small origin-legend">
      <span className="origin-mark">
        <Icon name="pfeil-hoch" small /> am Switch VLAN 1, gezeigt wird das VLAN hinter dem Uplink{" "}
        <InfoTip term="racks.vlan-uplink" />
      </span>
    </p>
  );
}

const KEEPS = "Eingetragene VLANs bleiben so lange, wie sie sind.";

/** Oben am Switch, einmal statt an jedem Anschluss: Das VLAN ist dort noch nicht eingestellt. */
export function UplinkHint({
  read,
  ports,
  onPort,
}: {
  read: SwitchVlansDetail;
  ports: readonly Port[];
  /** Öffnet den Anschluss, an dem das fehlende Kabel wahrscheinlich steckt */
  onPort: (port: Port) => void;
}) {
  const { uplink } = read;
  if (!uplink) {
    return null;
  }
  const at = ports.filter((port) => uplink.ports.includes(port.id));
  const where = `${portCount(at.length)}: ${portSpan(at)}`;
  const [first, ...more] = uplink.ways;
  if (uplink.state === "vlan1" && first) {
    return (
      <div className="hint-box vlan-uplink">
        <p>
          <strong>VLAN am Switch noch nicht eingestellt.</strong> Uplink {first.port}: hier untagged
          VLAN 1, am anderen Ende ({first.to}) untagged VLAN {first.vlan}.
          {more.length > 0 &&
            ` Ebenso: ${more.map((way) => `${way.port} zu ${way.to}`).join("; ")}.`}
        </p>
        <p>
          Betrifft {where}. Die Geräte dort sind trotzdem in VLAN {uplink.vlan}. Der Hinweis
          verschwindet, sobald beide Enden zusammenpassen. <InfoTip term="racks.vlan-uplink" />
        </p>
        {read.can_edit && <CommandsOffer read={read} />}
      </div>
    );
  }
  const free = at.filter((port) => !port.connected);
  // Uplinks sitzen meist ganz hinten
  const likely = free[free.length - 1];
  const missing = `Zum Switch darüber ist kein passendes Kabel eingetragen. Trag es ein, dann zeigt die Werkbank, wohin VLAN 1 führt. ${KEEPS}`;
  if (uplink.ways.length === 0 && read.can_edit && likely) {
    return (
      <TodoPanel
        title="Uplink unklar: Es fehlt ein Kabel"
        items={[
          {
            key: "kabel",
            what: `VLAN 1 an ${where}`,
            text: missing,
            action: "Kabel eintragen",
            run: () => onPort(likely),
          },
        ]}
      />
    );
  }
  return (
    <div className="hint-box hint-warn vlan-uplink">
      {uplink.ways.length > 0 ? (
        <>
          <p>
            <strong>Uplink unklar: Zwei Wege führen in verschiedene VLANs.</strong> Prüf, ob ein
            Kabel falsch eingetragen oder ein Anschluss falsch eingestellt ist.{" "}
            <InfoTip term="racks.vlan-uplink" />
          </p>
          <ul>
            {uplink.ways.map((way) => (
              <li key={`${way.port}-${way.to}`} className="dns-wrap">
                {way.port} zu {way.to}: dort untagged VLAN {way.vlan}
              </li>
            ))}
          </ul>
          <p>
            Betrifft {where}. {KEEPS}
          </p>
        </>
      ) : (
        <p>
          <strong>Uplink unklar: Es fehlt ein Kabel.</strong> Betrifft {where}. {missing}
        </p>
      )}
    </div>
  );
}
