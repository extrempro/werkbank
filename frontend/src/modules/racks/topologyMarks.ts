/** Was in Netzplan und 3D hervortritt */
import { carries, type Net, type NetLink, type NetTunnel, type NetUnit } from "./topology";

export type Tone = "wahl" | "weg" | "aus" | "blass" | "";

/** Was hervorgehoben ist: das gewählte Gerät mit Weg und Folgen, sonst das gewählte VLAN */
export interface Marks {
  unit: (unit: NetUnit) => Tone;
  link: (link: NetLink) => Tone;
  gate: (unit: NetUnit) => Tone;
  tunnel: (tunnel: NetTunnel) => Tone;
}

export function marksOf(net: Net, selected: NetUnit | null, vlan: number | null): Marks {
  if (selected) {
    const way = net.way(selected);
    const lost = new Set(selected.lost);
    const far = new Set(net.tunnels(selected).map(({ other }) => other.id));
    return {
      unit: ({ id }) =>
        id === selected.id
          ? "wahl"
          : way.units.has(id)
            ? "weg"
            : lost.has(id)
              ? "aus"
              : far.has(id)
                ? ""
                : "blass",
      link: ({ id, a, b }) => {
        const inside = (end: number) => end === selected.id || lost.has(end);
        return way.links.has(id)
          ? "weg"
          : lost.size > 0 && inside(a) && inside(b)
            ? "aus"
            : "blass";
      },
      gate: ({ id }) => (way.units.has(id) ? "weg" : "blass"),
      tunnel: ({ a, b }) => (a === selected.id || b === selected.id ? "" : "blass"),
    };
  }
  if (vlan !== null) {
    const links = net.data.links.filter((link) => carries(link, vlan));
    const units = new Set(links.flatMap(({ a, b }) => [a, b]));
    return {
      unit: ({ id }) => (units.has(id) ? "" : "blass"),
      link: (link) => (carries(link, vlan) ? "" : "blass"),
      gate: () => "blass",
      tunnel: () => "blass",
    };
  }
  return { unit: () => "", link: () => "", gate: () => "", tunnel: () => "" };
}
