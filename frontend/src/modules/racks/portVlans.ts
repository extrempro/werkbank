import type { Port, PortGroup, PortVlan } from "./api";
import { numbersText } from "./poe";

/** Anschlüsse mit denselben VLANs, für die Übersicht am Switch */
export interface VlanUse {
  key: string;
  ports: Port[];
}

export const hasVlans = (port: Port) =>
  port.vlan !== null || port.vlan_all || port.tagged.length > 0;

const keyOf = (port: Port) =>
  `${port.vlan ?? ""}|${port.vlan_all ? "alle" : port.tagged.join(",")}`;

/** Gleich eingetragene Anschlüsse zusammen, in der Reihenfolge am Gerät; ohne VLANs fehlen sie. */
export function vlanUses(ports: readonly Port[]): VlanUse[] {
  const found = new Map<string, Port[]>();
  for (const port of ports.filter(hasVlans)) {
    found.set(keyOf(port), [...(found.get(keyOf(port)) ?? []), port]);
  }
  return [...found].map(([key, entries]) => ({ key, ports: entries }));
}

export const sameVlans = (ports: readonly Port[]) => new Set(ports.map(keyOf)).size <= 1;

/** VLANs gibt es an allen Anschlüssen außer an Strom. */
export const vlanPorts = (groups: readonly PortGroup[]): Port[] =>
  groups.filter((group) => group.kind !== "strom").flatMap((group) => group.ports);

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

export const portCount = (count: number) => (count === 1 ? "1 Anschluss" : `${count} Anschlüsse`);

/** Unter der Nummer des Anschlusses: „20“ oder „alle“; weitere tagged zeigt ein Plus daneben */
export function tileText(port: Port, vlans: readonly PortVlan[]): string {
  if (port.vlan_all) {
    return "alle";
  }
  return String(vlans.find((vlan) => vlan.id === port.vlan)?.number ?? "");
}

/** Zum Vorlesen direkt hinter der Nummer: beginnt mit dem Text der Kachel (WCAG 2.5.3) */
export function tileWords(port: Port, vlans: readonly PortVlan[]): string {
  const text = tileText(port, vlans);
  const words = vlanWords(port, vlans);
  if (port.vlan_all) {
    return ["alle VLANs", ...words.split(", ").filter((word) => word !== "alle VLANs")].join(", ");
  }
  return text ? words.replace(`VLAN ${text}`, `${text} als VLAN`) : words;
}

/** Ganzer Satz für Tooltip und Weg; leer ohne VLANs */
export function vlanWords(port: Port, vlans: readonly PortVlan[]): string {
  const numbers = vlans.filter((vlan) => port.tagged.includes(vlan.id)).map((vlan) => vlan.number);
  const untagged = vlans.find((vlan) => vlan.id === port.vlan)?.number;
  return [
    untagged !== undefined && `VLAN ${untagged} untagged`,
    port.vlan_all ? "alle VLANs" : numbers.length > 0 && `tagged ${numbersText(numbers)}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Führt der Anschluss dieses VLAN, einzeln oder weil er alle weitergibt? */
export const carries = (port: Port, vlan: number) =>
  port.vlan === vlan || port.tagged.includes(vlan) || port.vlan_all;
