/** Was in Netzplan und 3D hervortritt */
import {
  anchorOf,
  carries,
  type HaPair,
  type Net,
  type NetLink,
  type NetRoom,
  type NetTunnel,
  type NetUnit,
} from "./topology";

export type Tone = "wahl" | "weg" | "aus" | "blass" | "";

/** Ein ganzer Raum fällt aus: seine Geräte und wer draußen das Netz verliert */
function roomMarks({ units, lost }: NetRoom): Marks {
  const inside = new Set(units.map(({ id }) => id));
  const gone = new Set(lost.map(({ id }) => id));
  const off = (id: number) => inside.has(id) || gone.has(id);
  return {
    unit: ({ id }) => (inside.has(id) ? "wahl" : gone.has(id) ? "aus" : "blass"),
    link: ({ a, b }) => (off(a) && off(b) ? "aus" : "blass"),
    gate: () => "blass",
    tunnel: () => "blass",
    ha: ({ a, b }) => (inside.has(a) || inside.has(b) ? "" : "blass"),
  };
}

/** Was hervorgehoben ist: das gewählte Gerät mit Weg und Folgen, der gewählte Raum, sonst das
 * gewählte VLAN */
export interface Marks {
  unit: (unit: NetUnit) => Tone;
  link: (link: NetLink) => Tone;
  gate: (unit: NetUnit) => Tone;
  tunnel: (tunnel: NetTunnel) => Tone;
  /** Linie zwischen zwei Mitgliedern eines HA-Verbunds */
  ha: (pair: HaPair) => Tone;
}

export function marksOf(
  net: Net,
  selected: NetUnit | null,
  vlan: number | null,
  room: NetRoom | null = null,
): Marks {
  if (selected) {
    const way = net.way(selected);
    const lost = new Set(selected.lost);
    const near = [...net.tunnels(selected).map(({ other }) => other), ...net.partners(selected)];
    const far = new Set(near.map(({ id }) => id));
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
      tunnel: ({ a, b }) => (a === anchorOf(selected) || b === anchorOf(selected) ? "" : "blass"),
      ha: ({ a, b }) => (a === selected.id || b === selected.id ? "" : "blass"),
    };
  }
  if (room) {
    return roomMarks(room);
  }
  if (vlan !== null) {
    const links = net.data.links.filter((link) => carries(link, vlan));
    const units = new Set(links.flatMap(({ a, b }) => [a, b]));
    return {
      unit: ({ id }) => (units.has(id) ? "" : "blass"),
      link: (link) => (carries(link, vlan) ? "" : "blass"),
      gate: () => "blass",
      tunnel: () => "blass",
      ha: () => "blass",
    };
  }
  return { unit: () => "", link: () => "", gate: () => "", tunnel: () => "", ha: () => "" };
}
