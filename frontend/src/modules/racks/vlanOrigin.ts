import type { Port, PortGroup } from "./api";
import type { HistoryPort } from "./deviceHistory";
import type { SwitchVlansDetail } from "./vlanCheckApi";

/** Woher die VLANs eines Anschlusses kommen. „hand“: Der Switch meldet ihn nicht. */
export type Origin = "switch" | "fest" | "radius" | "hand";

export const ORIGIN_NAMES: Record<Origin, string> = {
  switch: "vom Switch",
  fest: "festgehalten",
  radius: "vergibt RADIUS",
  hand: "von Hand",
};

/** null: Der ganze Switch wird von Hand gepflegt, oder es fehlt das Recht */
export function originOf(read: SwitchVlansDetail | null, port: number): Origin | null {
  if (!read?.auto) {
    return null;
  }
  return (
    read.origins.find((row) => row.id === port)?.mode ??
    (read.fed.includes(port) ? "switch" : "hand")
  );
}

/** Wie der Verlauf den Anschluss nennt */
export const historyPort = (
  groups: readonly PortGroup[],
  id: number | null,
): (HistoryPort & { name: string }) | null => {
  for (const group of groups) {
    const port = group.ports.find((entry) => entry.id === id);
    if (port) {
      return { group: group.prefix || group.kind_text, number: port.number, name: port.name };
    }
  }
  return null;
};

/** Gelesene Nummern ohne VLAN und wo sie stehen */
export function openNumbers(ports: readonly Port[]): Map<number, Port[]> {
  const out = new Map<number, Port[]>();
  for (const port of ports) {
    const numbers = new Set([
      ...(port.open_vlan === null ? [] : [port.open_vlan]),
      ...port.open_tagged,
    ]);
    for (const number of numbers) {
      out.set(number, [...(out.get(number) ?? []), port]);
    }
  }
  return new Map([...out].sort(([left], [right]) => left - right));
}
