import type { DnsRow } from "./checkApi";
import { zoneValues } from "./checkRows";

/* Lange DNS-Werte (SPF, DKIM, DMARC, lange Namen): welche Stelle sich unterscheidet und was sich
   kürzen lässt. Kurze Werte stehen in der Liste einfach nebeneinander. */

/** Darüber bricht ein Wert in einer Spalte der Liste mitten im Namen um */
const LONG = 18;
/** So viele Vergleiche höchstens; ein Wert aus dem DNS ist fremd und kann sehr lang sein */
const MAX_COMPARE = 250_000;

export const isLong = (row: DnsRow) =>
  [...zoneValues(row), ...row.public, row.cname ?? ""].some((value) => value.length > LONG);

export interface Part {
  text: string;
  /** Kommt im anderen Wert nicht vor */
  other: boolean;
}

const tokens = (value: string) => value.match(/\S+\s*/g) ?? [];

/** Längste gemeinsame Folge je Startpunkt (dynamische Programmierung) */
function commonLengths(left: string[], right: string[]): number[][] {
  const size = Array.from({ length: left.length + 1 }, () =>
    Array<number>(right.length + 1).fill(0),
  );
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      size[i]![j] =
        left[i] === right[j]
          ? size[i + 1]![j + 1]! + 1
          : Math.max(size[i + 1]![j]!, size[i]![j + 1]!);
    }
  }
  return size;
}

/** Ein geändertes langes Wort (Schlüssel): Anfang und Ende, die gleich sind, abtrennen */
function sameEnds(mine: string, theirs: string): [number, number] {
  let head = 0;
  let tail = 0;
  const most = Math.min(mine.length, theirs.length);
  while (head < most && mine[head] === theirs[head]) {
    head++;
  }
  while (tail < most - head && mine.at(-1 - tail) === theirs.at(-1 - tail)) {
    tail++;
  }
  return [head, tail];
}

/** Teile von `value`, die in `partner` nicht vorkommen: wortweise, lange Schlüssel zeichenweise */
export function parts(value: string, partner: string | undefined): Part[] {
  if (partner === undefined) {
    return [{ text: value, other: false }];
  }
  const mine = tokens(value);
  const theirs = tokens(partner);
  if (mine.length * theirs.length > MAX_COMPARE) {
    return [{ text: value, other: true }];
  }
  const left = mine.map((word) => word.trim());
  const right = theirs.map((word) => word.trim());
  const size = commonLengths(left, right);
  const out: Part[] = [];
  const push = (text: string, other: boolean) => {
    const last = out.at(-1);
    if (last?.other === other) {
      last.text += text;
    } else if (text) {
      out.push({ text, other });
    }
  };
  const same = (i: number, j: number) => j < right.length && left[i] === right[j];
  let i = 0;
  let j = 0;
  while (i < mine.length) {
    if (same(i, j)) {
      push(mine[i]!, false);
      i++;
      j++;
      continue;
    }
    const from = i;
    const start = j;
    while (i < mine.length && !same(i, j)) {
      if (j < right.length && size[i]![j + 1]! >= size[i + 1]![j]!) {
        j++;
      } else {
        i++;
      }
    }
    const text = mine.slice(from, i).join("");
    const other = theirs.slice(start, j).join("");
    const [head, tail] =
      i - from === 1 && text.length > 40 && other.length > 40 ? sameEnds(text, other) : [0, 0];
    push(text.slice(0, head), false);
    push(text.slice(head, text.length - tail), true);
    push(text.slice(text.length - tail), false);
  }
  return out;
}

export interface Shortened {
  start: string;
  omitted: number;
  end: string;
}

/** Kürzt erst, wenn es sich lohnt, und wenn möglich zwischen zwei Wörtern */
function cut(text: string, first: number, last: number): Shortened | null {
  if (text.length <= first + last + 40) {
    return null;
  }
  const space = text.indexOf(" ", first);
  const spaceBack = text.lastIndexOf(" ", text.length - last);
  const from = space > 0 && space < first + 40 ? space + 1 : first;
  const to =
    spaceBack > from && spaceBack > text.length - last - 40 ? spaceBack : text.length - last;
  return to - from < 20
    ? null
    : { start: text.slice(0, from), omitted: to - from, end: text.slice(to) };
}

/** Gekürzte Fassung des Teils an Stelle `index`; Abweichendes bleibt länger stehen */
export function shorten(part: Part, index: number, compared: boolean): Shortened | null {
  if (part.other) {
    return cut(part.text, 60, 16);
  }
  if (!compared) {
    return cut(part.text, 90, 16);
  }
  return cut(part.text, index === 0 ? 24 : 16, 16);
}

export interface Line {
  value: string;
  /** Der Wert auf der anderen Seite, mit dem verglichen wird */
  partner: string | undefined;
  side: "beide" | "zone" | "dns";
}

/** Gehört zu einem Wert nur in der Zone einer nur im DNS (gleicher Anfang, z. B. „v=spf1“)? */
function partnersOf(gone: readonly string[], added: readonly string[]): Map<string, string> {
  const found = new Map<string, string>();
  const left = [...added];
  for (const value of gone) {
    const at = left.findIndex(
      (other) => value.includes("=") && value.slice(0, 6) === other.slice(0, 6),
    );
    if (at >= 0) {
      found.set(value, left.splice(at, 1)[0]!);
    }
  }
  return found;
}

/** Alle Werte eines Eintrags, gleiche einmal, zusammengehörige untereinander. Was gleich ist, sagt
    der Server (`missing`, `extra`): „mail“ und „mail.example.com.“ sind derselbe Name. */
export function linesOf(row: DnsRow): Line[] {
  const zone = zoneValues(row);
  if (row.status === "fehler") {
    return zone.map((value) => ({ value, partner: undefined, side: "zone" }));
  }
  if (row.expected.length === 0) {
    const both = zone.filter((value) => row.public.includes(value));
    return [
      ...both.map((value): Line => ({ value, partner: undefined, side: "beide" })),
      ...zone
        .filter((value) => !both.includes(value))
        .map((value): Line => ({ value, partner: undefined, side: "zone" })),
      ...row.public
        .filter((value) => !both.includes(value))
        .map((value): Line => ({ value, partner: undefined, side: "dns" })),
    ];
  }
  const partners = partnersOf(row.missing, row.extra);
  const used = new Set(partners.values());
  return [
    ...zone
      .filter((value) => !row.missing.includes(value))
      .map((value): Line => ({ value, partner: undefined, side: "beide" })),
    ...row.missing.flatMap((value): Line[] => {
      const partner = partners.get(value);
      const own: Line = { value, partner, side: "zone" };
      return partner === undefined ? [own] : [own, { value: partner, partner: value, side: "dns" }];
    }),
    ...row.extra
      .filter((value) => !used.has(value))
      .map((value): Line => ({ value, partner: undefined, side: "dns" })),
  ];
}

export const canShorten = (line: Line) =>
  parts(line.value, line.partner).some(
    (part, index) => shorten(part, index, line.partner !== undefined) !== null,
  );
