import type { NetHistory } from "../network/subnetsApi";

/** Wonach sich der Verlauf eines Rack-Geräts filtern lässt */
export type HistoryKind = "vlan" | "kabel" | "geraet";

export interface HistoryLine {
  kind: HistoryKind;
  title: string;
  before: string;
  after: string;
}

export interface HistoryEntry {
  at: string;
  /** Erste der zusammengefassten Änderungen; ohne weitere gleich `at` */
  since: string;
  by: string;
  oid: string | null;
  created: boolean;
  lines: HistoryLine[];
}

const VLANS = "VLANs an ";
/** Wie der Server die Art nennt */
const COPPER = "Kupfer (RJ45)";

function kindOf(field: string): HistoryKind {
  if (field.startsWith(VLANS)) {
    return "vlan";
  }
  return /^(Kabel an |PoE an |Anschluss |(Strecke|Feste Leitung|Anordnung|Anschlüsse)$)/.test(field)
    ? "kabel"
    : "geraet";
}

/** „1-3, 7“ → 1, 2, 3, 7 */
const spread = (text: string): number[] =>
  text.split(", ").flatMap((part) => {
    const [from = 0, to = from] = part.split("-").map(Number);
    return Array.from({ length: to - from + 1 }, (_, index) => from + index);
  });

/** 1, 2, 3, 7 → „1–3, 7“ */
function span(numbers: readonly number[]): string {
  const ranges: [number, number][] = [];
  for (const number of numbers) {
    const last = ranges.at(-1);
    if (last && last[1] === number - 1) {
      last[1] = number;
    } else {
      ranges.push([number, number]);
    }
  }
  return ranges.map(([from, to]) => (from === to ? from : `${from}–${to}`)).join(", ");
}

/** „untagged 20 an 1-24; …“ → je Anschluss, was dort gilt; null: Der Text ist gekürzt oder nicht
 *  eindeutig (zwei Gruppen mit derselben Bezeichnung). */
function byPort(text: string): Map<number, string> | null {
  const out = new Map<number, string>();
  for (const part of text.split("; ").filter(Boolean)) {
    const found = /^(.+) an (\d+(?:-\d+)?(?:, \d+(?:-\d+)?)*)$/.exec(part);
    if (!found) {
      return null;
    }
    for (const port of spread(found[2] ?? "")) {
      if (out.has(port)) {
        return null;
      }
      out.set(port, found[1] ?? "");
    }
  }
  return out;
}

/** Nur die Anschlüsse, an denen sich etwas geändert hat; gleiche Änderungen zusammen */
function vlanLines(field: string, before: string, after: string): HistoryLine[] {
  const old = byPort(before);
  const now = byPort(after);
  if (!old || !now) {
    return [{ kind: "vlan", title: field, before, after }];
  }
  const groups = new Map<string, { before: string; after: string; ports: number[] }>();
  for (const port of [...new Set([...old.keys(), ...now.keys()])].sort((a, b) => a - b)) {
    const change = { before: old.get(port) ?? "", after: now.get(port) ?? "" };
    if (change.before !== change.after) {
      const key = JSON.stringify(change);
      const group = groups.get(key) ?? { ...change, ports: [] };
      group.ports.push(port);
      groups.set(key, group);
    }
  }
  const name = field.slice(VLANS.length);
  return [...groups.values()].map(({ ports, ...change }) => {
    // Ohne eigene Bezeichnung heißt Kupfer am Gerät nur „Anschluss 5“
    const where = name === COPPER ? (ports.length === 1 ? "Anschluss" : "Anschlüssen") : name;
    return { kind: "vlan", title: `${VLANS}${where} ${span(ports)}`, ...change };
  });
}

const linesOf = (row: NetHistory): HistoryLine[] =>
  row.changes.flatMap(({ feld, vorher, nachher }) => {
    const kind = kindOf(feld);
    return kind === "vlan"
      ? vlanLines(feld, vorher, nachher)
      : [
          {
            kind,
            // Ältere Einträge heißen noch „Strecke“
            title: feld
              .replace(/^(Kabel|PoE) an (?=\d+$)/, "$1 an Anschluss ")
              .replace(/^Strecke$/, "Feste Leitung"),
            before: vorher,
            after: nachher,
          },
        ];
  });

/** Kalendertag in der Zeitzone der Person */
export const dayOf = (at: string) =>
  new Date(at).toLocaleDateString("de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

const TOGETHER_MS = 15 * 60_000;

/**
 * Was eine Person am selben Tag kurz nacheinander geändert hat, steht zusammen: Einträge die
 * neuesten zuerst, darin die Änderungen in ihrer Reihenfolge.
 */
export function entriesOf(rows: readonly NetHistory[], kind: HistoryKind | null): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  for (const row of rows) {
    const created = row.action === "angelegt";
    const lines = created ? [] : linesOf(row);
    const last = out.at(-1);
    if (
      last &&
      !last.created &&
      !created &&
      last.by === row.by &&
      last.oid === row.by_oid &&
      dayOf(last.at) === dayOf(row.at) &&
      Date.parse(last.at) - Date.parse(row.at) < TOGETHER_MS
    ) {
      last.lines.unshift(...lines);
      last.since = row.at;
    } else {
      out.push({ at: row.at, since: row.at, by: row.by, oid: row.by_oid, created, lines });
    }
  }
  // Erst zusammenfassen, dann filtern: So steht dieselbe Änderung immer unter derselben Zeit
  return out
    .map((entry) => ({
      ...entry,
      lines: entry.lines.filter((line) => kind === null || line.kind === kind),
    }))
    .filter((entry) =>
      entry.created ? kind === null || kind === "geraet" : entry.lines.length > 0,
    );
}

/** Was im Verlauf vorkommt; danach richten sich die Filter */
export const kindsIn = (rows: readonly NetHistory[]): Set<HistoryKind> =>
  new Set(
    rows.flatMap((row) =>
      row.action === "angelegt" ? ["geraet" as const] : linesOf(row).map((line) => line.kind),
    ),
  );
