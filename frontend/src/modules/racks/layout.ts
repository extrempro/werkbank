import { UNITS_MAX, type Mounted, type PortGroup, type Side } from "./api";

/** Ein Abschnitt der Rackansicht, von oben nach unten: Gerät oder zusammenhängend frei. */
export interface Slot {
  /** unterste und oberste Höheneinheit */
  from: number;
  to: number;
  device: Mounted | null;
  /** Auf der anderen Seite sitzt ein Gerät halber Tiefe; hier passt noch eins davon */
  behind: string | null;
}

const covers = (device: Mounted, unit: number) =>
  unit >= device.unit && unit < device.unit + device.units;

/** Ist das Gerät von dieser Seite zu sehen? Ganze Tiefe reicht bis zur anderen Seite. */
export const visibleFrom = (device: Mounted, side: Side) =>
  device.side === side || !device.half_depth;

/** Abschnitte eines Racks von einer Seite; freie Höheneinheiten nebeneinander gehören zusammen. */
export function slotsOf(units: number, devices: readonly Mounted[], side: Side): Slot[] {
  const slots: Slot[] = [];
  for (let unit = units; unit >= 1; unit -= 1) {
    const device = devices.find((entry) => visibleFrom(entry, side) && covers(entry, unit));
    if (device) {
      slots.push({ from: device.unit, to: unit, device, behind: null });
      unit = device.unit;
      continue;
    }
    const behind = devices.find((entry) => covers(entry, unit))?.name ?? null;
    const last = slots.at(-1);
    if (last && !last.device && last.behind === behind) {
      last.from = unit;
    } else {
      slots.push({ from: unit, to: unit, device: null, behind });
    }
  }
  return slots;
}

/** Größe eines Geräts, das einen Platz sucht */
export interface Size {
  units: number;
  half_depth: boolean;
}

/** Unterste Höheneinheiten, an denen das Gerät passt; das Gerät selbst (`own`) stört nicht. */
export function freeUnits(
  units: number,
  devices: readonly Mounted[],
  size: Size,
  side: Side,
  own?: number,
): number[] {
  const others = devices.filter((device) => device.id !== own);
  const blocked = (unit: number) =>
    others.some(
      (device) =>
        covers(device, unit) && (device.side === side || !device.half_depth || !size.half_depth),
    );
  const out: number[] = [];
  for (let start = 1; start + size.units - 1 <= Math.min(units, UNITS_MAX); start += 1) {
    let fits = true;
    for (let unit = start; unit < start + size.units; unit += 1) {
      fits = fits && !blocked(unit);
    }
    if (fits) {
      out.push(start);
    }
  }
  return out;
}

/** Zahlen als Bereiche: „1 bis 4, 7“ */
export function rangesText(values: readonly number[]): string {
  const ranges: [number, number][] = [];
  for (const value of values) {
    const last = ranges.at(-1);
    if (last && last[1] === value - 1) {
      last[1] = value;
    } else {
      ranges.push([value, value]);
    }
  }
  return ranges.map(([from, to]) => (from === to ? String(from) : `${from} bis ${to}`)).join(", ");
}

/** „HE 5“ oder „HE 5 bis 7“ */
export const unitText = (from: number, to: number) =>
  from === to ? `HE ${from}` : `HE ${from} bis ${to}`;

/** Anschluss eines Patchfelds, der Reihe nach über alle Gruppen */
export interface PanelPort {
  id: number;
  name: string;
  kind: string;
  /** hinten liegt schon eine Strecke auf */
  used: boolean;
}

export const lineOf = (groups: readonly PortGroup[]): PanelPort[] =>
  groups.flatMap((group) =>
    group.ports.map((port) => ({
      id: port.id,
      name: port.name,
      kind: group.kind_text,
      used: port.run !== null,
    })),
  );

export const firstFree = (ports: readonly PanelPort[]) => ports.find((port) => !port.used);

/** Freie Anschlüsse gleicher Art nacheinander ab `start`: So lang darf eine Strecke werden. */
export function freeRuns(ports: readonly PanelPort[], start: number): PanelPort[] {
  const from = ports.findIndex((port) => port.id === start);
  const rest = from < 0 ? [] : ports.slice(from);
  const end = rest.findIndex((port) => port.used || port.kind !== rest[0]?.kind);
  return end < 0 ? rest : rest.slice(0, end);
}
