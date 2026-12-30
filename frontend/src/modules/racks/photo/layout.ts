/** Blöcke auf dem Bild und Zeilen unter „Anschlüsse“ zusammenbringen */
import { PORTS_MAX, type LayoutGroup, type Photos, type Plug, type Side } from "../api";
import { newKey, portRows, rowKind, type PortRow } from "../PortRows";
import { FLOW_OF, plugOf } from "../plugs";
import type { Hole, HoleGroup } from "./holes";

export type Layouts = Record<Side, HoleGroup[]>;

/** Schlüssel aus Art und Steckerform, wie bei den Formen in plugs.ts: „kupfer“, „strom:C13“ */
export const kindKey = ({ kind, plug }: { kind: string; plug: Plug }) =>
  plug ? `${kind}:${plug}` : kind;

const kindOf = (row: PortRow) => (row.kind === "eigene" ? row.custom : row.kind);

/** Strom ohne Steckerform passt zu jeder Form derselben Richtung: Das Bild ergänzt sie */
const openPower = (row: PortRow, group: HoleGroup) =>
  row.kind === "strom" &&
  group.kind === "strom" &&
  plugOf(row) === "" &&
  (row.flow === "" || row.flow === FLOW_OF[group.plug]);
const openPlug = (row: PortRow, group: HoleGroup) =>
  openPower(row, group) || (row.kind === "lwl" && group.kind === "lwl" && plugOf(row) === "");
/** Die Suche auf dem Foto kennt die Form bei LWL nicht. Das spricht gegen keine Zeile. */
const samePlug = (row: PortRow, group: HoleGroup) =>
  plugOf(row) === group.plug || (group.kind === "lwl" && group.plug === "");

const fits = (group: HoleGroup, row: PortRow | null): row is PortRow =>
  row !== null && Number(row.count) === group.holes.length;

/** Zu welcher Zeile jeder Block gehört, höchstens einer je Zeile; null: noch zu keiner. Zuerst
 * zählt die feste Zuordnung, auch wenn jemand nur die Form anders gewählt hat, dann die gleiche
 * Art, dann die Zeile vor einem Wechsel der Art. */
export function targetsOf(
  groups: readonly HoleGroup[],
  rows: readonly PortRow[],
  side: Side,
): (PortRow | null)[] {
  const here = rows.filter((row) => row.side === side);
  // Eine andere Form ändert nicht, welche Anschlüsse es sind: Der Block bleibt an seiner Zeile
  const keyOf = (group: HoleGroup) =>
    group.row ?? here.find((row) => row.key === group.former && kindOf(row) === group.kind)?.key;
  const keys = groups.map(keyOf);
  const chosen = new Set(keys.filter((key) => key !== undefined));
  const used = new Set<number>();
  return groups.map((group, index) => {
    // Fest zugeordnet: Ist die Zeile weg, gehört ihr Platz auf dem Bild keiner anderen
    if (keys[index] !== undefined) {
      return here.find((row) => row.key === keys[index]) ?? null;
    }
    const free = here.filter((row) => !used.has(row.key));
    const open = free.filter((row) => !chosen.has(row.key));
    const best = (alike: PortRow[]) =>
      alike.find((row) => Number(row.count) === group.holes.length) ?? alike[0];
    const found =
      best(open.filter((row) => kindOf(row) === group.kind && samePlug(row, group))) ??
      best(open.filter((row) => openPlug(row, group))) ??
      open.find((row) => row.key === group.former);
    if (found) {
      used.add(found.key);
    }
    return found ?? null;
  });
}

/** Blöcke nach Änderungen an den Zeilen: Wer schon zu einer gehört, übernimmt deren Art. Sonst
 * stellte „Übernehmen“ im Fotofenster die Zeile wieder zurück. */
export const followed = <T extends HoleGroup>(groups: readonly T[], rows: readonly PortRow[]) =>
  groups.map((group): T => {
    const row = rows.find((entry) => entry.key === group.row);
    if (!row || kindOf(row) === "" || openPower(row, group)) {
      return group;
    }
    const plug = plugOf(row);
    return kindOf(row) !== group.kind || plug !== group.plug
      ? { ...group, kind: kindOf(row), plug }
      : group;
  });

/** Sitzen die Anschlüsse in einer Reihe, dann die Stellen, an denen die Lücke viel größer ist als
 * sonst: Dort fängt meist ein eigenes Steckmodul an. Gezählt in Anschlüssen von links. */
export function gapsOf({ holes, rows }: HoleGroup): number[] {
  const steps = holes.slice(1).map((hole, index) => hole.x - holes[index]!.x);
  const usual = Math.min(...steps);
  return rows === 1 && usual > 0
    ? steps.flatMap((step, index) => (step > usual * 2 ? [index + 1] : []))
    : [];
}

/** Ein Block, an den genannten Stellen in mehrere geteilt; der erste behält die Zeile */
export function parted<T extends HoleGroup>(group: T, at: readonly number[]) {
  const starts = [0, ...at];
  return starts.map((start, index) => ({
    ...group,
    holes: group.holes.slice(start, starts[index + 1]),
    ...(index > 0 && { row: undefined, former: undefined }),
  }));
}

/** Teilt frisch gefundene Blöcke wie die Zeilen: Zwei Steckmodule mit je vier Anschlüssen sind
 * auf dem Bild eine Reihe, am Modell aber oft „A“ und „B“. Eine Steckerform, die dort schon
 * steht, übernehmen sie. */
export function likeRows<T extends HoleGroup>(
  groups: readonly T[],
  rows: readonly PortRow[],
  side: Side,
) {
  const found = groups.flatMap((group) => {
    const at = gapsOf(group);
    const parts = parted(group, at);
    const alike = rows.filter((row) => row.side === side && kindOf(row) === group.kind);
    const counts = alike.map((row) => Number(row.count));
    // Die Teile müssen als aufeinanderfolgende Zeilen dastehen
    const same = counts.some((_, from) =>
      parts.every((part, index) => counts[from + index] === part.holes.length),
    );
    return at.length > 0 && !counts.includes(group.holes.length) && same ? parts : [group];
  });
  const targets = targetsOf(found, rows, side);
  return found.map((group, index) => {
    const row = targets[index] ?? null;
    return group.kind === "lwl" && group.plug === "" && fits(group, row)
      ? { ...group, plug: plugOf(row) }
      : group;
  });
}

/** Einzeln gesetzte Anschlüsse: zwei Reihen, wenn sie in beiden Richtungen versetzt sitzen */
export function linesOf(holes: readonly Hole[]) {
  const spread = (start: (hole: Hole) => number, size: (hole: Hole) => number) =>
    holes.some((hole) => Math.abs(start(hole) - start(holes[0]!)) > size(hole) * 0.6);
  return spread(
    ({ x }) => x,
    ({ w }) => w,
  ) &&
    spread(
      ({ y }) => y,
      ({ h }) => h,
    )
    ? 2
    : 1;
}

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
              plug: plugOf(row),
              order: "eigene",
              row: row.key,
            },
          ]
        : [];
    });
  return { vorn: groupsOf("vorn"), hinten: groupsOf("hinten") };
}

/** Verteilen Strom weiter; bei allen anderen heißt ein Eingang „Netzteil“ */
const SPREADERS = ["usv", "leiste"];

/** Übliche Bezeichnung einer Art */
function wordOf({ kind, plug }: { kind: string; plug: Plug }, deviceKind: string) {
  if (FLOW_OF[plug] === "eingang" && !SPREADERS.includes(deviceKind)) {
    return "Netzteil";
  }
  return (
    { kupfer: "Port", lwl: "SFP", stacking: "Stack", strom: "Strom" }[plug || kind] ??
    (plug || kind)
  );
}

/** Bezeichnungen sind je Gerät eindeutig: „“, „SFP“, „SFP B“ … */
function freePrefix(group: HoleGroup, rows: readonly PortRow[], deviceKind: string) {
  const used = new Set(rows.map((row) => row.prefix.trim().toLowerCase()));
  // Eine eigene Art darf länger sein als eine Bezeichnung; am Ende muss noch „ B“ passen
  const word = wordOf(group, deviceKind).slice(0, 18).trim();
  const choices = [
    ...(group.kind === "kupfer" ? [""] : []),
    word,
    ...Array.from("BCDEFGHIJKLM", (letter) => `${word} ${letter}`),
  ];
  return choices.find((name) => !used.has(name.toLowerCase())) ?? word;
}

/** Vorhandene Zeile nach dem Bild: Anzahl, Reihen und, wenn sie anders ist, die Art */
function adapted(row: PortRow, group: HoleGroup, rows: readonly PortRow[], deviceKind: string) {
  const next = { ...row, count: String(group.holes.length), rows: group.rows };
  // Ohne Form auf dem Bild bleibt die der Zeile, außer jemand hat sie dort bewusst weggenommen
  const same = group.former === row.key ? plugOf(row) === group.plug : samePlug(row, group);
  if (kindOf(row) === group.kind && same) {
    return next;
  }
  const word = wordOf({ kind: kindOf(row), plug: plugOf(row) }, deviceKind);
  // Eine Bezeichnung, die nur die alte Art nennt, passt nicht mehr; eine eigene bleibt
  const others = rows.filter((other) => other.key !== row.key);
  const old = row.prefix.replace(/ [B-M]$/, "");
  return {
    ...next,
    ...rowKind(group.kind),
    plug: group.plug,
    flow: FLOW_OF[group.plug] || (group.kind === "strom" ? row.flow : ""),
    prefix:
      kindOf(row) !== group.kind && (old === "" || old === word)
        ? freePrefix(group, others, deviceKind)
        : row.prefix,
  };
}

/** Trägt die Anschlüsse aus dem Bild unter „Anschlüsse“ ein: passende Zeilen angepasst, der Rest
 * als neue Zeile. Danach gehört jeder Block fest zu seiner Zeile. */
export function enterGroups(
  groups: readonly HoleGroup[],
  rows: readonly PortRow[],
  side: Side,
  deviceKind: string,
): { groups: HoleGroup[]; rows: PortRow[] } {
  const targets = targetsOf(groups, rows, side);
  const out = [...rows];
  const bound = groups.map((group, index) => {
    const rest = { ...group, former: undefined };
    const target = targets[index];
    if (target) {
      const at = out.findIndex((row) => row.key === target.key);
      out[at] = adapted(target, group, out, deviceKind);
      return { ...rest, plug: plugOf(out[at]!), row: target.key };
    }
    const key = newKey();
    const [fresh] = portRows([
      {
        id: null,
        kind: group.kind,
        prefix: freePrefix(group, out, deviceKind),
        count: group.holes.length,
        side,
        rows: group.rows,
        poe: null,
        flow:
          FLOW_OF[group.plug] ||
          (group.kind === "strom" && SPREADERS.includes(deviceKind) ? "ausgang" : ""),
        plug: group.plug,
      },
    ]);
    out.push({ ...fresh!, key });
    return { ...rest, row: key };
  });
  return { groups: bound, rows: out };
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
