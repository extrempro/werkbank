/** Blöcke auf dem Bild und Zeilen unter „Anschlüsse“ zusammenbringen */
import { PORTS_MAX, type LayoutGroup, type Photos, type Plug, type Side } from "../api";
import { portRows, type PortRow } from "../PortRows";
import { FLOW_OF } from "../plugs";
import type { Hole, HoleGroup } from "./holes";

export type Layouts = Record<Side, HoleGroup[]>;

/** Auswahl aus Art und Steckerform: „kupfer“, „strom:C13“ */
export const kindKey = ({ kind, plug }: { kind: string; plug: Plug }) =>
  plug ? `${kind}:${plug}` : kind;
export function fromKindKey(key: string) {
  const [kind = "", plug = ""] = key.split(":");
  return { kind, plug: plug as Plug };
}
const NAMES: Record<string, string> = { kupfer: "Kupfer", lwl: "LWL", strom: "Strom" };
export const groupName = ({ kind, plug }: { kind: string; plug: Plug }) =>
  plug || (NAMES[kind] ?? kind);

const kindOf = (row: PortRow) => (row.kind === "eigene" ? row.custom : row.kind);
export const rowName = (row: PortRow) => {
  const name = groupName({ kind: kindOf(row), plug: row.kind === "strom" ? row.plug : "" });
  return `${row.count}-mal ${name}${row.prefix && row.prefix !== name ? ` (${row.prefix})` : ""}`;
};

/** Zu welcher Zeile jeder Block gehört, höchstens einer je Zeile; null: noch zu keiner */
export function targetsOf(
  groups: readonly HoleGroup[],
  rows: readonly PortRow[],
  side: Side,
): (PortRow | null)[] {
  const here = rows.filter((row) => row.side === side);
  const chosen = new Set(groups.map((group) => group.row).filter((key) => key != null));
  const used = new Set<number>();
  return groups.map((group) => {
    if (group.row === null) {
      return null;
    }
    const free = here.filter((row) => !used.has(row.key));
    const alike = free.filter(
      (row) =>
        !chosen.has(row.key) &&
        kindOf(row) === group.kind &&
        (row.kind !== "strom" || row.plug === group.plug),
    );
    const found =
      group.row === undefined
        ? (alike.find((row) => Number(row.count) === group.holes.length) ?? alike[0])
        : free.find((row) => row.key === group.row);
    if (found) {
      used.add(found.key);
    }
    return found ?? null;
  });
}

const fits = (group: HoleGroup, row: PortRow | null): row is PortRow =>
  row !== null && Number(row.count) === group.holes.length;

/** Sind alle Blöcke eingetragen? Sonst ginge beim Speichern ihre Lage verloren */
export const allEntered = (groups: readonly HoleGroup[], rows: readonly PortRow[], side: Side) =>
  targetsOf(groups, rows, side).every((row, index) => fits(groups[index]!, row));

export function layoutOf(
  groups: readonly HoleGroup[],
  rows: readonly PortRow[],
  side: Side,
): LayoutGroup[] {
  const targets = targetsOf(groups, rows, side);
  return groups.flatMap((group, index) => {
    const row = targets[index] ?? null;
    return fits(group, row)
      ? [
          {
            prefix: row.prefix.trim(),
            holes: group.holes.map(({ x, y, w, h }): [number, number, number, number] => [
              Math.min(1, Math.max(0, x)),
              Math.min(1, Math.max(0, y)),
              Math.min(w, 1 - Math.max(0, x)),
              Math.min(h, 1 - Math.max(0, y)),
            ]),
          },
        ]
      : [];
  });
}

/** Gespeicherte Lage als Blöcke zum Ändern, jeder an seiner Zeile */
export function savedLayouts(photos: Photos | null, rows: readonly PortRow[]): Layouts {
  const groupsOf = (side: Side) =>
    (photos?.[side]?.layout ?? []).flatMap((saved): HoleGroup[] => {
      const row = rows.find(
        (entry) => entry.side === side && entry.prefix.toLowerCase() === saved.prefix.toLowerCase(),
      );
      const holes = saved.holes.map(([x, y, w, h]): Hole => ({ x, y, w, h }));
      return row
        ? [
            {
              holes,
              rows: row.rows,
              kind: kindOf(row),
              plug: row.kind === "strom" ? row.plug : "",
              order: "eigene",
              row: row.key,
            },
          ]
        : [];
    });
  return { vorn: groupsOf("vorn"), hinten: groupsOf("hinten") };
}

/** Passende Zeilen bekommen Anzahl und Reihen aus dem Bild, der Rest kommt als neue Zeile dazu.
 * Danach gehört jeder Block fest zu seiner Zeile. */
export function enterGroups(
  groups: readonly HoleGroup[],
  rows: readonly PortRow[],
  side: Side,
  deviceKind: string,
): { groups: HoleGroup[]; rows: PortRow[] } {
  const targets = targetsOf(groups, rows, side);
  const out = [...rows];
  const bound = groups.map((group, index) => {
    const count = String(group.holes.length);
    const target = targets[index];
    if (target) {
      const at = out.findIndex((row) => row.key === target.key);
      out[at] = { ...target, count, rows: group.rows };
      return { ...group, row: target.key };
    }
    const key = Math.max(-1, ...out.map((row) => row.key)) + 1;
    const spreads = deviceKind === "usv" || deviceKind === "leiste";
    const flow = FLOW_OF[group.plug] || (group.kind === "strom" && spreads ? "ausgang" : "");
    const [fresh] = portRows([
      {
        id: null,
        kind: group.kind,
        prefix: freePrefix(group, out),
        count: group.holes.length,
        side,
        rows: group.rows,
        poe: null,
        flow,
        plug: group.plug,
      },
    ]);
    out.push({ ...fresh!, key });
    return { ...group, row: key };
  });
  return { groups: bound, rows: out };
}

/** Bezeichnungen sind je Gerät eindeutig: „“, „SFP“, „SFP B“ … */
function freePrefix(group: HoleGroup, rows: readonly PortRow[]) {
  const used = new Set(rows.map((row) => row.prefix.trim().toLowerCase()));
  const word = { kupfer: "Port", lwl: "SFP" }[group.kind] ?? groupName(group);
  const choices = [
    ...(group.kind === "kupfer" ? [""] : []),
    word,
    ...Array.from("BCDEFGHIJKLM", (letter) => `${word} ${letter}`),
  ];
  return choices.find((name) => !used.has(name.toLowerCase())) ?? word;
}

/** Ein Block aus gleich großen Anschlüssen in einem Rahmen; an einer senkrechten Leiste läuft er
 * von oben nach unten. `ratio`: Breite zu Höhe des Bildes */
export function blockOf(frame: Hole, count: number, rows: number, ratio: number): Hole[] {
  const many = Math.min(PORTS_MAX, Math.max(1, count));
  const lines = Math.min(rows, many);
  const length = Math.ceil(many / lines);
  const upright = frame.h > frame.w * ratio * 1.5;
  const [columns, high] = upright ? [lines, length] : [length, lines];
  const w = frame.w / columns;
  const h = frame.h / high;
  return Array.from({ length: many }, (_, index) => {
    const along = upright ? index % length : Math.floor(index / lines);
    const across = upright ? Math.floor(index / length) : index % lines;
    const [column, row] = upright ? [across, along] : [along, across];
    return {
      x: frame.x + (column + 0.08) * w,
      y: frame.y + (row + 0.08) * h,
      w: w * 0.84,
      h: h * 0.84,
    };
  });
}
