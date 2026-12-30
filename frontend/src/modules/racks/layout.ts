import {
  UNITS_MAX,
  type Edge,
  type Mounted,
  type Port,
  type PortGroup,
  type RackView,
  type Side,
  type Upright,
} from "./api";

/** Was die Zeichnung von einem eingebauten Gerät wissen muss */
export type Placed = Pick<Mounted, "name" | "unit" | "units" | "side" | "half_depth">;

/** Ein Abschnitt der Rackansicht, von oben nach unten: Gerät oder zusammenhängend frei. */
export interface Slot<D extends Placed = Mounted> {
  /** unterste Höheneinheit; 12,5 heißt: ab der oberen Hälfte von HE 12 */
  from: number;
  /** Höhe in Höheneinheiten, in halben Schritten */
  units: number;
  device: D | null;
  /** Auf der anderen Seite sitzt ein Gerät halber Tiefe; hier passt noch eins davon */
  behind: string | null;
}

const covers = (device: Placed, unit: number) =>
  unit >= device.unit && unit < device.unit + device.units;

/** Ist das Gerät von dieser Seite zu sehen? Ganze Tiefe reicht bis zur anderen Seite. */
export const visibleFrom = (device: Placed, side: Side) =>
  device.side === side || !device.half_depth;

/** Alles in einem Rack, auch was seitlich hängt */
export type Fitted = Mounted | Upright;
export const isUpright = (device: Fitted): device is Upright => "edge" in device;
export const mediaOf = (device: Fitted) => (isUpright(device) ? [] : device.media);
export const fittedIn = (view: RackView): Fitted[] => [...view.devices, ...view.upright];

export const seenFrom = (device: Fitted, side: Side) =>
  isUpright(device) ? device.side === side : visibleFrom(device, side);

/** Von der anderen Seite des Racks aus gesehen tauschen links und rechts. */
export const edgeFrom = ({ side, edge }: Pick<Upright, "side" | "edge">, seen: Side): Edge =>
  side === seen ? edge : edge === "links" ? "rechts" : "links";

/** Abschnitte eines Racks von einer Seite; freie Höheneinheiten nebeneinander gehören zusammen. */
export function slotsOf<D extends Placed>(
  units: number,
  devices: readonly D[],
  side: Side,
): Slot<D>[] {
  const slots: Slot<D>[] = [];
  for (let unit = units + 0.5; unit >= 1; unit -= 0.5) {
    const device = devices.find((entry) => visibleFrom(entry, side) && covers(entry, unit));
    if (device) {
      slots.push({ from: device.unit, units: device.units, device, behind: null });
      unit = device.unit;
      continue;
    }
    const behind = devices.find((entry) => covers(entry, unit))?.name ?? null;
    const last = slots.at(-1);
    if (last && !last.device && last.behind === behind) {
      last.from = unit;
      last.units += 0.5;
    } else {
      slots.push({ from: unit, units: 0.5, device: null, behind });
    }
  }
  return slots;
}

/**
 * Zeilen der Zeichnung, je halbe Höheneinheit eine, von oben nach unten. Wo etwas nur auf einer
 * halben sitzt (`split`), ist jede so hoch wie sonst eine ganze: So lässt es sich lesen und treffen.
 */
export const rackRows = (units: number, split: ReadonlySet<number>) =>
  Array.from({ length: units }, (_, index) =>
    split.has(units - index)
      ? "repeat(2, var(--rack-zeile))"
      : "repeat(2, calc(var(--rack-zeile) / 2))",
  ).join(" ");

/** Höheneinheiten, in denen etwas nur eine halbe belegt oder frei lässt */
export const splitUnits = (slots: readonly Pick<Slot, "from" | "units">[]): Set<number> =>
  new Set(slots.filter((slot) => slot.units === 0.5).map((slot) => Math.floor(slot.from)));

/** Größe eines Geräts, das einen Platz sucht */
export interface Size {
  units: number;
  half_depth: boolean;
}

/** Unterste Höheneinheiten, an denen das Gerät passt; das Gerät selbst (`own`) stört nicht. */
export function freeUnits(
  units: number,
  devices: readonly (Placed & { id: number })[],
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
  for (let start = 1; start + size.units - 1 <= Math.min(units, UNITS_MAX); start += 0.5) {
    let fits = true;
    for (let unit = start; unit < start + size.units; unit += 0.5) {
      fits = fits && !blocked(unit);
    }
    if (fits) {
      out.push(start);
    }
  }
  return out;
}

/** Vorgeschlagen werden ganze Höheneinheiten; halbe nur, wo sonst nichts passt. */
export function suggested(free: readonly number[]): number[] {
  const whole = free.filter((unit) => Number.isInteger(unit));
  return whole.length > 0 ? whole : [...free];
}

/** Unterste Höheneinheit für ein neues Gerät in einem freien Abschnitt */
export function startIn({ from, units }: Pick<Slot, "from" | "units">): number {
  const whole = Math.ceil(from);
  return from + units - whole >= 1 ? whole : from;
}

/** Freier Platz am nächsten zum gewünschten, höchstens eine Höheneinheit daneben */
export function nearest(free: readonly number[], wanted: number): number | null {
  let best: number | null = null;
  for (const unit of free) {
    const distance = Math.abs(unit - wanted);
    if (distance <= 1 && (best === null || distance < Math.abs(best - wanted))) {
      best = unit;
    }
  }
  return best;
}

/** Der gewünschte Platz, sonst der nächste freie; dabei gehen ganze Höheneinheiten vor */
export const closest = (free: readonly number[], wanted: number): number | null =>
  free.includes(wanted)
    ? wanted
    : suggested(free).reduce<number | null>(
        (best, unit) =>
          best === null || Math.abs(unit - wanted) < Math.abs(best - wanted) ? unit : best,
        null,
      );

/** Unterste Höheneinheit für ein Gerät, das die angeklickte (`cell`) belegt; null: passt nicht */
export function startAt(free: readonly number[], cell: number, units: number): number | null {
  const hits = suggested(free).filter((start) => start < cell + 1 && start + units > cell);
  const below = hits.filter((start) => start <= cell);
  return below.length > 0 ? Math.max(...below) : (hits[0] ?? null);
}

/** „12“ oder „12,5“ */
export const heText = (value: number) => String(value).replace(".", ",");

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
  return ranges
    .map(([from, to]) => (from === to ? heText(from) : `${heText(from)} bis ${heText(to)}`))
    .join(", ");
}

/** „HE 5“, „HE 5 bis 7“ oder mit halben „HE 4,5 bis 5 (1,5 HE)“ */
export function unitText(from: number, units: number): string {
  const last = Math.ceil(from + units) - 1;
  const text = last > from ? `HE ${heText(from)} bis ${last}` : `HE ${heText(from)}`;
  return Number.isInteger(from) && Number.isInteger(units) ? text : `${text} (${heText(units)} HE)`;
}

/** Mit Blickrichtung: „links“ allein wäre von vorn und von hinten verschieden */
export const edgeText = ({ side, edge }: { side: string; edge: string }): string =>
  `seitlich ${side} ${edge} (von ${side} gesehen)`;

/** Platz im Rack: „HE 5 bis 7“ oder seitlich (`edgeText`) */
export const seatText = (device: Fitted): string =>
  isUpright(device) ? edgeText(device) : unitText(device.unit, device.units);

/** Anschluss eines Patchfelds, der Reihe nach über alle Gruppen */
export interface PanelPort {
  id: number;
  name: string;
  kind: string;
  /** hinten liegt schon eine feste Leitung auf */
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

/** Freie Anschlüsse gleicher Art nacheinander ab `start`: So lang darf eine feste Leitung werden. */
export function freeRuns(ports: readonly PanelPort[], start: number): PanelPort[] {
  const from = ports.findIndex((port) => port.id === start);
  const rest = from < 0 ? [] : ports.slice(from);
  const end = rest.findIndex((port) => port.used || port.kind !== rest[0]?.kind);
  return end < 0 ? rest : rest.slice(0, end);
}

/** Paare übereinander: 1 oben, 2 darunter, wie bei Switches mit zwei Reihen */
export function columnsOf(group: PortGroup): Port[][] {
  const size = Math.max(1, group.rows);
  const out: Port[][] = [];
  for (let index = 0; index < group.ports.length; index += size) {
    out.push(group.ports.slice(index, index + size));
  }
  return out;
}
