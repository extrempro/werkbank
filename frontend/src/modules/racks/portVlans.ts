import type { Port, PortGroup, PortVlan } from "./api";
import { vlanText } from "../network/vlansApi";
import { numbersText } from "./poe";
import type { VlanSide } from "./vlanCheckApi";

/** Anschlüsse mit denselben VLANs, für die Übersicht am Switch */
export interface VlanUse {
  key: string;
  ports: Port[];
}

/** Am Anschluss steht eine gelesene Nummer, zu der es noch kein VLAN gibt */
export const hasOpen = (port: Port) => port.open_vlan !== null || port.open_tagged.length > 0;

export const hasVlans = (port: Port) =>
  port.vlan !== null || port.vlan_all || port.tagged.length > 0 || hasOpen(port);

const keyOf = (port: Port) =>
  `${port.vlan ?? ""}|${port.vlan_all ? "alle" : port.tagged.join(",")}|${port.open_vlan ?? ""}|${port.open_tagged.join(",")}`;

/** Gleich eingetragene Anschlüsse zusammen, auch die ohne VLAN, in der Reihenfolge am Gerät.
 *  `also`: was außerdem gleich sein muss, z. B. die Herkunft. */
export function vlanUses(
  ports: readonly Port[],
  also: (port: Port) => string = () => "",
): VlanUse[] {
  const found = new Map<string, Port[]>();
  for (const port of ports) {
    const key = `${keyOf(port)}|${also(port)}`;
    found.set(key, [...(found.get(key) ?? []), port]);
  }
  return [...found].map(([key, entries]) => ({ key, ports: entries }));
}

export const sameVlans = (ports: readonly Port[]) => new Set(ports.map(keyOf)).size <= 1;

/** VLANs gibt es an allen Anschlüssen außer an Strom. */
export const vlanPorts = (groups: readonly PortGroup[]): Port[] =>
  groups.filter((group) => group.kind !== "strom").flatMap((group) => group.ports);

/** Zum Zählen: Steckdosen nur, wo es nichts anderes gibt (Leiste, USV) */
export function mainPorts(groups: readonly PortGroup[]): Port[] {
  const network = vlanPorts(groups);
  return network.length > 0 ? network : groups.flatMap((group) => group.ports);
}

/** „1-24, SFP 1-2“ */
export function portSpan(ports: readonly Pick<Port, "name" | "number">[]): string {
  const groups = new Map<string, number[]>();
  for (const { name, number } of ports) {
    const prefix = name.slice(0, name.length - String(number).length).trim();
    groups.set(prefix, [...(groups.get(prefix) ?? []), number]);
  }
  return [...groups]
    .map(([prefix, numbers]) => `${prefix ? `${prefix} ` : ""}${numbersText(numbers)}`)
    .join(", ");
}

/** Wie `portSpan`, wenn nur die Namen da sind */
export const spanOfNames = (names: readonly string[]): string =>
  portSpan(names.map((name) => ({ name, number: Number(/\d+$/.exec(name)?.[0] ?? 0) })));

/** „An 48 Anschlüssen“ */
export const portsDative = (count: number) =>
  `${count} ${count === 1 ? "Anschluss" : "Anschlüssen"}`;

/** Gelesenes in der Kürze einer Kachel: „20“ und „+3“ bzw. „alle“ */
export const readParts = (side: VlanSide): [string, string] => {
  const more = side.tagged.length + side.more;
  return [
    (side.via || side.untagged).split(" ")[0] ?? "",
    side.everything ? "alle" : more > 0 ? `+${more}` : "",
  ];
};

export const portCount = (count: number) => (count === 1 ? "1 Anschluss" : `${count} Anschlüsse`);

export const untaggedOf = <T extends { id: number }>(port: Port, vlans: readonly T[]) =>
  vlans.find((vlan) => vlan.id === port.vlan);

export const taggedOf = <T extends { id: number }>(port: Port, vlans: readonly T[]) =>
  vlans.filter((vlan) => port.tagged.includes(vlan.id));

/** Text unter der Nummer: „20“ und „+3“ bzw. „alle“; beim Hervorheben „U“ (untagged) oder „T“ */
export function tileParts(
  port: Port,
  vlans: readonly PortVlan[],
  highlight: number | null,
): [string, string] {
  if (highlight !== null) {
    return [carries(port, highlight) ? (port.vlan === highlight ? "U" : "T") : "", ""];
  }
  const count = port.tagged.length + port.open_tagged.length;
  const more = port.vlan_all ? "alle" : count > 0 ? `+${count}` : "";
  return [String(untaggedOf(port, vlans)?.number ?? port.open_vlan ?? ""), more];
}

/** Zum Vorlesen und als Tooltip: „20 Clients untagged, tagged 30 Telefone“; leer ohne VLANs */
export function vlanWords(port: Port, vlans: readonly PortVlan[]): string {
  const untagged = untaggedOf(port, vlans);
  const tagged = [
    ...taggedOf(port, vlans).map(vlanText),
    ...port.open_tagged.map((number) => `${number} (nicht angelegt)`),
  ].join(", ");
  return [
    untagged && `${vlanText(untagged)} untagged`,
    port.open_vlan !== null && `${port.open_vlan} (nicht angelegt) untagged`,
    port.vlan_all ? "alle VLANs tagged" : tagged && `tagged ${tagged}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Führt der Anschluss dieses VLAN, einzeln oder weil er alle weitergibt? */
export const carries = (port: Port, vlan: number) =>
  port.vlan === vlan || port.tagged.includes(vlan) || port.vlan_all;
